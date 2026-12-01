"""Gera modelos 3D COLLADA (.dae) simples e coloridos para o JaamSim.

O JaamSim escala o modelo para o Size da entidade, então cada peça é feita em
volta da origem, dentro do cubo unitário [-0.5, 0.5]. Uma peça pode ter várias
caixas coloridas (ex.: caminhão = cavalo + baú).
"""

HEAD = '''<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset><unit name="meter" meter="1"/><up_axis>Z_UP</up_axis></asset>
'''

def _box(x0, y0, z0, x1, y1, z1):
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
         (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    f = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4),
         (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
    n = [(0, 0, -1)] * 2 + [(0, 0, 1)] * 2 + [(0, -1, 0)] * 2 + [(1, 0, 0)] * 2 + [(0, 1, 0)] * 2 + [(-1, 0, 0)] * 2
    return v, f, n


def make_dae(path, parts):
    """parts: lista de ((x0,y0,z0,x1,y1,z1), (r,g,b)) com coordenadas em [-0.5, 0.5] e cor 0–255."""
    effects, materials, geoms, nodes = [], [], [], []
    for i, (bb, rgb) in enumerate(parts):
        r, g, b = (c / 255 for c in rgb)
        effects.append(f'<effect id="e{i}"><profile_COMMON><technique sid="t"><lambert>'
                       f'<diffuse><color>{r:.3f} {g:.3f} {b:.3f} 1</color></diffuse>'
                       f'</lambert></technique></profile_COMMON></effect>')
        materials.append(f'<material id="m{i}"><instance_effect url="#e{i}"/></material>')
        v, f, n = _box(*bb)
        pos = ' '.join(f'{c:.4f}' for p in v for c in p)
        nor = ' '.join(f'{c}' for p in n for c in p)
        idx = ' '.join(f'{f[k][j]} {k}' for k in range(len(f)) for j in range(3))
        geoms.append(f'''<geometry id="g{i}"><mesh>
<source id="g{i}p"><float_array id="g{i}pa" count="24">{pos}</float_array><technique_common><accessor source="#g{i}pa" count="8" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<source id="g{i}n"><float_array id="g{i}na" count="36">{nor}</float_array><technique_common><accessor source="#g{i}na" count="12" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="g{i}v"><input semantic="POSITION" source="#g{i}p"/></vertices>
<triangles material="mat{i}" count="12"><input semantic="VERTEX" source="#g{i}v" offset="0"/><input semantic="NORMAL" source="#g{i}n" offset="1"/><p>{idx}</p></triangles>
</mesh></geometry>''')
        nodes.append(f'<node id="n{i}"><instance_geometry url="#g{i}"><bind_material><technique_common>'
                     f'<instance_material symbol="mat{i}" target="#m{i}"/></technique_common></bind_material></instance_geometry></node>')
    xml = (HEAD + '<library_effects>' + ''.join(effects) + '</library_effects>\n'
           + '<library_materials>' + ''.join(materials) + '</library_materials>\n'
           + '<library_geometries>' + '\n'.join(geoms) + '</library_geometries>\n'
           + '<library_visual_scenes><visual_scene id="s">' + ''.join(nodes) + '</visual_scene></library_visual_scenes>\n'
           + '<scene><instance_visual_scene url="#s"/></scene>\n</COLLADA>\n')
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write(xml)


FULL = (-0.5, -0.5, -0.5, 0.5, 0.5, 0.5)

def solid(path, rgb):
    make_dae(path, [(FULL, rgb)])

def rack(path, rgb, levels):
    """Porta-palete: montantes coloridos + 'levels' longarinas laranja + paletes."""
    parts = []
    beam = (230, 120, 20)
    for k in range(levels):
        z = -0.5 + k / levels
        parts.append(((-0.5, -0.5, z, 0.5, 0.5, z + 0.025), beam))           # longarina/piso do nível
        parts.append(((-0.42, -0.48, z + 0.03, 0.42, 0.48, z + 0.03 + 0.55 / levels), rgb))  # carga
    for y in (-0.5, 0.47):
        parts.append(((-0.5, y, -0.5, 0.5, y + 0.03, 0.5), (40, 60, 120)))   # cabeceiras
    return make_dae(path, parts)

def truck(path, cab_rgb=(20, 30, 120), body_rgb=(235, 235, 240)):
    """Caminhão de ré na doca: baú em +Y (lado da porta), cavalo em -Y."""
    make_dae(path, [((-0.5, -0.25, -0.5, 0.5, 0.5, 0.5), body_rgb),
                    ((-0.45, -0.5, -0.5, 0.45, -0.28, 0.25), cab_rgb)])


# ---------------------------------------------------------------------------
# Malhas em METROS REAIS, agrupadas por cor (uma geometria por cor = leve no JaamSim)
# ---------------------------------------------------------------------------
class Mesh:
    def __init__(self):
        self.by_color = {}
        self.decals = {}   # imagem -> [quads (4 pontos)]
        self.lo = [float('inf')] * 3
        self.hi = [float('-inf')] * 3

    def _grow(self, p):
        for i in range(3):
            self.lo[i] = min(self.lo[i], p[i])
            self.hi[i] = max(self.hi[i], p[i])

    def decal(self, image, p0, p1, p2, p3):
        """Imagem aplicada num retângulo (p0 canto inferior esquerdo, sentido anti-horário visto de frente).
        'image' é o caminho relativo ao .dae (ex.: ../imagens/placa.png)."""
        self.decals.setdefault(image, []).append((p0, p1, p2, p3))
        for p in (p0, p1, p2, p3):
            self._grow(p)

    def box(self, x0, y0, z0, x1, y1, z1, rgb):
        x0, x1 = min(x0, x1), max(x0, x1)
        y0, y1 = min(y0, y1), max(y0, y1)
        z0, z1 = min(z0, z1), max(z0, z1)
        self.by_color.setdefault(tuple(rgb), []).append((x0, y0, z0, x1, y1, z1))
        for i, (a, b) in enumerate(((x0, x1), (y0, y1), (z0, z1))):
            self.lo[i] = min(self.lo[i], a)
            self.hi[i] = max(self.hi[i], b)

    @property
    def size(self):
        return tuple(max(1e-3, self.hi[i] - self.lo[i]) for i in range(3))

    @property
    def center(self):
        return tuple((self.hi[i] + self.lo[i]) / 2 for i in range(3))

    def write(self, path, normalize=True):
        """Grava o .dae. normalize=True cabe no cubo unitário (o JaamSim reescala pelo Size)."""
        c, sz = self.center, self.size
        def tr(p):
            return tuple((p[i] - c[i]) / sz[i] for i in range(3)) if normalize else p
        effects, materials, geoms, nodes = [], [], [], []
        for gi, (rgb, boxes) in enumerate(self.by_color.items()):
            r, g, b = (v / 255 for v in rgb)
            effects.append(f'<effect id="e{gi}"><profile_COMMON><technique sid="t"><lambert>'
                           f'<diffuse><color>{r:.3f} {g:.3f} {b:.3f} 1</color></diffuse></lambert></technique></profile_COMMON></effect>')
            materials.append(f'<material id="m{gi}"><instance_effect url="#e{gi}"/></material>')
            pos, nor, idx = [], [], []
            for bb in boxes:
                v, f, n = _box(*bb)
                base = len(pos) // 3
                for p in v:
                    pos.extend(tr(p))
                nb = len(nor) // 3
                nor.extend(c_ for nn in n for c_ in nn)
                for k, tri in enumerate(f):
                    for j in range(3):
                        idx.extend((base + tri[j], nb + k))
            nv, nn_, nt = len(pos) // 3, len(nor) // 3, len(idx) // 6
            geoms.append(f'''<geometry id="g{gi}"><mesh>
<source id="g{gi}p"><float_array id="g{gi}pa" count="{len(pos)}">{' '.join(f'{x:.4f}' for x in pos)}</float_array><technique_common><accessor source="#g{gi}pa" count="{nv}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<source id="g{gi}n"><float_array id="g{gi}na" count="{len(nor)}">{' '.join(str(x) for x in nor)}</float_array><technique_common><accessor source="#g{gi}na" count="{nn_}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="g{gi}v"><input semantic="POSITION" source="#g{gi}p"/></vertices>
<triangles material="mat{gi}" count="{nt}"><input semantic="VERTEX" source="#g{gi}v" offset="0"/><input semantic="NORMAL" source="#g{gi}n" offset="1"/><p>{' '.join(map(str, idx))}</p></triangles>
</mesh></geometry>''')
            nodes.append(f'<node id="n{gi}"><instance_geometry url="#g{gi}"><bind_material><technique_common>'
                         f'<instance_material symbol="mat{gi}" target="#m{gi}"/></technique_common></bind_material></instance_geometry></node>')
        images = []
        for di, (img, quads) in enumerate(self.decals.items()):
            gi = f'd{di}'
            images.append(f'<image id="img{di}"><init_from>{img}</init_from></image>')
            effects.append(f'<effect id="e{gi}"><profile_COMMON>'
                           f'<newparam sid="surf{di}"><surface type="2D"><init_from>img{di}</init_from></surface></newparam>'
                           f'<newparam sid="samp{di}"><sampler2D><source>surf{di}</source></sampler2D></newparam>'
                           f'<technique sid="t"><lambert><diffuse><texture texture="samp{di}" texcoord="UV0"/></diffuse></lambert></technique></profile_COMMON></effect>')
            materials.append(f'<material id="m{gi}"><instance_effect url="#e{gi}"/></material>')
            pos, uv, nor, idx = [], [0, 0, 1, 0, 1, 1, 0, 1], [], []
            for q, quad in enumerate(quads):
                for p in quad:
                    pos.extend(tr(p))
                a = [quad[1][i] - quad[0][i] for i in range(3)]
                b = [quad[3][i] - quad[0][i] for i in range(3)]
                n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
                ln = max(1e-9, sum(x * x for x in n) ** 0.5)
                nor.extend(x / ln for x in n)
                for tri in ((0, 1, 2), (0, 2, 3)):
                    for j in tri:
                        idx.extend((q * 4 + j, q, j))
            nv = len(pos) // 3
            geoms.append(f'''<geometry id="g{gi}"><mesh>
<source id="g{gi}p"><float_array id="g{gi}pa" count="{len(pos)}">{' '.join(f'{x:.4f}' for x in pos)}</float_array><technique_common><accessor source="#g{gi}pa" count="{nv}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<source id="g{gi}n"><float_array id="g{gi}na" count="{len(nor)}">{' '.join(f'{x:.4f}' for x in nor)}</float_array><technique_common><accessor source="#g{gi}na" count="{len(nor) // 3}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<source id="g{gi}t"><float_array id="g{gi}ta" count="8">{' '.join(map(str, uv))}</float_array><technique_common><accessor source="#g{gi}ta" count="4" stride="2"><param name="S" type="float"/><param name="T" type="float"/></accessor></technique_common></source>
<vertices id="g{gi}v"><input semantic="POSITION" source="#g{gi}p"/></vertices>
<triangles material="mat{gi}" count="{len(quads) * 2}"><input semantic="VERTEX" source="#g{gi}v" offset="0"/><input semantic="NORMAL" source="#g{gi}n" offset="1"/><input semantic="TEXCOORD" source="#g{gi}t" offset="2" set="0"/><p>{' '.join(map(str, idx))}</p></triangles>
</mesh></geometry>''')
            nodes.append(f'<node id="n{gi}"><instance_geometry url="#g{gi}"><bind_material><technique_common>'
                         f'<instance_material symbol="mat{gi}" target="#m{gi}"><bind_vertex_input semantic="UV0" input_semantic="TEXCOORD" input_set="0"/></instance_material>'
                         f'</technique_common></bind_material></instance_geometry></node>')
        xml = (HEAD + ('<library_images>' + ''.join(images) + '</library_images>\n' if images else '')
               + '<library_effects>' + ''.join(effects) + '</library_effects>\n'
               + '<library_materials>' + ''.join(materials) + '</library_materials>\n'
               + '<library_geometries>' + '\n'.join(geoms) + '</library_geometries>\n'
               + '<library_visual_scenes><visual_scene id="s">' + ''.join(nodes) + '</visual_scene></library_visual_scenes>\n'
               + '<scene><instance_visual_scene url="#s"/></scene>\n</COLLADA>\n')
        with open(path, 'w', encoding='utf-8') as fh:
            fh.write(xml)
        return self.center, self.size


WOOD = (156, 112, 64)
STEEL = (45, 70, 140)
BEAM = (235, 120, 25)
SKIN = (205, 150, 110)
VEST = (255, 200, 0)
PANTS = (40, 50, 80)
DARK = (35, 35, 40)
GREY = (150, 150, 155)


def person(m, x, y, z=0.0, vest=VEST):
    """Operador de pé (~1,75 m) com colete, olhando para +Y."""
    m.box(x - 0.18, y - 0.1, z, x - 0.03, y + 0.1, z + 0.85, PANTS)
    m.box(x + 0.03, y - 0.1, z, x + 0.18, y + 0.1, z + 0.85, PANTS)
    m.box(x - 0.24, y - 0.13, z + 0.85, x + 0.24, y + 0.13, z + 1.45, vest)
    m.box(x - 0.32, y - 0.08, z + 0.9, x - 0.24, y + 0.08, z + 1.42, vest)
    m.box(x + 0.24, y - 0.08, z + 0.9, x + 0.32, y + 0.08, z + 1.42, vest)
    m.box(x - 0.12, y - 0.12, z + 1.47, x + 0.12, y + 0.12, z + 1.75, SKIN)


def picker_cart(path, load_rgb):
    """Separador empurrando carrinho com caixas (Miudeza / Nobre)."""
    m = Mesh()
    person(m, 0, -0.55)
    m.box(-0.35, -0.2, 0.15, 0.35, 0.9, 0.2, GREY)          # plataforma
    m.box(-0.35, -0.25, 0.15, 0.35, -0.2, 1.0, GREY)         # alça
    for (x, y) in ((-0.3, -0.15), (0.3, -0.15), (-0.3, 0.85), (0.3, 0.85)):
        m.box(x - 0.05, y - 0.05, 0, x + 0.05, y + 0.05, 0.15, DARK)
    for k, (dx, dy) in enumerate(((-0.17, 0.12), (0.17, 0.12), (-0.17, 0.55), (0.17, 0.55))):
        m.box(dx - 0.15, dy - 0.18, 0.2, dx + 0.15, dy + 0.18, 0.2 + 0.28 + 0.06 * (k % 2), load_rgb)
    m.box(-0.15, 0.2, 0.55, 0.15, 0.5, 0.8, load_rgb)
    return m.write(path)


def picker_jack(path, load_rgb):
    """Separador puxando paleteira com palete montado (Grandeza, Nobre Grandeza, Blocado)."""
    m = Mesh()
    person(m, 0, 1.75)
    m.box(-0.08, 1.2, 0.1, 0.08, 1.3, 1.05, DARK)            # timão
    m.box(-0.35, -0.6, 0.0, 0.35, 1.25, 0.08, (200, 40, 40))  # garfos
    m.box(-0.6, -0.6, 0.08, 0.6, 0.6, 0.22, WOOD)            # palete
    m.box(-0.55, -0.55, 0.22, 0.55, 0.55, 1.1, load_rgb)     # carga
    m.box(-0.55, -0.55, 1.1, 0.55, 0.55, 1.14, (235, 235, 235))  # filme
    return m.write(path)


def forklift(path):
    """Empilhadeira retrátil com palete nos garfos (garfos para +Y)."""
    m = Mesh()
    YEL = (250, 185, 20)
    m.box(-0.6, -1.6, 0.15, 0.6, 0.1, 1.1, YEL)              # chassi
    m.box(-0.6, -1.6, 1.1, 0.6, -0.9, 2.1, YEL)              # contrapeso/cabine
    m.box(-0.55, -0.9, 2.05, 0.55, 0.0, 2.15, DARK)          # teto de proteção
    for x in (-0.5, 0.45):
        m.box(x, -0.9, 1.1, x + 0.05, -0.85, 2.05, DARK)     # colunas
    for (x, y) in ((-0.6, -1.3), (0.45, -1.3), (-0.6, 0.0), (0.45, 0.0)):
        m.box(x, y - 0.25, 0, x + 0.15, y + 0.25, 0.4, DARK) # rodas
    m.box(-0.45, 0.1, 0.0, -0.35, 0.25, 3.2, GREY)           # torre
    m.box(0.35, 0.1, 0.0, 0.45, 0.25, 3.2, GREY)
    person(m, 0, -0.5, 0.35, vest=(255, 120, 0))
    m.box(-0.35, 0.25, 0.45, 0.35, 1.45, 0.5, DARK)          # garfos
    m.box(-0.6, 0.25, 0.5, 0.6, 1.45, 0.64, WOOD)            # palete
    m.box(-0.55, 0.3, 0.64, 0.55, 1.4, 1.75, (60, 110, 200)) # carga
    return m.write(path)


def pallet_load(path, load_rgb):
    """Palete montado (carga esperando na doca)."""
    m = Mesh()
    m.box(-0.6, -0.5, 0, 0.6, 0.5, 0.14, WOOD)
    m.box(-0.56, -0.46, 0.14, 0.56, 0.46, 1.25, load_rgb)
    m.box(-0.56, -0.46, 1.25, 0.56, 0.46, 1.29, (235, 235, 235))
    return m.write(path)


def truck2(path, length, cab_rgb=(25, 40, 130), body_rgb=(238, 238, 242), stripe=(250, 200, 20),
           stripe2=None, side_image=None):
    """Caminhão de ré: baú em +Y (porta da doca), cavalo em -Y, rodas, para-brisa e faixas.
    side_image: imagem (caminho relativo ao .dae) aplicada nas duas laterais do baú."""
    m = Mesh()
    L = length
    cab = min(2.4, max(1.6, L * 0.18))
    w = 2.5
    yb0 = -L / 2 + cab + 0.2
    m.box(-w / 2, yb0, 1.0, w / 2, L / 2, 3.9, body_rgb)       # baú
    m.box(-w / 2 - 0.01, yb0, 1.05, w / 2 + 0.01, L / 2, 1.3, stripe)  # faixa inferior
    if stripe2:
        m.box(-w / 2 - 0.01, yb0, 1.3, w / 2 + 0.01, L / 2, 1.45, stripe2)
    m.box(-w / 2 - 0.005, yb0, 3.75, w / 2 + 0.005, L / 2, 3.93, cab_rgb)  # friso superior
    if side_image:
        pw = min(L - cab - 1.0, 3 * 2.1)          # placa 3:1
        ph = pw / 3
        yc = (yb0 + L / 2) / 2
        zc = 1.55 + (3.7 - 1.55) / 2
        x = w / 2 + 0.02
        m.decal(side_image, (x, yc - pw / 2, zc - ph / 2), (x, yc + pw / 2, zc - ph / 2), (x, yc + pw / 2, zc + ph / 2), (x, yc - pw / 2, zc + ph / 2))
        x = -w / 2 - 0.02
        m.decal(side_image, (x, yc + pw / 2, zc - ph / 2), (x, yc - pw / 2, zc - ph / 2), (x, yc - pw / 2, zc + ph / 2), (x, yc + pw / 2, zc + ph / 2))
    m.box(-w / 2 + 0.05, L / 2 - 0.02, 1.05, w / 2 - 0.05, L / 2 + 0.02, 3.85, (210, 210, 215))  # portas
    m.box(-w / 2, -L / 2, 0.9, w / 2, -L / 2 + cab, 3.2, cab_rgb)             # cabine
    m.box(-w / 2 + 0.15, -L / 2 - 0.02, 2.1, w / 2 - 0.15, -L / 2 + 0.02, 2.95, (90, 140, 190))  # para-brisa
    m.box(-w / 2 + 0.2, -L / 2 + 0.2, 0.55, w / 2 - 0.2, L / 2 - 0.3, 1.0, DARK)  # chassi
    # detalhes do cavalo: grade, faróis, para-choque, retrovisores, defletor e tanque
    yf = -L / 2
    m.box(-0.75, yf - 0.04, 1.15, 0.75, yf + 0.02, 1.85, (60, 62, 70))           # grade
    for x in (-1.05, 0.75):
        m.box(x, yf - 0.05, 1.25, x + 0.3, yf + 0.02, 1.5, (250, 245, 200))      # faróis
    m.box(-w / 2 - 0.02, yf - 0.15, 0.6, w / 2 + 0.02, yf + 0.1, 0.95, (180, 182, 188))  # para-choque
    for x in (-w / 2 - 0.35, w / 2 + 0.2):
        m.box(x, yf + 0.25, 2.2, x + 0.15, yf + 0.4, 2.8, DARK)                  # retrovisores
    m.box(-w / 2 + 0.1, yf + 0.3, 3.2, w / 2 - 0.1, yf + cab - 0.1, 3.6, cab_rgb)  # defletor
    m.box(w / 2 - 0.1, yf + cab * 0.55, 0.55, w / 2 + 0.05, yf + cab + 0.1, 0.95, (200, 202, 208))  # tanque
    m.box(-w / 2 - 0.01, yf + 0.3, 2.0, w / 2 + 0.01, yf + cab * 0.55, 2.9, (90, 140, 190))  # vidros laterais
    axles = [-L / 2 + 0.7] + ([L / 2 - 1.2, L / 2 - 2.4] if L > 9 else [L / 2 - 1.2])
    for y in axles:
        for x in (-w / 2 - 0.05, w / 2 - 0.35):
            m.box(x, y - 0.5, 0, x + 0.4, y + 0.5, 1.0, DARK)
    return m.write(path)


def cabin(path, w, d, h=2.6):
    """Central de supervisão: cabine com faixa de vidro."""
    m = Mesh()
    m.box(-w / 2, -d / 2, 0, w / 2, d / 2, h, (245, 170, 40))
    m.box(-w / 2 - 0.02, -d / 2 - 0.02, h * 0.45, w / 2 + 0.02, d / 2 + 0.02, h * 0.8, (120, 170, 210))
    m.box(-w / 2 - 0.1, -d / 2 - 0.1, h, w / 2 + 0.1, d / 2 + 0.1, h + 0.15, (90, 90, 95))
    return m.write(path)
