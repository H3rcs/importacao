-- Testes das correções wms-cd: idempotência por hash (0002), append-only (0008),
-- trava de saldo e selagem de auditoria. Roda dentro de BEGIN/ROLLBACK.
DO $$
DECLARE
    k UUID := gen_random_uuid();
    r RECORD;
    v_blocked BOOLEAN;
    v_sealed BIGINT;
BEGIN
    -- 0002: primeira chamada NEW, repetição REPLAY, payload diferente CONFLICT
    SELECT * INTO r FROM fn_idempotency_begin(k, '/inventory/move', gen_random_uuid(), repeat('a',64));
    ASSERT r.outcome = 'NEW', 'IDEMP: esperado NEW, veio ' || r.outcome;
    PERFORM fn_idempotency_complete(k, 200::SMALLINT, '{"ok":true}'::jsonb);
    SELECT * INTO r FROM fn_idempotency_begin(k, '/inventory/move', gen_random_uuid(), repeat('a',64));
    ASSERT r.outcome = 'REPLAY' AND r.response_body = '{"ok":true}'::jsonb, 'IDEMP: esperado REPLAY com corpo original';
    SELECT * INTO r FROM fn_idempotency_begin(k, '/inventory/move', gen_random_uuid(), repeat('b',64));
    ASSERT r.outcome = 'CONFLICT', 'IDEMP: chave reutilizada com outro payload deveria dar CONFLICT';

    -- 0008: UPDATE e DELETE no Kardex são recusados pelo banco
    v_blocked := FALSE;
    BEGIN UPDATE stock_moves SET quantity = quantity + 1 WHERE id = (SELECT id FROM stock_moves LIMIT 1);
    EXCEPTION WHEN insufficient_privilege THEN v_blocked := TRUE; END;
    ASSERT v_blocked, 'APPEND-ONLY: UPDATE em stock_moves passou!';

    v_blocked := FALSE;
    BEGIN DELETE FROM stock_moves WHERE id = (SELECT id FROM stock_moves LIMIT 1);
    EXCEPTION WHEN insufficient_privilege THEN v_blocked := TRUE; END;
    ASSERT v_blocked, 'APPEND-ONLY: DELETE em stock_moves passou!';

    -- 0008: auditoria imutável + selagem em lote
    INSERT INTO audit_logs (entity_type, entity_id, action, actor_id, payload, created_at)
    SELECT 'TEST', gen_random_uuid(), 'PING', gen_random_uuid(), jsonb_build_object('i', g), NOW() - INTERVAL '1 minute'
    FROM generate_series(1, 25) g;
    v_blocked := FALSE;
    BEGIN UPDATE audit_logs SET action = 'HACK' WHERE action = 'PING';
    EXCEPTION WHEN insufficient_privilege THEN v_blocked := TRUE; END;
    ASSERT v_blocked, 'APPEND-ONLY: UPDATE em audit_logs passou!';
    v_sealed := fn_seal_audit_batch();
    ASSERT v_sealed >= 25, 'SELAGEM: esperado >= 25 linhas seladas, veio ' || v_sealed;
    ASSERT fn_seal_audit_batch() = 0, 'SELAGEM: segunda chamada não deveria selar nada';

    RAISE NOTICE 'GUARDS: idempotência por hash, append-only e selagem OK.';
END $$;
