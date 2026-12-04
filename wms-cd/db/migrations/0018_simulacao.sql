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

-- No CD o nome é "reposição"
UPDATE autonomy_rules SET label = 'Reposição',
       description = 'Descer palete do pulmão e repor a apanha (empilhadeira + jet) quando falta saldo ou a apanha fica abaixo do mínimo.'
 WHERE action_type = 'REPLENISH';
