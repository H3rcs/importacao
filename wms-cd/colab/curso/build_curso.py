#!/usr/bin/env python3
"""Gera o notebook do curso prático (colab/WMS_Curso_Pratico.ipynb).

Cada laboratório tem: a missão, a célula para rodar, o que você deve ver e um desafio.
Rodar:  python3 colab/curso/build_curso.py
"""
import json
import os

CELLS = []


def md(text):
    import re
    m = re.match(r'\s*## Laboratório (\d+)', text)
    if m:
        _lab['n'], _lab['k'] = int(m.group(1)), 0
    CELLS.append({'cell_type': 'markdown', 'metadata': {}, 'source': text.strip('\n').splitlines(True)})


_lab = {'n': None, 'k': 0}


def code(text, tag=None):
    if _lab['n'] is not None:   # rótulo visível: "LAB 5 · CÉLULA A", o mesmo que o guia do curso cita
        text = f"# LAB {_lab['n']} · CÉLULA {'ABCDEFGH'[_lab['k']]}\n" + text.strip('\n')
        _lab['k'] += 1
    c = {'cell_type': 'code', 'metadata': {}, 'execution_count': None, 'outputs': [], 'source': text.strip('\n').splitlines(True)}
    if tag:
        c['metadata']['tags'] = [tag]
    CELLS.append(c)


md("""
# Curso prático do WMS — você no comando
**Projeto e desenvolvimento: Hércules Santos da Silva Lima**

Neste notebook você opera o WMS com as próprias mãos. Você faz o papel do ERP, do coordenador, do separador, do conferente e do carregador, consulta o banco e confere o 3D.

**Como usar:**
- Rode as células **de cima para baixo**: clique na célula e aperte **Shift + Enter**.
- Cada laboratório tem 3 partes:
  - **Missão:** o que fazer.
  - **O que você deve ver:** o resultado esperado.
  - **Desafio:** um exercício para fazer sozinho. As respostas estão no guia do curso.
- Se algo der errado, rode de novo a célula do **Laboratório 0**: ela recria tudo do zero.
""")

md("""
## Laboratório 0 — Preparar o ambiente (uns 8 minutos)
Antes de rodar, baixe o projeto para o seu computador:
1. Entre no GitHub com a sua conta.
2. Abra no navegador: https://github.com/H3rcs/importacao/archive/refs/heads/main.zip
3. O arquivo **importacao-main.zip** vai para a pasta **Downloads**.

**Missão:** trazer o projeto, instalar as ferramentas, montar o CD com dados fictícios e ligar a API.

Rode a célula abaixo: clique no botão ▶ à esquerda dela. Quando aparecer **Escolher arquivos**, selecione o **importacao-main.zip** na pasta Downloads. O envio leva de 1 a 3 minutos.
""")
code(r'''
import os, zipfile, glob, shutil
if not os.path.exists('/content/wms-cd/colab/pipeline.sh'):
    from google.colab import files
    print('Clique em "Escolher arquivos" e selecione o importacao-main.zip (fica na pasta Downloads).')
    enviado = files.upload()
    nome = next(iter(enviado))
    shutil.rmtree('/content/_zip', ignore_errors=True)
    zipfile.ZipFile(nome).extractall('/content/_zip')
    achou = glob.glob('/content/_zip/**/colab/pipeline.sh', recursive=True)
    if not achou:
        raise SystemExit('Esse arquivo não tem o projeto. Baixe de novo o importacao-main.zip e rode esta célula outra vez.')
    shutil.move(os.path.dirname(os.path.dirname(achou[0])), '/content/wms-cd')
    shutil.rmtree('/content/_zip', ignore_errors=True)
    os.remove(nome)
%cd /content/wms-cd
print('Projeto pronto em', os.getcwd())
!bash colab/pipeline.sh setup db deps reset api
''', 'colab')

