// Torre de Controle do CD — mapa 3D ao vivo ligado ao banco do WMS.
// Projeto e desenvolvimento: Hércules Santos da Silva Lima.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildTextures, buildMaterials, skyTexture, TEX, MAT, makeVehicle, makePerson, makeCart, makeJack, makeForklift, makePalletLoad } from './visual.js';

const API = '/api/v1';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v, d = 0) => Number(v ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: d });
const hora = (t) => (t ? new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
const boxNum = (b) => Number(String(b ?? '').replace(/\D+/g, '')) || null;
const boxKey = (b) => `BOX-${String(boxNum(b)).padStart(2, '0')}`;
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));

// ======================= API e login =======================
let TOKEN = null;
try { TOKEN = sessionStorage.getItem('torreToken'); } catch { /* sem armazenamento */ }

async function api(method, path, body) {
  const h = { 'content-type': 'application/json' };
  if (TOKEN) h.authorization = `Bearer ${TOKEN}`;
  if (method !== 'GET') h['idempotency-key'] = uuid();
  const r = await fetch(API + path, { method, headers: h, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.includes('badge-login')) { showLogin(); throw new Error('Sessão encerrada'); }
  if (!r.ok) throw new Error(j?.error?.message ?? `Erro ${r.status}`);
  return j;
}
function showLogin() { $('login').hidden = false; }
$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginErr').textContent = '';
  try {
    const r = await api('POST', '/rf/auth/badge-login', { badge: $('badge').value.trim(), pin: $('pin').value, deviceId: `TORRE-${uuid().slice(0, 8)}` });
    TOKEN = r.token;
    try { sessionStorage.setItem('torreToken', TOKEN); } catch { /* ok */ }
    $('login').hidden = true;
    start();
  } catch (err) { $('loginErr').textContent = err.message; }
});

let toastT = 0;
function toast(msg, bad = false) {
  const t = $('toast'); t.textContent = msg; t.hidden = false; t.style.borderColor = bad ? '#d8432f' : '#fac800';
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 4200);
}

// ======================= cores =======================
const DEP = {
  GRANDEZA: [35, 95, 200], MIUDEZA: [240, 140, 30], NOBRE: [130, 70, 190], NOBRE_GRANDEZA: [210, 55, 50],
  BLOCADO: [40, 150, 110], PESAVEIS: [120, 120, 120],
};
const DEP_NOME = { GRANDEZA: 'Grandeza', MIUDEZA: 'Miudeza', NOBRE: 'Nobre (flowrack)', NOBRE_GRANDEZA: 'Nobre Grandeza (químicos)', BLOCADO: 'Blocado', PESAVEIS: 'Pesáveis' };
const rgb = (a) => new THREE.Color(a[0] / 255, a[1] / 255, a[2] / 255);
const ROLE = { PICKER: 'Separador', FORKLIFT: 'Empilhador', PACKER: 'Conferente', AUDITOR: 'Auditor' };

// ======================= geometria do CD (mesma regra do gêmeo do JaamSim) =======================
function range(a, b) { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; }
const aisleList = (s) => (Array.isArray(s) ? s : s && s.from != null ? range(s.from, s.to) : []);

function buildGeo(L, locais) {
  const plan = L.plan, rk = L.rack;
  const G = { W: plan.building.w, D: plan.building.d, LH: rk.level_height_m, NL: rk.levels, DEPTH: rk.rack_depth_m, FL_H: 2.4 };
  G.blocks = Object.fromEntries(plan.blocks.map((b) => [b.id, b]));
  G.aisleBlock = {};
  for (const b of plan.blocks) if (b.aisles && (b.kind === 'rack' || b.kind === 'blocado')) {
    const al = aisleList(b.aisles); al.forEach((a, i) => { G.aisleBlock[a] = { b, i, n: al.length }; });
  }
  G.bays = {};
  for (const rb of L.rack_blocks) {
    const first = rb.bay_first_number ?? rk.bay_first_number, count = rb.bays_per_aisle ?? rk.bays_per_aisle;
    for (const a of aisleList(rb.aisles)) G.bays[a] = { first, count, zone: rb.zone };
  }
  const circ = [...plan.circulation].sort((a, b) => a.y - b.y);
  G.road = circ[0]; G.roadY = circ[0].y + circ[0].d / 2;
  const dk = L.docks, n = dk.shipping;
  const [o1, o2] = String(dk.shipping_order_left_to_right ?? `1-${n}`).split('-').map(Number);
  const order = o1 > o2 ? range(o2, o1).reverse() : range(o1, o2);
  G.boxX = {}; order.forEach((bx, i) => { G.boxX[bx] = 12 + i * (G.W - 24) / Math.max(1, order.length - 1); });
  G.aisle = (a) => {
    const { b, i, n: k } = G.aisleBlock[a];
    const module = b.w / k, xc = b.x + (i + 0.5) * module;
    return { xc, y0: b.y, y1: b.y + b.d, off: Math.max(0.6, Math.min(module / 2 - G.DEPTH / 2, 2.25)), module };
  };
  G.bayY = (a, bay) => {
    const { y0, y1 } = G.aisle(a), { first, count } = G.bays[a] ?? { first: 10, count: 120 };
    const pairs = Math.max(1, Math.ceil(count / 2)), BL = (y1 - y0) / pairs;
    const k = Math.floor((bay - first) / 2);
    return { y: y0 + (k + 0.5) * BL, BL };
  };
  const fb = G.blocks.FLOWRACK, letters = L.flow_rack?.corridors ?? [];
  G.flow = {};
  if (fb) letters.forEach((Lt, i) => { const m = fb.w / letters.length; G.flow[Lt] = { xc: fb.x + (i + 0.5) * m, y0: fb.y, y1: fb.y + fb.d, off: Math.max(0.5, m / 2 - 0.5) }; });
  G.checkoutN = Object.fromEntries((L.areas ?? []).filter((a) => a.count).map((a) => [a.code, a.count]));
  // quantas posições há em cada célula (rua|prédio|nível), canais por letra do flowrack, posições por rua do blocado
  G.cell = {}; G.flowCh = {}; G.bloc = {};
  for (const [bc, zone, usage, aisle, bay, level] of locais) {
    if (usage === 'FLOW_RACK') G.flowCh[aisle] = Math.max(G.flowCh[aisle] ?? 0, Number(bay));
    else if (bc.startsWith('B-')) G.bloc[aisle] = Math.max(G.bloc[aisle] ?? 0, Number(bay));
    else if (aisle && bay && level) { const k = `${+aisle}|${+bay}|${+level}`; G.cell[k] = (G.cell[k] ?? 0) + 1; }
  }
  /** Endereço -> ponto no plano (x, y, z em metros) + tamanho da "caixa" e o ponto do corredor na frente. */
  G.where = (loc) => {
    const [bc, zone, usage, aisle, bay, level, position] = loc;
    if (usage === 'SHIPPING_DOCK') { const bx = Number(bc.split('-')[1]); const x = G.boxX[bx]; return x == null ? null : { x, y: 10, z: 0, front: { x: x + 1.6, y: 12 }, kind: 'box' }; }
    if (usage === 'PACKING_STATION') {
      const code = bc.replace(/-\d+$/, ''), k = Number(bc.split('-').pop()), b = G.blocks[code];
      if (!b) return null; const n2 = G.checkoutN[code] ?? 6, x = b.x + (k - 0.5) * b.w / n2, y = b.y + b.d / 2;
      return { x, y, z: 0, front: { x, y: y - 1.2 }, kind: 'checkout' };
    }
    if (usage === 'FLOW_RACK') {
      const f = G.flow[aisle]; if (!f) return null;
      const ch = Number(bay), fl = Number(level), nch = G.flowCh[aisle] ?? 60, per = Math.ceil(nch / 2), CL = (f.y1 - f.y0) / per;
      const x = f.xc + (ch % 2 ? -f.off : f.off), y = f.y0 + (((ch - 1) >> 1) + 0.5) * CL;
      return { x, y, z: (fl - 1) * G.FL_H + 0.5, w: 0.9, d: CL * 0.8, h: 0.35, front: { x: f.xc, y }, kind: 'flow' };
    }
    const a = Number(aisle);
    if (bc.startsWith('B-')) {
      const ab = G.aisleBlock[a]; if (!ab) return null;
      const { b, i, n: k } = ab, m = b.w / k, x = b.x + (i + 0.5) * m, np = G.bloc[aisle] ?? 40, y = b.y + (Number(bay) - 0.5) * b.d / np;
      return { x, y, z: 0, w: m * 0.7, d: Math.min(1.1, b.d / np - 0.2), h: 1.4, front: { x: x + m * 0.45, y }, kind: 'bloc' };
    }
    if (!G.aisleBlock[a] || !bay || !level) return null;
    const { xc, off } = G.aisle(a), { y, BL } = G.bayY(a, Number(bay));
    const nCell = G.cell[`${a}|${+bay}|${+level}`] ?? 1, slot = (BL - 0.2) / nCell, kpos = Math.max(0, Number(position || 1) - 1);
    const x = Number(bay) % 2 ? xc - off : xc + off;
    return { x, y: y - BL / 2 + 0.1 + (kpos + 0.5) * slot, z: (Number(level) - 1) * G.LH + 0.04, w: 0.95, d: Math.min(1.2, slot - 0.12), h: G.LH * (Number(level) > 1 ? 0.62 : 0.7),
             front: { x: xc, y: y - BL / 2 + 0.1 + (kpos + 0.5) * slot }, kind: 'rack', bayY: y, BL };
  };
  return G;
}

