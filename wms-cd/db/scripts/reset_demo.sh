#!/usr/bin/env bash
# Recria o banco da DEMONSTRAÇÃO do zero: migrations + CD fictício.
# Base do botão "Reiniciar demonstração". Apaga tudo de wms_core.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HOST="${PGHOST:-localhost}"; PORT="${PGPORT:-5432}"; U="${PGUSER:-wms}"; PW="${PGPASSWORD:-wms_dev_password}"
DB="${DEMO_DB:-wms_core}"
LAYOUT="${LAYOUT:-$ROOT/db/layout/cd-fsa.layout.json}"
psql "postgres://$U:$PW@$HOST:$PORT/postgres" -q -X -c "DROP DATABASE IF EXISTS $DB WITH (FORCE);" -c "CREATE DATABASE $DB;"
DATABASE_URL="postgres://$U:$PW@$HOST:$PORT/$DB" bash "$ROOT/db/scripts/migrate.sh"
python3 -I "$ROOT/db/scripts/gen_seed.py" "$LAYOUT" > "$ROOT/db/seed_dev.sql"
psql "postgres://$U:$PW@$HOST:$PORT/$DB" -v ON_ERROR_STOP=1 -q -X -f "$ROOT/db/seed_dev.sql" 2>&1 | grep -v 'already exists' || true
echo "Demo pronta em $DB."
