-- ============================================================================
-- 01_wms_engine.sql — Núcleo Transacional WMS (PostgreSQL 16+)
-- Padrões: Double-Entry Ledger, LPN Recursivo, Quants Físicos, Anti-Deadlock,
--          Status de Qualidade, Outbox/Inbox, RBAC e Auditoria Append-Only
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. TIPOS ENUMERADOS
CREATE TYPE location_usage AS ENUM (
    'SUPPLIER', 'CUSTOMER', 'INVENTORY_LOSS', 'SCRAP',
    'RECEIVING_DOCK', 'QC_HOLD', 'BULK_STORAGE', 'PICKING',
    'FLOW_RACK', 'PICKABLE_STAGING', 'PACKING_STATION',
    'SHIPPING_DOCK', 'STAGING_REDELIVERY', 'TRANSIT'
);

CREATE TYPE inventory_status AS ENUM ('AVAILABLE', 'DAMAGED', 'QC_HOLD', 'EXPIRED', 'BLOCKED');
CREATE TYPE tracking_mode AS ENUM ('NONE', 'LOT', 'SERIAL');
CREATE TYPE removal_strategy AS ENUM ('FIFO', 'FEFO', 'LIFO');
CREATE TYPE lpn_status AS ENUM ('OPEN', 'SEALED', 'IN_TRANSIT', 'SHIPPED', 'CONSUMED');
CREATE TYPE move_type AS ENUM (
    'RECEIPT', 'PUTAWAY', 'REPLENISHMENT', 'PICK', 'PACK',
    'SHIP', 'INTERNAL_TRANSFER', 'CYCLE_COUNT_ADJ', 'STATUS_CHANGE', 'RETURN', 'SCRAP'
);
CREATE TYPE task_status AS ENUM ('PENDING', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'SHORTED', 'CANCELLED');
CREATE TYPE user_role AS ENUM (
    'RECEIVER', 'FORKLIFT', 'PICKER', 'PACKER', 'AUDITOR', 'COORDINATOR', 'ADMIN'
);

-- 2. ARMAZÉNS, USUÁRIOS (CRACHÁ/PIN) E ENDEREÇAMENTO 4D
CREATE TABLE warehouses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(20) UNIQUE NOT NULL,
    name VARCHAR(120) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID REFERENCES warehouses(id),
    badge_code VARCHAR(40) UNIQUE NOT NULL, -- Ex: 'BADGE-0412'
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(150) UNIQUE,
    pin_hash TEXT NOT NULL,                 -- Argon2/bcrypt do PIN de 4-6 dígitos
    password_hash TEXT,                     -- Usado no painel Web (Coordenador/Admin)
    role user_role NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE rf_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    device_id VARCHAR(100) NOT NULL,
    token_hash TEXT UNIQUE NOT NULL,
    revoked BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at TIMESTAMPTZ NOT NULL,
    last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE locations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID REFERENCES warehouses(id),
    barcode VARCHAR(64) UNIQUE NOT NULL,
    usage location_usage NOT NULL,
    is_virtual BOOLEAN GENERATED ALWAYS AS (
        usage IN ('SUPPLIER', 'CUSTOMER', 'INVENTORY_LOSS', 'SCRAP')
    ) STORED,
    is_pickable BOOLEAN NOT NULL DEFAULT FALSE,
    is_putaway_allowed BOOLEAN NOT NULL DEFAULT TRUE,
    allow_mixed_lots BOOLEAN NOT NULL DEFAULT TRUE,
    zone VARCHAR(20),
    aisle VARCHAR(10),
    bay VARCHAR(10),
    level VARCHAR(10),
    position VARCHAR(10),
    pick_sequence INT NOT NULL DEFAULT 0,
    max_weight_g BIGINT,
    max_volume_cm3 BIGINT,
    check_digit VARCHAR(4),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    CONSTRAINT chk_physical_has_wh CHECK (is_virtual OR warehouse_id IS NOT NULL)
);

CREATE INDEX idx_locations_wh_usage ON locations(warehouse_id, usage) WHERE active = TRUE;
CREATE INDEX idx_locations_pick_seq ON locations(warehouse_id, pick_sequence);

