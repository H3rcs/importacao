#!/usr/bin/env bash
# Exporta do WMS os eventos do turno (o que aconteceu, quando e onde) para o gêmeo digital.
# Uso: DATABASE_URL=postgres://... ./twin/export_events.sh pasta_de_saida
set -euo pipefail
OUT="${1:-twin_events}"
DB="${DATABASE_URL:-postgres://wms:wms_dev_password@localhost:5432/wms_core}"
mkdir -p "$OUT"
q() { psql "$DB" -X -q -v ON_ERROR_STOP=1 -c "\\copy ($2) TO '$OUT/$1' WITH (FORMAT csv, HEADER true)"; }

# Uma linha por separação que saiu do endereço (inclui ruptura parcial, exclui ruptura com zero achado)
q picks.csv "
SELECT t.id AS task_id, t.zone AS deposito, s.usage, s.aisle, s.bay, s.level, s.position, s.barcode,
       EXTRACT(EPOCH FROM t.started_at)   AS t_claim,
       EXTRACT(EPOCH FROM t.completed_at) AS t_pick,
       EXTRACT(EPOCH FROM pk.completed_at) AS t_pack,
       NULLIF(regexp_replace(d.barcode, '\D', '', 'g'), '')::int AS box,
       EXTRACT(EPOCH FROM l.dispatched_at) AS t_dispatch,
       l.load_number, p.sku, t.qty_confirmed AS qty
  FROM warehouse_tasks t
  JOIN locations s ON s.id = t.source_location_id
  JOIN shipment_loads l ON l.id = t.load_id
  JOIN locations d ON d.id = l.dock_location_id
  JOIN products p ON p.id = t.product_id
  LEFT JOIN warehouse_tasks pk ON pk.parent_task_id = t.id AND pk.task_type = 'PACK' AND pk.status = 'COMPLETED'
 WHERE t.task_type = 'PICK' AND l.status = 'DISPATCHED'
   AND (t.status = 'COMPLETED' OR (t.status = 'SHORTED' AND t.qty_confirmed > 0))
 ORDER BY t.started_at"

# Paletes descidos do pulmão para a apanha
q replenishments.csv "
SELECT t.id AS task_id, d.zone AS deposito, s.aisle AS src_aisle, s.bay AS src_bay, s.level AS src_level,
       d.aisle AS dst_aisle, d.bay AS dst_bay, d.usage AS dst_usage,
       EXTRACT(EPOCH FROM t.started_at) AS t_claim, EXTRACT(EPOCH FROM t.completed_at) AS t_done, p.sku
  FROM warehouse_tasks t
  JOIN locations s ON s.id = t.source_location_id
  JOIN locations d ON d.id = t.dest_location_id
  JOIN products p ON p.id = t.product_id
 WHERE t.task_type IN ('REPLENISH', 'VERT_DOWN') AND t.status = 'COMPLETED'
 ORDER BY t.started_at"

# Caminhões: chegada no box e saída
q trucks.csv "
SELECT l.load_number, NULLIF(regexp_replace(d.barcode, '\D', '', 'g'), '')::int AS box,
       COALESCE(l.vehicle_type, 'TRUCK') AS veiculo, l.route_code AS rota, l.is_store_load AS loja,
       EXTRACT(EPOCH FROM l.vehicle_arrived_at) AS t_arrive, EXTRACT(EPOCH FROM l.dispatched_at) AS t_dispatch,
       (SELECT COUNT(*) FROM outbound_packages pk WHERE pk.load_id = l.id) AS volumes
  FROM shipment_loads l JOIN locations d ON d.id = l.dock_location_id
 WHERE l.status = 'DISPATCHED' AND l.vehicle_arrived_at IS NOT NULL
 ORDER BY l.vehicle_arrived_at"

# Rupturas (para marcar no 3D onde aconteceram)
q shorts.csv "
SELECT s.aisle, s.bay, s.level, s.usage, t.zone AS deposito, EXTRACT(EPOCH FROM t.completed_at) AS t_short, p.sku
  FROM warehouse_tasks t JOIN locations s ON s.id = t.source_location_id JOIN products p ON p.id = t.product_id
 WHERE t.task_type = 'PICK' AND t.status = 'SHORTED' ORDER BY t.completed_at"

# Ocupação de cada posição de armazenagem no INÍCIO do turno (saldo físico pelo Kardex antes da 1ª tarefa)
q locations.csv "
WITH t0 AS (SELECT COALESCE(MIN(started_at), NOW()) AS t FROM warehouse_tasks WHERE task_type IN ('PICK','REPLENISH','VERT_DOWN')),
mv AS (
  SELECT dest_location_id AS loc, quantity AS q FROM stock_moves, t0 WHERE executed_at < t0.t
  UNION ALL
  SELECT source_location_id, -quantity FROM stock_moves, t0 WHERE executed_at < t0.t
),
bal AS (SELECT loc, SUM(q) AS q FROM mv GROUP BY loc)
SELECT l.zone AS deposito, l.usage, l.aisle, l.bay, l.level, l.position, l.barcode,
       (COALESCE(b.q, 0) > 0) AS ocupado
  FROM locations l LEFT JOIN bal b ON b.loc = l.id
 WHERE l.usage IN ('PICKING', 'BULK_STORAGE', 'FLOW_RACK')
 ORDER BY l.aisle, l.bay, l.level, l.position"

for f in picks replenishments trucks shorts locations; do printf '%-16s %6s linhas\n' "$f" "$(($(wc -l < "$OUT/$f.csv") - 1))"; done