// ======================= cena =======================
let G, scene, camera, renderer, controls, raycaster, pallets, palletBase, bayPick, boxMarks = {}, trucks = {}, selBox;
let depColors = true;
const byBarcode = new Map();   // barcode -> { i (instância do palete), loc, geo }
const pickInfo = [];           // índice da coluna clicável -> { rua, predio, titulo }
const stage = $('stage');
const V = (x, y, z = 0) => new THREE.Vector3(x, z, -y);   // plano (x, y) + altura z  ->  three (x, altura, -y)

function textSprite(txt, { size = 2.2, color = '#ffffff', bg = null, bold = true } = {}) {
  const c = document.createElement('canvas'), ctx = c.getContext('2d');
  const fs = 64; ctx.font = `${bold ? 700 : 500} ${fs}px Barlow, sans-serif`;
  const w = Math.ceil(ctx.measureText(txt).width) + 28; c.width = w; c.height = fs + 24;
  ctx.font = `${bold ? 700 : 500} ${fs}px Barlow, sans-serif`;
  if (bg) { ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(0, 0, w, c.height, 14); ctx.fill(); }
  ctx.fillStyle = color; ctx.textBaseline = 'middle'; ctx.fillText(txt, 14, c.height / 2 + 2);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, depthTest: false, transparent: true, toneMapped: false }));
  s.scale.set(size * w / c.height, size, 1);
  s.userData.label = true;
  return s;
}
function box(w, h, d, color, opts = {}) {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...opts }));
}
/** Caixa no plano: x0..x1, y0..y1, z0..z1 (metros do CD). */
function slab(x0, y0, z0, x1, y1, z1, color, opts) {
  const m = color instanceof THREE.Material ? new THREE.Mesh(new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(z1 - z0), Math.abs(y1 - y0)), color)
    : box(Math.abs(x1 - x0), Math.abs(z1 - z0), Math.abs(y1 - y0), color, opts);
  m.position.copy(V((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2));
  m.receiveShadow = true; m.castShadow = Math.abs(z1 - z0) > 0.3;
  return m;
}
const texMat = (tex, rx, ry, o = {}) => { const t = tex.clone(); t.needsUpdate = true; t.repeat.set(rx, ry); return new THREE.MeshStandardMaterial({ map: t, roughness: 0.85, ...o }); };

let composer, gtao, quality = 'alta', sun;
const labelScene = new THREE.Scene();
function setQuality(q) {
  quality = q;
  renderer.shadowMap.enabled = q === 'alta';
  sun.castShadow = q === 'alta';
  renderer.setPixelRatio(q === 'alta' ? Math.min(2, devicePixelRatio) : 1);
  scene.traverse((m) => { if (m.material) m.material.needsUpdate = true; });
  if (gtao) gtao.enabled = q === 'alta';
  try { localStorage.setItem('torreQualidade', q); } catch { /* ok */ }
  const b = $('btnQual'); if (b) b.textContent = `Qualidade: ${q}`;
  resize();
}