-- 3. PRODUTOS + NORMA LOGÍSTICA (UNIDADE / CAIXA / LASTRO x CAMADA / CUBAGEM)
CREATE TABLE products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sku VARCHAR(50) UNIQUE NOT NULL,
    description VARCHAR(255) NOT NULL,
    base_uom VARCHAR(16) NOT NULL DEFAULT 'UN',
    tracking tracking_mode NOT NULL DEFAULT 'NONE',
    removal_policy removal_strategy NOT NULL DEFAULT 'FIFO',
    abc_class CHAR(1) CHECK (abc_class IN ('A','B','C')),
    is_kit BOOLEAN NOT NULL DEFAULT FALSE,
    shelf_life_days INT,
    min_shelf_life_outbound_days INT DEFAULT 0,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE product_packaging (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    uom_code VARCHAR(16) NOT NULL,               -- 'UN', 'DP', 'CX', 'FD', 'PLT'
    barcode VARCHAR(64) UNIQUE,                  -- EAN-13, DUN-14, etc.
    base_qty NUMERIC(14,4) NOT NULL CHECK (base_qty > 0),
    length_mm INT NOT NULL DEFAULT 0,
    width_mm INT NOT NULL DEFAULT 0,
    height_mm INT NOT NULL DEFAULT 0,
    gross_weight_g INT NOT NULL DEFAULT 0,
    net_weight_g INT NOT NULL DEFAULT 0,
    ti_cases_per_layer INT,                      -- Lastro
    hi_layers_per_pallet INT,                    -- Camadas
    is_pickable_unit BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (product_id, uom_code, barcode)
);

CREATE INDEX idx_product_packaging_barcode ON product_packaging(barcode) WHERE barcode IS NOT NULL;

CREATE TABLE sku_location_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    product_id UUID NOT NULL REFERENCES products(id),
    location_id UUID NOT NULL REFERENCES locations(id),
    min_qty NUMERIC(14,4) NOT NULL CHECK (min_qty >= 0),
    max_qty NUMERIC(14,4) NOT NULL CHECK (max_qty > min_qty),
    replenish_multiple NUMERIC(14,4) NOT NULL DEFAULT 1,
    UNIQUE (warehouse_id, product_id, location_id)
);

-- 4. LOTES, LPNS, QUANTS (APENAS LOCAIS FÍSICOS) E LEDGER (DOUBLE-ENTRY)
CREATE TABLE lots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES products(id),
    lot_number VARCHAR(64) NOT NULL,
    manufacture_date DATE,
    expiration_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (product_id, lot_number)
);

CREATE TABLE lpns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    lpn_code VARCHAR(64) UNIQUE NOT NULL,
    parent_lpn_id UUID REFERENCES lpns(id),
    current_location_id UUID NOT NULL REFERENCES locations(id),
    lpn_type VARCHAR(20) NOT NULL DEFAULT 'PALLET',
    status lpn_status NOT NULL DEFAULT 'OPEN',
    gross_weight_g BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_lpn_no_self_parent CHECK (parent_lpn_id IS DISTINCT FROM id)
);

CREATE TABLE stock_quants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    location_id UUID NOT NULL REFERENCES locations(id),
    product_id UUID NOT NULL REFERENCES products(id),
    lot_id UUID REFERENCES lots(id),
    lpn_id UUID REFERENCES lpns(id),
    status inventory_status NOT NULL DEFAULT 'AVAILABLE',
    qty_on_hand NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (qty_on_hand >= 0),
    qty_reserved NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (qty_reserved >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_reserved_le_on_hand CHECK (qty_reserved <= qty_on_hand),
    CONSTRAINT uq_stock_quants_key UNIQUE NULLS NOT DISTINCT (
        location_id, product_id, lot_id, lpn_id, status
    )
);

CREATE INDEX idx_quants_allocation ON stock_quants (warehouse_id, product_id, status)
    WHERE qty_on_hand > 0;

