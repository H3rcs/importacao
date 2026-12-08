import type { FastifyInstance, FastifyRequest } from 'fastify';
import { one, all, type Db } from '../lib/db.js';
import { ApiError, bad, conflict, forbidden, notFound } from '../lib/errors.js';
import { requireRole, RBAC, type Role } from '../lib/auth.js';
import { idempotent } from '../lib/idem.js';
import { derivedUuid } from '../lib/ids.js';
import { advanceLoad, audit, closeOrdersAndStage } from '../lib/ops.js';

const TYPE_ROLES: Record<string, readonly Role[]> = {
  PICK: RBAC.pick, PACK: RBAC.pack, REPLENISH: RBAC.replenish,
  // reposição como no CD: vertical (empilhadeira), horizontal (jet), abastecimento do flowrack (repositor)
  VERT_DOWN: RBAC.replenish, VERT_UP: RBAC.replenish, HORIZ: RBAC.jet, HORIZ_RET: RBAC.jet, REPOS_FLOW: RBAC.repositor,
};
const ALL_FLOOR: Role[] = ['PICKER', 'PACKER', 'FORKLIFT', 'JET', 'REPLENISHER'];

const TASK_VIEW = `
  SELECT t.id, t.task_type, t.zone, t.status, t.priority, t.qty_expected, t.qty_confirmed, t.lpn_id, t.lot_id,
         t.load_id, t.order_line_id, t.assigned_operator_id, t.parent_task_id, t.mapa,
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

// ---------------- reposição: vertical -> horizontal -> (repositor) -> sobra -> vertical ----------------
async function nextTask(db: Db, t: any, type: string, src: string, dst: string, qty: number) {
  await db.query(
    `INSERT INTO warehouse_tasks (warehouse_id, task_type, zone, priority, product_id, lot_id, lpn_id, source_location_id, dest_location_id,
                                  qty_expected, parent_task_id, face_location_id, origin_location_id, repor_qty)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [t.warehouse_id, type, t.zone, t.priority, t.product_id, t.lot_id, t.lpn_id, src, dst, qty, t.id,
     t.face_location_id, t.origin_location_id, t.repor_qty]);
}
async function lpnQty(db: Db, lpnId: string, locId: string) {
  return Number((await one(db, `SELECT COALESCE(SUM(qty_on_hand), 0) AS q FROM stock_quants WHERE lpn_id = $1 AND location_id = $2`, [lpnId, locId])).q);
}
/** Tira do palete (no endereço src) a quantidade pedida e deixa solta na apanha. Devolve quanto tirou. */
async function takeFromLpn(db: Db, key: string, t: any, srcLoc: string, faceLoc: string, qty: number, userId: string) {
  const qs = await all(db, `SELECT product_id, lot_id, status, qty_on_hand FROM stock_quants
                             WHERE lpn_id = $1 AND location_id = $2 AND qty_on_hand > 0 AND status = 'AVAILABLE'
                             ORDER BY lot_id NULLS FIRST`, [t.lpn_id, srcLoc]);
  let left = qty, n = 0;
  for (const q of qs) {
    if (left <= 0) break;
    const take = Math.min(left, Number(q.qty_on_hand));
    await db.query(
      `SELECT fn_execute_stock_move_v2($1, 'REPLENISHMENT', $2, $3, $4, $5, $6, 'AVAILABLE', 'AVAILABLE', $7, $8, 'REPOSICAO', $9, FALSE, TRUE, NULL)`,
      [derivedUuid(key, `repor-${n++}`), q.product_id, q.lot_id, t.lpn_id, srcLoc, faceLoc, take, `REP-${t.id.slice(0, 8)}`, userId]);
    left -= take;
  }
  return qty - left;
}
async function tagOf(db: Db, locId: string) {
  return one(db, `SELECT c.id FROM locations p JOIN locations c ON c.aisle = p.aisle AND c.bay = p.bay AND c.level = '00' AND c.usage = 'TRANSIT'
                   WHERE p.id = $1 LIMIT 1`, [locId]);
}
async function confirmChain(db: Db, key: string, t: any, userId: string) {
  const ref = `REP-${t.id.slice(0, 8)}`;
  const move = (dst: string, kind = 'REPLENISHMENT') => db.query(`SELECT fn_move_lpn_tree($1, $2, $3, $4, $5)`, [t.lpn_id, dst, kind, ref, userId]);
  const consumed = async (loc: string) => {
    if ((await lpnQty(db, t.lpn_id, loc)) > 0) return false;
    await db.query(`UPDATE lpns SET status = 'CONSUMED' WHERE id = $1`, [t.lpn_id]);
    return true;
  };
  if (t.task_type === 'VERT_DOWN') {           // empilhadeira: pulmão -> chão (tag)
    await move(t.dest_location_id);
    const face = await one(db, 'SELECT id, usage, level, aisle FROM locations WHERE id = $1', [t.face_location_id]);
    let dst = face.id;
    if (face.usage === 'FLOW_RACK') {            // Nobre: o jet leva até o ponto de entrada do andar
      const lado = 'ABCD'.includes(face.aisle) ? 'A' : 'H';
      const m = await one(db, `SELECT id FROM locations WHERE usage = 'TRANSIT' AND zone = 'NOBRE' AND level = $1
                                ORDER BY (aisle = $2) DESC LIMIT 1`, [face.level, lado]);
      if (m) dst = m.id;
    }
    await nextTask(db, t, 'HORIZ', t.dest_location_id, dst, Number(t.repor_qty));
    return { desceu: true };
  }
  if (t.task_type === 'HORIZ') {               // jet: chão -> apanha (repõe e a sobra volta para a tag) ou -> ponto M
    const dst = await one(db, 'SELECT usage FROM locations WHERE id = $1', [t.dest_location_id]);
    if (dst.usage === 'TRANSIT') {
      await move(t.dest_location_id);
      await nextTask(db, t, 'REPOS_FLOW', t.dest_location_id, t.face_location_id, Number(t.repor_qty));
      return { noPonto: true };
    }
    const reposto = await takeFromLpn(db, key, t, t.source_location_id, t.dest_location_id, Number(t.repor_qty), userId);
    if (!(await consumed(t.source_location_id))) {
      await nextTask(db, t, 'VERT_UP', t.source_location_id, t.origin_location_id, await lpnQty(db, t.lpn_id, t.source_location_id));
      return { reposto, sobra: true };
    }
    return { reposto, sobra: false };
  }
  if (t.task_type === 'REPOS_FLOW') {          // repositor: ponto M -> canal do flowrack
    const reposto = await takeFromLpn(db, key, t, t.source_location_id, t.dest_location_id, Number(t.repor_qty), userId);
    if (!(await consumed(t.source_location_id))) {
      const tag = await tagOf(db, t.origin_location_id);
      await nextTask(db, t, 'HORIZ_RET', t.source_location_id, tag.id, await lpnQty(db, t.lpn_id, t.source_location_id));
      return { reposto, sobra: true };
    }
    return { reposto, sobra: false };
  }
  if (t.task_type === 'HORIZ_RET') {           // jet: sobra do ponto M de volta para a tag
    await move(t.dest_location_id, 'INTERNAL_TRANSFER');
    await nextTask(db, t, 'VERT_UP', t.dest_location_id, t.origin_location_id, Number(t.qty_expected));
    return { voltou: true };
  }
  await move(t.dest_location_id, 'INTERNAL_TRANSFER');   // VERT_UP: empilhadeira sobe a sobra para o MESMO pulmão
  return { guardou: true };
}

