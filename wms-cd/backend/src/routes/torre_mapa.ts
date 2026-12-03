import type { FastifyInstance } from 'fastify';
import { pool, one, all } from '../lib/db.js';
import { bad, conflict, notFound } from '../lib/errors.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
import { requireRole, RBAC } from '../lib/auth.js';
import { idempotent } from '../lib/idem.js';
import { audit } from '../lib/ops.js';
import { createReplenishments } from '../workers/planner.js';

/**
 * Interação com o mapa da Torre: busca única (produto, endereço, carga, operador),
 * ficha do produto com todos os endereços, camadas de cor e ações no endereço.
 */
export default async function torreMapaRoutes(app: FastifyInstance) {
  const view = { preHandler: requireRole(RBAC.view) };
  const coord = { preHandler: requireRole(RBAC.approve) };

  /** Uma caixa de busca para tudo. */
  app.get('/torre/busca', view, async (req) => {
    const q = String((req.query as { q?: string }).q ?? '').trim();
    if (q.length < 2) return { produtos: [], enderecos: [], cargas: [], operadores: [] };
    const like = `%${q.replace(/[%_]/g, '')}%`, pre = `${q.replace(/[%_]/g, '')}%`;
    const words = q.replace(/[%_]/g, '').split(/\s+/).filter(Boolean);  // todas as palavras, em qualquer ordem
    const [produtos, enderecos, cargas, operadores] = await Promise.all([
      all(pool,
        `SELECT p.id, p.sku, p.description AS descricao, p.abc_class AS abc,
                COALESCE((SELECT SUM(q.qty_on_hand) FROM stock_quants q WHERE q.product_id = p.id), 0) AS saldo,
                (SELECT l.zone FROM sku_location_rules r JOIN locations l ON l.id = r.location_id WHERE r.product_id = p.id LIMIT 1) AS deposito
           FROM products p
          WHERE p.active AND (p.sku ILIKE $1
                 OR (SELECT bool_and(p.description ILIKE '%' || w || '%') FROM unnest($2::text[]) w)
                 OR EXISTS (SELECT 1 FROM product_packaging k WHERE k.product_id = p.id AND k.barcode = $3))
          ORDER BY (p.sku ILIKE $1) DESC, p.description LIMIT 12`, [pre, words, q]),
      all(pool,
        `SELECT l.barcode, l.zone, l.usage, l.aisle, l.bay
           FROM locations l WHERE NOT l.is_virtual AND l.active AND NOT (l.usage = 'TRANSIT' AND l.barcode LIKE '%.0.0')  -- tag do chão é interna
            AND (l.barcode ILIKE $1 OR l.barcode ILIKE $2)
          ORDER BY length(l.barcode), l.barcode LIMIT 8`, [pre, `__.${pre}`]),  // aceita com ou sem o depósito na frente
      all(pool,
        `SELECT s.id, s.load_number AS carga, s.route_code AS rota, s.status
           FROM shipment_loads s WHERE s.load_number ILIKE $1 OR s.route_code ILIKE $2
          ORDER BY s.status = 'DISPATCHED', s.planned_departure_at LIMIT 6`, [pre, like]),
      all(pool,
        `SELECT u.id, u.full_name AS nome, u.badge_code AS cracha, u.role AS papel
           FROM users u WHERE u.active AND (u.full_name ILIKE $1 OR u.badge_code ILIKE $1) ORDER BY u.full_name LIMIT 6`, [like]),
    ]);
    return { produtos, enderecos, cargas, operadores };
  });

  /** Ficha do produto: onde está (apanha e pulmão), saldos, validade, demanda das cargas abertas e tarefas. */
  app.get('/torre/produto/:id', view, async (req) => {
    const { id } = req.params as { id: string };
    if (!UUID.test(id)) throw notFound('Produto');
    const p = await one(pool,
      `SELECT p.id, p.sku, p.description AS descricao, p.abc_class AS abc, p.tracking, p.shelf_life_days AS validade_dias,
              (SELECT k.base_qty FROM product_packaging k WHERE k.product_id = p.id AND k.uom_code IN ('CX','FD') ORDER BY k.base_qty DESC LIMIT 1) AS un_caixa
         FROM products p WHERE p.id = $1`, [id]);
    if (!p) throw notFound('Produto');
    const locais = await all(pool,
      `SELECT l.barcode, l.usage, l.zone, l.aisle, l.bay, l.level, q.qty_on_hand AS saldo, q.qty_reserved AS reservado, q.status,
              x.lpn_code AS palete, lt.lot_number AS lote, lt.expiration_date AS validade
         FROM stock_quants q JOIN locations l ON l.id = q.location_id
         LEFT JOIN lpns x ON x.id = q.lpn_id LEFT JOIN lots lt ON lt.id = q.lot_id
        WHERE q.product_id = $1 AND q.qty_on_hand > 0 AND NOT l.is_virtual
        ORDER BY (l.usage IN ('PICKING','FLOW_RACK')) DESC, lt.expiration_date NULLS LAST, l.barcode`, [id]);
    const faces = await all(pool,
      `SELECT l.barcode, l.usage, l.zone, l.aisle, l.bay, l.level, l.is_pickable AS apanha_ativa, r.min_qty AS minimo, r.max_qty AS maximo,
              COALESCE((SELECT SUM(q.qty_on_hand - q.qty_reserved) FROM stock_quants q WHERE q.location_id = l.id AND q.product_id = r.product_id), 0) AS livre
         FROM sku_location_rules r JOIN locations l ON l.id = r.location_id WHERE r.product_id = $1`, [id]);
    const demanda = await all(pool,
      `SELECT s.id, s.load_number AS carga, s.status, SUM(ol.qty_ordered) AS pedido, SUM(ol.qty_picked) AS separado, SUM(ol.qty_shorted) AS cortado
         FROM outbound_order_lines ol JOIN outbound_orders o ON o.id = ol.order_id JOIN shipment_loads s ON s.id = o.load_id
        WHERE ol.product_id = $1 AND s.status NOT IN ('DISPATCHED','CANCELLED')
        GROUP BY s.id, s.load_number, s.status ORDER BY s.load_number`, [id]);
    const tarefas = await all(pool,
      `SELECT t.task_type AS tipo, t.status, s.barcode AS origem, d.barcode AS destino, t.qty_expected AS qtd, u.full_name AS operador
         FROM warehouse_tasks t JOIN locations s ON s.id = t.source_location_id JOIN locations d ON d.id = t.dest_location_id
         LEFT JOIN users u ON u.id = t.assigned_operator_id
        WHERE t.product_id = $1 AND t.status IN ('PENDING','ASSIGNED','IN_PROGRESS') ORDER BY t.created_at`, [id]);
    const tot = locais.reduce((a, l) => ({ saldo: a.saldo + Number(l.saldo), reservado: a.reservado + Number(l.reservado) }), { saldo: 0, reservado: 0 });
    return { produto: { ...p, deposito: faces[0]?.zone ?? locais[0]?.zone ?? null }, total: tot, faces, locais, demanda, tarefas };
  });

  /**
   * Camadas de cor do mapa. Cada uma devolve [endereço, valor]:
   *  abc      -> curva do produto que está no endereço (A/B/C)
   *  validade -> dias até vencer o lote mais próximo do endereço
   *  bloqueio -> BLOQ (bloqueado/inativo), CONT (contagem aberta)
   *  apanha   -> % livre da face de apanha em relação ao máximo (0 = vazia)
   */
  app.get('/torre/camada', view, async (req) => {
    const tipo = String((req.query as { tipo?: string }).tipo ?? '');
    let rows: any[] = [];
    if (tipo === 'abc') rows = await all(pool,
      `SELECT l.barcode, MIN(p.abc_class) AS v FROM stock_quants q JOIN locations l ON l.id = q.location_id JOIN products p ON p.id = q.product_id
        WHERE q.qty_on_hand > 0 AND NOT l.is_virtual AND l.aisle IS NOT NULL GROUP BY l.barcode`);
    else if (tipo === 'validade') rows = await all(pool,
      `SELECT l.barcode, MIN(lt.expiration_date - CURRENT_DATE) AS v FROM stock_quants q JOIN locations l ON l.id = q.location_id JOIN lots lt ON lt.id = q.lot_id
        WHERE q.qty_on_hand > 0 AND NOT l.is_virtual AND l.aisle IS NOT NULL AND lt.expiration_date IS NOT NULL GROUP BY l.barcode`);
    else if (tipo === 'bloqueio') rows = await all(pool,
      `SELECT l.barcode, CASE WHEN EXISTS (SELECT 1 FROM cycle_count_tasks c WHERE c.location_id = l.id AND c.status IN ('PENDING','IN_PROGRESS','PENDING_APPROVAL'))
                              THEN 'CONT' ELSE 'BLOQ' END AS v
         FROM locations l
        WHERE NOT l.is_virtual AND l.aisle IS NOT NULL AND l.active
          AND ((l.usage IN ('PICKING','FLOW_RACK') AND NOT l.is_pickable AND NOT l.barcode LIKE '%D.%') OR NOT l.is_putaway_allowed
               OR EXISTS (SELECT 1 FROM cycle_count_tasks c WHERE c.location_id = l.id AND c.status IN ('PENDING','IN_PROGRESS','PENDING_APPROVAL')))`);
    else if (tipo === 'apanha') rows = await all(pool,
      `SELECT l.barcode, ROUND(100 * LEAST(1, GREATEST(0, COALESCE((SELECT SUM(q.qty_on_hand - q.qty_reserved) FROM stock_quants q
                    WHERE q.location_id = l.id AND q.product_id = r.product_id), 0) / NULLIF(r.max_qty, 0)))) AS v
         FROM sku_location_rules r JOIN locations l ON l.id = r.location_id WHERE l.is_pickable`);
    else if (tipo === 'armazenagem') rows = await all(pool,
      `SELECT l.barcode, l.storage_class AS v FROM locations l WHERE l.storage_class <> 'NORMAL' AND NOT l.is_virtual`);
    else throw bad('TIPO', 'Camada: abc, validade, bloqueio, apanha ou armazenagem.');
    return { tipo, valores: rows.map((r) => [r.barcode, r.v === null ? null : (isNaN(Number(r.v)) ? r.v : Number(r.v))]) };
  });

  /** Pedir contagem de um endereço (o auditor pega na fila). */
  app.post('/torre/enderecos/:barcode/contagem', coord, async (req, reply) =>
    idempotent(req, reply, 'POST /torre/enderecos/:barcode/contagem', async (db) => {
      const { barcode } = req.params as { barcode: string };
      const l = await one(db, 'SELECT id, warehouse_id FROM locations WHERE barcode = $1 AND NOT is_virtual', [barcode]);
      if (!l) throw notFound('Endereço');
      const open = await one(db, `SELECT 1 FROM cycle_count_tasks WHERE location_id = $1 AND status IN ('PENDING','IN_PROGRESS','PENDING_APPROVAL','RECOUNT_REQUIRED')`, [l.id]);
      if (open) throw conflict('COUNT_OPEN', 'Este endereço já tem contagem aberta.');
      const q = await one(db,
        `SELECT q.product_id, SUM(q.qty_on_hand) AS qtd FROM stock_quants q WHERE q.location_id = $1 GROUP BY q.product_id ORDER BY 2 DESC LIMIT 1`, [l.id])
        ?? await one(db, 'SELECT product_id, 0 AS qtd FROM sku_location_rules WHERE location_id = $1 LIMIT 1', [l.id]);
      const c = await one(db,
        `INSERT INTO cycle_count_tasks (warehouse_id, trigger_source, location_id, product_id, system_qty_snapshot, status)
         VALUES ($1, 'AD_HOC', $2, $3, $4, 'PENDING') RETURNING id`, [l.warehouse_id, l.id, q?.product_id ?? null, q?.qtd ?? 0]);
      await audit(db, 'LOCATION', l.id, 'COUNT_REQUESTED', req.user!.id, { barcode });
      return { id: c.id, severity: 'INFO', message: `Contagem pedida em ${barcode}` };
    }));

  /** Bloquear ou liberar um endereço (não recebe palete nem é usado na separação). */
  app.post('/torre/enderecos/:barcode/bloqueio', coord, async (req, reply) =>
    idempotent(req, reply, 'POST /torre/enderecos/:barcode/bloqueio', async (db) => {
      const { barcode } = req.params as { barcode: string };
      const { bloquear } = (req.body ?? {}) as { bloquear?: boolean };
      const l = await one(db,
        `UPDATE locations SET is_putaway_allowed = $2,
                is_pickable = CASE WHEN $2 THEN usage IN ('PICKING','FLOW_RACK') AND barcode NOT LIKE '%D.%' ELSE FALSE END
          WHERE barcode = $1 AND NOT is_virtual RETURNING id`, [barcode, !bloquear]);
      if (!l) throw notFound('Endereço');
      await audit(db, 'LOCATION', l.id, bloquear ? 'BLOCKED' : 'UNBLOCKED', req.user!.id, { barcode });
      return { severity: 'INFO', message: `${barcode} ${bloquear ? 'bloqueado' : 'liberado'}` };
    }));

  /** Ressuprir agora: manda a empilhadeira descer palete para a face de apanha do produto. */
  app.post('/torre/produto/:id/ressuprir', coord, async (req, reply) =>
    idempotent(req, reply, 'POST /torre/produto/:id/ressuprir', async (db) => {
      const { id } = req.params as { id: string };
      if (!UUID.test(id)) throw notFound('Produto');
      const r = await one(db, 'SELECT max_qty FROM sku_location_rules WHERE product_id = $1 LIMIT 1', [id]);
      if (!r) throw bad('SEM_FACE', 'Este produto não tem endereço de apanha.');
      const res = await createReplenishments(id, Number(r.max_qty), 1, 1);
      if (!res.count) throw conflict('NO_PALLET', 'Não há palete disponível no pulmão para descer.');
      await audit(db, 'PRODUCT', id, 'REPLENISH_REQUESTED', req.user!.id, res);
      return { ...res, severity: 'INFO', message: `Reposição criada: ${res.count} palete(s)` };
    }));
}