md("""
### Ferramentas do curso
Esta célula cria três comandos que você vai usar o tempo todo:
- `sql("...")`: faz uma pergunta ao banco e mostra a resposta em tabela.
- `rf("separador", "POST", "/rota", {...})`: faz o que o coletor faz. Bipa o crachá, chama a API e devolve a resposta.
- `mostrar(resposta)`: deixa a resposta da API legível.
""")
code(r'''
import subprocess, io, json, uuid, urllib.request, urllib.error
import pandas as pd
from IPython.display import display

API = 'http://localhost:3000/api/v1'
DB = 'postgres://wms:wms_dev_password@localhost:5432/wms_core'
pd.set_option('display.max_columns', 30); pd.set_option('display.width', 200)

def sql(q):
    r = subprocess.run(['psql', DB, '-X', '-q', '--csv', '-c', q], capture_output=True, text=True)
    if r.returncode != 0:
        print('O BANCO RECUSOU:', (r.stderr.strip().splitlines() or ['?'])[0])
        return None
    t = r.stdout.strip()
    if not t:
        print('OK (sem linhas)'); return None
    return pd.read_csv(io.StringIO(t))

CRACHAS = {  # crachá e PIN de cada papel (usuários fictícios)
    'coordenador': ('CRACHA-0100', '9999'), 'separador': ('CRACHA-0500', '1234'),
    'separador2': ('CRACHA-0501', '1234'), 'empilhador': ('CRACHA-0400', '1234'),
    'conferente': ('CRACHA-0600', '1234'), 'carregador': ('CRACHA-0700', '1234'),
}
_tokens = {}

def _http(metodo, rota, corpo=None, token=None, chave=None):
    data = json.dumps(corpo).encode() if corpo is not None else None
    req = urllib.request.Request(API + rota, data=data, method=metodo)
    if data is not None: req.add_header('content-type', 'application/json')
    if token: req.add_header('authorization', f'Bearer {token}')
    if chave: req.add_header('idempotency-key', chave)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b'{}')

def rf(quem, metodo, rota, corpo=None, chave=None):
    """Chama a API como o papel 'quem'. Todo POST leva uma chave única (Idempotency-Key), como o coletor."""
    if quem not in _tokens:
        cracha, pin = CRACHAS[quem]
        st, r = _http('POST', '/rf/auth/badge-login', {'badge': cracha, 'pin': pin, 'deviceId': f'CURSO-{quem}'})
        if st != 200: raise RuntimeError(f'login de {quem} falhou: {r}')
        _tokens[quem] = r['token']
    if metodo == 'POST' and chave is None: chave = str(uuid.uuid4())
    return _http(metodo, rota, corpo if corpo is not None or metodo == 'GET' else {}, _tokens[quem], chave)

def mostrar(resp):
    st, corpo = resp
    print(f'HTTP {st}'); print(json.dumps(corpo, ensure_ascii=False, indent=2)[:3000])

print('Ferramentas prontas.')
mostrar(_http('GET', '/health'))
''')
md("""
**O que você deve ver:** `HTTP 200`, com `"ok": true` e o seu nome em `"autor"`. A API assina o projeto.
""")

# ---------------- LAB 1 ----------------
md("""
## Laboratório 1 — O CD dentro do banco
Cada posição do CD é uma linha na tabela `locations`. O código de barras segue o padrão **zona-rua-prédio-nível-posição**. Exemplo: `A-20-43-01-03` é a rua 20, prédio 43, nível 1, terço 3.

**Missão:** contar as posições por zona e por uso.
""")
code("""
sql('''
SELECT zone AS zona, usage AS uso, COUNT(*) AS posicoes
  FROM locations WHERE NOT is_virtual
 GROUP BY 1, 2 ORDER BY 1, 2
''')
""")
md("""
**O que você deve ver:**
- as zonas dos depósitos (GRANDEZA, MIUDEZA, NOBRE, NOBRE_GRANDEZA, BLOCADO);
- o uso de cada posição:
  - `PICKING`: a apanha (nível 1);
  - `BULK_STORAGE`: o pulmão (níveis 2 a 5);
  - `FLOW_RACK`: o flowrack do Nobre;
  - `PACKING_STATION`: os checkouts;
  - `SHIPPING_DOCK`: os 26 boxes;
  - `RECEIVING_DOCK`: as docas de recebimento.

**Missão 2:** ver um prédio inteiro: rua 18, prédio 10.
""")
code("""
sql('''
SELECT barcode, usage AS uso, level AS nivel, position AS posicao, is_pickable AS apanha
  FROM locations WHERE aisle = '18' AND bay = '10' ORDER BY level, position
''')
""")
md("""
**Desafio 1:** quantas posições de apanha de **1/3** (posição `03`) existem na zona MIUDEZA?
Dica: copie a primeira consulta e troque o `GROUP BY` por um `WHERE` com `zone = 'MIUDEZA'`, `usage = 'PICKING'` e `position = '03'`.
""")
code("""
# escreva a sua consulta aqui
sql('''

''')
""")

