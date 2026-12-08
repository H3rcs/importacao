import { one, all, type Db } from './db.js';
import { conflict } from './errors.js';

export type LoadStatus = 'PLANNED' | 'WAVED' | 'PICKING' | 'PACKING' | 'STAGED' | 'LOADING' | 'DISPATCHED' | 'CANCELLED';
const LOAD_ORDER: LoadStatus[] = ['PLANNED', 'WAVED', 'PICKING', 'PACKING', 'STAGED', 'LOADING', 'DISPATCHED'];

/**
 * Avança a carga ATÉ o estado pedido, passando por cada etapa (o banco recusa salto).
 * Se a carga já está à frente, não faz nada. Trava a linha da carga.
 */
export async function advanceLoad(db: Db, loadId: string, target: LoadStatus): Promise<LoadStatus> {
  const l = await one(db, 'SELECT status FROM shipment_loads WHERE id = $1 FOR UPDATE', [loadId]);
  if (!l) throw conflict('LOAD_NOT_FOUND', 'Carga não encontrada.');
  let cur = l.status as LoadStatus;
  if (cur === 'CANCELLED') throw conflict('LOAD_CANCELLED', 'Carga cancelada.');
  while (LOAD_ORDER.indexOf(cur) < LOAD_ORDER.indexOf(target)) {
    const next: LoadStatus = LOAD_ORDER[LOAD_ORDER.indexOf(cur) + 1];
    await db.query(
      `UPDATE shipment_loads SET status = $2${next === 'DISPATCHED' ? ', dispatched_at = NOW()' : ''} WHERE id = $1`,
      [loadId, next]);
    cur = next;
  }
  return cur;
}

export async function audit(db: Db, entityType: string, entityId: string, action: string, actorId: string,
  payload: Record<string, unknown>, approvedBy?: string | null) {
  await db.query(
    `INSERT INTO audit_logs (entity_type, entity_id, action, actor_id, approved_by, payload) VALUES ($1,$2,$3,$4,$5,$6)`,
    [entityType, entityId, action, actorId, approvedBy ?? null, JSON.stringify(payload)]);
}

export async function outbox(db: Db, eventType: string, aggregateId: string, payload: Record<string, unknown>) {
  await db.query(`INSERT INTO integration_outbox (event_type, aggregate_id, payload) VALUES ($1,$2,$3)`,
    [eventType, aggregateId, JSON.stringify(payload)]);
}

/** Liga as tarefas recém-criadas pela alocação à carga e à linha do pedido. */
export async function linkNewTasks(db: Db, waveId: string) {
  await db.query(
    `UPDATE warehouse_tasks t
        SET load_id = o.load_id, order_line_id = a.order_line_id
       FROM stock_allocations a
       JOIN outbound_order_lines ol ON ol.id = a.order_line_id
       JOIN outbound_orders o ON o.id = ol.order_id
      WHERE a.task_id = t.id AND a.wave_id = $1 AND t.load_id IS NULL`, [waveId]);
  await assignMapas(db, waveId);
}

/**
 * Mapa de separação = CARGA.DEPÓSITO.PALETE. Fatia as tarefas de cada carga/depósito
 * no caminho de separação: 25 itens por palete; no flowrack, 12 itens por caixa.
 */
export async function assignMapas(db: Db, waveId: string) {
  await db.query(
    `WITH alvo AS (
       SELECT t.id, ld.load_number, t.zone,
              ROW_NUMBER() OVER (PARTITION BY t.load_id, t.zone ORDER BY (t.mapa IS NULL), t.created_at, s.pick_sequence, t.id) AS rn,
              (s.usage = 'FLOW_RACK') AS flow, t.mapa
         FROM warehouse_tasks t JOIN locations s ON s.id = t.source_location_id JOIN shipment_loads ld ON ld.id = t.load_id
        WHERE t.task_type = 'PICK' AND t.load_id IN (SELECT o.load_id FROM outbound_orders o WHERE o.wave_id = $1))
     UPDATE warehouse_tasks t
        SET mapa = a.load_number || '.' || CASE a.zone WHEN 'GRANDEZA' THEN '01' WHEN 'MIUDEZA' THEN '02' WHEN 'BLOCADO' THEN '03'
                                                       WHEN 'PESAVEIS' THEN '04' WHEN 'NOBRE' THEN '05' WHEN 'NOBRE_GRANDEZA' THEN '06' ELSE '00' END
                   || '.' || ((a.rn - 1) / CASE WHEN a.flow THEN 12 ELSE 25 END + 1)
       FROM alvo a WHERE a.id = t.id AND t.mapa IS NULL`, [waveId]);
}

/**
 * Pedido fechado (tudo separado/cortado e conferido) ganha volumes com etiqueta.
 * Carga com todos os pedidos fechados vai para STAGED (pronta para carregar).
 */
export async function closeOrdersAndStage(db: Db, loadId: string) {
  const ready = await all(db,
    `SELECT o.id, o.external_order_ref,
            SUM(ol.qty_picked) AS picked, COUNT(ol.id) AS lines
       FROM outbound_orders o
       JOIN outbound_order_lines ol ON ol.order_id = o.id
      WHERE o.load_id = $1 AND o.status <> 'PACKED'
      GROUP BY o.id
     HAVING BOOL_AND(ol.qty_picked + ol.qty_shorted >= ol.qty_ordered)
        AND NOT EXISTS (SELECT 1 FROM warehouse_tasks t JOIN outbound_order_lines x ON x.id = t.order_line_id
                         WHERE x.order_id = o.id AND t.status NOT IN ('COMPLETED','SHORTED','CANCELLED'))`,
    [loadId]);
  const load = await one(db, 'SELECT warehouse_id, dock_location_id, load_number FROM shipment_loads WHERE id = $1', [loadId]);
  for (const o of ready) {
    await db.query(`UPDATE outbound_orders SET status = 'PACKED' WHERE id = $1`, [o.id]);
    if (Number(o.picked) <= 0) continue; // pedido 100% cortado: sem volume
    const n = Math.max(1, Math.min(12, Math.ceil(Number(o.lines) * 1.4)));
    for (let i = 1; i <= n; i++) {
      const lpn = await one(db,
        `INSERT INTO lpns (warehouse_id, lpn_code, current_location_id, lpn_type, status)
         VALUES ($1, $2, $3, 'CARTON', 'SEALED') RETURNING id`,
        [load.warehouse_id, `VOL-${o.external_order_ref}-${String(i).padStart(2, '0')}`, load.dock_location_id]);
      await db.query(
        `INSERT INTO outbound_packages (order_id, load_id, lpn_id, volume_seq, volume_total, sealed_at)
         VALUES ($1, $2, $3, $4, $5, NOW())`, [o.id, loadId, lpn.id, i, n]);
    }
  }
  const pending = await one(db,
    `SELECT COUNT(*)::int AS n FROM outbound_orders WHERE load_id = $1 AND status <> 'PACKED'`, [loadId]);
  if (pending.n === 0) {
    const st = await one(db, 'SELECT status FROM shipment_loads WHERE id = $1', [loadId]);
    if (['WAVED', 'PICKING', 'PACKING'].includes(st.status)) await advanceLoad(db, loadId, 'STAGED');
  }
}