CREATE TABLE stock_moves (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key UUID UNIQUE NOT NULL,
    move_kind move_type NOT NULL,
    product_id UUID NOT NULL REFERENCES products(id),
    lot_id UUID REFERENCES lots(id),
    lpn_id UUID REFERENCES lpns(id),
    source_location_id UUID NOT NULL REFERENCES locations(id),
    dest_location_id UUID NOT NULL REFERENCES locations(id),
    source_status inventory_status NOT NULL DEFAULT 'AVAILABLE',
    dest_status inventory_status NOT NULL DEFAULT 'AVAILABLE',
    quantity NUMERIC(14,4) NOT NULL CHECK (quantity > 0),
    reference_doc VARCHAR(80),
    reason_code VARCHAR(50),
    operator_id UUID NOT NULL,
    executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_stock_moves_product_time ON stock_moves(product_id, executed_at DESC);
CREATE INDEX idx_stock_moves_ref ON stock_moves(reference_doc);

-- 5. FILA DE TAREFAS, OUTBOX/INBOX DE INTEGRAÇÃO E AUDITORIA APPEND-ONLY
CREATE TABLE warehouse_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    task_type VARCHAR(20) NOT NULL, -- PUTAWAY, REPLENISH, PICK, PACK, COUNT, PUTBACK
    zone VARCHAR(20),
    priority SMALLINT NOT NULL DEFAULT 5,
    wave_code VARCHAR(50),
    product_id UUID NOT NULL REFERENCES products(id),
    lot_id UUID REFERENCES lots(id),
    lpn_id UUID REFERENCES lpns(id),
    source_location_id UUID NOT NULL REFERENCES locations(id),
    dest_location_id UUID NOT NULL REFERENCES locations(id),
    qty_expected NUMERIC(14,4) NOT NULL CHECK (qty_expected > 0),
    qty_confirmed NUMERIC(14,4) NOT NULL DEFAULT 0,
    assigned_operator_id UUID,
    status task_status NOT NULL DEFAULT 'PENDING',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
);

CREATE INDEX idx_tasks_claim ON warehouse_tasks (warehouse_id, task_type, zone, priority, created_at)
    WHERE status = 'PENDING';

CREATE TABLE integration_outbox (
    id BIGSERIAL PRIMARY KEY,
    event_type VARCHAR(60) NOT NULL,
    aggregate_id UUID NOT NULL,
    payload JSONB NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PUBLISHED', 'DEAD_LETTER')),
    published BOOLEAN NOT NULL DEFAULT FALSE,
    attempts INT NOT NULL DEFAULT 0,
    next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at TIMESTAMPTZ
);

CREATE INDEX idx_outbox_pending ON integration_outbox (next_retry_at, id) WHERE published = FALSE AND status = 'PENDING';

CREATE TABLE integration_inbox (
    id BIGSERIAL PRIMARY KEY,
    external_source VARCHAR(40) NOT NULL,
    external_event_key VARCHAR(120) NOT NULL,
    payload_hash CHAR(64) NOT NULL,
    payload JSONB NOT NULL,
    processed_at TIMESTAMPTZ,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (external_source, external_event_key)
);

