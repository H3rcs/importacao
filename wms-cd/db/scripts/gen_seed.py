#!/usr/bin/env python3
"""
Gera db/seed_dev.sql a partir do layout (db/layout/*.layout.json).

Tudo aqui é FICTÍCIO: produtos genéricos, clientes inventados, operadores
inventados. O saldo inicial entra pelo motor oficial (fn_execute_stock_move,
SUPPLIER -> endereço), então o Kardex e os quants nascem conciliados.

Uso:  python3 -I db/scripts/gen_seed.py db/layout/cd-demo.layout.json > db/seed_dev.sql
"""
import json
import re
from collections import Counter
from pathlib import Path
import random
import sys
from datetime import date, timedelta

LPN_USADO: set = set()   # etiquetas de palete vindas da planilha (não podem repetir)

RNG = random.Random(20261130)  # determinístico: mesmo seed sempre gera o mesmo CD


def q(s):
    return "'" + str(s).replace("'", "''") + "'"


def gtin_check(body: str) -> str:
    """Dígito verificador GS1 (EAN-13 / DUN-14)."""
    total = 0
    for i, ch in enumerate(reversed(body)):
        total += int(ch) * (3 if i % 2 == 0 else 1)
    return str((10 - total % 10) % 10)


def ean13(n: int) -> str:
    body = f"789{n:09d}"
    return body + gtin_check(body)


def dun14(ean: str, indicator: int = 1) -> str:
    body = f"{indicator}{ean[:12]}"
    return body + gtin_check(body)


def loc_check_digit(barcode: str) -> str:
    digits = "".join(ch for ch in barcode if ch.isdigit()) or "0"
    return f"{int(digits) % 97:02d}"


# ---------------------------------------------------------------------------
# Catálogo fictício (ferragens, materiais, EPI, elétrica e utilidades — sem marcas)
# (sku, descrição, uom_caixa, un_por_caixa, peso_un_g, (c,l,a)_caixa_mm, lastro, camadas, abc, FEFO?, validade_dias)
# ---------------------------------------------------------------------------
PRODUCTS = [
    ("SKU-1001", "CABO FLEXIVEL 2,5MM 100M AZUL",   "FD", 4,  2600, (500, 500, 300), 4, 5, "A", False, None),
    ("SKU-1002", "MANGUEIRA JARDIM 1/2 30M",        "FD", 4,  2800, (600, 400, 300), 4, 5, "A", False, None),
    ("SKU-1003", "LONA DUPLA FACE 4X4M",            "FD", 6,  1800, (500, 400, 300), 4, 6, "A", False, None),
    ("SKU-1004", "TINTA ESMALTE 900ML BRANCA",      "CX", 6,  1100, (300, 200, 200), 12, 6, "A", True,  730),
    ("SKU-1005", "PILHA ALCALINA AA C/2",           "CX", 48, 50,   (250, 180, 120), 14, 8, "A", True,  1460),
    ("SKU-1006", "PARAFUSO MADEIRA 4,0X40 C/100",   "CX", 20, 300,  (300, 200, 150), 12, 8, "B", False, None),
    ("SKU-1007", "BOTINA SEGURANCA ELASTICO 40",    "CX", 6,  900,  (500, 330, 260), 6, 6, "B", False, None),
    ("SKU-1008", "FITA ISOLANTE 19MM 20M",          "CX", 40, 60,   (250, 180, 120), 14, 8, "B", False, None),
    ("SKU-1009", "LAMPADA LED BULBO 9W",            "CX", 50, 45,   (330, 220, 150), 12, 8, "B", False, None),
    ("SKU-1010", "LUVA MALHA PIGMENTADA PAR",       "CX", 60, 60,   (400, 300, 250), 8, 6, "B", False, None),
    ("SKU-1011", "TINTA SPRAY 400ML PRETO",         "CX", 12, 300,  (330, 250, 220), 10, 6, "C", True,  1095),
    ("SKU-1012", "ROLO DE PINTURA LA 23CM",         "CX", 12, 250,  (450, 300, 250), 8, 6, "C", False, None),
    ("SKU-1013", "SOLVENTE THINNER 900ML",          "CX", 12, 800,  (330, 250, 280), 10, 5, "C", True,  730),
    ("SKU-1014", "DISJUNTOR DIN 20A MONOPOLAR",     "CX", 12, 110,  (300, 200, 150), 12, 8, "C", False, None),
    ("SKU-1015", "COLA INSTANTANEA 5G",             "CX", 48, 10,   (250, 180, 120), 14, 8, "C", True,  540),
]

# ---------------------------------------------------------------------------
# Catálogo ampliado (fictício, sem marcas) para espalhar a operação pelas ruas.
# (família, variações, uom, un/caixa, peso_un_g, dims_caixa_mm, lastro, camadas, FEFO?, validade, depósito)
# ---------------------------------------------------------------------------
FAMILIES = [
    ("CABO FLEXIVEL 100M", ["1,5MM", "2,5MM", "4MM", "6MM"], "FD", 4, 2600, (500, 500, 300), 4, 5, False, None, "GRANDEZA"),
    ("MANGUEIRA JARDIM", ["1/2 15M", "1/2 30M", "3/4 50M"], "FD", 4, 2800, (600, 400, 300), 4, 5, False, None, "GRANDEZA"),
    ("LONA DUPLA FACE", ["3X3M", "4X4M", "6X4M", "8X5M"], "FD", 6, 1800, (500, 400, 300), 4, 6, False, None, "GRANDEZA"),
    ("BOMBA SUBMERSA", ["1/2CV", "3/4CV"], "CX", 1, 9000, (500, 300, 300), 6, 4, False, None, "GRANDEZA"),
    ("GARRAFA TERMICA", ["1L", "1,8L"], "CX", 6, 900, (450, 300, 350), 6, 5, False, None, "GRANDEZA"),
    ("PNEU MOTO", ["90/90-18", "100/80-18", "2,75-18"], "CX", 1, 4500, (650, 650, 120), 2, 8, False, None, "GRANDEZA"),
    ("CAPACETE MOTO FECHADO", ["56", "58", "60"], "CX", 1, 1400, (400, 350, 350), 6, 4, False, None, "GRANDEZA"),
    ("FURADEIRA IMPACTO", ["550W", "750W"], "CX", 4, 1900, (450, 350, 300), 6, 5, False, None, "GRANDEZA"),
    ("VENTILADOR DE MESA", ["30CM", "40CM"], "CX", 1, 2800, (450, 200, 450), 6, 4, False, None, "GRANDEZA"),
    ("PARAFUSO MADEIRA C/100", ["3,5X30", "4,0X40", "4,5X50", "5,0X60"], "CX", 20, 300, (300, 200, 150), 12, 8, False, None, "MIUDEZA"),
    ("BOTINA SEGURANCA", ["38", "39", "40", "41", "42", "43"], "CX", 6, 900, (500, 330, 260), 6, 6, False, None, "MIUDEZA"),
    ("ABRACADEIRA NYLON C/100", ["2,5X100", "3,6X200", "4,8X300"], "CX", 50, 60, (300, 200, 150), 12, 8, False, None, "MIUDEZA"),
    ("TORNEIRA COZINHA", ["PAREDE", "MESA"], "CX", 12, 350, (400, 300, 200), 8, 6, False, None, "MIUDEZA"),
    ("REGISTRO ESFERA", ["1/2", "3/4", "1"], "CX", 24, 200, (300, 200, 150), 12, 8, False, None, "MIUDEZA"),
    ("LUVA LATEX PAR", ["P", "M", "G"], "CX", 60, 60, (400, 300, 250), 8, 6, False, None, "MIUDEZA"),
    ("FECHADURA EXTERNA", ["CROMADA", "LATAO"], "CX", 10, 700, (450, 300, 250), 8, 6, False, None, "MIUDEZA"),
    ("CHAVE COMBINADA", ["10MM", "13MM", "17MM", "19MM"], "CX", 10, 120, (300, 200, 150), 12, 8, False, None, "MIUDEZA"),
    ("FACAO MATO", ["14", "16", "18"], "CX", 12, 450, (500, 250, 150), 8, 8, False, None, "MIUDEZA"),
    ("DISJUNTOR DIN", ["10A", "16A", "20A", "32A"], "CX", 12, 110, (300, 200, 150), 12, 8, False, None, "NOBRE"),
    ("LAMPADA LED BULBO", ["9W", "12W", "15W"], "CX", 50, 45, (330, 220, 150), 12, 8, False, None, "NOBRE"),
    ("BROCA ACO RAPIDO", ["4MM", "6MM", "8MM", "10MM"], "CX", 10, 20, (250, 180, 120), 14, 8, False, None, "NOBRE"),
    ("DISCO DE CORTE", ["115MM", "180MM"], "CX", 25, 80, (300, 200, 150), 12, 8, False, None, "NOBRE"),
    ("PILHA ALCALINA C/2", ["AA", "AAA"], "CX", 48, 50, (250, 180, 120), 14, 8, True, 1460, "NOBRE"),
    ("COLA INSTANTANEA", ["3G", "5G"], "CX", 48, 10, (250, 180, 120), 14, 8, True, 540, "NOBRE"),
    ("OLEO MOTOR 1L", ["15W40", "20W50", "10W30"], "CX", 12, 900, (330, 250, 280), 10, 5, True, 1095, "NOBRE"),
    ("FITA ISOLANTE", ["10M", "20M"], "CX", 40, 60, (250, 180, 120), 14, 8, False, None, "NOBRE"),
    ("TINTA SPRAY 400ML", ["PRETO", "BRANCO", "VERMELHO", "AZUL", "ALUMINIO"], "CX", 12, 300, (330, 250, 220), 10, 6, True, 1095, "QUIMICO"),
    ("TINTA ESMALTE 900ML", ["BRANCO", "PRETO", "CINZA"], "CX", 6, 1100, (300, 200, 200), 12, 6, True, 730, "QUIMICO"),
    ("TINTA PISO 3,6L", ["CINZA", "VERMELHO", "AMARELO"], "CX", 4, 4500, (400, 400, 300), 6, 4, True, 730, "QUIMICO"),
    ("COLA PVC", ["75G", "175G"], "CX", 24, 120, (300, 200, 150), 12, 8, True, 730, "QUIMICO"),
    ("ESPUMA EXPANSIVA 500ML", ["UN"], "CX", 12, 600, (330, 250, 280), 10, 5, True, 540, "QUIMICO"),
    ("INSETICIDA AEROSOL", ["300ML"], "CX", 12, 300, (330, 250, 220), 10, 6, True, 730, "QUIMICO"),
    ("ESCADA ALUMINIO", ["5 DEGRAUS", "7 DEGRAUS"], "FD", 1, 6000, (1600, 500, 150), 2, 8, False, None, "BLOCADO"),
    ("PLASTICO TERMICO", ["2M", "4M"], "FD", 1, 9000, (1000, 300, 300), 3, 4, False, None, "BLOCADO"),
    ("CADEIRA PLASTICA", ["BRANCA", "PRETA"], "FD", 4, 2200, (550, 550, 900), 2, 2, False, None, "BLOCADO"),
    ("TELA GALINHEIRO 50M", ["1,0M", "1,5M"], "FD", 1, 9000, (1100, 300, 300), 3, 4, False, None, "BLOCADO"),
    ("TUBO PVC 6M", ["50MM", "100MM"], "FD", 4, 3000, (1500, 300, 300), 3, 4, False, None, "BLOCADO"),
    ("CORDA TRANCADA (METRO)", ["6MM", "8MM", "10MM", "12MM"], "FD", 1, 9000, (500, 500, 300), 4, 4, False, None, "PESAVEIS"),
    ("CORRENTE GALVANIZADA (METRO)", ["4MM", "6MM"], "FD", 1, 12000, (400, 400, 300), 4, 4, False, None, "PESAVEIS"),
]

