#!/usr/bin/env python3
"""
Gêmeo digital do CD no JaamSim (v2).

Lê o layout real (db/layout/*.layout.json) e o turno exportado do WMS (twin/export_events.sh)
e gera um modelo JaamSim que REPRODUZ o turno em 3D:

  CENÁRIO (malhas 3D geradas aqui, uma por lado de rua = leve)
  - porta-paletes posição por posição: montantes, longarinas, apanha inteira / meia / 1/3 e
    um palete em cada posição que o WMS tinha ocupada no início do turno (vazio = buraco);
  - flowrack do Nobre com caixas nos canais ocupados; blocado de chão com os paletes;
  - galpão: paredes, parede de docas com as portas dos 26 boxes, faixas no piso, checkouts,
    esteira e as centrais de supervisão como cabines.

  MOVIMENTO (cada entidade é um evento gravado no WMS, no horário do WMS)
  - separador com carrinho (Miudeza/Nobre) ou com paleteira (demais) vai da posição até o
    checkout ou até a doca do box da carga;
  - a carga montada aparece no checkout (conferência) e/ou espera na faixa da doca;
  - empilhadeira entra na rua e o palete desce do pulmão para a apanha;
  - caminhão encosta de ré no box e sai no horário do despacho.

Uso:
  python3 twin/gen_jaamsim.py --layout db/layout/cd-fsa.layout.json --events pasta_eventos --out pasta_modelo
Saída: wms_cd.cfg (abrir no JaamSim), wms_cd_batch.cfg (validação sem janela), data/, models/, esperado.json
"""
import argparse
import csv
import json
import math
import os
import sys
import zlib
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dae  # noqa: E402
import marca  # noqa: E402

DEPOT_RGB = {
    'GRANDEZA': (35, 95, 200),
    'MIUDEZA': (240, 140, 30),
    'NOBRE': (130, 70, 190),
    'NOBRE_GRANDEZA': (210, 55, 50),
    'BLOCADO': (40, 150, 110),
    'PESAVEIS': (120, 120, 120),
}
CHECKOUT_DEPOTS = {'MIUDEZA': 'CHECKOUT-MIUD', 'NOBRE': 'CHECKOUT-NOBRE'}
VEHICLE_LEN = {'CARRETA': 18.0, 'TRUCK': 10.0, 'TOCO': 8.0, 'MEDIO': 7.0, 'VUC': 6.0, 'LEVE': 4.5, 'OUTRO': 8.0}
VEHICLE_CAB = {'CARRETA': (25, 40, 130), 'TRUCK': (25, 40, 130), 'TOCO': (30, 90, 60), 'MEDIO': (120, 30, 30),
               'VUC': (60, 60, 70), 'LEVE': (200, 200, 205), 'OUTRO': (25, 40, 130)}
PEOPLE_SCALE = 1.5     # gente e equipamento um pouco maiores para aparecer na visão geral
LEG_C_MIN = 2.0        # checkout -> doca (minutos operacionais)
TRUCK_MOVE_MIN = 2.0   # manobra de entrada/saída do caminhão
MIN_DUR = 0.05


def f(v):
    return f'{v:.3f}'.rstrip('0').rstrip('.') if isinstance(v, float) else str(v)


def pts(*ps):
    return '{ ' + '  '.join('{ ' + ' '.join(f(float(c)) for c in p) + ' m }' for p in ps) + ' }'


def shade(rgb, key, amp=28):
    """Variação de tom por posição (as cargas não ficam todas iguais)."""
    h = zlib.crc32(key.encode()) & 0xFFFF
    d = (h % (2 * amp)) - amp
    return tuple(max(0, min(255, c + d)) for c in rgb)


class Cfg:
    def __init__(self):
        self.defs = defaultdict(list)
        self.lines = []

    def define(self, typ, name):
        self.defs[typ].append(name)
        if typ == 'EntityDelay':
            # o trajeto não aparece; só quem anda por ele
            self.lines.append(f'{name} Show {{ FALSE }}')
        return name

    def set(self, obj, key, val):
        v = str(val)
        self.lines.append(f'{obj} {key} {v}' if v.startswith('{ {') else f'{obj} {key} {{ {v} }}')

    def text(self):
        out = ['RecordEdits', '']
        order = ['ColladaModel', 'ImageModel', 'TextModel', 'FileToMatrix', 'DisplayEntity', 'SimEntity', 'EntityGenerator',
                 'Assign', 'Branch', 'EntityDelay', 'EntitySink', 'Text', 'OverlayImage', 'OverlayText', 'View']
        for t in order + [t for t in self.defs if t not in order]:
            names = self.defs.get(t) or []
            for i in range(0, len(names), 40):
                out.append(f'Define {t} {{ ' + '  '.join(names[i:i + 40]) + ' }')
        out.append('')
        out += self.lines
        return '\n'.join(out) + '\n'


def aisle_list(spec):
    if isinstance(spec, dict):
        return list(range(spec['from'], spec['to'] + 1))
    return list(spec)


class Geo:
    """Geometria do CD em metros, a partir do 'plan' e do 'rack' do layout."""

    def __init__(self, layout):
        self.L = layout
        self.plan = layout['plan']
        self.W = self.plan['building']['w']
        self.D = self.plan['building']['d']
        rk = layout['rack']
        self.levels = rk['levels']
        self.level_h = rk['level_height_m']
        self.depth = rk['rack_depth_m']
        self.blocks = {b['id']: b for b in self.plan['blocks']}
        self.aisle_block = {}
        for b in self.plan['blocks']:
            if 'aisles' in b and b['kind'] in ('rack', 'blocado'):
                al = aisle_list(b['aisles'])
                for i, a in enumerate(al):
                    self.aisle_block[a] = (b, i, len(al))
        self.bays = {}
        for blk in layout['rack_blocks']:
            first = blk.get('bay_first_number', rk['bay_first_number'])
            count = blk.get('bays_per_aisle', rk['bays_per_aisle'])
            for a in aisle_list(blk['aisles']):
                self.bays[a] = (first, count, blk['zone'])
        circ = sorted(self.plan['circulation'], key=lambda c: c['y'])
        self.road = circ[0]
        self.road_y = circ[0]['y'] + circ[0]['d'] / 2
        dk = layout['docks']
        n = dk['shipping']
        a, b = [int(x) for x in dk.get('shipping_order_left_to_right', f'1-{n}').split('-')]
        order = list(range(a, b - 1, -1)) if a > b else list(range(a, b + 1))
        x0, x1 = 12.0, self.W - 12.0
        self.box_x = {bx: x0 + i * (x1 - x0) / max(1, len(order) - 1) for i, bx in enumerate(order)}
        self.boxes = sorted(self.box_x)
        self.stage_top, self.stage_bot = 17.0, 3.0
        self.truck_back = -0.6   # traseira do caminhão encostada na doca
        self.yard_y = -55.0

    def aisle(self, a):
        """(x centro, y0, y1, deslocamento do eixo de cada lado do porta-palete)."""
        b, i, n = self.aisle_block[a]
        module = b['w'] / n
        xc = b['x'] + (i + 0.5) * module
        off = max(0.6, min(module / 2 - self.depth / 2, 2.25))
        return xc, b['y'], b['y'] + b['d'], off

    def bay_y(self, a, bay):
        """Centro y do prédio e comprimento do vão (prédios ímpar/par frente a frente)."""
        xc, y0, y1, off = self.aisle(a)
        first, count, _ = self.bays.get(a, (10, 120, ''))
        npairs = max(1, math.ceil(count / 2))
        L = (y1 - y0) / npairs
        k = (int(bay) - first) // 2
        return y0 + (k + 0.5) * L, L

    def flow(self):
        b = self.blocks['FLOWRACK']
        letters = self.L['flow_rack']['corridors']
        module = b['w'] / len(letters)
        return {L: (b['x'] + (i + 0.5) * module, b['y'], b['y'] + b['d'], max(0.5, module / 2 - 0.5)) for i, L in enumerate(letters)}, b

    def hub(self, code):
        b = self.blocks[code]
        return b['x'] + b['w'] / 2, b['y'] + b['d'] / 2, b


