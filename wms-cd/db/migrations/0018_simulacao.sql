-- ============================================================================
-- 0018 — Controle da operação simulada pela Torre (velocidade e pausa)
--   velocidade: 0 = pausada, 1 = ritmo real, 2/4/10 = acelerada.
-- ============================================================================
CREATE TABLE IF NOT EXISTS sim_settings (
    key        VARCHAR(40) PRIMARY KEY,
    value      JSONB       NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO sim_settings (key, value) VALUES ('velocidade', '1') ON CONFLICT (key) DO NOTHING;