BASE_PRODUCTS = list(PRODUCTS)
EXTRA_DEPOT = {}


def build_catalog(capacity, fill=0.85, max_total=12000):
    """Catálogo ampliado na medida do layout: ~fill das faces de apanha de cada depósito.
    capacity: {depósito: nº de faces livres}. Nomes genéricos, 'L01, L02…' no lugar de marca."""
    r = random.Random(77)
    out, depot = [], {}
    n = 2001
    for dep in ("GRANDEZA", "MIUDEZA", "NOBRE", "QUIMICO", "BLOCADO", "PESAVEIS"):
        fams = [f for f in FAMILIES if f[10] == dep]
        target = min(int(capacity.get(dep, 0) * fill), max_total // 6)
        k = 0
        while fams and k < target:
            fam, variants, uom, upc, wg, dims, ti, hi, fefo, life, _ = fams[k % len(fams)]
            v = variants[(k // len(fams)) % len(variants)]
            line = k // (len(fams) * len(variants)) + 1
            sku = f"SKU-{n}"; n += 1
            abc = r.choices("ABC", weights=(2, 3, 5))[0]
            out.append((sku, f"{fam} {v} L{line:02d}", uom, upc, wg, dims, ti, hi, abc, fefo, life))
            depot[sku] = dep
            k += 1
    return out, depot


# SKUs que só podem ficar na zona segregada de químicos/inflamáveis
CHEMICAL_SKUS = {"SKU-1011", "SKU-1013"}
# SKUs pequenos de alto giro que também ganham canal no flowrack
FLOWRACK_SKUS = {"SKU-1005", "SKU-1009", "SKU-1015", "SKU-1014", "SKU-1008"}

USERS = [
    # (badge, nome, papel, pin)
    ("CRACHA-0001", "Administrador Demo",  "ADMIN",       "0000"),
    ("CRACHA-0100", "Coordenadora Ana",    "COORDINATOR", "9999"),
    ("CRACHA-0101", "Coordenador Bruno",   "COORDINATOR", "9999"),
    ("CRACHA-0200", "Conferente Carlos",   "AUDITOR",     "1234"),
    ("CRACHA-0300", "Recebedor Diego",     "RECEIVER",    "1234"),
    ("CRACHA-0301", "Recebedora Elisa",    "RECEIVER",    "1234"),
    ("CRACHA-0400", "Operador Fabio",      "FORKLIFT",    "1234"),
    ("CRACHA-0401", "Operadora Gabi",      "FORKLIFT",    "1234"),
    ("CRACHA-0500", "Separador Hugo",      "PICKER",      "1234"),
    ("CRACHA-0501", "Separadora Iara",     "PICKER",      "1234"),
    ("CRACHA-0502", "Separador Joao",      "PICKER",      "1234"),
    ("CRACHA-0503", "Separadora Karla",    "PICKER",      "1234"),
    ("CRACHA-0504", "Separador Luan",      "PICKER",      "1234"),
    ("CRACHA-0505", "Separadora Marta",    "PICKER",      "1234"),
    ("CRACHA-0600", "Conferente Nilo",     "PACKER",      "1234"),
    ("CRACHA-0601", "Conferente Olga",     "PACKER",      "1234"),
    ("CRACHA-0602", "Conferente Paulo",    "PACKER",      "1234"),
    # equipe ampliada para o simulador de turno (nomes fictícios)
    ("CRACHA-0402", "Operador Quirino",    "FORKLIFT",    "1234"),
    ("CRACHA-0506", "Separador Rafael",    "PICKER",      "1234"),
    ("CRACHA-0507", "Separadora Sara",     "PICKER",      "1234"),
    ("CRACHA-0508", "Separador Tiago",     "PICKER",      "1234"),
    ("CRACHA-0509", "Separadora Ursula",   "PICKER",      "1234"),
    ("CRACHA-0510", "Separador Vitor",     "PICKER",      "1234"),
    ("CRACHA-0511", "Separadora Wanda",    "PICKER",      "1234"),
    # separadores da Grandeza, de paleteira (nomes fictícios)
    ("CRACHA-0512", "Separador Breno",     "PICKER",      "1234"),
    ("CRACHA-0513", "Separadora Cintia",   "PICKER",      "1234"),
    ("CRACHA-0514", "Separador Davi",      "PICKER",      "1234"),
    ("CRACHA-0515", "Separadora Edna",     "PICKER",      "1234"),
    ("CRACHA-0516", "Separador Fabricio",  "PICKER",      "1234"),
    ("CRACHA-0517", "Separadora Gilda",    "PICKER",      "1234"),
    ("CRACHA-0603", "Conferente Xavier",   "PACKER",      "1234"),
    # equipe de carregamento: 1 cantador na porta do caminhão, 3 auxiliares levando do box até a esteira de roletes,
    # 2 arrumadores dentro do caminhão
    ("CRACHA-0700", "Auxiliar Yago",       "PACKER",      "1234"),
    ("CRACHA-0701", "Auxiliar Zeca",       "PACKER",      "1234"),
    ("CRACHA-0702", "Auxiliar Alana",      "PACKER",      "1234"),
    ("CRACHA-0703", "Cantador Bento",      "PACKER",      "1234"),
    ("CRACHA-0704", "Arrumador Celso",     "PACKER",      "1234"),
    ("CRACHA-0705", "Arrumadora Dina",     "PACKER",      "1234"),
    # reposição como no CD: jets levam o palete do chão até a apanha; repositor abastece o flowrack
    ("CRACHA-0800", "Jet Bruno",           "JET",         "1234"),
    ("CRACHA-0801", "Jet Caio",            "JET",         "1234"),
    ("CRACHA-0802", "Jetão Dario",         "JET",         "1234"),
    ("CRACHA-0900", "Repositor Edson",     "REPLENISHER", "1234"),
    ("CRACHA-0901", "Repositora Fatima",   "REPLENISHER", "1234"),
]
# separadores fixos no flowrack, cerca de 3 letras cada (só no layout real)
LETRAS = {"CRACHA-0503": "A,B,C", "CRACHA-0504": "D,E,F", "CRACHA-0505": "G,H"}
# equipamento de cada operador (as 3 empilhadeiras e os 3 jets são laranja; o jetão leva 2 paletes)
EQUIPMENT = {"CRACHA-0400": "EMPILHADEIRA", "CRACHA-0401": "EMPILHADEIRA", "CRACHA-0402": "EMPILHADEIRA",
             "CRACHA-0800": "JET", "CRACHA-0801": "JET", "CRACHA-0802": "JETAO",
             # separador de paleteira pega primeiro os mapas da Grandeza/Blocado; o de carrinho, os da Miudeza
             **{f"CRACHA-{n:04d}": "PALETEIRA" for n in range(512, 518)},
             "CRACHA-0700": "AUXILIAR", "CRACHA-0701": "AUXILIAR", "CRACHA-0702": "AUXILIAR",
             "CRACHA-0703": "CANTADOR", "CRACHA-0704": "ARRUMADOR", "CRACHA-0705": "ARRUMADOR",
             **{f"CRACHA-0{n}": "CARRINHO" for n in (500, 501, 502, 506, 507, 508, 509, 510, 511)}}

CUSTOMERS = [
    ("CLI-10001", "MERCADINHO BOA ESPERANCA"),
    ("CLI-10002", "SUPERMERCADO SAO JORGE"),
    ("CLI-10003", "ATACADINHO DO CENTRO"),
    ("CLI-10004", "MERCEARIA DOIS IRMAOS"),
    ("CLI-10005", "SUPERMERCADO NOVA ERA"),
    ("CLI-10006", "MINIMERCADO PRIMAVERA"),
    ("CLI-10007", "EMPORIO SANTA RITA"),
    ("CLI-10008", "MERCADO POPULAR VITORIA"),
]

LOADS = [
    # (numero, rota, doca, partida em horas a partir de agora, clientes)
    ("CARGA-240101", "ROTA 101 - RECONCAVO",  10, 3, ["CLI-10001", "CLI-10002", "CLI-10003", "CLI-10004"]),
    ("CARGA-240102", "ROTA 205 - SERTAO",     11, 5, ["CLI-10005", "CLI-10006", "CLI-10007", "CLI-10008"]),
]


def aisle_list(spec):
    if isinstance(spec, dict):
        return list(range(spec["from"], spec["to"] + 1))
    return list(spec)


SPLIT_POSITIONS = {"INTEIRA": 1, "MEIA": 2, "TERCO": 3}


def in_range(spec, v):
    if spec is None:
        return True
    if isinstance(spec, dict):
        return spec["from"] <= v <= spec["to"]
    return v in spec


def picking_split(rk, aisle, bay, blk=None):
    """Quantas posições de apanha o prédio tem no nível de picking."""
    ps = rk.get("picking_split")
    if not ps:
        return rk["positions_per_level"]
    for r in ps.get("rules", []):
        if in_range(r.get("aisles"), aisle) and in_range(r.get("bays"), bay):
            return SPLIT_POSITIONS[r["split"]]
    mix = (blk or {}).get("simulated_mix") or ps.get("simulated_mix") or {"INTEIRA": 1}
    # sorteio determinístico por prédio (não depende da ordem de geração)
    x = random.Random(f"{aisle}-{bay}").random()
    acc = 0.0
    for kind, w in mix.items():
        acc += w
        if x < acc:
            return SPLIT_POSITIONS[kind]
    return 1


REAL_SIT = {}
REAL_OCC = set()      # pulmões que a planilha diz estarem ocupados
STORAGE = {}          # endereço -> tipo de armazenagem (inflamável, forro, manutenção)


DEP_CODE = {"GRANDEZA": "01", "MIUDEZA": "02", "BLOCADO": "03", "PESAVEIS": "04", "NOBRE": "05", "NOBRE_GRANDEZA": "06"}


def build_real_locations(layout, real):
    """Endereços reais (relatório do ERP) no formato do WMS da empresa: DEP.RUA.PREDIO.NIVEL.APTO
    (ex.: 01.024.84.1.1). Apanha no nível 1 exatamente como na planilha — o mesmo endereço físico
    pode existir em dois depósitos. Pulmão do nível 2 ao 6 com 2 aptos por nível (estimado até
    chegar a lista real). Flowrack com os canais reais (05.A1.100.0.0)."""
    rk = layout["rack"]
    pp = rk.get("pulmao_aptos", 2)
    ignore = {f"{a:02d}" for a in layout.get("enderecos_ignorar_ruas", [])}
    first_of = {}
    for blk in layout["rack_blocks"]:
        for a in aisle_list(blk["aisles"]):
            first_of[f"{a:02d}"] = blk.get("bay_first_number", rk["bay_first_number"])
    locs, seen, seq = [], set(), 0
    REAL_SIT.clear(); REAL_OCC.clear(); STORAGE.clear()
    pul = real.get("pulmao", {}).get("ruas", {})
    ruas = [r for r in sorted(real["ruas"]) if r not in ignore and r in first_of]
    # Blocado: lados sem porta-paletes (palete no chão) não têm pulmão
    no_chao = {f"{int(k):02d}": set(v) for k, v in layout.get("blocado_chao", {}).items() if not k.startswith("$")}

    def pulmao_real(rua, b, gap):
        """Pulmão da planilha: os ocupados como estão; os vazios do prédio completados
        (níveis até o máximo da rua, 2 aptos), com o depósito e o tipo do lado/prédio."""
        pr = pul[rua]
        occ = {(e[1], e[2]): e for e in pr["ocupados"] if e[0] == b}
        lado = pr["deposito_lado"]["impar" if b % 2 else "par"]
        tipos = Counter(e[4] for e in pr["ocupados"] if e[0] == b) or Counter(e[4] for e in pr["ocupados"])
        tipo_padrao = tipos.most_common(1)[0][0] if tipos else "NORMAL"
        if tipo_padrao == "MANUTENCAO":
            tipo_padrao = "NORMAL"
        lv0 = min([k[0] for k in occ] or [gap or 2]) if gap else 2
        dep_code = {v: k for k, v in DEP_CODE.items()}
        for lv in range(lv0, pr["nivel_max"] + 1):
            for ap in range(1, pp + 1):
                e = occ.get((lv, ap))
                dcode = e[3] if e else lado
                code = f"{dcode}.{int(rua):03d}.{b}.{lv}.{ap}"
                if code in seen:
                    continue
                seen.add(code)
                locs.append((code, "BULK_STORAGE", dep_code.get(dcode, "GRANDEZA"), rua, str(b), f"{lv:02d}", f"{ap:02d}", 0, False))
                STORAGE[code] = e[4] if e else tipo_padrao
                if e:
                    REAL_OCC.add(code)

    def pulmao(dep, rua, b, lv0):
        if ("impar" if b % 2 else "par") in no_chao.get(rua, ()):
            return
        if pul:                                 # planilha de pulmões carregada: usa a real
            if rua in pul:
                pulmao_real(rua, b, lv0 if lv0 > 2 else None)
            return
        for lv in range(lv0, rk["levels"] + 1):
            for ap in range(1, pp + 1):
                code = f"{DEP_CODE[dep]}.{int(rua):03d}.{b}.{lv}.{ap}"
                if code not in seen:
                    seen.add(code)
                    locs.append((code, "BULK_STORAGE", dep, rua, str(b), f"{lv:02d}", f"{ap:02d}", 0, False))

    def chao(dep, rua, b):
        # tag no chão, no pé do prédio: onde a empilhadeira deixa o palete e o jet busca (nível 0)
        code = f"{DEP_CODE[dep]}.{int(rua):03d}.{b}.0.0"
        if code not in seen:
            seen.add(code)
            locs.append((code, "TRANSIT", dep, rua, str(b), "00", "00", 0, False))

    for idx, rua in enumerate(ruas):
        por_predio = {}
        for bay, end, dep, uso, sit in real["ruas"][rua]["enderecos"]:
            parts = end.split(".")
            code = f"{DEP_CODE[dep]}.{end}"
            if bay < first_of[rua] or parts[2] != "1" or code in seen:
                continue
            seen.add(code)
            por_predio.setdefault(bay, []).append((code, dep, uso, int(parts[3])))
            REAL_SIT[code] = sit
        # ruas transversais: prédio sem apanha (passagem), mas com pulmão do nível N para cima
        gap_pulmao = {}
        for t in layout.get("transversais", []):
            if int(rua) in aisle_list(t["ruas"]):
                for b in range(t["predios"][0], t["predios"][1] + 1):
                    if b not in por_predio:
                        gap_pulmao[b] = t.get("pulmao_a_partir_do_nivel", 3)
        bays = sorted(set(por_predio) | set(gap_pulmao))
        order = bays if idx % 2 == 0 else list(reversed(bays))
        for b in order:
            if b in gap_pulmao:
                pulmao(real["ruas"][rua]["deposito_principal"], rua, b, gap_pulmao[b])
                chao(real["ruas"][rua]["deposito_principal"], rua, b)
                continue
            items = por_predio[b]
            # posição física pelo apto: o mesmo apto em dois depósitos ocupa o mesmo lugar
            slot = {ap: k for k, ap in enumerate(sorted({x[3] for x in items}), start=1)}
            for code, dep, uso, ap in items:
                seq += 10
                pick = uso == "APANHA" and REAL_SIT[code] not in ("BLOQUEADO", "INATIVO")
                usage = "PICKING" if uso == "APANHA" else "BULK_STORAGE"
                locs.append((code, usage, dep, rua, str(b), "01", f"{slot[ap]:02d}", seq if pick else 0, pick))
            dom = max({x[1] for x in items}, key=lambda d: sum(1 for x in items if x[1] == d))
            pulmao(dom, rua, b, 2)
            chao(dom, rua, b)
    fr, rf = layout["flow_rack"], real["flowrack"]
    pulm = rf.get("pulmao", {})
    # pontos de entrada do flowrack (M): dois por andar, onde o repositor pega o palete
    for floor in rf["andares"]:
        for letter in fr.get("pontos_entrada", ["A", "H"]):
            locs.append((f"05.{letter}{floor}.100.10.10", "TRANSIT", fr["zone"], letter, "0", f"{floor:02d}", "00", 0, False))
    for floor in rf["andares"]:
        for letter in rf["corredores"]:
            # canais de apanha e pulmão (meio palete nas pontas dos módulos) na ordem física da numeração
            items = [(ch, True) for ch in rf["canais"][letter].get(str(floor), [])]
            items += [(ch, False) for ch in pulm.get(letter, {}).get(str(floor), [])]
            for i, (ch, pick) in enumerate(sorted(items), start=1):
                seq += 10
                code = f"05.{letter}{floor}{'' if pick else 'D'}.{ch}.0.0"
                locs.append((code, "FLOW_RACK", fr["zone"], letter, str(i), f"{floor:02d}", "01", seq if pick else 0, pick))
    return locs


def build_locations(layout):
    """Retorna [(barcode, usage, zone, aisle, bay, level, pos, pick_seq, pickable)]."""
    if layout.get("enderecos"):
        real = json.load(open(Path(layout["_path"]).parent / layout["enderecos"], encoding="utf-8"))
        return build_real_locations(layout, real) + build_common_locations(layout)
    rk = layout["rack"]
    locs = []
    blocks = []
    for blk in layout["rack_blocks"]:
        for a in aisle_list(blk["aisles"]):
            blocks.append((a, blk))
    blocks.sort(key=lambda t: t[0])
    seq = 0
    for idx, (a, blk) in enumerate(blocks):
        zone, prefix = blk["zone"], blk.get("prefix", blk["zone"])
        first = blk.get("bay_first_number", rk["bay_first_number"])
        bays = list(range(first, first + blk.get("bays_per_aisle", rk["bays_per_aisle"])))
        # S-Shape: ruas alternam o sentido; ímpar (esquerda) e par (direita) do mesmo
        # trecho são visitados juntos porque ficam frente a frente no corredor.
        order = bays if idx % 2 == 0 else list(reversed(bays))
        for b in order:
            for lv in range(1, rk["levels"] + 1):
                n_pos = picking_split(rk, a, b, blk) if lv in rk["picking_levels"] else rk["positions_per_level"]
                for p in range(1, n_pos + 1):
                    seq += 10
                    code = f"{prefix}-{a:02d}-{b:03d}-{lv:02d}-{p:02d}" if b > 99 else f"{prefix}-{a:02d}-{b:02d}-{lv:02d}-{p:02d}"
                    picking = lv in rk["picking_levels"]
                    usage = "PICKING" if picking else "BULK_STORAGE"
                    locs.append((code, usage, zone, f"{a:02d}", f"{b}", f"{lv:02d}", f"{p:02d}", seq, picking))
    fr = layout["flow_rack"]
    for floor in range(1, fr["floors"] + 1):
        for letter in fr["corridors"]:
            for ch in range(1, fr["channels_per_corridor"] + 1):
                seq += 10
                code = f"{fr.get('prefix', fr['zone'])}-{floor}-{letter}-{ch:03d}"
                locs.append((code, "FLOW_RACK", fr["zone"], letter, f"{ch}", f"{floor:02d}", "01", seq, True))
    return locs + build_common_locations(layout)


def build_common_locations(layout):
    locs = []
    bl = layout["blocado"]
    for r in (aisle_list(bl["aisles"]) if "aisles" in bl else range(1, bl["ruas"] + 1)):
        for d in range(1, bl["positions_per_rua"] + 1):
            code = f"{bl.get('prefix', 'B')}-{r:02d}-{d:03d}"
            locs.append((code, "BULK_STORAGE", bl["zone"], f"{r:02d}", f"{d}", "01", "01", 0, False))
    dk = layout["docks"]
    for i in range(1, dk["receiving"] + 1):
        locs.append((f"{dk.get('receiving_prefix', 'DOCA-REC')}-{i:02d}", "RECEIVING_DOCK", "DOCA", None, None, None, None, 0, False))
    for i in range(1, dk["shipping"] + 1):
        locs.append((f"{dk.get('shipping_prefix', 'DOCA-EXP')}-{i:02d}", "SHIPPING_DOCK", "EXPEDICAO", None, None, None, None, 0, False))
    for ar in layout["areas"]:
        if ar.get("count"):
            for i in range(1, ar["count"] + 1):
                locs.append((f"{ar['code']}-{i:02d}", ar["usage"], ar["code"], None, None, None, None, 0, False))
        else:
            locs.append((ar["code"], ar["usage"], "AREA", None, None, None, None, 0, False))
    return locs


# ---------------------------------------------------------------------------
# Catálogo REAL (opcional): relatório de apanhas do ERP (CSV) e planilha de pulmões (xlsx)
# colocados na pasta dados/ na hora de montar o CD. Os arquivos NÃO fazem parte do projeto
# (cada um envia os seus no Colab). Sem eles, o CD é montado com o catálogo fictício.
# ---------------------------------------------------------------------------
DADOS = Path(__file__).resolve().parents[2] / "dados"
PESO_DEP = {"GRANDEZA": 2500, "MIUDEZA": 300, "NOBRE": 150, "BLOCADO": 8000, "PESAVEIS": 9000, "NOBRE_GRANDEZA": 4000}
CAIXA_DEP = {"GRANDEZA": ((500, 400, 300), 6, 5), "MIUDEZA": ((400, 300, 250), 8, 6), "NOBRE": ((300, 200, 150), 12, 8),
             "BLOCADO": ((1000, 400, 300), 3, 4), "PESAVEIS": ((500, 500, 300), 4, 4), "NOBRE_GRANDEZA": ((400, 400, 300), 6, 4)}
VALIDADE = ("TINTA", "COLA", "OLEO", "SOLVENTE", "THINNER", "AEROSOL", "SPRAY", "VERNIZ", "SELANTE", "ADESIVO",
            "INSETICIDA", "PILHA", "MASSA", "TEXTURA", "IMPERMEAB", "GRAXA", "ESMALTE", "PRIMER", "SILICONE", "LUBRIF")


def _arquivo(*padroes):
    if not DADOS.is_dir():
        return None
    for pad in padroes:
        achou = sorted(DADOS.glob(pad))
        if achou:
            return achou[0]
    return None


def _data(v):
    """Validade da planilha: data do Excel, dd/mm/aaaa ou aaaa-mm-dd. Devolve 'aaaa-mm-dd' ou None."""
    import datetime as _dt
    if v in (None, "", "-"):
        return None
    if isinstance(v, (_dt.date, _dt.datetime)):
        return v.strftime("%Y-%m-%d")
    t = str(v).strip()
    for f in ("%d/%m/%Y", "%Y-%m-%d", "%d/%m/%y", "%d-%m-%Y"):
        try:
            return _dt.datetime.strptime(t[:10], f).strftime("%Y-%m-%d")
        except ValueError:
            pass
    return None


def _num(txt):
    m = re.search(r"\d+", txt or "")
    return int(m.group()) if m else 1


def carregar_catalogo_real(locs):
    """Devolve {'products': [...], 'face': {sku: endereço}, 'pulmao': {endereço: sku}, 'zona': {sku: depósito}}
    ou None quando o relatório de apanhas não foi enviado."""
    csv_path = _arquivo("apanhas*.csv", "apanhas*.CSV") or next(
        (f for f in sorted(DADOS.glob("*.[cC][sS][vV]")) if not f.name.lower().startswith("expedicao")), None) if DADOS.is_dir() else None
    if not csv_path:
        return None
    import csv as _csv
    raw = csv_path.read_bytes()
    try:
        txt = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        txt = raw.decode("latin-1")
    # o ERP também trata como apanha o meio palete nas pontas do flowrack (canais "D")
    zona_loc = {l[0]: l[2] for l in locs if (l[1] == "PICKING" and l[8]) or l[1] == "FLOW_RACK"}
    info, face, fora, tamanho = {}, {}, Counter(), {}
    for r in _csv.DictReader(txt.splitlines(), delimiter=";"):
        sku = (r.get("SEQPRODUTO") or "").strip()
        if (r.get("TIPEND") or "").strip() == "AP":
            code = f"{r['CODDEPOSITO'].strip()}.{r['ENDERECO'].strip()}"
            if code in zona_loc and code not in tamanho:      # tamanho da apanha (vale também para apanha vazia)
                tip = (r.get("TIP_ENDERECO") or "").strip()
                m = re.search(r"(\d+(?:,\d+)?)\s*M", tip.upper())
                nome = tip.split("=")[0].strip().upper() or None
                tamanho[code] = (nome[:40] if nome else None, round(float(m.group(1).replace(",", ".")) * 1e6) if m else None)
        if (r.get("TIPEND") or "").strip() != "AP" or not sku:
            continue
        code = f"{r['CODDEPOSITO'].strip()}.{r['ENDERECO'].strip()}"
        if code not in zona_loc:
            fora["apanha fora do mapa (mezanino, box, bloqueada)"] += 1
            continue
        if sku in face:
            fora["produto com mais de uma apanha"] += 1
            continue
        face[sku] = code
        emb = (r.get("EMB_COMPRA") or "").split()
        info[sku] = ((r.get("DESCCOMPLETA") or sku).strip()[:120], emb[0] if emb else "CX", _num(r.get("EMB_COMPRA")), zona_loc[code])
    pulmao, novos, pulmao_info = {}, [], {}
    xlsx = _arquivo("*.xlsx")
    if xlsx:
        import openpyxl
        ws = openpyxl.load_workbook(xlsx, read_only=True).worksheets[0]
        rows = ws.iter_rows(values_only=True)
        head = [str(h or "") for h in next(rows)]
        i_sku = next(i for i, h in enumerate(head) if "seqproduto" in h.lower().replace(" ", ""))
        i_desc = next(i for i, h in enumerate(head) if "descri" in h.lower())
        i_end = next(i for i, h in enumerate(head) if "ndereço" in h or "ENDERECO" in h.upper())
        # colunas opcionais: com elas o pulmão fica igual ao físico (quantidade, lote, validade, etiqueta do palete)
        def col(*chaves):
            return next((i for i, h in enumerate(head) if any(k in h.lower() for k in chaves)), None)
        i_qtd, i_lote, i_val, i_lpn = col("quant", "qtd", "saldo"), col("lote"), col("valid", "vencim"), col("lpn", "etiqueta", "palete")
        bulk = {l[0]: l[2] for l in locs if l[1] == "BULK_STORAGE"}
        existe = {l[0] for l in locs}
        rua_txt = {}                      # (depósito, rua) -> como a rua aparece no mapa
        for l in locs:
            p_ = l[0].split(".")
            if len(p_) == 5 and p_[1].isdigit():
                rua_txt.setdefault((p_[0], int(p_[1])), (l[2], l[3]))
        for r in rows:
            sku, end = str(r[i_sku] or "").strip(), str(r[i_end] or "").strip()
            if not sku or sku == "-" or end in pulmao:
                continue
            if end not in bulk:
                # pulmão da planilha que o mapa ainda não tinha (ex.: prédios do fundo, só nos níveis altos)
                p_ = end.split(".")
                if end in existe or len(p_) != 5 or not all(x.isdigit() for x in p_[1:]) or (p_[0], int(p_[1])) not in rua_txt:
                    fora["pulmão fora do mapa (mezanino ou rua sem estrutura)"] += 1
                    continue
                zona, rua = rua_txt[(p_[0], int(p_[1]))]
                novos.append((end, "BULK_STORAGE", zona, rua, str(int(p_[2])), f"{int(p_[3]):02d}", f"{int(p_[4]):02d}", 0, False))
                bulk[end] = zona
                existe.add(end)
            pulmao[end] = sku
            extra = [_num(str(r[i_qtd])) if i_qtd is not None and r[i_qtd] not in (None, "", "-") else None,
                     str(r[i_lote]).strip() if i_lote is not None and r[i_lote] not in (None, "", "-") else None,
                     _data(r[i_val]) if i_val is not None else None,
                     str(r[i_lpn]).strip() if i_lpn is not None and r[i_lpn] not in (None, "", "-") else None]
            if any(extra):
                pulmao_info[end] = extra
            d = str(r[i_desc] or "").strip()
            if d and d != "-" and (sku not in info or info[sku][0] == f"PRODUTO {sku}"):
                info[sku] = (d[:120], "CX", 1, bulk[end])
            elif sku not in info:         # a planilha não trouxe a descrição: fica só o código
                info[sku] = (f"PRODUTO {sku}", "CX", 1, bulk[end])
        pulmao = {e: s for e, s in pulmao.items() if s in info}
    r = random.Random(41)
    products, zona = [], {}
    for sku in sorted(info, key=lambda s: int(s) if s.isdigit() else 0):
        desc, unid, upc, dep = info[sku]
        dims, ti, hi = CAIXA_DEP.get(dep, CAIXA_DEP["GRANDEZA"])
        fefo = any(k in desc.upper() for k in VALIDADE)
        abc = r.choices("ABC", weights=(2, 3, 5))[0]
        products.append((sku, desc, "FD" if unid in ("FD", "BD", "SC") else "CX", max(1, upc), PESO_DEP.get(dep, 1000),
                         dims, ti, hi, abc, fefo, 730 if fefo else None))
        zona[sku] = dep
    print(f"-- Catálogo real: {len(face)} apanhas com produto, {len(pulmao)} pulmões com produto, "
          f"{len(products)} produtos, {len(novos)} pulmões novos no mapa (fora: {dict(fora)})", file=sys.stderr)
    if pulmao_info:
        print(f"-- Pulmões com saldo/lote/validade da planilha: {len(pulmao_info)}", file=sys.stderr)
    return {"products": products, "face": face, "pulmao": pulmao, "zona": zona, "novos": novos, "tamanho": tamanho,
            "pulmao_info": pulmao_info}


def main(path):
    layout = json.load(open(path, encoding="utf-8"))
    layout["_path"] = path
    wh = layout["warehouse"]
    out = []
    w = out.append

    w("-- ============================================================================")
    w("-- seed_dev.sql — GERADO por db/scripts/gen_seed.py. NÃO EDITAR À MÃO.")
    w(f"-- Layout: {path}")
    w("-- Todos os dados são FICTÍCIOS (ambiente de demonstração).")
    w("-- ============================================================================")
    w("BEGIN;")
    w("CREATE EXTENSION IF NOT EXISTS pgcrypto;")
    w("")
    w(f"INSERT INTO warehouses (code, name) VALUES ({q(wh['code'])}, {q(wh['name'])});")
    w("")
    w("-- Locais virtuais (contrapartidas do Kardex; nunca têm saldo físico)")
    w("INSERT INTO locations (warehouse_id, barcode, usage, zone) VALUES")
    w("  (NULL, 'VIRT-FORNECEDOR', 'SUPPLIER', 'VIRTUAL'),")
    w("  (NULL, 'VIRT-CLIENTE', 'CUSTOMER', 'VIRTUAL'),")
    w("  (NULL, 'VIRT-PERDA-INVENTARIO', 'INVENTORY_LOSS', 'VIRTUAL'),")
    w("  (NULL, 'VIRT-SUCATA', 'SCRAP', 'VIRTUAL');")
    w("")

    locs = build_locations(layout)
    REAL = carregar_catalogo_real(locs) if REAL_SIT else None
    if REAL:   # canal de flowrack que o ERP usa como apanha passa a ser separável
        faces_reais = set(REAL["face"].values())
        locs = [l[:7] + (l[7] or (locs[i - 1][7] + 5 if i else 5), True) if l[0] in faces_reais and not l[8] else l
                for i, l in enumerate(locs)]
        if REAL["pulmao"]:   # a planilha de pulmões manda: ocupado = tem produto; "-" = vazio
            locs = locs + REAL["novos"]
            for e in REAL["novos"]:
                STORAGE.setdefault(e[0], "NORMAL")
            REAL_OCC.clear()
            REAL_OCC.update(REAL["pulmao"])

    # Catálogo na medida do layout (faces de apanha por depósito)
    global PRODUCTS, EXTRA_DEPOT, CHEMICAL_SKUS, FLOWRACK_SKUS
    chem_z = next((b["zone"] for b in layout["rack_blocks"] if b.get("segregation")), None)
    cap = {}
    for l in locs:
        if REAL_SIT and l[1] == "PICKING" and REAL_SIT.get(l[0]) != "OCUPADO":
            continue
        if l[1] == "PICKING":
            key = "QUIMICO" if l[2] == chem_z else l[2]
            cap[key] = cap.get(key, 0) + 1
        elif l[1] == "FLOW_RACK" and l[8]:
            cap["NOBRE"] = cap.get("NOBRE", 0) + 1
    base_need = {"QUIMICO": 2, "MIUDEZA": 6, "GRANDEZA": 7}
    cap = {k: max(0, v - base_need.get(k, 0)) for k, v in cap.items()}
    cap["NOBRE"] = cap.get("NOBRE", 0) // 2  # no flowrack, ~2 canais por SKU
    extra, EXTRA_DEPOT = build_catalog(cap, fill=float(layout.get("seed", {}).get("catalog_fill", 0.85)))
    PRODUCTS = BASE_PRODUCTS + extra
    CHEMICAL_SKUS = {"SKU-1011", "SKU-1013"} | {k for k, v in EXTRA_DEPOT.items() if v == "QUIMICO"}
    FLOWRACK_SKUS = {"SKU-1005", "SKU-1009", "SKU-1015", "SKU-1014", "SKU-1008"} | {k for k, v in EXTRA_DEPOT.items() if v == "NOBRE"}
    if REAL:                       # catálogo real: cada produto na apanha que o ERP informa
        PRODUCTS = REAL["products"]
        CHEMICAL_SKUS = {k for k, v in REAL["zona"].items() if v == chem_z} if chem_z else set()
        FLOWRACK_SKUS = set()
    w(f"-- {len(locs)} endereços físicos (sequência S-Shape + dígito verificador)")
    rows = []
    for (code, usage, zone, a, b, lv, p, seq, pick) in locs:
        rows.append(
            f"  ((SELECT id FROM warehouses WHERE code={q(wh['code'])} LIMIT 1), {q(code)}, {q(usage)}, {q(zone)}, "
            f"{q(a) if a else 'NULL'}, {q(b) if b else 'NULL'}, {q(lv) if lv else 'NULL'}, {q(p) if p else 'NULL'}, "
            f"{seq}, {'TRUE' if pick else 'FALSE'}, {q(loc_check_digit(code))})"
        )
    # em lotes de 2.000 linhas: um INSERT gigante estoura a memória do Postgres em máquinas pequenas
    for i in range(0, len(rows), 2000):
        w("INSERT INTO locations (warehouse_id, barcode, usage, zone, aisle, bay, level, position, pick_sequence, is_pickable, check_digit) VALUES")
        w(",\n".join(rows[i:i + 2000]) + ";")
    # tipo de armazenagem da planilha de pulmões (endereço em manutenção não recebe palete)
    por_tipo = {}
    for code, t in STORAGE.items():
        if t != "NORMAL":
            por_tipo.setdefault(t, []).append(code)
    for t, codes in sorted(por_tipo.items()):
        for i in range(0, len(codes), 2000):
            lista = ",".join(q(c) for c in codes[i:i + 2000])
            extra = ", is_putaway_allowed = FALSE" if t == "MANUTENCAO" else ""
            w(f"UPDATE locations SET storage_class = {q(t)}{extra} WHERE barcode IN ({lista});")
    if REAL and REAL.get("tamanho"):   # tamanho e volume de cada apanha, do relatório do ERP (usado pelo slotting)
        itens = [(c, n, v) for c, (n, v) in sorted(REAL["tamanho"].items()) if n or v]
        for i in range(0, len(itens), 2000):
            vals = ",".join(f"({q(c)},{q(n) if n else 'NULL'},{v if v else 'NULL'})" for c, n, v in itens[i:i + 2000])
            w(f"UPDATE locations l SET pick_size = t.n, max_volume_cm3 = t.v::bigint FROM (VALUES {vals}) AS t(c, n, v) WHERE l.barcode = t.c;")
    w("")

    w("-- Produtos + norma logística (UN e caixa/fardo com DUN-14)")
    for i, (sku, desc, cx, upc, wg, (cl, cw, ch), ti, hi, abc, fefo, life) in enumerate(PRODUCTS, start=1):
        ean = ean13(1000 + i)
        dun = dun14(ean)
        tracking = "LOT" if fefo else "NONE"
        policy = "FEFO" if fefo else "FIFO"
        w(f"INSERT INTO products (sku, description, tracking, removal_policy, abc_class, shelf_life_days, min_shelf_life_outbound_days) "
          f"VALUES ({q(sku)}, {q(desc)}, {q(tracking)}, {q(policy)}, {q(abc)}, {life if life else 'NULL'}, {30 if fefo else 0});")
        w(f"INSERT INTO product_packaging (product_id, uom_code, barcode, base_qty, gross_weight_g, net_weight_g, is_pickable_unit) "
          f"VALUES ((SELECT id FROM products WHERE sku={q(sku)}), 'UN', {q(ean)}, 1, {wg}, {int(wg*0.95)}, TRUE);")
        w(f"INSERT INTO product_packaging (product_id, uom_code, barcode, base_qty, length_mm, width_mm, height_mm, gross_weight_g, net_weight_g, ti_cases_per_layer, hi_layers_per_pallet, is_pickable_unit) "
          f"VALUES ((SELECT id FROM products WHERE sku={q(sku)}), {q(cx)}, {q(dun)}, {upc}, {cl}, {cw}, {ch}, {wg*upc + 300}, {wg*upc}, {ti}, {hi}, TRUE);")
    w("")

    # Lotes para itens FEFO (2 lotes por item, validades diferentes)
    today = date.today()   # validades relativas ao dia em que o banco é montado (alertas de validade fazem sentido)
    w("-- Lotes (somente itens com controle FEFO)")
    lots = {}
    lot_venc, lot_avenc = {}, {}   # lotes antigos: um já vencido e um que vence em até 7 dias
    for (sku, *_rest) in PRODUCTS:
        p = next(x for x in PRODUCTS if x[0] == sku)
        if not p[9]:
            continue
        life = p[10]
        for k in (1, 2):
            ln = f"L{sku[-4:]}{k:02d}"
            fab = today - timedelta(days=RNG.randint(10, 60) + (40 if k == 1 else 0))
            exp = fab + timedelta(days=life)
            lots.setdefault(sku, []).append(ln)
            w(f"INSERT INTO lots (product_id, lot_number, manufacture_date, expiration_date) VALUES "
              f"((SELECT id FROM products WHERE sku={q(sku)}), {q(ln)}, {q(fab)}, {q(exp)});")
        for k, dias, alvo in ((8, -RNG.randint(1, 45), lot_venc), (9, RNG.randint(1, 7), lot_avenc)):
            ln = f"L{sku[-4:]}{k:02d}"
            exp = today + timedelta(days=dias)
            alvo[sku] = ln
            w(f"INSERT INTO lots (product_id, lot_number, manufacture_date, expiration_date) VALUES "
              f"((SELECT id FROM products WHERE sku={q(sku)}), {q(ln)}, {q(exp - timedelta(days=life))}, {q(exp)});")
    w("")

    w("-- Usuários (PIN em bcrypt via pgcrypto; demo: operadores 1234, coordenação 9999, admin 0000)")
    for badge, name, role, pin in USERS:
        eq, lt = EQUIPMENT.get(badge), LETRAS.get(badge) if layout.get("enderecos") else None
        w(f"INSERT INTO users (warehouse_id, badge_code, full_name, pin_hash, role, equipment, letras) VALUES "
          f"((SELECT id FROM warehouses WHERE code={q(wh['code'])}), {q(badge)}, {q(name)}, crypt({q(pin)}, gen_salt('bf', 8)), {q(role)}, "
          f"{q(eq) if eq else 'NULL'}, {q(lt) if lt else 'NULL'});")
    w("")

    # Slotting: químicos na zona Q; demais na zona A, itens A primeiro no caminho S-Shape
    chem_zone = next((b["zone"] for b in layout["rack_blocks"] if b.get("segregation")), None)
    gen_zones = [b["zone"] for b in layout["rack_blocks"] if not b.get("segregation")]
    for l in locs:
        if l[1] == "PICKING" and l[2] not in gen_zones and l[2] not in (chem_zone, layout["flow_rack"]["zone"]):
            gen_zones.append(l[2])
    gen_zones = list(dict.fromkeys(gen_zones))
    small_zone = "MIUDEZA" if "MIUDEZA" in gen_zones else gen_zones[0]
    big_zone = "GRANDEZA" if "GRANDEZA" in gen_zones else gen_zones[-1]
    # Os depósitos têm de ser os da Situação de Carga (o relatório não enxerga outros nomes)
    DEPOSITOS = {"GRANDEZA", "MIUDEZA", "BLOCADO", "PESAVEIS", "NOBRE", "NOBRE_GRANDEZA"}
    stock_zones = {l[2] for l in locs if l[1] in ("PICKING", "BULK_STORAGE", "FLOW_RACK")}
    unknown = stock_zones - DEPOSITOS
    if unknown:
        raise SystemExit(f"Layout com depósito desconhecido: {sorted(unknown)}. Use: {sorted(DEPOSITOS)}")
    occ = lambda l: (0 if REAL_SIT.get(l[0]) == "OCUPADO" else 1) if REAL_SIT else 0
    def rodizio(ls):
        # ocupados primeiro; dentro deles, um endereço de cada rua por vez (nenhuma rua fica sem produto
        # quando o catálogo não cobre todos os ocupados do depósito)
        ls = sorted(ls, key=lambda l: (occ(l), l[7]))
        vez, ordem = {}, {}
        for l in ls:
            k = (occ(l), l[0].split(".")[1] if l[0].count(".") >= 4 else "")
            ordem[l[0]] = vez.get(k, 0); vez[k] = vez.get(k, 0) + 1
        return sorted(ls, key=lambda l: (occ(l), ordem[l[0]], l[7]))
    faces = {z: rodizio([l for l in locs if l[1] == "PICKING" and l[8] and l[2] == z]) for z in [chem_zone] + gen_zones if z}
    flow_zone = layout["flow_rack"]["zone"]
    faces[flow_zone] = sorted([l for l in locs if l[1] == "FLOW_RACK" and l[8]], key=lambda l: l[7])
    def zone_of(p):
        if REAL:
            z = REAL["zona"][p[0]]
            return flow_zone if z == "NOBRE" else z
        # químico -> zona segregada; catálogo ampliado -> depósito declarado;
        # demais: unidade leve (<= 600 g) -> Miudeza; resto -> Grandeza
        if p[0] in CHEMICAL_SKUS and chem_zone:
            return chem_zone
        dep = EXTRA_DEPOT.get(p[0])
        if dep == "NOBRE":
            return flow_zone
        if dep in faces:
            return dep
        return small_zone if p[4] <= 600 else big_zone
    need = {}
    for p in ([] if REAL else PRODUCTS):
        need[zone_of(p)] = need.get(zone_of(p), 0) + 1
    # espaça as faces conforme o tamanho do depósito (visual mais distribuído no 3D)
    step = {z: 1 if REAL_SIT else max(1, min(4, len(faces[z]) // max(1, need.get(z, 1)))) for z in faces}
    used = {z: 0 for z in faces}
    face_of = dict(REAL["face"]) if REAL else {}
    for p in ([] if REAL else sorted(PRODUCTS, key=lambda p: ("ABC".index(p[8]), p[0]))):
        z = zone_of(p)
        if used[z] >= len(faces[z]):
            raise SystemExit(f"Depósito {z} sem faces de apanha suficientes para os produtos.")
        face_of[p[0]] = faces[z][used[z]][0]
        used[z] += step[z]
    flow_faces = [l[0] for l in locs if l[1] == "FLOW_RACK" and l[8]]

    w("-- Regras de picking Min/Max (ressuprimento Pulmão -> Picking)")
    for p in PRODUCTS:
        sku, upc = p[0], p[3]
        if sku not in face_of:
            continue
        w(f"INSERT INTO sku_location_rules (warehouse_id, product_id, location_id, min_qty, max_qty, replenish_multiple) VALUES "
          f"((SELECT id FROM warehouses WHERE code={q(wh['code'])}), (SELECT id FROM products WHERE sku={q(sku)}), "
          f"(SELECT id FROM locations WHERE barcode={q(face_of[sku])}), {upc*4}, {upc*16}, {upc});")
    w("")

    # Saldo inicial pelo motor oficial
    occ = layout.get("seed", {}).get("bulk_occupancy", 0.6)
    bulk_by_zone = {}
    for l in locs:
        if REAL_OCC and l[1] == "BULK_STORAGE" and l[0] not in REAL_OCC:
            continue                       # planilha de pulmões: só os ocupados recebem palete
        if l[1] == "BULK_STORAGE" and REAL_SIT.get(l[0]) not in ("BLOQUEADO", "INATIVO"):
            bulk_by_zone.setdefault(l[2], []).append(l[0])
    if REAL_OCC:
        occ = 1.0
    for v in bulk_by_zone.values():
        RNG.shuffle(v)
    w("-- Saldo inicial: TUDO via fn_execute_stock_move (Kardex e quants nascem conciliados)")
    w("DO $$")
    w("DECLARE")
    w("  v_wh UUID := (SELECT id FROM warehouses WHERE code=" + q(wh['code']) + ");")
    w("  v_sup UUID := (SELECT id FROM locations WHERE barcode='VIRT-FORNECEDOR');")
    w("  v_op UUID := (SELECT id FROM users WHERE badge_code='CRACHA-0001');")
    w("  v_lpn UUID;")
    w("BEGIN")
    weights = {"A": 5, "B": 3, "C": 2}
    gen_pool = [p for p in PRODUCTS if p[0] not in CHEMICAL_SKUS for _ in range(weights[p[8]])]
    chem_pool = [p for p in PRODUCTS if p[0] in CHEMICAL_SKUS]
    # pulmão de cada depósito guarda os produtos do próprio depósito (o Nobre guarda no pulmão da Miudeza)
    zone_pools = {}
    for p in PRODUCTS:
        z = zone_of(p)
        if z == flow_zone:
            z = small_zone
        if z == "PESAVEIS":
            z = big_zone
        zone_pools.setdefault(z, []).extend([p] * weights[p[8]])
    plt = 0

    def lot_expr_for(sku, lot):
        if not lot:
            return "NULL"
        return f"(SELECT l.id FROM lots l JOIN products pr ON pr.id=l.product_id WHERE pr.sku={q(sku)} AND l.lot_number={q(lot)})"

    prod_by_sku = {p[0]: p for p in PRODUCTS}
    for zone, codes in sorted(bulk_by_zone.items()):
        pool = chem_pool if zone == chem_zone else zone_pools.get(zone) or gen_pool
        for code in codes[: int(len(codes) * occ)]:
            if REAL and code in REAL["pulmao"]:
                p = prod_by_sku[REAL["pulmao"][code]]
            else:
                p = RNG.choice(chem_pool if STORAGE.get(code, "").startswith("INFLAMAVEL") and chem_pool else pool)
            if plt and plt % 1500 == 0:   # blocos menores: um DO gigante pesa na memória do banco
                w("END $$;")
                w("DO $$")
                w("DECLARE")
                w("  v_wh UUID := (SELECT id FROM warehouses WHERE code=" + q(wh['code']) + ");")
                w("  v_sup UUID := (SELECT id FROM locations WHERE barcode='VIRT-FORNECEDOR');")
                w("  v_op UUID := (SELECT id FROM users WHERE badge_code='CRACHA-0001');")
                w("  v_lpn UUID;")
                w("BEGIN")
            sku, upc, ti, hi = p[0], p[3], p[6], p[7]
            cases = max(ti, ti * hi - RNG.choice([0, 0, 0, ti, ti * 2]))
            lot = RNG.choice(lots[sku]) if sku in lots else None
            sorte, situ = RNG.random(), None
            real = REAL.get("pulmao_info", {}).get(code) if REAL else None
            qtd = cases * upc
            lpn_code = None
            if real:   # a planilha trouxe o físico: quantidade, lote, validade e etiqueta mandam
                if real[0]:
                    qtd = max(1, int(round(real[0])))
                if real[1]:
                    lot = real[1][:64]
                    w(f"  INSERT INTO lots (product_id, lot_number, expiration_date) VALUES ((SELECT id FROM products WHERE sku={q(sku)}), {q(lot)}, "
                      f"{q(real[2]) + '::date' if real[2] else 'NULL'}) ON CONFLICT (product_id, lot_number) DO NOTHING;")
                if real[2] and real[2] < date.today().isoformat():
                    situ = "EXPIRED"
                if real[3] and real[3] not in LPN_USADO:
                    lpn_code = real[3][:64]
                    LPN_USADO.add(lpn_code)
                sorte = 1.0
            if sku in lots and sorte < 0.02:
                lot, situ = lot_venc[sku], "EXPIRED"       # palete vencido no pulmão (fica fora da reposição)
            elif sku in lots and sorte < 0.045:
                lot = lot_avenc[sku]                         # vence em até 7 dias: o FEFO manda descer primeiro
            elif RNG.random() < 0.008:
                situ = "QC_HOLD"                             # quarentena: bloqueado para separação
            plt += 1
            w(f"  INSERT INTO lpns (warehouse_id, lpn_code, current_location_id, lpn_type, status) VALUES "
              f"(v_wh, {q(lpn_code or f'PLT-{plt:06d}')}, (SELECT id FROM locations WHERE barcode={q(code)}), 'PALLET', 'SEALED') RETURNING id INTO v_lpn;")
            w(f"  PERFORM fn_execute_stock_move(gen_random_uuid(), 'RECEIPT', (SELECT id FROM products WHERE sku={q(sku)}), {lot_expr_for(sku, lot)}, v_lpn, "
              f"v_sup, (SELECT id FROM locations WHERE barcode={q(code)}), 'AVAILABLE', 'AVAILABLE', {qtd}, 'SEED-NFE-0001', 'CARGA_INICIAL', v_op);")
            if situ:
                w(f"  PERFORM fn_execute_stock_move(gen_random_uuid(), 'STATUS_CHANGE', (SELECT id FROM products WHERE sku={q(sku)}), {lot_expr_for(sku, lot)}, v_lpn, "
                  f"(SELECT id FROM locations WHERE barcode={q(code)}), (SELECT id FROM locations WHERE barcode={q(code)}), 'AVAILABLE', {q(situ)}, {qtd}, "
                  f"'SEED-STATUS', {q('VENCIDO' if situ == 'EXPIRED' else 'QUARENTENA')}, v_op);")
    for p in PRODUCTS:
        sku, upc = p[0], p[3]
        if sku not in face_of:
            continue
        lot = lots[sku][0] if sku in lots else None
        w(f"  PERFORM fn_execute_stock_move(gen_random_uuid(), 'RECEIPT', (SELECT id FROM products WHERE sku={q(sku)}), {lot_expr_for(sku, lot)}, NULL, "
          f"v_sup, (SELECT id FROM locations WHERE barcode={q(face_of[sku])}), 'AVAILABLE', 'AVAILABLE', {upc * RNG.randint(6, 14)}, 'SEED-NFE-0001', 'CARGA_INICIAL', v_op);")
    # Canais do flowrack: SKUs pequenos espalhados (7 caixas de profundidade)
    fr_skus = [p for p in PRODUCTS if p[0] in FLOWRACK_SKUS]
    for i, code in enumerate(flow_faces[: max(len(fr_skus), int(len(flow_faces) * 0.5))] if fr_skus else []):
        p = fr_skus[i % len(fr_skus)]
        sku, upc = p[0], p[3]
        lot = lots[sku][0] if sku in lots else None
        w(f"  PERFORM fn_execute_stock_move(gen_random_uuid(), 'RECEIPT', (SELECT id FROM products WHERE sku={q(sku)}), {lot_expr_for(sku, lot)}, NULL, "
          f"v_sup, (SELECT id FROM locations WHERE barcode={q(code)}), 'AVAILABLE', 'AVAILABLE', {upc * RNG.randint(3, 7)}, 'SEED-NFE-0001', 'CARGA_INICIAL', v_op);")
    # 2 caixas avariadas para a demo mostrar status DAMAGED
    dmg = next(p for p in PRODUCTS[9:] + PRODUCTS if p[0] in face_of)
    w(f"  PERFORM fn_execute_stock_move(gen_random_uuid(), 'STATUS_CHANGE', (SELECT id FROM products WHERE sku={q(dmg[0])}), NULL, NULL, "
      f"(SELECT id FROM locations WHERE barcode={q(face_of[dmg[0]])}), (SELECT id FROM locations WHERE barcode={q(face_of[dmg[0]])}), "
      f"'AVAILABLE', 'DAMAGED', {dmg[3]*2}, 'AVARIA-DEMO-01', 'CAIXA_AMASSADA', v_op);")
    w("END $$;")
    w("")
    w("-- Carga inicial: cada palete recebe a data real aproximada de entrada (até ~5 meses; ~6% há mais de 180 dias,")
    w("-- que aparecem no alerta 'parado'). Só a carga inicial é datada assim; depois o Kardex volta a ser somente-inserção.")
    w("ALTER TABLE stock_moves DISABLE TRIGGER trg_stock_moves_no_update;")
    w("UPDATE stock_moves SET executed_at = NOW() - CASE WHEN lpn_id IS NULL THEN make_interval(days => abs(hashtext(id::text)) % 10)")
    w("  WHEN abs(hashtext(lpn_id::text)) % 100 < 6 THEN make_interval(days => 181 + abs(hashtext(lpn_id::text)) % 240)")
    w("  ELSE make_interval(days => 1 + abs(hashtext(lpn_id::text)) % 150) END")
    w(" WHERE reference_doc IN ('SEED-NFE-0001', 'SEED-STATUS');")
    w("ALTER TABLE stock_moves ENABLE TRIGGER trg_stock_moves_no_update;")
    w("")

    pick_pool = [p for p in PRODUCTS if p[0] in face_of]
    w("-- Cargas, pedidos e itens (situação de carga fictícia)")
    ship_prefix = layout["docks"].get("shipping_prefix", "DOCA-EXP")
    for ln, (num, rota, doca_n, hours, clis) in enumerate(LOADS, start=1):
        doca = f"{ship_prefix}-{doca_n:02d}"
        w(f"INSERT INTO shipment_loads (warehouse_id, load_number, route_code, dock_location_id, vehicle_max_weight_g, vehicle_max_volume_cm3, planned_departure_at, vehicle_type) VALUES "
          f"((SELECT id FROM warehouses WHERE code={q(wh['code'])}), {q(num)}, {q(rota)}, (SELECT id FROM locations WHERE barcode={q(doca)}), "
          f"14000000, 48000000000, NOW() + INTERVAL '{hours} hours', {q('TRUCK' if ln == 1 else 'TOCO')});")
        for seq, cli in enumerate(clis, start=1):
            name = dict(CUSTOMERS)[cli]
            ref = f"PED-{num[-6:]}-{seq:02d}"
            w(f"INSERT INTO outbound_orders (warehouse_id, load_id, external_order_ref, customer_code, customer_name, delivery_sequence) VALUES "
              f"((SELECT id FROM warehouses WHERE code={q(wh['code'])}), (SELECT id FROM shipment_loads WHERE load_number={q(num)}), "
              f"{q(ref)}, {q(cli)}, {q(name)}, {seq});")
            for p in RNG.sample(pick_pool, RNG.randint(4, 8)):
                sku, upc = p[0], p[3]
                qty = upc * RNG.randint(1, 6) + (RNG.choice([0, 0, RNG.randint(1, upc - 1)]) if upc > 1 else 0)
                w(f"INSERT INTO outbound_order_lines (order_id, product_id, qty_ordered) VALUES "
                  f"((SELECT id FROM outbound_orders WHERE external_order_ref={q(ref)}), (SELECT id FROM products WHERE sku={q(sku)}), {qty});")
    w("")
    w("COMMIT;")
    print("\n".join(out))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "db/layout/cd-demo.layout.json")
