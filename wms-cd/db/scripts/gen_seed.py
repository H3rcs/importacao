#!/usr/bin/env python3
"""
Gera db/seed_dev.sql a partir do layout (db/layout/*.layout.json).

Tudo aqui é FICTÍCIO: produtos genéricos, clientes inventados, operadores
inventados. O saldo inicial entra pelo motor oficial (fn_execute_stock_move,
SUPPLIER -> endereço), então o Kardex e os quants nascem conciliados.

Uso:  python3 -I db/scripts/gen_seed.py db/layout/cd-demo.layout.json > db/seed_dev.sql
"""
import json
import random
import sys
from datetime import date, timedelta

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
# Catálogo fictício (atacado alimentar / higiene / limpeza)
# (sku, descrição, uom_caixa, un_por_caixa, peso_un_g, (c,l,a)_caixa_mm, lastro, camadas, abc, FEFO?, validade_dias)
# ---------------------------------------------------------------------------
PRODUCTS = [
    ("SKU-1001", "ARROZ TIPO 1 5KG",              "FD", 6,  5000, (600, 400, 250), 5, 6, "A", False, None),
    ("SKU-1002", "FEIJAO CARIOCA 1KG",            "FD", 10, 1000, (450, 300, 200), 8, 6, "A", False, None),
    ("SKU-1003", "ACUCAR CRISTAL 1KG",            "FD", 10, 1000, (450, 300, 200), 8, 6, "A", False, None),
    ("SKU-1004", "OLEO DE SOJA 900ML",            "CX", 20, 850,  (400, 320, 250), 8, 5, "A", True,  365),
    ("SKU-1005", "CAFE TORRADO MOIDO 500G",       "CX", 20, 500,  (420, 280, 220), 8, 6, "A", True,  180),
    ("SKU-1006", "MACARRAO ESPAGUETE 500G",       "FD", 20, 500,  (500, 350, 180), 6, 7, "B", True,  540),
    ("SKU-1007", "FARINHA DE MANDIOCA 1KG",       "FD", 10, 1000, (450, 300, 200), 8, 6, "B", False, None),
    ("SKU-1008", "LEITE EM PO INTEGRAL 400G",     "CX", 24, 400,  (380, 260, 230), 9, 6, "B", True,  365),
    ("SKU-1009", "SARDINHA EM OLEO 125G",         "CX", 50, 125,  (330, 220, 150), 12, 8, "B", True,  720),
    ("SKU-1010", "SABAO EM PO 1KG",               "CX", 20, 1000, (500, 330, 280), 6, 5, "B", False, None),
    ("SKU-1011", "DETERGENTE LIQUIDO 500ML",      "CX", 24, 520,  (380, 260, 220), 9, 6, "C", False, None),
    ("SKU-1012", "PAPEL HIGIENICO 12X30M",        "FD", 4,  1200, (600, 400, 400), 4, 4, "C", False, None),
    ("SKU-1013", "AGUA SANITARIA 1L",             "CX", 12, 1050, (330, 250, 280), 10, 5, "C", False, None),
    ("SKU-1014", "BISCOITO CREAM CRACKER 400G",   "CX", 20, 400,  (450, 300, 240), 8, 6, "C", True,  240),
    ("SKU-1015", "CREME DENTAL 90G",              "CX", 72, 90,   (300, 200, 150), 12, 8, "C", True,  720),
]