CREATE TABLE audit_logs (
    seq_id BIGSERIAL PRIMARY KEY,
    entity_type VARCHAR(50) NOT NULL,
    entity_id UUID NOT NULL,
    action VARCHAR(60) NOT NULL,
    actor_id UUID NOT NULL,
    approved_by UUID,                       -- Preenchido em Supervisor Override
    payload JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE audit_seal_batches (
    id BIGSERIAL PRIMARY KEY,
    from_seq_id BIGINT NOT NULL,
    to_seq_id BIGINT NOT NULL,
    prev_batch_hash CHAR(64) NOT NULL,
    batch_hash CHAR(64) NOT NULL,
    sealed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 6. FUNÇÃO 1: MOVIMENTAÇÃO ATÔMICA (IDEMPOTENTE + ANTI-DEADLOCK)
-- ============================================================================
CREATE OR REPLACE FUNCTION fn_execute_stock_move(
    p_idempotency_key UUID,
    p_move_kind move_type,
    p_product_id UUID,
    p_lot_id UUID,
    p_lpn_id UUID,
    p_source_loc_id UUID,
    p_dest_loc_id UUID,
    p_source_status inventory_status,
    p_dest_status inventory_status,
    p_qty NUMERIC,
    p_ref_doc VARCHAR,
    p_reason VARCHAR,
    p_operator_id UUID,
    p_consume_reservation BOOLEAN DEFAULT FALSE
) RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE
    v_move_id UUID;
    v_src_loc RECORD;
    v_dst_loc RECORD;
    v_src_quant RECORD;
BEGIN
    IF p_qty <= 0 THEN
        RAISE EXCEPTION 'Quantidade deve ser positiva: %', p_qty;
    END IF;

    IF p_source_loc_id = p_dest_loc_id AND p_source_status = p_dest_status THEN
        RAISE EXCEPTION 'Origem e destino idênticos com mesmo status.';
    END IF;

    -- 1. Idempotência atômica no ledger
    INSERT INTO stock_moves (
        idempotency_key, move_kind, product_id, lot_id, lpn_id,
        source_location_id, dest_location_id, source_status, dest_status,
        quantity, reference_doc, reason_code, operator_id
    ) VALUES (
        p_idempotency_key, p_move_kind, p_product_id, p_lot_id, p_lpn_id,
        p_source_loc_id, p_dest_loc_id, p_source_status, p_dest_status,
        p_qty, p_ref_doc, p_reason, p_operator_id
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_move_id;

    IF v_move_id IS NULL THEN
        SELECT id INTO v_move_id FROM stock_moves WHERE idempotency_key = p_idempotency_key;
        RETURN v_move_id;
    END IF;

    -- 2. Validação dos endereços
    SELECT * INTO v_src_loc FROM locations WHERE id = p_source_loc_id AND active = TRUE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Endereço origem inválido/inativo.'; END IF;

    SELECT * INTO v_dst_loc FROM locations WHERE id = p_dest_loc_id AND active = TRUE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Endereço destino inválido/inativo.'; END IF;

    -- 3. Garante linha de destino se for local físico
    IF NOT v_dst_loc.is_virtual THEN
        INSERT INTO stock_quants (
            warehouse_id, location_id, product_id, lot_id, lpn_id, status, qty_on_hand, qty_reserved
        ) VALUES (
            v_dst_loc.warehouse_id, p_dest_loc_id, p_product_id, p_lot_id, p_lpn_id, p_dest_status, 0, 0
        )
        ON CONFLICT ON CONSTRAINT uq_stock_quants_key DO NOTHING;
    END IF;

    -- 4. Lock determinístico em ordem crescente de (location_id, status)
    PERFORM id FROM stock_quants
    WHERE product_id = p_product_id
      AND lot_id IS NOT DISTINCT FROM p_lot_id
      AND lpn_id IS NOT DISTINCT FROM p_lpn_id
      AND (
          (location_id = p_source_loc_id AND status = p_source_status) OR
          (location_id = p_dest_loc_id   AND status = p_dest_status)
      )
    ORDER BY location_id ASC, status ASC
    FOR UPDATE;

    -- 5. Debita origem física
    IF NOT v_src_loc.is_virtual THEN
        SELECT * INTO v_src_quant
        FROM stock_quants
        WHERE location_id = p_source_loc_id
          AND product_id = p_product_id
          AND lot_id IS NOT DISTINCT FROM p_lot_id
          AND lpn_id IS NOT DISTINCT FROM p_lpn_id
          AND status = p_source_status;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Saldo inexistente na origem (loc=%, prod=%).', p_source_loc_id, p_product_id;
        END IF;

        IF p_consume_reservation THEN
            IF v_src_quant.qty_reserved < p_qty OR v_src_quant.qty_on_hand < p_qty THEN
                RAISE EXCEPTION 'Reserva insuficiente na origem. Reservado=%, Solicitado=%',
                    v_src_quant.qty_reserved, p_qty;
            END IF;
            UPDATE stock_quants
            SET qty_on_hand = qty_on_hand - p_qty,
                qty_reserved = qty_reserved - p_qty,
                updated_at = NOW()
            WHERE id = v_src_quant.id;
        ELSE
            IF (v_src_quant.qty_on_hand - v_src_quant.qty_reserved) < p_qty THEN
                RAISE EXCEPTION 'Saldo livre insuficiente. Livre=%, Solicitado=%',
                    (v_src_quant.qty_on_hand - v_src_quant.qty_reserved), p_qty;
            END IF;
            UPDATE stock_quants
            SET qty_on_hand = qty_on_hand - p_qty,
                updated_at = NOW()
            WHERE id = v_src_quant.id;
        END IF;
    END IF;

    -- 6. Credita destino físico
    IF NOT v_dst_loc.is_virtual THEN
        UPDATE stock_quants
        SET qty_on_hand = qty_on_hand + p_qty,
            updated_at = NOW()
        WHERE location_id = p_dest_loc_id
          AND product_id = p_product_id
          AND lot_id IS NOT DISTINCT FROM p_lot_id
          AND lpn_id IS NOT DISTINCT FROM p_lpn_id
          AND status = p_dest_status;
    END IF;

    RETURN v_move_id;
END;
$$;

-- ============================================================================
-- 7. FUNÇÃO 2: MOVER ÁRVORE DE PALETE/LPN (ZERO SPLIT-BRAIN)
-- ============================================================================
CREATE OR REPLACE FUNCTION fn_move_lpn_tree(
    p_root_lpn_id UUID,
    p_dest_loc_id UUID,
    p_move_kind move_type,
    p_ref_doc VARCHAR,
    p_operator_id UUID
) RETURNS INT
LANGUAGE plpgsql
AS $$
DECLARE
    v_lpn_ids UUID[];
    v_quant RECORD;
    v_moves_count INT := 0;
BEGIN
    WITH RECURSIVE tree AS (
        SELECT id FROM lpns WHERE id = p_root_lpn_id
        UNION ALL
        SELECT c.id FROM lpns c INNER JOIN tree t ON c.parent_lpn_id = t.id
    )
    SELECT ARRAY_AGG(id ORDER BY id) INTO v_lpn_ids FROM tree;

    IF v_lpn_ids IS NULL THEN
        RAISE EXCEPTION 'LPN não encontrado: %', p_root_lpn_id;
    END IF;

    PERFORM id FROM lpns WHERE id = ANY(v_lpn_ids) ORDER BY id FOR UPDATE;

    FOR v_quant IN
        SELECT * FROM stock_quants
        WHERE lpn_id = ANY(v_lpn_ids) AND qty_on_hand > 0
        ORDER BY location_id, product_id
    LOOP
        IF v_quant.location_id <> p_dest_loc_id THEN
            PERFORM fn_execute_stock_move(
                gen_random_uuid(), p_move_kind, v_quant.product_id, v_quant.lot_id,
                v_quant.lpn_id, v_quant.location_id, p_dest_loc_id,
                v_quant.status, v_quant.status, v_quant.qty_on_hand,
                p_ref_doc, 'LPN_TREE_MOVE', p_operator_id, FALSE
            );
            v_moves_count := v_moves_count + 1;
        END IF;
    END LOOP;

    UPDATE lpns SET current_location_id = p_dest_loc_id WHERE id = ANY(v_lpn_ids);
    RETURN v_moves_count;
END;
$$;

-- ============================================================================
-- 8. FUNÇÃO 3: DISTRIBUIÇÃO CONCORRENTE DE TAREFAS (SKIP LOCKED)
-- ============================================================================
CREATE OR REPLACE FUNCTION fn_claim_next_task(
    p_warehouse_id UUID,
    p_task_type VARCHAR,
    p_zone VARCHAR,
    p_operator_id UUID
) RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE
    v_task_id UUID;
BEGIN
    SELECT id INTO v_task_id
    FROM warehouse_tasks
    WHERE warehouse_id = p_warehouse_id
      AND task_type = p_task_type
      AND (p_zone IS NULL OR zone = p_zone)
      AND status = 'PENDING'
    ORDER BY priority ASC, created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;

    IF v_task_id IS NULL THEN
        RETURN NULL;
    END IF;

    UPDATE warehouse_tasks
    SET status = 'ASSIGNED',
        assigned_operator_id = p_operator_id,
        started_at = NOW()
    WHERE id = v_task_id;

    RETURN v_task_id;
END;
$$;
