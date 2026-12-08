-- ============================================================================
-- 0013_situacao_conferencia_ruptura_zero.sql
-- Corrige a Situação de Carga: ruptura com ZERO encontrado não gera conferência,
-- então não pode entrar no "b" da conferência (aparecia 11/12 com a carga pronta).
-- ============================================================================

DROP VIEW IF EXISTS vw_situacao_carga;
DROP VIEW IF EXISTS vw_situacao_carga_deposito;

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
-- itens que a conferência precisa ver: ruptura com ZERO achado não vai para o checkout
conf_total AS (
    SELECT load_id, zone AS deposito,
           COUNT(*) FILTER (WHERE NOT (status = 'SHORTED' AND qty_confirmed = 0)) AS total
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
    COALESCE(ct.total, 0) AS a_conferir,
    CASE WHEN COALESCE(p.total, 0) = 0 THEN '-'
         WHEN p.feitos >= p.total THEN 'X'
         ELSE p.feitos || '/' || p.total END AS separacao,
    CASE WHEN COALESCE(p.total, 0) = 0 THEN '-'
         WHEN p.feitos >= p.total AND COALESCE(k.feitos, 0) >= COALESCE(ct.total, 0) THEN 'X'
         ELSE COALESCE(k.feitos, 0) || '/' || COALESCE(ct.total, 0) END AS conferencia
FROM shipment_loads l
CROSS JOIN depositos d
LEFT JOIN pick p ON p.load_id = l.id AND p.deposito = d.deposito
LEFT JOIN pack k ON k.load_id = l.id AND k.deposito = d.deposito
LEFT JOIN conf_total ct ON ct.load_id = l.id AND ct.deposito = d.deposito;

CREATE OR REPLACE VIEW vw_situacao_carga AS
WITH dep AS (
    SELECT load_id,
           jsonb_object_agg(deposito, jsonb_build_array(separacao, conferencia) ORDER BY ordem) AS s,
           SUM(itens) AS itens,
           SUM(separados) AS separados,
           SUM(conferidos) AS conferidos,
           SUM(a_conferir) AS a_conferir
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
           ROUND(100.0 * (separados + conferidos) / NULLIF(itens + a_conferir, 0), 1) AS pct
    FROM vw_situacao_carga_deposito
    WHERE itens > 0 AND (separados < itens OR conferidos < a_conferir)
    ORDER BY load_id, (separados + conferidos)::numeric / NULLIF(itens + a_conferir, 0) ASC, ordem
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
         ELSE ROUND(100.0 * (dep.separados + dep.conferidos) / NULLIF(dep.itens + dep.a_conferir, 0), 1) END AS pct,
    CASE WHEN COALESCE(dep.itens, 0) = 0 THEN 'sem'
         WHEN dep.separados >= dep.itens AND dep.conferidos >= dep.a_conferir THEN 'pronta'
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
