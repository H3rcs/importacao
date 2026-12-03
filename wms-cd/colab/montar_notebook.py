"""Gera o notebook de apresentação com tudo embutido (sistema + planilhas do ERP).

Uso: python3 colab/montar_notebook.py <wmscdfeira.zip> <pasta com apanhas.csv e pulmoes.xlsx | -> <saída.ipynb>
"""
import base64, io, json, sys, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
pacote, dados, saida = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])

sistema = base64.b64encode(pacote.read_bytes()).decode()
planilhas = ""                      # sem pasta de planilhas: notebook só com o sistema (produtos de exemplo)
if str(dados) != "-":
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for nome in ("apanhas.csv", "pulmoes.xlsx"):
            z.write(dados / nome, nome)
    planilhas = base64.b64encode(buf.getvalue()).decode()

nb = json.loads((ROOT / "colab/WMS_Torre_Controle.ipynb").read_text(encoding="utf-8"))
trocou = 0
for c in nb["cells"]:
    if c["cell_type"] == "code":
        src = "".join(c["source"])
        if "__SISTEMA__" in src:
            src = src.replace("__SISTEMA__", sistema).replace("__PLANILHAS__", planilhas)
            c["source"] = [l + "\n" for l in src.split("\n")[:-1]] + [src.split("\n")[-1]]
            trocou += 1
assert trocou == 1, "célula de carga não encontrada"
saida.write_text(json.dumps(nb, ensure_ascii=False, indent=1), encoding="utf-8")
print(f"{saida}: {saida.stat().st_size / 1e6:.1f} MB (sistema {len(sistema) / 1e6:.1f} MB + planilhas {len(planilhas) / 1e6:.1f} MB em texto)")