# ---------------- LAB 2 ----------------
md("""
## Laboratório 2 — Estoque e Kardex
O saldo fica em `stock_quants` (onde está, quanto tem, quanto está reservado). **Todo** movimento vira uma linha no Kardex (`stock_moves`) e **nunca** é apagado. A regra de ouro: a soma dos movimentos tem de dar exatamente o saldo.

**Missão:** escolher um produto com bastante saldo na apanha e ver onde ele está.
""")
code("""
top = sql('''
SELECT p.sku, p.description AS produto, l.barcode AS apanha, q.qty_on_hand AS saldo, q.qty_reserved AS reservado
  FROM stock_quants q JOIN locations l ON l.id = q.location_id JOIN products p ON p.id = q.product_id
 WHERE l.usage = 'PICKING' AND q.status = 'AVAILABLE' AND q.qty_on_hand >= 20
 ORDER BY q.qty_on_hand DESC LIMIT 5
''')
display(top)
SKU = top.iloc[0]['sku']
print('Produto escolhido para os próximos laboratórios:', SKU)
""")
code("""
sql(f'''
SELECT l.barcode AS endereco, l.usage AS uso, q.status, q.qty_on_hand AS saldo, q.qty_reserved AS reservado, x.lpn_code AS palete
  FROM stock_quants q JOIN locations l ON l.id = q.location_id
  LEFT JOIN lpns x ON x.id = q.lpn_id
 WHERE q.product_id = (SELECT id FROM products WHERE sku = '{SKU}') AND q.qty_on_hand > 0
 ORDER BY l.usage DESC, l.barcode
''')
""")
md("""
**O que você deve ver:** o produto na apanha e os paletes dele no pulmão, cada palete com a sua etiqueta (LPN).

**Missão 2:** a prova real. Esta consulta compara o Kardex com os saldos de **todos** os produtos e lista as diferenças.
""")
code("""
drift = open('/content/wms-cd/db/tests/10_ledger_drift.sql').read()
drift = '\\n'.join(l for l in drift.splitlines() if not l.strip().startswith('--')).rstrip().rstrip(';')
sql(f'SELECT COUNT(*) AS diferencas FROM ({drift}) d')
""")
md("""
**O que você deve ver:** `diferencas = 0`. É a frase mais forte da apresentação: *"o estoque do sistema bate 100% com o histórico de movimentos"*.

**Desafio 2:** qual o **total** de unidades do produto `SKU` somando todas as posições? (`SUM(qty_on_hand)` em `stock_quants`)
""")
code("""
sql(f'''

''')
""")

