-- ============================================================================
-- 18_postgres_tuning_and_partitioning.sql — Tuning de Escala PostgreSQL 16+
-- Depende de: 01_wms_engine.sql
-- ============================================================================

-- 1. HOT UPDATES (evita table bloat por alto volume de UPDATEs em saldos/tarefas)
ALTER TABLE stock_quants SET (
    fillfactor = 70,
    autovacuum_vacuum_scale_factor = 0.02,
    autovacuum_analyze_scale_factor = 0.01,
    autovacuum_vacuum_cost_limit = 1000
);

ALTER TABLE warehouse_tasks SET (
    fillfactor = 80,
    autovacuum_vacuum_scale_factor = 0.05
);

-- 2. MODELO DE PARTICIONAMENTO MENSAL PARA KARDEX (50M+ LINHAS)
CREATE TABLE IF NOT EXISTS stock_moves_partitioned (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    idempotency_key UUID NOT NULL,
    move_kind move_type NOT NULL,
    product_id UUID NOT NULL,
    lot_id UUID,
    lpn_id UUID,
    source_location_id UUID NOT NULL,
    dest_location_id UUID NOT NULL,
    source_status inventory_status NOT NULL,
    dest_status inventory_status NOT NULL,
    quantity NUMERIC(14,4) NOT NULL CHECK (quantity > 0),
    reference_doc VARCHAR(80),
    reason_code VARCHAR(50),
    operator_id UUID NOT NULL,
    executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (id, executed_at)
) PARTITION BY RANGE (executed_at);

CREATE TABLE IF NOT EXISTS stock_moves_2026_12 PARTITION OF stock_moves_partitioned
    FOR VALUES FROM ('2026-12-01 00:00:00+00') TO ('2027-01-01 00:00:00+00');
CREATE TABLE IF NOT EXISTS stock_moves_2027_01 PARTITION OF stock_moves_partitioned
    FOR VALUES FROM ('2027-01-01 00:00:00+00') TO ('2027-02-01 00:00:00+00');

-- 3. OBSERVABILIDADE EM TEMPO REAL
CREATE OR REPLACE VIEW vw_db_health_alerts AS
SELECT
    (SELECT COUNT(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND NOW() - query_start > INTERVAL '3 seconds') AS stuck_locks_gt_3s,
    (SELECT COUNT(*) FROM integration_outbox WHERE published = FALSE AND created_at < NOW() - INTERVAL '5 minutes') AS outbox_lag_gt_5m,
    (SELECT COUNT(*) FROM warehouse_tasks WHERE status = 'ASSIGNED' AND started_at < NOW() - INTERVAL '45 minutes') AS abandoned_rf_tasks;