/**
 * Separação por mapa: nos porta-paletes o separador recebe o MAPA inteiro (todas as linhas do palete,
 * no caminho de separação); no flowrack fica fixo nas letras dele e pega o item da caixa que está passando.
 */
async function claimPick(db: Db, userId: string, wh: string) {
  const u = await one(db, 'SELECT letras, equipment FROM users WHERE id = $1', [userId]);
  if (u?.letras) {
    const letras = String(u.letras).split(',').map((x) => x.trim()).filter(Boolean);
    const r = await one(db,
      `SELECT t.id FROM warehouse_tasks t JOIN locations s ON s.id = t.source_location_id
        WHERE t.warehouse_id = $1 AND t.task_type = 'PICK' AND t.status = 'PENDING' AND s.usage = 'FLOW_RACK' AND s.aisle = ANY($2)
        ORDER BY t.priority, t.mapa NULLS LAST, s.pick_sequence LIMIT 1 FOR UPDATE OF t SKIP LOCKED`, [wh, letras]);
    if (!r) return null;
    await db.query(`UPDATE warehouse_tasks SET status = 'ASSIGNED', assigned_operator_id = $2, started_at = NOW() WHERE id = $1`, [r.id, userId]);
    return one(db, `${TASK_VIEW} WHERE t.id = $1`, [r.id]);
  }
  const m = await one(db,
    `SELECT t.mapa FROM warehouse_tasks t JOIN locations s ON s.id = t.source_location_id
      WHERE t.warehouse_id = $1 AND t.task_type = 'PICK' AND t.status = 'PENDING' AND t.mapa IS NOT NULL AND s.usage <> 'FLOW_RACK'
        AND pg_try_advisory_xact_lock(hashtext(t.mapa))
      ORDER BY (s.zone = ANY($2)) DESC, t.priority, t.created_at LIMIT 1 FOR UPDATE OF t SKIP LOCKED`,
    // paleteira: primeiro os mapas de palete (Grandeza, Blocado, Pesáveis, Nobre Grandeza); carrinho: primeiro a Miudeza.
    // Sem mapa do seu tipo, pega o que tiver (ninguém fica parado com fila andando).
    [wh, u?.equipment === 'PALETEIRA' ? ['GRANDEZA', 'BLOCADO', 'PESAVEIS', 'NOBRE_GRANDEZA'] : u?.equipment === 'CARRINHO' ? ['MIUDEZA'] : []]);
  if (!m) return null;
  await db.query(`UPDATE warehouse_tasks SET status = 'ASSIGNED', assigned_operator_id = $2, started_at = NOW()
                   WHERE mapa = $1 AND task_type = 'PICK' AND status = 'PENDING'`, [m.mapa, userId]);
  return one(db, `${TASK_VIEW} WHERE t.assigned_operator_id = $1 AND t.mapa = $2 AND t.status = 'ASSIGNED' ORDER BY s.pick_sequence LIMIT 1`, [userId, m.mapa]);
}