function buildScene(mapa) {
  G = buildGeo(mapa.layout, mapa.locais);
  const { W, D, LH, NL } = G;
  buildTextures(); buildMaterials();
  scene = new THREE.Scene();
  scene.background = skyTexture();
  scene.fog = new THREE.Fog('#d3dde6', 320, 900);
  camera = new THREE.PerspectiveCamera(42, 1, 0.5, 3000);
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.82;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  stage.appendChild(renderer.domElement);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.485; controls.screenSpacePanning = false; controls.maxDistance = 700;
  scene.add(new THREE.HemisphereLight('#e8f0ff', '#6b6456', 0.55));
  sun = new THREE.DirectionalLight('#fff3df', 2.4);
  sun.position.copy(V(W * 0.25, -D * 0.4, 160)); sun.target.position.copy(V(W / 2, D / 2, 0)); scene.add(sun.target);
  sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -170, right: 170, top: 130, bottom: -130, near: 10, far: 500 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  scene.add(sun);

  // terreno, pátio, piso de concreto, faixas
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), texMat(TEX.grass, 200, 200, { roughness: 1 }));
  grass.rotation.x = -Math.PI / 2; grass.position.y = -0.3; grass.receiveShadow = true; scene.add(grass);
  scene.add(slab(-20, -75, -0.25, W + 20, 0, -0.05, texMat(TEX.asphalt, 30, 10, { roughness: 0.95 })));
  scene.add(slab(0, 0, -0.1, W, D, 0, texMat(TEX.concrete, W / 10, D / 10, { roughness: 0.55, metalness: 0.05 })));
  const yel = new THREE.MeshStandardMaterial({ color: '#f5c400', roughness: 0.5 });
  for (const c of mapa.layout.plan.circulation) {
    for (const yy of [c.y, c.y + c.d]) scene.add(slab(c.x, yy - 0.08, 0, c.x + c.w, yy + 0.08, 0.012, yel));
    for (let x = c.x + 4; x < c.x + c.w - 4; x += 9) scene.add(slab(x, c.y + c.d / 2 - 0.06, 0, x + 4, c.y + c.d / 2 + 0.06, 0.012, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 })));
  }
  // vagas pintadas no pátio
  const white = new THREE.MeshStandardMaterial({ color: '#e8e8e8', roughness: 0.7 });
  for (const x of Object.values(G.boxX)) for (const dx of [-2.3, 2.3]) scene.add(slab(x + dx - 0.07, -30, -0.04, x + dx + 0.07, -2, -0.02, white));

  // galpão: paredes de chapa ondulada com faixa azul, pilares, docas com portas e abrigos
  const WH = 11, wallMat = texMat(TEX.wall, 60, 1, { roughness: 0.5, metalness: 0.35 });
  scene.add(slab(-0.4, 0, 0, 0, D, WH, wallMat)); scene.add(slab(W, 0, 0, W + 0.4, D, WH, wallMat)); scene.add(slab(-0.4, D, 0, W + 0.4, D + 0.4, WH, wallMat));
  for (const [x0, y0, x1, y1] of [[-0.5, 0, -0.4, D], [W + 0.4, 0, W + 0.5, D], [-0.5, D + 0.4, W + 0.5, D + 0.5]]) {
    scene.add(slab(x0, y0, WH - 2.6, x1, y1, WH - 0.8, MAT.paintBlue)); scene.add(slab(x0, y0, WH - 3.0, x1, y1, WH - 2.6, MAT.green)); scene.add(slab(x0, y0, WH - 3.3, x1, y1, WH - 3.0, MAT.yellow));
  }
  const pil = new THREE.MeshStandardMaterial({ color: '#d4d4cf', roughness: 0.8 });
  for (let x = 15; x < W - 2; x += 15) scene.add(slab(x - 0.35, D - 0.75, 0, x + 0.35, D - 0.05, WH, pil));
  for (let y = 15; y < D - 2; y += 15) { scene.add(slab(0.05, y - 0.35, 0, 0.75, y + 0.35, WH, pil)); scene.add(slab(W - 0.75, y - 0.35, 0, W - 0.05, y + 0.35, WH, pil)); }
  const doorMat = new THREE.MeshStandardMaterial({ map: TEX.door, roughness: 0.5, metalness: 0.3 });
  const xs = Object.values(G.boxX).sort((a, b) => a - b);
  let xprev = -0.4;
  for (const x of xs) {
    scene.add(slab(xprev, -0.3, 0, x - 1.8, 0, 5.2, wallMat));
    scene.add(slab(x - 1.8, -0.3, 4.0, x + 1.8, 0, 5.2, wallMat));
    scene.add(slab(x - 1.6, -0.25, 3.0, x + 1.6, -0.2, 4.0, doorMat));                           // porta seccional meio aberta
    scene.add(slab(x - 1.85, -0.55, 1.0, x - 1.7, -0.3, 4.1, MAT.black)); scene.add(slab(x + 1.7, -0.55, 1.0, x + 1.85, -0.3, 4.1, MAT.black)); // vedação da doca
    scene.add(slab(x - 1.85, -0.55, 3.95, x + 1.85, -0.3, 4.1, MAT.black));
    scene.add(slab(x - 2.05, -0.45, 1.6, x - 1.9, -0.3, 2.2, MAT.yellow));
    scene.add(slab(x - 1.5, -0.6, 0.85, x + 1.5, 0, 1.15, MAT.steel));                           // nivelador
    xprev = x + 1.8;
  }
  scene.add(slab(xprev, -0.3, 0, W + 0.4, 0, 5.2, wallMat));
  scene.add(slab(-0.5, -0.45, 4.6, W + 0.5, -0.3, 5.2, MAT.paintBlue));
  for (const c of mapa.layout.plan.supervision_centers ?? []) {
    scene.add(slab(c.x, c.y, 0, c.x + c.w, c.y + c.d, 1.0, MAT.white));
    scene.add(slab(c.x, c.y, 1.0, c.x + c.w, c.y + c.d, 2.5, new THREE.MeshStandardMaterial({ color: '#9cc3e6', roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.45 })));
    scene.add(slab(c.x - 0.15, c.y - 0.15, 2.5, c.x + c.w + 0.15, c.y + c.d + 0.15, 2.75, MAT.paintBlue));
    const t = textSprite(c.label.replace('Central de supervisão', 'Central'), { size: 1.2, color: '#0e3d8c', bg: '#ffffffd0' }); t.position.copy(V(c.x + c.w / 2, c.y + c.d / 2, 3.6)); labelScene.add(t);
  }
  for (const b of mapa.layout.plan.blocks) {
    if (b.kind === 'conveyor') {
      scene.add(slab(b.x, b.y + 0.4, 0.75, b.x + b.w, b.y + b.d - 0.4, 0.9, MAT.black));
      for (let x = b.x + 1; x < b.x + b.w; x += 2.5) scene.add(slab(x - 0.06, b.y + 0.45, 0, x + 0.06, b.y + b.d - 0.45, 0.75, MAT.steel));
    }
    if (b.kind === 'checkout') {
      const n2 = G.checkoutN[b.id] ?? 6;
      for (let k = 0; k < n2; k++) {
        const x = b.x + (k + 0.5) * b.w / n2, y = b.y + b.d / 2;
        scene.add(slab(x - 0.9, y - 0.45, 0, x + 0.9, y + 0.45, 0.95, MAT.cartGray));
        scene.add(slab(x - 0.25, y + 0.15, 0.95, x + 0.25, y + 0.2, 1.35, MAT.black));
        scene.add(slab(x - 0.7, y - 0.35, 0.95, x - 0.3, y + 0.05, 1.05, MAT.paintBlue));
      }
      const t = textSprite(b.label, { size: 1.6, color: '#0e3d8c', bg: '#ffffffd0' }); t.position.copy(V(b.x + b.w / 2, b.y - 1.5, 1.2)); labelScene.add(t);
    }
    if (b.kind === 'rack' || b.kind === 'blocado' || b.kind === 'flowrack') {
      const t = textSprite(b.label, { size: 2.6, color: '#ffffff', bg: '#0e3d8cd0' }); t.position.copy(V(b.x + b.w / 2, b.y + b.d + 3, 9)); labelScene.add(t);
    }
  }

  // porta-paletes: montantes com furação e longarinas laranja
  const upGeo = new THREE.BoxGeometry(1, 1, 1);
  const ups = [], beams = [];
  for (const a of Object.keys(G.aisleBlock).map(Number)) {
    const ab = G.aisleBlock[a]; if (ab.b.kind !== 'rack') continue;
    const { xc, y0, y1, off } = G.aisle(a), { count } = G.bays[a] ?? { count: 120 };
    const pairs = Math.ceil(count / 2), BL = (y1 - y0) / pairs;
    for (const side of [-1, 1]) {
      const x = xc + side * off;
      for (let k = 0; k <= pairs; k++) ups.push([x, y0 + k * BL, NL * LH + 0.2]);
      for (let lv = 1; lv < NL; lv++) beams.push([x, (y0 + y1) / 2, lv * LH, y1 - y0]);
    }
    const lab = textSprite(String(a).padStart(2, '0'), { size: 2.2, color: '#ffffff', bg: '#0e3d8c' });
    lab.position.copy(V(xc, y0 - 1.6, 7.5)); labelScene.add(lab);
  }
  const upMesh = new THREE.InstancedMesh(upGeo, new THREE.MeshStandardMaterial({ map: TEX.upright, roughness: 0.45, metalness: 0.4 }), ups.length * 2);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  let ui = 0;
  for (const [x, y, h] of ups) for (const dx of [-G.DEPTH / 2 + 0.05, G.DEPTH / 2 - 0.05]) { m4.compose(V(x + dx, y, h / 2), q, sc.set(0.09, h, 0.09)); upMesh.setMatrixAt(ui++, m4); }
  upMesh.castShadow = true; upMesh.receiveShadow = true; scene.add(upMesh);
  const bmMesh = new THREE.InstancedMesh(upGeo, new THREE.MeshStandardMaterial({ color: '#e46d14', roughness: 0.4, metalness: 0.3 }), beams.length * 2);
  let bi = 0;
  for (const [x, y, z, len] of beams) for (const dx of [-G.DEPTH / 2 + 0.03, G.DEPTH / 2 - 0.03]) { m4.compose(V(x + dx, y, z - 0.07), q, sc.set(0.06, 0.13, len)); bmMesh.setMatrixAt(bi++, m4); }
  bmMesh.castShadow = true; bmMesh.receiveShadow = true; scene.add(bmMesh);
  for (const [Lt, f] of Object.entries(G.flow)) {
    for (const side of [-1, 1]) for (let fl = 0; fl < 4; fl++) {
      scene.add(slab(f.xc + side * f.off - 0.48, f.y0, fl * G.FL_H + 0.42, f.xc + side * f.off + 0.48, f.y1, fl * G.FL_H + 0.47, MAT.steel));
      scene.add(slab(f.xc + side * f.off - 0.5, f.y0, fl * G.FL_H + 0.47, f.xc + side * f.off - 0.46, f.y1, fl * G.FL_H + 0.62, MAT.yellow));
    }
    for (const side of [-1, 1]) for (const yy of [f.y0, (f.y0 + f.y1) / 2, f.y1 - 0.1]) scene.add(slab(f.xc + side * f.off - 0.5, yy, 0, f.xc + side * f.off - 0.42, yy + 0.08, 4 * G.FL_H + 0.3, TEX.upright ? new THREE.MeshStandardMaterial({ color: '#2f62b6' }) : MAT.steel));
    const lab = textSprite(`FLOW ${Lt}`, { size: 1.4, color: '#ffffff', bg: '#5b2f91' }); lab.position.copy(V(f.xc, f.y0 - 1.6, 4)); labelScene.add(lab);
  }
  for (const a of Object.keys(G.bloc)) {
    const ab = G.aisleBlock[Number(a)]; if (!ab) continue;
    const x = ab.b.x + (ab.i + 0.5) * ab.b.w / ab.n;
    const lab = textSprite(a, { size: 2.2, color: '#ffffff', bg: '#1f7a55' }); lab.position.copy(V(x, ab.b.y - 1.6, 4.5)); labelScene.add(lab);
  }

  // paletes: base de madeira + carga de caixas com filme (uma instância por endereço; some quando vazio)
  const store = mapa.locais.filter((l) => ['PICKING', 'BULK_STORAGE', 'FLOW_RACK'].includes(l[2]));
  pallets = new THREE.InstancedMesh(upGeo, new THREE.MeshStandardMaterial({ map: TEX.carton, roughness: 0.78 }), store.length);
  palletBase = new THREE.InstancedMesh(upGeo, new THREE.MeshStandardMaterial({ map: TEX.pallet, roughness: 0.9 }), store.length);
  pallets.userData.base = [];
  store.forEach((l, i) => {
    const g = G.where(l);
    if (!g) { pallets.userData.base.push(null); return; }
    pallets.userData.base.push(g);
    byBarcode.set(l[0], { i, loc: l, g, zone: l[1] });
  });
  paintPallets();
  pallets.castShadow = palletBase.castShadow = true; pallets.receiveShadow = palletBase.receiveShadow = true;
  scene.add(pallets); scene.add(palletBase);
  setOccupied(new Set(mapa.ocupados));

  // colunas clicáveis (prédio inteiro, mesmo vazio): invisíveis, só para o clique
  const cols = [];
  for (const a of Object.keys(G.aisleBlock).map(Number)) {
    if (G.aisleBlock[a].b.kind !== 'rack') continue;
    const { xc, off } = G.aisle(a), { first, count } = G.bays[a] ?? { first: 10, count: 120 };
    const aisleStr = mapa.locais.find((l) => +l[3] === a && l[4])?.[3] ?? String(a);
    for (let bay = first; bay < first + count; bay++) {
      const { y, BL } = G.bayY(a, bay), x = bay % 2 ? xc - off : xc + off;
      cols.push({ x, y, w: G.DEPTH, d: BL, h: NL * LH, info: { rua: aisleStr, predio: String(bay), titulo: `Rua ${String(a).padStart(2, '0')} · Prédio ${bay}` } });
    }
  }
  for (const [Lt, f] of Object.entries(G.flow)) for (const side of [-1, 1])
    cols.push({ x: f.xc + side * f.off, y: (f.y0 + f.y1) / 2, w: 1, d: f.y1 - f.y0, h: 4 * G.FL_H, info: { rua: Lt, predio: null, titulo: `Flowrack · corredor ${Lt}` } });
  for (const a of Object.keys(G.bloc)) {
    const ab = G.aisleBlock[Number(a)]; if (!ab) continue;
    cols.push({ x: ab.b.x + (ab.i + 0.5) * ab.b.w / ab.n, y: ab.b.y + ab.b.d / 2, w: ab.b.w / ab.n * 0.8, d: ab.b.d, h: 2, info: { rua: a, predio: null, titulo: `Blocado · rua ${a}` } });
  }
  bayPick = new THREE.InstancedMesh(upGeo, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), cols.length);
  cols.forEach((c, i) => { m4.compose(V(c.x, c.y, c.h / 2), q, sc.set(c.w, c.h, c.d)); bayPick.setMatrixAt(i, m4); pickInfo.push(c); });
  scene.add(bayPick);
  selBox = new THREE.Mesh(upGeo, new THREE.MeshBasicMaterial({ color: '#fac800', wireframe: true }));
  selBox.visible = false; scene.add(selBox);

  // boxes de expedição: faixa no chão colorida pela situação da carga + número
  for (const [bx, x] of Object.entries(G.boxX)) {
    const m = slab(x - 1.9, 2.5, 0.005, x + 1.9, 18, 0.03, new THREE.MeshStandardMaterial({ color: '#8d939b', roughness: 0.6, transparent: true, opacity: 0.85 }));
    m.castShadow = false; scene.add(m);
    m.userData.box = `BOX-${String(bx).padStart(2, '0')}`;
    boxMarks[m.userData.box] = m;
    scene.add(slab(x - 1.9, 2.4, 0, x + 1.9, 2.55, 0.035, yel)); scene.add(slab(x - 1.9, 17.95, 0, x + 1.9, 18.1, 0.035, yel));
    const t = textSprite(String(bx), { size: 1.8, color: '#ffffff', bg: '#0e3d8c' }); t.position.copy(V(x, -0.5, 6.2)); labelScene.add(t);
  }
  // frota estacionada no pátio
  ['CARRETA', 'CARRETA', 'TRUCK', 'TOCO', 'VUC'].forEach((tp, k) => {
    const v = makeVehicle(tp); v.position.copy(V(14 + k * 6.5, -70, 0)); v.rotation.y = Math.PI; scene.add(v);
  });
  buildLegend();
  window.addEventListener('resize', resize);
  // pós-processamento: oclusão de ambiente (sombras de contato entre as prateleiras)
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  try { gtao = new GTAOPass(scene, camera, 1, 1); gtao.updateGtaoMaterial({ radius: 0.8, scale: 1.2, samples: 12 }); gtao.blendIntensity = 0.85; composer.addPass(gtao); } catch { gtao = null; }
  composer.addPass(new OutputPass());
  let q0 = 'alta'; try { q0 = localStorage.getItem('torreQualidade') || 'alta'; } catch { /* ok */ }
  const qp = new URLSearchParams(location.search).get('q'); if (qp === 'alta' || qp === 'leve') { q0 = qp; fpsChecked = true; }
  setQuality(q0);
  setCam('geral', true);
  renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', onClick);
  raycaster = new THREE.Raycaster();
  animate();
}

