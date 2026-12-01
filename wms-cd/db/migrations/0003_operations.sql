-- ============================================================================
-- 04_schema_operations.sql — Operação Completa de CD Atacado Distribuidor
-- Depende de: 01_wms_engine.sql
-- ============================================================================

-- 1. PORTARIA, AGENDAMENTO E CONTROLE DE DOCAS (YARD MANAGEMENT)
CREATE TYPE appointment_status AS ENUM (
    'SCHEDULED', 'GATE_CHECKED_IN', 'AT_DOCK', 'IN_OPERATION', 'FINISHED', 'DEPARTED', 'NO_SHOW'
);

CREATE TABLE yard_appointments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    direction VARCHAR(10) NOT NULL CHECK (direction IN ('INBOUND', 'OUTBOUND')),
    carrier_cnpj CHAR(14),
    carrier_name VARCHAR(120) NOT NULL,
    driver_name VARCHAR(120),
    driver_doc VARCHAR(20),
    vehicle_plate VARCHAR(16) NOT NULL,
    trailer_plate VARCHAR(16),
    seal_in VARCHAR(40),
    seal_out VARCHAR(40),
    dock_location_id UUID REFERENCES locations(id),
    status appointment_status NOT NULL DEFAULT 'SCHEDULED',
    scheduled_at TIMESTAMPTZ NOT NULL,
    gate_in_at TIMESTAMPTZ,
    dock_in_at TIMESTAMPTZ,
    dock_out_at TIMESTAMPTZ,
    gate_out_at TIMESTAMPTZ
);

-- 2. CONTA-CORRENTE DE EMBALAGENS RETORNÁVEIS (VALE-PALETE PBR / CHEP / GAIOLA)
CREATE TABLE returnable_asset_ledger (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    appointment_id UUID REFERENCES yard_appointments(id),
    carrier_cnpj CHAR(14) NOT NULL,
    vehicle_plate VARCHAR(16),
    asset_type VARCHAR(20) NOT NULL CHECK (asset_type IN ('PBR', 'CHEP', 'EURO', 'CAGE', 'BIN')),
    direction VARCHAR(10) NOT NULL CHECK (direction IN ('IN', 'OUT', 'WRITE_OFF')),
    quantity INT NOT NULL CHECK (quantity > 0),
    voucher_number VARCHAR(50),
    operator_id UUID NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. CROSS-REFERENCE FORNECEDOR + BOM DE KITS + RECEBIMENTO NF-e 4.00 + CONFERÊNCIA CEGA
CREATE TABLE supplier_sku_crossref (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    supplier_cnpj CHAR(14) NOT NULL,
    supplier_cprod VARCHAR(60) NOT NULL,
    product_id UUID NOT NULL REFERENCES products(id),
    supplier_uom VARCHAR(16) NOT NULL,
    conversion_to_base NUMERIC(14,4) NOT NULL CHECK (conversion_to_base > 0),
    UNIQUE (supplier_cnpj, supplier_cprod, supplier_uom)
);

CREATE TABLE product_bom (
    kit_product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    component_product_id UUID NOT NULL REFERENCES products(id),
    qty_per_kit NUMERIC(14,4) NOT NULL CHECK (qty_per_kit > 0),
    PRIMARY KEY (kit_product_id, component_product_id),
    CONSTRAINT chk_bom_not_self CHECK (kit_product_id <> component_product_id)
);

CREATE TYPE receipt_status AS ENUM (
    'IMPORTED', 'CHECKED_IN', 'COUNTING_1', 'DIVERGENT_RECOUNT',
    'COUNTING_2', 'PENDING_FISCAL_APPROVAL', 'COMPLETED', 'REJECTED'
);

CREATE TABLE inbound_receipts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    appointment_id UUID REFERENCES yard_appointments(id),
    nfe_access_key CHAR(44) UNIQUE,
    nfe_number VARCHAR(20),
    nfe_series VARCHAR(10),
    supplier_cnpj CHAR(14) NOT NULL,
    supplier_name VARCHAR(150) NOT NULL,
    xml_raw TEXT,
    status receipt_status NOT NULL DEFAULT 'IMPORTED',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE TABLE inbound_receipt_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    receipt_id UUID NOT NULL REFERENCES inbound_receipts(id) ON DELETE CASCADE,
    nfe_item_seq INT NOT NULL,
    product_id UUID NOT NULL REFERENCES products(id),
    expected_base_qty NUMERIC(14,4) NOT NULL CHECK (expected_base_qty > 0),
    received_good_qty NUMERIC(14,4) NOT NULL DEFAULT 0,
    received_damaged_qty NUMERIC(14,4) NOT NULL DEFAULT 0,
    expected_lot VARCHAR(64),
    expected_exp_date DATE,
    unit_cost_cents BIGINT DEFAULT 0,
    UNIQUE (receipt_id, nfe_item_seq)
);

