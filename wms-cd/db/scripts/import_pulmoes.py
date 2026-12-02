#!/usr/bin/env python3
"""Lê a planilha de endereços de pulmão (xlsx exportado do ERP) e grava só a ESTRUTURA
em db/layout/cd-fsa.enderecos.json, na chave "pulmao". Produtos não são copiados:
de cada endereço fica só se está ocupado e o tipo de armazenagem.

Uso:  python3 db/scripts/import_pulmoes.py pulmoes.xlsx [enderecos.json]

Colunas usadas: "Endereço completo" (DEP.RUA.PREDIO.NIVEL.APTO) e "Tipo de armazenagem pulmão"
(NORMAL, AEROSOL/ INFLA. CLASSE III - B, INFLA. CLASSE I E II e III - A, DEPÓSITO FORRO, EM MANUTENÇÃO).
A planilha traz os pulmões OCUPADOS; os vazios do mesmo prédio são completados na montagem do CD.
Ficam de fora a rua 999 (endereço virtual) e as ruas 100 a 107 (mezanino, ainda não implantado).
"""
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import openpyxl

TIPO = {"NORMAL": "NORMAL", "AEROSOL/ INFLA. CLASSE III - B": "INFLAMAVEL_IIIB", "INFLA. CLASSE I E II e III - A": "INFLAMAVEL_I_II_IIIA",
        "DEPÓSITO FORRO": "FORRO", "EM MANUTENÇÃO": "MANUTENCAO"}


def main(src, dst):
    wb = openpyxl.load_workbook(src, read_only=True)
    ws = wb.worksheets[0]
    rows = ws.iter_rows(values_only=True)
    head = [str(h or "") for h in next(rows)]
    i_end = next(i for i, h in enumerate(head) if "ndereço" in h or "ENDERECO" in h.upper())
    i_tipo = next(i for i, h in enumerate(head) if "pulmão" in h.lower() or "pulmao" in h.lower())
    vistos, fora = {}, Counter()
    for r in rows:
        end = str(r[i_end] or "").strip()
        if not re.fullmatch(r"\d\d\.\d{3}\.\d+\.\d+\.\d+", end):
            fora["formato"] += 1
            continue
        dep, rua, predio, nivel, apto = end.split(".")
        if rua == "999" or int(rua) >= 100:
            fora["mezanino" if int(rua) >= 100 and rua != "999" else "virtual"] += 1
            continue
        tipo = TIPO.get(str(r[i_tipo] or "").strip(), "NORMAL")
        vistos.setdefault(end, (dep, int(rua), int(predio), int(nivel), int(apto), tipo))
    ruas = defaultdict(lambda: {"niveis": set(), "enderecos": []})
    lado_dep = defaultdict(Counter)
    for end, (dep, rua, predio, nivel, apto, tipo) in sorted(vistos.items(), key=lambda x: x[1][1:5]):
        k = f"{rua:02d}"
        ruas[k]["niveis"].add(nivel)
        ruas[k]["enderecos"].append([predio, nivel, apto, dep, tipo])
        lado_dep[(k, predio % 2)][dep] += 1
    out = {}
    for k, v in sorted(ruas.items()):
        out[k] = {"nivel_max": max(v["niveis"]),
                  "deposito_lado": {"impar": (lado_dep[(k, 1)].most_common(1) or [("01", 0)])[0][0],
                                    "par": (lado_dep[(k, 0)].most_common(1) or [("01", 0)])[0][0]},
                  "ocupados": v["enderecos"]}
    data = json.loads(Path(dst).read_text(encoding="utf-8"))
    data["pulmao"] = {"$comment": "Pulmões ocupados da planilha [prédio, nível, apto, depósito, tipo]; sem produtos.",
                      "ruas": out, "fora_do_mapa": dict(fora)}
    Path(dst).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tipos = Counter(e[4] for v in out.values() for e in v["ocupados"])
    print(f"{dst}: {len(vistos)} pulmões ocupados em {len(out)} ruas · tipos {dict(tipos)} · fora {dict(fora)}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    here = Path(__file__).resolve().parents[1] / "layout" / "cd-fsa.enderecos.json"
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else here)