function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }

const HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
function setOne(i, on) {
  const g = pallets.userData.base[i]; if (!g) return;
  if (!on) { pallets.setMatrixAt(i, HIDE); palletBase.setMatrixAt(i, HIDE); return; }
  if (g.kind === 'flow') {             // caixas no canal do flowrack (sem palete)
    pallets.setMatrixAt(i, _m.compose(V(g.x, g.y, g.z + g.h / 2), _q, _s.set(g.w, g.h, g.d)));
    palletBase.setMatrixAt(i, HIDE); return;
  }
  const bh = 0.14;
  palletBase.setMatrixAt(i, _m.compose(V(g.x, g.y, g.z + bh / 2), _q, _s.set(Math.min(1.0, g.w + 0.03), bh, Math.min(1.2, g.d + 0.04))));
  pallets.setMatrixAt(i, _m.compose(V(g.x, g.y, g.z + bh + (g.h - bh) / 2), _q, _s.set(g.w - 0.04, g.h - bh, g.d - 0.04)));
}
function setOccupied(set) {
  for (const [bc, r] of byBarcode) setOne(r.i, set.has(bc));
  pallets.instanceMatrix.needsUpdate = true; palletBase.instanceMatrix.needsUpdate = true;
}
/** Caixas na cor natural do papelão, levemente tingidas pela cor do depósito (dá para desligar na legenda). */
function paintPallets() {
  const c = new THREE.Color(), white = new THREE.Color('#ffffff');
  for (const [bc, r] of byBarcode) {
    if (depColors) c.copy(rgb(DEP[r.zone] ?? DEP.PESAVEIS)).lerp(white, 0.35).offsetHSL(0, 0, ((hash(bc) % 13) - 6) / 140);
    else c.setHSL(0.09, 0.1, 0.92 + ((hash(bc) % 9) - 4) / 100);
    pallets.setColorAt(r.i, c);
  }
  pallets.instanceColor.needsUpdate = true;
}

function buildLegend() {
  $('legend').innerHTML = Object.entries(DEP).filter(([k]) => k !== 'PESAVEIS').map(([k, c]) => `<span><i style="background:rgb(${c})"></i>${DEP_NOME[k]}</span>`).join('')
    + '<span><i style="background:#3ea0ff"></i>Box separando</span><span><i style="background:#00964a"></i>Box pronto</span><span><i style="background:#fac800"></i>Carregando</span><span><i style="background:#d8432f"></i>Atrasado</span>'
    + '<span>· Clique num prédio, num box ou num operador</span><button id="btnCor" class="lg">Cor por depósito: ligada</button>';
  $('btnCor').addEventListener('click', () => { depColors = !depColors; paintPallets(); $('btnCor').textContent = `Cor por depósito: ${depColors ? 'ligada' : 'desligada'}`; });
}

function resize() {
  const r = stage.getBoundingClientRect();
  renderer.setSize(r.width, r.height); camera.aspect = r.width / Math.max(1, r.height); camera.updateProjectionMatrix();
  if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(r.width, r.height); }
}

// ---------- câmeras ----------
let camAnim = null, follow = null;
function flyTo(pos, target, ms = 900) { camAnim = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: target, s: performance.now(), ms }; }
function setCam(name, instant) {
  const { W, D } = G;
  const cams = {
    geral: [V(W * 0.5, -D * 0.62, D * 1.05), V(W / 2, D * 0.5, 0)],
    docas: [V(W / 2 - 20, -58, 34), V(W / 2, 8, 0)],
    cima: [V(W / 2, D / 2 - 0.1, W * 0.95), V(W / 2, D / 2, 0)],
  };
  if (name === 'seguir') { if (!follow) { toast('Clique num operador e depois em Seguir.'); return; } return; }
  follow = null;
  document.querySelectorAll('#views button[data-cam]').forEach((b) => b.classList.toggle('on', b.dataset.cam === name));
  const [p, t] = cams[name];
  if (instant) { camera.position.copy(p); controls.target.copy(t); } else flyTo(p, t);
}
function focusPlan(x, y, z = 0, dist = 26) { follow = null; flyTo(V(x + dist * 0.45, y - dist * 0.9, z + dist * 0.75), V(x, y, z)); }
$('btnQual').addEventListener('click', () => setQuality(quality === 'alta' ? 'leve' : 'alta'));
document.querySelectorAll('#views button[data-cam]').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.cam === 'seguir') {
    if (!selOp) { toast('Clique num operador no mapa ou na aba Equipe e depois em Seguir.'); return; }
    follow = selOp; document.querySelectorAll('#views button').forEach((x) => x.classList.toggle('on', x === b)); return;
  }
  setCam(b.dataset.cam);
}));

