"""Modelos 3D da torre (operador, empilhadeira, jet, jetão, paleteira, carrinho) feitos no Blender.

Roda sem abrir o Blender (módulo bpy):  python3 modelagem/modelos.py web-control-tower/models
Gera um .glb por modelo. Convenções:
  - metros; frente do modelo para +Y no Blender (vira -Z na torre, igual aos modelos antigos);
  - cada peça já sai com a cor gravada nos vértices (COLOR_0), poucos materiais por modelo;
  - partes que se mexem viram nós com nome: Garfos, MastroInterno;
  - o operador tem esqueleto e animações: Andar, Parado, Empurrar, Carregar, Sentado, Plataforma.
"""
import math
import os
import sys

import bpy  # noqa: I001  (bpy precisa vir antes do bmesh)
import bmesh
from mathutils import Matrix, Quaternion, Vector

OUT = sys.argv[1] if len(sys.argv) > 1 else '.'
PREVIA = '--previa' in sys.argv
os.makedirs(OUT, exist_ok=True)


# ======================================================================= básico
def lin(hexcor):
    h = hexcor.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c) + (1.0,)


def limpar():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30


def material(nome, rough=0.55, metal=0.0, emissao=None, forca=2.0):
    m = bpy.data.materials.get(nome)
    if m:
        return m
    m = bpy.data.materials.new(nome)
    try:
        m.use_nodes = True
    except Exception:
        pass
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    vc = nt.nodes.new('ShaderNodeVertexColor')
    vc.layer_name = 'Col'
    nt.links.new(vc.outputs['Color'], bsdf.inputs['Base Color'])
    if emissao:
        bsdf.inputs['Emission Color'].default_value = lin(emissao)
        bsdf.inputs['Emission Strength'].default_value = forca
    return m


class Peca:
    """Junta várias formas num só objeto (uma malha, poucos materiais), com cor por vértice."""

    def __init__(self, nome, mats):
        self.nome = nome
        self.mats = mats            # lista de nomes de material, na ordem dos slots
        self.bm = bmesh.new()

    def add(self, bm, mat, cor, bev_faces=()):
        idx = self.mats.index(mat)
        col = bm.loops.layers.float_color.get('Col') or bm.loops.layers.float_color.new('Col')
        c = lin(cor) if isinstance(cor, str) else cor
        bev = set(bev_faces)
        for f in bm.faces:
            f.material_index = idx
            f.smooth = True
            for lp in f.loops:
                lp[col] = c
        for e in bm.edges:
            if len(e.link_faces) != 2:
                e.smooth = False
                continue
            a, b = e.link_faces
            ang = a.normal.angle(b.normal, 0.0)
            e.smooth = not (ang > math.radians(40) or ((a in bev) != (b in bev) and ang > math.radians(1)))
        me = bpy.data.meshes.new('tmp')
        bm.to_mesh(me)
        bm.free()
        self.bm.from_mesh(me)
        bpy.data.meshes.remove(me)

    def objeto(self, pai=None):
        me = bpy.data.meshes.new(self.nome)
        self.bm.to_mesh(me)
        self.bm.free()
        for n in self.mats:
            me.materials.append(bpy.data.materials[n])
        if 'Col' in me.color_attributes:
            me.color_attributes.active_color_name = 'Col'
            me.color_attributes.render_color_index = me.color_attributes.find('Col')
        o = bpy.data.objects.new(self.nome, me)
        bpy.context.scene.collection.objects.link(o)
        if pai:
            o.parent = pai
        return o


def _xf(bm, loc=(0, 0, 0), rot=(0, 0, 0), escala=None):
    if escala:
        bmesh.ops.scale(bm, vec=escala, verts=bm.verts)
    m = Matrix.Translation(loc) @ (Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X'))
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)


def caixa(p, tam, loc, mat, cor, bevel=0.0, seg=3, rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=tam, verts=bm.verts)
    bev = []
    if bevel:
        r = bmesh.ops.bevel(bm, geom=list(bm.edges) + list(bm.verts), offset=min(bevel, min(tam) * 0.45), segments=seg, profile=0.5, affect='EDGES')
        bev = r['faces']
    _xf(bm, loc, rot)
    p.add(bm, mat, cor, bev)


