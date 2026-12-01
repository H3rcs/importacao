-- ============================================================================
-- 0012_stock_move_v2_lpn_change.sql — Movimento com troca de LPN (desmontar palete)
-- Depende de: 0010
--
-- No ressuprimento o palete desce para a apanha e é desmontado: as caixas saem do
-- LPN e ficam soltas na face. O motor original só aceitava o MESMO LPN nos dois
-- lados. v2 aceita LPN de destino diferente, registrado no Kardex
-- (lpn_change + dest_lpn_id), e a função antiga vira um atalho para a v2.
-- A ordem de lock passa a ser TOTAL: (location_id, status, lpn_id, lot_id).
-- ============================================================================

ALTER TABLE stock_moves
    ADD COLUMN lpn_change BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN dest_lpn_id UUID REFERENCES lpns(id);

-- A trava append-only (0008) só bloqueia UPDATE/DELETE; ADD COLUMN com default é DDL.

CREATE OR REPLACE FUNCTION fn_execute_stock_move_v2(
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
    p_consume_reservation BOOLEAN DEFAULT FALSE,
    p_lpn_change BOOLEAN DEFAULT FALSE,
    p_dest_lpn_id UUID DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE
    v_move_id UUID;
    v_src_loc RECORD;
    v_dst_loc RECORD;
    v_src_quant RECORD;
    v_key RECORD;
    v_dest_lpn UUID;
BEGIN
    -- LPN do lado destino: igual ao da origem, salvo troca explícita (desmontar/montar palete)
    v_dest_lpn := CASE WHEN p_lpn_change THEN p_dest_lpn_id ELSE p_lpn_id END;

    IF p_qty <= 0 THEN
        RAISE EXCEPTION 'Quantidade deve ser positiva: %', p_qty;
    END IF;

    IF p_source_loc_id = p_dest_loc_id AND p_source_status = p_dest_status
       AND p_lpn_id IS NOT DISTINCT FROM v_dest_lpn THEN
        RAISE EXCEPTION 'Origem e destino idênticos com mesmo status.';
    END IF;

    -- 1. Idempotência atômica no ledger
    INSERT INTO stock_moves (
        idempotency_key, move_kind, product_id, lot_id, lpn_id, lpn_change, dest_lpn_id,
        source_location_id, dest_location_id, source_status, dest_status,
        quantity, reference_doc, reason_code, operator_id
    ) VALUES (
        p_idempotency_key, p_move_kind, p_product_id, p_lot_id, p_lpn_id, p_lpn_change,
        CASE WHEN p_lpn_change THEN p_dest_lpn_id END,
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

    -- 3. [wms-cd 0010] Garante as linhas de ORIGEM e DESTINO físicos, na MESMA
    --    ordem determinística do lock (location_id, status).
    --    Motivo: o original só criava o destino. Se outra transação estivesse
    --    criando a linha de origem/destino (ainda sem COMMIT), ela ficava invisível
    --    para o SELECT ... FOR UPDATE do passo 4 e era atualizada depois, FORA da
    --    ordem -> deadlock (reproduzido: 30 a 231 por rodada de estresse).
    --    INSERT ... ON CONFLICT espera quem está inserindo a mesma chave terminar,
    --    então depois deste passo as duas linhas existem e estão visíveis.
    --    Uma linha de origem criada aqui com saldo 0 some no ROLLBACK da exceção
    --    "Saldo inexistente/insuficiente" logo abaixo.
    FOR v_key IN
        SELECT k.loc_id, k.st, k.wh_id, k.lpn
        FROM (VALUES
            (p_source_loc_id, p_source_status, v_src_loc.warehouse_id, v_src_loc.is_virtual, p_lpn_id),
            (p_dest_loc_id,   p_dest_status,   v_dst_loc.warehouse_id, v_dst_loc.is_virtual, v_dest_lpn)
        ) AS k(loc_id, st, wh_id, virt, lpn)
        WHERE NOT k.virt
        ORDER BY k.loc_id ASC, k.st ASC, k.lpn ASC NULLS FIRST
    LOOP
        INSERT INTO stock_quants (
            warehouse_id, location_id, product_id, lot_id, lpn_id, status, qty_on_hand, qty_reserved
        ) VALUES (
            v_key.wh_id, v_key.loc_id, p_product_id, p_lot_id, v_key.lpn, v_key.st, 0, 0
        )
        ON CONFLICT ON CONSTRAINT uq_stock_quants_key DO NOTHING;
    END LOOP;

    -- 4. Lock determinístico. Ordem TOTAL usada em todo o motor:
    --    (location_id, status, lpn_id NULLS FIRST, lot_id NULLS FIRST)
    PERFORM id FROM stock_quants
    WHERE product_id = p_product_id
      AND lot_id IS NOT DISTINCT FROM p_lot_id
      AND (
          (location_id = p_source_loc_id AND status = p_source_status AND lpn_id IS NOT DISTINCT FROM p_lpn_id) OR
          (location_id = p_dest_loc_id   AND status = p_dest_status   AND lpn_id IS NOT DISTINCT FROM v_dest_lpn)
      )
    ORDER BY location_id ASC, status ASC, lpn_id ASC NULLS FIRST, lot_id ASC NULLS FIRST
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
          AND lpn_id IS NOT DISTINCT FROM v_dest_lpn
          AND status = p_dest_status;
    END IF;

    RETURN v_move_id;
END;
$$;

-- Assinatura original preservada: mesmo LPN nos dois lados.
CREATE OR REPLACE FUNCTION fn_execute_stock_move(
    p_idempotency_key UUID, p_move_kind move_type, p_product_id UUID, p_lot_id UUID, p_lpn_id UUID,
    p_source_loc_id UUID, p_dest_loc_id UUID, p_source_status inventory_status, p_dest_status inventory_status,
    p_qty NUMERIC, p_ref_doc VARCHAR, p_reason VARCHAR, p_operator_id UUID, p_consume_reservation BOOLEAN DEFAULT FALSE
) RETURNS UUID LANGUAGE sql AS $$
    SELECT fn_execute_stock_move_v2(p_idempotency_key, p_move_kind, p_product_id, p_lot_id, p_lpn_id,
        p_source_loc_id, p_dest_loc_id, p_source_status, p_dest_status, p_qty, p_ref_doc, p_reason,
        p_operator_id, p_consume_reservation, FALSE, NULL);
$$;