// ======================= operadores ao vivo =======================
const ops = new Map(); // id -> { g, kind, path, ... }
let selOp = null;

const OP_SCALE = 1.45;
function makeOp(o) {
  let g, kind = 'pessoa', forks = null, load = null, cart = null, jack = null, legs = [];
  if (o.papel === 'FORKLIFT') {
    kind = 'empilhadeira';
    g = makeForklift(); forks = g.userData.forks;
    load = makePalletLoad(); load.position.set(0, 0.12, -1.75); load.visible = false; forks.add(load);
  } else {
    g = new THREE.Group();
    const loader = /^CRACHA-07/.test(o.cracha ?? '');
    const vest = o.papel === 'PICKER' ? '#fac800' : o.papel === 'AUDITOR' ? '#8f5bd6' : loader ? '#f08c1e' : '#00964a';
    const p = makePerson(vest); g.add(p); legs = p.userData.legs;
    if (o.papel === 'PICKER') {
      cart = makeCart(); cart.position.set(0, 0, -0.95); g.add(cart);
      jack = makeJack(); jack.position.set(0, 0, -1.0); jack.visible = false; g.add(jack);
      load = makePalletLoad(); load.scale.set(0.9, 0.55, 0.85); load.position.set(0, 0.16, -1.0); load.visible = false; g.add(load);
    }
  }
  g.scale.setScalar(OP_SCALE);
  const tag = textSprite(o.nome, { size: 0.32, color: '#ffffff', bg: '#0b1322cc', bold: false });
  tag.position.y = o.papel === 'FORKLIFT' ? 3.3 : 2.25; g.add(tag); tag.material.depthTest = false; tag.renderOrder = 10;
  g.userData.opId = o.id;
  g.traverse((m) => { m.userData.opId = o.id; });
  scene.add(g);
  return { g, kind, forks, load, cart, jack, legs, pos: null, path: null, fork: 0, forkFrom: 0, forkTo: 0, forkT0: 0, forkMs: 1, phase: null, key: null, data: o };
}

function planOf(barcode) { const r = byBarcode.get(barcode); if (r) return r.g; const l = locByBarcode.get(barcode); return l ? G.where(l) : null; }
let locByBarcode = new Map();

/** Caminho pelo corredor: sai da rua até a via principal, anda na via e entra na rua de destino. */
function route(a, b) {
  const pts = [a];
  if (Math.abs(a.x - b.x) > 1.5 || Math.abs(a.y - b.y) > 60) {
    const ry = G.roadY;
    if (Math.abs(a.y - ry) > 0.5) pts.push({ x: a.x, y: ry });
    pts.push({ x: b.x, y: ry });
  }
  pts.push(b);
  const segs = []; let len = 0;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); segs.push(d); len += d; }
  return { pts, segs, len };
}
function along(p, f) {
  let d = p.len * Math.min(1, Math.max(0, f));
  for (let i = 0; i < p.segs.length; i++) {
    if (d <= p.segs[i] || i === p.segs.length - 1) {
      const t = p.segs[i] ? Math.min(1, d / p.segs[i]) : 1, A = p.pts[i], B = p.pts[i + 1];
      return { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t, dir: Math.atan2(B.x - A.x, B.y - A.y) };
    }
    d -= p.segs[i];
  }
  return { ...p.pts[p.pts.length - 1], dir: 0 };
}
function go(op, target, ms) {
  const from = op.pos ?? target;
  const p = route(from, target);
  op.path = { p, t0: performance.now(), ms: ms ?? Math.min(6000, Math.max(1500, p.len * 45)) };
}
function lift(op, toZ, ms = 1800) { op.forkFrom = op.fork; op.forkTo = toZ; op.forkT0 = performance.now(); op.forkMs = ms; }

let dockPark = 0;
function updateOps(equipe) {
  const seen = new Set();
  for (const o of equipe) {
    seen.add(o.id);
    let op = ops.get(o.id);
    if (!op) { op = makeOp(o); ops.set(o.id, op); }
    op.data = o;
    // onde o operador deveria estar agora
    let tgt = null, key = 'idle';
    if (o.tarefa_id) {
      key = `${o.tarefa_id}`;
      const src = planOf(o.origem), dst = planOf(o.destino);
      if (o.tipo === 'PICK' && src) tgt = src.front;
      else if (o.tipo === 'PACK' && src) tgt = src.front;
      else if (o.tipo === 'REPLENISH' && src) {
        if (op.key !== key) {   // nova descida de palete: ir, subir, pegar, descer, levar
          op.key = key; op.phase = 'ir'; op.src = src; op.dst = dst;
          go(op, src.front); if (op.load) op.load.visible = false;
        }
        continue;
      }
    } else if (o.contando) { const c = planOf(o.contando); if (c) tgt = c.front; key = `conta-${o.contando}`; }
    if (op.kind === 'empilhadeira' && !o.tarefa_id && op.phase && op.phase !== 'fim') {
      // a tarefa terminou no WMS: termina a animação rápido e solta o palete na apanha
      op.phase = 'fim'; if (op.dst) go(op, op.dst.front, 1500); lift(op, 0, 1200); if (op.load) setTimeout(() => { op.load.visible = false; }, 1300);
      op.key = 'idle'; continue;
    }
    if (!tgt && !op.pos) {
      const last = o.ultimo ? planOf(o.ultimo) : null;
      if (last) tgt = last.front;
      else { const bxs = Object.values(G.boxX); tgt = { x: bxs[(dockPark++ * 3) % bxs.length] + 2.6, y: 20 }; }
    }
    if (op.cart && o.tarefa_id && o.tipo === 'PICK') {
      const z = locByBarcode.get(o.origem)?.[1];
      const useCart = z === 'MIUDEZA' || z === 'NOBRE' || /^F-/.test(o.origem ?? '');
      op.cart.visible = useCart; op.jack.visible = !useCart;
    }
    if (tgt && op.key !== key) {
      op.key = key; go(op, tgt);
      if (op.load) op.load.visible = o.tipo === 'PICK' ? false : op.load.visible;
    }
    if (o.tipo === 'PICK' && op.load && op.path && performance.now() - op.path.t0 > op.path.ms) op.load.visible = true;
  }
  for (const [id, op] of ops) if (!seen.has(id)) { scene.remove(op.g); ops.delete(id); }
}

function stepOps(now) {
  for (const op of ops.values()) {
    if (op.path) {
      const f = (now - op.path.t0) / op.path.ms;
      const p = along(op.path.p, f);
      op.pos = { x: p.x, y: p.y };
      op.g.position.copy(V(p.x, p.y, 0));
      if (f < 1) op.g.rotation.y = p.dir + Math.PI;
      const walking = f < 1;
      op.legs.forEach((l, k) => { l.rotation.x = walking ? Math.sin(now * 0.012 + k * Math.PI) * 0.45 : 0; });
      if (f >= 1 && op.kind === 'empilhadeira' && op.phase) {
        if (op.phase === 'ir') { op.phase = 'subir'; lift(op, Math.max(0, op.src.z), 1800); op.path = null; }
        else if (op.phase === 'levar') { op.phase = 'baixar'; lift(op, Math.max(0, (op.dst?.z ?? 0)), 1200); op.path = null; }
      }
    }
    if (op.forks) {
      const f = Math.min(1, (now - op.forkT0) / op.forkMs);
      op.fork = op.forkFrom + (op.forkTo - op.forkFrom) * f;
      op.forks.position.y = op.fork / OP_SCALE;
      if (f >= 1 && op.phase === 'subir') { op.phase = 'descer'; op.load.visible = true; lift(op, 0, 1600); }
      else if (f >= 1 && op.phase === 'descer') { op.phase = 'levar'; if (op.dst) go(op, op.dst.front, 2500); }
    }
  }
  if (follow && ops.get(follow)) {
    const p = ops.get(follow).pos;
    if (p) { const t = V(p.x, p.y, 1); controls.target.lerp(t, 0.08); camera.position.lerp(V(p.x + 5, p.y - 14, 20), 0.05); }
  }
}

