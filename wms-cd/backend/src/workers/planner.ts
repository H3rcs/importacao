import { pool, withTx, one, all } from '../lib/db.js';
import { closeOrdersAndStage, linkNewTasks, outbox } from '../lib/ops.js';

/**
 * Planejador (1 instância por vez, advisory lock):
 *  1. linha de onda liberada sem alocação -> aloca se a apanha tem saldo livre;
 *  2. sem saldo na apanha -> cria ressuprimento URGENTE (palete do pulmão, FEFO);
 *  3. sem saldo nem no pulmão -> CORTE da linha (ruptura de estoque), avisando o ERP;
 *  4. ressuprimento PREVENTIVO pela regra Min/Max (vw_replenishment_needs).
 */
export async function plannerTick(): Promise<{ allocated: number; replenish: number; cut: number }> {
  const client = await pool.connect();
  const stats = { allocated: 0, replenish: 0, cut: 0 };
  try {
    const got = await one(client, `SELECT pg_try_advisory_lock(hashtext('wms_planner')) AS ok`);
    if (!got.ok) return stats;
    try {
      const pending = await all(pool,
        `SELECT ol.id AS line_id, ol.product_id, o.wave_id, l.id AS load_id, l.dock_location_id, l.warehouse_id,
                ol.qty_ordered - ol.qty_allocated - ol.qty_shorted AS remaining
           FROM outbound_order_lines ol
           JOIN outbound_orders o ON o.id = ol.order_id
           JOIN shipment_loads l ON l.id = o.load_id
          WHERE l.status IN ('WAVED','PICKING','PACKING') AND o.wave_id IS NOT NULL
            AND ol.qty_ordered - ol.qty_allocated - ol.qty_shorted > 0
          ORDER BY l.is_24h DESC, l.planned_departure_at, ol.id
          LIMIT 200`);
      const demandByProduct = new Map<string, { wh: string; qty: number }>();
      for (const p of pending) {
        const free = await one(pool,
          `SELECT COALESCE(SUM(q.qty_on_hand - q.qty_reserved), 0) AS free
             FROM stock_quants q JOIN locations loc ON loc.id = q.location_id
            WHERE q.product_id = $1 AND q.status = 'AVAILABLE' AND loc.is_pickable AND loc.active`, [p.product_id]);
        if (Number(free.free) > 0) {
          const got = await withTx(async (db) => {
            const r = await one(db, 'SELECT fn_allocate_order_line($1, $2, $3) AS r', [p.wave_id, p.line_id, p.dock_location_id]);
            await linkNewTasks(db, p.wave_id);
            return Number(r.r.allocated);
          });
          stats.allocated += got;
          // Saldo "livre" que a alocação recusou (ex.: lote com validade abaixo do mínimo de saída)
          // conta como falta: segue para ressuprimento com lote bom ou corte. Sem isso a linha ficaria presa.
          if (got > 0) continue;
        }
        const d = demandByProduct.get(p.product_id) ?? { wh: p.warehouse_id, qty: 0 };
        d.qty += Number(p.remaining);
        demandByProduct.set(p.product_id, d);
      }

      for (const [productId, d] of demandByProduct) {
        const open = await one(pool,
          `SELECT COALESCE(SUM(qty_expected), 0) AS q FROM warehouse_tasks
            WHERE task_type = 'REPLENISH' AND product_id = $1 AND status IN ('PENDING','ASSIGNED','IN_PROGRESS')`, [productId]);
        let need = d.qty - Number(open.q);
        if (need <= 0) continue; // já tem palete descendo
        const created = await createReplenishments(productId, need, 2, 3);
        stats.replenish += created.count;
        need -= created.qty;
        if (created.count === 0 && Number(open.q) === 0) {
          stats.cut += await cutProduct(productId);
        }
      }

      const minmax = await all(pool, 'SELECT product_id, dest_picking_loc, qty_to_replenish FROM vw_replenishment_needs');
      for (const m of minmax) {
        const open = await one(pool,
          `SELECT COUNT(*)::int AS n FROM warehouse_tasks
            WHERE task_type = 'REPLENISH' AND product_id = $1 AND status IN ('PENDING','ASSIGNED','IN_PROGRESS')`, [m.product_id]);
        if (open.n > 0) continue;
        const c = await createReplenishments(m.product_id, Number(m.qty_to_replenish), 6, 1);
        stats.replenish += c.count;
      }
    } finally {
      await client.query(`SELECT pg_advisory_unlock(hashtext('wms_planner'))`);
    }
  } finally {
    client.release();
  }
  return stats;
}

