-- ============================================================================
-- 0008_append_only_guards.sql — Imutabilidade garantida pelo BANCO
-- Depende de: 0001_core_engine.sql
--
-- O pacote original declara audit_logs e stock_moves como imutáveis apenas
-- "na aplicação". Aqui o próprio PostgreSQL recusa UPDATE/DELETE/TRUNCATE,
-- independente de quem conecte (bug, script manual, ferramenta de BI).
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_block_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'APPEND_ONLY_VIOLATION: % em % é proibido (tabela somente-inserção).',
        TG_OP, TG_TABLE_NAME
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

-- Auditoria
CREATE TRIGGER trg_audit_logs_no_update
    BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION fn_block_mutation();
CREATE TRIGGER trg_audit_logs_no_truncate
    BEFORE TRUNCATE ON audit_logs
    FOR EACH STATEMENT EXECUTE FUNCTION fn_block_mutation();

-- Kardex (ledger de partidas dobradas)
CREATE TRIGGER trg_stock_moves_no_update
    BEFORE UPDATE OR DELETE ON stock_moves
    FOR EACH ROW EXECUTE FUNCTION fn_block_mutation();
CREATE TRIGGER trg_stock_moves_no_truncate
    BEFORE TRUNCATE ON stock_moves
    FOR EACH STATEMENT EXECUTE FUNCTION fn_block_mutation();

-- Selos de auditoria também são imutáveis
CREATE TRIGGER trg_audit_seal_no_update
    BEFORE UPDATE OR DELETE ON audit_seal_batches
    FOR EACH ROW EXECUTE FUNCTION fn_block_mutation();

-- Selagem assíncrona em lote (Merkle simplificado: hash encadeado por janela).
-- Chamada pelo worker audit-sealer; não trava inserts concorrentes.
CREATE OR REPLACE FUNCTION fn_seal_audit_batch(p_max_rows INT DEFAULT 5000)
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
    v_from BIGINT;
    v_to BIGINT;
    v_prev CHAR(64);
    v_hash CHAR(64);
BEGIN
    -- Serializa apenas o selador (não afeta quem insere em audit_logs)
    PERFORM pg_advisory_xact_lock(hashtext('wms_audit_sealer'));

    SELECT COALESCE(MAX(to_seq_id), 0) + 1, COALESCE(
        (SELECT batch_hash FROM audit_seal_batches ORDER BY id DESC LIMIT 1),
        repeat('0', 64))
    INTO v_from, v_prev
    FROM audit_seal_batches;

    -- Só sela linhas com mais de 2s (janela fechada: evita buracos de seq em tx abertas)
    SELECT MAX(seq_id) INTO v_to
    FROM (
        SELECT seq_id FROM audit_logs
        WHERE seq_id >= v_from AND created_at < NOW() - INTERVAL '2 seconds'
        ORDER BY seq_id
        LIMIT p_max_rows
    ) s;

    IF v_to IS NULL THEN
        RETURN 0;
    END IF;

    SELECT encode(sha256(convert_to(
        v_prev || string_agg(
            seq_id::TEXT || '|' || entity_type || '|' || entity_id::TEXT || '|' || action || '|' ||
            actor_id::TEXT || '|' || COALESCE(approved_by::TEXT, '') || '|' || payload::TEXT || '|' ||
            created_at::TEXT, E'\n' ORDER BY seq_id),
        'UTF8')), 'hex')
    INTO v_hash
    FROM audit_logs
    WHERE seq_id BETWEEN v_from AND v_to;

    INSERT INTO audit_seal_batches (from_seq_id, to_seq_id, prev_batch_hash, batch_hash)
    VALUES (v_from, v_to, v_prev, v_hash);

    RETURN v_to - v_from + 1;
END;
$$;
