-- Desce um palete do pulmão para a apanha (árvore LPN) e desmonta (troca de LPN).
-- Roda COMMITADO no banco de teste: a auditoria de drift seguinte precisa enxergar.
DO $$
DECLARE
    v_lpn RECORD; v_face UUID; v_op UUID := (SELECT id FROM users WHERE role = 'FORKLIFT' LIMIT 1);
    v_qty NUMERIC; v_loose NUMERIC; v_left NUMERIC; v_blocked BOOLEAN := FALSE;
BEGIN
    SELECT q.lpn_id, q.product_id, q.lot_id, q.qty_on_hand INTO v_lpn
    FROM stock_quants q JOIN locations l ON l.id = q.location_id
    WHERE l.usage = 'BULK_STORAGE' AND q.lpn_id IS NOT NULL AND q.qty_on_hand > 0 AND q.qty_reserved = 0
    ORDER BY q.location_id LIMIT 1;
    SELECT r.location_id INTO v_face FROM sku_location_rules r WHERE r.product_id = v_lpn.product_id;
    v_qty := v_lpn.qty_on_hand;

    PERFORM fn_move_lpn_tree(v_lpn.lpn_id, v_face, 'REPLENISHMENT', 'TEST-REP', v_op);
    SELECT COALESCE(SUM(qty_on_hand), 0) INTO v_loose FROM stock_quants
        WHERE location_id = v_face AND product_id = v_lpn.product_id AND lpn_id IS NULL AND lot_id IS NOT DISTINCT FROM v_lpn.lot_id;

    PERFORM fn_execute_stock_move_v2(gen_random_uuid(), 'INTERNAL_TRANSFER', v_lpn.product_id, v_lpn.lot_id, v_lpn.lpn_id,
        v_face, v_face, 'AVAILABLE', 'AVAILABLE', v_qty, 'TEST-UNPACK', 'LPN_UNPACK', v_op, FALSE, TRUE, NULL);

    SELECT qty_on_hand INTO v_left FROM stock_quants WHERE location_id = v_face AND lpn_id = v_lpn.lpn_id;
    ASSERT v_left = 0, 'UNPACK: sobrou saldo no LPN';
    ASSERT (SELECT SUM(qty_on_hand) FROM stock_quants WHERE location_id = v_face AND product_id = v_lpn.product_id
            AND lpn_id IS NULL AND lot_id IS NOT DISTINCT FROM v_lpn.lot_id) = v_loose + v_qty, 'UNPACK: saldo solto não bate';

    -- mesmo LPN dos dois lados no mesmo endereço continua proibido
    BEGIN
        PERFORM fn_execute_stock_move_v2(gen_random_uuid(), 'INTERNAL_TRANSFER', v_lpn.product_id, v_lpn.lot_id, NULL,
            v_face, v_face, 'AVAILABLE', 'AVAILABLE', 1, 'T', NULL, v_op, FALSE, FALSE, NULL);
    EXCEPTION WHEN raise_exception THEN v_blocked := TRUE; END;
    ASSERT v_blocked, 'UNPACK: aceitou movimento nulo';
    RAISE NOTICE 'LPN: descida de palete + desmontagem com troca de LPN OK.';
END $$;
