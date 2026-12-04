-- ============================================================================
-- 02_test_wms_engine.sql — Bateria de Asserções Automatizadas do Motor Core
-- Executar após: 01_wms_engine.sql
-- ============================================================================
DO $$
DECLARE
    v_wh UUID; v_sup UUID; v_cus UUID; v_dock UUID; v_bulk UUID; v_pick UUID;
    v_prod UUID; v_lpn_plt UUID; v_lpn_box UUID; v_op UUID := gen_random_uuid();
    v_idem UUID := gen_random_uuid();
    v_m1 UUID; v_m2 UUID; v_qty NUMERIC; v_blocked BOOLEAN := FALSE;
    v_t1 UUID; v_t2 UUID;
BEGIN
    INSERT INTO warehouses (code, name) VALUES ('CD-TEST-01', 'CD Principal Teste') RETURNING id INTO v_wh;

    INSERT INTO locations (warehouse_id, barcode, usage) VALUES (NULL, 'VIRT-SUP', 'SUPPLIER') RETURNING id INTO v_sup;
    INSERT INTO locations (warehouse_id, barcode, usage) VALUES (NULL, 'VIRT-CUS', 'CUSTOMER') RETURNING id INTO v_cus;
    INSERT INTO locations (warehouse_id, barcode, usage) VALUES (v_wh, 'DOCA-REC-01', 'RECEIVING_DOCK') RETURNING id INTO v_dock;
    INSERT INTO locations (warehouse_id, barcode, usage) VALUES (v_wh, 'R01-P01-N3-A1', 'BULK_STORAGE') RETURNING id INTO v_bulk;
    INSERT INTO locations (warehouse_id, barcode, usage, is_pickable) VALUES (v_wh, 'R01-P01-N1-A1', 'PICKING', TRUE) RETURNING id INTO v_pick;

    INSERT INTO products (sku, description) VALUES ('SKU-1001', 'Parafuso Sextavado CX100') RETURNING id INTO v_prod;

    INSERT INTO lpns (warehouse_id, lpn_code, current_location_id, lpn_type)
        VALUES (v_wh, 'PLT-0001', v_dock, 'PALLET') RETURNING id INTO v_lpn_plt;
    INSERT INTO lpns (warehouse_id, lpn_code, parent_lpn_id, current_location_id, lpn_type)
        VALUES (v_wh, 'BOX-0001', v_lpn_plt, v_dock, 'CARTON') RETURNING id INTO v_lpn_box;

    -- TESTE 1: Recebimento (Virtual -> Físico) + Idempotência (mesma chave 2x)
    v_m1 := fn_execute_stock_move(v_idem, 'RECEIPT', v_prod, NULL, v_lpn_box, v_sup, v_dock, 'AVAILABLE', 'AVAILABLE', 50, 'NFE-991', NULL, v_op);
    v_m2 := fn_execute_stock_move(v_idem, 'RECEIPT', v_prod, NULL, v_lpn_box, v_sup, v_dock, 'AVAILABLE', 'AVAILABLE', 50, 'NFE-991', NULL, v_op);

    ASSERT v_m1 = v_m2, 'FALHA IDEMPOTENCIA: gerou movimentos diferentes!';
    SELECT qty_on_hand INTO v_qty FROM stock_quants WHERE location_id = v_dock AND lpn_id = v_lpn_box;
    ASSERT v_qty = 50, format('FALHA SALDO: esperado 50, encontrado %s', v_qty);

    -- TESTE 2: Bloqueio de saldo negativo
    BEGIN
        PERFORM fn_execute_stock_move(gen_random_uuid(), 'INTERNAL_TRANSFER', v_prod, NULL, v_lpn_box, v_dock, v_pick, 'AVAILABLE', 'AVAILABLE', 51, 'ERR', NULL, v_op);
    EXCEPTION WHEN OTHERS THEN
        v_blocked := TRUE;
    END;
    ASSERT v_blocked, 'FALHA INTEGRIDADE: permitiu saldo negativo!';

    -- TESTE 3: Movimentação recursiva de palete (DOCA -> PULMAO)
    PERFORM fn_move_lpn_tree(v_lpn_plt, v_bulk, 'PUTAWAY', 'PUT-001', v_op);
    SELECT qty_on_hand INTO v_qty FROM stock_quants WHERE location_id = v_bulk AND lpn_id = v_lpn_box;
    ASSERT v_qty = 50, 'FALHA LPN TREE: subcaixa não acompanhou o palete!';
    ASSERT (SELECT current_location_id FROM lpns WHERE id = v_lpn_box) = v_bulk, 'FALHA LPN SYNC: current_location_id dessincronizado!';

    -- TESTE 4: Troca de Status (Avaria parcial de 5 unidades no mesmo endereço)
    PERFORM fn_execute_stock_move(gen_random_uuid(), 'STATUS_CHANGE', v_prod, NULL, v_lpn_box, v_bulk, v_bulk, 'AVAILABLE', 'DAMAGED', 5, 'AVARIA-01', 'CAIXA_AMASSADA', v_op);
    SELECT qty_on_hand INTO v_qty FROM stock_quants WHERE location_id = v_bulk AND lpn_id = v_lpn_box AND status = 'AVAILABLE';
    ASSERT v_qty = 45, format('FALHA AVARIA AVAILABLE: esperado 45, encontrado %s', v_qty);
    SELECT qty_on_hand INTO v_qty FROM stock_quants WHERE location_id = v_bulk AND lpn_id = v_lpn_box AND status = 'DAMAGED';
    ASSERT v_qty = 5, format('FALHA AVARIA DAMAGED: esperado 5, encontrado %s', v_qty);

    -- TESTE 5: Expedição das 45 boas (Físico -> Virtual Cliente)
    PERFORM fn_execute_stock_move(gen_random_uuid(), 'SHIP', v_prod, NULL, v_lpn_box, v_bulk, v_cus, 'AVAILABLE', 'AVAILABLE', 45, 'CARGA-402', NULL, v_op);
    SELECT qty_on_hand INTO v_qty FROM stock_quants WHERE location_id = v_bulk AND lpn_id = v_lpn_box AND status = 'AVAILABLE';
    ASSERT v_qty = 0, 'FALHA EXPEDICAO: saldo físico AVAILABLE não zerou!';

    -- TESTE 6: Fila de tarefas SKIP LOCKED
    INSERT INTO warehouse_tasks (warehouse_id, task_type, zone, priority, product_id, source_location_id, dest_location_id, qty_expected)
    VALUES (v_wh, 'PICK', 'Z1', 1, v_prod, v_pick, v_dock, 10);
    v_t1 := fn_claim_next_task(v_wh, 'PICK', 'Z1', v_op);
    v_t2 := fn_claim_next_task(v_wh, 'PICK', 'Z1', gen_random_uuid());
    ASSERT v_t1 IS NOT NULL AND v_t2 IS NULL, 'FALHA CLAIM TASK: entregou tarefa já atribuída!';

    RAISE NOTICE 'TODOS OS 6 TESTES CORE PASSARAM COM SUCESSO.';
END $$;
