#!/usr/bin/env bash
# =============================================================================
# Pipeline da Torre de Controle do CD (Google Colab ou qualquer Linux Ubuntu).
# Cada etapa é chamada pelo notebook:  bash colab/pipeline.sh <etapa>
#   setup        instala PostgreSQL 16, Node 22 e pnpm
#   db           cria e liga o banco local
#   deps         instala as dependências do projeto
#   reset        monta o CD (endereços reais; produtos do ERP se houver relatórios em dados/; cargas simuladas)
#   api          sobe a API e o painel da Torre em segundo plano
#   torre        coloca a equipe simulada para trabalhar
#   torre-parar  para a equipe simulada
#   audit        auditoria do banco (Kardex x saldos)
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${WMS_WORK:-/content/wms_trabalho}"
PGDATA="${WMS_PGDATA:-$WORK/pgdata}"
PGBIN="${WMS_PGBIN:-/usr/lib/postgresql/16/bin}"
LAYOUT="${LAYOUT:-$ROOT/db/layout/cd-fsa.layout.json}"
export DATABASE_URL="${DATABASE_URL:-postgres://wms:wms_dev_password@localhost:5432/wms_core}"
mkdir -p "$WORK"
export LANG=C.UTF-8 LC_ALL=C.UTF-8

say() { printf '\n\033[1m▶ %s\033[0m\n' "$*"; }

step_setup() {
  say "Instalando PostgreSQL 16"
  apt-get -qq update >/dev/null
  apt-get -qq install -y curl ca-certificates gnupg lsb-release >/dev/null
  install -d /usr/share/postgresql-common/pgdg
  curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
  echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" \
    > /etc/apt/sources.list.d/pgdg.list
  apt-get -qq update >/dev/null
  DEBIAN_FRONTEND=noninteractive apt-get -qq install -y postgresql-16 >/dev/null
  say "Instalando Node 22 e pnpm"
  if ! node -v 2>/dev/null | grep -q '^v2[2-9]'; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
    apt-get -qq install -y nodejs >/dev/null
  fi
  npm i -g pnpm@10 >/dev/null 2>&1
  echo "OK: $(psql --version | head -1) · node $(node -v) · pnpm $(pnpm -v)"
}

step_db() {
  say "Ligando o banco"
  if [ ! -s "$PGDATA/PG_VERSION" ]; then
    mkdir -p "$PGDATA"; chown -R postgres:postgres "$PGDATA"
    su postgres -c "$PGBIN/initdb -D '$PGDATA' -U postgres --auth=trust -E UTF8 --locale=C.UTF-8" >/dev/null
  fi
  if ! pg_isready -h localhost -q; then
    su postgres -c "$PGBIN/pg_ctl -D '$PGDATA' -l '$PGDATA/log.txt' -o '-p 5432 -c max_connections=200 -c timezone=America/Bahia' start" >/dev/null
    sleep 2
  fi
  psql -U postgres -h localhost -tAc "SELECT 1 FROM pg_roles WHERE rolname='wms'" | grep -q 1 || \
    psql -U postgres -h localhost -qc "CREATE ROLE wms LOGIN PASSWORD 'wms_dev_password' SUPERUSER;"
  echo "OK: banco no ar"
}

step_deps() {
  say "Instalando dependências do projeto"
  cd "$ROOT" && pnpm install --silent 2>&1 | tail -2
  echo "OK"
}

step_reset() {
  say "Montando o CD (layout real; produtos do ERP se os relatórios foram enviados)"
  LAYOUT="$LAYOUT" bash "$ROOT/db/scripts/reset_demo.sh" | tail -1
  # histórico de expedição do ERP (opcional): alimenta o slotting
  local exp; exp=$(ls "$ROOT"/dados/expedicao*.[cC][sS][vV] 2>/dev/null | head -1)
  if [ -n "$exp" ]; then
    python3 -I "$ROOT/db/scripts/import_demanda.py" "$exp" > "$WORK/demanda.sql" && \
      psql "$DATABASE_URL" -q -X -v ON_ERROR_STOP=1 -f "$WORK/demanda.sql" && echo "Histórico de expedição carregado para o slotting"
  fi
}

