#!/usr/bin/env bash
# Prova de fogo do banco, num banco DESCARTÁVEL (wms_test):
#   1. migrations do zero  2. seed fictício  3. testes 02 + guards
#   4. drift contábil = 0  5. estresse pgbench 50 conexões  6. drift = 0 de novo
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HOST="${PGHOST:-localhost}"; PORT="${PGPORT:-5432}"; USER_="${PGUSER:-wms}"
ADMIN_URL="postgres://${USER_}:${PGPASSWORD:-wms_dev_password}@${HOST}:${PORT}/postgres"
TEST_DB="${TEST_DB:-wms_test}"
URL="postgres://${USER_}:${PGPASSWORD:-wms_dev_password}@${HOST}:${PORT}/${TEST_DB}"
PSQL=(psql "$URL" -v ON_ERROR_STOP=1 -q -X)
CLIENTS="${STRESS_CLIENTS:-50}"; TX="${STRESS_TX:-200}"

step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }

step "1. Banco descartável + migrations"
psql "$ADMIN_URL" -q -X -c "DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE);" -c "CREATE DATABASE ${TEST_DB};"
DATABASE_URL="$URL" bash "$ROOT/db/scripts/migrate.sh"

step "2. Testes do motor (02) no banco limpo — em transação desfeita"
{ echo "BEGIN;"; cat "$ROOT/db/tests/02_engine.sql"; echo "ROLLBACK;"; } | "${PSQL[@]}" 2>&1 | grep -E 'NOTICE|ERROR'

step "3. Seed fictício + testes das correções (guards)"
python3 -I "$ROOT/db/scripts/gen_seed.py" "${TEST_LAYOUT:-$ROOT/db/layout/cd-demo.layout.json}" > /tmp/wms_seed_test.sql
"${PSQL[@]}" -f /tmp/wms_seed_test.sql 2>&1 | grep -v 'already exists' || true
{ echo "BEGIN;"; cat "$ROOT/db/tests/guards.sql"; echo "ROLLBACK;"; } | "${PSQL[@]}" 2>&1 | grep -E 'NOTICE|ERROR'
"${PSQL[@]}" -f "$ROOT/db/tests/lpn_unpack.sql" 2>&1 | grep -E 'NOTICE|ERROR'

drift() {
  local n
  n="$("${PSQL[@]}" -tA -c "SELECT COUNT(*) FROM ( $(sed 's/;[[:space:]]*$//' "$ROOT/db/tests/10_ledger_drift.sql" | grep -v '^--') ) d;")"
  echo "Linhas de drift (Kardex x saldo): $n"
  [[ "$n" == "0" ]] || { echo "FALHA: drift contábil diferente de zero"; exit 1; }
}

step "4. Auditoria contábil (10) antes do estresse"
drift

step "5. Estresse: ${CLIENTS} conexões x ${TX} transações (mesmo SKU, sentidos cruzados + alocação)"
"${PSQL[@]}" -f "$ROOT/db/tests/pgbench/setup.sql" >/dev/null
DL_BEFORE="$("${PSQL[@]}" -tA -c "SELECT deadlocks FROM pg_stat_database WHERE datname = current_database();")"
B="$ROOT/db/tests/pgbench"
PGB_OUT=/tmp/wms_pgbench_$$.txt
set +e
pgbench "$URL" -n -c "$CLIENTS" -j 8 -t "$TX" --max-tries=1 --failures-detailed \
  -f "$B/fwd.sql@3" -f "$B/rev.sql@3" -f "$B/cross_a.sql@2" -f "$B/cross_b.sql@2" -f "$B/alloc.sql@2" \
  -f "$B/newloc_a.sql@${NEWLOC_W:-2}" -f "$B/newloc_b.sql@${NEWLOC_W:-2}" > "$PGB_OUT" 2>&1
PGB_RC=$?
set -e
grep -E '^number of (transactions actually processed|failed transactions|deadlock failures)|^tps' "$PGB_OUT" || true
if [[ $PGB_RC -ne 0 ]] || grep -q 'aborted in command' "$PGB_OUT"; then
  grep -m3 'aborted in command' "$PGB_OUT"
  echo "FALHA: pgbench abortou conexões (código $PGB_RC) — o estresse não rodou inteiro"; exit 1
fi
sleep 1
DL_AFTER="$("${PSQL[@]}" -tA -c "SELECT deadlocks FROM pg_stat_database WHERE datname = current_database();")"
echo "Deadlocks detectados pelo PostgreSQL: $((DL_AFTER - DL_BEFORE))"

step "6. Invariantes depois do estresse"
drift
"${PSQL[@]}" -tA -c "SELECT 'Saldos negativos ou reserva > saldo: ' || COUNT(*) FROM stock_quants WHERE qty_on_hand < 0 OR qty_reserved < 0 OR qty_reserved > qty_on_hand;"
"${PSQL[@]}" -tA -c "SELECT 'Quants em locais virtuais: ' || COUNT(*) FROM stock_quants q JOIN locations l ON l.id = q.location_id WHERE l.is_virtual;"
"${PSQL[@]}" -tA -c "SELECT 'Movimentos no Kardex: ' || COUNT(*) FROM stock_moves;"
"${PSQL[@]}" -tA -c "SELECT 'Linhas alocadas na onda de estresse: ' || COUNT(*) FROM stock_allocations a JOIN waves w ON w.id = a.wave_id WHERE w.wave_code='ONDA-STRESS';"

[[ "$((DL_AFTER - DL_BEFORE))" == "0" ]] || { echo "FALHA: houve deadlock"; exit 1; }
step "PROVA DE FOGO APROVADA"
