#!/usr/bin/env bash
# =============================================================================
# Pipeline do WMS + gêmeo digital (Google Colab ou qualquer Linux Ubuntu).
# Cada etapa é chamada pelo notebook:  bash colab/pipeline.sh <etapa>
#   setup     instala PostgreSQL 16, Node 22, pnpm, Java 17 e baixa o JaamSim (só no Colab)
#   db        cria e liga o banco local
#   deps      instala as dependências do projeto
#   reset     monta o CD de demonstração (layout real, dados fictícios)
#   api       sobe a API em segundo plano
#   audit     auditoria do banco depois do turno
#   twin      exporta o turno e gera o modelo 3D do JaamSim (e valida rodando sem janela)
#   preview   (opcional) tira 3 fotos do 3D com tela virtual
#   package   empacota o modelo em gemeo_digital_cd.zip
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${WMS_WORK:-/content/wms_trabalho}"
PGDATA="${WMS_PGDATA:-$WORK/pgdata}"
PGBIN="${WMS_PGBIN:-/usr/lib/postgresql/16/bin}"
JAAM_VERSION="${JAAM_VERSION:-2026-09}"
JAAM_JAR="${JAAM_JAR:-$WORK/JaamSim$JAAM_VERSION.jar}"
LAYOUT="${LAYOUT:-$ROOT/db/layout/cd-fsa.layout.json}"
export DATABASE_URL="${DATABASE_URL:-postgres://wms:wms_dev_password@localhost:5432/wms_core}"
mkdir -p "$WORK"
export LANG=C.UTF-8 LC_ALL=C.UTF-8
JAVA_OPTS_UTF8="-Dfile.encoding=UTF-8 -Dsun.jnu.encoding=UTF-8"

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
  if [ "${SEM_JAAMSIM:-0}" = "1" ]; then echo "OK: $(psql --version | head -1) · node $(node -v) · pnpm $(pnpm -v)"; return; fi
  say "Instalando Java 17 (para o JaamSim)"
  java -version 2>&1 | grep -qE 'version "(1[7-9]|2[0-9])' || DEBIAN_FRONTEND=noninteractive apt-get -qq install -y openjdk-17-jre-headless >/dev/null
  say "Baixando o JaamSim $JAAM_VERSION"
  [ -s "$JAAM_JAR" ] || curl -fsSL -o "$JAAM_JAR" "https://github.com/jaamsim/jaamsim/releases/download/v$JAAM_VERSION/JaamSim$JAAM_VERSION.jar"
  echo "OK: $(psql --version | head -1) · node $(node -v) · pnpm $(pnpm -v) · $(java -version 2>&1 | head -1)"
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
  say "Montando o CD de demonstração (layout real, dados fictícios)"
  LAYOUT="$LAYOUT" bash "$ROOT/db/scripts/reset_demo.sh" | tail -1
}

