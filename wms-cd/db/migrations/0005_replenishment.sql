-- ============================================================================
-- 03_replenishment_query.sql — Cálculo de Ressuprimento Preventivo (Min/Max)
-- Identifica endereços de Picking abaixo do mínimo considerando o que já está
-- em trânsito (tarefas REPLENISH abertas) e arredonda pelo múltiplo logístico.
-- ============================================================================

-- [wms-cd] Encapsulado em VIEW para ser consumido pela API/worker de ressuprimento.
CREATE OR REPLACE VIEW vw_replenishment_needs AS
WITH picking_stock AS (
    SELECT location_id, product_id, COALESCE(SUM(qty_on_hand - qty_reserved), 0) AS free_qty
    FROM stock_quants
    WHERE status = 'AVAILABLE'
    GROUP BY location_id, product_id
),
open_replenish AS (
    SELECT dest_location_id AS location_id, product_id, COALESCE(SUM(qty_expected - qty_confirmed), 0) AS in_flight
    FROM warehouse_tasks
    WHERE task_type = 'REPLENISH' AND status IN ('PENDING', 'ASSIGNED', 'IN_PROGRESS')
    GROUP BY dest_location_id, product_id
)
SELECT
    r.warehouse_id,
    r.product_id,
    r.location_id AS dest_picking_loc,
    r.min_qty,
    r.max_qty,
    COALESCE(p.free_qty, 0) + COALESCE(o.in_flight, 0) AS projected_qty,
    CEIL((r.max_qty - (COALESCE(p.free_qty, 0) + COALESCE(o.in_flight, 0))) / r.replenish_multiple) * r.replenish_multiple AS qty_to_replenish
FROM sku_location_rules r
LEFT JOIN picking_stock p ON p.location_id = r.location_id AND p.product_id = r.product_id
LEFT JOIN open_replenish o ON o.location_id = r.location_id AND o.product_id = r.product_id
WHERE (COALESCE(p.free_qty, 0) + COALESCE(o.in_flight, 0)) <= r.min_qty;
