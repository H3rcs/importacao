import type { FastifyInstance } from 'fastify';
import { one, all, pool } from '../lib/db.js';
import { bad, conflict, notFound } from '../lib/errors.js';
import { requireRole, RBAC } from '../lib/auth.js';
import { idempotent } from '../lib/idem.js';
import { derivedUuid } from '../lib/ids.js';
import { audit, outbox } from '../lib/ops.js';

export default async function inventoryRoutes(app: FastifyInstance) {
  /** Reporte rápido de avaria: a caixa vira DAMAGED no mesmo endereço (sai do disponível na hora). */
  app.post('/rf/inventory/damage', { preHandler: requireRole(RBAC.damage) }, async (req, reply) =>
    idempotent(req, reply, 'POST /rf/inventory/damage', async (db, key) => {
      const { location, sku, qty, reason } = (req.body ?? {}) as { location?: string; sku?: string; qty?: number; reason?: string };
      const n = Number(qty);
      if (!location || !sku || !(n > 0)) throw bad('DAMAGE_INPUT', 'Bipe o endereço, o produto e informe a quantidade.');
      const loc = await one(db, 'SELECT id FROM locations WHERE barcode = $1', [location]);
      const prod = await one(db, 'SELECT id FROM products WHERE sku = $1', [sku]);
      if (!loc || !prod) throw notFound('Endereço ou produto');
      const qs = await all(db,
        `SELECT lot_id, lpn_id, qty_on_hand - qty_reserved AS free FROM stock_quants
          WHERE location_id = $1 AND product_id = $2 AND status = 'AVAILABLE' AND qty_on_hand - qty_reserved > 0
          ORDER BY lpn_id NULLS FIRST, lot_id NULLS FIRST`, [loc.id, prod.id]);
      let left = n, i = 0;
      for (const q of qs) {
        if (left <= 0) break;
        const take = Math.min(left, Number(q.free));
        await db.query(
          `SELECT fn_execute_stock_move($1, 'STATUS_CHANGE', $2, $3, $4, $5, $5, 'AVAILABLE', 'DAMAGED', $6, $7, $8, $9)`,
          [derivedUuid(key, `dmg-${i++}`), prod.id, q.lot_id, q.lpn_id, loc.id, take, 'AVARIA', reason ?? 'AVARIA', req.user!.id]);
        left -= take;
      }
      if (left === n) throw conflict('NO_FREE_STOCK', 'Não há saldo livre deste produto neste endereço.');
      await audit(db, 'LOCATION', loc.id, 'DAMAGE_REPORTED', req.user!.id, { sku, qty: n - left, reason: reason ?? null });
      await outbox(db, 'DAMAGE_REPORTED', loc.id, { location, sku, qty: n - left });
      return { ok: true, damaged: n - left, severity: 'INFO' };
    }));

  /** Consulta de endereço (leitura). */
  app.get('/inventory/location/:barcode', { preHandler: requireRole(RBAC.view) }, async (req) => {
    const { barcode } = req.params as { barcode: string };
    const loc = await one(pool, 'SELECT id, barcode, usage, zone, is_pickable, check_digit FROM locations WHERE barcode = $1', [barcode]);
    if (!loc) throw notFound('Endereço');
    const quants = await all(pool,
      `SELECT p.sku, p.description, q.status, q.qty_on_hand, q.qty_reserved, lt.lot_number, lt.expiration_date, x.lpn_code
         FROM stock_quants q JOIN products p ON p.id = q.product_id
         LEFT JOIN lots lt ON lt.id = q.lot_id LEFT JOIN lpns x ON x.id = q.lpn_id
        WHERE q.location_id = $1 AND q.qty_on_hand > 0 ORDER BY p.sku`, [loc.id]);
    return { location: loc, quants };
  });
}