step_api() {
  say "Subindo a API"
  pkill -f "tsx src/server.ts" 2>/dev/null || true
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

step_twin() {
  say "Exportando o turno do WMS"
  rm -rf "$WORK/eventos" "$WORK/gemeo_digital_cd"
  bash "$ROOT/twin/export_events.sh" "$WORK/eventos"
  say "Gerando o modelo 3D do JaamSim"
  local logo="${WMS_LOGO:-$WORK/marca/logo.png}"
  [ -s "$logo" ] && echo "Logo: $logo" || { echo "Sem logo (placa neutra). Para usar o logo, rode a célula 6a."; logo=""; }
  python3 -I "$ROOT/twin/gen_jaamsim.py" --layout "$LAYOUT" --events "$WORK/eventos" --out "$WORK/gemeo_digital_cd" --logo "$logo" ${TWIN_ARGS:-}
  say "Validando no JaamSim (sem janela)"
  cd "$WORK/gemeo_digital_cd"
  rm -f wms_cd_batch.dat wms_cd_batch.log
  timeout 600 java $JAVA_OPTS_UTF8 -jar "$JAAM_JAR" wms_cd_batch.cfg -b -h > /dev/null 2>&1 || true
  if [ ! -s wms_cd_batch.dat ]; then
    echo "FALHA: o JaamSim não terminou. Erros:"; grep -E "ERROR|rror" wms_cd_batch.log | head -10; exit 1
  fi
  python3 -I - "$WORK/gemeo_digital_cd" <<'PY'
import json, sys, os
d = sys.argv[1]
esp = json.load(open(os.path.join(d, 'esperado.json')))
head, vals = [l.rstrip('\n').split('\t') for l in open(os.path.join(d, 'wms_cd_batch.dat'))][:2]
head = [h for h in head if h]; vals = [v for v in vals if v]
got = dict(zip(head[2:], [float(v) for v in vals[2:]]))
sep = sum(v for k, v in got.items() if k.startswith('[Separacao_'))
rows = [('Separações (caixas)', esp['separacoes'], sep), ('Viagens dos separadores', esp['separacoes'], got.get('[FimViagem].NumberAdded', 0)),
        ('Cargas montadas embarcadas', esp['separacoes'], got.get('[Embarcado].NumberAdded', 0)),
        ('Caminhões despachados', esp['caminhoes'], got.get('[Despachado].NumberAdded', 0)),
        ('Paletes descidos', esp['ressuprimentos'], got.get('[PaleteNaApanha].NumberAdded', 0))]
ok = True
print(f"{'':28} {'WMS':>6} {'JaamSim':>8}")
for n, a, b in rows:
    flag = 'OK' if int(a) == int(b) else 'DIFERENTE'
    ok &= flag == 'OK'
    print(f'{n:28} {int(a):>6} {int(b):>8}  {flag}')
print(f"Turno reproduzido: {esp['turno_min'] / 60:.1f} h · {esp['objetos']} objetos no modelo · {esp['posicoes_ocupadas']} posições ocupadas no 3D")
sys.exit(0 if ok else 1)
PY
}

step_preview() {
  say "Fotos do 3D (tela virtual)"
  command -v Xvfb >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get -qq install -y xvfb imagemagick libgl1-mesa-dri >/dev/null
  mkdir -p "$WORK/fotos"
  cat > "$WORK/Click.java" <<'J'
import java.awt.Robot; import java.awt.event.InputEvent;
public class Click { public static void main(String[] a) throws Exception { Robot r = new Robot();
  r.mouseMove(Integer.parseInt(a[0]), Integer.parseInt(a[1])); Thread.sleep(300);
  r.mousePress(InputEvent.BUTTON1_DOWN_MASK); r.mouseRelease(InputEvent.BUTTON1_DOWN_MASK); } }
J
  cd "$WORK/gemeo_digital_cd"
  local i=0
  for hours in ${PREVIEW_HOURS:-1.5 4 7}; do
    i=$((i + 1))
    cp wms_cd.cfg _foto.cfg
    sed -i 's/^Simulation RealTime { TRUE }/Simulation RealTime { FALSE }/' _foto.cfg
    echo "Simulation PauseCondition { 'this.SimTime > ${hours}[h]' }" >> _foto.cfg
    xvfb-run -a -s "-screen 0 1600x1000x24" bash -c "java $JAVA_OPTS_UTF8 -jar '$JAAM_JAR' _foto.cfg > /dev/null 2>&1 & sleep 25; java '$WORK/Click.java' 15 64 2>/dev/null; sleep ${PREVIEW_WAIT:-60}; import -window root '$WORK/fotos/foto_$i.png'; kill %1" || true
    [ -s "$WORK/fotos/foto_$i.png" ] && convert "$WORK/fotos/foto_$i.png" -crop 1500x860+0+110 +repage "$WORK/fotos/foto_$i.png" && echo "foto $i: turno + ${hours} h"
  done
  rm -f _foto.cfg
}

step_package() {
  say "Empacotando o modelo"
  cd "$WORK"
  rm -f gemeo_digital_cd.zip
  cp "$ROOT/twin/COMO_ABRIR.txt" gemeo_digital_cd/ 2>/dev/null || true
  # laboratórios do curso de JaamSim (abrem direto desta pasta, usando os modelos 3D dela)
  for f in "$ROOT"/docs/curso-jaamsim/labs/*.cfg; do cp "$f" "gemeo_digital_cd/curso_$(basename "$f")"; done
  cp "$ROOT"/docs/curso-jaamsim/labs/data/*.txt gemeo_digital_cd/data/ 2>/dev/null || true
  (cd gemeo_digital_cd && rm -f wms_cd_batch.dat wms_cd_batch.log *.log && zip -qr ../gemeo_digital_cd.zip .)
  echo "OK: $WORK/gemeo_digital_cd.zip ($(du -h gemeo_digital_cd.zip | cut -f1))"
}

# Torre de Controle: operadores robôs trabalhando sem parar; quem decide é você na torre (ou o sistema, no que estiver automático).
step_torre() {
  say "Ligando a operação simulada (modo torre)"
  pkill -f "tsx src/index.ts" 2>/dev/null || true
  # setsid + stdin/stdout desligados (como a API): a equipe roda solta e a célula do Colab termina
  setsid nohup bash -c "cd '$ROOT/simulator' && SIM_CONTINUOUS=1 SIM_COORD=manual SIM_QUIET=1 SIM_SPEED='${SIM_SPEED:-1}' SIM_LOADS='${SIM_LOADS:-24}' SIM_SHIFT_MIN='${SIM_SHIFT_MIN:-120}' exec npx tsx src/index.ts" \
    > "$WORK/torre_sim.log" 2>&1 < /dev/null &
  disown || true
  sleep 8
  if pgrep -f "src/index.ts" >/dev/null; then echo "OK: equipe no chão (separadores, empilhadeiras, conferentes, carregadores e auditor)"; else tail -20 "$WORK/torre_sim.log"; exit 1; fi
}
step_torre_parar() { pkill -f "tsx src/index.ts" 2>/dev/null || true; echo "OK: operação simulada parada"; }

for s in "$@"; do "step_${s//-/_}"; done
