import type { FastifyInstance } from 'fastify';
import { all, one, pool } from '../lib/db.js';
import { requireRole, RBAC } from '../lib/auth.js';

export default async function situacaoRoutes(app: FastifyInstance) {
  /**
   * Situação de Carga no formato do relatório da operação:
   * carga, nome, veículo, box, 24 h e, por depósito, [separação, conferência] = 'a/b' | 'X' | '-'.
   */
  app.get('/situacao-carga', { preHandler: requireRole(RBAC.view) }, async () => {
    const cargas = await all(pool,
      `SELECT load_id AS id, carga, nome, veiculo, box, h24, loja, status, etapa, s, itens, pct, estado,
              gargalo, gargalo_pct, volumes, volumes_carregados, atrasada, partida_prevista, despachada_em
         FROM vw_situacao_carga
        ORDER BY (status = 'DISPATCHED'), box NULLS LAST, carga`);
    const resumo = await one(pool,
      `SELECT COUNT(*)::int AS cargas,
              COUNT(*) FILTER (WHERE estado = 'pronta')::int AS prontas,
              COUNT(*) FILTER (WHERE estado = 'andamento')::int AS andamento,
              COUNT(*) FILTER (WHERE estado = 'naoIniciada')::int AS nao_iniciadas,
              COUNT(*) FILTER (WHERE status = 'DISPATCHED')::int AS despachadas,
              COUNT(*) FILTER (WHERE atrasada)::int AS atrasadas
         FROM vw_situacao_carga`);
    const excecoes = await one(pool,
      `SELECT (SELECT COUNT(*)::int FROM cycle_count_tasks WHERE status IN ('PENDING','IN_PROGRESS')) AS contagens_abertas,
              (SELECT COUNT(*)::int FROM cycle_count_tasks WHERE status = 'PENDING_APPROVAL') AS contagens_alcada,
              (SELECT COUNT(*)::int FROM warehouse_tasks WHERE task_type = 'REPLENISH' AND status IN ('PENDING','ASSIGNED','IN_PROGRESS')) AS ressuprimentos,
              (SELECT COUNT(*)::int FROM warehouse_tasks WHERE task_type = 'PICK' AND status = 'SHORTED') AS rupturas,
              (SELECT COUNT(*)::int FROM integration_outbox WHERE status = 'DEAD_LETTER') AS dlq`);
    return { emitido: new Date().toISOString(), resumo, excecoes, cargas };
  });

  app.get('/loads', { preHandler: requireRole(RBAC.view) }, async () =>
    all(pool, `SELECT l.id, l.load_number, l.status, l.route_code, l.vehicle_type, l.is_24h, l.is_store_load,
                      l.vehicle_arrived_at, l.planned_departure_at, d.barcode AS box
                 FROM shipment_loads l LEFT JOIN locations d ON d.id = l.dock_location_id ORDER BY l.planned_departure_at`));

  app.get('/loads/:id/volumes', { preHandler: requireRole(RBAC.view) }, async (req) => {
    const { id } = req.params as { id: string };
    return all(pool,
      `SELECT x.lpn_code AS label, pk.volume_seq, pk.volume_total, o.external_order_ref AS pedido, o.delivery_sequence,
              pk.loaded_at IS NOT NULL AS carregado
         FROM outbound_packages pk JOIN lpns x ON x.id = pk.lpn_id JOIN outbound_orders o ON o.id = pk.order_id
        WHERE pk.load_id = $1 ORDER BY o.delivery_sequence DESC, x.lpn_code`, [id]);
  });

  /** Catálogo com o depósito da face de apanha e a caixa padrão (usado pelo simulador e pela Torre). */
  app.get('/products', { preHandler: requireRole(RBAC.view) }, async () =>
    all(pool,
      `SELECT p.sku, p.description, p.abc_class AS abc, l.zone AS deposito,
              COALESCE((SELECT MAX(base_qty) FROM product_packaging pp WHERE pp.product_id = p.id AND pp.uom_code <> 'UN'), 1) AS caixa
         FROM products p
         LEFT JOIN sku_location_rules r ON r.product_id = p.id
         LEFT JOIN locations l ON l.id = r.location_id
        WHERE p.active ORDER BY p.sku`));

  app.get('/health', async () => ({ ok: true, db: (await one(pool, 'SELECT 1 AS ok'))?.ok === 1, sistema: 'WMS do CD', autor: 'Hércules Santos da Silva Lima' }));
}