CREATE TABLE blind_count_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    receipt_id UUID NOT NULL REFERENCES inbound_receipts(id) ON DELETE CASCADE,
    round_number SMALLINT NOT NULL CHECK (round_number IN (1, 2)),
    product_id UUID NOT NULL REFERENCES products(id),
    lot_number VARCHAR(64),
    expiration_date DATE,
    scanned_barcode VARCHAR(64),
    counted_base_qty NUMERIC(14,4) NOT NULL CHECK (counted_base_qty >= 0),
    condition inventory_status NOT NULL DEFAULT 'AVAILABLE',
    operator_id UUID NOT NULL,
    counted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. CARGAS, ONDAS (WAVES), PEDIDOS E ALOCAÇÕES
CREATE TYPE wave_status AS ENUM ('DRAFT', 'ALLOCATING', 'RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');
CREATE TYPE load_status AS ENUM (
    'PLANNED', 'WAVED', 'PICKING', 'PACKING', 'STAGED', 'LOADING', 'DISPATCHED', 'CANCELLED'
);

CREATE TABLE shipment_loads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    appointment_id UUID REFERENCES yard_appointments(id),
    load_number VARCHAR(50) UNIQUE NOT NULL,
    route_code VARCHAR(50),
    vehicle_max_weight_g BIGINT,
    vehicle_max_volume_cm3 BIGINT,
    load_efficiency_factor NUMERIC(4,2) NOT NULL DEFAULT 0.82,
    dock_location_id UUID REFERENCES locations(id),
    status load_status NOT NULL DEFAULT 'PLANNED',
    planned_departure_at TIMESTAMPTZ,
    dispatched_at TIMESTAMPTZ,
    supervisor_override_by UUID,
    supervisor_override_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE waves (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    wave_code VARCHAR(50) UNIQUE NOT NULL,
    picking_strategy VARCHAR(20) NOT NULL CHECK (picking_strategy IN ('DISCRETE', 'BATCH', 'ZONE', 'CLUSTER')),
    status wave_status NOT NULL DEFAULT 'DRAFT',
    created_by UUID NOT NULL,
    released_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
);

CREATE TABLE outbound_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    load_id UUID REFERENCES shipment_loads(id),
    wave_id UUID REFERENCES waves(id),
    external_order_ref VARCHAR(64) UNIQUE NOT NULL,
    nfe_outbound_key CHAR(44),
    customer_code VARCHAR(50) NOT NULL,
    customer_name VARCHAR(150) NOT NULL,
    delivery_sequence INT NOT NULL DEFAULT 1, -- 1 = primeira entrega (entra por ÚLTIMO no caminhão)
    priority SMALLINT NOT NULL DEFAULT 5,
    allow_partial_ship BOOLEAN NOT NULL DEFAULT TRUE,
    status VARCHAR(30) NOT NULL DEFAULT 'OPEN',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE outbound_order_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES outbound_orders(id) ON DELETE CASCADE,
    parent_kit_line_id UUID REFERENCES outbound_order_lines(id),
    product_id UUID NOT NULL REFERENCES products(id),
    qty_ordered NUMERIC(14,4) NOT NULL CHECK (qty_ordered > 0),
    qty_allocated NUMERIC(14,4) NOT NULL DEFAULT 0,
    qty_picked NUMERIC(14,4) NOT NULL DEFAULT 0,
    qty_packed NUMERIC(14,4) NOT NULL DEFAULT 0,
    qty_shipped NUMERIC(14,4) NOT NULL DEFAULT 0,
    qty_shorted NUMERIC(14,4) NOT NULL DEFAULT 0,
    min_shelf_life_days INT
);

