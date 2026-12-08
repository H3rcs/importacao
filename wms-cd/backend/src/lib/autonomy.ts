import { pool, one, all, type Db } from './db.js';

/**
 * Autonomia por tipo de ação (tabela autonomy_rules, editável na torre).
 *   AUTO     -> o sistema faz e registra a decisão como AUTO;
 *   APPROVAL -> o sistema propõe (decisão PENDING) e espera a coordenação.
 */
export type ActionType = 'REPLENISH' | 'RELEASE_WAVE' | 'CUT_LINE' | 'COUNT_ADJUST';
export type Mode = 'AUTO' | 'APPROVAL';

let cache: { at: number; modes: Record<string, Mode> } = { at: 0, modes: {} };

export async function modeOf(action: ActionType): Promise<Mode> {
  if (Date.now() - cache.at > 1000) {
    const rows = await all(pool, 'SELECT action_type, mode FROM autonomy_rules');
    cache = { at: Date.now(), modes: Object.fromEntries(rows.map((r) => [r.action_type, r.mode])) };
  }
  return cache.modes[action] ?? 'APPROVAL';
}
export function invalidateModes() { cache.at = 0; }

export interface DecisionInput {
  action: ActionType; ref: string; title: string; detail?: string;
  loadId?: string | null; productId?: string | null; locationId?: string | null; payload?: Record<string, unknown>;
}

/** Proposta para a coordenação. Uma pendência por objeto: repetir não duplica. */
export async function propose(d: DecisionInput, db: Db | typeof pool = pool) {
  await db.query(
    `INSERT INTO control_decisions (action_type, status, ref_key, load_id, product_id, location_id, title, detail, payload)
     VALUES ($1, 'PENDING', $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (action_type, ref_key) WHERE status = 'PENDING' DO NOTHING`,
    [d.action, d.ref, d.loadId ?? null, d.productId ?? null, d.locationId ?? null, d.title, d.detail ?? null, JSON.stringify(d.payload ?? {})]);
}

/** Registro do que o sistema fez sozinho (aparece no histórico da torre). */
export async function recordAuto(d: DecisionInput, db: Db | typeof pool = pool) {
  await db.query(
    `INSERT INTO control_decisions (action_type, status, ref_key, load_id, product_id, location_id, title, detail, payload,
                                    decided_at, decided_by_name)
     VALUES ($1, 'AUTO', $2, $3, $4, $5, $6, $7, $8, NOW(), 'Sistema (automático)')`,
    [d.action, d.ref, d.loadId ?? null, d.productId ?? null, d.locationId ?? null, d.title, d.detail ?? null, JSON.stringify(d.payload ?? {})]);
}

/** A pendência perdeu o sentido (a carga já foi liberada por outro caminho, a contagem já foi resolvida...). */
export async function obsolete(action: ActionType, keepRefs: string[]) {
  await pool.query(
    `UPDATE control_decisions SET status = 'OBSOLETE', decided_at = NOW(), decided_by_name = 'Sistema (não se aplica mais)'
      WHERE action_type = $1 AND status = 'PENDING' AND NOT (ref_key = ANY($2::text[]))`, [action, keepRefs]);
}

/** Rejeitada há pouco: não propor de novo por alguns minutos (evita insistir no que a coordenação recusou). */
export async function recentlyRejected(action: ActionType, ref: string, minutes = 10) {
  const r = await one(pool,
    `SELECT 1 AS x FROM control_decisions WHERE action_type = $1 AND ref_key = $2 AND status = 'REJECTED'
        AND decided_at > NOW() - make_interval(mins => $3) LIMIT 1`, [action, ref, minutes]);
  return !!r;
}

/** Usuário técnico das ações automáticas (não loga: active = false). */
let systemUser: string | null = null;
export async function systemUserId(): Promise<string> {
  if (systemUser) return systemUser;
  await pool.query(
    `INSERT INTO users (warehouse_id, badge_code, full_name, pin_hash, role, active)
     SELECT (SELECT id FROM warehouses ORDER BY code LIMIT 1), 'SISTEMA-TORRE', 'Torre de controle (automático)',
            crypt(gen_random_uuid()::text, gen_salt('bf', 8)), 'COORDINATOR', FALSE
     ON CONFLICT (badge_code) DO NOTHING`);
  systemUser = (await one(pool, `SELECT id FROM users WHERE badge_code = 'SISTEMA-TORRE'`)).id as string;
  return systemUser;
}
