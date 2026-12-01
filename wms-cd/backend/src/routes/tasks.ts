import type { FastifyInstance, FastifyRequest } from 'fastify';
import { one, all, type Db } from '../lib/db.js';
import { ApiError, bad, conflict, forbidden, notFound } from '../lib/errors.js';
import { requireRole, RBAC, type Role } from '../lib/auth.js';
import { idempotent } from '../lib/idem.js';
import { derivedUuid } from '../lib/ids.js';
import { advanceLoad, audit, closeOrdersAndStage } from '../lib/ops.js';

const TYPE_ROLES: Record<string, readonly Role[]> = { PICK: RBAC.pick, PACK: RBAC.pack, REPLENISH: RBAC.replenish };
const ALL_FLOOR: Role[] = ['PICKER', 'PACKER', 'FORKLIFT'];

const TASK_VIEW = `
  SELECT t.id, t.task_type, t.zone, t.status, t.priority, t.qty_expected, t.qty_confirmed, t.lpn_id, t.lot_id,
         t.load_id, t.order_line_id, t.assigned_operator_id, t.parent_task_id,
         p.sku, p.description,
         s.barcode AS source, s.check_digit AS source_check, s.usage AS source_usage,
         d.barcode AS dest, d.check_digit AS dest_check,
         lp.lpn_code, lt.lot_number, lt.expiration_date,
         l.load_number, l.route_code
    FROM warehouse_tasks t
    JOIN products p ON p.id = t.product_id
    JOIN locations s ON s.id = t.source_location_id
    JOIN locations d ON d.id = t.dest_location_id
    LEFT JOIN lpns lp ON lp.id = t.lpn_id
    LEFT JOIN lots lt ON lt.id = t.lot_id
    LEFT JOIN shipment_loads l ON l.id = t.load_id`;

async function lockTask(db: Db, req: FastifyRequest, type?: string) {
  const { id } = req.params as { id: string };
  const t = await one(db, 'SELECT * FROM warehouse_tasks WHERE id = $1 FOR UPDATE', [id]);
  if (!t) throw notFound('Tarefa');
  if (type && t.task_type !== type) throw bad('TASK_TYPE', `Esta tarefa é de ${t.task_type}.`);
  if (!TYPE_ROLES[t.task_type]?.includes(req.user!.role)) throw forbidden();
  if (t.assigned_operator_id !== req.user!.id) throw forbidden('Esta tarefa está com outro operador.');
  if (!['ASSIGNED', 'IN_PROGRESS'].includes(t.status)) throw conflict('TASK_CLOSED', `Tarefa já está ${t.status}.`);
  return t;
}

async function startTask(db: Db, t: any) {
  if (t.status === 'ASSIGNED') await db.query(`UPDATE warehouse_tasks SET status = 'IN_PROGRESS' WHERE id = $1`, [t.id]);
}

function checkScan(expected: string | null, got: unknown, what: string) {
  if (expected && String(got ?? '') !== expected) {
    throw new ApiError(409, 'WRONG_LOCATION', `${what} errado: confira o dígito verificador do endereço.`);
  }
}

async function createPackTask(db: Db, t: any, qty: number) {
  await db.query(
    `INSERT INTO warehouse_tasks (warehouse_id, task_type, zone, priority, wave_code, product_id, lot_id,
                                  source_location_id, dest_location_id, qty_expected, load_id, order_line_id, parent_task_id)
     VALUES ($1, 'PACK', $2, $3, $4, $5, $6, $7, $7, $8, $9, $10, $11)`,
    [t.warehouse_id, t.zone, t.priority, t.wave_code, t.product_id, t.lot_id, t.dest_location_id, qty, t.load_id, t.order_line_id, t.id]);
}

