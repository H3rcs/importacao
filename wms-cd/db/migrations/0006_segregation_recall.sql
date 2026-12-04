-- ============================================================================
-- 15_segregation_and_recall.sql — Segregação Química/Sanitária + Recall Lote
-- Depende de: 01_wms_engine.sql
-- ============================================================================

CREATE TYPE hazard_class AS ENUM (
    'GENERAL', 'FOOD_FEED', 'CLEANING_CHEMICAL', 'FLAMMABLE', 'AGRO_TOXIC', 'FRAGILE', 'HIGH_VALUE'
);

ALTER TABLE products ADD COLUMN IF NOT EXISTS hazard hazard_class NOT NULL DEFAULT 'GENERAL';
ALTER TABLE locations ADD COLUMN IF NOT EXISTS allowed_hazards hazard_class[] NOT NULL DEFAULT ARRAY['GENERAL']::hazard_class[];

CREATE TABLE IF NOT EXISTS hazard_incompatibilities (
    class_a hazard_class NOT NULL,
    class_b hazard_class NOT NULL,
    rule_level VARCHAR(10) NOT NULL CHECK (rule_level IN ('BLOCK', 'WARN')),
    PRIMARY KEY (class_a, class_b)
);

INSERT INTO hazard_incompatibilities VALUES
('FOOD_FEED', 'AGRO_TOXIC', 'BLOCK'),
('FOOD_FEED', 'CLEANING_CHEMICAL', 'BLOCK'),
('FOOD_FEED', 'FLAMMABLE', 'BLOCK'),
('FLAMMABLE', 'AGRO_TOXIC', 'BLOCK')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION fn_validate_putaway_segregation(
    p_product_id UUID,
    p_dest_location_id UUID
) RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
    v_prod_hazard hazard_class;
    v_loc RECORD;
    v_conflict_exists BOOLEAN;
BEGIN
    SELECT hazard INTO v_prod_hazard FROM products WHERE id = p_product_id;
    SELECT * INTO v_loc FROM locations WHERE id = p_dest_location_id;

    IF NOT (v_prod_hazard = ANY(v_loc.allowed_hazards)) THEN
        RAISE EXCEPTION 'BLOQUEIO SEGREGACAO: Endereço % não permite classe %.', v_loc.barcode, v_prod_hazard;
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM stock_quants sq
        JOIN locations l ON l.id = sq.location_id
        JOIN products p ON p.id = sq.product_id
        JOIN hazard_incompatibilities hi
          ON (hi.class_a = v_prod_hazard AND hi.class_b = p.hazard)
          OR (hi.class_b = v_prod_hazard AND hi.class_a = p.hazard)
        WHERE l.warehouse_id = v_loc.warehouse_id
          AND l.zone = v_loc.zone
          AND sq.qty_on_hand > 0
          AND hi.rule_level = 'BLOCK'
    ) INTO v_conflict_exists;

    IF v_conflict_exists THEN
        RAISE EXCEPTION 'BLOQUEIO SEGREGACAO: Zona % contém produto incompatível com %.', v_loc.zone, v_prod_hazard;
    END IF;

    RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION fn_execute_lot_recall(
    p_product_id UUID,
    p_lot_number VARCHAR,
    p_operator_id UUID,
    p_reason VARCHAR
) RETURNS TABLE (
    blocked_internal_qty NUMERIC,
    affected_customers JSONB
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_lot_id UUID;
    v_q RECORD;
    v_blocked NUMERIC := 0;
    v_customers JSONB;
BEGIN
    SELECT id INTO v_lot_id FROM lots WHERE product_id = p_product_id AND lot_number = p_lot_number;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lote % não encontrado.', p_lot_number; END IF;

    FOR v_q IN
        SELECT * FROM stock_quants
        WHERE product_id = p_product_id AND lot_id = v_lot_id AND status = 'AVAILABLE' AND qty_on_hand > 0
        FOR UPDATE
    LOOP
        IF v_q.qty_reserved > 0 THEN
            UPDATE stock_quants SET qty_reserved = 0 WHERE id = v_q.id;
        END IF;

        PERFORM fn_execute_stock_move(
            gen_random_uuid(), 'STATUS_CHANGE', v_q.product_id, v_q.lot_id, v_q.lpn_id,
            v_q.location_id, v_q.location_id, 'AVAILABLE', 'BLOCKED',
            v_q.qty_on_hand, 'RECALL-' || p_lot_number, p_reason, p_operator_id, FALSE
        );
        v_blocked := v_blocked + v_q.qty_on_hand;
    END LOOP;

    SELECT COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
        'reference_doc', sm.reference_doc,
        'qty_shipped', sm.quantity,
        'shipped_at', sm.executed_at
    )), '[]'::jsonb)
    INTO v_customers
    FROM stock_moves sm
    WHERE sm.product_id = p_product_id
      AND sm.lot_id = v_lot_id
      AND sm.move_kind = 'SHIP';

    RETURN QUERY SELECT v_blocked, v_customers;
END;
$$;
