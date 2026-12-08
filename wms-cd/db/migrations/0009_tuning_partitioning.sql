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

-- 2. [wms-cd] PARTICIONAMENTO DO KARDEX: ADIADO PARA A FASE 6
-- O modelo original (stock_moves_partitioned) não aceita UNIQUE(idempotency_key)
-- sem incluir executed_at, o que quebraria a idempotência de fn_execute_stock_move.
-- A migração para partições virá junto com a tabela stock_move_keys
-- (idempotency_key PK -> move_id) não particionada. Modelo original preservado em
-- docs/deferred/stock_moves_partitioned.sql.

-- 3. OBSERVABILIDADE EM TEMPO REAL
CREATE OR REPLACE VIEW vw_db_health_alerts AS
SELECT
    (SELECT COUNT(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND NOW() - query_start > INTERVAL '3 seconds') AS stuck_locks_gt_3s,
    (SELECT COUNT(*) FROM integration_outbox WHERE published = FALSE AND created_at < NOW() - INTERVAL '5 minutes') AS outbox_lag_gt_5m,
    (SELECT COUNT(*) FROM warehouse_tasks WHERE status = 'ASSIGNED' AND started_at < NOW() - INTERVAL '45 minutes') AS abandoned_rf_tasks;
