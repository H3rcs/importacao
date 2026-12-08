"""
Roda o turno simulado e mostra a Situação de Carga atualizando.
No Colab a tabela se atualiza no lugar; no terminal imprime um resumo a cada atualização.

Uso: python3 colab/run_shift.py [--speed 6] [--loads 24] [--seed 2611]
"""
import argparse
import json
import os
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
API = os.environ.get('API_URL', 'http://localhost:3000/api/v1')

try:
    from IPython.display import clear_output, display, HTML  # type: ignore
    IN_NOTEBOOK = 'ipykernel' in sys.modules
except Exception:  # pragma: no cover
    IN_NOTEBOOK = False


def req(method, path, body=None, token=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(API + path, data=data, method=method)
    if data:
        r.add_header('content-type', 'application/json')
    if token:
        r.add_header('authorization', f'Bearer {token}')
    with urllib.request.urlopen(r, timeout=15) as resp:
        return json.loads(resp.read() or b'null')


def cell(v):
    if v == 'X':
        return '<span style="color:#0a7d32;font-weight:600">X</span>'
    if v == '-':
        return '<span style="color:#aaa">-</span>'
    return v


DEPS = [('GRANDEZA', 'Grand.'), ('MIUDEZA', 'Miud.'), ('BLOCADO', 'Bloc.'), ('PESAVEIS', 'Pesáv.'), ('NOBRE', 'Nobre'), ('NOBRE_GRANDEZA', 'N.Grand.')]


def render(sit, mine, elapsed):
    cargas = [c for c in sit['cargas'] if c['carga'] in mine]
    desp = sum(1 for c in cargas if c['status'] == 'DISPATCHED')
    e = sit['excecoes']
    if not IN_NOTEBOOK:
        print(f'[{elapsed:5.0f}s] despachadas {desp}/{len(cargas)} · rupturas {e["rupturas"]} · ressuprimentos abertos {e["ressuprimentos"]}', flush=True)
        return
    head = ''.join(f'<th colspan=2>{n}</th>' for _, n in DEPS)
    rows = []
    for c in sorted(cargas, key=lambda c: (c['status'] == 'DISPATCHED', c['box'] or 0)):
        deps = ''.join(f'<td>{cell(c["s"].get(d, ["-", "-"])[0])}</td><td>{cell(c["s"].get(d, ["-", "-"])[1])}</td>' for d, _ in DEPS)
        cor = {'pronta': '#0a7d32', 'andamento': '#b26a00'}.get(c['estado'], '#555')
        atraso = ' <b style="color:#c00">atrasada</b>' if c['atrasada'] else ''
        rows.append(f'<tr><td>{c["carga"]}</td><td>{c["nome"]}</td><td>{c["veiculo"] or ""}</td><td>{c["box"]}</td>{deps}'
                    f'<td>{c["pct"]}%</td><td style="color:{cor}">{c["estado"]}</td><td>{c["gargalo"] or ""}</td>'
                    f'<td>{c["etapa"]}</td><td>{c["volumes_carregados"]}/{c["volumes"]}{atraso}</td></tr>')
    clear_output(wait=True)
    display(HTML(f'''
<div style="font-family:system-ui,Arial;font-size:13px">
<b>Situação de Carga — turno simulado (dados fictícios)</b> · {elapsed:.0f}s · despachadas <b>{desp}/{len(cargas)}</b>
· rupturas {e["rupturas"]} · contagens abertas {e["contagens_abertas"]} · ressuprimentos {e["ressuprimentos"]} · DLQ ERP {e["dlq"]}
<table style="border-collapse:collapse;margin-top:6px" border=1 cellpadding=3>
<tr style="background:#eef"><th>Carga</th><th>Rota</th><th>Veículo</th><th>Box</th>{head}<th>%</th><th>Estado</th><th>Gargalo</th><th>Etapa</th><th>Volumes</th></tr>
<tr style="background:#f6f6fb"><td colspan=4></td>{"<td>sep</td><td>conf</td>" * len(DEPS)}<td colspan=5></td></tr>
{"".join(rows)}
</table></div>'''))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--speed', default=os.environ.get('SIM_SPEED', '6'))
    ap.add_argument('--loads', default=os.environ.get('SIM_LOADS', '24'))
    ap.add_argument('--seed', default=os.environ.get('SIM_SEED', ''))
    a = ap.parse_args()
    seed = a.seed or str(int(time.time()) % 100000)
    env = dict(os.environ, SIM_SPEED=str(a.speed), SIM_LOADS=str(a.loads), SIM_SEED=seed, SIM_QUIET='1',
               SIM_REPORT=f'/tmp/wms-sim-{seed}.json', SIM_MAX_MIN=os.environ.get('SIM_MAX_MIN', '40'))
    log = open(os.path.join(os.environ.get('WMS_WORK', '/tmp'), f'sim-{seed}.log'), 'w')
    proc = subprocess.Popen(['npx', 'tsx', 'src/index.ts'], cwd=os.path.join(ROOT, 'simulator'), env=env, stdout=log, stderr=subprocess.STDOUT)
    tok = req('POST', '/rf/auth/badge-login', {'badge': 'CRACHA-0100', 'pin': '9999', 'deviceId': 'COLAB'})['token']
    first = 7000000 + (int(seed) % 900) * 100
    mine = {str(first + i) for i in range(int(a.loads))}
    t0 = time.time()
    while proc.poll() is None:
        try:
            render(req('GET', '/situacao-carga', token=tok), mine, time.time() - t0)
        except Exception as ex:  # API ocupada: tenta na próxima volta
            print('aguardando API:', ex, flush=True)
        time.sleep(3)
    render(req('GET', '/situacao-carga', token=tok), mine, time.time() - t0)
    log.close()
    tail = open(log.name).read().strip().splitlines()[-1:]
    print('\n'.join(tail))
    if proc.returncode != 0:
        sys.exit(f'simulador terminou com erro (veja {log.name})')
    print(f'Relatório do turno: /tmp/wms-sim-{seed}.json')


if __name__ == '__main__':
    main()
