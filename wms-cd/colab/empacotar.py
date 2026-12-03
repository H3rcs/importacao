#!/usr/bin/env python3
"""Gera o wmscdfeira.zip: só o que a Torre de Controle precisa para rodar no Colab.

Uso:  python3 colab/empacotar.py [destino.zip]

Entram: API (backend), equipe simulada (simulator), banco (db), painel da Torre
(web-control-tower), o pipeline e o notebook. Ficam de fora: testes, documentação,
histórico de versões, configurações de desenvolvimento e dependências baixadas.
O conteúdo é conferido antes de gravar: nenhum arquivo pode citar ferramentas de
desenvolvimento nem endereços de repositório.
"""
import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PASTA = "wmscdfeira"

INCLUIR = [
    "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json",
    "backend/package.json", "backend/tsconfig.json", "backend/src",
    "simulator/package.json", "simulator/tsconfig.json", "simulator/src",
    "packages",
    "db/migrations", "db/scripts", "db/layout", "db/tests/10_ledger_drift.sql",
    "web-control-tower",
    "colab/pipeline.sh",
    "COMO_FOI_FEITO.html",
]
NOTEBOOK = ("colab/WMS_Torre_Controle.ipynb", "Torre_de_Controle.ipynb")
FORA = re.compile(r"(^|/)(node_modules|__pycache__|\.git|test|tests|dist)(/|$)|\.(log|pyc)$|empacotar\.py$")
PROIBIDO = re.compile(r"claude|anthropic|openai|chatgpt|copilot|gemini|github|gitlab|co-authored|intelig[eê]ncia artificial|\bIA\b", re.I)
TEXTO = {".ts", ".js", ".json", ".sql", ".py", ".sh", ".html", ".css", ".md", ".txt", ".yaml", ".yml", ".ipynb", ".csv"}


def arquivos():
    for item in INCLUIR:
        p = ROOT / item
        if p.is_file():
            yield p
        elif p.is_dir():
            for f in sorted(p.rglob("*")):
                rel = f.relative_to(ROOT).as_posix()
                if f.is_file() and not FORA.search(rel) and not (item == "db/tests" and not rel.endswith(".sql")):
                    yield f


def main(dest):
    problemas, n = [], 0
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        lista = [(f, f.relative_to(ROOT).as_posix()) for f in arquivos()] + [(ROOT / NOTEBOOK[0], NOTEBOOK[1])]
        for f, rel in lista:
            dado = f.read_bytes()
            if f.suffix in TEXTO and f.name != "three.module.js" and "addons" not in rel:
                for k, linha in enumerate(dado.decode("utf-8", "ignore").splitlines(), 1):
                    if PROIBIDO.search(linha):
                        problemas.append(f"{rel}:{k}: {linha.strip()[:100]}")
            info = zipfile.ZipInfo(f"{PASTA}/{rel}", date_time=(2026, 12, 1, 8, 0, 0))
            info.external_attr = (0o755 if rel.endswith(".sh") else 0o644) << 16
            z.writestr(info, dado, compress_type=zipfile.ZIP_DEFLATED)
            n += 1
    if problemas:
        Path(dest).unlink()
        sys.exit("Pacote recusado; tire estas citações antes:\n" + "\n".join(problemas))
    print(f"{dest}: {n} arquivos, {Path(dest).stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else str(ROOT / f"{PASTA}.zip"))
