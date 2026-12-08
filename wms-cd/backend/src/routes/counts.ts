import type { FastifyInstance } from 'fastify';
import { one, all, pool, type Db } from '../lib/db.js';
import { bad, conflict, forbidden, notFound } from '../lib/errors.js';
import { requireRole, RBAC } from '../lib/auth.js';
import { idempotent } from '../lib/idem.js';
import { derivedUuid } from '../lib/ids.js';
import { audit, outbox } from '../lib/ops.js';
import { applyAdjustment, approveCount } from '../lib/actions.js';

/** Acima desta diferença (em unidades) o ajuste vai para a alçada do coordenador. */
const AUTO_APPROVE_LIMIT = Number(process.env.COUNT_AUTO_APPROVE_UNITS ?? 60);

export default async function countRoutes(app: FastifyInstance) {
  /** Contagem cega: o auditor recebe endereço e produto, nunca a quantidade do sistema. */
  app.post('/rf/counts/claim', { preHandler: requireRole(RBAC.count) }, async (req, reply) =>
    idempotent(req, reply, 'POST /rf/counts/claim', async (db) => {
      const c = await one(db,
        `SELECT c.id FROM cycle_count_tasks c
          WHERE c.warehouse_id = $1 AND (c.status = 'PENDING' OR (c.status = 'IN_PROGRESS' AND c.counted_by = $2))
          ORDER BY (c.counted_by = $2) DESC NULLS LAST, c.created_at LIMIT 1 FOR UPDATE SKIP LOCKED`,
        [req.user!.warehouseId, req.user!.id]);
      if (!c) return { count: null, severity: 'INFO', message: 'Sem contagens pendentes.' };
      await db.query(`UPDATE cycle_count_tasks SET status = 'IN_PROGRESS', counted_by = $2 WHERE id = $1`, [c.id, req.user!.id]);
      const v = await one(db,
        `SELECT c.id, c.trigger_source, l.barcode AS location, l.check_digit, p.sku, p.description
           FROM cycle_count_tasks c JOIN locations l ON l.id = c.location_id JOIN products p ON p.id = c.product_id
          WHERE c.id = $1`, [c.id]);
      return { count: v, severity: 'INFO' };
    }));

  app.post('/rf/counts/:id/submit', { preHandler: requireRole(RBAC.count) }, async (req, reply) =>
    idempotent(req, reply, 'POST /rf/counts/:id/submit', async (db, key) => {
      const { id } = req.params as { id: string };
      const { countedQty } = (req.body ?? {}) as { countedQty?: number };
      const counted = Number(countedQty);
      if (!Number.isFinite(counted) || counted < 0) throw bad('COUNT_QTY', 'Informe a quantidade contada.');
      const c = await one(db, 'SELECT * FROM cycle_count_tasks WHERE id = $1 FOR UPDATE', [id]);
      if (!c) throw notFound('Contagem');
      if (c.status !== 'IN_PROGRESS' || c.counted_by !== req.user!.id) throw forbidden('Esta contagem não está com você.');
      const sys = await one(db, `SELECT COALESCE(SUM(qty_on_hand), 0) AS q FROM stock_quants
                                   WHERE location_id = $1 AND product_id = $2 AND status = 'AVAILABLE' AND lpn_id IS NULL`,
                            [c.location_id, c.product_id]);
      const variance = counted - Number(sys.q);
      if (Math.abs(variance) > AUTO_APPROVE_LIMIT) {
        await db.query(`UPDATE cycle_count_tasks SET counted_qty = $2, status = 'PENDING_APPROVAL' WHERE id = $1`, [id, counted]);
        await outbox(db, 'COUNT_PENDING_APPROVAL', id, { variance });
        await audit(db, 'CYCLE_COUNT', id, 'COUNT_SUBMITTED', req.user!.id, { counted, system: Number(sys.q), variance, pending: true });
        return { status: 'PENDING_APPROVAL', variance, severity: 'WARNING', message: 'Diferença acima da alçada: aguarda o coordenador.' };
      }
      const r = await applyAdjustment(db, c, counted, req.user!.id, key);
      await db.query(`UPDATE cycle_count_tasks SET counted_qty = $2, status = 'APPROVED', approved_by = $3, resolved_at = NOW() WHERE id = $1`,
        [id, counted, req.user!.id]);
      await db.query(`UPDATE locations SET is_pickable = TRUE WHERE id = $1 AND usage IN ('PICKING','FLOW_RACK')`, [c.location_id]);
      await audit(db, 'CYCLE_COUNT', id, 'COUNT_ADJUSTED', req.user!.id, { counted, ...r });
      return { status: 'APPROVED', variance, adjusted: r.adjusted, severity: 'INFO', message: 'Contagem registrada. Endereço liberado.' };
    }));

  app.get('/cycle-counts/pending-approval', { preHandler: requireRole(RBAC.approve) }, async () =>
    all(pool, `SELECT c.id, l.barcode AS location, p.sku, c.system_qty_snapshot, c.counted_qty, c.created_at
                 FROM cycle_count_tasks c JOIN locations l ON l.id = c.location_id JOIN products p ON p.id = c.product_id
                WHERE c.status = 'PENDING_APPROVAL' ORDER BY c.created_at`));

  app.post('/cycle-counts/:id/approve', { preHandler: requireRole(RBAC.approve) }, async (req, reply) =>
    idempotent(req, reply, 'POST /cycle-counts/:id/approve', async (db, key) => {
      const { id } = req.params as { id: string };
      const r = await approveCount(db, id, req.user!.id, key);
      return { status: 'APPROVED', adjusted: r.adjusted, severity: 'INFO' };
    }));
}