CREATE TABLE stock_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wave_id UUID REFERENCES waves(id),
    order_line_id UUID NOT NULL REFERENCES outbound_order_lines(id) ON DELETE CASCADE,
    quant_id UUID NOT NULL REFERENCES stock_quants(id),
    task_id UUID REFERENCES warehouse_tasks(id),
    pick_mode VARCHAR(15) NOT NULL CHECK (pick_mode IN ('FULL_PALLET', 'FULL_CASE', 'EACH_UNIT')),
    qty_allocated NUMERIC(14,4) NOT NULL CHECK (qty_allocated > 0),
    qty_picked NUMERIC(14,4) NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PICKED', 'SHORTED', 'RELEASED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. VOLUMES DE EXPEDIÇÃO (PACKING & LOADING)
CREATE TABLE outbound_packages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES outbound_orders(id),
    load_id UUID REFERENCES shipment_loads(id),
    lpn_id UUID NOT NULL REFERENCES lpns(id),
    volume_seq INT NOT NULL,
    volume_total INT,
    carton_type VARCHAR(30),
    actual_weight_g INT,
    theoretical_weight_g INT,
    sealed_by UUID,
    sealed_at TIMESTAMPTZ,
    loaded_by UUID,
    loaded_at TIMESTAMPTZ,
    UNIQUE (order_id, volume_seq)
);

-- 6. INVENTÁRIO CÍCLICO COM ALÇADA DE APROVAÇÃO
CREATE TABLE cycle_count_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    trigger_source VARCHAR(25) NOT NULL CHECK (
        trigger_source IN ('SHORT_PICK', 'ZERO_BALANCE', 'ABC_SCHEDULED', 'AD_HOC')
    ),
    location_id UUID NOT NULL REFERENCES locations(id),
    product_id UUID REFERENCES products(id),
    system_qty_snapshot NUMERIC(14,4),
    counted_qty NUMERIC(14,4),
    variance_qty NUMERIC(14,4) GENERATED ALWAYS AS (counted_qty - system_qty_snapshot) STORED,
    variance_value_cents BIGINT,
    status VARCHAR(25) NOT NULL DEFAULT 'PENDING' CHECK (
        status IN ('PENDING', 'IN_PROGRESS', 'RECOUNT_REQUIRED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED')
    ),
    counted_by UUID,
    approved_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);

-- 7. LOGÍSTICA REVERSA (DEVOLUÇÃO / RMA)
CREATE TABLE rma_returns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    original_order_id UUID REFERENCES outbound_orders(id),
    original_load_id UUID REFERENCES shipment_loads(id),
    return_reason VARCHAR(40) NOT NULL CHECK (
        return_reason IN ('CUSTOMER_REFUSED', 'DAMAGED_IN_TRANSIT', 'WRONG_ITEM', 'EXPIRED', 'CLOSED_STORE')
    ),
    disposition VARCHAR(25) CHECK (disposition IN ('RESTOCK', 'REWORK', 'SCRAP', 'RETURN_TO_SUPPLIER')),
    inspected_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. PRODUTIVIDADE E TEMPOS PADRÃO (LMS)
CREATE TABLE labor_standards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    task_type VARCHAR(20) NOT NULL,
    zone VARCHAR(20),
    base_seconds_per_task NUMERIC(8,2) NOT NULL,
    seconds_per_unit NUMERIC(8,2) NOT NULL,
    seconds_per_meter NUMERIC(6,3) NOT NULL DEFAULT 0.90,
    UNIQUE (warehouse_id, task_type, zone)
);
