import { pool, withTx, one, all } from '../lib/db.js';
import { closeOrdersAndStage, linkNewTasks, outbox } from '../lib/ops.js';
import { modeOf, propose, recordAuto, recentlyRejected, obsolete } from '../lib/autonomy.js';

/**
 * Planejador (1 instância por vez, advisory lock):
 *  1. linha de lote liberado sem alocação -> aloca se a apanha tem saldo livre;
 *  2. sem saldo na apanha -> cria ressuprimento URGENTE (palete do pulmão, FEFO);
 *  3. sem saldo nem no pulmão -> CORTE da linha (ruptura de estoque), avisando o ERP;
 *  4. ressuprimento PREVENTIVO pela regra Min/Max (vw_replenishment_needs).
 * Ressuprimento e corte respeitam a autonomia da torre: AUTO executa, APPROVAL propõe à coordenação.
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
          ORDER BY l.control_priority DESC, l.is_24h DESC, l.planned_departure_at, ol.id
          LIMIT 1000`);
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

      const keepRep: string[] = [], keepCut: string[] = [];
      for (const [productId, d] of demandByProduct) {
        const open = await one(pool,
          `SELECT COALESCE(SUM(COALESCE(repor_qty, qty_expected)), 0) AS q FROM warehouse_tasks
            WHERE task_type IN ('REPLENISH','VERT_DOWN','HORIZ','REPOS_FLOW') AND product_id = $1 AND status IN ('PENDING','ASSIGNED','IN_PROGRESS')`, [productId]);
        const need = d.qty - Number(open.q);
        if (need <= 0) continue; // já tem palete descendo
        const prod = await one(pool, 'SELECT sku, description FROM products WHERE id = $1', [productId]);
        if ((await findPallets(productId, 1)).length > 0) {
          if (await modeOf('REPLENISH') === 'AUTO') {
            const created = await createReplenishments(productId, need, 2, 3);
            stats.replenish += created.count;
            if (created.count) await recordAuto({ action: 'REPLENISH', ref: `urgente:${productId}`, productId,
              title: `Desceu ${created.count} palete(s) de ${prod.sku} para a apanha`, detail: `${prod.description} · faltavam ${need} un. para cargas em separação` });
          } else {
            keepRep.push(`urgente:${productId}`);
            await propose({ action: 'REPLENISH', ref: `urgente:${productId}`, productId,
              title: `Descer palete de ${prod.sku} para a apanha`, detail: `${prod.description} · faltam ${need} un. para cargas em separação`,
              payload: { qty: need, priority: 2, maxPallets: 3 } });
          }
        } else if (Number(open.q) === 0) {
          const lines = await all(pool,
            `SELECT DISTINCT l.load_number FROM outbound_order_lines ol JOIN outbound_orders o ON o.id = ol.order_id
               JOIN shipment_loads l ON l.id = o.load_id
              WHERE ol.product_id = $1 AND l.status IN ('WAVED','PICKING','PACKING')
                AND ol.qty_ordered - ol.qty_allocated - ol.qty_shorted > 0`, [productId]);
          const cargas = lines.map((x) => x.load_number).join(', ');
          if (await modeOf('CUT_LINE') === 'AUTO') {
            const n = await cutProduct(productId);
            stats.cut += n;
            if (n) await recordAuto({ action: 'CUT_LINE', ref: productId, productId,
              title: `Cortou ${prod.sku} em ${n} item(ns) de pedido`, detail: `${prod.description} · sem saldo · cargas ${cargas}` });
          } else if (!(await recentlyRejected('CUT_LINE', productId))) {
            keepCut.push(productId);
            await propose({ action: 'CUT_LINE', ref: productId, productId,
              title: `Cortar ${prod.sku} (sem estoque)`, detail: `${prod.description} · sem saldo na apanha nem no pulmão · cargas ${cargas}`,
              payload: { loads: lines.map((x) => x.load_number) } });
          }
        }
      }

      const minmax = await all(pool, 'SELECT product_id, dest_picking_loc, qty_to_replenish FROM vw_replenishment_needs');
      const auto = await modeOf('REPLENISH') === 'AUTO';
      for (const m of minmax) {
        const open = await one(pool,
          `SELECT COUNT(*)::int AS n FROM warehouse_tasks
            WHERE task_type IN ('REPLENISH','VERT_DOWN','HORIZ','REPOS_FLOW') AND product_id = $1 AND status IN ('PENDING','ASSIGNED','IN_PROGRESS')`, [m.product_id]);
        if (open.n > 0) continue;
        if (auto) {
          const c = await createReplenishments(m.product_id, Number(m.qty_to_replenish), 6, 1);
          stats.replenish += c.count;
        }
        // em modo APROVAÇÃO o preventivo não vira proposta (seriam centenas): só o urgente, que trava carga, é proposto.
      }
      await obsolete('REPLENISH', keepRep);
      await obsolete('CUT_LINE', keepCut);
    } finally {
      await client.query(`SELECT pg_advisory_unlock(hashtext('wms_planner'))`);
    }
  } finally {
    client.release();
  }
  return stats;
}

/** Paletes lacrados no pulmão, com validade boa e sem tarefa aberta (FEFO). */
async function findPallets(productId: string, maxPallets: number) {
  const prod = await one(pool, 'SELECT COALESCE(min_shelf_life_outbound_days, 0) AS d FROM products WHERE id = $1', [productId]);
  return all(pool,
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
}

export async function createReplenishments(productId: string, qtyNeeded: number, priority: number, maxPallets: number) {
  const face = await one(pool, 'SELECT location_id FROM sku_location_rules WHERE product_id = $1 LIMIT 1', [productId]);
  if (!face) return { count: 0, qty: 0 };
  const pallets = await findPallets(productId, maxPallets);
  let count = 0, qty = 0;
  for (const p of pallets) {
    if (qty >= qtyNeeded && count > 0) break;
    // CD real: a empilhadeira desce o palete até a tag no chão do prédio; o jet leva o que falta até a apanha
    const tag = await one(pool,
      `SELECT c.id FROM locations s JOIN locations c ON c.aisle = s.aisle AND c.bay = s.bay AND c.level = '00' AND c.usage = 'TRANSIT'
        WHERE s.id = $1 LIMIT 1`, [p.location_id]);
    if (tag) {
      const repor = Math.max(1, Math.min(Number(p.qty_on_hand), qtyNeeded - qty));
      await pool.query(
        `INSERT INTO warehouse_tasks (warehouse_id, task_type, zone, priority, product_id, lot_id, lpn_id,
                                      source_location_id, dest_location_id, qty_expected, face_location_id, origin_location_id, repor_qty)
         VALUES ($1, 'VERT_DOWN', $2, $3, $4, $5, $6, $7, $8, $9, $10, $7, $11)`,
        [p.warehouse_id, p.zone, priority, productId, p.lot_id, p.lpn_id, p.location_id, tag.id, p.qty_on_hand, face.location_id, repor]);
      count++; qty += repor;
      continue;
    }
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
export async function cutProduct(productId: string): Promise<number> {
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