# ---------------------------------------------------------------------------
# Catálogo ampliado (fictício, sem marcas) para espalhar a operação pelas ruas.
# (família, variações, uom, un/caixa, peso_un_g, dims_caixa_mm, lastro, camadas, FEFO?, validade, depósito)
# ---------------------------------------------------------------------------
FAMILIES = [
    ("ARROZ PARBOILIZADO", ["1KG", "5KG"], "FD", 10, 1000, (450, 300, 200), 8, 6, False, None, "GRANDEZA"),
    ("FEIJAO PRETO", ["1KG", "2KG"], "FD", 10, 1000, (450, 300, 200), 8, 6, False, None, "GRANDEZA"),
    ("FARINHA DE TRIGO", ["1KG", "5KG"], "FD", 10, 1000, (450, 300, 200), 8, 6, True, 180, "GRANDEZA"),
    ("FUBA DE MILHO", ["500G", "1KG"], "FD", 20, 500, (450, 300, 200), 8, 6, True, 180, "GRANDEZA"),
    ("LEITE UHT INTEGRAL", ["1L"], "CX", 12, 1030, (300, 230, 250), 10, 6, True, 120, "GRANDEZA"),
    ("AMACIANTE DE ROUPAS", ["2L", "5L"], "CX", 6, 2000, (400, 300, 300), 8, 5, False, None, "GRANDEZA"),
    ("SABAO EM BARRA", ["5X200G"], "FD", 10, 1000, (400, 300, 200), 8, 6, False, None, "GRANDEZA"),
    ("PAPEL TOALHA", ["2 ROLOS"], "FD", 12, 300, (600, 400, 400), 4, 4, False, None, "GRANDEZA"),
    ("FRALDA DESCARTAVEL", ["P", "M", "G", "XG"], "FD", 4, 900, (500, 400, 350), 6, 5, False, None, "GRANDEZA"),
    ("MOLHO DE TOMATE", ["340G"], "CX", 24, 340, (330, 220, 160), 12, 7, True, 365, "MIUDEZA"),
    ("ACHOCOLATADO EM PO", ["400G", "800G"], "CX", 24, 400, (380, 260, 230), 9, 6, True, 365, "MIUDEZA"),
    ("TEMPERO COMPLETO", ["300G"], "CX", 24, 300, (300, 200, 180), 12, 7, True, 365, "MIUDEZA"),
    ("SABONETE EM BARRA", ["85G"], "CX", 72, 85, (300, 200, 150), 12, 8, False, None, "MIUDEZA"),
    ("SHAMPOO", ["350ML"], "CX", 24, 370, (330, 230, 220), 10, 6, False, None, "MIUDEZA"),
    ("ESPONJA DUPLA FACE", ["UN"], "CX", 60, 10, (400, 300, 250), 8, 6, False, None, "MIUDEZA"),
    ("FOSFORO", ["10 CX"], "FD", 50, 20, (300, 200, 150), 12, 8, False, None, "MIUDEZA"),
    ("VELA BRANCA", ["8 UN"], "CX", 24, 300, (300, 200, 180), 12, 7, False, None, "MIUDEZA"),
    ("PILHA ALCALINA", ["AA", "AAA"], "CX", 48, 50, (250, 180, 120), 14, 8, False, None, "NOBRE"),
    ("DESODORANTE AEROSOL", ["150ML"], "CX", 24, 140, (300, 200, 180), 12, 7, False, None, "NOBRE"),
    ("LAMINA DE BARBEAR", ["2 UN"], "CX", 48, 20, (250, 180, 120), 14, 8, False, None, "NOBRE"),
    ("CHOCOLATE AO LEITE", ["90G"], "CX", 40, 90, (300, 200, 150), 12, 8, True, 240, "NOBRE"),
    ("PROTETOR SOLAR", ["FPS30", "FPS50"], "CX", 12, 220, (250, 180, 150), 14, 8, True, 720, "NOBRE"),
    ("ESCOVA DENTAL", ["MACIA", "MEDIA"], "CX", 72, 25, (300, 200, 150), 12, 8, False, None, "NOBRE"),
    ("CAFE EM CAPSULA", ["10 UN"], "CX", 20, 60, (300, 200, 150), 12, 8, True, 365, "NOBRE"),
    ("DESINFETANTE", ["500ML", "2L"], "CX", 12, 600, (330, 250, 280), 10, 5, False, None, "QUIMICO"),
    ("ALCOOL 70", ["1L"], "CX", 12, 900, (330, 250, 280), 10, 5, False, None, "QUIMICO"),
    ("TINTA LATEX BRANCA", ["3,6L", "18L"], "CX", 4, 5000, (400, 400, 300), 6, 4, False, None, "QUIMICO"),
    ("SOLVENTE THINNER", ["900ML"], "CX", 12, 800, (330, 250, 280), 10, 5, False, None, "QUIMICO"),
    ("INSETICIDA AEROSOL", ["300ML"], "CX", 12, 300, (330, 250, 220), 10, 6, False, None, "QUIMICO"),
    ("AGUA MINERAL", ["500ML", "1,5L"], "FD", 12, 1000, (400, 270, 300), 8, 5, True, 365, "BLOCADO"),
    ("REFRIGERANTE", ["2L", "350ML LATA"], "FD", 6, 2100, (450, 300, 330), 7, 5, True, 180, "BLOCADO"),
    ("SUCO PRONTO", ["1L"], "CX", 12, 1050, (330, 250, 250), 10, 5, True, 180, "BLOCADO"),
    ("RACAO PARA CAES", ["15KG"], "SC", 1, 15000, (700, 450, 150), 5, 8, True, 365, "BLOCADO"),
    ("CARVAO VEGETAL", ["3KG"], "SC", 1, 3000, (500, 300, 150), 6, 8, False, None, "BLOCADO"),
]

