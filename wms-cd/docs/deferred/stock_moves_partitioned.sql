-- Modelo original do pacote (18), adiado para a Fase 6. NÃO aplicar sem stock_move_keys.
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

