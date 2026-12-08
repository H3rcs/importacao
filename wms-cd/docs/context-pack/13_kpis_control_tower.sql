-- ============================================================================
-- 13_kpis_control_tower.sql — Views da Torre de Controle em Tempo Real
-- Depende de: 01_wms_engine.sql e 04_schema_operations.sql
-- ============================================================================

CREATE OR REPLACE VIEW vw_load_progress AS
WITH line_totals AS (
    SELECT
        o.load_id,
        COUNT(DISTINCT o.id) AS total_orders,
        SUM(ol.qty_ordered) AS qty_ordered,
        SUM(ol.qty_allocated) AS qty_allocated,
        SUM(ol.qty_picked) AS qty_picked,
        SUM(ol.qty_packed) AS qty_packed,
        SUM(ol.qty_shorted) AS qty_shorted
    FROM outbound_orders o
    JOIN outbound_order_lines ol ON ol.order_id = o.id
    WHERE o.load_id IS NOT NULL
    GROUP BY o.load_id
),
pkg_totals AS (
    SELECT
        load_id,
        COUNT(*) AS total_volumes,
        COUNT(*) FILTER (WHERE sealed_at IS NOT NULL) AS sealed_volumes,
        COUNT(*) FILTER (WHERE loaded_at IS NOT NULL) AS loaded_volumes
    FROM outbound_packages
    WHERE load_id IS NOT NULL
    GROUP BY load_id
)
SELECT
    sl.id AS load_id,
    sl.warehouse_id,
    sl.load_number,
    sl.route_code,
    sl.status,
    sl.planned_departure_at,
    COALESCE(lt.total_orders, 0) AS total_orders,
    ROUND(100.0 * COALESCE(lt.qty_picked, 0) / NULLIF(lt.qty_ordered, 0), 1) AS pct_picked,
    ROUND(100.0 * COALESCE(lt.qty_packed, 0) / NULLIF(lt.qty_ordered, 0), 1) AS pct_packed,
    COALESCE(lt.qty_shorted, 0) AS qty_shorted,
    COALESCE(pt.total_volumes, 0) AS total_volumes,
    COALESCE(pt.loaded_volumes, 0) AS loaded_volumes,
    ROUND(100.0 * COALESCE(pt.loaded_volumes, 0) / NULLIF(pt.total_volumes, 0), 1) AS pct_loaded,
    (sl.planned_departure_at < NOW() AND sl.status <> 'DISPATCHED') AS is_delayed
FROM shipment_loads sl
LEFT JOIN line_totals lt ON lt.load_id = sl.id
LEFT JOIN pkg_totals pt ON pt.load_id = sl.id;

CREATE OR REPLACE VIEW vw_dock_to_stock AS
SELECT
    ir.warehouse_id,
    DATE_TRUNC('day', ir.completed_at) AS day,
    COUNT(*) AS receipts_completed,
    ROUND(AVG(EXTRACT(EPOCH FROM (ir.completed_at - ya.dock_in_at)) / 3600.0)::NUMERIC, 2) AS avg_hours_dock_to_stock,
    ROUND(MAX(EXTRACT(EPOCH FROM (ir.completed_at - ya.dock_in_at)) / 3600.0)::NUMERIC, 2) AS max_hours_dock_to_stock
FROM inbound_receipts ir
JOIN yard_appointments ya ON ya.id = ir.appointment_id
WHERE ir.status = 'COMPLETED'
  AND ya.dock_in_at IS NOT NULL
  AND ir.completed_at IS NOT NULL
GROUP BY ir.warehouse_id, DATE_TRUNC('day', ir.completed_at);

CREATE OR REPLACE VIEW vw_ira_accuracy AS
SELECT
    warehouse_id,
    DATE_TRUNC('month', resolved_at) AS month,
    COUNT(*) AS locations_counted,
    COUNT(*) FILTER (WHERE variance_qty = 0) AS exact_matches,
    ROUND(100.0 * COUNT(*) FILTER (WHERE variance_qty = 0) / NULLIF(COUNT(*), 0), 2) AS ira_location_pct,
    ROUND(
        100.0 * (1.0 - SUM(ABS(variance_qty)) / NULLIF(SUM(GREATEST(system_qty_snapshot, 1)), 0)),
        2
    ) AS ira_unit_pct
FROM cycle_count_tasks
WHERE status = 'APPROVED' AND resolved_at IS NOT NULL
GROUP BY warehouse_id, DATE_TRUNC('month', resolved_at);

CREATE OR REPLACE VIEW vw_operator_lms_efficiency AS
SELECT
    t.warehouse_id,
    t.assigned_operator_id AS operator_id,
    DATE_TRUNC('day', t.completed_at) AS work_day,
    t.task_type,
    COUNT(*) AS tasks_completed,
    SUM(t.qty_confirmed) AS total_units,
    ROUND(SUM(ls.base_seconds_per_task + (t.qty_confirmed * ls.seconds_per_unit)) / 60.0, 1) AS standard_minutes,
    ROUND(SUM(EXTRACT(EPOCH FROM (t.completed_at - t.started_at))) / 60.0, 1) AS actual_minutes,
    ROUND(
        100.0 * SUM(ls.base_seconds_per_task + (t.qty_confirmed * ls.seconds_per_unit))
        / NULLIF(SUM(EXTRACT(EPOCH FROM (t.completed_at - t.started_at))), 0),
        1
    ) AS efficiency_pct
FROM warehouse_tasks t
JOIN labor_standards ls
  ON ls.warehouse_id = t.warehouse_id
 AND ls.task_type = t.task_type
 AND (ls.zone IS NULL OR ls.zone = t.zone)
WHERE t.status = 'COMPLETED'
  AND t.started_at IS NOT NULL
  AND t.completed_at IS NOT NULL
  AND t.completed_at > t.started_at
GROUP BY t.warehouse_id, t.assigned_operator_id, DATE_TRUNC('day', t.completed_at), t.task_type;