async function createReplenishments(productId: string, qtyNeeded: number, priority: number, maxPallets: number) {
  const face = await one(pool, 'SELECT location_id FROM sku_location_rules WHERE product_id = $1 LIMIT 1', [productId]);
  if (!face) return { count: 0, qty: 0 };
  const prod = await one(pool, 'SELECT COALESCE(min_shelf_life_outbound_days, 0) AS d FROM products WHERE id = $1', [productId]);
  const pallets = await all(pool,
    `SELECT q.lpn_id, q.lot_id, q.location_id, q.qty_on_hand, q.warehouse_id, loc.zone
       FROM stock_quants q
       JOIN locations loc ON loc.id = q.location_id
       JOIN lpns x ON x.id = q.lpn_id
       LEFT JOIN lots lt ON lt.id = q.lot_id
      WHERE q.product_id = $1 AND q.status = 'AVAILABLE' AND q.qty_on_hand > 0 AND q.qty_reserved = 0
        AND loc.usage = 'BULK_STORAGE' AND x.status = 'SEALED' AND x.parent_lpn_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM warehouse_tasks t WHERE t.lpn_id = q.lpn_id AND t.status IN ('PENDING','ASSIGNED','IN_PROGRESS'))
        AND (lt.expiration_date IS NULL OR lt.expiration_date >= CURRENT_DATE + $3::int)
      ORDER BY lt.expiration_date ASC NULLS LAST, x.created_at, q.lpn_id
      LIMIT $2`, [productId, maxPallets, Number(prod.d)]);
  let count = 0, qty = 0;
  for (const p of pallets) {
    if (qty >= qtyNeeded && count > 0) break;
    await pool.query(
      `INSERT INTO warehouse_tasks (warehouse_id, task_type, zone, priority, product_id, lot_id, lpn_id,
                                    source_location_id, dest_location_id, qty_expected)
       VALUES ($1, 'REPLENISH', $2, $3, $4, $5, $6, $7, $8, $9)`,
      [p.warehouse_id, p.zone, priority, productId, p.lot_id, p.lpn_id, p.location_id, face.location_id, p.qty_on_hand]);
    count++; qty += Number(p.qty_on_hand);
  }
  return { count, qty };
}

/** Corte: não há o produto nem na apanha nem no pulmão. A linha fecha cortada e o ERP é avisado. */
async function cutProduct(productId: string): Promise<number> {
  const lines = await all(pool,
    `SELECT ol.id, o.load_id FROM outbound_order_lines ol
       JOIN outbound_orders o ON o.id = ol.order_id JOIN shipment_loads l ON l.id = o.load_id
      WHERE ol.product_id = $1 AND l.status IN ('WAVED','PICKING','PACKING')
        AND ol.qty_ordered - ol.qty_allocated - ol.qty_shorted > 0`, [productId]);
  let n = 0;
  for (const ln of lines) {
    await withTx(async (db) => {
      await db.query('SELECT id FROM shipment_loads WHERE id = $1 FOR UPDATE', [ln.load_id]);
      const r = await one(db,
        `UPDATE outbound_order_lines SET qty_shorted = qty_shorted + (qty_ordered - qty_allocated - qty_shorted)
          WHERE id = $1 AND qty_ordered - qty_allocated - qty_shorted > 0
          RETURNING qty_shorted`, [ln.id]);
      if (!r) return;
      await outbox(db, 'ORDER_LINE_CUT', ln.id, { product_id: productId, reason: 'SEM_ESTOQUE' });
      await closeOrdersAndStage(db, ln.load_id);
      n++;
    });
  }
  return n;
}
