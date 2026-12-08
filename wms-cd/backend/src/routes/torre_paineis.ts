import type { FastifyInstance } from 'fastify';
import { pool, one, all } from '../lib/db.js';
import { requireRole, RBAC } from '../lib/auth.js';
import { bad } from '../lib/errors.js';

/**
 * Painéis de números da Torre e proposta de slotting:
 *  GET /torre/paineis  -> ocupação do armazém, alertas de estoque (validade, quarentena, parados) e números da operação
 *  (a proposta de slotting fica em routes/slotting.ts)
 */
const M3_POSICAO = 1.2 * 1.0 * 1.4;   // palete PBR 1,20 x 1,00 com até 1,40 m de altura (estimativa por posição de pulmão)
const PARADO_DIAS = 180;

const VELOCIDADES = [0, 1, 2, 4, 10];

export default async function torrePaineisRoutes(app: FastifyInstance) {
  const view = { preHandler: requireRole(RBAC.view) };

  /** Velocidade da operação simulada: 0 = pausada, 1 = ritmo real, 2/4/10 = acelerada. O simulador lê a cada 2 s. */
  app.get('/torre/simulacao', view, async () => {
    const r = await one(pool, `SELECT value FROM sim_settings WHERE key = 'velocidade'`).catch(() => null);
    return { velocidade: Number(r?.value ?? 1) };
  });
  app.post('/torre/simulacao', { preHandler: requireRole(RBAC.approve) }, async (req) => {
    const v = Number((req.body as { velocidade?: number })?.velocidade);
    if (!VELOCIDADES.includes(v)) throw bad('VELOCIDADE', `Velocidade: ${VELOCIDADES.join(', ')}.`);
    await pool.query(`INSERT INTO sim_settings (key, value, updated_at) VALUES ('velocidade', $1, NOW())
                      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [JSON.stringify(v)]);
    return { velocidade: v, severity: 'INFO', message: v === 0 ? 'Operação pausada' : `Velocidade ${v}×` };
  });

  app.get('/torre/paineis', view, async () => {
    // ---------------- ocupação ----------------
    const pos = await all(pool,
      `SELECT l.zone AS deposito,
              COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM stock_quants q WHERE q.location_id = l.id AND q.qty_on_hand > 0))::int AS ocupadas
         FROM locations l
        WHERE l.usage = 'BULK_STORAGE' AND NOT l.is_virtual AND l.active AND l.aisle IS NOT NULL
          AND (l.is_putaway_allowed OR EXISTS (SELECT 1 FROM stock_quants q WHERE q.location_id = l.id AND q.qty_on_hand > 0))
        GROUP BY 1 ORDER BY 2 DESC`);
    const total = pos.reduce((a, r) => a + r.total, 0), ocup = pos.reduce((a, r) => a + r.ocupadas, 0);
    const apanha = await one(pool,
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM stock_quants q WHERE q.location_id = r.location_id AND q.product_id = r.product_id AND q.qty_on_hand > 0))::int AS com_saldo
         FROM sku_location_rules r`);
    const docas = await one(pool,
      `SELECT (SELECT COUNT(*) FROM locations WHERE usage = 'SHIPPING_DOCK' AND NOT is_virtual)::int AS total,
              COUNT(DISTINCT dock_location_id)::int AS em_uso
         FROM shipment_loads WHERE status NOT IN ('PLANNED','DISPATCHED','CANCELLED')`);
    const ocupacao = {
      posicoes: total, ocupadas: ocup, livres: total - ocup, pct: total ? Math.round((1000 * ocup) / total) / 10 : 0,
      m3_livre: Math.round((total - ocup) * M3_POSICAO), por_deposito: pos, apanha, docas,
    };

    // ---------------- alertas de estoque (cada um com a lista de endereços para piscar no 3D) ----------------
    const base = `FROM stock_quants q JOIN locations l ON l.id = q.location_id JOIN products p ON p.id = q.product_id
                  LEFT JOIN lots lt ON lt.id = q.lot_id LEFT JOIN lpns x ON x.id = q.lpn_id
                 WHERE q.qty_on_hand > 0 AND NOT l.is_virtual AND l.aisle IS NOT NULL`;
    const cols = `l.barcode AS endereco, p.sku, p.description AS produto, q.qty_on_hand AS qtd, x.lpn_code AS palete, lt.lot_number AS lote, lt.expiration_date AS validade`;
    const [vencidos, vencem, quarentena, avaria, parados] = await Promise.all([
      all(pool, `SELECT ${cols}, (CURRENT_DATE - lt.expiration_date) AS dias ${base}
                  AND (q.status = 'EXPIRED' OR lt.expiration_date < CURRENT_DATE) ORDER BY lt.expiration_date, l.barcode`),
      all(pool, `SELECT ${cols}, (lt.expiration_date - CURRENT_DATE) AS dias ${base}
                  AND q.status = 'AVAILABLE' AND lt.expiration_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 7 ORDER BY lt.expiration_date, l.barcode`),
      all(pool, `SELECT ${cols}, NULL::int AS dias ${base} AND q.status IN ('QC_HOLD','BLOCKED') ORDER BY l.barcode`),
      all(pool, `SELECT ${cols}, NULL::int AS dias ${base} AND q.status = 'DAMAGED' ORDER BY l.barcode`),
      all(pool, `WITH ult AS (SELECT COALESCE(CASE WHEN m.lpn_change THEN m.dest_lpn_id END, m.lpn_id) AS lpn_id, MAX(m.executed_at) AS em
                                FROM stock_moves m WHERE m.lpn_id IS NOT NULL GROUP BY 1)
                 SELECT ${cols}, (CURRENT_DATE - u.em::date) AS dias
                   FROM stock_quants q JOIN locations l ON l.id = q.location_id JOIN products p ON p.id = q.product_id
                   JOIN ult u ON u.lpn_id = q.lpn_id
                   LEFT JOIN lots lt ON lt.id = q.lot_id LEFT JOIN lpns x ON x.id = q.lpn_id
                  WHERE q.qty_on_hand > 0 AND NOT l.is_virtual AND l.aisle IS NOT NULL AND q.status = 'AVAILABLE'
                    AND u.em < NOW() - INTERVAL '${PARADO_DIAS} days'
                  ORDER BY u.em`),
    ]);
    const tipo = (rows: any[], limite = 400) => ({ n: rows.length, enderecos: [...new Set(rows.map((r) => r.endereco))], itens: rows.slice(0, limite) });
    const alertas = {
      vencido: tipo(vencidos), vence7: tipo(vencem), quarentena: tipo(quarentena), avaria: tipo(avaria),
      parado: tipo(parados.sort((a, b) => b.dias - a.dias)),
    };

    // ---------------- operação do turno (desde a meia-noite) ----------------
    const op = await one(pool,
      `SELECT (SELECT COUNT(*) FROM stock_moves WHERE executed_at >= CURRENT_DATE AND reference_doc NOT LIKE 'SEED%')::int AS movimentacoes,
              (SELECT COUNT(*) FROM warehouse_tasks WHERE task_type = 'PICK' AND status = 'COMPLETED' AND completed_at >= CURRENT_DATE)::int AS separadas,
              (SELECT COUNT(*) FROM warehouse_tasks WHERE task_type = 'PACK' AND status = 'COMPLETED' AND completed_at >= CURRENT_DATE)::int AS conferidas,
              (SELECT COUNT(*) FROM warehouse_tasks WHERE task_type IN ('VERT_DOWN','HORIZ','REPOS_FLOW','REPLENISH') AND status = 'COMPLETED' AND completed_at >= CURRENT_DATE)::int AS reposicoes,
              (SELECT COUNT(*) FROM shipment_loads WHERE status = 'DISPATCHED')::int AS cargas_despachadas`);
    // etapas de cada carga em andamento: separação -> conferência -> carregamento
    const etapas = await all(pool,
      `SELECT s.id, s.load_number AS carga, s.status,
              COUNT(*) FILTER (WHERE t.task_type = 'PICK')::int AS pick_total,
              COUNT(*) FILTER (WHERE t.task_type = 'PICK' AND t.status IN ('COMPLETED','SHORTED'))::int AS pick_ok,
              COUNT(*) FILTER (WHERE t.task_type = 'PACK')::int AS pack_total,
              COUNT(*) FILTER (WHERE t.task_type = 'PACK' AND t.status IN ('COMPLETED','SHORTED'))::int AS pack_ok,
              (SELECT COUNT(*) FROM outbound_packages k WHERE k.load_id = s.id)::int AS vol_total,
              (SELECT COUNT(*) FROM outbound_packages k WHERE k.load_id = s.id AND k.loaded_at IS NOT NULL)::int AS vol_ok
         FROM shipment_loads s LEFT JOIN warehouse_tasks t ON t.load_id = s.id
        WHERE s.status IN ('WAVED','PICKING','PACKING','STAGED','LOADING')
        GROUP BY s.id ORDER BY s.planned_departure_at`);
    return { ocupacao, alertas, operacao: { ...op, etapas } };
  });
}