export default async function taskRoutes(app: FastifyInstance) {
  /** Próxima tarefa da fila (SKIP LOCKED): ninguém pega a mesma tarefa, ninguém escolhe fora da fila. */
  app.post('/rf/tasks/claim', { preHandler: requireRole(ALL_FLOOR) }, async (req, reply) =>
    idempotent(req, reply, 'POST /rf/tasks/claim', async (db) => {
      const { type, zone } = (req.body ?? {}) as { type?: string; zone?: string };
      const tt = String(type ?? '').toUpperCase();
      if (!TYPE_ROLES[tt]) throw bad('TASK_TYPE', 'Tipo de tarefa inválido.');
      if (!TYPE_ROLES[tt].includes(req.user!.role)) throw forbidden();
      // tarefa que já está com o operador volta para ele (aparelho reiniciou, Wi-Fi caiu)
      const mine = await one(db, `${TASK_VIEW} WHERE t.assigned_operator_id = $1 AND t.task_type = $2
                                   AND t.status IN ('ASSIGNED','IN_PROGRESS') ORDER BY t.started_at LIMIT 1`, [req.user!.id, tt]);
      if (mine) return { task: mine, resumed: true, severity: 'INFO' };
      const r = await one(db, 'SELECT fn_claim_next_task($1, $2, $3, $4) AS id', [req.user!.warehouseId, tt, zone ?? null, req.user!.id]);
      if (!r.id) return { task: null, severity: 'INFO', message: 'Sem tarefas na fila agora.' };
      const task = await one(db, `${TASK_VIEW} WHERE t.id = $1`, [r.id]);
      return { task, resumed: false, severity: 'INFO' };
    }));

  /** Confirma a tarefa (PICK, PACK ou REPLENISH) com o bipe do endereço. */
  app.post('/rf/tasks/:id/confirm', { preHandler: requireRole(ALL_FLOOR) }, async (req, reply) =>
    idempotent(req, reply, 'POST /rf/tasks/:id/confirm', async (db, key) => {
      const body = (req.body ?? {}) as { checkDigit?: string };
      const t = await lockTask(db, req);
      const src = await one(db, 'SELECT * FROM locations WHERE id = $1', [t.source_location_id]);
      const user = req.user!;

      if (t.task_type === 'PICK') {
        checkScan(src.check_digit, body.checkDigit, 'Endereço');
        // ordem de travas do sistema: tarefa -> carga -> linha -> saldos
        await advanceLoad(db, t.load_id, 'PICKING');
        await one(db, 'SELECT id FROM outbound_order_lines WHERE id = $1 FOR UPDATE', [t.order_line_id]);
        await startTask(db, t);
        const load = await one(db, 'SELECT load_number FROM shipment_loads WHERE id = $1', [t.load_id]);
        await db.query(
          `SELECT fn_execute_stock_move($1, 'PICK', $2, $3, $4, $5, $6, 'AVAILABLE', 'AVAILABLE', $7, $8, NULL, $9, TRUE)`,
          [derivedUuid(key, 'pick'), t.product_id, t.lot_id, t.lpn_id, t.source_location_id, t.dest_location_id,
           t.qty_expected, load.load_number, user.id]);
        await db.query(`UPDATE stock_allocations SET qty_picked = qty_allocated, status = 'PICKED' WHERE task_id = $1`, [t.id]);
        await db.query('UPDATE outbound_order_lines SET qty_picked = qty_picked + $2 WHERE id = $1', [t.order_line_id, t.qty_expected]);
        await db.query(`UPDATE warehouse_tasks SET status = 'COMPLETED', qty_confirmed = qty_expected, completed_at = NOW() WHERE id = $1`, [t.id]);
        await createPackTask(db, t, Number(t.qty_expected));
        return { ok: true, picked: Number(t.qty_expected), severity: 'INFO' };
      }

      if (t.task_type === 'PACK') {
        await advanceLoad(db, t.load_id, 'PACKING');
        await startTask(db, t);
        await db.query(`UPDATE warehouse_tasks SET status = 'COMPLETED', qty_confirmed = qty_expected, completed_at = NOW() WHERE id = $1`, [t.id]);
        await db.query('UPDATE outbound_order_lines SET qty_packed = qty_packed + $2 WHERE id = $1', [t.order_line_id, t.qty_expected]);
        await closeOrdersAndStage(db, t.load_id);
        return { ok: true, packed: Number(t.qty_expected), severity: 'INFO' };
      }

      if (t.task_type === 'REPLENISH') {
        checkScan(src.check_digit, body.checkDigit, 'Endereço de origem');
        await startTask(db, t);
        // 1) desce o palete inteiro (árvore LPN) para a apanha
        await db.query(`SELECT fn_move_lpn_tree($1, $2, 'REPLENISHMENT', $3, $4)`, [t.lpn_id, t.dest_location_id, `REP-${t.id.slice(0, 8)}`, user.id]);
        // 2) desmonta: as caixas saem do LPN e ficam soltas na face
        const qs = await all(db, `SELECT product_id, lot_id, status, qty_on_hand FROM stock_quants
                                   WHERE lpn_id = $1 AND location_id = $2 AND qty_on_hand > 0
                                   ORDER BY status, lot_id NULLS FIRST`, [t.lpn_id, t.dest_location_id]);
        let n = 0;
        for (const q of qs) {
          await db.query(
            `SELECT fn_execute_stock_move_v2($1, 'INTERNAL_TRANSFER', $2, $3, $4, $5, $5, $6, $6, $7, $8, 'LPN_UNPACK', $9, FALSE, TRUE, NULL)`,
            [derivedUuid(key, `unpack-${n++}`), q.product_id, q.lot_id, t.lpn_id, t.dest_location_id, q.status, q.qty_on_hand,
             `REP-${t.id.slice(0, 8)}`, user.id]);
        }
        await db.query(`UPDATE lpns SET status = 'CONSUMED' WHERE id = $1`, [t.lpn_id]);
        await db.query(`UPDATE warehouse_tasks SET status = 'COMPLETED', qty_confirmed = qty_expected, completed_at = NOW() WHERE id = $1`, [t.id]);
        return { ok: true, replenished: Number(t.qty_expected), severity: 'INFO' };
      }
      throw bad('TASK_TYPE', 'Tipo de tarefa sem confirmação.');
    }));

  /** Ruptura: o separador achou menos do que o sistema diz. Bloqueia o endereço e abre contagem. */
  app.post('/rf/tasks/:id/short-pick', { preHandler: requireRole(RBAC.pick) }, async (req, reply) =>
    idempotent(req, reply, 'POST /rf/tasks/:id/short-pick', async (db, key) => {
      const { qtyFound, checkDigit } = (req.body ?? {}) as { qtyFound?: number; checkDigit?: string };
      const t = await lockTask(db, req, 'PICK');
      const found = Number(qtyFound);
      if (!Number.isFinite(found) || found < 0 || found >= Number(t.qty_expected)) {
        throw bad('SHORT_QTY', `Informe quanto achou: de 0 a ${Number(t.qty_expected) - 1}.`);
      }
      const src = await one(db, 'SELECT check_digit FROM locations WHERE id = $1', [t.source_location_id]);
      checkScan(src.check_digit, checkDigit, 'Endereço');
      await advanceLoad(db, t.load_id, 'PICKING');
      await one(db, 'SELECT id FROM outbound_order_lines WHERE id = $1 FOR UPDATE', [t.order_line_id]);
      await startTask(db, t);
      const r = await one(db, 'SELECT fn_report_short_pick($1, $2, $3) AS r', [t.id, found, req.user!.id]);
      if (found > 0) {
        const load = await one(db, 'SELECT load_number FROM shipment_loads WHERE id = $1', [t.load_id]);
        await db.query(
          `SELECT fn_execute_stock_move($1, 'PICK', $2, $3, $4, $5, $6, 'AVAILABLE', 'AVAILABLE', $7, $8, 'SHORT_PICK_PARTIAL', $9, TRUE)`,
          [derivedUuid(key, 'pick'), t.product_id, t.lot_id, t.lpn_id, t.source_location_id, t.dest_location_id, found, load.load_number, req.user!.id]);
        await createPackTask(db, t, found);
      }
      await audit(db, 'TASK', t.id, 'SHORT_PICK', req.user!.id, { expected: Number(t.qty_expected), found, ...r.r });
      await closeOrdersAndStage(db, t.load_id);
      return { ok: true, shortQty: Number(r.r.short_qty), locationBlocked: true, severity: 'WARNING',
               message: 'Ruptura registrada. Endereço bloqueado para contagem.' };
    }));

  /** Devolve a tarefa para a fila (desatribuição explícita). */
  app.post('/rf/tasks/:id/release', { preHandler: requireRole(ALL_FLOOR) }, async (req, reply) =>
    idempotent(req, reply, 'POST /rf/tasks/:id/release', async (db) => {
      const t = await lockTask(db, req);
      if (t.status !== 'ASSIGNED') throw conflict('TASK_STARTED', 'Tarefa já iniciada não volta para a fila.');
      await db.query(`UPDATE warehouse_tasks SET status = 'PENDING', assigned_operator_id = NULL, started_at = NULL WHERE id = $1`, [t.id]);
      return { ok: true, severity: 'INFO' };
    }));
}
