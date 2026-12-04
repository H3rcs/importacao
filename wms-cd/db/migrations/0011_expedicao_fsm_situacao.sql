-- ============================================================================
-- 0011_expedicao_fsm_situacao.sql — Expedição no formato da Situação de Carga
-- Depende de: 0001, 0003, 0004
--
-- 1. Carga ganha veículo e marcação de 24 h (mesmos campos do relatório de Situação de Carga).
-- 2. Tarefa ganha vínculo com carga/linha de pedido e a tarefa-mãe (PACK -> PICK).
-- 3. Máquinas de estado garantidas pelo BANCO (09_edge_cases_and_fsm.md):
--    nenhum salto ilegal passa, venha de onde vier o UPDATE.
-- 4. vw_situacao_carga: uma linha por carga x depósito, no formato a/b | X | -.
-- ============================================================================

ALTER TABLE shipment_loads
    ADD COLUMN vehicle_type VARCHAR(12) CHECK (vehicle_type IN ('CARRETA', 'TRUCK', 'TOCO', 'MEDIO', 'VUC', 'LEVE', 'OUTRO')),
    ADD COLUMN is_24h BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN is_store_load BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN vehicle_arrived_at TIMESTAMPTZ;

ALTER TABLE warehouse_tasks
    ADD COLUMN load_id UUID REFERENCES shipment_loads(id),
    ADD COLUMN order_line_id UUID REFERENCES outbound_order_lines(id),
    ADD COLUMN parent_task_id UUID REFERENCES warehouse_tasks(id);

CREATE INDEX idx_tasks_load ON warehouse_tasks (load_id, task_type, zone);
CREATE INDEX idx_packages_load ON outbound_packages (load_id);

-- ---------------------------------------------------------------------------
-- FSM: shipment_loads
-- PLANNED -> WAVED -> PICKING -> PACKING -> STAGED -> LOADING -> DISPATCHED
-- Cancelamento só até STAGED.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_guard_load_status()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status = OLD.status THEN
        RETURN NEW;
    END IF;
    IF (OLD.status, NEW.status) IN (
        ('PLANNED', 'WAVED'), ('WAVED', 'PICKING'), ('PICKING', 'PACKING'),
        ('PACKING', 'STAGED'), ('STAGED', 'LOADING'), ('LOADING', 'DISPATCHED')
    ) OR (NEW.status = 'CANCELLED' AND OLD.status IN ('PLANNED', 'WAVED', 'PICKING', 'PACKING', 'STAGED')) THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'FSM_VIOLATION: carga % não pode ir de % para %.', OLD.load_number, OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER trg_load_status_fsm
    BEFORE UPDATE OF status ON shipment_loads
    FOR EACH ROW EXECUTE FUNCTION fn_guard_load_status();

-- ---------------------------------------------------------------------------
-- FSM: warehouse_tasks
-- PENDING -> ASSIGNED -> IN_PROGRESS -> (COMPLETED | SHORTED)
-- ASSIGNED -> PENDING só por desatribuição explícita; PENDING/ASSIGNED -> CANCELLED.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_guard_task_status()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status = OLD.status THEN
        RETURN NEW;
    END IF;
    IF (OLD.status, NEW.status) IN (
        ('PENDING', 'ASSIGNED'), ('ASSIGNED', 'IN_PROGRESS'), ('ASSIGNED', 'PENDING'),
        ('IN_PROGRESS', 'COMPLETED'), ('IN_PROGRESS', 'SHORTED'),
        ('PENDING', 'CANCELLED'), ('ASSIGNED', 'CANCELLED')
    ) THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'FSM_VIOLATION: tarefa % não pode ir de % para %.', OLD.id, OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER trg_task_status_fsm
    BEFORE UPDATE OF status ON warehouse_tasks
    FOR EACH ROW EXECUTE FUNCTION fn_guard_task_status();

