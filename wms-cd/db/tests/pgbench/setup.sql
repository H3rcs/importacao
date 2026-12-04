-- Preparação do estresse (roda num banco descartável, nunca no de demo).
CREATE SCHEMA IF NOT EXISTS stress;

-- Wrapper: engole SOMENTE falta de saldo (regra de negócio esperada sob disputa).
-- Deadlock, violação de CHECK etc. continuam estourando e o pgbench conta como falha.
CREATE OR REPLACE FUNCTION stress.mv(p_from TEXT, p_to TEXT, p_qty NUMERIC)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fn_execute_stock_move(
        gen_random_uuid(), 'INTERNAL_TRANSFER',
        (SELECT id FROM products WHERE sku = 'SKU-1001'), NULL, NULL,
        (SELECT id FROM locations WHERE barcode = p_from),
        (SELECT id FROM locations WHERE barcode = p_to),
        'AVAILABLE', 'AVAILABLE', p_qty, 'STRESS', NULL, gen_random_uuid(), FALSE);
EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Saldo livre insuficiente%' AND SQLERRM NOT LIKE 'Saldo inexistente%' THEN RAISE; END IF;
END $$;

CREATE OR REPLACE FUNCTION stress.alloc(p_n INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fn_allocate_order_line(
        (SELECT id FROM waves WHERE wave_code = 'ONDA-STRESS'),
        (SELECT ol.id FROM outbound_order_lines ol JOIN outbound_orders o ON o.id = ol.order_id
          WHERE o.external_order_ref = 'PED-STRESS' ORDER BY ol.id OFFSET p_n LIMIT 1),
        (SELECT id FROM locations WHERE usage = 'SHIPPING_DOCK' ORDER BY barcode LIMIT 1));
END $$;

CREATE OR REPLACE FUNCTION stress.pack() RETURNS TEXT LANGUAGE sql STABLE AS $$
  SELECT barcode FROM locations WHERE usage = 'PACKING_STATION' ORDER BY barcode LIMIT 1 $$;

-- Face de picking do SKU-1001 (lida da regra min/max)
CREATE OR REPLACE FUNCTION stress.face() RETURNS TEXT LANGUAGE sql AS $$
  SELECT l.barcode FROM sku_location_rules r JOIN locations l ON l.id = r.location_id
  JOIN products p ON p.id = r.product_id WHERE p.sku = 'SKU-1001' $$;

-- Pedido de estresse com 2000 linhas de 1 unidade + onda
INSERT INTO waves (warehouse_id, wave_code, picking_strategy, created_by)
SELECT id, 'ONDA-STRESS', 'BATCH', (SELECT id FROM users WHERE badge_code = 'CRACHA-0100') FROM warehouses ORDER BY code LIMIT 1;
INSERT INTO outbound_orders (warehouse_id, external_order_ref, customer_code, customer_name, wave_id)
SELECT id, 'PED-STRESS', 'CLI-STRESS', 'CLIENTE STRESS', (SELECT id FROM waves WHERE wave_code='ONDA-STRESS') FROM warehouses ORDER BY code LIMIT 1;
INSERT INTO outbound_order_lines (order_id, product_id, qty_ordered)
SELECT (SELECT id FROM outbound_orders WHERE external_order_ref='PED-STRESS'), (SELECT id FROM products WHERE sku='SKU-1001'), 1
FROM generate_series(1, 2000);

-- Abastece a face e uma posição do fracionado com bastante saldo (via motor)
SELECT fn_execute_stock_move(gen_random_uuid(), 'RECEIPT', (SELECT id FROM products WHERE sku='SKU-1001'), NULL, NULL,
  (SELECT id FROM locations WHERE barcode='VIRT-FORNECEDOR'), (SELECT id FROM locations WHERE barcode=stress.face()),
  'AVAILABLE','AVAILABLE', 3000, 'STRESS-SETUP', NULL, gen_random_uuid());
SELECT fn_execute_stock_move(gen_random_uuid(), 'RECEIPT', (SELECT id FROM products WHERE sku='SKU-1001'), NULL, NULL,
  (SELECT id FROM locations WHERE barcode='VIRT-FORNECEDOR'), (SELECT id FROM locations WHERE barcode='F-1-A-001'),
  'AVAILABLE','AVAILABLE', 3000, 'STRESS-SETUP', NULL, gen_random_uuid());

-- Endereços VAZIOS para forçar criação CONTÍNUA de saldos novos.
-- newloc_a cria saldo no próximo endereço vazio da fila; newloc_b tira do
-- endereço que acabou de ser criado (talvez ainda não confirmado). É a janela
-- do deadlock "linha nova invisível no snapshot do lock ordenado".
CREATE SEQUENCE IF NOT EXISTS stress.pool_seq;
CREATE TABLE stress.pool AS
  SELECT row_number() OVER (ORDER BY barcode) AS n, barcode
  FROM locations
  WHERE usage IN ('BULK_STORAGE', 'PICKING', 'FLOW_RACK') AND zone <> 'QUIMICOS'
    AND id NOT IN (SELECT location_id FROM stock_quants);
CREATE UNIQUE INDEX ON stress.pool (n);
CREATE OR REPLACE FUNCTION stress.pool_next() RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v BIGINT := nextval('stress.pool_seq'); c BIGINT := (SELECT COUNT(*) FROM stress.pool);
BEGIN RETURN (SELECT barcode FROM stress.pool WHERE n = 1 + (v - 1) % c); END $$;
CREATE OR REPLACE FUNCTION stress.pool_recent(p_back INT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v BIGINT := (SELECT last_value FROM stress.pool_seq); c BIGINT := (SELECT COUNT(*) FROM stress.pool);
BEGIN RETURN (SELECT barcode FROM stress.pool WHERE n = 1 + (GREATEST(v - p_back, 1) - 1) % c); END $$;
