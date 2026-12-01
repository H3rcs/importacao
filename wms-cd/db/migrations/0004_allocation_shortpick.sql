-- ============================================================================
-- 05_allocation_and_shortpick.sql — Alocação FEFO/FIFO + Cascata de Short-Pick
-- Depende de: 01_wms_engine.sql e 04_schema_operations.sql
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_allocate_order_line(
    p_wave_id UUID,
    p_order_line_id UUID,
    p_staging_dock_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_line RECORD;
    v_prod RECORD;
    v_case_qty NUMERIC := 1;
    v_remaining NUMERIC;
    v_min_exp DATE;
    v_q RECORD;
    v_take NUMERIC;
    v_mode VARCHAR(15);
    v_task_id UUID;
    v_bulk_available NUMERIC;
    v_allocated_total NUMERIC := 0;
    v_replenish_triggered BOOLEAN := FALSE;
    v_locked_ids UUID[];
BEGIN
    SELECT ol.*, o.warehouse_id, o.priority, w.wave_code
    INTO v_line
    FROM outbound_order_lines ol
    JOIN outbound_orders o ON o.id = ol.order_id
    JOIN waves w ON w.id = p_wave_id
    WHERE ol.id = p_order_line_id
    FOR UPDATE OF ol;

    SELECT * INTO v_prod FROM products WHERE id = v_line.product_id;

    SELECT COALESCE(MAX(base_qty), 1) INTO v_case_qty
    FROM product_packaging
    WHERE product_id = v_prod.id AND uom_code IN ('CX', 'FD') AND is_pickable_unit = TRUE;

    v_remaining := v_line.qty_ordered - v_line.qty_allocated - v_line.qty_shorted;
    IF v_remaining <= 0 THEN
        RETURN jsonb_build_object('allocated', 0, 'unallocated_remaining', 0, 'replenish_triggered', FALSE);
    END IF;

    v_min_exp := CURRENT_DATE + COALESCE(v_line.min_shelf_life_days, v_prod.min_shelf_life_outbound_days, 0);

    -- [wms-cd] Pré-lock determinístico: trava os quants candidatos na MESMA ordem
    -- usada por fn_execute_stock_move (location_id, status) ANTES de percorrer em
    -- ordem FEFO/FIFO, e guarda EXATAMENTE o conjunto travado. O laço abaixo só
    -- enxerga esse conjunto: um saldo criado por outra transação depois do lock
    -- (invisível nesta foto) não pode ser travado fora de ordem -> sem deadlock.
    -- Esse saldo novo entra na próxima alocação.
    SELECT COALESCE(array_agg(l.id), '{}') INTO v_locked_ids
    FROM (
        SELECT sq.id
        FROM stock_quants sq
        WHERE sq.warehouse_id = v_line.warehouse_id
          AND sq.product_id = v_line.product_id
          AND sq.status = 'AVAILABLE'
        ORDER BY sq.location_id ASC, sq.status ASC, sq.lpn_id ASC NULLS FIRST, sq.lot_id ASC NULLS FIRST
        FOR UPDATE
    ) l;

    FOR v_q IN
        SELECT
            sq.id AS quant_id,
            sq.location_id,
            sq.lot_id,
            sq.lpn_id,
            (sq.qty_on_hand - sq.qty_reserved) AS qty_free,
            l.usage AS loc_usage,
            l.zone AS loc_zone,
            lt.expiration_date
        FROM stock_quants sq
        JOIN locations l ON l.id = sq.location_id
        LEFT JOIN lots lt ON lt.id = sq.lot_id
        WHERE sq.id = ANY(v_locked_ids)
          AND (sq.qty_on_hand - sq.qty_reserved) > 0
          AND l.active = TRUE
          AND l.is_pickable = TRUE
          AND (lt.expiration_date IS NULL OR lt.expiration_date >= v_min_exp)
        ORDER BY
            CASE WHEN v_prod.removal_policy = 'FEFO' THEN lt.expiration_date END ASC NULLS LAST,
            CASE WHEN v_prod.removal_policy = 'LIFO' THEN sq.updated_at END DESC,
            sq.updated_at ASC,
            (sq.qty_on_hand - sq.qty_reserved) ASC,
            sq.id ASC
    LOOP
        EXIT WHEN v_remaining <= 0;

        IF v_case_qty > 1 AND v_remaining >= v_case_qty AND v_q.qty_free >= v_case_qty THEN
            v_take := FLOOR(LEAST(v_remaining, v_q.qty_free) / v_case_qty) * v_case_qty;
            v_mode := 'FULL_CASE';
        ELSE
            v_take := LEAST(v_remaining, v_q.qty_free);
            v_mode := 'EACH_UNIT';
        END IF;

        IF v_take > 0 THEN
            UPDATE stock_quants
            SET qty_reserved = qty_reserved + v_take,
                updated_at = NOW()
            WHERE id = v_q.quant_id;

            INSERT INTO warehouse_tasks (
                warehouse_id, task_type, zone, priority, wave_code,
                product_id, lot_id, lpn_id, source_location_id, dest_location_id, qty_expected
            ) VALUES (
                v_line.warehouse_id, 'PICK', v_q.loc_zone, v_line.priority, v_line.wave_code,
                v_line.product_id, v_q.lot_id, v_q.lpn_id, v_q.location_id, p_staging_dock_id, v_take
            ) RETURNING id INTO v_task_id;

            INSERT INTO stock_allocations (
                wave_id, order_line_id, quant_id, task_id, pick_mode, qty_allocated
            ) VALUES (
                p_wave_id, p_order_line_id, v_q.quant_id, v_task_id, v_mode, v_take
            );

            v_remaining := v_remaining - v_take;
            v_allocated_total := v_allocated_total + v_take;
        END IF;
    END LOOP;

    UPDATE outbound_order_lines
    SET qty_allocated = qty_allocated + v_allocated_total
    WHERE id = p_order_line_id;

    IF v_remaining > 0 THEN
        SELECT COALESCE(SUM(sq.qty_on_hand - sq.qty_reserved), 0) INTO v_bulk_available
        FROM stock_quants sq
        JOIN locations l ON l.id = sq.location_id
        WHERE sq.warehouse_id = v_line.warehouse_id
          AND sq.product_id = v_line.product_id
          AND sq.status = 'AVAILABLE'
          AND l.usage = 'BULK_STORAGE';

        IF v_bulk_available > 0 THEN
            INSERT INTO integration_outbox (event_type, aggregate_id, payload)
            VALUES (
                'URGENT_REPLENISHMENT_NEEDED',
                p_order_line_id,
                jsonb_build_object(
                    'wave_id', p_wave_id,
                    'product_id', v_line.product_id,
                    'qty_missing', v_remaining,
                    'bulk_available', v_bulk_available
                )
            );
            v_replenish_triggered := TRUE;
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'allocated', v_allocated_total,
        'unallocated_remaining', v_remaining,
        'replenish_triggered', v_replenish_triggered
    );