def read_csv(path):
    if not os.path.exists(path):
        return []
    with open(path, newline='', encoding='utf-8') as fh:
        return list(csv.DictReader(fh))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--layout', required=True)
    ap.add_argument('--events', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--shift-hours', type=float, default=8.0)
    ap.add_argument('--start', default='06:00')
    ap.add_argument('--speed', type=float, default=96)
    ap.add_argument('--title', default='Gêmeo digital do CD')
    ap.add_argument('--autor', default=os.environ.get('WMS_AUTOR', 'Hércules Santos da Silva Lima'))
    ap.add_argument('--logo', default=os.environ.get('WMS_LOGO', ''), help='PNG do logo (fica fora do repositório)')
    ap.add_argument('--cores', default=os.environ.get('WMS_CORES', '14,61,140;0,150,70;250,200,0'),
                    help='cor principal; destaque 1; destaque 2 (R,G,B;R,G,B;R,G,B)')
    a = ap.parse_args()

    layout = json.load(open(a.layout, encoding='utf-8'))
    g = Geo(layout)
    ev = lambda n: read_csv(os.path.join(a.events, n))
    picks, reps, trucks, locs = ev('picks.csv'), ev('replenishments.csv'), ev('trucks.csv'), ev('locations.csv')
    if not picks or not trucks:
        sys.exit('Sem eventos: rode o turno no WMS e o export_events.sh antes.')
    os.makedirs(os.path.join(a.out, 'data'), exist_ok=True)
    os.makedirs(os.path.join(a.out, 'models'), exist_ok=True)
    AZUL, VERDE, AMARELO = marca.parse_cores(a.cores)
    LEG = [('Grandeza', DEPOT_RGB['GRANDEZA']), ('Miudeza', DEPOT_RGB['MIUDEZA']), ('Nobre (flowrack)', DEPOT_RGB['NOBRE']),
           ('Nobre Grandeza (químicos)', DEPOT_RGB['NOBRE_GRANDEZA']), ('Blocado', DEPOT_RGB['BLOCADO'])]
    IMG = marca.make_images(os.path.join(a.out, 'imagens'), a.logo or None, (AZUL, VERDE, AMARELO), a.title,
                            'turno simulado no WMS · dados fictícios · cada movimento é um registro do banco', LEG,
                            autor=a.autor)
    PLACA = '../' + IMG['placa'][0]

    # ---------------- tempo ----------------
    starts = [float(p['t_claim']) for p in picks] + [float(t['t_arrive']) for t in trucks] + [float(r['t_claim']) for r in reps]
    t0, t1 = min(starts), max(float(t['t_dispatch']) for t in trucks)
    # o turno do gêmeo termina no último caminhão: paletes que desceram depois ficam para o próximo turno
    reps = [r for r in reps if float(r['t_done']) <= t1]
    scale = a.shift_hours * 3600.0 / max(1.0, t1 - t0)
    lead = TRUCK_MOVE_MIN + 1.0
    op = lambda t: lead + (float(t) - t0) * scale / 60.0
    shift_min = lead + (t1 - t0) * scale / 60.0
    run_min = shift_min + TRUCK_MOVE_MIN + 15

    cfg = Cfg()
    M = {}

    def model_file(name, writer, *args):
        """Gera o .dae (normalizado) e devolve (nome do modelo JaamSim, tamanho real)."""
        path = os.path.join('models', f'{name}.dae')
        _, size = writer(os.path.join(a.out, path), *args)
        m = cfg.define('ColladaModel', f'M_{name}')
        cfg.set(m, 'ColladaFile', f"'{path}'")
        M[name] = (m, size)
        return M[name]

    def place(name, mesh, mdl_name):
        """Grava uma malha em metros reais e coloca um DisplayEntity exatamente onde ela está."""
        path = os.path.join('models', f'{mdl_name}.dae')
        center, size = mesh.write(os.path.join(a.out, path))
        m = cfg.define('ColladaModel', f'M_{mdl_name}')
        cfg.set(m, 'ColladaFile', f"'{path}'")
        e = cfg.define('DisplayEntity', name)
        cfg.set(e, 'DisplayModel', m)
        cfg.set(e, 'Position', f'{f(center[0])} {f(center[1])} {f(center[2])} m')
        cfg.set(e, 'Size', f'{f(size[0])} {f(size[1])} {f(size[2])} m')
        cfg.set(e, 'Movable', 'FALSE')
        return e

    tm = cfg.define('TextModel', 'TM_Rotulo')
    cfg.set(tm, 'FontColour', '30 30 50')
    cfg.set(tm, 'FontStyle', 'BOLD')

    def label(name, txt, x, y, h=2.0, z=0.05):
        t = cfg.define('Text', name)
        cfg.set(t, 'DisplayModel', tm)
        cfg.set(t, 'Format', f"'{txt}'")
        cfg.set(t, 'TextHeight', f'{f(h)} m')
        cfg.set(t, 'Position', f'{f(x)} {f(y)} {f(z)} m')
        cfg.set(t, 'Movable', 'FALSE')

    W, D = g.W, g.D
    LH, NL = g.level_h, g.levels

    # ================= CENÁRIO =================
    # Piso e pátio
    floor = dae.Mesh()
    floor.box(0, 0, -0.1, W, D, 0, (226, 226, 220))
    place('Piso', floor, 'piso')
    yard = dae.Mesh()
    yard.box(-15, g.yard_y - 8, -0.12, W + 15, 0, -0.02, (92, 95, 102))
    for bx, x in g.box_x.items():  # vagas pintadas no pátio
        for dx in (-2.2, 2.2):
            yard.box(x + dx - 0.08, -24, -0.02, x + dx + 0.08, -1.5, 0.0, (235, 235, 235))
    place('Patio', yard, 'patio')

    # Galpão: paredes, docas, faixas no piso, checkouts, esteira, cabines
    YEL, WALL, WALL2 = (245, 200, 20), (176, 180, 186), (150, 155, 162)
    bld = dae.Mesh()
    H = 11.0
    bld.box(-0.4, 0, 0, 0, D, H, WALL)
    bld.box(W, 0, 0, W + 0.4, D, H, WALL)
    bld.box(-0.4, D, 0, W + 0.4, D + 0.4, H, WALL)
    bld.box(-0.4, D - 0.1, H - 0.6, W + 0.4, D + 0.5, H, WALL2)     # platibanda
    # parede das docas (baixa, para a câmera enxergar dentro) com as aberturas das portas
    door_w, dock_h = 3.4, 5.0
    xs = sorted(g.box_x.values())
    cuts = [(x - door_w / 2, x + door_w / 2) for x in xs]
    xprev = -0.4
    for c0, c1 in cuts:
        bld.box(xprev, -0.3, 0, c0, 0, dock_h, WALL)
        bld.box(c0 - 0.12, -0.35, 0, c0, 0.05, 4.2, YEL)               # batentes
        bld.box(c1, -0.35, 0, c1 + 0.12, 0.05, 4.2, YEL)
        bld.box(c0, -0.3, 4.2, c1, 0, dock_h, WALL2)                    # verga
        bld.box(c0, -0.32, 3.4, c1, -0.28, 4.2, AZUL)                   # porta de enrolar meio aberta
        bld.box(c0 + 0.2, -0.9, 0.9, c1 - 0.2, 0, 1.2, (60, 60, 65))    # nivelador de doca
        xprev = c1
    bld.box(xprev, -0.3, 0, W + 0.4, 0, dock_h, WALL)
    # faixas amarelas nas vias de circulação e áreas de doca
    for c in g.plan['circulation']:
        for yy in (c['y'], c['y'] + c['d']):
            bld.box(c['x'], yy - 0.08, 0, c['x'] + c['w'], yy + 0.08, 0.02, YEL)
    for x in xs:
        bld.box(x - 2.0, 1.0, 0, x - 1.85, g.stage_top + 1.5, 0.02, YEL)
        bld.box(x + 1.85, 1.0, 0, x + 2.0, g.stage_top + 1.5, 0.02, YEL)
        bld.box(x - 2.0, g.stage_top + 1.35, 0, x + 2.0, g.stage_top + 1.5, 0.02, YEL)
    # checkouts e esteira
    for b in g.plan['blocks']:
        if b['kind'] == 'checkout':
            n = next((ar.get('count', 6) for ar in layout['areas'] if ar['code'] == b['id']), 6)
            for k in range(n):
                cx = b['x'] + (k + 0.5) * b['w'] / n
                cy = b['y'] + b['d'] / 2
                bld.box(cx - 0.9, cy - 0.45, 0, cx + 0.9, cy + 0.45, 0.95, (170, 172, 180))      # bancada
                bld.box(cx - 0.25, cy + 0.1, 0.95, cx + 0.25, cy + 0.35, 1.35, (40, 40, 45))     # monitor
                bld.box(cx - 0.8, cy - 0.4, 0.95, cx - 0.2, cy + 0.05, 1.05, (60, 120, 200))     # leitor/etiquetas
            for yy in (b['y'], b['y'] + b['d']):
                bld.box(b['x'], yy - 0.07, 0, b['x'] + b['w'], yy + 0.07, 0.02, YEL)
        if b['kind'] == 'conveyor':
            bld.box(b['x'], b['y'] + 0.3, 0.7, b['x'] + b['w'], b['y'] + b['d'] - 0.3, 0.9, (70, 70, 80))
            n = int(b['w'] // 2.5)
            for k in range(n + 1):
                x = b['x'] + k * b['w'] / max(1, n)
                bld.box(x - 0.06, b['y'] + 0.3, 0, x + 0.06, b['y'] + b['d'] - 0.3, 0.7, (110, 110, 120))
    # centrais de supervisão (cabines com vidro)
    for c in g.plan.get('supervision_centers', []):
        x0, y0, x1, y1 = c['x'], c['y'], c['x'] + c['w'], c['y'] + c['d']
        bld.box(x0, y0, 0, x1, y1, 2.7, (238, 240, 243))
        bld.box(x0 - 0.02, y0 - 0.02, 1.1, x1 + 0.02, y1 + 0.02, 2.2, (110, 165, 210))
        bld.box(x0 - 0.15, y0 - 0.15, 2.7, x1 + 0.15, y1 + 0.15, 2.9, AZUL)
        bld.box(x0 - 0.17, y0 - 0.17, 2.55, x1 + 0.17, y1 + 0.17, 2.7, AMARELO)
        bld.box(x0 + 0.5, y0 + 0.5, 2.9, x0 + 1.4, y0 + 1.2, 3.4, (200, 200, 205))   # ar-condicionado
    # identidade visual nas paredes: faixa na cor principal com os dois destaques, por fora e por dentro
    for (x0, y0, x1, y1) in ((-0.5, 0, -0.4, D), (W + 0.4, 0, W + 0.5, D), (-0.5, D + 0.4, W + 0.5, D + 0.5),
                             (0, 0, 0.1, D), (W - 0.1, 0, W, D), (0, D - 0.1, W, D)):
        bld.box(x0, y0, H - 2.6, x1, y1, H - 0.6, AZUL)
        bld.box(x0, y0, H - 3.0, x1, y1, H - 2.6, VERDE)
        bld.box(x0, y0, H - 3.3, x1, y1, H - 3.0, AMARELO)
    bld.box(-0.5, -0.4, dock_h - 0.5, W + 0.5, -0.3, dock_h, AZUL)        # testeira das docas
    bld.box(-0.5, -0.42, dock_h - 0.7, W + 0.5, -0.4, dock_h - 0.5, VERDE)
    # pilares de concreto junto às paredes
    for x in [k * 15.0 for k in range(1, int(W // 15) + 1) if k * 15.0 < W - 2]:
        bld.box(x - 0.35, D - 0.8, 0, x + 0.35, D - 0.1, H - 0.6, (205, 205, 200))
    for y in [k * 15.0 for k in range(1, int(D // 15) + 1) if k * 15.0 < D - 2]:
        bld.box(0.1, y - 0.35, 0, 0.8, y + 0.35, H - 0.6, (205, 205, 200))
        bld.box(W - 0.8, y - 0.35, 0, W - 0.1, y + 0.35, H - 0.6, (205, 205, 200))
    # faixa de pedestre (verde) junto à via principal
    rd = g.road
    for yy in (rd['y'] + 0.25, rd['y'] + rd['d'] - 1.45):
        bld.box(rd['x'] + 1, yy, 0, rd['x'] + rd['w'] - 1, yy + 1.2, 0.015, (120, 185, 120))
    # painel com o logo na parede do fundo (de frente para a câmera da visão geral)
    # letreiro sobre a platibanda do fundo (aparece por cima das ruas na visão geral)
    pw, ph, z0 = 54.0, 18.0, H + 0.6
    xs0 = W * 0.74
    bld.box(xs0 - pw / 2 - 0.4, D + 0.05, H, xs0 + pw / 2 + 0.4, D + 0.6, z0 + ph + 0.4, AZUL)
    for k in (0.2, 0.5, 0.8):
        bld.box(xs0 - pw / 2 + k * pw - 0.3, D + 0.6, H, xs0 - pw / 2 + k * pw + 0.3, D + 1.6, z0 + ph, (90, 95, 105))
    bld.decal(PLACA, (xs0 - pw / 2, D, z0), (xs0 + pw / 2, D, z0), (xs0 + pw / 2, D, z0 + ph), (xs0 - pw / 2, D, z0 + ph))
    place('Galpao', bld, 'galpao')

    # totem com o logo na entrada do pátio e logo pintado no piso do pátio
    tot = dae.Mesh()
    for tx, ty in ((-9.0, -16.0), (W + 9.0, -16.0)):
        tot.box(tx - 0.5, ty - 0.5, 0, tx + 0.5, ty + 0.5, 8.0, (90, 95, 105))
        tot.box(tx - 7.8, ty - 0.4, 8.0, tx + 7.8, ty + 0.4, 13.4, AZUL)
        tot.decal(PLACA, (tx - 7.5, ty - 0.42, 8.15), (tx + 7.5, ty - 0.42, 8.15), (tx + 7.5, ty - 0.42, 13.15), (tx - 7.5, ty - 0.42, 13.15))
        tot.decal(PLACA, (tx + 7.5, ty + 0.42, 8.15), (tx - 7.5, ty + 0.42, 8.15), (tx - 7.5, ty + 0.42, 13.15), (tx + 7.5, ty + 0.42, 13.15))
    gw, gy = 39.0, -31.0
    gx = W * 0.40
    tot.decal(PLACA, (gx - gw / 2, gy, 0.01), (gx + gw / 2, gy, 0.01), (gx + gw / 2, gy + gw / 3, 0.01), (gx - gw / 2, gy + gw / 3, 0.01))
    # portaria com cancela na entrada do pátio
    px, py = W + 20.0, g.yard_y + 4
    tot.box(px - 3, py - 2.5, 0, px + 3, py + 2.5, 3.0, (235, 235, 230))
    tot.box(px - 3.05, py - 2.55, 1.1, px + 3.05, py + 2.55, 2.4, (120, 170, 210))
    tot.box(px - 3.6, py - 3.1, 3.0, px + 3.6, py + 3.1, 3.35, AZUL)
    tot.box(px - 3.6, py - 3.15, 2.75, px + 3.6, py - 3.1, 3.0, AMARELO)
    tot.box(px - 9.5, py - 3.6, 0.9, px - 3.2, py - 3.4, 1.05, (230, 60, 50))
    place('Marca', tot, 'marca')

    # terreno: gramado em volta, árvores no perímetro e calçada
    land = dae.Mesh()
    land.box(-600, g.yard_y - 600, -0.3, W + 600, D + 600, -0.2, (118, 160, 88))
    land.box(-3, -0.5, -0.2, W + 3, D + 3, -0.1, (190, 190, 185))           # calçada em volta do galpão
    trees = []
    for k in range(int((W + 100) // 14)):
        trees.append((-45 + k * 14, D + 22 + (k % 2) * 6))
    for k in range(int((D + 60) // 14)):
        trees.append((-40 - (k % 2) * 6, g.yard_y - 20 + k * 14))
        trees.append((W + 40 + (k % 2) * 6, g.yard_y - 20 + k * 14))
    for k in range(int((W + 60) // 16)):
        trees.append((-25 + k * 16, g.yard_y - 25 - (k % 2) * 5))
    for i, (x, y) in enumerate(trees):
        sc = 0.8 + (zlib.crc32(f'{x}{y}'.encode()) % 50) / 100
        land.box(x - 0.3, y - 0.3, 0, x + 0.3, y + 0.3, 3.0 * sc, (110, 80, 50))
        tone = ((52, 120, 55), (66, 135, 60), (45, 105, 50))[i % 3]
        land.box(x - 2.6 * sc, y - 2.6 * sc, 2.6 * sc, x + 2.6 * sc, y + 2.6 * sc, 5.6 * sc, tone)
        land.box(x - 1.8 * sc, y - 1.8 * sc, 5.6 * sc, x + 1.8 * sc, y + 1.8 * sc, 7.6 * sc, tone)
        land.box(x - 0.9 * sc, y - 0.9 * sc, 7.6 * sc, x + 0.9 * sc, y + 0.9 * sc, 8.8 * sc, tone)
    place('Terreno', land, 'terreno')

    signs = []
    # Porta-paletes posição por posição, com os paletes do início do turno
    by_aisle = defaultdict(list)
    flow_locs = defaultdict(list)
    blocado_locs = defaultdict(list)
    for l in locs:
        if l['usage'] == 'FLOW_RACK':
            flow_locs[l['aisle']].append(l)
        elif l['barcode'].startswith('B-'):
            blocado_locs[int(l['aisle'])].append(l)
        else:
            try:
                by_aisle[int(l['aisle'])].append(l)
            except ValueError:
                pass
    occ_total = sum(1 for l in locs if l['ocupado'] in ('t', 'true', 'True', '1'))
    for a_no in sorted(by_aisle):
        if a_no not in g.aisle_block or g.aisle_block[a_no][0]['kind'] != 'rack':
            continue
        xc, y0, y1, off = g.aisle(a_no)
        dep = g.bays.get(a_no, (0, 0, 'GRANDEZA'))[2]
        rgb = DEPOT_RGB.get(dep, DEPOT_RGB['PESAVEIS'])
        sides = {'E': dae.Mesh(), 'D': dae.Mesh()}
        cells = defaultdict(list)  # (bay, level) -> [locs]
        for l in by_aisle[a_no]:
            cells[(int(l['bay']), int(l['level']))].append(l)
        bays = sorted({b for b, _ in cells})
        for bay in bays:
            side = 'E' if bay % 2 else 'D'
            m = sides[side]
            xs_ = xc - off if side == 'E' else xc + off
            yc, BL = g.bay_y(a_no, bay)
            ya, yb = yc - BL / 2, yc + BL / 2
            d2 = g.depth / 2
            for yy in (ya, yb - 0.09):                       # montantes (azuis)
                m.box(xs_ - d2, yy, 0, xs_ - d2 + 0.09, yy + 0.09, NL * LH + 0.2, dae.STEEL)
                m.box(xs_ + d2 - 0.09, yy, 0, xs_ + d2, yy + 0.09, NL * LH + 0.2, dae.STEEL)
            # rua transversal: sem apanha (passagem livre embaixo), longarinas só do pulmão para cima
            lv_ini = 2 if any(lv <= 2 for (b, lv) in cells if b == bay) else 3
            for lv in range(lv_ini, NL + 1):                 # longarinas (laranja)
                z = (lv - 1) * LH
                m.box(xs_ - d2, ya, z - 0.13, xs_ - d2 + 0.06, yb, z, dae.BEAM)
                m.box(xs_ + d2 - 0.06, ya, z - 0.13, xs_ + d2, yb, z, dae.BEAM)
            for lv in range(1, NL + 1):
                cl = sorted(cells.get((bay, lv), []), key=lambda l: l['position'])
                n = max(1, len(cl))
                slot = (BL - 0.2) / n
                for k, l in enumerate(cl):
                    if l['ocupado'] not in ('t', 'true', 'True', '1'):
                        continue
                    sy0 = ya + 0.1 + k * slot
                    zb = (lv - 1) * LH + 0.02
                    w_ = min(1.2, slot - 0.12)
                    cy_ = sy0 + slot / 2
                    m.box(xs_ - 0.5, cy_ - w_ / 2, zb, xs_ + 0.5, cy_ + w_ / 2, zb + 0.14, dae.WOOD)
                    hgt = LH * (0.62 if lv > 1 else 0.7)
                    m.box(xs_ - 0.46, cy_ - w_ / 2 + 0.04, zb + 0.14, xs_ + 0.46, cy_ + w_ / 2 - 0.04, zb + 0.14 + hgt,
                          shade(rgb, l['barcode']))
        for side, m in sides.items():
            if m.by_color:
                place(f'Rua{a_no:02d}_{side}', m, f'rua{a_no:02d}_{side}')
        label(f'L_Rua{a_no:02d}', f'{a_no:02d}', xc - 0.9, y0 - 2.4, 1.8)
        signs.append((xc, y0, f'RUA {a_no:02d}', rgb))

    flows, fb = g.flow()
    FL_H = 2.4
    floors = layout['flow_rack']['floors']
    for L, (xc, y0, y1, off) in flows.items():
        m = dae.Mesh()
        chans = sorted(flow_locs.get(L, []), key=lambda l: (int(l['level']), int(l['bay'])))
        nch = max(1, len({int(l['bay']) for l in chans}))
        per_side = math.ceil(nch / 2)
        CL = (y1 - y0) / per_side
        for side, dx in (('E', -off), ('D', off)):
            xs_ = xc + dx
            for yy in (y0, (y0 + y1) / 2, y1 - 0.08):
                for px in (xs_ - 0.45, xs_ + 0.37):
                    m.box(px, yy, 0, px + 0.08, yy + 0.08, floors * FL_H + 0.3, dae.STEEL)
            for fl in range(floors):
                z = fl * FL_H + 0.5
                m.box(xs_ - 0.45, y0, z - 0.05, xs_ + 0.45, y1, z, (110, 110, 120))   # trilho inclinado (simplificado)
        for l in chans:
            if l['ocupado'] not in ('t', 'true', 'True', '1'):
                continue
            ch, fl = int(l['bay']), int(l['level'])
            side = -off if ch % 2 else off
            k = (ch - 1) // 2
            cy_ = y0 + (k + 0.5) * CL
            z = (fl - 1) * FL_H + 0.5
            for j in range(3):  # 3 caixas no fundo do canal
                bx0 = xc + side - 0.42 + j * 0.29
                m.box(bx0, cy_ - CL * 0.38, z, bx0 + 0.26, cy_ + CL * 0.38, z + 0.32, shade(DEPOT_RGB['NOBRE'], l['barcode'] + str(j), 35))
        place(f'Flow{L}', m, f'flow_{L}')
        signs.append((xc, y0, f'FLOW {L}', DEPOT_RGB['NOBRE']))

    for b in g.plan['blocks']:
        if b['kind'] != 'blocado':
            continue
        al = aisle_list(b.get('aisles', []))
        module = b['w'] / max(1, len(al))
        m = dae.Mesh()
        for i, a_no in enumerate(al):
            x = b['x'] + (i + 0.5) * module
            pos = sorted(blocado_locs.get(a_no, []), key=lambda l: int(l['bay']))
            n = max(1, len(pos))
            for k, l in enumerate(pos):
                if l['ocupado'] not in ('t', 'true', 'True', '1'):
                    continue
                cy_ = b['y'] + (k + 0.5) * b['d'] / n
                hgt = 1.3
                stack = 1 + (zlib.crc32(l['barcode'].encode()) % 3)   # pilhas de 1 a 3 paletes
                for s in range(stack):
                    zb = s * (hgt + 0.16)
                    m.box(x - module * 0.38, cy_ - 0.55, zb, x + module * 0.38, cy_ + 0.55, zb + 0.14, dae.WOOD)
                    m.box(x - module * 0.35, cy_ - 0.5, zb + 0.14, x + module * 0.35, cy_ + 0.5, zb + 0.14 + hgt,
                          shade(DEPOT_RGB['BLOCADO'], l['barcode'] + str(s)))
            label(f'L_Bloc{a_no}', f'{a_no}', x - 0.9, b['y'] - 2.4, 1.8)
            signs.append((x, b['y'], f'RUA {a_no}', DEPOT_RGB['BLOCADO']))
        if m.by_color:
            place('BlocadoChao', m, 'blocado_chao')

    sg = dae.Mesh()
    for k, (x, y0_, txt, rgb_) in enumerate(signs):
        img = '../' + marca.placa_rua(os.path.join(a.out, 'imagens'), f'rua_{k:02d}', txt, rgb_, AMARELO)
        yy, zb, sw, sh = y0_ - 0.6, 6.2, 2.7, 0.9
        for px in (x - sw / 2, x + sw / 2 - 0.08):
            sg.box(px, yy - 0.04, zb + sh, px + 0.08, yy + 0.04, NL * LH + 0.3, (60, 60, 65))   # tirantes
        sg.box(x - sw / 2 - 0.05, yy, zb - 0.05, x + sw / 2 + 0.05, yy + 0.06, zb + sh + 0.05, (40, 40, 45))
        sg.decal(img, (x - sw / 2, yy - 0.01, zb), (x + sw / 2, yy - 0.01, zb), (x + sw / 2, yy - 0.01, zb + sh), (x - sw / 2, yy - 0.01, zb + sh))
    if sg.by_color:
        place('PlacasRuas', sg, 'placas_ruas')
    # semáforo de doca (verde/vermelho) por box
    sem = dae.Mesh()
    for bx, x in g.box_x.items():
        sem.box(x + 2.0, -0.55, 3.0, x + 2.35, -0.3, 3.9, (30, 30, 35))
        sem.box(x + 2.06, -0.58, 3.5, x + 2.29, -0.55, 3.8, (40, 200, 70))
        sem.box(x + 2.06, -0.58, 3.1, x + 2.29, -0.55, 3.4, (120, 30, 30))
    place('Semaforos', sem, 'semaforos')
    for bx, x in g.box_x.items():
        label(f'L_Box{bx:02d}', f'BOX {bx}', x - 2.4, -3.4, 1.6)
    for b in g.plan['blocks']:
        if b['kind'] in ('rack', 'flowrack', 'blocado', 'checkout'):
            label(f"L_{b['id'].replace('-', '_')}", b['label'].upper(), b['x'], b['y'] + b['d'] + 2.5 if b['kind'] != 'checkout' else b['y'] - 2.8, 2.6 if b['kind'] != 'checkout' else 1.8)

    # ================= MODELOS DE QUEM SE MEXE =================
    for dep, rgb in DEPOT_RGB.items():
        model_file(f'sep_{dep}', dae.picker_cart if dep in CHECKOUT_DEPOTS else dae.picker_jack, rgb)
        model_file(f'carga_{dep}', dae.pallet_load, rgb)
    model_file('empilhadeira', dae.forklift)
    for vt, L in VEHICLE_LEN.items():
        model_file(f'cam_{vt}', dae.truck2, L, AZUL, (240, 241, 244), VERDE, AMARELO, PLACA)

    # frota estacionada no pátio (vitrine da marca)
    for k, vt in enumerate(['CARRETA', 'CARRETA', 'TRUCK', 'TOCO', 'VUC']):
        mm, size = M[f'cam_{vt}']
        e = cfg.define('DisplayEntity', f'Frota{k + 1}')
        cfg.set(e, 'DisplayModel', mm)
        cfg.set(e, 'Size', ' '.join(f(x) for x in size) + ' m')
        cfg.set(e, 'Position', f'{f(16.0 + k * 7.0)} {f(g.yard_y + 2 + size[1] / 2)} {f(size[2] / 2)} m')
        cfg.set(e, 'Movable', 'FALSE')

    def proto(name, mdl, attrs, scale_=1.0):
        mm, size = M[mdl]
        e = cfg.define('SimEntity', name)
        cfg.set(e, 'DisplayModel', mm)
        cfg.set(e, 'Size', ' '.join(f(s * scale_) for s in size) + ' m')
        cfg.set(e, 'AttributeDefinitionList', ' '.join('{ ' + a_ + ' }' for a_ in attrs))
        return e

    def generator(name, data_name, rows, protoname, attr_cols, nxt_branch, choice_attr='ra'):
        """Gerador que solta uma entidade por linha do arquivo, no horário da coluna 1."""
        fn = f'data/{data_name}.txt'
        with open(os.path.join(a.out, fn), 'w') as fh:
            for r in rows:
                fh.write('  '.join(f'{v:.4f}' if isinstance(v, float) else str(v) for v in r) + '\n')
        fm = cfg.define('FileToMatrix', f'D_{data_name}')
        cfg.set(fm, 'DataFile', f"'{fn}'")
        gen = cfg.define('EntityGenerator', name)
        asg = cfg.define('Assign', f'Atrib_{name}')
        cfg.set(gen, 'PrototypeEntity', protoname)
        cfg.set(gen, 'FirstArrivalTime', f"'[D_{data_name}].Value(1)(1) * 1[min]'")
        cfg.set(gen, 'InterArrivalTime', f"'this.NumberGenerated < {len(rows)} ? ([D_{data_name}].Value(this.NumberGenerated + 1)(1) - [D_{data_name}].Value(this.NumberGenerated)(1)) * 1[min] : 1000[h]'")
        cfg.set(gen, 'MaxNumber', str(len(rows)))
        cfg.set(gen, 'NextComponent', asg)
        assigns = [f"{{ 'this.obj.idx = [{name}].NumberGenerated' }}"]
        for col, (attr, unit) in enumerate(attr_cols, start=2):
            assigns.append(f"{{ 'this.obj.{attr} = [D_{data_name}].Value(this.obj.idx)({col}){' * 1[min]' if unit else ''}' }}")
        cfg.set(asg, 'AttributeAssignmentList', ' '.join(assigns))
        cfg.set(asg, 'NextComponent', nxt_branch)
        return gen

    def branch(name, legs, attr):
        br = cfg.define('Branch', name)
        cfg.set(br, 'NextComponentList', ' '.join(legs))
        cfg.set(br, 'Choice', f"'this.obj.{attr}'")
        return br

    # ================= SEPARAÇÕES =================
    sink_ops = cfg.define('EntitySink', 'FimViagem')
    sink_load = cfg.define('EntitySink', 'Embarcado')
    box_delay = {}
    for bx in g.boxes:
        x = g.box_x[bx]
        d = cfg.define('EntityDelay', f'Doca{bx:02d}')
        cfg.set(d, 'Points', pts((x, g.stage_top, 0.65), (x, g.stage_bot, 0.65)))
        cfg.set(d, 'Duration', "'this.obj.db'")
        cfg.set(d, 'NextComponent', sink_load)
        box_delay[bx] = d
    box_branch = branch('ParaDocaDireto', [box_delay[b] for b in g.boxes], 'bx')
    assert g.boxes == list(range(1, len(g.boxes) + 1)), 'boxes precisam ser numerados de 1 a N'

    hubs = {}
    for dep, code in CHECKOUT_DEPOTS.items():
        if code not in g.blocks:
            continue
        hx, hy, hb = g.hub(code)
        k = cfg.define('EntityDelay', f'Conferencia_{dep}')
        cfg.set(k, 'Points', pts((hb['x'] + 1, hy + 1.2, 1.0), (hb['x'] + hb['w'] - 1, hy + 1.2, 1.0)))
        cfg.set(k, 'Duration', "'this.obj.dk'")
        legs = []
        for bx in g.boxes:
            x = g.box_x[bx]
            leg = cfg.define('EntityDelay', f'C_{dep}_B{bx:02d}')
            cfg.set(leg, 'Points', pts((hb['x'] + hb['w'] - 1, hy, 0.65), (hb['x'] + hb['w'] - 1, g.road_y, 0.65), (x, g.road_y, 0.65), (x, g.stage_top, 0.65)))
            cfg.set(leg, 'Duration', f'{f(LEG_C_MIN)} min')
            cfg.set(leg, 'NextComponent', box_delay[bx])
            legs.append(leg)
        cfg.set(k, 'NextComponent', branch(f'ParaDoca_{dep}', legs, 'bx'))
        hubs[dep] = (k, hx, hy, hb)

    def pick_start(p):
        """(rótulo da rota, ponto na frente da posição, ponto na boca da rua)"""
        if p['usage'] == 'FLOW_RACK':
            xc, y0, y1, off = flows[p['aisle']]
            ch = int(p['bay']) if str(p['bay']).isdigit() else 1
            seg = min(3, int(4 * ((ch - 1) // 2) / max(1, len(flow_locs.get(p['aisle'], [])) // (2 * floors) or 30)))
            ys = y0 + (seg + 0.5) * (y1 - y0) / 4
            return f"F{p['aisle']}_{seg}", (xc, ys, 0), (xc, y0 - 1.0, 0)
        a_no = int(p['aisle'])
        xc, y0, y1, off = g.aisle(a_no)
        try:
            yb, _ = g.bay_y(a_no, int(p['bay']))
        except (ValueError, TypeError):
            yb = (y0 + y1) / 2
        seg = max(0, min(5, int(6 * (yb - y0) / max(1e-6, y1 - y0))))   # 6 trechos por rua
        ys = y0 + (seg + 0.5) * (y1 - y0) / 6
        return f"R{a_no:02d}_{seg}", (xc, ys, 0), (xc, y0 - 1.0, 0)

    by_dep = defaultdict(list)
    for p in picks:
        by_dep[p['deposito']].append(p)
    stats = {'picks': 0, 'trucks': 0, 'replenishments': 0}
    for dep, rows in sorted(by_dep.items()):
        mdep = dep if dep in DEPOT_RGB else 'PESAVEIS'
        via = dep in hubs
        op_proto = proto(f'Separador_{dep}', f'sep_{mdep}', ['idx 0', 'ra 1', 'da 0[min]'], PEOPLE_SCALE)
        ld_proto = proto(f'Carga_{dep}', f'carga_{mdep}', ['idx 0', 'bx 1', 'dk 0[min]', 'db 0[min]'], 1.25)
        legs, ops, loads = {}, [], []
        for p in sorted(rows, key=lambda r: float(r['t_claim'])):
            bx = int(p['box'])
            if bx not in box_delay:
                continue
            tag, start, mouth = pick_start(p)
            ta, tp = op(p['t_claim']), op(p['t_pick'])
            tk = op(p['t_pack']) if p.get('t_pack') else tp
            td = op(p['t_dispatch'])
            key = (tag,) if via else (tag, bx)
            if key not in legs:
                name = cfg.define('EntityDelay', f"V_{dep}_{tag}" + ('' if via else f"_B{bx:02d}"))
                if via:
                    _, hx, hy, hb = hubs[dep]
                    path = [mouth, start, mouth, (mouth[0], hb['y'] + hb['d'] + 1.5, 0), (hb['x'] + 1.5, hy + 1.6, 0)]
                else:
                    x = g.box_x[bx]
                    path = [mouth, start, mouth, (mouth[0], g.road_y, 0), (x + 1.2, g.road_y, 0), (x + 1.2, g.stage_top + 0.5, 0)]
                cfg.set(name, 'Points', pts(*path))
                cfg.set(name, 'Duration', "'this.obj.da'")
                cfg.set(name, 'NextComponent', sink_ops)
                legs[key] = (len(legs) + 1, name)
            ops.append((ta, legs[key][0], max(MIN_DUR, tp - ta)))
            if via:
                dk = max(MIN_DUR, tk - tp)
                loads.append((tp, bx, dk, max(MIN_DUR, td - (tk + LEG_C_MIN))))
            else:
                loads.append((tp, bx, 0.0, max(MIN_DUR, td - tp)))
        if not ops:
            continue
        ops.sort()
        loads.sort()
        brA = branch(f'Rua_{dep}', [n for _, n in sorted(legs.values())], 'ra')
        generator(f'Separacao_{dep}', f'separacao_{dep}', ops, op_proto, [('ra', False), ('da', True)], brA)
        nxt = hubs[dep][0] if via else box_branch
        generator(f'Montagem_{dep}', f'carga_{dep}', loads, ld_proto, [('bx', False), ('dk', True), ('db', True)], nxt)
        stats['picks'] += len(ops)

    # ================= RESSUPRIMENTO =================
    if reps:
        sink_fk = cfg.define('EntitySink', 'FimEmpilhadeira')
        sink_pl = cfg.define('EntitySink', 'PaleteNaApanha')
        fk_legs, pl_legs, fk_rows, pl_rows = {}, {}, [], []
        for r in sorted(reps, key=lambda r: float(r['t_claim'])):
            if r['dst_usage'] == 'FLOW_RACK':
                xc, y0, y1, off = flows[r['dst_aisle']]
                ym, top = (y0 + y1) / 2, floors * FL_H
                tag = f"F{r['dst_aisle']}"
            else:
                a_no = int(r['dst_aisle'])
                xc, y0, y1, off = g.aisle(a_no)
                try:
                    ym, _ = g.bay_y(a_no, int(r['dst_bay']))
                except (ValueError, TypeError):
                    ym = (y0 + y1) / 2
                ym = round((ym - y0) / ((y1 - y0) / 6) - 0.5) * ((y1 - y0) / 6) + y0 + (y1 - y0) / 12
                top = (NL - 1) * LH + 0.3
                tag = f'R{a_no:02d}_{int((ym - y0) // max(1e-6, (y1 - y0) / 6))}'
            if tag not in fk_legs:
                fk = cfg.define('EntityDelay', f'Empilhadeira_{tag}')
                cfg.set(fk, 'Points', pts((xc, y0 - 3, 0), (xc, ym - 2.2, 0), (xc, ym - 2.2, 0.001), (xc, y0 - 3, 0)))
                cfg.set(fk, 'Duration', "'this.obj.da'")
                cfg.set(fk, 'NextComponent', sink_fk)
                fk_legs[tag] = (len(fk_legs) + 1, fk)
                pl = cfg.define('EntityDelay', f'Desce_{tag}')
                cfg.set(pl, 'Points', pts((xc, ym, top), (xc, ym, 0.6)))
                cfg.set(pl, 'Duration', "'this.obj.da'")
                cfg.set(pl, 'NextComponent', sink_pl)
                pl_legs[tag] = (len(pl_legs) + 1, pl)
            ta, d = op(r['t_claim']), max(MIN_DUR * 4, op(r['t_done']) - op(r['t_claim']))
            fk_rows.append((ta, fk_legs[tag][0], d))
            pl_rows.append((ta + 0.35 * d, pl_legs[tag][0], 0.45 * d))
        fk_rows.sort()
        pl_rows.sort()
        fkp = proto('Empilhadeira', 'empilhadeira', ['idx 0', 'ra 1', 'da 0[min]'], PEOPLE_SCALE * 0.9)
        plp = proto('PaleteDescendo', 'carga_GRANDEZA', ['idx 0', 'ra 1', 'da 0[min]'], 1.15)
        generator('Ressuprimento', 'empilhadeira', fk_rows, fkp, [('ra', False), ('da', True)],
                  branch('Rua_Empilhadeira', [n for _, n in sorted(fk_legs.values())], 'ra'))
        generator('PaleteDesce', 'palete_desce', pl_rows, plp, [('ra', False), ('da', True)],
                  branch('Rua_Palete', [n for _, n in sorted(pl_legs.values())], 'ra'))
        stats['replenishments'] = len(fk_rows)

    # ================= CAMINHÕES =================
    tsink = cfg.define('EntitySink', 'Despachado')
    approach = []
    for bx in g.boxes:
        x = g.box_x[bx]
        ap_ = cfg.define('EntityDelay', f'Encosta{bx:02d}')
        dk_ = cfg.define('EntityDelay', f'NoBox{bx:02d}')
        lv_ = cfg.define('EntityDelay', f'Sai{bx:02d}')
        approach.append(ap_)
        cfg.set(ap_, 'Duration', f'{f(TRUCK_MOVE_MIN)} min')
        cfg.set(ap_, 'NextComponent', dk_)
        cfg.set(dk_, 'Duration', "'this.obj.dd'")
        cfg.set(dk_, 'NextComponent', lv_)
        cfg.set(lv_, 'Duration', f'{f(TRUCK_MOVE_MIN)} min')
        cfg.set(lv_, 'NextComponent', tsink)
    # o centro do caminhão depende do comprimento: o trajeto fica no meio-termo e cada tipo usa o seu
    by_type = defaultdict(list)
    for t in trucks:
        by_type[t['veiculo'] if t['veiculo'] in VEHICLE_LEN else 'OUTRO'].append(t)
    yc_truck = g.truck_back - 9.0
    for bx in g.boxes:
        x = g.box_x[bx]
        cfg.set(f'Encosta{bx:02d}', 'Points', pts((x + 9, g.yard_y, 1.95), (x, g.yard_y + 12, 1.95), (x, yc_truck, 1.95)))
        cfg.set(f'NoBox{bx:02d}', 'Points', pts((x, yc_truck, 1.95), (x, yc_truck - 0.01, 1.95)))
        cfg.set(f'Sai{bx:02d}', 'Points', pts((x, yc_truck, 1.95), (x, g.yard_y + 12, 1.95), (x - 9, g.yard_y, 1.95)))
    for vt, rows in sorted(by_type.items()):
        data = []
        for t in rows:
            bx = int(t['box'])
            if bx not in g.box_x:
                continue
            arr = op(t['t_arrive'])
            data.append((max(0.0, arr - TRUCK_MOVE_MIN), bx, max(MIN_DUR, op(t['t_dispatch']) - arr)))
        if not data:
            continue
        data.sort()
        tp_ = proto(f'Caminhao_{vt}', f'cam_{vt}', ['idx 0', 'bx 1', 'dd 0[min]'])
        generator(f'Chegada_{vt}', f'caminhoes_{vt}', data, tp_, [('bx', False), ('dd', True)], branch(f'Box_{vt}', approach, 'bx'))
        stats['trucks'] += len(data)

    # ================= PAINEL E CÂMERAS =================
    def imgmodel(name, rel, transparent=True):
        mm = cfg.define('ImageModel', name)
        cfg.set(mm, 'ImageFile', f"'{rel}'")
        cfg.set(mm, 'Transparent', 'TRUE' if transparent else 'FALSE')
        return mm

    def overlay_img(name, key, pos, align_bottom=False, align_right=False):
        rel, w_, h_ = IMG[key]
        o = cfg.define('OverlayImage', name)
        cfg.set(o, 'DisplayModel', imgmodel(f'IM_{name}', rel))
        cfg.set(o, 'ScreenPosition', pos)
        cfg.set(o, 'ImageSize', f'{w_} {h_}')
        if align_bottom:
            cfg.set(o, 'AlignBottom', 'TRUE')
        if align_right:
            cfg.set(o, 'AlignRight', 'TRUE')

    overlay_img('Cabecalho', 'cabecalho', '0 0')
    overlay_img('Painel', 'painel', '12 12', align_bottom=True, align_right=True)
    overlay_img('Legenda', 'legenda', '12 12', align_bottom=True)
    tmw = cfg.define('TextModel', 'TM_Painel')
    cfg.set(tmw, 'FontColour', '255 255 255')
    tmc = cfg.define('TextModel', 'TM_Relogio')
    cfg.set(tmc, 'FontColour', '255 255 255')
    cfg.set(tmc, 'FontStyle', 'BOLD')
    hh, mm = [int(x) for x in a.start.split(':')]
    base_s = hh * 3600 + mm * 60 - lead * 60
    clock = cfg.define('OverlayText', 'Relogio')
    cfg.set(clock, 'DisplayModel', tmc)
    cfg.set(clock, 'Format', "'%s'")
    cfg.set(clock, 'DataSource', f"'format(\"%02.0f:%02.0f\", floor((this.SimTime/1[s] + {base_s}) / 3600) % 24, floor(((this.SimTime/1[s] + {base_s}) % 3600) / 60))'")
    cfg.set(clock, 'TextHeight', '30')
    cfg.set(clock, 'ScreenPosition', '24 14')
    cfg.set(clock, 'AlignRight', 'TRUE')
    tot = ' + '.join(f'[Separacao_{d}].NumberGenerated' for d in sorted(by_dep))
    rep_expr = '[Ressuprimento].NumberGenerated' if reps else '0'
    for i, (n, src) in enumerate([
        ('Painel1', f"'format(\"Separações bipadas: %.0f     Cargas embarcadas: %.0f\", {tot}, [Embarcado].NumberAdded)'"),
        ('Painel2', f"'format(\"Caminhões despachados: %.0f de {stats['trucks']}     Paletes descidos: %.0f\", [Despachado].NumberAdded, {rep_expr})'"),
        ('Painel3', f"'format(\"Operadores em movimento: %.0f     Posições ocupadas: {occ_total}\", " + ' + '.join(f'[Separacao_{d}].NumberGenerated' for d in sorted(by_dep)) + " - [FimViagem].NumberAdded)'"),
    ]):
        o = cfg.define('OverlayText', n)
        cfg.set(o, 'DisplayModel', tmw)
        cfg.set(o, 'Format', "'%s'")
        cfg.set(o, 'DataSource', src)
        cfg.set(o, 'TextHeight', '13')
        cfg.set(o, 'ScreenPosition', f'34 {92 - 30 * i}')
        cfg.set(o, 'AlignRight', 'TRUE')
        cfg.set(o, 'AlignBottom', 'TRUE')

    def view(name, center, position, show=False, lock2d=False):
        v = cfg.define('View', name)
        cfg.set(v, 'ViewCenter', ' '.join(f(c) for c in center) + ' m')
        cfg.set(v, 'ViewPosition', ' '.join(f(c) for c in position) + ' m')
        cfg.set(v, 'WindowSize', '1500 860')
        cfg.set(v, 'WindowPosition', '0 110')
        cfg.set(v, 'ShowWindow', 'TRUE' if show else 'FALSE')
        cfg.set(v, 'SkyboxImage', f"'{IMG['ceu'][0]}'")
        if lock2d:
            cfg.set(v, 'Lock2D', 'TRUE')

    view('Visao_Geral', (W / 2, D * 0.40, 0), (W * 0.34, -D * 1.0, D * 0.95), show=True)
    view('Docas', (W / 2, 4, 0), (W / 2 - 25, -62, 30))
    fbx = g.blocks.get('FLOWRACK')
    if fbx:
        view('Flowrack_e_Checkouts', (fbx['x'] + fbx['w'] * 0.8, fbx['y'] - 6, 2), (fbx['x'] + fbx['w'] * 1.4, fbx['y'] - 40, 22))
    r18 = g.aisle(18) if 18 in g.aisle_block else None
    if r18:
        view('Corredor_Grandeza', (r18[0], (r18[1] + r18[2]) / 2, 3), (r18[0] + 6, r18[1] - 22, 9))
    # passeio automático da câmera: para em cada ponto e segue para o próximo, o turno todo
    stops = [((W / 2, D * 0.40, 0), (W * 0.34, -D * 1.0, D * 0.95))]
    stops.append(((W / 2, 4, 0), (W / 2 - 25, -62, 30)))
    stops.append(((34, -42, 3), (70, -82, 20)))
    if r18:
        stops.append(((r18[0], (r18[1] + r18[2]) / 2, 3), (r18[0] + 6, r18[1] - 22, 9)))
    if fbx:
        stops.append(((fbx['x'] + fbx['w'] * 0.8, fbx['y'] - 6, 2), (fbx['x'] + fbx['w'] * 1.4, fbx['y'] - 40, 22)))
    bb = g.blocks.get('BLOCADO')
    if bb:
        stops.append(((bb['x'] + bb['w'] / 2, bb['y'] + bb['d'] * 0.4, 1), (bb['x'] - 10, bb['y'] - 28, 24)))
    stops.append(((W * 0.72, D * 0.9, 12), (W * 0.52, D * 0.12, 48)))
    hold, travel = 9.0, 5.0
    kp, kc, t = [], [], 0.0
    while t < run_min + hold + travel:
        for c_, p_ in stops:
            for tt in (t, t + hold):
                kc.append(f'{{ {{ {f(tt)} min }} {{ {f(c_[0])} {f(c_[1])} {f(c_[2])} m }} }}')
                kp.append(f'{{ {{ {f(tt)} min }} {{ {f(p_[0])} {f(p_[1])} {f(p_[2])} m }} }}')
            t += hold + travel
    vt = cfg.define('View', 'Passeio_Automatico')
    cfg.set(vt, 'ViewCenter', ' '.join(f(c) for c in stops[0][0]) + ' m')
    cfg.set(vt, 'ViewPosition', ' '.join(f(c) for c in stops[0][1]) + ' m')
    cfg.set(vt, 'ScriptedViewCenter', '{ ' + ' '.join(kc) + ' }')
    cfg.set(vt, 'ScriptedViewPosition', '{ ' + ' '.join(kp) + ' }')
    cfg.set(vt, 'WindowSize', '1500 860')
    cfg.set(vt, 'WindowPosition', '0 110')
    cfg.set(vt, 'ShowWindow', 'FALSE')
    cfg.set(vt, 'SkyboxImage', f"'{IMG['ceu'][0]}'")
    view('Planta_2D', (W / 2, D / 2 - 15, 0), (W / 2, D / 2 - 15, W * 1.05), lock2d=True)

    common = cfg.text()
    sim_gui = f"""
Simulation RunDuration {{ {f(run_min)} min }}
Simulation RealTime {{ TRUE }}
Simulation RealTimeFactor {{ {int(a.speed)} }}
Simulation ShowModelBuilder {{ FALSE }}
Simulation ShowObjectSelector {{ FALSE }}
Simulation ShowInputEditor {{ FALSE }}
Simulation ShowOutputViewer {{ FALSE }}
Simulation ShowLabels {{ FALSE }}
Simulation ShowEntityFlow {{ FALSE }}
"""
    outputs = ' '.join('{ ' + o + ' }' for o in
                       [f'[Separacao_{d}].NumberGenerated' for d in sorted(by_dep)] + ['[FimViagem].NumberAdded', '[Embarcado].NumberAdded', '[Despachado].NumberAdded'] +
                       (['[Ressuprimento].NumberGenerated', '[PaleteNaApanha].NumberAdded'] if reps else []))
    sim_batch = f"""
Simulation RunDuration {{ {f(run_min)} min }}
Simulation RealTime {{ FALSE }}
Simulation ExitAtStop {{ TRUE }}
Simulation RunOutputList {{ {outputs} }}
"""
    with open(os.path.join(a.out, 'wms_cd.cfg'), 'w', encoding='utf-8') as fh:
        fh.write(common + sim_gui)
    with open(os.path.join(a.out, 'wms_cd_batch.cfg'), 'w', encoding='utf-8') as fh:
        fh.write(common.replace("ShowWindow { TRUE }", "ShowWindow { FALSE }") + sim_batch)
    expected = {'separacoes': stats['picks'], 'caminhoes': stats['trucks'], 'ressuprimentos': stats['replenishments'],
                'posicoes_ocupadas': occ_total, 'por_deposito': {d: len(r) for d, r in by_dep.items()},
                'turno_min': round(shift_min, 1), 'objetos': sum(len(v) for v in cfg.defs.values())}
    json.dump(expected, open(os.path.join(a.out, 'esperado.json'), 'w'), indent=2)
    print(json.dumps(expected, ensure_ascii=False))


if __name__ == '__main__':
    main()