# ---------------- LAB 3 ----------------
md("""
## Laboratório 3 — Você é o ERP: mandar uma carga para o CD
É assim que os pedidos chegam: o ERP manda a carga com os pedidos e os itens.

**Missão:** criar a carga **CURSO-01**, no **box 5**, caminhão **TRUCK**, com 2 clientes. Os produtos são os 3 primeiros da tabela do Laboratório 2.
""")
code("""
skus = list(top['sku'][:3])
carga = {
  'source': 'CURSO', 'key': 'curso-carga-01',
  'loads': [{
    'number': 'CURSO-01', 'route': 'ROTA CURSO', 'box': 5, 'vehicle': 'TRUCK', 'departureInMinutes': 120,
    'orders': [
      {'ref': 'CURSO-01-P1', 'customerCode': 'C1', 'customerName': 'MERCADINHO DO CURSO', 'deliverySeq': 1,
       'lines': [{'sku': skus[0], 'qty': 3}, {'sku': skus[1], 'qty': 2}]},
      {'ref': 'CURSO-01-P2', 'customerCode': 'C2', 'customerName': 'ATACADO EXEMPLO', 'deliverySeq': 2,
       'lines': [{'sku': skus[2], 'qty': 4}]},
    ]}]}
mostrar(rf('coordenador', 'POST', '/integrations/import/loads', carga, chave='curso-carga-01'))
""")
md("""
**O que você deve ver:** `HTTP 200` com a carga criada.

**Desafio 3 (idempotência):** rode a célula de novo, **sem mudar nada**. A carga não duplica: a API reconhece a mesma chave (`curso-carga-01`) e devolve a mesma resposta. Confira que só existe uma carga com o número CURSO-01:
""")
code("""
sql("SELECT load_number, status, vehicle_type, created_at FROM shipment_loads WHERE load_number = 'CURSO-01'")
""")

# ---------------- LAB 4 ----------------
md("""
## Laboratório 4 — Você é o coordenador: liberar a onda
Liberar a onda manda o WMS reservar o estoque e gerar as tarefas de separação.

**Missão:** liberar a CURSO-01 e ver as tarefas que nasceram.
""")
code("""
import time
LOAD = sql("SELECT id FROM shipment_loads WHERE load_number = 'CURSO-01'").iloc[0]['id']
mostrar(rf('coordenador', 'POST', f'/loads/{LOAD}/release-wave'))
time.sleep(4)   # o planejador roda a cada 1,5 s
sql(f'''
SELECT t.task_type AS tipo, t.status, p.sku, l.barcode AS origem, t.qty_expected AS qtd
  FROM warehouse_tasks t JOIN products p ON p.id = t.product_id
  LEFT JOIN locations l ON l.id = t.source_location_id
 WHERE t.load_id = '{LOAD}' ORDER BY t.task_type, l.barcode
''')
""")
md("""
**O que você deve ver:** uma tarefa `PICK` por item, já com a posição de onde tirar. O saldo reservado dessas posições aumentou. Confira pelo Laboratório 2.

**Desafio 4:** tente liberar a onda **de novo**. O que a API responde, e por quê?
""")

# ---------------- LAB 5 ----------------
md("""
## Laboratório 5 — Você é o separador
No coletor, o separador pede uma tarefa, vai até a posição e bipa o **dígito verificador** da posição para provar que está no lugar certo.

**Missão 1 (errar de propósito):** pegar uma tarefa e confirmar com o dígito **errado**.
""")
code("""
st, r = rf('separador', 'POST', '/rf/tasks/claim', {'type': 'PICK'})
tarefa = r.get('task')
print('Tarefa recebida:', tarefa and {k: tarefa[k] for k in ('sku', 'description', 'source', 'qty_expected', 'source_check') if k in tarefa})
mostrar(rf('separador', 'POST', f"/rf/tasks/{tarefa['id']}/confirm", {'checkDigit': '00'}))
""")
md("""
**O que você deve ver:** a API **recusa** a confirmação. O estoque não se mexe porque o separador não provou que está na posição certa.

**Missão 2:** confirmar com o dígito certo e separar o resto da carga.
""")
code("""
mostrar(rf('separador', 'POST', f"/rf/tasks/{tarefa['id']}/confirm", {'checkDigit': tarefa['source_check']}))
feitas = 1
while True:
    st, r = rf('separador', 'POST', '/rf/tasks/claim', {'type': 'PICK'})
    t = r.get('task')
    if not t: break
    st, r2 = rf('separador', 'POST', f"/rf/tasks/{t['id']}/confirm", {'checkDigit': t['source_check']})
    print(t.get('sku'), t.get('source'), '->', st); feitas += 1
print('Separações confirmadas:', feitas)
""")
md("""
**O que você deve ver:** todas as tarefas confirmadas com `200`.

**Desafio 5:** no Kardex (`stock_moves`), ache os movimentos de separação dos últimos 10 minutos (`move_kind` igual a `PICK`) e mostre `move_kind`, `quantity` e o endereço de origem (ligue `source_location_id` com `locations`).
""")
code("""
sql('''

''')
""")

