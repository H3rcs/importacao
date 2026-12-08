import type { FastifyRequest } from 'fastify';
import { pool, one, type Db } from './db.js';
import { ApiError, forbidden } from './errors.js';
import { sha256 } from './ids.js';

export type Role = 'RECEIVER' | 'FORKLIFT' | 'PICKER' | 'PACKER' | 'AUDITOR' | 'COORDINATOR' | 'ADMIN' | 'JET' | 'REPLENISHER';

export interface SessionUser {
  id: string;
  name: string;
  badge: string;
  role: Role;
  warehouseId: string;
  sessionId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: SessionUser;
  }
}

/** Matriz RBAC (11_rbac_and_rf_auth.md §2). ADMIN só onde a matriz deixa. */
export const RBAC = {
  importLoads: ['ADMIN', 'COORDINATOR'],
  releaseWave: ['COORDINATOR', 'ADMIN'],
  pick: ['PICKER'],
  replenish: ['FORKLIFT'],
  jet: ['JET'],
  repositor: ['REPLENISHER'],
  pack: ['PACKER'],
  load: ['PACKER', 'COORDINATOR'],
  dispatch: ['PACKER', 'COORDINATOR'],
  count: ['AUDITOR'],
  damage: ['RECEIVER', 'FORKLIFT', 'PICKER', 'PACKER', 'AUDITOR', 'COORDINATOR'],
  view: ['RECEIVER', 'FORKLIFT', 'PICKER', 'PACKER', 'AUDITOR', 'COORDINATOR', 'ADMIN', 'JET', 'REPLENISHER'],
  approve: ['COORDINATOR'],
} satisfies Record<string, Role[]>;

export function requireRole(roles: readonly Role[]) {
  return async (req: FastifyRequest) => {
    // Alguns proxies de rede de empresa apagam o cabeçalho Authorization no caminho.
    // Por isso o token também é aceito num cabeçalho próprio e, em último caso, na URL (?t=).
    const h = req.headers.authorization ?? '';
    const proprio = req.headers['x-wms-token'];
    const naUrl = (req.query as Record<string, unknown> | undefined)?.t;
    const token = h.startsWith('Bearer ') ? h.slice(7)
      : typeof proprio === 'string' && proprio ? proprio
      : typeof naUrl === 'string' ? naUrl : '';
    if (!token) throw new ApiError(401, 'UNAUTHENTICATED', 'Bipe o crachá para entrar.');
    const row = await one(pool,
      `SELECT s.id AS session_id, u.id, u.full_name, u.badge_code, u.role, u.warehouse_id
         FROM rf_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND NOT s.revoked AND s.expires_at > NOW() AND u.active`,
      [sha256(token)]);
    if (!row) throw new ApiError(401, 'SESSION_EXPIRED', 'Sessão encerrada. Bipe o crachá de novo.');
    if (!roles.includes(row.role)) throw forbidden();
    req.user = {
      id: row.id, name: row.full_name, badge: row.badge_code, role: row.role,
      warehouseId: row.warehouse_id, sessionId: row.session_id,
    };
    // atividade da sessão: sem await bloqueante no caminho do bipe
    pool.query('UPDATE rf_sessions SET last_activity_at = NOW() WHERE id = $1', [row.session_id]).catch(() => undefined);
  };
}

/** Confere crachá + PIN (bcrypt via pgcrypto). Usado no login e na elevação do supervisor. */
export async function verifyBadgePin(db: Db | typeof pool, badge: string, pin: string) {
  return one(db,
    `SELECT id, full_name, badge_code, role, warehouse_id
       FROM users WHERE badge_code = $1 AND active AND pin_hash = crypt($2, pin_hash)`,
    [String(badge ?? '').trim().toUpperCase(), String(pin ?? '')]);
}