def cilindro(p, r, h, loc, mat, cor, rot=(0, 0, 0), seg=24, r2=None, bevel=0.0, bseg=3):
    """Cilindro em pé (eixo Z), depois girado."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
    bev = []
    if bevel:
        caps = [e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-6 and abs(abs(e.verts[0].co.z) - h / 2) < 1e-6]
        bev = bmesh.ops.bevel(bm, geom=caps, offset=bevel, segments=bseg, profile=0.5, affect='EDGES')['faces']
    _xf(bm, loc, rot)
    p.add(bm, mat, cor, bev)


def tubo(p, a, b, r, mat, cor, seg=12):
    a, b = Vector(a), Vector(b)
    d = b - a
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r, depth=d.length)
    q = Vector((0, 0, 1)).rotation_difference(d.normalized())
    bmesh.ops.transform(bm, matrix=Matrix.Translation((a + b) / 2) @ q.to_matrix().to_4x4(), verts=bm.verts)
    p.add(bm, mat, cor)


def esfera(p, r, loc, mat, cor, escala=(1, 1, 1), seg=20, aneis=12, metade=False):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=aneis, radius=r)
    if metade:
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -1e-4], context='VERTS')
    _xf(bm, loc, (0, 0, 0), escala)
    p.add(bm, mat, cor)


def toro(p, R, r, loc, mat, cor, rot=(0, 0, 0), seg=28, sseg=8):
    bm = bmesh.new()
    grade = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        anel = []
        for j in range(sseg):
            b = 2 * math.pi * j / sseg
            anel.append(bm.verts.new(((R + r * math.cos(b)) * math.cos(a), (R + r * math.cos(b)) * math.sin(a), r * math.sin(b))))
        grade.append(anel)
    for i in range(seg):
        for j in range(sseg):
            bm.faces.new((grade[i][j], grade[(i + 1) % seg][j], grade[(i + 1) % seg][(j + 1) % sseg], grade[i][(j + 1) % sseg]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _xf(bm, loc, rot)
    p.add(bm, mat, cor)


def perfil(p, pts, larg, loc, mat, cor, rot=(0, 0, 0), bevel=0.0):
    """Extruda um polígono (pontos em Y,Z) na largura X: laterais de corpo, contrapeso, para-lama."""
    bm = bmesh.new()
    vs = [bm.verts.new((-larg / 2, y, z)) for y, z in pts]
    f = bm.faces.new(vs)
    r = bmesh.ops.extrude_face_region(bm, geom=[f])
    nv = [g for g in r['geom'] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, vec=(larg, 0, 0), verts=nv)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bev = []
    if bevel:
        bev = bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, profile=0.5, affect='EDGES', clamp_overlap=True)['faces']
    _xf(bm, loc, rot)
    p.add(bm, mat, cor, bev)


def roda(p, r, larg, loc, cor_aro='#c9ced6', aro=0.62, eixo='X'):
    rot = (0, math.pi / 2, 0) if eixo == 'X' else (math.pi / 2, 0, 0)
    cilindro(p, r, larg, loc, 'Borracha', '#18191b', rot, seg=28, bevel=min(r, larg) * 0.28)
    lado = larg / 2 + 0.002
    for s in (-1, 1):
        off = Vector((s * lado, 0, 0)) if eixo == 'X' else Vector((0, s * lado, 0))
        cilindro(p, r * aro, 0.012, Vector(loc) + off, 'Metal', cor_aro, rot, seg=20)
        cilindro(p, r * 0.22, 0.03, Vector(loc) + off * 1.05, 'Metal', '#8a9099', rot, seg=12)


def exportar(nome, animacoes=False):
    caminho = os.path.join(OUT, nome + '.glb')
    kw = dict(filepath=caminho, export_format='GLB', export_apply=True, export_yup=True,
              export_animations=animacoes, export_materials='EXPORT', export_extras=False, use_selection=False)
    if animacoes:
        kw.update(export_animation_mode='ACTIONS', export_force_sampling=True, export_optimize_animation_size=True)
    try:
        bpy.ops.export_scene.gltf(**kw, export_vertex_color='MATERIAL', export_attributes=True)
    except TypeError:
        bpy.ops.export_scene.gltf(**kw)
    print(f'{caminho}: {os.path.getsize(caminho) / 1024:.0f} KB')


def previa(nome, alvo=(0, 0, 0.9), dist=4.0, az=35, el=15, frame=None):
    if not PREVIA:
        return
    sc = bpy.context.scene
    if frame is not None:
        sc.frame_set(frame)
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.light = 'STUDIO'
    sc.display.shading.color_type = 'VERTEX'
    sc.display.shading.show_cavity = True
    sc.display.shading.show_shadows = True
    sc.render.resolution_x, sc.render.resolution_y = 640, 640
    sc.render.filepath = f'/tmp/previa/{nome}.png'
    cam = bpy.data.objects.get('CamPrevia')
    if not cam:
        cam = bpy.data.objects.new('CamPrevia', bpy.data.cameras.new('CamPrevia'))
        sc.collection.objects.link(cam)
    a, e = math.radians(az), math.radians(el)
    alvo = Vector(alvo)
    cam.location = alvo + Vector((math.sin(a) * math.cos(e), math.cos(a) * math.cos(e), math.sin(e))) * dist
    cam.rotation_euler = (alvo - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = 50
    sc.camera = cam
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam)


# ======================================================================= operador
COR = dict(pele='#b07c5a', camisa='#3b4250', calca='#283247', botina='#2c2119', cinto='#1d1b19',
           colete='#fac800', refletivo='#d8dde2', capacete='#f4f4ef', cabelo='#1e1915')

OSSOS = {  # nome: (cabeça, cauda, pai, raio para o peso)
    'quadril': ((0, 0, 0.94), (0, 0, 1.10), None, 0.15),
    'coluna': ((0, 0, 1.10), (0, 0, 1.30), 'quadril', 0.14),
    'peito': ((0, 0, 1.30), (0, 0, 1.49), 'coluna', 0.15),
    'pescoco': ((0, 0, 1.49), (0, 0.01, 1.57), 'peito', 0.05),
    'cabeca': ((0, 0.01, 1.57), (0, 0.01, 1.80), 'pescoco', 0.10),
}
for s, L in ((1, 'E'), (-1, 'D')):
    OSSOS.update({
        f'braco.{L}': ((s * 0.175, -0.005, 1.425), (s * 0.235, -0.01, 1.16), 'peito', 0.05),
        f'antebraco.{L}': ((s * 0.235, -0.01, 1.16), (s * 0.265, 0.02, 0.92), f'braco.{L}', 0.04),
        f'mao.{L}': ((s * 0.265, 0.02, 0.92), (s * 0.27, 0.035, 0.80), f'antebraco.{L}', 0.035),
        f'coxa.{L}': ((s * 0.095, 0, 0.93), (s * 0.10, 0.012, 0.51), 'quadril', 0.08),
        f'canela.{L}': ((s * 0.10, 0.012, 0.51), (s * 0.10, -0.015, 0.10), f'coxa.{L}', 0.055),
        f'pe.{L}': ((s * 0.10, -0.015, 0.10), (s * 0.10, 0.15, 0.05), f'canela.{L}', 0.045),
    })


def corpo_skin():
    """Corpo inteiro pelo modificador Skin (esqueleto de vértices com raios) + subdivisão: forma orgânica."""
    pts = {  # nome: (posição, raio x, raio y)
        'pelve': ((0, 0, 0.97), 0.155, 0.105), 'cintura': ((0, 0, 1.12), 0.138, 0.098),
        'peito': ((0, 0.008, 1.30), 0.168, 0.112), 'ombros': ((0, 0, 1.43), 0.150, 0.092),
        'pescoco': ((0, 0.005, 1.52), 0.058, 0.058), 'queixo': ((0, 0.012, 1.585), 0.05, 0.05),
    }
    for s, L in ((1, 'E'), (-1, 'D')):
        pts.update({
            f'ombro{L}': ((s * 0.178, -0.005, 1.425), 0.064, 0.060), f'cotovelo{L}': ((s * 0.235, -0.01, 1.16), 0.046, 0.046),
            f'punho{L}': ((s * 0.265, 0.02, 0.92), 0.034, 0.030), f'dedos{L}': ((s * 0.272, 0.035, 0.815), 0.026, 0.042),
            f'quadril{L}': ((s * 0.095, 0, 0.94), 0.094, 0.094), f'joelho{L}': ((s * 0.10, 0.012, 0.51), 0.064, 0.066),
            f'tornozelo{L}': ((s * 0.10, -0.015, 0.105), 0.050, 0.055), f'bico{L}': ((s * 0.10, 0.165, 0.048), 0.050, 0.048),
        })
    nomes = list(pts)
    arestas = [('pelve', 'cintura'), ('cintura', 'peito'), ('peito', 'ombros'), ('ombros', 'pescoco'), ('pescoco', 'queixo')]
    for L in 'ED':
        arestas += [('ombros', f'ombro{L}'), (f'ombro{L}', f'cotovelo{L}'), (f'cotovelo{L}', f'punho{L}'), (f'punho{L}', f'dedos{L}'),
                    ('pelve', f'quadril{L}'), (f'quadril{L}', f'joelho{L}'), (f'joelho{L}', f'tornozelo{L}'), (f'tornozelo{L}', f'bico{L}')]
    me = bpy.data.meshes.new('esq')
    me.from_pydata([pts[n][0] for n in nomes], [(nomes.index(a), nomes.index(b)) for a, b in arestas], [])
    o = bpy.data.objects.new('esq', me)
    bpy.context.scene.collection.objects.link(o)
    o.modifiers.new('skin', 'SKIN')
    for i, n in enumerate(nomes):
        sv = me.skin_vertices[0].data[i]
        sv.radius = (pts[n][1], pts[n][2])
        sv.use_root = n == 'pelve'
    sub = o.modifiers.new('sub', 'SUBSURF')
    sub.levels = 2
    dg = bpy.context.evaluated_depsgraph_get()
    novo = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    bpy.data.objects.remove(o)
    bm = bmesh.new()
    bm.from_mesh(novo)
    bpy.data.meshes.remove(novo)
    return bm


def regiao_corpo(c):
    x, z = abs(c.x), c.z
    if z < 0.145:
        return 'botina'
    if z > 1.49:
        return 'pele'
    braco = x > 0.168 and z > 0.78 and (z < 1.36 or x > 0.2)
    if braco:
        return 'camisa' if z > 1.27 else 'pele'
    if z < 0.965:
        return 'calca'
    if z < 1.005:
        return 'cinto'
    return 'camisa'


def operador():
    limpar()
    material('Corpo', rough=0.78)
    p = Peca('Operador', ['Corpo'])

    # corpo: cada face pintada conforme a região (botina, calça, cinto, camisa, pele)
    bm = corpo_skin()
    col = bm.loops.layers.float_color.new('Col')
    for f in bm.faces:
        cor = lin(COR[regiao_corpo(f.calc_center_median())])
        for lp in f.loops:
            lp[col] = cor
        f.smooth = True
    for e in bm.edges:
        e.smooth = True
    me = bpy.data.meshes.new('tmp'); bm.to_mesh(me); bm.free(); p.bm.from_mesh(me); bpy.data.meshes.remove(me)

    # colete: casca do tronco 1,4 cm para fora, com duas faixas refletivas e alças sobre os ombros
    bm = corpo_skin()
    fora = [f for f in bm.faces if not (0.975 < f.calc_center_median().z < 1.455 and abs(f.calc_center_median().x) < 0.172)]
    bmesh.ops.delete(bm, geom=fora, context='FACES')
    for v in bm.verts:
        v.co += v.normal * 0.02
    colete_faces = list(bm.faces)
    me = bpy.data.meshes.new('tmp'); bm.to_mesh(me); bm.free()
    bm = bmesh.new(); bm.from_mesh(me); bpy.data.meshes.remove(me)
    col = bm.loops.layers.float_color.new('Col')
    marca = bm.verts.layers.float.new('colete')
    for f in bm.faces:
        z = f.calc_center_median().z
        ref = 1.055 < z < 1.095 or 1.165 < z < 1.205
        for lp in f.loops:
            lp[col] = lin(COR['refletivo'] if ref else COR['colete'])
            lp.vert[marca] = 0.0 if ref else 1.0
        f.smooth = True
    me = bpy.data.meshes.new('tmp'); bm.to_mesh(me); bm.free(); p.bm.from_mesh(me); bpy.data.meshes.remove(me)
    del colete_faces

    # cabeça, orelhas, nariz, nuca de cabelo, capacete com aba
    esfera(p, 1.0, (0, 0.012, 1.665), 'Corpo', COR['pele'], escala=(0.088, 0.104, 0.118), seg=24, aneis=16)
    for s in (-1, 1):
        esfera(p, 1.0, (s * 0.087, 0.0, 1.655), 'Corpo', COR['pele'], escala=(0.014, 0.024, 0.034), seg=10, aneis=6)
    esfera(p, 1.0, (0, 0.112, 1.65), 'Corpo', COR['pele'], escala=(0.016, 0.022, 0.028), seg=10, aneis=6)
    esfera(p, 1.0, (0, -0.01, 1.70), 'Corpo', COR['cabelo'], escala=(0.092, 0.104, 0.07), seg=20, aneis=10, metade=True)
    esfera(p, 1.0, (0, 0.002, 1.705), 'Corpo', COR['capacete'], escala=(0.122, 0.138, 0.112), seg=28, aneis=14, metade=True)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=24, radius1=1.0, radius2=1.0, depth=0.01)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.y < 0.2], context='VERTS')
    _xf(bm, (0, 0.03, 1.712), (math.radians(-8), 0, 0), (0.115, 0.13, 1))
    p.add(bm, 'Corpo', COR['capacete'])
    caixa(p, (0.03, 0.2, 0.018), (0, 0.0, 1.806), 'Corpo', COR['capacete'], bevel=0.007)   # friso do casco

    obj = p.objeto()
    # fita do colete no topo da malha: vira o atributo _COLETE (a torre troca a cor do colete por função)
    attr = obj.data.attributes.get('colete')
    if attr:
        attr.name = '_COLETE'

    # esqueleto
    arm_data = bpy.data.armatures.new('Esqueleto')
    arm = bpy.data.objects.new('Esqueleto', arm_data)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    for nome, (h, t, pai, _) in OSSOS.items():
        b = arm_data.edit_bones.new(nome)
        b.head, b.tail = h, t
        b.roll = 0
        if pai:
            b.parent = arm_data.edit_bones[pai]
            b.use_connect = (Vector(arm_data.edit_bones[pai].tail) - Vector(h)).length < 1e-4
    bpy.ops.object.mode_set(mode='OBJECT')

    # pesos: distância ao osso descontando a espessura (tronco grosso não "puxa" o braço e vice-versa)
    def dist_seg(pt, a, b):
        a, b = Vector(a), Vector(b)
        ab = b - a
        t = max(0.0, min(1.0, (pt - a).dot(ab) / ab.length_squared))
        return (pt - (a + ab * t)).length
    grupos = {n: obj.vertex_groups.new(name=n) for n in OSSOS}
    for v in obj.data.vertices:
        pt = v.co
        if pt.z > 1.585 and abs(pt.x) < 0.16:
            grupos['cabeca'].add([v.index], 1.0, 'REPLACE')
            continue
        ds = []
        for n, (h, t, _, r) in OSSOS.items():
            if n == 'cabeca':
                continue
            lado = n.endswith('.E') and pt.x < -0.02 or n.endswith('.D') and pt.x > 0.02
            if lado:
                continue
            ds.append((max(1e-4, dist_seg(pt, h, t) - r * 0.85), n))
        ds.sort()
        top = ds[:2]
        ws = [1 / (d ** 3) for d, _ in top]
        soma = sum(ws)
        for w, (_, n) in zip(ws, top):
            if w / soma > 0.02:
                grupos[n].add([v.index], w / soma, 'REPLACE')
    obj.parent = arm
    mod = obj.modifiers.new('esqueleto', 'ARMATURE')
    mod.object = arm

    animacoes(arm)
    previa('operador_andar', alvo=(0, 0, 1.0), dist=3.0, az=30, el=10, frame=8)
    previa('operador_lado', alvo=(0, 0, 1.0), dist=3.0, az=90, el=5, frame=0)
    arm.animation_data.action = bpy.data.actions['Empurrar']
    previa('operador_empurrar', alvo=(0, 0, 1.0), dist=3.0, az=70, el=10, frame=5)
    arm.animation_data.action = bpy.data.actions['Sentado']
    previa('operador_sentado', alvo=(0, 0, 0.9), dist=3.0, az=70, el=10, frame=5)
    arm.animation_data.action = bpy.data.actions['Andar']
    exportar('operador', animacoes=True)


def rot_mundo(arm, osso, eixo, ang):
    """Rotação no eixo do mundo convertida para o espaço do osso (todas as poses são no plano do passo)."""
    R = arm.data.bones[osso].matrix_local.to_quaternion()
    return R.inverted() @ Quaternion(eixo, ang) @ R


def animacoes(arm):
    X, Z = Vector((1, 0, 0)), Vector((0, 0, 1))
    pb = arm.pose.bones
    for b in pb:
        b.rotation_mode = 'QUATERNION'
    arm.animation_data_create()

    def acao(nome, n, pose):
        act = bpy.data.actions.new(nome)
        act.use_fake_user = True
        arm.animation_data.action = act
        for f in range(n + 1):
            ph = 2 * math.pi * f / n
            for b in pb:
                b.rotation_quaternion = Quaternion()
                b.location = (0, 0, 0)
            pose(ph)
            for b in pb:
                b.keyframe_insert('rotation_quaternion', frame=f)
                if b.name == 'quadril':
                    b.keyframe_insert('location', frame=f)
        arm.animation_data.action = None

    def gira(osso, ang, eixo=X):
        q = rot_mundo(arm, osso, eixo, ang)
        pb[osso].rotation_quaternion = q @ pb[osso].rotation_quaternion

    def pernas(ph, passo=0.42, joelho=0.75):
        for L, d in (('E', 0), ('D', math.pi)):
            t = ph + d
            coxa = passo * math.sin(t)
            jo = -(0.08 + joelho * max(0.0, math.cos(t)) ** 1.4)
            gira(f'coxa.{L}', coxa)
            gira(f'canela.{L}', jo)
            gira(f'pe.{L}', -(coxa + jo) * 0.75 + 0.05 * math.sin(t))
        pb['quadril'].location = (0, 0.022 * math.cos(2 * ph), 0)   # sobe e desce (Y do osso = vertical)
        gira('quadril', 0.07 * math.sin(ph), Z)
        gira('peito', -0.11 * math.sin(ph), Z)

    def andar(ph):
        pernas(ph)
        for L, d in (('E', math.pi), ('D', 0)):
            a = 0.34 * math.sin(ph + d)
            gira(f'braco.{L}', a)
            gira(f'antebraco.{L}', 0.22 + 0.25 * max(0.0, a))
        gira('coluna', -0.03)

    def parado(ph):
        gira('peito', 0.015 * math.sin(ph))
        gira('cabeca', 0.05 * math.sin(ph * 0.5 + 1), Z)
        for L, s in (('E', 1), ('D', -1)):
            gira(f'braco.{L}', 0.04, Vector((0, 1, 0)))
            gira(f'antebraco.{L}', 0.18 + 0.02 * math.sin(ph))

    def empurrar(ph):
        pernas(ph, passo=0.36, joelho=0.65)
        gira('coluna', -0.10)
        for L in 'ED':
            gira(f'braco.{L}', 0.62)
            gira(f'antebraco.{L}', 0.75)
            gira(f'mao.{L}', -0.3)

    def carregar(ph):
        pernas(ph, passo=0.34, joelho=0.6)
        gira('coluna', 0.04)
        for L in 'ED':
            gira(f'braco.{L}', 0.32)
            gira(f'antebraco.{L}', 1.45)
            gira(f'mao.{L}', -0.25)

    def sentado(ph):
        for L in 'ED':
            gira(f'coxa.{L}', 1.42)
            gira(f'canela.{L}', -1.30)
            gira(f'pe.{L}', -0.1)
            gira(f'braco.{L}', 0.55)
            gira(f'antebraco.{L}', 0.75)
        gira('cabeca', 0.08 * math.sin(ph * 0.5), Z)

    def plataforma(ph):
        for L in 'ED':
            gira(f'coxa.{L}', 0.06)
            gira(f'canela.{L}', -0.12)
            gira(f'pe.{L}', 0.06)
        gira('braco.D', 0.75)
        gira('antebraco.D', 0.65)
        gira('braco.E', 0.55)
        gira('antebraco.E', 0.85)
        gira('peito', 0.012 * math.sin(ph))

    acao('Andar', 30, andar)
    acao('Parado', 90, parado)
    acao('Empurrar', 34, empurrar)
    acao('Carregar', 34, carregar)
    acao('Sentado', 90, sentado)
    acao('Plataforma', 90, plataforma)
    arm.animation_data.action = bpy.data.actions['Andar']


# ======================================================================= máquinas
LARANJA, PRETO, GRAFITE, ACO, CROMO = '#f07c16', '#1c1d20', '#33363b', '#6c727b', '#c9ced6'
MATS_MAQ = ['Pintura', 'Metal', 'Borracha', 'LuzBranca', 'LuzVermelha', 'Giroflex']


def materiais_maquina():
    material('Pintura', rough=0.42, metal=0.15)
    material('Metal', rough=0.32, metal=0.85)
    material('Borracha', rough=0.92)
    material('LuzBranca', rough=0.2, emissao='#fff4d6', forca=3.0)
    material('LuzVermelha', rough=0.3, emissao='#e01818', forca=2.0)
    material('Giroflex', rough=0.3, emissao='#ff9a10', forca=3.0)


def no(nome, pai=None):
    e = bpy.data.objects.new(nome, None)
    bpy.context.scene.collection.objects.link(e)
    if pai:
        e.parent = pai
    return e


def garfo(p, x, y0, comp, alt_haste=0.62, larg=0.12, esp=0.045):
    """Garfo em L: haste vertical na placa e lâmina que afina na ponta."""
    caixa(p, (larg, esp, alt_haste), (x, y0, alt_haste / 2 + 0.02), 'Metal', ACO, bevel=0.008)
    perfil(p, [(0, 0), (comp - 0.12, 0), (comp, 0.012), (comp, esp - 0.02), (comp - 0.12, esp), (0, esp)], larg, (x, y0, 0.02), 'Metal', ACO, bevel=0.004)


def empilhadeira():
    limpar()
    materiais_maquina()
    raiz = no('Empilhadeira')
    p = Peca('Corpo', MATS_MAQ)
    # chassi: piso do operador rebaixado na frente, bloco do motor atrás (sob o banco)
    perfil(p, [(-1.08, 0.18), (0.80, 0.18), (0.84, 0.50), (0.70, 0.62), (-0.22, 0.62), (-0.26, 1.04), (-0.70, 1.07), (-0.95, 0.98), (-1.08, 0.75)], 1.12, (0, 0, 0), 'Pintura', LARANJA, bevel=0.03)
    caixa(p, (1.0, 0.86, 0.012), (0, 0.24, 0.626), 'Borracha', '#2a2c30')                                  # tapete do piso
    # contrapeso grafite com curva atrás
    perfil(p, [(-1.32, 0.22), (-0.86, 0.22), (-0.80, 1.28), (-1.12, 1.30), (-1.30, 1.12), (-1.36, 0.80)], 1.16, (0, 0, 0), 'Pintura', GRAFITE, bevel=0.04)
    caixa(p, (0.9, 0.06, 0.18), (0, -1.345, 0.5), 'Borracha', PRETO, bevel=0.02)                        # para-choque
    # capô e banco
    caixa(p, (0.98, 0.70, 0.10), (0, -0.60, 1.10), 'Pintura', LARANJA, bevel=0.035)
    caixa(p, (0.52, 0.48, 0.12), (0, -0.52, 1.20), 'Borracha', PRETO, bevel=0.045)                       # assento
    caixa(p, (0.50, 0.10, 0.46), (0, -0.80, 1.46), 'Borracha', PRETO, bevel=0.045, rot=(math.radians(-12), 0, 0))  # encosto
    caixa(p, (0.06, 0.30, 0.06), (0.30, -0.50, 1.36), 'Borracha', PRETO, bevel=0.02)                     # apoio de braço
    # painel, coluna e volante
    caixa(p, (0.86, 0.26, 0.48), (0, 0.52, 0.86), 'Pintura', GRAFITE, bevel=0.03, rot=(math.radians(12), 0, 0))
    tubo(p, (0, 0.44, 1.05), (0, 0.08, 1.44), 0.03, 'Metal', PRETO)
    toro(p, 0.16, 0.018, (0, 0.06, 1.46), 'Borracha', PRETO, rot=(math.radians(-50), 0, 0))
    tubo(p, (0, 0.06, 1.46), (0.12, 0.02, 1.51), 0.015, 'Borracha', PRETO)
    for k in range(3):                                                                                     # alavancas
        tubo(p, (0.24 + k * 0.05, 0.50, 1.10), (0.24 + k * 0.05, 0.42, 1.30), 0.008, 'Metal', PRETO, seg=6)
        esfera(p, 0.018, (0.24 + k * 0.05, 0.42, 1.31), 'Borracha', PRETO, seg=8, aneis=6)
    # proteção do operador: colunas da frente inclinadas, de trás retas, teto com grelha
    for s in (-1, 1):
        tubo(p, (s * 0.50, 0.62, 0.62), (s * 0.47, 0.25, 2.18), 0.038, 'Metal', PRETO)
        tubo(p, (s * 0.50, -0.95, 1.05), (s * 0.47, -0.80, 2.18), 0.038, 'Metal', PRETO)
    caixa(p, (1.02, 1.20, 0.05), (0, -0.28, 2.20), 'Metal', PRETO, bevel=0.015)
    for k in range(6):
        caixa(p, (0.92, 0.04, 0.035), (0, 0.22 - k * 0.2, 2.235), 'Metal', PRETO)
    cilindro(p, 0.07, 0.10, (0.35, -0.80, 2.29), 'Giroflex', '#ff9a10', seg=16)                         # giroflex
    for s in (-1, 1):
        caixa(p, (0.14, 0.05, 0.09), (s * 0.40, 0.33, 2.12), 'LuzBranca', '#fff4d6', bevel=0.01)         # farol no teto
        caixa(p, (0.10, 0.03, 0.12), (s * 0.45, -1.355, 0.95), 'LuzVermelha', '#c01a1a', bevel=0.01)     # lanterna
    # para-lamas e rodas (tração na frente, direção atrás)
    for s in (-1, 1):
        perfil(p, [(0.22, 0.30), (0.34, 0.62), (0.62, 0.70), (0.88, 0.58), (0.92, 0.30)], 0.30, (s * 0.53, 0, 0), 'Pintura', PRETO, bevel=0.015)
        roda(p, 0.33, 0.26, (s * 0.53, 0.55, 0.33), cor_aro='#f2b705')
        roda(p, 0.27, 0.20, (s * 0.50, -0.95, 0.27), cor_aro='#f2b705')
    # degrau e logotipo lateral (faixa)
    caixa(p, (0.22, 0.30, 0.03), (0.50, 0.20, 0.38), 'Metal', ACO, bevel=0.008)
    for s in (-1, 1):
        caixa(p, (0.006, 1.10, 0.05), (s * 0.565, -0.25, 0.78), 'Pintura', PRETO)
    # mastro externo, cilindros de inclinação e de elevação
    for s in (-1, 1):
        caixa(p, (0.09, 0.13, 3.0), (s * 0.40, 0.98, 1.58), 'Metal', '#3d4249', bevel=0.012)
        caixa(p, (0.03, 0.10, 3.0), (s * 0.34, 0.98, 1.58), 'Metal', '#3d4249')
        tubo(p, (s * 0.42, 0.50, 1.00), (s * 0.42, 0.93, 1.25), 0.04, 'Metal', CROMO)
        tubo(p, (s * 0.42, 0.50, 1.00), (s * 0.42, 0.70, 1.115), 0.055, 'Metal', PRETO)
    for z in (0.12, 3.05):
        caixa(p, (0.86, 0.12, 0.10), (0, 0.98, z), 'Metal', '#3d4249', bevel=0.01)
    cilindro(p, 0.05, 2.6, (0, 0.92, 1.45), 'Metal', PRETO, seg=16)
    cilindro(p, 0.032, 0.6, (0, 0.92, 2.98), 'Metal', CROMO, seg=14)
    corpo = p.objeto(raiz)

    # mastro interno (sobe a metade da elevação)
    mi = no('MastroInterno', raiz)
    p = Peca('Interno', MATS_MAQ)
    for s in (-1, 1):
        caixa(p, (0.07, 0.10, 2.95), (s * 0.30, 1.04, 1.62), 'Metal', '#4a5058', bevel=0.01)
    caixa(p, (0.68, 0.10, 0.10), (0, 1.04, 3.08), 'Metal', '#4a5058', bevel=0.01)
    for s in (-1, 1):
        cilindro(p, 0.06, 0.05, (s * 0.12, 1.04, 3.16), 'Metal', ACO, rot=(0, math.pi / 2, 0), seg=16)   # roldanas
        for k in range(26):                                                                            # corrente
            caixa(p, (0.03, 0.012, 0.07), (s * 0.12, 1.11, 0.55 + k * 0.1), 'Metal', '#22252a')
    p.objeto(mi)

    # garfos e placa porta-garfos (sobem a elevação inteira)
    gf = no('Garfos', raiz)
    p = Peca('PlacaGarfos', MATS_MAQ)
    caixa(p, (1.0, 0.07, 0.10), (0, 1.15, 0.20), 'Metal', '#3d4249', bevel=0.01)
    caixa(p, (1.0, 0.07, 0.10), (0, 1.15, 0.60), 'Metal', '#3d4249', bevel=0.01)
    caixa(p, (1.0, 0.04, 0.05), (0, 1.15, 1.30), 'Metal', '#3d4249', bevel=0.008)                      # grade de encosto
    for k in range(7):
        caixa(p, (0.035, 0.03, 0.75), (-0.45 + k * 0.15, 1.15, 0.92), 'Metal', '#3d4249')
    for s in (-1, 1):
        garfo(p, s * 0.28, 1.19, 1.15)
    p.objeto(gf)

    previa('empilhadeira', alvo=(0, 0.2, 1.1), dist=6.5, az=50, el=20)
    exportar('empilhadeira')


def jet(nome='jet', comp=1.2):
    limpar()
    materiais_maquina()
    raiz = no(nome)
    p = Peca('Corpo', MATS_MAQ)
    # unidade de tração: corpo arredondado, tampa da bateria, para-choque de borracha
    caixa(p, (0.80, 0.62, 0.86), (0, -0.28, 0.55), 'Pintura', LARANJA, bevel=0.07, seg=4)
    caixa(p, (0.82, 0.64, 0.08), (0, -0.28, 1.02), 'Pintura', GRAFITE, bevel=0.03)
    caixa(p, (0.84, 0.10, 0.20), (0, 0.04, 0.22), 'Borracha', PRETO, bevel=0.03)
    caixa(p, (0.30, 0.012, 0.16), (0, 0.035, 0.75), 'Pintura', '#f4f4ef', bevel=0.005)                 # etiqueta da carga máx.
    caixa(p, (0.06, 0.03, 0.04), (0.28, 0.03, 0.95), 'LuzBranca', '#fff4d6', bevel=0.008)
    # proteção lateral do operador e plataforma dobrável
    for s in (-1, 1):
        tubo(p, (s * 0.40, -0.55, 1.02), (s * 0.40, -1.05, 1.02), 0.025, 'Metal', PRETO)
        tubo(p, (s * 0.40, -1.05, 1.02), (s * 0.40, -1.05, 0.60), 0.025, 'Metal', PRETO)
        esfera(p, 0.025, (s * 0.40, -1.05, 1.02), 'Metal', PRETO, seg=10, aneis=6)
        caixa(p, (0.08, 0.10, 0.06), (s * 0.40, -0.55, 1.02), 'Borracha', PRETO, bevel=0.02)
    caixa(p, (0.74, 0.55, 0.05), (0, -0.88, 0.13), 'Borracha', '#2a2c30', bevel=0.012)
    for k in range(6):
        caixa(p, (0.70, 0.02, 0.008), (0, -0.66 - k * 0.09, 0.158), 'Borracha', '#3a3d42')                # ranhuras antiderrapantes
    caixa(p, (0.76, 0.05, 0.10), (0, -1.15, 0.14), 'Pintura', '#f2b705', bevel=0.012)
    # timão: braço, cabeça com manoplas e botões
    tubo(p, (0, -0.10, 1.05), (0, -0.40, 1.42), 0.035, 'Metal', PRETO)
    caixa(p, (0.40, 0.16, 0.10), (0, -0.44, 1.46), 'Pintura', GRAFITE, bevel=0.035)
    for s in (-1, 1):
        tubo(p, (s * 0.18, -0.44, 1.46), (s * 0.24, -0.52, 1.47), 0.022, 'Borracha', PRETO)
    caixa(p, (0.05, 0.03, 0.02), (0.06, -0.44, 1.515), 'LuzVermelha', '#c01a1a', bevel=0.005)
    caixa(p, (0.05, 0.03, 0.02), (-0.06, -0.44, 1.515), 'Pintura', '#22aa55', bevel=0.005)
    # rodas: tração sob o corpo, estabilizadoras
    roda(p, 0.12, 0.08, (0, -0.30, 0.12))
    for s in (-1, 1):
        roda(p, 0.06, 0.05, (s * 0.30, -0.12, 0.06))
    # garfos em U com roletes de carga nas pontas e de entrada
    for s in (-1, 1):
        x = s * 0.28
        caixa(p, (0.17, comp, 0.012), (x, comp / 2 + 0.06, 0.087), 'Metal', ACO, bevel=0.004)
        for xx in (x - 0.08, x + 0.08):
            caixa(p, (0.01, comp, 0.07), (xx, comp / 2 + 0.06, 0.055), 'Metal', ACO)
        perfil(p, [(0, 0.02), (0.10, 0.02), (0.10, 0.093), (0, 0.093)], 0.17, (x, comp + 0.06, 0), 'Metal', ACO, bevel=0.01)
        perfil(p, [(0, 0.02), (0.12, 0.045), (0.12, 0.093), (0, 0.093)], 0.17, (x, comp + 0.16, 0), 'Metal', ACO)
        for yy in (comp - 0.02, comp - 0.12):
            roda(p, 0.04, 0.07, (x, yy, 0.04))
        if comp > 2:
            roda(p, 0.04, 0.07, (x, comp / 2, 0.04))
    caixa(p, (0.78, 0.10, 0.14), (0, 0.05, 0.10), 'Metal', ACO, bevel=0.01)
    p.objeto(raiz)
    no('Garfos', raiz)
    previa(nome, alvo=(0, comp / 2 - 0.3, 0.5), dist=3.2 + comp, az=55, el=22)
    exportar(nome)


def paleteira():
    limpar()
    materiais_maquina()
    raiz = no('Paleteira')
    p = Peca('Paleteira', MATS_MAQ)
    comp = 1.15
    for s in (-1, 1):
        x = s * 0.27
        caixa(p, (0.16, comp, 0.012), (x, 0.03, 0.082), 'Pintura', LARANJA, bevel=0.004)
        for xx in (x - 0.075, x + 0.075):
            caixa(p, (0.01, comp, 0.065), (xx, 0.03, 0.052), 'Pintura', LARANJA)
        perfil(p, [(0, 0.02), (0.12, 0.045), (0.12, 0.088), (0, 0.088)], 0.16, (x, comp / 2 + 0.03, 0), 'Pintura', LARANJA)
        roda(p, 0.038, 0.07, (x, comp / 2 - 0.08, 0.04), cor_aro=ACO)
    # chassi com a bomba hidráulica
    caixa(p, (0.70, 0.24, 0.10), (0, -0.62, 0.10), 'Pintura', LARANJA, bevel=0.02)
    caixa(p, (0.30, 0.22, 0.20), (0, -0.66, 0.22), 'Pintura', LARANJA, bevel=0.04)
    cilindro(p, 0.055, 0.28, (0, -0.68, 0.44), 'Metal', CROMO, seg=18)
    cilindro(p, 0.075, 0.06, (0, -0.68, 0.30), 'Pintura', LARANJA, seg=18)
    for s in (-1, 1):
        roda(p, 0.09, 0.05, (s * 0.10, -0.72, 0.09))
    # timão: dois tubos que convergem, alça em anel e gatilho
    a, b = Vector((0, -0.70, 0.55)), Vector((0, -0.92, 1.08))
    for s in (-1, 1):
        tubo(p, a + Vector((s * 0.035, 0, 0)), b + Vector((s * 0.03, 0, 0)), 0.016, 'Pintura', LARANJA)
    toro(p, 0.11, 0.018, (0, -0.96, 1.18), 'Borracha', PRETO, rot=(math.radians(60), 0, 0), seg=24, sseg=8)
    tubo(p, (0, -0.95, 1.12), (0, -0.98, 1.22), 0.012, 'Metal', CROMO, seg=6)
    p.objeto(raiz)
    previa('paleteira', alvo=(0, -0.1, 0.4), dist=3.0, az=60, el=25)
    exportar('paleteira')


def carrinho():
    limpar()
    materiais_maquina()
    raiz = no('Carrinho')
    p = Peca('Carrinho', MATS_MAQ)
    W, D, H = 0.68, 1.0, 1.25
    caixa(p, (W, D, 0.04), (0, 0, 0.22), 'Metal', '#8e98a6', bevel=0.008)
    caixa(p, (W, D, 0.025), (0, 0, 0.78), 'Metal', '#8e98a6', bevel=0.006)
    for x in (-W / 2, W / 2):
        for y in (-D / 2, D / 2):
            tubo(p, (x, y, 0.2), (x, y, H), 0.016, 'Metal', '#8e98a6', seg=8)
    for z in (0.5, H):
        for y in (-D / 2, D / 2):
            tubo(p, (-W / 2, y, z), (W / 2, y, z), 0.012, 'Metal', '#8e98a6', seg=6)
        for x in (-W / 2, W / 2):
            tubo(p, (x, -D / 2, z), (x, D / 2, z), 0.012, 'Metal', '#8e98a6', seg=6)
    for x in (-W / 2, W / 2):                                                       # grade lateral
        for k in range(1, 8):
            y = -D / 2 + k * D / 8
            tubo(p, (x, y, 0.22), (x, y, H), 0.005, 'Metal', '#8e98a6', seg=4)
    for x in (-W / 2 + 0.06, W / 2 - 0.06):
        for y in (-D / 2 + 0.06, D / 2 - 0.06):
            caixa(p, (0.04, 0.05, 0.10), (x, y, 0.15), 'Metal', ACO)
            roda(p, 0.055, 0.035, (x, y + 0.025, 0.06), cor_aro=ACO)
    tubo(p, (-W / 2, -D / 2 - 0.08, 1.0), (W / 2, -D / 2 - 0.08, 1.0), 0.018, 'Borracha', PRETO)
    for s in (-1, 1):
        tubo(p, (s * W / 2, -D / 2, 1.0), (s * W / 2, -D / 2 - 0.08, 1.0), 0.016, 'Metal', '#8e98a6', seg=8)
    p.objeto(raiz)
    previa('carrinho', alvo=(0, 0, 0.6), dist=3.2, az=40, el=20)
    exportar('carrinho')


if __name__ == '__main__':
    so = [a for a in sys.argv[2:] if not a.startswith('--')]
    for nome, f in [('operador', operador), ('empilhadeira', empilhadeira), ('jet', jet), ('jetao', lambda: jet('jetao', 2.4)),
                    ('paleteira', paleteira), ('carrinho', carrinho)]:
        if not so or nome in so:
            f()