step_api() {
  say "Subindo a API"
  pkill -f "src/server.ts" 2>/dev/null || true
  rm -f /tmp/wms-erp-sink.jsonl
  # setsid + stdin/stdout desligados: a API não prende o terminal nem a célula do Colab
  setsid nohup bash -c "cd '$ROOT/backend' && PORT=3000 LOG=0 exec npx tsx src/server.ts" > "$WORK/api.log" 2>&1 < /dev/null &
  disown || true
  for _ in $(seq 1 60); do curl -sf -m 2 localhost:3000/api/v1/health >/dev/null && { echo "OK: API em http://localhost:3000/api/v1"; return; }; sleep 1; done
  echo "A API não respondeu. Últimas linhas do log:"; tail -20 "$WORK/api.log"; exit 1
}

step_audit() {
  say "Auditoria do banco depois do turno"
  local P="psql $DATABASE_URL -tA -X"
  local drift
  drift=$($P -c "SELECT COUNT(*) FROM ( $(sed 's/;[[:space:]]*$//' "$ROOT/db/tests/10_ledger_drift.sql" | grep -v '^--') ) d;")
  echo "Diferença Kardex x saldos (tem de ser 0) ......... $drift"
  echo "Saldo negativo ou reserva maior que saldo .......... $($P -c "SELECT COUNT(*) FROM stock_quants WHERE qty_on_hand<0 OR qty_reserved<0 OR qty_reserved>qty_on_hand")"
  echo "Reservas sem tarefa aberta ......................... $($P -c "SELECT COUNT(*) FROM stock_quants q WHERE q.qty_reserved>0 AND NOT EXISTS (SELECT 1 FROM warehouse_tasks t WHERE t.task_type='PICK' AND t.source_location_id=q.location_id AND t.product_id=q.product_id AND t.status IN ('PENDING','ASSIGNED','IN_PROGRESS'))")"
  echo "Cargas despachadas ................................. $($P -c "SELECT COUNT(*) FROM shipment_loads WHERE status='DISPATCHED'")"
  echo "Movimentos no Kardex ............................... $($P -c "SELECT COUNT(*) FROM stock_moves")"
  echo "Eventos enviados ao ERP / reenviados / na DLQ ...... $($P -c "SELECT COUNT(*) FILTER (WHERE status='PUBLISHED') || ' / ' || COUNT(*) FILTER (WHERE attempts>1) || ' / ' || COUNT(*) FILTER (WHERE status='DEAD_LETTER') FROM integration_outbox")"
  echo "Liberações do coordenador (com aprovador gravado) .. $($P -c "SELECT COUNT(*) FROM audit_logs WHERE action='DISPATCH_OVERRIDE' AND approved_by IS NOT NULL")"
  [ "$drift" = "0" ] || { echo "FALHA: Kardex não bate com os saldos"; exit 1; }
}




# Torre de Controle: operadores robôs trabalhando sem parar; quem decide é você na torre (ou o sistema, no que estiver automático).
step_torre() {
  say "Ligando a operação simulada (modo torre)"
  pkill -f "src/index.ts" 2>/dev/null || true
  # setsid + stdin/stdout desligados (como a API): a equipe roda solta e a célula do Colab termina
  setsid nohup bash -c "cd '$ROOT/simulator' && SIM_CONTINUOUS=1 SIM_COORD=manual SIM_QUIET=1 SIM_SPEED='${SIM_SPEED:-1}' SIM_RITMO='${SIM_RITMO:-3}' SIM_LOADS='${SIM_LOADS:-24}' SIM_SHIFT_MIN='${SIM_SHIFT_MIN:-120}' exec npx tsx src/index.ts" \
    > "$WORK/torre_sim.log" 2>&1 < /dev/null &
  disown || true
  sleep 8
  if pgrep -f "src/index.ts" >/dev/null; then echo "OK: equipe no chão (separadores, empilhadeiras, jets, repositores, conferentes, carregadores e conferente de contagem)"; else tail -20 "$WORK/torre_sim.log"; exit 1; fi
}
step_torre_parar() { pkill -f "src/index.ts" 2>/dev/null || true; echo "OK: operação simulada parada"; }

for s in "$@"; do "step_${s//-/_}"; done