BASE_PRODUCTS = list(PRODUCTS)
EXTRA_DEPOT = {}


def build_catalog(capacity, fill=0.85, max_total=12000):
    """Catálogo ampliado na medida do layout: ~fill das faces de apanha de cada depósito.
    capacity: {depósito: nº de faces livres}. Nomes genéricos, 'L01, L02…' no lugar de marca."""
    r = random.Random(77)
    out, depot = [], {}
    n = 2001
    for dep in ("GRANDEZA", "MIUDEZA", "NOBRE", "QUIMICO", "BLOCADO"):
        fams = [f for f in FAMILIES if f[10] == dep]
        target = min(int(capacity.get(dep, 0) * fill), max_total // 5)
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
    ("CRACHA-0200", "Auditor Carlos",      "AUDITOR",     "1234"),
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
    ("CRACHA-0603", "Conferente Xavier",   "PACKER",      "1234"),
    ("CRACHA-0700", "Carregador Yago",     "PACKER",      "1234"),
    ("CRACHA-0701", "Carregador Zeca",     "PACKER",      "1234"),
    ("CRACHA-0702", "Carregadora Alana",   "PACKER",      "1234"),
]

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


def build_locations(layout):
    """Retorna [(barcode, usage, zone, aisle, bay, level, pos, pick_seq, pickable)]."""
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


