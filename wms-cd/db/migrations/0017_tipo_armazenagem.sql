-- ============================================================================
-- 0017 — Tipo de armazenagem do endereço (planilha de pulmões do ERP)
--   NORMAL, INFLAMAVEL_IIIB (aerossol / classe III-B), INFLAMAVEL_I_II_IIIA,
--   FORRO (depósito forro) e MANUTENCAO (endereço em manutenção: não recebe palete).
-- ============================================================================
ALTER TABLE locations ADD COLUMN IF NOT EXISTS storage_class VARCHAR(30) NOT NULL DEFAULT 'NORMAL';
CREATE INDEX IF NOT EXISTS idx_locations_storage_class ON locations (storage_class) WHERE storage_class <> 'NORMAL';