let fpsT0 = 0, fpsN = 0, fpsChecked = false;
function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();
  if (camAnim) {
    const f = Math.min(1, (now - camAnim.s) / camAnim.ms), e = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2;
    camera.position.lerpVectors(camAnim.p0, camAnim.p1, e); controls.target.lerpVectors(camAnim.t0, camAnim.t1, e);
    if (f >= 1) camAnim = null;
  }
  stepOps(now);
  controls.update();
  if (quality === 'alta' && composer) composer.render(); else renderer.render(scene, camera);
  for (const l of labelScene.children) {
    const d = l.position.distanceTo(camera.position);
    const k = Math.max(0, Math.min(1, (d - 22) / 18));
    l.material.opacity = k; l.visible = k > 0.02;
  }
  renderer.autoClear = false; renderer.render(labelScene, camera); renderer.autoClear = true;
  // computador fraco: depois de alguns segundos, passa sozinho para a qualidade leve
  if (!fpsChecked) {
    if (!fpsT0) fpsT0 = now; fpsN++;
    if (now - fpsT0 > 5000) {
      fpsChecked = true;
      const fps = fpsN * 1000 / (now - fpsT0);
      if (fps < 20 && quality === 'alta') { setQuality('leve'); toast(`Computador mais lento (${fps.toFixed(0)} quadros/s): passei para a qualidade leve.`); }
    }
  }
}

// ======================= clique no mapa =======================
let downAt = [0, 0];
function onClick(e) {
  if (Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return; // foi arrasto de câmera
  const r = renderer.domElement.getBoundingClientRect();
  const m = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(m, camera);
  const opMeshes = []; for (const op of ops.values()) op.g.traverse((x) => { if (x.isMesh) opMeshes.push(x); });
  const hits = raycaster.intersectObjects([...opMeshes, pallets, bayPick, ...Object.values(boxMarks)], false);
  for (const h of hits) {
    if (h.object.userData.opId) { openOp(h.object.userData.opId); return; }
    if (h.object.userData.box) { const c = (state?.cargas ?? []).find((x) => boxKey(x.box) === h.object.userData.box && x.status !== 'DISPATCHED'); if (c) openLoad(c.id); else showCard(`<h2>${esc(h.object.userData.box)}</h2><p class="who">Box livre agora.</p>`); return; }
    if (h.object === pallets) {
      const ent = [...byBarcode.values()].find((v) => v.i === h.instanceId);
      if (ent) { const [, , usage, aisle, bay] = ent.loc; openBay({ rua: aisle, predio: usage === 'FLOW_RACK' || ent.loc[0].startsWith('B-') ? null : bay, titulo: tituloLoc(ent.loc) }, ent.g); return; }
    }
    if (h.object === bayPick) { const c = pickInfo[h.instanceId]; openBay(c.info, c); return; }
  }
  // clicou no corredor ou no chão: abre o prédio mais perto do ponto clicado
  const g = new THREE.Vector3();
  if (raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), g)) {
    const x = g.x, y = -g.z;
    let best = null, bd = 1e9;
    for (const c of pickInfo) {
      const dx = Math.max(0, Math.abs(x - c.x) - c.w / 2), dy = Math.max(0, Math.abs(y - c.y) - c.d / 2);
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = c; }
    }
    if (best && bd < 9) openBay(best.info, best);
  }
}
function tituloLoc(l) {
  if (l[2] === 'FLOW_RACK') return `Flowrack · corredor ${l[3]}`;
  if (l[0].startsWith('B-')) return `Blocado · rua ${l[3]}`;
  return `Rua ${String(l[3]).padStart(2, '0')} · Prédio ${+l[4]}`;
}

// ======================= cartões =======================
function showCard(html) { $('cardBody').innerHTML = html; $('card').hidden = false; }
$('cardClose').addEventListener('click', () => { $('card').hidden = true; selBox.visible = false; });

async function openBay(info, g) {
  if (g) {
    selBox.visible = true;
    const h = g.h && g.kind ? (g.kind === 'rack' ? G.NL * G.LH : g.h) : g.h ?? 4;
    selBox.position.copy(V(g.x, g.bayY ?? g.y, h / 2)); selBox.scale.set((g.w ?? 1) + 0.3, h + 0.3, (g.BL ?? g.d ?? 1) + 0.3);
  }
  showCard(`<h2>${esc(info.titulo)}</h2><p class="who">Carregando...</p>`);
  try {
    const q = new URLSearchParams({ rua: info.rua }); if (info.predio) q.set('predio', info.predio);
    const d = await api('GET', `/torre/predio?${q}`);
    const pos = d.posicoes;
    const ocup = pos.filter((p) => p.itens.length).length;
    let h = `<h2>${esc(info.titulo)}</h2><p class="who">${pos.length} posições · ${ocup} ocupadas · ${pos.length - ocup} vazias${pos.some((p) => p.bloqueado) ? ' · <span class="tag b">bloqueio por ruptura</span>' : ''}</p>`;
    h += '<table><tr><th>Posição</th><th>Produto</th><th class="n">Saldo</th><th class="n">Reserv.</th><th>Palete / validade</th></tr>';
    const sorted = [...pos].sort((a, b) => Number(b.level) - Number(a.level) || String(a.position).localeCompare(String(b.position)) || a.barcode.localeCompare(b.barcode));
    for (const p of sorted.slice(0, 160)) {
      const tags = `${p.usage === 'PICKING' || p.usage === 'FLOW_RACK' ? '<span class="tag y">apanha</span> ' : ''}${p.bloqueado ? '<span class="tag b">bloqueado</span>' : ''}`;
      if (!p.itens.length) { h += `<tr><td><span class="lv">${esc(p.barcode)}</span><br>${tags}</td><td colspan="4" class="who">vazio</td></tr>`; continue; }
      p.itens.forEach((it, k) => {
        h += `<tr>${k === 0 ? `<td rowspan="${p.itens.length}"><span class="lv">${esc(p.barcode)}</span><br>${tags}</td>` : ''}
          <td><b>${esc(it.sku)}</b><br><span class="who">${esc(it.produto)}</span>${it.status !== 'AVAILABLE' ? ` <span class="tag b">${esc(it.status)}</span>` : ''}</td>
          <td class="n">${num(it.saldo)}</td><td class="n">${num(it.reservado)}</td>
          <td>${esc(it.palete ?? 'solto')}${it.validade ? `<br><span class="who">val. ${new Date(it.validade).toLocaleDateString('pt-BR')}</span>` : ''}</td></tr>`;
      });
    }
    h += '</table>';
    if (d.tarefas.length) h += `<div class="sec">Tarefas abertas aqui</div>` + d.tarefas.map((t) => `<div class="who">${esc(t.tipo)} · ${esc(t.sku)} · ${esc(t.origem)} → ${esc(t.destino)} · ${num(t.qtd)} un. · ${esc(t.operador ?? 'na fila')}</div>`).join('');
    showCard(h);
  } catch (err) { showCard(`<h2>${esc(info.titulo)}</h2><p class="err">${esc(err.message)}</p>`); }
}

