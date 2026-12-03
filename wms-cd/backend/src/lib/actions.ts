import { one, all, type Db } from './db.js';
import { conflict, notFound } from './errors.js';
import { derivedUuid } from './ids.js';
import { advanceLoad, audit, linkNewTasks } from './ops.js';

/**
 * Ações de gestão usadas por dois caminhos: a rota da API (coordenador bipando)
 * e a torre de controle (decisão automática ou aprovada). Mesma regra, um lugar só.
 */

/** Libera o lote da carga: cria o lote, aloca as linhas e gera as tarefas de separação. */
export async function releaseWave(db: Db, id: string, actorId: string) {
  const load = await one(db, 'SELECT * FROM shipment_loads WHERE id = $1 FOR UPDATE', [id]);
  if (!load) throw notFound('Carga');
  if (load.status !== 'PLANNED') throw conflict('WAVE_ALREADY_RELEASED', `A carga ${load.load_number} já está em ${load.status}.`);
  // Um box atende uma carga por vez: o saldo na doca é da carga que está nele.
  const busy = await one(db,
    `SELECT load_number FROM shipment_loads
      WHERE dock_location_id = $1 AND id <> $2 AND status IN ('WAVED','PICKING','PACKING','STAGED','LOADING')`,
    [load.dock_location_id, id]);
  if (busy) throw conflict('BOX_BUSY', `O box desta carga ainda está com a carga ${busy.load_number}.`);

  const wave = await one(db,
    `INSERT INTO waves (warehouse_id, wave_code, picking_strategy, status, created_by)
     VALUES ($1, $2, 'DISCRETE', 'ALLOCATING', $3) RETURNING id, wave_code`,
    [load.warehouse_id, `LOTE-${load.load_number}`, actorId]);
  await db.query('UPDATE outbound_orders SET wave_id = $2 WHERE load_id = $1', [id, wave.id]);

  const lines = await all(db,
    `SELECT ol.id FROM outbound_order_lines ol JOIN outbound_orders o ON o.id = ol.order_id
      WHERE o.load_id = $1 ORDER BY o.delivery_sequence DESC, ol.id`, [id]);
  let allocated = 0, missing = 0, replenish = 0;
  for (const l of lines) {
    const r = await one(db, 'SELECT fn_allocate_order_line($1, $2, $3) AS r', [wave.id, l.id, load.dock_location_id]);
    allocated += Number(r.r.allocated);
    missing += Number(r.r.unallocated_remaining);
    if (r.r.replenish_triggered) replenish++;
  }
  await linkNewTasks(db, wave.id);
  await db.query(`UPDATE waves SET status = 'RELEASED', released_at = NOW() WHERE id = $1`, [wave.id]);
  await advanceLoad(db, id, 'WAVED');
  const tasks = await one(db, `SELECT COUNT(*)::int AS n FROM warehouse_tasks WHERE load_id = $1 AND task_type = 'PICK'`, [id]);
  await audit(db, 'LOAD', id, 'WAVE_RELEASED', actorId, { wave: wave.wave_code, allocated, missing, tasks: tasks.n });
  return {
    wave: wave.wave_code, lines: lines.length, pickTasks: tasks.n, allocatedQty: allocated,
    waitingReplenishmentQty: missing, linesNeedingReplenishment: replenish, severity: missing > 0 ? 'WARNING' : 'INFO',
  };}

/** Ajuste de estoque da contagem (falta sai do saldo livre; sobra entra no lote mais recente). */
export async function applyAdjustment(db: Db, c: any, counted: number, actorId: string, key: string) {
  const quants = await all(db,
    `SELECT q.*, lt.expiration_date FROM stock_quants q LEFT JOIN lots lt ON lt.id = q.lot_id
      WHERE q.location_id = $1 AND q.product_id = $2 AND q.status = 'AVAILABLE' AND q.lpn_id IS NULL
      ORDER BY lt.expiration_date DESC NULLS LAST, q.lot_id NULLS FIRST`, [c.location_id, c.product_id]);
  const system = quants.reduce((s, q) => s + Number(q.qty_on_hand), 0);
  let diff = counted - system;
  const loss = await one(db, `SELECT id FROM locations WHERE usage = 'INVENTORY_LOSS' LIMIT 1`);
  let i = 0, adjusted = 0;
  if (diff < 0) {
    // falta: tira do saldo LIVRE (o reservado pertence a tarefas que ainda vão ser bipadas)
    for (const q of quants) {
      if (diff >= 0) break;
      const free = Number(q.qty_on_hand) - Number(q.qty_reserved);
      const take = Math.min(free, -diff);
      if (take <= 0) continue;
      await db.query(
        `SELECT fn_execute_stock_move($1, 'CYCLE_COUNT_ADJ', $2, $3, NULL, $4, $5, 'AVAILABLE', 'AVAILABLE', $6, $7, 'CONTAGEM', $8)`,
        [derivedUuid(key, `adj-${i++}`), c.product_id, q.lot_id, c.location_id, loss.id, take, `CC-${c.id.slice(0, 8)}`, actorId]);
      diff += take; adjusted -= take;
    }
  } else if (diff > 0) {
    // sobra: entra no lote mais recente do endereço (ou sem lote)
    const lot = quants[0]?.lot_id ?? null;
    await db.query(
      `SELECT fn_execute_stock_move($1, 'CYCLE_COUNT_ADJ', $2, $3, NULL, $4, $5, 'AVAILABLE', 'AVAILABLE', $6, $7, 'CONTAGEM', $8)`,
      [derivedUuid(key, 'adj-in'), c.product_id, lot, loss.id, c.location_id, diff, `CC-${c.id.slice(0, 8)}`, actorId]);
    adjusted = diff; diff = 0;
  }
  return { system, adjusted, unresolved: diff };
}

/** Aprova a contagem que estava na alçada do coordenador e libera o endereço. */
export async function approveCount(db: Db, id: string, approverId: string, key: string) {
  const c = await one(db, 'SELECT * FROM cycle_count_tasks WHERE id = $1 FOR UPDATE', [id]);
  if (!c) throw notFound('Contagem');
  if (c.status !== 'PENDING_APPROVAL') throw conflict('COUNT_STATUS', `Contagem está ${c.status}.`);
  const r = await applyAdjustment(db, c, Number(c.counted_qty), approverId, key);
  await db.query(`UPDATE cycle_count_tasks SET status = 'APPROVED', approved_by = $2, resolved_at = NOW() WHERE id = $1`, [id, approverId]);
  await db.query(`UPDATE locations SET is_pickable = TRUE WHERE id = $1 AND usage IN ('PICKING','FLOW_RACK')`, [c.location_id]);
  await audit(db, 'CYCLE_COUNT', id, 'COUNT_APPROVED', c.counted_by, { ...r }, approverId);
  return r;
}
