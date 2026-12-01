-- ============================================================================
-- 10_stress_and_audit.sql — Prova Matemática Double-Entry (Drift = 0)
-- ============================================================================
-- Esta query DEVE retornar ZERO linhas sempre. Qualquer linha indica bug grave.

WITH ledger_entries AS (
    SELECT
        m.dest_location_id AS location_id,
        m.product_id,
        m.lot_id,
        m.lpn_id,
        m.dest_status AS status,
        m.quantity AS delta
    FROM stock_moves m
    JOIN locations l ON l.id = m.dest_location_id
    WHERE l.is_virtual = FALSE

    UNION ALL

    SELECT
        m.source_location_id AS location_id,
        m.product_id,
        m.lot_id,
        m.lpn_id,
        m.source_status AS status,
        -m.quantity AS delta
    FROM stock_moves m
    JOIN locations l ON l.id = m.source_location_id
    WHERE l.is_virtual = FALSE
),
ledger_balance AS (
    SELECT location_id, product_id, lot_id, lpn_id, status, SUM(delta) AS ledger_qty
    FROM ledger_entries
    GROUP BY location_id, product_id, lot_id, lpn_id, status
),
quant_balance AS (
    SELECT location_id, product_id, lot_id, lpn_id, status, qty_on_hand AS quant_qty
    FROM stock_quants
)
SELECT
    COALESCE(lb.location_id, qb.location_id) AS location_id,
    COALESCE(lb.product_id, qb.product_id) AS product_id,
    COALESCE(lb.lot_id, qb.lot_id) AS lot_id,
    COALESCE(lb.lpn_id, qb.lpn_id) AS lpn_id,
    COALESCE(lb.status, qb.status) AS status,
    COALESCE(lb.ledger_qty, 0) AS ledger_qty,
    COALESCE(qb.quant_qty, 0) AS quant_qty,
    COALESCE(qb.quant_qty, 0) - COALESCE(lb.ledger_qty, 0) AS drift
FROM ledger_balance lb
FULL OUTER JOIN quant_balance qb
  ON lb.location_id = qb.location_id
 AND lb.product_id = qb.product_id
 AND lb.lot_id IS NOT DISTINCT FROM qb.lot_id
 AND lb.lpn_id IS NOT DISTINCT FROM qb.lpn_id
 AND lb.status = qb.status
WHERE COALESCE(lb.ledger_qty, 0) <> COALESCE(qb.quant_qty, 0);

/* ============================================================================
 * SCRIPT PGBENCH DE ESTRESSE CONCORRENTE (50 THREADS NO MESMO ENDEREÇO)
 * Salvar bloco abaixo como stress_concurrent_pick.sql e rodar:
 *   pgbench -h localhost -U wms -d wms_core -c 50 -j 8 -t 4 -f stress_concurrent_pick.sql
 * ----------------------------------------------------------------------------
 * SELECT fn_execute_stock_move(
 *     gen_random_uuid(), 'PICK',
 *     (SELECT id FROM products WHERE sku = 'SKU-1001'), NULL, NULL,
 *     (SELECT id FROM locations WHERE barcode = 'R01-P01-N1-A1'),
 *     (SELECT id FROM locations WHERE barcode = 'DOCA-REC-01'),
 *     'AVAILABLE', 'AVAILABLE', 1, 'STRESS-TEST', NULL, gen_random_uuid(), FALSE
 * );
 * ============================================================================ */