const DEPS6 = ['GRANDEZA', 'MIUDEZA', 'BLOCADO', 'PESAVEIS', 'NOBRE', 'NOBRE_GRANDEZA'];
async function openLoad(id) {
  const c0 = (state?.cargas ?? []).find((x) => x.id === id);
  if (c0) { const bx = boxNum(c0.box); if (G.boxX[bx] != null) focusPlan(G.boxX[bx], 8, 0, 34); }
  try {
    const d = await api('GET', `/torre/carga/${id}`), c = d.carga;
    const pct = parseFloat(String(c.pct).replace(',', '.')) || 0;
    let h = `<h2>Carga ${esc(c.carga)} ${c.prioridade > 0 ? '<span class="tag y">PRIORIZADA</span>' : ''}</h2>
      <p class="who">${esc(c.nome)} · ${esc(c.veiculo)} · Box ${boxNum(c.box)} · partida ${hora(c.partida_prevista)}${c.h24 ? ' · 24 h' : ''}</p>
      <p><span class="tag ${c.atrasada ? 'b' : c.status === 'DISPATCHED' ? 'g' : 'bl'}">${esc(c.etapa)}</span> ${esc(c.status)} · ${esc(c.pct)} separado${c.gargalo ? ` · gargalo: <b>${esc(DEP_NOME[c.gargalo] ?? c.gargalo)}</b>` : ''} · volumes ${c.volumes_carregados}/${c.volumes}</p>
      <div class="bar"><i class="${c.atrasada ? 'late' : ''}" style="width:${Math.min(100, pct)}%"></i></div>
      <table><tr><th>Depósito</th><th class="n">Separação</th><th class="n">Conferência</th></tr>`;
    for (const dp of DEPS6) { const v = c.s?.[dp]; if (!v || (v[0] === '-' && v[1] === '-')) continue; h += `<tr><td>${esc(DEP_NOME[dp])}</td><td class="n">${esc(v[0])}</td><td class="n">${esc(v[1])}</td></tr>`; }
    h += `</table><div class="sec">Pedidos (ordem de entrega)</div><table><tr><th>#</th><th>Cliente</th><th class="n">Itens</th><th class="n">Separado</th><th class="n">Cortado</th></tr>`;
    for (const p of d.pedidos) h += `<tr><td>${p.entrega}</td><td>${esc(p.cliente)}</td><td class="n">${p.itens}</td><td class="n">${num(p.separado)}/${num(p.pedido_qtd)}</td><td class="n">${Number(p.cortado) ? `<span class="tag b">${num(p.cortado)}</span>` : '0'}</td></tr>`;
    h += `</table><p class="who">Na fila: ${d.tarefas.separar} a separar · ${d.tarefas.separando} separando agora · ${d.tarefas.conferir} a conferir</p><div class="row">`;
    if (c.status === 'PLANNED') h += `<button class="b1" data-act="liberar" data-id="${id}">Liberar onda</button>`;
    if (c.status !== 'DISPATCHED') h += c.prioridade > 0 ? `<button class="b2" data-act="prio0" data-id="${id}">Tirar prioridade</button>` : `<button class="b3" data-act="prio1" data-id="${id}">Priorizar carga</button>`;
    h += '</div>';
    showCard(h);
  } catch (err) { showCard(`<p class="err">${esc(err.message)}</p>`); }
}

async function openOp(id) {
  selOp = id;
  const op = ops.get(id); if (op?.pos) focusPlan(op.pos.x, op.pos.y, 0, 22);
  const o = op?.data;
  try {
    const d = await api('GET', `/torre/operador/${id}`);
    let h = `<h2>${esc(d.nome)}</h2><p class="who">${esc(ROLE[d.papel] ?? d.papel)} · ${esc(d.cracha)} · ${d.feitas_1h} tarefas na última hora</p>`;
    if (o?.tarefa_id) {
      h += `<div class="item"><h3>${o.tipo === 'PICK' ? 'Separando' : o.tipo === 'REPLENISH' ? 'Descendo palete' : 'Conferindo'}${o.carga ? ` · carga ${esc(o.carga)}` : ''}</h3>
        <p>${esc(o.sku)} · ${esc(o.produto)}<br>${esc(o.origem)} → ${esc(o.destino)} · ${num(o.qtd)} un.${o.palete ? ` · ${esc(o.palete)}` : ''}<br>desde ${hora(o.desde)}</p>`;
      if (o.status === 'ASSIGNED' && d.colegas.length) {
        h += `<div class="row"><select id="opPara">${d.colegas.map((c) => `<option value="${c.id}">${esc(c.nome)}</option>`).join('')}</select>
          <button class="b3" data-act="passar" data-id="${o.tarefa_id}">Passar a tarefa</button>
          <button class="b2" data-act="devolver" data-id="${o.tarefa_id}">Devolver para a fila</button></div>`;
      }
      h += '</div>';
    } else if (o?.contando) h += `<div class="item"><h3>Contando ${esc(o.contando)}</h3><p>contagem cega por ruptura</p></div>`;
    else h += '<p class="who">Sem tarefa agora.</p>';
    h += `<div class="row"><button class="b2" data-act="seguir">Seguir com a câmera</button></div>`;
    showCard(h);
  } catch (err) { showCard(`<p class="err">${esc(err.message)}</p>`); }
}

// ======================= ações =======================
async function act(kind, id, el) {
  try {
    el && (el.disabled = true);
    let r;
    if (kind === 'aprovar') r = await api('POST', `/torre/decisoes/${id}/aprovar`);
    else if (kind === 'rejeitar') r = await api('POST', `/torre/decisoes/${id}/rejeitar`, { motivo: 'Rejeitado na torre' });
    else if (kind === 'liberar') r = { message: `Onda liberada: ${(await api('POST', `/loads/${id}/release-wave`)).pickTasks} tarefas` };
    else if (kind === 'prio1' || kind === 'prio0') r = await api('POST', `/torre/cargas/${id}/prioridade`, { prioridade: kind === 'prio1' ? 1 : 0 });
    else if (kind === 'passar') r = await api('POST', `/torre/tarefas/${id}/atribuir`, { operadorId: $('opPara').value });
    else if (kind === 'devolver') r = await api('POST', `/torre/tarefas/${id}/atribuir`, { operadorId: null });
    else if (kind === 'modoA' || kind === 'modoP') r = await api('POST', `/torre/autonomia/${id}`, { modo: kind === 'modoA' ? 'AUTO' : 'APPROVAL' });
    else if (kind === 'aprovarTodas') {
      const ps = (state?.decisoes?.pendentes ?? []).filter((d) => d.acao === id);
      let ok = 0; for (const d of ps) { try { await api('POST', `/torre/decisoes/${d.id}/aprovar`); ok++; } catch { /* segue */ } }
      r = { message: `${ok} de ${ps.length} aprovadas` };
    } else if (kind === 'seguir') { follow = selOp; document.querySelectorAll('#views button').forEach((x) => x.classList.toggle('on', x.dataset.cam === 'seguir')); return; }
    toast(r?.message ?? 'Feito');
    await poll();
    if (['liberar', 'prio1', 'prio0'].includes(kind)) openLoad(id);
  } catch (err) { toast(err.message, true); } finally { el && (el.disabled = false); }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (b) { act(b.dataset.act, b.dataset.id, b); return; }
  const f = e.target.closest('[data-focus]');
  if (f) {
    const k = f.dataset.focus, v = f.dataset.v;
    if (k === 'carga') openLoad(v);
    else if (k === 'op') openOp(v);
    else if (k === 'box') { const bx = boxNum(v); if (G.boxX[bx] != null) focusPlan(G.boxX[bx], 8, 0, 34); }
    else if (k === 'local') { const r = byBarcode.get(v); if (r) { focusPlan(r.g.x, r.g.y, r.g.z, 18); openBay({ rua: r.loc[3], predio: r.loc[2] === 'FLOW_RACK' || v.startsWith('B-') ? null : r.loc[4], titulo: tituloLoc(r.loc) }, r.g); } }
  }
});

// ======================= painel lateral =======================
let tab = 'decisoes', state = null, cargaFiltro = 'ativas';
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => {
  tab = b.dataset.tab; document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b)); renderPanel();
}));
const ACAO = { RELEASE_WAVE: 'Liberar onda', CUT_LINE: 'Cortar item', REPLENISH: 'Ressuprimento', COUNT_ADJUST: 'Ajuste de contagem' };
const ST = { AUTO: ['g', 'automático'], APPROVED: ['bl', 'aprovado'], REJECTED: ['b', 'rejeitado'] };