# ---------------- LAB 6 ----------------
md("""
## Laboratório 6 — Você é o conferente
Depois da separação, o WMS gera a tarefa de conferência (`PACK`) no checkout. O conferente confirma e o volume ganha etiqueta.

**Missão:** conferir a carga e ver o status dela mudar.
""")
code("""
time.sleep(3)
n = 0
while True:
    st, r = rf('conferente', 'POST', '/rf/tasks/claim', {'type': 'PACK'})
    t = r.get('task')
    if not t: break
    st, _ = rf('conferente', 'POST', f"/rf/tasks/{t['id']}/confirm", {'checkDigit': t['source_check']}); n += 1
print('Conferências:', n)
time.sleep(3)
sql("SELECT load_number, status FROM shipment_loads WHERE load_number = 'CURSO-01'")
""")
md("""
**O que você deve ver:** a carga em `STAGED`, separada, conferida e esperando na doca.
""")

# ---------------- LAB 7 ----------------
md("""
## Laboratório 7 — Você é o carregador
O caminhão encosta no box. O carregador bipa os volumes na ordem **inversa** da entrega: quem é entregue por último entra primeiro (regra LIFO).

**Missão:** registrar a chegada do caminhão e bipar os volumes **na ordem errada** para ver o alerta.
""")
code("""
mostrar(rf('carregador', 'POST', f'/rf/loads/{LOAD}/vehicle-arrived'))
vols = sql(f'''
SELECT x.lpn_code AS etiqueta, o.delivery_sequence AS entrega, o.customer_name AS cliente
  FROM outbound_packages pk JOIN lpns x ON x.id = pk.lpn_id JOIN outbound_orders o ON o.id = pk.order_id
 WHERE pk.load_id = '{LOAD}' ORDER BY o.delivery_sequence
''')
display(vols)
st, r = rf('carregador', 'POST', f'/rf/loads/{LOAD}/scan-volume', {'label': vols.iloc[0]['etiqueta']})
print('Primeiro volume bipado (cliente da entrega 1):', st, r.get('severity'), '-', r.get('message', ''))
""")
md("""
**O que você deve ver:** `WARNING`. O coletor avisa que esse volume deveria entrar por último.

**Missão 2:** bipar o resto e despachar.
""")
code("""
for e in vols['etiqueta'][1:]:
    st, r = rf('carregador', 'POST', f'/rf/loads/{LOAD}/scan-volume', {'label': e}); print(e, st, r.get('severity'))
mostrar(rf('carregador', 'POST', f'/rf/loads/{LOAD}/dispatch', {}))
""")
md("""
**Desafio 7:** bipe uma etiqueta que **não existe** (`'VOL-FALSO'`). Que código HTTP volta? E o que aconteceria se fosse um volume de **outra** carga?
""")

# ---------------- LAB 8 ----------------
md("""
## Laboratório 8 — A Situação de Carga
É a mesma visão da planilha de Situação de Carga, só que calculada na hora pelo banco.
""")
code("""
st, r = rf('coordenador', 'GET', '/situacao-carga')
linhas = r if isinstance(r, list) else next((v for v in r.values() if isinstance(v, list)), [])
pd.DataFrame(linhas)[['carga', 'nome', 'veiculo', 'box', 'status', 'etapa', 'pct', 'volumes', 'volumes_carregados']]
""")
md("""
**O que você deve ver:** a CURSO-01 como despachada, junto com as cargas de exemplo que já vêm no banco.
""")