-- ---------------------------------------------------------------------------
-- Situação de Carga (mesmo formato do relatório da operação)
-- Separação  = tarefas PICK concluídas (COMPLETED/SHORTED) / total de PICK do depósito
-- Conferência = tarefas PACK concluídas / total de PICK do depósito
-- Célula: 'X' quando completa, 'a/b' em andamento, '-' quando o depósito não tem item.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_situacao_carga_deposito AS
WITH depositos(deposito, ordem) AS (
    VALUES ('GRANDEZA', 1), ('MIUDEZA', 2), ('BLOCADO', 3), ('PESAVEIS', 4), ('NOBRE', 5), ('NOBRE_GRANDEZA', 6)
),
pick AS (
    SELECT load_id, zone AS deposito,
           COUNT(*) AS total,
           COUNT(*) FILTER (WHERE status IN ('COMPLETED', 'SHORTED')) AS feitos
    FROM warehouse_tasks
    WHERE task_type = 'PICK' AND status <> 'CANCELLED' AND load_id IS NOT NULL
    GROUP BY load_id, zone
),
pack AS (
    SELECT load_id, zone AS deposito,
           COUNT(*) FILTER (WHERE status = 'COMPLETED') AS feitos
    FROM warehouse_tasks
    WHERE task_type = 'PACK' AND load_id IS NOT NULL
    GROUP BY load_id, zone
)
SELECT
    l.id AS load_id,
    d.deposito,
    d.ordem,
    COALESCE(p.total, 0) AS itens,
    COALESCE(p.feitos, 0) AS separados,
    COALESCE(k.feitos, 0) AS conferidos,
    CASE WHEN COALESCE(p.total, 0) = 0 THEN '-'
         WHEN p.feitos >= p.total THEN 'X'
         ELSE p.feitos || '/' || p.total END AS separacao,
    CASE WHEN COALESCE(p.total, 0) = 0 THEN '-'
         WHEN COALESCE(k.feitos, 0) >= p.total THEN 'X'
         ELSE COALESCE(k.feitos, 0) || '/' || p.total END AS conferencia
FROM shipment_loads l
CROSS JOIN depositos d
LEFT JOIN pick p ON p.load_id = l.id AND p.deposito = d.deposito
LEFT JOIN pack k ON k.load_id = l.id AND k.deposito = d.deposito;

CREATE OR REPLACE VIEW vw_situacao_carga AS
WITH dep AS (
    SELECT load_id,
           jsonb_object_agg(deposito, jsonb_build_array(separacao, conferencia) ORDER BY ordem) AS s,
           SUM(itens) AS itens,
           SUM(separados) AS separados,
           SUM(conferidos) AS conferidos
    FROM vw_situacao_carga_deposito
    GROUP BY load_id
),
vol AS (
    SELECT load_id,
           COUNT(*) AS volumes,
           COUNT(*) FILTER (WHERE loaded_at IS NOT NULL) AS carregados
    FROM outbound_packages
    GROUP BY load_id
),
gargalo AS (
    SELECT DISTINCT ON (load_id) load_id, deposito,
           ROUND(100.0 * (separados + conferidos) / (2 * itens), 1) AS pct
    FROM vw_situacao_carga_deposito
    WHERE itens > 0 AND (separados < itens OR conferidos < itens)
    ORDER BY load_id, (separados + conferidos)::numeric / (2 * itens) ASC, ordem
)
SELECT
    l.id AS load_id,
    l.load_number AS carga,
    l.route_code AS nome,
    l.vehicle_type AS veiculo,
    NULLIF(regexp_replace(dk.barcode, '\D', '', 'g'), '')::INT AS box,
    l.is_24h AS h24,
    l.is_store_load AS loja,
    l.status,
    l.planned_departure_at AS partida_prevista,
    l.dispatched_at AS despachada_em,
    COALESCE(dep.s, '{}'::jsonb) AS s,
    COALESCE(dep.itens, 0) AS itens,
    CASE WHEN COALESCE(dep.itens, 0) = 0 THEN 0
         ELSE ROUND(100.0 * (dep.separados + dep.conferidos) / (2 * dep.itens), 1) END AS pct,
    CASE WHEN COALESCE(dep.itens, 0) = 0 THEN 'sem'
         WHEN dep.separados >= dep.itens AND dep.conferidos >= dep.itens THEN 'pronta'
         WHEN dep.separados + dep.conferidos > 0 THEN 'andamento'
         ELSE 'naoIniciada' END AS estado,
    g.deposito AS gargalo,
    g.pct AS gargalo_pct,
    COALESCE(vol.volumes, 0) AS volumes,
    COALESCE(vol.carregados, 0) AS volumes_carregados,
    CASE l.status
        WHEN 'DISPATCHED' THEN 'CARREGADA'
        WHEN 'LOADING' THEN 'CARREGANDO'
        ELSE CASE WHEN l.vehicle_arrived_at IS NOT NULL THEN 'BOX' ELSE 'FILA' END
    END AS etapa,
    (l.status <> 'DISPATCHED' AND l.planned_departure_at < NOW()) AS atrasada
FROM shipment_loads l
LEFT JOIN locations dk ON dk.id = l.dock_location_id
LEFT JOIN dep ON dep.load_id = l.id
LEFT JOIN vol ON vol.load_id = l.id
LEFT JOIN gargalo g ON g.load_id = l.id
WHERE l.status <> 'CANCELLED';
