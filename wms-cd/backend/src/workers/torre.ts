import { pool, withTx, one, all } from '../lib/db.js';
import { releaseWave, approveCount } from '../lib/actions.js';
import { modeOf, propose, recordAuto, obsolete, systemUserId } from '../lib/autonomy.js';

/** Limite de cargas ao mesmo tempo no chão (separando/conferindo). Acima disso a torre não libera nem propõe. */
export const MAX_ACTIVE = Number(process.env.TORRE_MAX_ACTIVE ?? 7);

/**
 * Torre de controle (worker): olha o CD e decide, conforme a autonomia de cada ação,
 *   - liberar lote das cargas que chegaram do ERP (ordem: prioridade da torre, 24 h, partida);
 *   - aprovar ajuste de contagem que passou da alçada do auditor.
 * Ressuprimento e corte ficam no planejador (que também consulta a autonomia).
 */
export async function torreTick() {
  const sys = await systemUserId();

  // ---------- liberar lote ----------
  const active = await one(pool,
    `SELECT COUNT(*)::int AS n FROM shipment_loads WHERE status IN ('WAVED','PICKING','PACKING')`);
  const planned = await all(pool,
    `SELECT l.id, l.load_number, l.vehicle_type, l.route_code, l.planned_departure_at, l.is_24h, l.control_priority,
            d.barcode AS box,
            EXISTS (SELECT 1 FROM shipment_loads o WHERE o.dock_location_id = l.dock_location_id AND o.id <> l.id
                       AND o.status IN ('WAVED','PICKING','PACKING','STAGED','LOADING')) AS box_ocupado,
            (SELECT COUNT(*)::int FROM outbound_orders o WHERE o.load_id = l.id) AS pedidos
       FROM shipment_loads l LEFT JOIN locations d ON d.id = l.dock_location_id
      WHERE l.status = 'PLANNED'
      ORDER BY l.control_priority DESC, l.is_24h DESC, l.planned_departure_at, l.load_number`);
  const free = planned.filter((l) => !l.box_ocupado);
  const slots = Math.max(0, MAX_ACTIVE - active.n);
  const mode = await modeOf('RELEASE_WAVE');
  const keep: string[] = [];
  const hhmm = (d: string) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: process.env.TZ_DISPLAY ?? 'America/Bahia' });
  for (const l of free.slice(0, mode === 'AUTO' ? slots : slots + 2)) {
    const info = { action: 'RELEASE_WAVE' as const, ref: l.id, loadId: l.id,
      title: `Liberar o lote da carga ${l.load_number}`,
      detail: `${l.route_code ?? ''} · ${l.vehicle_type ?? ''} · ${l.box ?? ''} · partida ${hhmm(l.planned_departure_at)}${l.is_24h ? ' · 24 h' : ''}${l.control_priority > 0 ? ' · PRIORIZADA' : ''}`,
      payload: { pedidos: l.pedidos } };
    if (mode === 'AUTO') {
      try {
        const r = await withTx((db) => releaseWave(db, l.id, sys));
        await recordAuto({ ...info, title: `Liberou o lote da carga ${l.load_number}`, detail: `${info.detail} · ${r.pickTasks} tarefas` });
      } catch { /* box ficou ocupado entre a leitura e a liberação: tenta no próximo ciclo */ }
    } else {
      keep.push(l.id);
      await propose(info);
    }
  }
  await obsolete('RELEASE_WAVE', mode === 'AUTO' ? [] : keep);

  // ---------- ajuste de contagem na alçada ----------
  const counts = await all(pool,
    `SELECT c.id, l.barcode, p.sku, c.system_qty_snapshot, c.counted_qty, c.location_id, c.product_id
       FROM cycle_count_tasks c JOIN locations l ON l.id = c.location_id JOIN products p ON p.id = c.product_id
      WHERE c.status = 'PENDING_APPROVAL' ORDER BY c.created_at`);
  const cmode = await modeOf('COUNT_ADJUST');
  for (const c of counts) {
    const dif = Number(c.counted_qty) - Number(c.system_qty_snapshot);
    const info = { action: 'COUNT_ADJUST' as const, ref: c.id, locationId: c.location_id, productId: c.product_id,
      title: `Ajustar ${c.sku} em ${c.barcode}`, detail: `sistema ${Number(c.system_qty_snapshot)} · contado ${Number(c.counted_qty)} · diferença ${dif > 0 ? '+' : ''}${dif}` };
    if (cmode === 'AUTO') {
      const key = crypto.randomUUID();
      try {
        await withTx((db) => approveCount(db, c.id, sys, key));
        await recordAuto({ ...info, title: `Ajustou ${c.sku} em ${c.barcode}` });
      } catch { /* outra pessoa resolveu antes */ }
    } else await propose(info);
  }
  await obsolete('COUNT_ADJUST', cmode === 'AUTO' ? [] : counts.map((c) => c.id));
}
