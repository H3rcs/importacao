import type { FastifyInstance } from 'fastify';
import { one, all } from '../lib/db.js';
import { conflict, notFound } from '../lib/errors.js';
import { requireRole, RBAC } from '../lib/auth.js';
import { idempotent } from '../lib/idem.js';
import { advanceLoad, audit, linkNewTasks } from '../lib/ops.js';

export default async function waveRoutes(app: FastifyInstance) {
  /**
   * Libera a onda da carga: cria a onda, aloca cada linha (FEFO/FIFO, caixa fechada x fracionado)
   * e gera as tarefas de separação. O que não couber na apanha dispara ressuprimento (worker).
   */
  app.post('/loads/:id/release-wave', { preHandler: requireRole(RBAC.releaseWave) }, async (req, reply) =>
    idempotent(req, reply, 'POST /loads/:id/release-wave', async (db) => {
      const { id } = req.params as { id: string };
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
        [load.warehouse_id, `ONDA-${load.load_number}`, req.user!.id]);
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
      await audit(db, 'LOAD', id, 'WAVE_RELEASED', req.user!.id, { wave: wave.wave_code, allocated, missing, tasks: tasks.n });
      return {
        wave: wave.wave_code, lines: lines.length, pickTasks: tasks.n, allocatedQty: allocated,
        waitingReplenishmentQty: missing, linesNeedingReplenishment: replenish, severity: missing > 0 ? 'WARNING' : 'INFO',
      };
    }));
}
