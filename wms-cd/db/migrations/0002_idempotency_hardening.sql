-- ============================================================================
-- 0002_idempotency_hardening.sql — Idempotência no nível da API
-- Depende de: 0001_core_engine.sql
--
-- Problema corrigido: fn_execute_stock_move devolve o movimento original quando
-- a mesma Idempotency-Key chega de novo, mas NÃO confere se o conteúdo é o mesmo.
-- Uma chave reutilizada com outro payload passaria em silêncio.
--
-- Solução: toda rota mutável do coletor registra a chave + hash do request aqui,
-- na MESMA transação da operação. Mesma chave + mesmo hash = devolve resposta
-- gravada. Mesma chave + hash diferente = HTTP 422 (IDEMPOTENCY_KEY_REUSED).
-- ============================================================================

CREATE TABLE api_idempotency (
    idempotency_key UUID PRIMARY KEY,
    route VARCHAR(120) NOT NULL,
    actor_id UUID NOT NULL,
    request_hash CHAR(64) NOT NULL,
    response_status SMALLINT,
    response_body JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX idx_api_idempotency_created ON api_idempotency (created_at);

-- Reserva a chave. Retorna:
--   'NEW'       -> primeira vez, a API executa a operação e depois chama fn_idempotency_complete
--   'REPLAY'    -> já concluída com o mesmo payload, a API devolve response_body gravado
--   'CONFLICT'  -> chave reutilizada com payload diferente (rejeitar com 422)
--   'IN_FLIGHT' -> mesma chave ainda em processamento em outra conexão (rejeitar com 409)
CREATE OR REPLACE FUNCTION fn_idempotency_begin(
    p_key UUID, p_route VARCHAR, p_actor UUID, p_request_hash CHAR(64)
) RETURNS TABLE (outcome TEXT, response_status SMALLINT, response_body JSONB)
LANGUAGE plpgsql
AS $$
DECLARE
    v_row api_idempotency%ROWTYPE;
BEGIN
    INSERT INTO api_idempotency (idempotency_key, route, actor_id, request_hash)
    VALUES (p_key, p_route, p_actor, p_request_hash)
    ON CONFLICT (idempotency_key) DO NOTHING;

    IF FOUND THEN
        RETURN QUERY SELECT 'NEW'::TEXT, NULL::SMALLINT, NULL::JSONB;
        RETURN;
    END IF;

    SELECT * INTO v_row FROM api_idempotency WHERE idempotency_key = p_key;

    IF v_row.request_hash <> p_request_hash OR v_row.route <> p_route THEN
        RETURN QUERY SELECT 'CONFLICT'::TEXT, NULL::SMALLINT, NULL::JSONB;
    ELSIF v_row.completed_at IS NULL THEN
        RETURN QUERY SELECT 'IN_FLIGHT'::TEXT, NULL::SMALLINT, NULL::JSONB;
    ELSE
        RETURN QUERY SELECT 'REPLAY'::TEXT, v_row.response_status, v_row.response_body;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION fn_idempotency_complete(
    p_key UUID, p_status SMALLINT, p_body JSONB
) RETURNS VOID
LANGUAGE sql
AS $$
    UPDATE api_idempotency
    SET response_status = p_status, response_body = p_body, completed_at = NOW()
    WHERE idempotency_key = p_key AND completed_at IS NULL;
$$;