export default async function taskRoutes(app: FastifyInstance) {
  /** Próxima tarefa da fila (SKIP LOCKED): ninguém pega a mesma tarefa, ninguém escolhe fora da fila. */
  app.post('/rf/tasks/claim', { preHandler: requireRole(ALL_FLOOR) }, async (req, reply) =>
    idempotent(req, reply, 'POST /rf/tasks/claim', async (db) => {
      const { type, zone, extra } = (req.body ?? {}) as { type?: string; zone?: string; extra?: boolean };
      const tt = String(type ?? '').toUpperCase();
      if (!TYPE_ROLES[tt]) throw bad('TASK_TYPE', 'Tipo de tarefa inválido.');
      if (!TYPE_ROLES[tt].includes(req.user!.role)) throw forbidden();
      // tarefa que já está com o operador volta para ele (aparelho reiniciou, Wi-Fi caiu)
      const mine = await one(db, `${TASK_VIEW} WHERE t.assigned_operator_id = $1 AND t.task_type = $2
                                   AND t.status IN ('ASSIGNED','IN_PROGRESS') ORDER BY t.status = 'IN_PROGRESS' DESC, t.started_at, s.pick_sequence LIMIT 1`, [req.user!.id, tt]);
      // o jetão leva dois paletes: pode pegar uma segunda tarefa horizontal com a primeira aberta
      let jetao = false;
      if (mine && extra && tt === 'HORIZ') {
        const u = await one(db, `SELECT equipment FROM users WHERE id = $1`, [req.user!.id]);
        const n = await one(db, `SELECT COUNT(*)::int AS n FROM warehouse_tasks WHERE assigned_operator_id = $1 AND task_type = 'HORIZ'
                                  AND status IN ('ASSIGNED','IN_PROGRESS')`, [req.user!.id]);
        jetao = u?.equipment === 'JETAO' && n.n < 2;
      }
      if (mine && !jetao) return { task: mine, resumed: true, severity: 'INFO' };
      if (tt === 'PICK') {
        const got = await claimPick(db, req.user!.id, req.user!.warehouseId);
        if (got) return { task: got, resumed: false, severity: 'INFO' };
        // com separadores fixos no flowrack, os demais não pegam item do flowrack
        if (await one(db, `SELECT 1 FROM users WHERE letras IS NOT NULL AND active LIMIT 1`)) {
          return { task: null, severity: 'INFO', message: 'Sem mapa na fila agora.' };
        }
      }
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
      if (['VERT_DOWN', 'HORIZ', 'REPOS_FLOW', 'HORIZ_RET', 'VERT_UP'].includes(t.task_type)) {
        checkScan(src.check_digit, body.checkDigit, 'Endereço de origem');
        await startTask(db, t);
        const r = await confirmChain(db, key, t, user.id);
        await db.query(`UPDATE warehouse_tasks SET status = 'COMPLETED', qty_confirmed = qty_expected, completed_at = NOW() WHERE id = $1`, [t.id]);
        return { ok: true, ...r, severity: 'INFO' };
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
