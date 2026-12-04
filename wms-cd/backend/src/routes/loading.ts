import type { FastifyInstance } from 'fastify';
import { one, all } from '../lib/db.js';
import { ApiError, bad, conflict, notFound } from '../lib/errors.js';
import { requireRole, RBAC, verifyBadgePin } from '../lib/auth.js';
import { idempotent } from '../lib/idem.js';
import { derivedUuid } from '../lib/ids.js';
import { advanceLoad, audit, outbox } from '../lib/ops.js';

export default async function loadingRoutes(app: FastifyInstance) {
  /** Veículo encostou no box (etapa FILA -> BOX). */
  app.post('/rf/loads/:id/vehicle-arrived', { preHandler: requireRole(RBAC.load) }, async (req, reply) =>
    idempotent(req, reply, 'POST /rf/loads/:id/vehicle-arrived', async (db) => {
      const { id } = req.params as { id: string };
      const l = await one(db, 'SELECT * FROM shipment_loads WHERE id = $1 FOR UPDATE', [id]);
      if (!l) throw notFound('Carga');
      if (l.status === 'DISPATCHED') throw conflict('LOAD_DISPATCHED', 'Carga já despachada.');
      if (!l.vehicle_arrived_at) await db.query('UPDATE shipment_loads SET vehicle_arrived_at = NOW() WHERE id = $1', [id]);
      return { ok: true, severity: 'INFO' };
    }));

  /** Bipe do volume na doca. Volume de outra carga trava a tela; fora da sequência LIFO avisa. */
  app.post('/rf/loads/:id/scan-volume', { preHandler: requireRole(RBAC.load) }, async (req, reply) =>
    idempotent(req, reply, 'POST /rf/loads/:id/scan-volume', async (db) => {
      const { id } = req.params as { id: string };
      const { label } = (req.body ?? {}) as { label?: string };
      if (!label) throw bad('LABEL_REQUIRED', 'Bipe a etiqueta do volume.');
      const l = await one(db, 'SELECT * FROM shipment_loads WHERE id = $1 FOR UPDATE', [id]);
      if (!l) throw notFound('Carga');
      const pk = await one(db,
        `SELECT pk.*, o.delivery_sequence, o.external_order_ref FROM outbound_packages pk
           JOIN lpns x ON x.id = pk.lpn_id JOIN outbound_orders o ON o.id = pk.order_id
          WHERE x.lpn_code = $1`, [label]);
      if (!pk) throw notFound('Volume');
      if (pk.load_id !== id) {
        const other = await one(db, 'SELECT load_number FROM shipment_loads WHERE id = $1', [pk.load_id]);
        throw new ApiError(409, 'WRONG_LOAD', `VOLUME DE OUTRA CARGA (${other?.load_number ?? '?'}). Não carregue!`);
      }
      if (!['STAGED', 'LOADING'].includes(l.status)) throw conflict('LOAD_NOT_READY', `Carga ainda em ${l.status}: conferência não terminou.`);
      if (!l.vehicle_arrived_at) throw conflict('NO_VEHICLE', 'Nenhum veículo registrado no box desta carga.');
      await advanceLoad(db, id, 'LOADING');
      let severity: 'INFO' | 'WARNING' = 'INFO';
      let message = 'Volume carregado.';
      if (pk.loaded_at) {
        severity = 'WARNING'; message = 'Este volume já estava carregado.';
      } else {
        // LIFO: a entrega de sequência maior entra primeiro (sai por último)
        const higher = await one(db,
          `SELECT COUNT(*)::int AS n FROM outbound_packages pk JOIN outbound_orders o ON o.id = pk.order_id
            WHERE pk.load_id = $1 AND pk.loaded_at IS NULL AND o.delivery_sequence > $2`, [id, pk.delivery_sequence]);
        if (higher.n > 0) { severity = 'WARNING'; message = `Fora da sequência: ainda há ${higher.n} volume(s) de entregas posteriores.`; }
        await db.query('UPDATE outbound_packages SET loaded_by = $2, loaded_at = NOW() WHERE id = $1', [pk.id, req.user!.id]);
      }
      const p = await one(db, `SELECT COUNT(*)::int AS total, COUNT(loaded_at)::int AS loaded FROM outbound_packages WHERE load_id = $1`, [id]);
      return { ok: true, loaded: p.loaded, total: p.total, severity, message };
    }));

  /**
   * Despacho com TRAVA: só sai com 100% dos volumes bipados.
   * Exceção: crachá + PIN do coordenador + motivo, gravados na auditoria (actor + approved_by).
   */
  app.post('/rf/loads/:id/dispatch', { preHandler: requireRole(RBAC.dispatch) }, async (req, reply) =>
    idempotent(req, reply, 'POST /rf/loads/:id/dispatch', async (db, key) => {
      const { id } = req.params as { id: string };
      const { override } = (req.body ?? {}) as { override?: { badge: string; pin: string; reason: string } };
      const l = await one(db, 'SELECT * FROM shipment_loads WHERE id = $1 FOR UPDATE', [id]);
      if (!l) throw notFound('Carga');
      if (l.status !== 'LOADING') throw conflict('LOAD_NOT_LOADING', `Carga em ${l.status}: só despacha durante o carregamento.`);
      const p = await one(db, `SELECT COUNT(*)::int AS total, COUNT(loaded_at)::int AS loaded FROM outbound_packages WHERE load_id = $1`, [id]);
      let approvedBy: string | null = null;
      if (p.loaded < p.total) {
        if (!override) {
          throw new ApiError(409, 'DISPATCH_BLOCKED', `Faltam ${p.total - p.loaded} de ${p.total} volumes. Caminhão não libera sem o coordenador.`,
            'BLOCKING_ERROR', { loaded: p.loaded, total: p.total });
        }
        const sup = await verifyBadgePin(db, override.badge, override.pin);
        if (!sup || sup.role !== 'COORDINATOR') throw new ApiError(403, 'OVERRIDE_DENIED', 'Só coordenador libera embarque incompleto.');
        if (!override.reason || override.reason.trim().length < 5) throw bad('OVERRIDE_REASON', 'Escreva o motivo da liberação.');
        approvedBy = sup.id;
      }
      // Baixa no Kardex: tudo que está na doca desta carga vai para o cliente (local virtual)
      const customer = await one(db, `SELECT id FROM locations WHERE usage = 'CUSTOMER' LIMIT 1`);
      const qs = await all(db,
        `SELECT product_id, lot_id, lpn_id, qty_on_hand FROM stock_quants
          WHERE location_id = $1 AND status = 'AVAILABLE' AND qty_on_hand > 0
          ORDER BY lpn_id NULLS FIRST, lot_id NULLS FIRST, product_id`, [l.dock_location_id]);
      let i = 0, units = 0;
      for (const q of qs) {
        await db.query(
          `SELECT fn_execute_stock_move($1, 'SHIP', $2, $3, $4, $5, $6, 'AVAILABLE', 'AVAILABLE', $7, $8, NULL, $9)`,
          [derivedUuid(key, `ship-${i++}`), q.product_id, q.lot_id, q.lpn_id, l.dock_location_id, customer.id, q.qty_on_hand, l.load_number, req.user!.id]);
        units += Number(q.qty_on_hand);
      }
      await db.query(
        `UPDATE outbound_order_lines ol SET qty_shipped = ol.qty_picked FROM outbound_orders o
          WHERE o.id = ol.order_id AND o.load_id = $1`, [id]);
      await db.query(`UPDATE outbound_orders SET status = 'SHIPPED' WHERE load_id = $1`, [id]);
      await db.query(`UPDATE lpns SET status = 'SHIPPED' WHERE id IN (SELECT lpn_id FROM outbound_packages WHERE load_id = $1)`, [id]);
      if (approvedBy) {
        await db.query('UPDATE shipment_loads SET supervisor_override_by = $2, supervisor_override_reason = $3 WHERE id = $1',
          [id, approvedBy, override!.reason.trim()]);
      }
      await advanceLoad(db, id, 'DISPATCHED');
      await audit(db, 'LOAD', id, approvedBy ? 'DISPATCH_OVERRIDE' : 'DISPATCHED', req.user!.id,
        { loaded: p.loaded, total: p.total, units, reason: override?.reason ?? null }, approvedBy);
      await outbox(db, 'LOAD_DISPATCHED', id, { load: l.load_number, units, volumes: p.total, loadedVolumes: p.loaded, override: !!approvedBy });
      return { ok: true, units, loaded: p.loaded, total: p.total, override: !!approvedBy, severity: 'INFO' };
    }));
}