END;
$$;

CREATE OR REPLACE FUNCTION fn_report_short_pick(
    p_task_id UUID,
    p_qty_actually_found NUMERIC,
    p_operator_id UUID,
    p_reason VARCHAR DEFAULT 'PHYSICAL_STOCK_MISSING'
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_task RECORD;
    v_alloc RECORD;
    v_short_qty NUMERIC;
    v_sys_qty NUMERIC;
    v_cc_id UUID;
BEGIN
    SELECT * INTO v_task FROM warehouse_tasks WHERE id = p_task_id FOR UPDATE;
    IF NOT FOUND OR v_task.status NOT IN ('ASSIGNED', 'IN_PROGRESS') THEN
        RAISE EXCEPTION 'Tarefa inválida para short-pick.';
    END IF;

    IF p_qty_actually_found >= v_task.qty_expected OR p_qty_actually_found < 0 THEN
        RAISE EXCEPTION 'Quantidade encontrada inválida para ruptura.';
    END IF;

    v_short_qty := v_task.qty_expected - p_qty_actually_found;

    SELECT * INTO v_alloc FROM stock_allocations WHERE task_id = p_task_id FOR UPDATE;

    UPDATE stock_quants
    SET qty_reserved = GREATEST(0, qty_reserved - v_short_qty),
        updated_at = NOW()
    WHERE id = v_alloc.quant_id
    RETURNING qty_on_hand INTO v_sys_qty;

    UPDATE locations SET is_pickable = FALSE WHERE id = v_task.source_location_id;

    UPDATE warehouse_tasks
    SET qty_confirmed = p_qty_actually_found, status = 'SHORTED', completed_at = NOW()
    WHERE id = p_task_id;

    UPDATE stock_allocations
    SET qty_picked = p_qty_actually_found, status = 'SHORTED'
    WHERE id = v_alloc.id;

    UPDATE outbound_order_lines
    SET qty_allocated = qty_allocated - v_short_qty,
        qty_picked = qty_picked + p_qty_actually_found,
        qty_shorted = qty_shorted + v_short_qty
    WHERE id = v_alloc.order_line_id;

    INSERT INTO cycle_count_tasks (
        warehouse_id, trigger_source, location_id, product_id, system_qty_snapshot, status
    ) VALUES (
        v_task.warehouse_id, 'SHORT_PICK', v_task.source_location_id, v_task.product_id, v_sys_qty, 'PENDING'
    ) RETURNING id INTO v_cc_id;

    INSERT INTO integration_outbox (event_type, aggregate_id, payload)
    VALUES (
        'SHORT_PICK_DETECTED',
        p_task_id,
        jsonb_build_object(
            'order_line_id', v_alloc.order_line_id,
            'location_id', v_task.source_location_id,
            'product_id', v_task.product_id,
            'short_qty', v_short_qty,
            'cycle_count_task_id', v_cc_id,
            'operator_id', p_operator_id,
            'reason', p_reason
        )
    );

    RETURN jsonb_build_object(
        'short_qty', v_short_qty,
        'location_blocked', v_task.source_location_id,
        'cycle_count_id', v_cc_id
    );
END;
$$;