function renderPanel() {
  if (!state) return;
  const P = $('panel'); let h = '';
  if (tab === 'decisoes') {
    const pend = state.decisoes.pendentes;
    if (!pend.length) h += '<p class="empty">Nenhuma decisão esperando você. O que está em automático o sistema faz sozinho e aparece no histórico abaixo.</p>';
    const grupos = {}; pend.forEach((d) => (grupos[d.acao] ??= []).push(d));
    for (const [a, ds] of Object.entries(grupos)) {
      h += `<div class="sec">${esc(ACAO[a] ?? a)} · ${ds.length} esperando ${ds.length > 1 ? `<button class="b2" data-act="aprovarTodas" data-id="${a}" style="margin-left:6px;padding:2px 8px;min-height:26px">Aprovar todas</button>` : ''}</div>`;
      for (const d of ds) h += `<div class="item"><h3>${esc(d.titulo)}</h3><p>${esc(d.detalhe ?? '')}</p><div class="row">
          <button class="b1" data-act="aprovar" data-id="${d.id}">Aprovar</button><button class="b2" data-act="rejeitar" data-id="${d.id}">Rejeitar</button>
          ${d.load_id ? `<button class="b2" data-focus="carga" data-v="${d.load_id}">Ver carga</button>` : ''}</div></div>`;
    }
    h += '<div class="sec">Histórico de decisões</div>';
    h += state.decisoes.recentes.map((d) => `<div class="item"><h3><span class="tag ${ST[d.status]?.[0] ?? ''}">${ST[d.status]?.[1] ?? d.status}</span> ${esc(d.titulo)}</h3><p>${esc(d.detalhe ?? '')}<br><span class="who">${esc(d.quem ?? '')} · ${hora(d.quando)}</span></p></div>`).join('') || '<p class="empty">Ainda sem decisões.</p>';
  } else if (tab === 'alertas') {
    h += state.alertas.map((a) => {
      const foco = a.carga ? `data-focus="carga" data-v="${a.carga}"` : a.foco?.local ? `data-focus="local" data-v="${esc(a.foco.local)}"` : a.foco?.box ? `data-focus="box" data-v="${esc(a.foco.box)}"` : '';
      return `<div class="item ${a.nivel} ${foco ? 'click' : ''}" ${foco}><h3>${esc(a.titulo)}</h3><p>${esc(a.detalhe ?? '')}</p></div>`;
    }).join('') || '<p class="empty">Sem alertas agora.</p>';
  } else if (tab === 'cargas') {
    const F = { ativas: ['Em andamento', (c) => ['WAVED', 'PICKING', 'PACKING', 'STAGED', 'LOADING'].includes(c.status)], fila: ['Na fila', (c) => c.status === 'PLANNED'], todas: ['Todas', () => true], desp: ['Despachadas', (c) => c.status === 'DISPATCHED'] };
    h += `<div class="row" style="margin:0 0 8px">${Object.entries(F).map(([k, [n]]) => `<button class="${k === cargaFiltro ? 'b3' : 'b2'}" data-filtro="${k}">${n}</button>`).join('')}</div>`;
    const list = state.cargas.filter(F[cargaFiltro][1]);
    h += list.map((c) => {
      const pct = parseFloat(String(c.pct).replace(',', '.')) || 0;
      return `<div class="item click" data-focus="carga" data-v="${c.id}"><h3>${c.prioridade > 0 ? '★ ' : ''}${esc(c.carga)} · Box ${boxNum(c.box)} · ${esc(c.veiculo)}</h3>
        <p>${esc(c.nome)}<br><span class="tag ${c.atrasada ? 'b' : c.status === 'DISPATCHED' ? 'g' : 'bl'}">${esc(c.etapa)}</span> ${esc(c.pct)}${c.gargalo ? ` · gargalo ${esc(DEP_NOME[c.gargalo] ?? c.gargalo)}` : ''} · vol. ${c.volumes_carregados}/${c.volumes} · partida ${hora(c.partida_prevista)}</p>
        <div class="bar"><i class="${c.atrasada ? 'late' : ''}" style="width:${Math.min(100, pct)}%"></i></div></div>`;
    }).join('') || '<p class="empty">Nenhuma carga neste filtro.</p>';
  } else if (tab === 'equipe') {
    for (const papel of ['PICKER', 'FORKLIFT', 'PACKER', 'AUDITOR']) {
      const es = state.equipe.filter((o) => o.papel === papel); if (!es.length) continue;
      h += `<div class="sec">${ROLE[papel]}es · ${es.filter((o) => o.tarefa_id || o.contando).length} de ${es.length} trabalhando</div>`.replace('Conferentees', 'Conferentes').replace('Separadores', 'Separadores');
      h += es.map((o) => `<div class="item click" data-focus="op" data-v="${o.id}"><h3>${esc(o.nome)}</h3><p>${o.tarefa_id ? `${o.tipo === 'PICK' ? 'Separando' : o.tipo === 'REPLENISH' ? 'Descendo palete' : 'Conferindo'} ${esc(o.sku)} · ${esc(o.origem)}${o.carga ? ` · carga ${esc(o.carga)}` : ''}` : o.contando ? `Contando ${esc(o.contando)}` : 'Sem tarefa'}</p></div>`).join('');
    }
  } else if (tab === 'autonomia') {
    h += '<p class="who" style="margin:0 0 10px">Escolha o que o sistema faz sozinho e o que espera a sua aprovação. A mudança vale na hora e fica registrada na auditoria.</p>';
    h += state.autonomia.map((r) => `<div class="item"><h3>${esc(r.nome)}</h3><p>${esc(r.descricao)}</p><div class="auto">
        <button class="${r.modo === 'AUTO' ? 'on a' : ''}" data-act="modoA" data-id="${r.acao}">Automático</button>
        <button class="${r.modo === 'APPROVAL' ? 'on p' : ''}" data-act="modoP" data-id="${r.acao}">Com aprovação</button></div></div>`).join('');
    h += `<p class="who">Limite de cargas no chão ao mesmo tempo: ${state.kpis.limite_no_chao}. Acima disso o sistema não libera nem propõe novas ondas.</p>`;
  }
  const keep = P.scrollTop; P.innerHTML = h; P.scrollTop = keep;
  P.querySelectorAll('[data-filtro]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); cargaFiltro = b.dataset.filtro; renderPanel(); }));
}

function renderTop() {
  const k = state.kpis, t = k.tarefas;
  const pend = state.decisoes.pendentes.length, al = state.alertas.length, alto = state.alertas.filter((a) => a.nivel === 'alto').length;
  const K = [
    [`${k.despachadas}/${k.cargas}`, 'cargas despachadas'], [`${k.no_chao}/${k.limite_no_chao}`, 'cargas no chão'], [k.prontas, 'prontas na doca'],
    [t.separar, 'a separar'], [t.conferir, 'a conferir'], [t.ressuprir, 'ressuprimentos'], [t.separadas_1h, 'separações/hora'],
    [state.equipe.filter((o) => o.tarefa_id).length + '/' + state.equipe.length, 'operadores ativos'],
    [pend, 'decisões', pend ? 'warn' : ''], [al, 'alertas', alto ? 'bad' : al ? 'warn' : ''],
  ];
  $('kpis').innerHTML = K.map(([v, l, c]) => `<div class="kpi ${c ?? ''}"><b>${v}</b><span>${l}</span></div>`).join('');
  $('nDec').textContent = pend || ''; $('nAl').textContent = al || '';
}

function paintBoxes() {
  const BOXC = { livre: '#3c4350', sep: '#3ea0ff', pronto: '#00964a', carr: '#fac800', atraso: '#d8432f' };
  const st = {};
  for (const c of state.cargas) {
    if (c.status === 'DISPATCHED' || c.status === 'PLANNED') continue;
    st[boxKey(c.box)] = c.atrasada ? 'atraso' : c.status === 'LOADING' ? 'carr' : c.status === 'STAGED' ? 'pronto' : 'sep';
    // caminhão encostado quando o veículo chegou
    if (c.chegou && !trucks[boxKey(c.box)]) trucks[boxKey(c.box)] = makeTruck(c);
  }
  for (const [bx, m] of Object.entries(boxMarks)) m.material.color.set(BOXC[st[bx] ?? 'livre']);
  for (const [bx, t] of Object.entries(trucks)) {
    const c = state.cargas.find((x) => boxKey(x.box) === bx && x.chegou && x.status !== 'DISPATCHED');
    if (!c) { scene.remove(t); delete trucks[bx]; }
  }
}
function makeTruck(c) {
  const x = G.boxX[boxNum(c.box)]; if (x == null) return null;
  const g = makeVehicle(c.veiculo);
  g.rotation.y = Math.PI;              // traseira encostada na doca, cabine para o pátio
  g.position.copy(V(x, -0.95, 0));
  scene.add(g);
  return g;
}

// ======================= laço de atualização =======================
let cursor = null, busy = false;
async function poll() {
  if (busy) return; busy = true;
  try {
    state = await api('GET', '/torre/estado');
    renderTop(); renderPanel(); paintBoxes(); updateOps(state.equipe);
    if (cursor) {
      const oc = await api('GET', `/torre/ocupacao?desde=${encodeURIComponent(cursor)}`);
      cursor = oc.cursor;
      for (const [bc, on] of oc.mudou) { const r = byBarcode.get(bc); if (r) setOne(r.i, !!on); }
      if (oc.mudou.length) { pallets.instanceMatrix.needsUpdate = true; palletBase.instanceMatrix.needsUpdate = true; }
    }
  } catch (err) { console.warn(err); } finally { busy = false; }
}
setInterval(() => { $('clock').textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }, 1000);

let started = false;
async function start() {
  if (started) return; started = true;
  try {
    const mapa = await api('GET', '/torre/mapa');
    locByBarcode = new Map(mapa.locais.map((l) => [l[0], l]));
    buildScene(mapa);
    cursor = mapa.cursor;
    $('loading').hidden = true;
    await poll();
    setInterval(poll, 1500);
  } catch (err) { started = false; $('loading').textContent = `Não consegui carregar o CD: ${err.message}`; }
}
if (TOKEN) { $('login').hidden = true; start(); }
