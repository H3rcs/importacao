#!/usr/bin/env bash
# Aplica as migrations pendentes em ordem, cada uma em sua própria transação.
# Uso: DATABASE_URL=postgres://wms:senha@localhost:5432/wms_core ./db/scripts/migrate.sh
set -euo pipefail

DB_URL="${DATABASE_URL:-postgres://wms:wms_dev_password@localhost:5432/wms_core}"
DIR="$(cd "$(dirname "$0")/../migrations" && pwd)"
PSQL=(psql "$DB_URL" -v ON_ERROR_STOP=1 -q -X)

"${PSQL[@]}" -c "CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);"

for f in "$DIR"/[0-9][0-9][0-9][0-9]_*.sql; do
  v="$(basename "$f" .sql)"
  done_already="$("${PSQL[@]}" -tA -c "SELECT 1 FROM schema_migrations WHERE version = '$v'")"
  if [[ "$done_already" == "1" ]]; then
    echo "  = $v (já aplicada)"
    continue
  fi
  echo "  + $v"
  "${PSQL[@]}" --single-transaction \
    -f "$f" \
    -c "INSERT INTO schema_migrations (version) VALUES ('$v');" >/dev/null
done
echo "Migrations OK."
