import type { FastifyReply, FastifyRequest } from 'fastify';
import { withTx, one, type Db } from './db.js';
import { ApiError, bad } from './errors.js';
import { canonical, isUuid, sha256 } from './ids.js';

/**
 * Invariante 4 do pacote técnico: toda rota do coletor que muda estado exige Idempotency-Key.
 * Tudo roda numa transação só: registro da chave + operação + resposta gravada.
 *  - 1ª vez            -> executa e grava a resposta
 *  - retry igual       -> devolve a resposta gravada (header Idempotent-Replay: true)
 *  - chave + outro corpo -> 422 IDEMPOTENCY_KEY_REUSED
 * Se a operação falhar, a transação inteira volta (inclusive a chave), e o retry reexecuta.
 */
export async function idempotent<T>(
  req: FastifyRequest,
  reply: FastifyReply,
  route: string,
  fn: (db: Db, key: string) => Promise<T>,
): Promise<T> {
  const key = req.headers['idempotency-key'];
  if (!isUuid(key)) throw bad('IDEMPOTENCY_KEY_REQUIRED', 'Header Idempotency-Key (UUID v4) é obrigatório nesta rota.');
  const actor = req.user!.id;
  const hash = sha256(canonical({ params: req.params ?? {}, body: req.body ?? {} }));

  return withTx(async (db) => {
    const r = await one(db, 'SELECT * FROM fn_idempotency_begin($1, $2, $3, $4)', [key, route, actor, hash]);
    if (r.outcome === 'REPLAY') {
      reply.header('Idempotent-Replay', 'true');
      reply.code(r.response_status ?? 200);
      return r.response_body as T;
    }
    if (r.outcome === 'CONFLICT') {
      throw new ApiError(422, 'IDEMPOTENCY_KEY_REUSED', 'Esta Idempotency-Key já foi usada com outro conteúdo.');
    }
    if (r.outcome === 'IN_FLIGHT') {
      throw new ApiError(409, 'IDEMPOTENCY_IN_FLIGHT', 'Este bipe ainda está sendo processado.', 'WARNING');
    }
    const out = await fn(db, key as string);
    await db.query('SELECT fn_idempotency_complete($1, $2, $3)', [key, 200, JSON.stringify(out ?? null)]);
    return out;
  });
}
