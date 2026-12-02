-- ============================================================================
-- 0016 — Separação por MAPA, como no CD
--  * Cada tarefa de separação pertence a um mapa: CARGA.DEPÓSITO.PALETE (ex.: 7033701.02.1).
--    Nos porta-paletes o separador pega o mapa inteiro e anda pelo endereço (caminho S).
--  * No flowrack o mapa é a CAIXA que viaja pela esteira; o separador fica fixo nas suas
--    letras (users.letras, ex.: 'A,B,C') e separa o que a caixa pede quando ela passa.
-- ============================================================================
ALTER TABLE warehouse_tasks ADD COLUMN IF NOT EXISTS mapa VARCHAR(40);
ALTER TABLE users ADD COLUMN IF NOT EXISTS letras VARCHAR(20);
CREATE INDEX IF NOT EXISTS idx_tasks_mapa_open ON warehouse_tasks (mapa) WHERE status IN ('PENDING','ASSIGNED','IN_PROGRESS');