def main(path):
    layout = json.load(open(path, encoding="utf-8"))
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

    # Catálogo na medida do layout (faces de apanha por depósito)
    global PRODUCTS, EXTRA_DEPOT, CHEMICAL_SKUS, FLOWRACK_SKUS
    chem_z = next((b["zone"] for b in layout["rack_blocks"] if b.get("segregation")), None)
    cap = {}
    for l in locs:
        if l[1] == "PICKING":
            key = "QUIMICO" if l[2] == chem_z else l[2]
            cap[key] = cap.get(key, 0) + 1
        elif l[1] == "FLOW_RACK":
            cap["NOBRE"] = cap.get("NOBRE", 0) + 1
    base_need = {"QUIMICO": 2, "MIUDEZA": 6, "GRANDEZA": 7}
    cap = {k: max(0, v - base_need.get(k, 0)) for k, v in cap.items()}
    cap["NOBRE"] = cap.get("NOBRE", 0) // 2  # no flowrack, ~2 canais por SKU
    extra, EXTRA_DEPOT = build_catalog(cap, fill=float(layout.get("seed", {}).get("catalog_fill", 0.85)))
    PRODUCTS = BASE_PRODUCTS + extra
    CHEMICAL_SKUS = {"SKU-1011", "SKU-1013"} | {k for k, v in EXTRA_DEPOT.items() if v == "QUIMICO"}
    FLOWRACK_SKUS = {"SKU-1005", "SKU-1009", "SKU-1015", "SKU-1014", "SKU-1008"} | {k for k, v in EXTRA_DEPOT.items() if v == "NOBRE"}
    w(f"-- {len(locs)} endereços físicos (sequência S-Shape + dígito verificador)")
    w("INSERT INTO locations (warehouse_id, barcode, usage, zone, aisle, bay, level, position, pick_sequence, is_pickable, check_digit) VALUES")
    rows = []
    for (code, usage, zone, a, b, lv, p, seq, pick) in locs:
        rows.append(
            f"  ((SELECT id FROM warehouses WHERE code={q(wh['code'])}), {q(code)}, {q(usage)}, {q(zone)}, "
            f"{q(a) if a else 'NULL'}, {q(b) if b else 'NULL'}, {q(lv) if lv else 'NULL'}, {q(p) if p else 'NULL'}, "
            f"{seq}, {'TRUE' if pick else 'FALSE'}, {q(loc_check_digit(code))})"
        )
    w(",\n".join(rows) + ";")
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
    today = date(2026, 12, 1)
    w("-- Lotes (somente itens com controle FEFO)")
    lots = {}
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
    w("")

    w("-- Usuários (PIN em bcrypt via pgcrypto; demo: operadores 1234, coordenação 9999, admin 0000)")
    for badge, name, role, pin in USERS:
        w(f"INSERT INTO users (warehouse_id, badge_code, full_name, pin_hash, role) VALUES "
          f"((SELECT id FROM warehouses WHERE code={q(wh['code'])}), {q(badge)}, {q(name)}, crypt({q(pin)}, gen_salt('bf', 8)), {q(role)});")
    w("")

    # Slotting: químicos na zona Q; demais na zona A, itens A primeiro no caminho S-Shape
    chem_zone = next((b["zone"] for b in layout["rack_blocks"] if b.get("segregation")), None)
    gen_zones = [b["zone"] for b in layout["rack_blocks"] if not b.get("segregation")]
    small_zone = "MIUDEZA" if "MIUDEZA" in gen_zones else gen_zones[0]
    big_zone = "GRANDEZA" if "GRANDEZA" in gen_zones else gen_zones[-1]
    # Os depósitos têm de ser os da Situação de Carga (o relatório não enxerga outros nomes)
    DEPOSITOS = {"GRANDEZA", "MIUDEZA", "BLOCADO", "PESAVEIS", "NOBRE", "NOBRE_GRANDEZA"}
    stock_zones = {l[2] for l in locs if l[1] in ("PICKING", "BULK_STORAGE", "FLOW_RACK")}
    unknown = stock_zones - DEPOSITOS
    if unknown:
        raise SystemExit(f"Layout com depósito desconhecido: {sorted(unknown)}. Use: {sorted(DEPOSITOS)}")
    faces = {z: sorted([l for l in locs if l[1] == "PICKING" and l[2] == z], key=lambda l: l[7]) for z in [chem_zone] + gen_zones if z}
    flow_zone = layout["flow_rack"]["zone"]
    faces[flow_zone] = sorted([l for l in locs if l[1] == "FLOW_RACK"], key=lambda l: l[7])
    def zone_of(p):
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
    for p in PRODUCTS:
        need[zone_of(p)] = need.get(zone_of(p), 0) + 1
    # espaça as faces conforme o tamanho do depósito (visual mais distribuído no 3D)
    step = {z: max(1, min(4, len(faces[z]) // max(1, need.get(z, 1)))) for z in faces}
    used = {z: 0 for z in faces}
    face_of = {}
    for p in sorted(PRODUCTS, key=lambda p: ("ABC".index(p[8]), p[0])):
        z = zone_of(p)
        if used[z] >= len(faces[z]):
            raise SystemExit(f"Depósito {z} sem faces de apanha suficientes para os produtos.")
        face_of[p[0]] = faces[z][used[z]][0]
        used[z] += step[z]
    flow_faces = [l[0] for l in locs if l[1] == "FLOW_RACK"]

    w("-- Regras de picking Min/Max (ressuprimento Pulmão -> Picking)")
    for p in PRODUCTS:
        sku, upc = p[0], p[3]
        w(f"INSERT INTO sku_location_rules (warehouse_id, product_id, location_id, min_qty, max_qty, replenish_multiple) VALUES "
          f"((SELECT id FROM warehouses WHERE code={q(wh['code'])}), (SELECT id FROM products WHERE sku={q(sku)}), "
          f"(SELECT id FROM locations WHERE barcode={q(face_of[sku])}), {upc*4}, {upc*16}, {upc});")
    w("")

    # Saldo inicial pelo motor oficial
    occ = layout.get("seed", {}).get("bulk_occupancy", 0.6)
    bulk_by_zone = {}
    for l in locs:
        if l[1] == "BULK_STORAGE":
            bulk_by_zone.setdefault(l[2], []).append(l[0])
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
        zone_pools.setdefault(z, []).extend([p] * weights[p[8]])
    plt = 0

    def lot_expr_for(sku, lot):
        if not lot:
            return "NULL"
        return f"(SELECT l.id FROM lots l JOIN products pr ON pr.id=l.product_id WHERE pr.sku={q(sku)} AND l.lot_number={q(lot)})"

    for zone, codes in sorted(bulk_by_zone.items()):
        pool = chem_pool if zone == chem_zone else zone_pools.get(zone) or gen_pool
        for code in codes[: int(len(codes) * occ)]:
            p = RNG.choice(pool)
            sku, upc, ti, hi = p[0], p[3], p[6], p[7]
            cases = ti * hi - RNG.choice([0, 0, 0, ti, ti * 2])
            lot = RNG.choice(lots[sku]) if sku in lots else None
            plt += 1
            w(f"  INSERT INTO lpns (warehouse_id, lpn_code, current_location_id, lpn_type, status) VALUES "
              f"(v_wh, {q(f'PLT-{plt:06d}')}, (SELECT id FROM locations WHERE barcode={q(code)}), 'PALLET', 'SEALED') RETURNING id INTO v_lpn;")
            w(f"  PERFORM fn_execute_stock_move(gen_random_uuid(), 'RECEIPT', (SELECT id FROM products WHERE sku={q(sku)}), {lot_expr_for(sku, lot)}, v_lpn, "
              f"v_sup, (SELECT id FROM locations WHERE barcode={q(code)}), 'AVAILABLE', 'AVAILABLE', {cases * upc}, 'SEED-NFE-0001', 'CARGA_INICIAL', v_op);")
    for p in PRODUCTS:
        sku, upc = p[0], p[3]
        lot = lots[sku][0] if sku in lots else None
        w(f"  PERFORM fn_execute_stock_move(gen_random_uuid(), 'RECEIPT', (SELECT id FROM products WHERE sku={q(sku)}), {lot_expr_for(sku, lot)}, NULL, "
          f"v_sup, (SELECT id FROM locations WHERE barcode={q(face_of[sku])}), 'AVAILABLE', 'AVAILABLE', {upc * RNG.randint(6, 14)}, 'SEED-NFE-0001', 'CARGA_INICIAL', v_op);")
    # Canais do flowrack: SKUs pequenos espalhados (7 caixas de profundidade)
    fr_skus = [p for p in PRODUCTS if p[0] in FLOWRACK_SKUS]
    for i, code in enumerate(flow_faces[: max(len(fr_skus), int(len(flow_faces) * 0.5))]):
        p = fr_skus[i % len(fr_skus)]
        sku, upc = p[0], p[3]
        lot = lots[sku][0] if sku in lots else None
        w(f"  PERFORM fn_execute_stock_move(gen_random_uuid(), 'RECEIPT', (SELECT id FROM products WHERE sku={q(sku)}), {lot_expr_for(sku, lot)}, NULL, "
          f"v_sup, (SELECT id FROM locations WHERE barcode={q(code)}), 'AVAILABLE', 'AVAILABLE', {upc * RNG.randint(3, 7)}, 'SEED-NFE-0001', 'CARGA_INICIAL', v_op);")
    # 2 caixas avariadas para a demo mostrar status DAMAGED
    dmg = PRODUCTS[9]
    w(f"  PERFORM fn_execute_stock_move(gen_random_uuid(), 'STATUS_CHANGE', (SELECT id FROM products WHERE sku={q(dmg[0])}), NULL, NULL, "
      f"(SELECT id FROM locations WHERE barcode={q(face_of[dmg[0]])}), (SELECT id FROM locations WHERE barcode={q(face_of[dmg[0]])}), "
      f"'AVAILABLE', 'DAMAGED', {dmg[3]*2}, 'AVARIA-DEMO-01', 'CAIXA_AMASSADA', v_op);")
    w("END $$;")
    w("")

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
            for p in RNG.sample(PRODUCTS, RNG.randint(4, 8)):
                sku, upc = p[0], p[3]
                qty = upc * RNG.randint(1, 6) + (RNG.choice([0, 0, RNG.randint(1, upc - 1)]) if upc > 1 else 0)
                w(f"INSERT INTO outbound_order_lines (order_id, product_id, qty_ordered) VALUES "
                  f"((SELECT id FROM outbound_orders WHERE external_order_ref={q(ref)}), (SELECT id FROM products WHERE sku={q(sku)}), {qty});")
    w("")
    w("COMMIT;")
    print("\n".join(out))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "db/layout/cd-demo.layout.json")
