#!/usr/bin/env python3
"""Lê o relatório de endereços de apanha exportado do ERP (CSV com ';') e grava só a
ESTRUTURA do CD (ruas, prédios, aptos, depósito de cada endereço e flowrack) em
db/layout/cd-fsa.enderecos.json. Produtos e descrições NÃO são copiados.

Uso:  python3 db/scripts/import_enderecos.py relatorio.csv [saida.json]

Formato do endereço no relatório: RUA.PREDIO.NIVEL.APTO
  - ruas 001..039: porta-paletes; prédio par = lado direito, ímpar = esquerdo
  - A1..H4: flowrack do Nobre (letra = corredor, número = andar); "A1D" etc. = pulmão do flowrack (paletes meio nas pontas dos módulos)
  - 100..107 e 202..206: mezanino (ainda não implantado; fica fora do mapa)
  - BOX: endereços virtuais de expedição
"""
import csv
import json
import re
import sys
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

DEPOSITO = {"01": "GRANDEZA", "02": "MIUDEZA", "03": "BLOCADO", "04": "PESAVEIS",
            "05": "NOBRE", "06": "NOBRE_GRANDEZA"}
SIT = {"O": "OCUPADO", "D": "DISPONIVEL", "I": "INATIVO", "B": "BLOQUEADO"}


def ler(path):
    raw = Path(path).read_bytes()
    for enc in ("utf-8-sig", "latin-1"):
        try:
            txt = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    return list(csv.DictReader(txt.splitlines(), delimiter=";"))


def main(src, dst):
    rows = ler(src)
    ruas = defaultdict(list)
    flow = defaultdict(lambda: defaultdict(set))
    pulm = defaultdict(lambda: defaultdict(set))
    fora = Counter()
    for r in rows:
        dep = DEPOSITO.get(r["CODDEPOSITO"].strip().zfill(2))
        end = r["ENDERECO"].strip()
        p = end.split(".")
        if not dep or len(p) != 4:
            fora["formato"] += 1
            continue
        rua, predio, nivel, apto = p
        if rua == "BOX":
            fora["box"] += 1
            continue
        m = re.fullmatch(r"([A-Z])([1-9])", rua)
        if m:
            if predio.isdigit():
                flow[m.group(1)][int(m.group(2))].add(int(predio))
            continue
        m = re.fullmatch(r"([A-Z])([1-9])D", rua)
        if m and predio.isdigit() and nivel == "0" and int(predio) % 100 in (1, 5, 81, 85):
            pulm[m.group(1)][int(m.group(2))].add(int(predio))
            continue
        if re.fullmatch(r"[A-Z]\d[A-Z]", rua):
            fora["flowrack_outros"] += 1
            continue
        if not (rua.isdigit() and predio.isdigit() and apto.isdigit()):
            fora["formato"] += 1
            continue
        n = int(rua)
        if n >= 100:
            fora[f"mezanino_{n}"] += 1
            continue
        uso = "PULMAO" if r["TIPEND"].strip() == "AM" else "APANHA"
        ruas[n].append([int(predio), int(apto), end, dep, uso, SIT.get(r["SIT_END"].strip(), "?")])

    out_ruas = {}
    for n, L in sorted(ruas.items()):
        L.sort(key=lambda x: (x[0], x[1]))
        bays = [x[0] for x in L]
        dom = Counter(x[3] for x in L).most_common(1)[0][0]
        out_ruas[f"{n:02d}"] = {"primeiro_predio": min(bays), "ultimo_predio": max(bays),
                                "deposito_principal": dom,
                                "enderecos": [[b, end, dep, uso, sit] for b, _a, end, dep, uso, sit in L]}
    letras = sorted(flow)
    andares = sorted({a for d in flow.values() for a in d})
    canais = {L: {str(a): sorted(flow[L][a]) for a in sorted(flow[L])} for L in letras}
    resumo = Counter(x[3] for L in ruas.values() for x in L)
    resumo["NOBRE (flowrack)"] = sum(len(v) for d in flow.values() for v in d.values())
    data = {
        "$comment": "Gerado por db/scripts/import_enderecos.py a partir do relatório de endereços do ERP. "
                    "Só estrutura (sem produtos). Regerar quando o relatório mudar.",
        "gerado_em": str(date.today()),
        "depositos": DEPOSITO,
        "ruas": out_ruas,
        "flowrack": {"corredores": letras, "andares": andares, "canais": canais,
                     "pulmao": {L: {str(a): sorted(pulm[L][a]) for a in sorted(pulm[L])} for L in sorted(pulm)}},
        "fora_do_mapa": dict(sorted(fora.items())),
        "resumo": dict(resumo),
    }
    Path(dst).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{dst}: {sum(len(v['enderecos']) for v in out_ruas.values())} endereços em {len(out_ruas)} ruas; "
          f"flowrack {len(letras)} corredores x {len(andares)} andares, {resumo['NOBRE (flowrack)']} canais")
    print("Fora do mapa:", dict(fora))


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    here = Path(__file__).resolve().parents[1] / "layout" / "cd-fsa.enderecos.json"
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else here)
