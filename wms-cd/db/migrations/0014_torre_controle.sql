-- 0014 · Torre de controle: autonomia por tipo de ação, decisões pendentes e prioridade de carga.
--
-- "Semi-autônomo misto": cada tipo de ação tem um modo.
--   AUTO      -> o sistema executa sozinho e registra a decisão (dá para ver quem/quando/por quê);
--   APPROVAL  -> o sistema PROPÕE (control_decisions PENDING) e a coordenação aprova ou rejeita na torre.
-- Ressuprimento é rotina (AUTO); liberar onda, cortar item e ajuste de contagem acima da alçada pedem aprovação.

CREATE TABLE autonomy_rules (
    action_type   VARCHAR(30) PRIMARY KEY,
    mode          VARCHAR(10) NOT NULL CHECK (mode IN ('AUTO', 'APPROVAL')),
    label         TEXT NOT NULL,
    description   TEXT NOT NULL,
    sort_order    INT NOT NULL DEFAULT 0,
    updated_by    UUID,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO autonomy_rules (action_type, mode, label, description, sort_order) VALUES
  ('REPLENISH',     'AUTO',     'Ressuprimento',
   'Descer palete do pulmão para a apanha quando falta saldo ou a apanha fica abaixo do mínimo.', 1),
  ('RELEASE_WAVE',  'APPROVAL', 'Liberar onda',
   'Liberar a separação de uma carga que chegou do ERP, respeitando o limite de cargas em andamento no chão.', 2),
  ('CUT_LINE',      'APPROVAL', 'Cortar item',
   'Fechar o item do pedido sem o produto quando não há saldo nem na apanha nem no pulmão (avisa o ERP).', 3),
  ('COUNT_ADJUST',  'APPROVAL', 'Ajuste de contagem',
   'Aceitar a diferença de uma contagem acima da alçada do auditor e ajustar o estoque.', 4);

-- Decisões: o que o sistema propôs ou fez sozinho, e o que a coordenação decidiu.
CREATE TABLE control_decisions (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    action_type   VARCHAR(30) NOT NULL REFERENCES autonomy_rules(action_type),
    status        VARCHAR(12) NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'AUTO', 'OBSOLETE')),
    ref_key       TEXT NOT NULL,          -- o objeto da decisão (carga, produto, contagem); evita duplicar pendência
    load_id       UUID,
    product_id    UUID,
    location_id   UUID,
    title         TEXT NOT NULL,
    detail        TEXT,
    payload       JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_at    TIMESTAMPTZ,
    decided_by    UUID,
    decided_by_name TEXT,
    note          TEXT
);
CREATE UNIQUE INDEX ux_decisions_pending ON control_decisions (action_type, ref_key) WHERE status = 'PENDING';
CREATE INDEX idx_decisions_recent ON control_decisions (created_at DESC);

-- Prioridade dada pela coordenação na torre (maior = antes). Vale para o planejador e para a fila do chão.
ALTER TABLE shipment_loads ADD COLUMN IF NOT EXISTS control_priority SMALLINT NOT NULL DEFAULT 0;

-- Posição de cada operador no mapa: o último endereço por onde passou (atualizado nas confirmações).
CREATE OR REPLACE VIEW vw_operator_last_location AS
SELECT DISTINCT ON (t.assigned_operator_id)
       t.assigned_operator_id AS operator_id,
       CASE WHEN t.task_type = 'REPLENISH' THEN t.dest_location_id ELSE t.source_location_id END AS location_id,
       t.completed_at
  FROM warehouse_tasks t
 WHERE t.assigned_operator_id IS NOT NULL AND t.status IN ('COMPLETED', 'SHORTED')
 ORDER BY t.assigned_operator_id, t.completed_at DESC NULLS LAST;