# ---------------- LAB 9 ----------------
md("""
## Laboratório 9 — Tente fraudar o estoque
Uma pergunta que vão te fazer: *"e se alguém mexer direto no banco?"*

**Missão:** tentar apagar e alterar o Kardex, como um usuário mal-intencionado faria.
""")
code("""
sql('DELETE FROM stock_moves WHERE id = (SELECT id FROM stock_moves LIMIT 1)')
sql('UPDATE stock_moves SET quantity = quantity + 100 WHERE id = (SELECT id FROM stock_moves LIMIT 1)')
sql('DELETE FROM audit_logs WHERE seq_id = (SELECT MIN(seq_id) FROM audit_logs)')
""")
md("""
**O que você deve ver:** `O BANCO RECUSOU` nas três tentativas. O Kardex e a trilha de auditoria só aceitam **inclusão**: ninguém altera nem apaga, nem o administrador do banco pela via normal.

**Missão 2:** a auditoria completa, a mesma que roda depois de cada turno.
""")
code("""
!bash colab/pipeline.sh audit
""", 'colab')

# ---------------- LAB 10 ----------------
md("""
## Laboratório 10 — Turno inteiro e o 3D
**Missão:** rodar um turno com 24 cargas e gerar o gêmeo digital. Os separadores, as empilhadeiras e os caminhões são robôs que usam a mesma API que você usou.
""")
code("""
%run colab/run_shift.py --speed 8
""", 'colab')
code("""
!bash colab/pipeline.sh audit twin
""", 'colab')
md("""
**O que você deve ver:** a tabela de validação com tudo `OK`. Cada separação do banco virou um movimento no 3D.

**Missão 2 (mexer no 3D):** gerar o modelo com outro horário de início e outra velocidade:
""")
code("""
import os
os.environ['TWIN_ARGS'] = '--start 14:00 --speed 60 --title "Gêmeo digital do CD - turno da tarde"'
!bash colab/pipeline.sh twin package
os.environ.pop('TWIN_ARGS')
from google.colab import files
files.download('/content/wms_trabalho/gemeo_digital_cd.zip')
""", 'colab')
md("""
**Desafio 10:** abra o modelo no JaamSim e confira:
1. O relógio começa às 14:00?
2. Em **Views › Passeio_Automatico**, a câmera passeia sozinha?
3. Quantos caminhões aparecem estacionados na frota?
""")

# ---------------- LAB 11 ----------------
md("""
## Laboratório 11 — Mexer no código
Você vai mudar o sistema e ver a mudança no 3D.

**Missão:** trocar a cor da Grandeza no 3D de azul para cinza-chumbo.
1. No menu da esquerda do Colab, clique no ícone de **pasta**.
2. Abra `wms-cd › twin › gen_jaamsim.py` com dois cliques.
3. Procure a linha `'GRANDEZA': (35, 95, 200),` (fica perto do começo).
4. Troque os números por `(80, 85, 95)`.
5. Salve com **Ctrl + S**.
6. Rode a célula abaixo.
""")
code("""
!grep -n "'GRANDEZA': (" twin/gen_jaamsim.py | head -1
!bash colab/pipeline.sh twin preview
""", 'colab')
md("""
**O que você deve ver:** a linha com a cor nova e as fotos do 3D com as ruas da Grandeza em cinza.

**Desafio 11:** volte a cor original `(35, 95, 200)` e mude a **legenda** da Grandeza para "Grandeza (pesados)". Dica: procure `('Grandeza',` no mesmo arquivo.

---
Você operou o WMS de ponta a ponta. Para a apresentação, os pontos que mais pesam são:
- o Kardex bate 100% (Lab 2);
- a mesma chave não duplica a carga (Lab 3);
- o dígito errado é recusado (Lab 5);
- o alerta de LIFO no carregamento (Lab 7);
- a fraude é bloqueada (Lab 9);
- o 3D reproduz o turno do banco (Lab 10).
""")

nb = {'cells': CELLS, 'metadata': {'colab': {'provenance': []}, 'kernelspec': {'name': 'python3', 'display_name': 'Python 3'},
                                   'language_info': {'name': 'python'}}, 'nbformat': 4, 'nbformat_minor': 0}
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'WMS_Curso_Pratico.ipynb')
json.dump(nb, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('ok:', os.path.normpath(out), len(CELLS), 'células')
