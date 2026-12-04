import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/** Banco descartável para os testes da API: migrations + CD de teste (layout pequeno). */
export default function setup() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const db = process.env.API_TEST_DB ?? 'wms_apitest';
  const admin = 'postgres://wms:wms_dev_password@localhost:5432/postgres';
  const url = `postgres://wms:wms_dev_password@localhost:5432/${db}`;
  execSync(`psql "${admin}" -q -X -c "DROP DATABASE IF EXISTS ${db} WITH (FORCE);" -c "CREATE DATABASE ${db};"`, { stdio: 'pipe' });
  execSync(`DATABASE_URL="${url}" bash db/scripts/migrate.sh`, { cwd: root, stdio: 'pipe' });
  execSync(`python3 -I db/scripts/gen_seed.py db/layout/cd-demo.layout.json > /tmp/wms_seed_apitest.sql`, { cwd: root, stdio: 'pipe' });
  execSync(`psql "${url}" -v ON_ERROR_STOP=1 -q -X -f /tmp/wms_seed_apitest.sql`, { stdio: 'pipe' });
  process.env.DATABASE_URL = url;
}
