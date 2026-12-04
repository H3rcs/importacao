-- ============================================================================
-- 0015 — Reposição como na operação real do CD
--   1. MOV. VERTICAL descendente (empilhadeira): palete sai do pulmão (P) e desce
--      para o chão, no pé do prédio (endereço de chão NIVEL 0, a "tag").
--   2. MOV. HORIZONTAL (jet): leva o palete do chão até a apanha (A) e repõe a
--      quantidade pedida. No Nobre leva até o ponto de entrada (M) do andar do
--      flowrack, onde o REPOSITOR manual abastece o canal.
--   3. Sobra: o palete volta para a tag (no Nobre o jet busca no ponto M) e a
--      empilhadeira faz o MOV. VERTICAL ascendente de volta ao MESMO endereço.
-- Tipos de tarefa: VERT_DOWN, HORIZ, REPOS_FLOW, HORIZ_RET, VERT_UP.
-- O antigo REPLENISH (empilhadeira direto do pulmão para a apanha) continua valendo
-- para o layout de demonstração.
-- ============================================================================

ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'JET';
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'REPLENISHER';

-- equipamento do operador (EMPILHADEIRA, JET, JETAO = jet com o dobro de capacidade)
ALTER TABLE users ADD COLUMN IF NOT EXISTS equipment VARCHAR(20);

ALTER TABLE warehouse_tasks
    ADD COLUMN IF NOT EXISTS face_location_id UUID REFERENCES locations(id),   -- apanha que será reposta
    ADD COLUMN IF NOT EXISTS origin_location_id UUID REFERENCES locations(id), -- pulmão de onde o palete saiu (volta para lá)
    ADD COLUMN IF NOT EXISTS repor_qty NUMERIC(14,4);                          -- quanto repor na apanha

CREATE INDEX IF NOT EXISTS idx_tasks_face_open ON warehouse_tasks (face_location_id)
    WHERE status IN ('PENDING','ASSIGNED','IN_PROGRESS');

-- Em trânsito para a apanha: REPLENISH antigo + a cadeia nova até o produto chegar na face.
CREATE OR REPLACE VIEW vw_replenishment_needs AS
WITH picking_stock AS (
    SELECT location_id, product_id, COALESCE(SUM(qty_on_hand - qty_reserved), 0) AS free_qty
    FROM stock_quants
    WHERE status = 'AVAILABLE'
    GROUP BY location_id, product_id
),
open_replenish AS (
    SELECT location_id, product_id, SUM(q) AS in_flight FROM (
        SELECT dest_location_id AS location_id, product_id, qty_expected - qty_confirmed AS q
          FROM warehouse_tasks
         WHERE task_type = 'REPLENISH' AND status IN ('PENDING', 'ASSIGNED', 'IN_PROGRESS')
        UNION ALL
        SELECT face_location_id, product_id, repor_qty
          FROM warehouse_tasks
         WHERE task_type IN ('VERT_DOWN', 'HORIZ', 'REPOS_FLOW') AND status IN ('PENDING', 'ASSIGNED', 'IN_PROGRESS')
    ) x GROUP BY location_id, product_id
)
SELECT
    r.warehouse_id,
    r.product_id,
    r.location_id AS dest_picking_loc,
    r.min_qty,
    r.max_qty,
    COALESCE(p.free_qty, 0) + COALESCE(o.in_flight, 0) AS projected_qty,
    CEIL((r.max_qty - (COALESCE(p.free_qty, 0) + COALESCE(o.in_flight, 0))) / r.replenish_multiple) * r.replenish_multiple AS qty_to_replenish
FROM sku_location_rules r
LEFT JOIN picking_stock p ON p.location_id = r.location_id AND p.product_id = r.product_id
LEFT JOIN open_replenish o ON o.location_id = r.location_id AND o.product_id = r.product_id
WHERE (COALESCE(p.free_qty, 0) + COALESCE(o.in_flight, 0)) <= r.min_qty;
