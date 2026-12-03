import type { FastifyInstance } from 'fastify';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pool, one, all } from '../lib/db.js';
import { bad, conflict, notFound } from '../lib/errors.js';
import { requireRole, RBAC } from '../lib/auth.js';
import { idempotent } from '../lib/idem.js';
import { audit } from '../lib/ops.js';
import { releaseWave, approveCount } from '../lib/actions.js';
import { invalidateModes } from '../lib/autonomy.js';
import { createReplenishments, cutProduct } from '../workers/planner.js';
import { MAX_ACTIVE } from '../workers/torre.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const LAYOUT = process.env.LAYOUT ?? 'cd-fsa';

/** Endereço está ocupado quando tem saldo físico (qualquer status). */
const OCCUPIED = `EXISTS (SELECT 1 FROM stock_quants q WHERE q.location_id = l.id AND q.qty_on_hand > 0)`;

export default async function torreRoutes(app: FastifyInstance) {
  /** Mapa do CD: layout físico + todos os endereços + o que está ocupado agora. Carregado uma vez pela torre. */
  app.get('/torre/mapa', { preHandler: requireRole(RBAC.view) }, async () => {
    const f = `${ROOT}db/layout/${LAYOUT}.layout.json`;
    const layout = existsSync(f) ? JSON.parse(readFileSync(f, 'utf-8')) : null;
    const locs = await all(pool,
      `SELECT l.barcode, l.zone, l.usage, l.aisle, l.bay, l.level, l.position, ${OCCUPIED} AS occ
         FROM locations l WHERE NOT l.is_virtual AND l.active ORDER BY l.barcode`);
    const cur = await one(pool, `SELECT COALESCE(MAX(executed_at), NOW()) AS t FROM stock_moves`);
    return {
      layout,
      locais: locs.map((l) => [l.barcode, l.zone, l.usage, l.aisle, l.bay, l.level, l.position]),
      ocupados: locs.filter((l) => l.occ).map((l) => l.barcode),
      cursor: cur.t,
    };
  });

  /** O que mudou de ocupação desde o cursor (movimentos do Kardex): a torre pinta só a diferença. */
  app.get('/torre/ocupacao', { preHandler: requireRole(RBAC.view) }, async (req) => {
    const { desde } = req.query as { desde?: string };
    if (!desde) throw bad('CURSOR', 'Informe desde.');
    const rows = await all(pool,
      `WITH m AS (SELECT source_location_id AS id, executed_at FROM stock_moves WHERE executed_at > $1::timestamptz - INTERVAL '30 seconds'
                  UNION SELECT dest_location_id, executed_at FROM stock_moves WHERE executed_at > $1::timestamptz - INTERVAL '30 seconds')
       SELECT l.barcode, ${OCCUPIED} AS occ, MAX(m.executed_at) AS t
         FROM m JOIN locations l ON l.id = m.id WHERE NOT l.is_virtual GROUP BY l.id, l.barcode`, [desde]);
    const t = rows.reduce((a, r) => (r.t > a ? r.t : a), new Date(desde));
    return { cursor: t, mudou: rows.map((r) => [r.barcode, r.occ ? 1 : 0]) };
  });

  /** Fotografia ao vivo: equipe com a tarefa de cada um, cargas, decisões, alertas e autonomia. */
  app.get('/torre/estado', { preHandler: requireRole(RBAC.view) }, async () => {
    const equipe = await all(pool,
      `SELECT u.id, u.full_name AS nome, u.badge_code AS cracha, u.role AS papel, u.equipment AS equipamento,
              t.id AS tarefa_id, t.task_type AS tipo, t.mapa, u.letras,
              (SELECT COUNT(*) FILTER (WHERE m.status IN ('COMPLETED','SHORTED')) || '/' || COUNT(*) FROM warehouse_tasks m WHERE m.mapa = t.mapa AND m.task_type = 'PICK') AS mapa_prog, t.status, t.started_at AS desde, s.barcode AS origem, d.barcode AS destino,
              p.sku, p.description AS produto, t.qty_expected AS qtd, ld.load_number AS carga, lp.lpn_code AS palete,
              cc.barcode AS contando, last.barcode AS ultimo
         FROM users u
         JOIN LATERAL (SELECT 1 FROM rf_sessions rs WHERE rs.user_id = u.id AND NOT rs.revoked AND rs.expires_at > NOW()
                          AND rs.last_activity_at > NOW() - INTERVAL '15 minutes' LIMIT 1) sess ON TRUE
         LEFT JOIN LATERAL (SELECT w.* FROM warehouse_tasks w LEFT JOIN locations ws ON ws.id = w.source_location_id
                             WHERE w.assigned_operator_id = u.id AND w.status IN ('ASSIGNED','IN_PROGRESS')
                             ORDER BY w.status = 'IN_PROGRESS' DESC, w.started_at, ws.pick_sequence LIMIT 1) t ON TRUE
         LEFT JOIN locations s ON s.id = t.source_location_id
         LEFT JOIN locations d ON d.id = t.dest_location_id
         LEFT JOIN products p ON p.id = t.product_id
         LEFT JOIN shipment_loads ld ON ld.id = t.load_id
         LEFT JOIN lpns lp ON lp.id = t.lpn_id
         LEFT JOIN LATERAL (SELECT l2.barcode FROM cycle_count_tasks c JOIN locations l2 ON l2.id = c.location_id
                               WHERE c.counted_by = u.id AND c.status = 'IN_PROGRESS' LIMIT 1) cc ON TRUE
         LEFT JOIN vw_operator_last_location vl ON vl.operator_id = u.id
         LEFT JOIN locations last ON last.id = vl.location_id
        WHERE u.role IN ('PICKER','FORKLIFT','PACKER','AUDITOR','JET','REPLENISHER')
        ORDER BY u.role, u.badge_code`);
    const cargas = await all(pool,
      `SELECT v.load_id AS id, v.carga, v.nome, v.veiculo, v.box, v.h24, v.loja, v.status, v.etapa, v.s, v.pct, v.estado,
              v.gargalo, v.gargalo_pct, v.volumes, v.volumes_carregados, v.atrasada, v.partida_prevista, v.despachada_em,
              l.control_priority AS prioridade, l.vehicle_arrived_at AS chegou,
              (SELECT COUNT(*)::int FROM warehouse_tasks t WHERE t.load_id = v.load_id AND t.task_type = 'PICK' AND t.status = 'COMPLETED') AS separados
         FROM vw_situacao_carga v JOIN shipment_loads l ON l.id = v.load_id
        ORDER BY (v.status = 'DISPATCHED'), l.control_priority DESC, v.partida_prevista`);
    const pendentes = await all(pool,
      `SELECT id, action_type AS acao, title AS titulo, detail AS detalhe, created_at AS criada, load_id, product_id
         FROM control_decisions WHERE status = 'PENDING' ORDER BY created_at`);
    const recentes = await all(pool,
      `SELECT id, action_type AS acao, status, title AS titulo, detail AS detalhe, decided_at AS quando, decided_by_name AS quem
         FROM control_decisions WHERE status IN ('AUTO','APPROVED','REJECTED') ORDER BY decided_at DESC LIMIT 25`);
    const autonomia = await all(pool,
      `SELECT action_type AS acao, mode AS modo, label AS nome, description AS descricao FROM autonomy_rules ORDER BY sort_order`);

    // ---------- alertas (calculados na hora) ----------
    const alertas: any[] = [];
    for (const c of cargas.filter((c) => c.atrasada && c.status !== 'DISPATCHED'))
      alertas.push({ nivel: 'alto', tipo: 'atraso', titulo: `Carga ${c.carga} atrasada`, detalhe: `Box ${c.box} · ${c.etapa} · ${c.pct}`, foco: { box: c.box }, carga: c.id });
    for (const c of cargas.filter((c) => c.status === 'STAGED' && !c.chegou))
      alertas.push({ nivel: 'medio', tipo: 'box', titulo: `Carga ${c.carga} pronta esperando caminhão`, detalhe: `Box ${c.box} · ${c.veiculo}`, foco: { box: c.box }, carga: c.id });
    const rupt = await all(pool,
      `SELECT l.barcode, p.sku, c.status, c.created_at FROM cycle_count_tasks c JOIN locations l ON l.id = c.location_id
         JOIN products p ON p.id = c.product_id WHERE c.status IN ('PENDING','IN_PROGRESS','PENDING_APPROVAL') ORDER BY c.created_at LIMIT 20`);
    for (const r of rupt)
      alertas.push({ nivel: 'alto', tipo: 'ruptura', titulo: `Ruptura: ${r.barcode} bloqueado`, detalhe: `${r.sku} · ${r.status === 'PENDING_APPROVAL' ? 'contagem na alçada' : r.status === 'IN_PROGRESS' ? 'contando agora' : 'aguardando contagem'}`, foco: { local: r.barcode } });
    const filas = await all(pool,
      `SELECT COALESCE(zone, 'GERAL') AS zona, COUNT(*)::int AS n FROM warehouse_tasks
        WHERE task_type = 'PACK' AND status = 'PENDING' GROUP BY 1 HAVING COUNT(*) >= 12`);
    for (const f of filas)
      alertas.push({ nivel: 'medio', tipo: 'checkout', titulo: `Fila na conferência ${f.zona}: ${f.n} itens`, detalhe: 'considere mais conferentes', foco: { zona: f.zona } });
    const rep = await one(pool,
      `SELECT COUNT(*)::int AS n, MIN(created_at) AS desde FROM warehouse_tasks
        WHERE task_type IN ('REPLENISH','VERT_DOWN','HORIZ','REPOS_FLOW') AND status = 'PENDING' AND created_at < NOW() - INTERVAL '3 minutes'`);
    if (rep.n > 0) alertas.push({ nivel: 'medio', tipo: 'reposicao', titulo: `${rep.n} reposição(ões) parada(s) há mais de 3 min`, detalhe: 'empilhadeiras ocupadas ou paradas' });
    const dlq = await one(pool, `SELECT COUNT(*)::int AS n FROM integration_outbox WHERE status = 'DEAD_LETTER'`);
    if (dlq.n > 0) alertas.push({ nivel: 'alto', tipo: 'erp', titulo: `${dlq.n} mensagem(ns) ao ERP com falha`, detalhe: 'fila de erro da integração' });

    const kpis = {
      cargas: cargas.length,
      despachadas: cargas.filter((c) => c.status === 'DISPATCHED').length,
      no_chao: cargas.filter((c) => ['WAVED', 'PICKING', 'PACKING'].includes(c.status)).length,
      limite_no_chao: MAX_ACTIVE,
      prontas: cargas.filter((c) => ['STAGED', 'LOADING'].includes(c.status)).length,
      tarefas: await one(pool,
        `SELECT COUNT(*) FILTER (WHERE task_type = 'PICK' AND status = 'PENDING')::int AS separar,
                COUNT(*) FILTER (WHERE task_type = 'PACK' AND status = 'PENDING')::int AS conferir,
                COUNT(*) FILTER (WHERE task_type IN ('REPLENISH','VERT_DOWN','HORIZ','REPOS_FLOW') AND status IN ('PENDING','ASSIGNED','IN_PROGRESS'))::int AS ressuprir,
                COUNT(*) FILTER (WHERE task_type = 'PICK' AND status = 'COMPLETED' AND completed_at > NOW() - INTERVAL '60 minutes')::int AS separadas_1h
           FROM warehouse_tasks`),
    };
    // caixas do flowrack viajando na esteira: em que letra está o próximo item de cada caixa
    const caixas = await all(pool,
      `SELECT t.mapa, MIN(s.aisle) FILTER (WHERE t.status IN ('PENDING','ASSIGNED','IN_PROGRESS')) AS letra,
              COUNT(*) FILTER (WHERE t.status IN ('COMPLETED','SHORTED'))::int AS feitos, COUNT(*)::int AS total
         FROM warehouse_tasks t JOIN locations s ON s.id = t.source_location_id
        WHERE t.task_type = 'PICK' AND s.usage = 'FLOW_RACK' AND t.mapa IS NOT NULL
          AND t.created_at > NOW() - INTERVAL '6 hours'
        GROUP BY t.mapa
       HAVING COUNT(*) FILTER (WHERE t.status IN ('PENDING','ASSIGNED','IN_PROGRESS')) > 0
           OR MAX(t.completed_at) > NOW() - INTERVAL '40 seconds'
        ORDER BY t.mapa LIMIT 40`);
    const vel = await one(pool, `SELECT value FROM sim_settings WHERE key = 'velocidade'`).catch(() => null);
    return { agora: new Date().toISOString(), kpis, equipe, cargas, decisoes: { pendentes, recentes }, alertas, autonomia, caixas, velocidade: Number(vel?.value ?? 1) };
  });

  /** Um prédio (ou canal do flowrack / rua do blocado): posições, produtos, saldos, bloqueios e tarefas abertas. */
  app.get('/torre/predio', { preHandler: requireRole(RBAC.view) }, async (req) => {
    const { rua, predio } = req.query as { rua?: string; predio?: string };
    if (!rua) throw bad('RUA', 'Informe a rua.');
    const locs = await all(pool,
      `SELECT l.id, l.barcode, l.usage, l.zone, l.level, l.position, l.is_pickable, l.is_putaway_allowed AS armazena, l.storage_class AS tipo, l.check_digit,
              EXISTS (SELECT 1 FROM cycle_count_tasks c WHERE c.location_id = l.id
                         AND c.status IN ('PENDING','IN_PROGRESS','PENDING_APPROVAL')) AS bloqueado
         FROM locations l
        WHERE l.aisle = $1 AND ($2::text IS NULL OR l.bay = $2 OR ltrim(l.bay, '0') = ltrim($2, '0')) AND NOT l.is_virtual
        ORDER BY l.level, l.position, l.bay`, [rua, predio ?? null]);
    if (!locs.length) throw notFound('Endereço');
    const ids = locs.map((l) => l.id);
    const itens = await all(pool,
      `SELECT q.location_id, p.id AS produto_id, p.sku, p.description AS produto, q.qty_on_hand AS saldo, q.qty_reserved AS reservado, q.status,
              x.lpn_code AS palete, lt.lot_number AS lote, lt.expiration_date AS validade
         FROM stock_quants q JOIN products p ON p.id = q.product_id
         LEFT JOIN lpns x ON x.id = q.lpn_id LEFT JOIN lots lt ON lt.id = q.lot_id
        WHERE q.location_id = ANY($1::uuid[]) AND q.qty_on_hand > 0 ORDER BY p.sku`, [ids]);
    const tarefas = await all(pool,
      `SELECT t.id, t.task_type AS tipo, t.status, s.barcode AS origem, d.barcode AS destino, p.sku, t.qty_expected AS qtd,
              u.full_name AS operador
         FROM warehouse_tasks t JOIN products p ON p.id = t.product_id
         JOIN locations s ON s.id = t.source_location_id JOIN locations d ON d.id = t.dest_location_id
         LEFT JOIN users u ON u.id = t.assigned_operator_id
        WHERE (t.source_location_id = ANY($1::uuid[]) OR t.dest_location_id = ANY($1::uuid[]))
          AND t.status IN ('PENDING','ASSIGNED','IN_PROGRESS') ORDER BY t.created_at`, [ids]);
    return {
      rua, predio: predio ?? null,
      posicoes: locs.map((l) => ({ ...l, id: undefined, itens: itens.filter((i) => i.location_id === l.id).map((i) => ({ ...i, location_id: undefined })) })),
      tarefas,
    };
  });

  /** Detalhe da carga para o cartão da torre. */
  app.get('/torre/carga/:id', { preHandler: requireRole(RBAC.view) }, async (req) => {
    const { id } = req.params as { id: string };
    const c = await one(pool,
      `SELECT v.*, l.control_priority AS prioridade, l.route_code, l.vehicle_arrived_at AS chegou
         FROM vw_situacao_carga v JOIN shipment_loads l ON l.id = v.load_id WHERE v.load_id = $1`, [id]);
    if (!c) throw notFound('Carga');
    const pedidos = await all(pool,
      `SELECT o.external_order_ref AS pedido, o.customer_name AS cliente, o.delivery_sequence AS entrega, o.status,
              COUNT(ol.id)::int AS itens, SUM(ol.qty_ordered)::numeric AS pedido_qtd, SUM(ol.qty_picked)::numeric AS separado,
              SUM(ol.qty_shorted)::numeric AS cortado
         FROM outbound_orders o JOIN outbound_order_lines ol ON ol.order_id = o.id
        WHERE o.load_id = $1 GROUP BY o.id ORDER BY o.delivery_sequence`, [id]);
    const tarefas = await one(pool,
      `SELECT COUNT(*) FILTER (WHERE task_type = 'PICK' AND status = 'PENDING')::int AS separar,
              COUNT(*) FILTER (WHERE task_type = 'PICK' AND status IN ('ASSIGNED','IN_PROGRESS'))::int AS separando,
              COUNT(*) FILTER (WHERE task_type = 'PACK' AND status IN ('PENDING','ASSIGNED','IN_PROGRESS'))::int AS conferir
         FROM warehouse_tasks WHERE load_id = $1`, [id]);
    return { carga: c, pedidos, tarefas };
  });

  // ---------------- ações da coordenação ----------------
  const coord = { preHandler: requireRole(RBAC.approve) };

  app.post('/torre/decisoes/:id/aprovar', coord, async (req, reply) =>
    idempotent(req, reply, 'POST /torre/decisoes/:id/aprovar', async (db, key) => {
      const { id } = req.params as { id: string };
      const d = await one(db, 'SELECT * FROM control_decisions WHERE id = $1 FOR UPDATE', [id]);
      if (!d) throw notFound('Decisão');
      if (d.status !== 'PENDING') throw conflict('DECISION_CLOSED', 'Esta decisão já foi resolvida.');
      let resultado: any = {};
      if (d.action_type === 'RELEASE_WAVE') resultado = await releaseWave(db, d.load_id, req.user!.id);
      else if (d.action_type === 'COUNT_ADJUST') resultado = await approveCount(db, d.ref_key, req.user!.id, key);
      else if (d.action_type === 'REPLENISH') {
        const p = d.payload ?? {};
        resultado = await createReplenishments(d.product_id, Number(p.qty ?? 1), Number(p.priority ?? 2), Number(p.maxPallets ?? 1));
        if (!resultado.count) throw conflict('NO_PALLET', 'Não há mais palete disponível para descer.');
      } else if (d.action_type === 'CUT_LINE') resultado = { cortados: await cutProduct(d.product_id) };
      await db.query(
        `UPDATE control_decisions SET status = 'APPROVED', decided_at = NOW(), decided_by = $2, decided_by_name = $3 WHERE id = $1`,
        [id, req.user!.id, req.user!.name]);
      await audit(db, 'CONTROL_DECISION', id, `APPROVED_${d.action_type}`, req.user!.id, { title: d.title, resultado });
      return { status: 'APPROVED', resultado, severity: 'INFO', message: `Aprovado: ${d.title}` };
    }));

  app.post('/torre/decisoes/:id/rejeitar', coord, async (req, reply) =>
    idempotent(req, reply, 'POST /torre/decisoes/:id/rejeitar', async (db) => {
      const { id } = req.params as { id: string };
      const { motivo } = (req.body ?? {}) as { motivo?: string };
      const d = await one(db, `UPDATE control_decisions SET status = 'REJECTED', decided_at = NOW(), decided_by = $2, decided_by_name = $3, note = $4
                                WHERE id = $1 AND status = 'PENDING' RETURNING *`, [id, req.user!.id, req.user!.name, motivo ?? null]);
      if (!d) throw conflict('DECISION_CLOSED', 'Esta decisão já foi resolvida.');
      await audit(db, 'CONTROL_DECISION', id, `REJECTED_${d.action_type}`, req.user!.id, { title: d.title, motivo: motivo ?? null });
      return { status: 'REJECTED', severity: 'INFO', message: `Rejeitado: ${d.title}` };
    }));

  app.post('/torre/autonomia/:acao', coord, async (req, reply) =>
    idempotent(req, reply, 'POST /torre/autonomia/:acao', async (db) => {
      const { acao } = req.params as { acao: string };
      const { modo } = (req.body ?? {}) as { modo?: string };
      if (!['AUTO', 'APPROVAL'].includes(String(modo))) throw bad('MODO', 'Modo deve ser AUTO ou APPROVAL.');
      const r = await one(db, `UPDATE autonomy_rules SET mode = $2, updated_by = $3, updated_at = NOW() WHERE action_type = $1 RETURNING label`,
        [acao, modo, req.user!.id]);
      if (!r) throw notFound('Regra');
      await audit(db, 'AUTONOMY_RULE', req.user!.id, `MODE_${acao}_${modo}`, req.user!.id, { acao, modo });
      invalidateModes();
      return { acao, modo, severity: 'INFO', message: `${r.label}: ${modo === 'AUTO' ? 'automático' : 'com aprovação'}` };
    }));

  /** Priorizar carga: sobe na fila de liberação, na alocação e nas tarefas do chão. */
  app.post('/torre/cargas/:id/prioridade', coord, async (req, reply) =>
    idempotent(req, reply, 'POST /torre/cargas/:id/prioridade', async (db) => {
      const { id } = req.params as { id: string };
      const { prioridade } = (req.body ?? {}) as { prioridade?: number };
      const p = Number(prioridade) > 0 ? 1 : 0;
      const l = await one(db, 'UPDATE shipment_loads SET control_priority = $2 WHERE id = $1 RETURNING load_number', [id, p]);
      if (!l) throw notFound('Carga');
      const t = await db.query(`UPDATE warehouse_tasks SET priority = $2 WHERE load_id = $1 AND status = 'PENDING'`, [id, p ? 1 : 5]);
      await audit(db, 'LOAD', id, p ? 'PRIORITIZED' : 'UNPRIORITIZED', req.user!.id, { tarefas: t.rowCount });
      return { carga: l.load_number, prioridade: p, tarefas: t.rowCount, severity: 'INFO',
               message: p ? `Carga ${l.load_number} priorizada (${t.rowCount} tarefas na frente da fila)` : `Carga ${l.load_number} voltou à ordem normal` };
    }));

  /** Passar uma tarefa para outro operador (ou devolver para a fila, sem operador). */
  app.post('/torre/tarefas/:id/atribuir', coord, async (req, reply) =>
    idempotent(req, reply, 'POST /torre/tarefas/:id/atribuir', async (db) => {
      const { id } = req.params as { id: string };
      const { operadorId } = (req.body ?? {}) as { operadorId?: string | null };
      const t = await one(db, 'SELECT * FROM warehouse_tasks WHERE id = $1 FOR UPDATE', [id]);
      if (!t) throw notFound('Tarefa');
      if (t.status === 'IN_PROGRESS') throw conflict('TASK_BUSY', 'O operador já está executando esta tarefa; espere ele terminar.');
      if (!['PENDING', 'ASSIGNED'].includes(t.status)) throw conflict('TASK_CLOSED', `Tarefa já está ${t.status}.`);
      if (operadorId) {
        const u = await one(db, 'SELECT id, full_name, role FROM users WHERE id = $1 AND active', [operadorId]);
        if (!u) throw notFound('Operador');
        const ok = { PICK: 'PICKER', PACK: 'PACKER', REPLENISH: 'FORKLIFT', VERT_DOWN: 'FORKLIFT', VERT_UP: 'FORKLIFT', HORIZ: 'JET', HORIZ_RET: 'JET', REPOS_FLOW: 'REPLENISHER' }[t.task_type as 'PICK'];
        if (u.role !== ok) throw bad('ROLE', `${u.full_name} não faz tarefas de ${t.task_type}.`);
        await db.query(`UPDATE warehouse_tasks SET status = 'ASSIGNED', assigned_operator_id = $2, started_at = NOW() WHERE id = $1`, [id, operadorId]);
        await audit(db, 'TASK', id, 'REASSIGNED', req.user!.id, { de: t.assigned_operator_id, para: operadorId });
        return { severity: 'INFO', message: `Tarefa passada para ${u.full_name}` };
      }
      if (t.status === 'ASSIGNED') await db.query(`UPDATE warehouse_tasks SET status = 'PENDING', assigned_operator_id = NULL WHERE id = $1`, [id]);
      await audit(db, 'TASK', id, 'RETURNED_TO_QUEUE', req.user!.id, { de: t.assigned_operator_id });
      return { severity: 'INFO', message: 'Tarefa devolvida para a fila' };
    }));

  /** Tarefas abertas de um operador (para escolher o que passar para outro). */
  app.get('/torre/operador/:id', { preHandler: requireRole(RBAC.view) }, async (req) => {
    const { id } = req.params as { id: string };
    const u = await one(pool, 'SELECT id, full_name AS nome, role AS papel, badge_code AS cracha FROM users WHERE id = $1', [id]);
    if (!u) throw notFound('Operador');
    const feitas = await one(pool,
      `SELECT COUNT(*)::int AS n FROM warehouse_tasks WHERE assigned_operator_id = $1 AND status IN ('COMPLETED','SHORTED')
          AND completed_at > NOW() - INTERVAL '60 minutes'`, [id]);
    const colegas = await all(pool,
      `SELECT u.id, u.full_name AS nome FROM users u WHERE u.role = $1 AND u.active AND u.id <> $2
          AND EXISTS (SELECT 1 FROM rf_sessions s WHERE s.user_id = u.id AND NOT s.revoked AND s.expires_at > NOW()) ORDER BY u.badge_code`,
      [u.papel, id]);
    return { ...u, feitas_1h: feitas.n, colegas };
  });

  /** Fila do chão: tarefas pendentes para atribuir manualmente. */
  app.get('/torre/fila', { preHandler: requireRole(RBAC.view) }, async () =>
    all(pool,
      `SELECT t.id, t.task_type AS tipo, t.status, t.priority AS prioridade, s.barcode AS origem, d.barcode AS destino, p.sku,
              p.description AS produto, x.lpn_code AS palete,
              t.qty_expected AS qtd, l.load_number AS carga, u.full_name AS operador, t.assigned_operator_id AS operador_id
         FROM warehouse_tasks t JOIN products p ON p.id = t.product_id
         JOIN locations s ON s.id = t.source_location_id JOIN locations d ON d.id = t.dest_location_id
         LEFT JOIN lpns x ON x.id = t.lpn_id
         LEFT JOIN shipment_loads l ON l.id = t.load_id LEFT JOIN users u ON u.id = t.assigned_operator_id
        WHERE t.status IN ('PENDING','ASSIGNED','IN_PROGRESS') ORDER BY t.priority, t.created_at LIMIT 300`));
}

