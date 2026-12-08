"""Histórico de expedição do ERP -> SQL que carrega a tabela slot_demanda (fonte 'ERP') para o slotting.

Uso: python3 db/scripts/import_demanda.py dados/expedicao.csv > /tmp/demanda.sql

Aceita dois formatos de CSV (separador ; ou ,), reconhecidos pelo nome das colunas:
  - uma linha por item de pedido:  produto (SEQPRODUTO/PRODUTO/SKU), data (DATA/DTA...), quantidade (QTD/QUANTIDADE...)
  - já somado por dia:             produto, data, LINHAS, quantidade
A linha em caixa fechada é contada no banco (quantidade múltipla da caixa do produto).
"""
import csv, io, re, sys
from datetime import datetime

def acha(cab, *nomes):
    norm = [re.sub(r"[^A-Z]", "", c.upper()) for c in cab]
    for n in nomes:
        for i, c in enumerate(norm):
            if c == n or c.startswith(n):
                return i
    return None

def data(txt):
    txt = txt.strip()
    for f, n in (("%d/%m/%Y", 10), ("%Y-%m-%d", 10), ("%d-%m-%Y", 10), ("%d/%m/%y", 8)):
        try:
            return datetime.strptime(txt[:n], f).date().isoformat()
        except ValueError:
            pass
    return None

def num(txt):
    txt = (txt or "").strip().replace(".", "").replace(",", ".") if "," in (txt or "") else (txt or "").strip()
    try:
        return float(txt)
    except ValueError:
        return 0.0

raw = open(sys.argv[1], "rb").read()
try:
    txt = raw.decode("utf-8-sig")
except UnicodeDecodeError:
    txt = raw.decode("latin-1")
sep = ";" if txt.split("\n", 1)[0].count(";") >= txt.split("\n", 1)[0].count(",") else ","
rows = list(csv.reader(io.StringIO(txt), delimiter=sep))
cab, rows = rows[0], rows[1:]
i_p = acha(cab, "SEQPRODUTO", "CODPRODUTO", "PRODUTO", "SKU", "ITEM")
i_d = acha(cab, "DATA", "DTA", "DT", "DIA")
i_q = acha(cab, "QTDE", "QTD", "QUANTIDADE", "QUANT", "UNIDADES")
i_l = acha(cab, "LINHAS", "VISITAS")
if i_p is None or i_d is None:
    sys.exit(f"Não achei as colunas de produto e data no cabeçalho: {cab}")
agg = {}
ruins = 0
for r in rows:
    if len(r) <= max(i_p, i_d):
        continue
    sku, dia = r[i_p].strip(), data(r[i_d])
    if not sku or not dia:
        ruins += 1
        continue
    q = num(r[i_q]) if i_q is not None and i_q < len(r) else 0
    n = num(r[i_l]) if i_l is not None and i_l < len(r) else 1
    a = agg.setdefault((sku, dia), [0, 0.0, []])
    a[0] += n; a[1] += q
    if i_l is None:
        a[2].append(q)

def esc(s):
    return "'" + s.replace("'", "''") + "'"

print("BEGIN;")
print("CREATE TEMP TABLE imp_dem (sku TEXT, dia DATE, linhas INT, unidades NUMERIC, qtds NUMERIC[]);")
itens = list(agg.items())
for k in range(0, len(itens), 2000):
    vals = ",".join(f"({esc(s)},'{d}',{int(a[0])},{a[1]},ARRAY[{','.join(str(x) for x in a[2]) or ''}]::numeric[])" for (s, d), a in itens[k:k + 2000])
    print(f"INSERT INTO imp_dem VALUES {vals};")
print("""DELETE FROM slot_demanda WHERE fonte = 'ERP';
INSERT INTO slot_demanda (product_id, dia, linhas, unidades, linhas_cx, fonte)
SELECT p.id, i.dia, SUM(i.linhas), SUM(i.unidades),
       SUM((SELECT COUNT(*) FROM unnest(i.qtds) x WHERE cx.base_qty > 1 AND x >= cx.base_qty AND MOD(x, cx.base_qty) = 0)), 'ERP'
  FROM imp_dem i JOIN products p ON p.sku = i.sku
  LEFT JOIN LATERAL (SELECT base_qty FROM product_packaging k WHERE k.product_id = p.id ORDER BY k.base_qty DESC LIMIT 1) cx ON TRUE
 GROUP BY p.id, i.dia;
COMMIT;""")
print(f"-- {len(agg)} produto-dia lidos; {ruins} linhas sem produto ou data", file=sys.stderr)
