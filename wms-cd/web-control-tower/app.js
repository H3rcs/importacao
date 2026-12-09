// Torre de Controle do CD — mapa 3D ao vivo ligado ao banco do WMS.
// Projeto e desenvolvimento: Hércules Santos da Silva Lima.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildTextures, loadPhotoTextures, buildMaterials, skyTexture, TEX, MAT, makeVehicle, makePerson, makeCart, makeJack, makeForklift, makeJet, makePalletLoad, palletGeometries, loadModels, hasModels, mixers, animar, soltar } from './visual.js';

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
  if (TOKEN) { h.authorization = `Bearer ${TOKEN}`; h['x-wms-token'] = TOKEN; }
  if (method !== 'GET') h['idempotency-key'] = uuid();
  // o token vai também na URL: se o proxy da rede apagar os cabeçalhos, a sessão continua valendo
  const url = TOKEN ? `${API}${path}${path.includes('?') ? '&' : '?'}t=${encodeURIComponent(TOKEN)}` : API + path;
  const r = await fetch(url, { method, headers: h, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.includes('badge-login')) { showLogin(); throw new Error('Sessão encerrada. Entre de novo com o crachá.'); }
  if (!r.ok) throw new Error(j?.error?.message ?? `Erro ${r.status}`);
  return j;
}
// Sessão vencida (o banco foi remontado ou passou do turno): esquece o token e volta para a tela de entrada.
function showLogin() {
  TOKEN = null;
  try { sessionStorage.removeItem('torreToken'); } catch { /* ok */ }
  $('login').hidden = false;
  $('loginErr').textContent = 'Sua sessão terminou. Entre de novo com o crachá e o PIN.';
}
$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginErr').textContent = '';
  try {
    const r = await api('POST', '/rf/auth/badge-login', { badge: $('badge').value.trim(), pin: $('pin').value, deviceId: `TORRE-${uuid().slice(0, 8)}` });
    TOKEN = r.token;
    try { sessionStorage.setItem('torreToken', TOKEN); } catch { /* ok */ }
    $('login').hidden = true;
    $('loading').textContent = 'Carregando o CD…';
    if (started) poll(); else start();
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
const ROLE = { PICKER: 'Separador', FORKLIFT: 'Empilhador', PACKER: 'Conferente', AUDITOR: 'Conferente (contagem)', JET: 'Operador de jet', REPLENISHER: 'Repositor' };
const ROLE_PL = { PICKER: 'Separadores', FORKLIFT: 'Empilhadeiras', PACKER: 'Conferentes e equipe de carregamento', AUDITOR: 'Conferente de contagem', JET: 'Jets', REPLENISHER: 'Repositores do flowrack' };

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
    for (const a of aisleList(rb.aisles)) G.bays[a] = { first, count, zone: rb.zone, encurtar: !!rb.encurtar };
  }
  // lado de cada prédio: ímpar à esquerda, par à direita; nas ruas de "lado_invertido" é o contrário
  const INV = new Set((L.lado_invertido ?? []).map(Number));
  G.side = (a, bay) => (Number(bay) % 2 ? -1 : 1) * (INV.has(Number(a)) ? -1 : 1);
  G.paridade = (a, side) => ((side < 0) !== INV.has(Number(a)) ? 'impar' : 'par');
  const circ = [...plan.circulation].sort((a, b) => a.y - b.y);
  G.road = circ[0]; G.roadY = circ[0].y + circ[0].d / 2;
  const dk = L.docks, n = dk.shipping;
  const [o1, o2] = String(dk.shipping_order_left_to_right ?? `1-${n}`).split('-').map(Number);
  const order = o1 > o2 ? range(o2, o1).reverse() : range(o1, o2);
  G.boxX = {}; order.forEach((bx, i) => { G.boxX[bx] = 12 + i * (G.W - 24) / Math.max(1, order.length - 1); });
  G.aisle = (a) => {
    const { b, i, n: k } = G.aisleBlock[a];
    const module = b.w / k, xc = b.x + (i + 0.5) * module;
    let y0 = b.y, y1 = b.y + b.d;
    const bb = G.bays[a];
    if (bb?.encurtar) {   // rua mais curta: ocupa só o trecho dos seus prédios, na mesma escala das vizinhas
      const f0 = rk.bay_first_number, n0 = rk.bays_per_aisle;
      y0 = b.y + (bb.first - f0) / n0 * b.d; y1 = y0 + bb.count / n0 * b.d;
    }
    return { xc, y0, y1, off: Math.max(0.6, Math.min(module / 2 - G.DEPTH / 2, 2.25)), module };
  };
  // ruas transversais: prédios que não existem na planilha viram corredor (só nas ruas cortadas)
  const tem = new Set(locais.filter((l) => l[4] && +l[5] === 1 && /^\d+$/.test(String(l[3]))).map((l) => `${+l[3]}|${+l[4]}`));
  G.trans = (L.transversais ?? []).map((t) => ({ ...t, al: aisleList(t.ruas), lo: t.predios[0], hi: t.predios[1] }));
  // Blocado: lados sem porta-paletes (palete no chão)
  const BC = L.blocado_chao ?? {};
  G.noChao = (a, side) => (BC[String(a)] ?? []).includes(G.paridade(a, side));
  G.gapFrom = (a, bay) => (G.trans.find((t) => bay >= t.lo && bay <= t.hi && t.al.includes(a))?.pulmao_a_partir_do_nivel ?? 3);
  // a passagem da transversal é livre em todas as ruas que ela corta (mesmo onde a planilha tem algum endereço de apanha nesses prédios)
  G.isGap = (a, bay) => G.trans.some((t) => bay >= t.lo && bay <= t.hi && t.al.includes(a));
  // até onde vai cada lado da rua e quantos níveis tem, pelo que existe na planilha (apanha + pulmão)
  G.lado = {};
  for (const l of locais) {
    if (!['PICKING', 'BULK_STORAGE'].includes(l[2]) || !/^\d+$/.test(String(l[3])) || !/^\d+$/.test(String(l[4]))) continue;
    const a = +l[3], bay = +l[4], k = `${a}|${G.side(a, bay)}`, lv = +l[5] || 1;
    const e = G.lado[k] ?? (G.lado[k] = { lo: bay, hi: bay, nl: 1 });
    e.lo = Math.min(e.lo, bay); e.hi = Math.max(e.hi, bay); e.nl = Math.max(e.nl, lv);
  }
  // curva no fundo: a fileira do meio (costas com costas) para antes do fim, abrindo a passagem de uma rua para a outra
  const CF = L.curva_fundo ?? null; G.curva = CF;
  G.fimLado = (a, side) => {
    const { y0, y1 } = G.aisle(a);
    if (!CF || !(CF.lados?.[String(a)] ?? []).includes(G.paridade(a, side))) return y1;
    return Math.max(y0 + 1, y1 - (CF.metros ?? 4.5));
  };
  G.bayY = (a, bay) => {
    const { y0 } = G.aisle(a), y1 = G.fimLado(a, G.side(a, bay)), { first, count } = G.bays[a] ?? { first: 10, count: 120 };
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
    if (usage === 'TRANSIT' && /^[A-Z]$/.test(aisle)) {     // ponto de entrada (M) do andar do flowrack
      const f = G.flow[aisle]; if (!f) return null;
      const fl = Number(level), x = f.xc + (aisle === 'A' ? -1 : 1) * (0.6 + fl * 1.3), y = f.y0 - 2.2;
      return { x, y, z: 0, w: 1.0, d: 1.1, h: 1.2, front: { x, y: y - 1.3 }, kind: 'ponto' };
    }
    const a = Number(aisle);
    if (usage === 'TRANSIT' && +level === 0) {                // tag no chão, no pé do prédio
      if (!G.aisleBlock[a] || !bay) return null;
      const { xc, off } = G.aisle(a), { y } = G.bayY(a, Number(bay));
      const x = xc + G.side(a, bay) * off * 0.35;
      return { x, y, z: 0, w: 1.0, d: 1.1, h: 1.3, front: { x: xc - G.side(a, bay) * off * 0.2, y }, kind: 'tag' };
    }
    if (bc.startsWith('B-')) {
      const ab = G.aisleBlock[a]; if (!ab) return null;
      const { b, i, n: k } = ab, m = b.w / k, x = b.x + (i + 0.5) * m, np = G.bloc[aisle] ?? 40, y = b.y + (Number(bay) - 0.5) * b.d / np;
      return { x, y, z: 0, w: m * 0.7, d: Math.min(1.1, b.d / np - 0.2), h: 1.4, front: { x: x + m * 0.45, y }, kind: 'bloc' };
    }
    if (!G.aisleBlock[a] || !bay || !level) return null;
    if (G.isGap(a, +bay) && +level < G.gapFrom(a, +bay)) return null;   // dentro da passagem da transversal não se desenha palete
    const { xc, off } = G.aisle(a), { y, BL } = G.bayY(a, Number(bay));
    const nCell = G.cell[`${a}|${+bay}|${+level}`] ?? 1, slot = (BL - 0.2) / nCell, kpos = Math.max(0, Number(position || 1) - 1);
    const x = xc + G.side(a, bay) * off;
    return { x, y: y - BL / 2 + 0.1 + (kpos + 0.5) * slot, z: (Number(level) - 1) * G.LH + 0.04, w: 0.95, d: Math.min(1.2, slot - 0.12), h: G.LH * (Number(level) > 1 ? 0.62 : 0.7),
             front: { x: xc, y: y - BL / 2 + 0.1 + (kpos + 0.5) * slot }, kind: 'rack', bayY: y, BL };
  };
  return G;
}

// ======================= cena =======================
let G, scene, camera, renderer, controls, raycaster, pallets, palletBase, bayPick, boxMarks = {}, trucks = {}, selBox;
let depColors = true;
const byBarcode = new Map();   // barcode -> { i (instância do palete), loc, geo }
const pickInfo = [], byIdx = [];           // índice da coluna clicável -> { rua, predio, titulo }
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
  detalhe(q === 'alta');
  try { localStorage.setItem('torreQualidade', q); } catch { /* ok */ }
  const b = $('btnQual'); if (b) b.textContent = `Qualidade: ${q}`;
  resize();
}

// qualidade alta: paletes com caixas e estrado de verdade, contraventamento nas estruturas, protetores de coluna
let geoSimples = null, geoDetalhe = null, extrasAlta = [];
function detalhe(on) {
  if (!pallets) return;
  geoSimples ??= pallets.geometry;
  geoDetalhe ??= palletGeometries();
  pallets.geometry = on ? geoDetalhe.carga : geoSimples;
  pallets.material.map = on ? TEX.cartonOne : TEX.carton; pallets.material.needsUpdate = true;
  palletBase.geometry = on ? geoDetalhe.base : geoSimples;
  for (const m of extrasAlta) m.visible = on;
}

/**
 * Piso com acabamento de CD de verdade, sem custo por quadro:
 *  - sombra de contato "assada" numa textura (escurece o chão sob e ao lado das estantes e junto às paredes),
 *    feita uma vez no carregamento; vale nas duas qualidades;
 *  - faixa amarela de segurança na frente de cada estante, linha de parada branca e faixa de pedestre
 *    na saída de cada rua para a via principal.
 */
function pisoAssado(pegadas, plan) {
  const { W, D, DEPTH } = G, px = 4;   // 4 pixels por metro: a sombra é suave, não precisa de mais
  const c = document.createElement('canvas'); c.width = Math.ceil(W * px); c.height = Math.ceil(D * px);
  const x = c.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
  const ret = (x0, y0, x1, y1, a, blur) => {   // retângulo no plano (metros) -> canvas (y para cima)
    x.filter = `blur(${blur}px)`; x.fillStyle = `rgba(255,255,255,${a})`;
    x.fillRect(Math.min(x0, x1) * px, (D - Math.max(y0, y1)) * px, Math.abs(x1 - x0) * px, Math.abs(y1 - y0) * px);
  };
  for (const p of pegadas) {
    const a = Math.min(0.72, 0.38 + p.h / 30);
    ret(p.x - DEPTH / 2 - 0.8, p.ya - 0.6, p.x + DEPTH / 2 + 0.8, p.yb + 0.6, a * 0.6, 12);   // penumbra larga
    ret(p.x - DEPTH / 2 - 0.15, p.ya - 0.1, p.x + DEPTH / 2 + 0.15, p.yb + 0.1, a, 3);           // contato
  }
  for (const f of Object.values(G.flow)) for (const s of [-1, 1]) ret(f.xc + s * f.off - 0.7, f.y0 - 0.3, f.xc + s * f.off + 0.7, f.y1 + 0.3, 0.4, 5);
  for (const [x0, y0, x1, y1] of [[0, 0, 2.5, D], [W - 2.5, 0, W, D], [0, D - 2.5, W, D]]) ret(x0, y0, x1, y1, 0.3, 12);
  for (const cc of plan.supervision_centers ?? []) ret(cc.x - 0.4, cc.y - 0.4, cc.x + cc.w + 0.4, cc.y + cc.d + 0.4, 0.35, 6);
  x.filter = 'none';
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.NoColorSpace; tex.anisotropy = 4;
  const sombra = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshBasicMaterial({ color: '#000000', alphaMap: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, fog: true }));
  sombra.rotation.x = -Math.PI / 2; sombra.position.copy(V(W / 2, D / 2, 0.004)); sombra.renderOrder = 1;
  scene.add(sombra);

  // faixas pintadas: uma InstancedMesh por cor (milhares de traços, duas chamadas de desenho)
  const am = [], br = [];
  for (const p of pegadas) {
    const xl = p.x - p.side * (DEPTH / 2 + 0.22);   // do lado do corredor
    am.push([xl, (p.ya + p.yb) / 2, 0.1, p.yb - p.ya]);
  }
  const ruas = new Map();
  for (const p of pegadas) { const r = ruas.get(p.xc) ?? { y0: Infinity, larg: 0 }; r.y0 = Math.min(r.y0, p.ya); r.larg = Math.max(r.larg, Math.abs(p.x - p.xc) * 2 - DEPTH - 0.6); ruas.set(p.xc, r); }
  for (const [xc, r] of ruas) {
    if (r.larg < 1.5) continue;
    br.push([xc, r.y0 - 0.35, r.larg, 0.3]);                                       // linha de parada
    for (let k = 0, n = Math.max(2, Math.floor(r.larg / 0.8)); k < n; k++) {      // faixa de pedestre
      const xx = xc - r.larg / 2 + (k + 0.5) * (r.larg / n);
      br.push([xx, r.y0 - 1.9, Math.min(0.4, r.larg / n * 0.55), 2.2]);
    }
  }
  const geo = new THREE.BoxGeometry(1, 1, 1), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  for (const [lista, cor] of [[am, '#f5c400'], [br, '#f2f2ee']]) {
    if (!lista.length) continue;
    const mat = new THREE.MeshStandardMaterial({ color: cor, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -4 });
    const im = new THREE.InstancedMesh(geo, mat, lista.length);
    lista.forEach(([cx, cy, w, d], i) => { m4.compose(V(cx, cy, 0.006), q, sc.set(w, 0.012, d)); im.setMatrixAt(i, m4); });
    im.receiveShadow = true; scene.add(im);
  }
}

function buildScene(mapa) {
  G = buildGeo(mapa.layout, mapa.locais);
  const { W, D, LH, NL } = G;
  buildTextures(); buildMaterials(); loadPhotoTextures();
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
  // mouse como no AutoCAD: esquerdo arrasta, rodinha rolando dá zoom (no ponto do cursor), rodinha apertada gira;
  // o direito abre o menu de ações do que estiver embaixo do cursor
  controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: -1 };
  controls.zoomToCursor = true;
  renderer.domElement.addEventListener('contextmenu', onMenu);
  renderer.domElement.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });   // rodinha apertada não liga a rolagem automática do Windows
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
      if (!b.label) continue;
      const t = textSprite(b.label, { size: 2.6, color: '#ffffff', bg: '#0e3d8cd0' }); t.position.copy(V(b.x + b.w / 2 + (b.label_x_offset ?? 0), b.y + b.d + 3, 9)); labelScene.add(t);
    }
  }

  // porta-paletes: montantes com furação e longarinas laranja
  const upGeo = new THREE.BoxGeometry(1, 1, 1);
  const ups = [], beams = [], pegadas = [];   // pegadas: chão ocupado por estante (sombra assada e faixas do corredor)
  for (const a of Object.keys(G.aisleBlock).map(Number)) {
    const ab = G.aisleBlock[a]; if (ab.b.kind !== 'rack') continue;
    const { xc, y0, y1, off } = G.aisle(a), { count } = G.bays[a] ?? { count: 120 };
    const pairs = Math.ceil(count / 2), BL = (y1 - y0) / pairs;
    const { first } = G.bays[a] ?? { first: 10 };
    for (const side of [-1, 1]) {
      const x = xc + side * off;
      const y1 = G.fimLado(a, side), BL = (y1 - y0) / pairs;   // lado que termina antes (curva no fundo)
      if (G.noChao(a, side)) {   // blocado no chão: só a faixa amarela demarcando a área
        scene.add(slab(x - G.DEPTH / 2, y0, 0.01, x - G.DEPTH / 2 + 0.1, y1, 0.03, MAT.yellow));
        scene.add(slab(x + G.DEPTH / 2 - 0.1, y0, 0.01, x + G.DEPTH / 2, y1, 0.03, MAT.yellow));
        continue;
      }
      // prédio do par k neste lado (ímpar = esquerda); vão = transversal
      const bayOf = (k) => { const b = first + 2 * k; return G.side(a, b) === side ? b : b + 1; };
      // o lado só existe do primeiro ao último prédio que a planilha tem nele, e só com os níveis que ele tem
      const ext = G.lado[`${a}|${side}`]; if (!ext) continue;
      const kLo = Math.max(0, Math.floor((ext.lo - first) / 2)), kHi = Math.min(pairs - 1, Math.floor((ext.hi - first) / 2));
      if (kHi < kLo) continue;
      const nl = ext.nl, topo = nl * LH + 0.2;
      pegadas.push({ x, side, xc, ya: y0 + kLo * BL, yb: y0 + (kHi + 1) * BL, h: topo });
      // montantes: dentro da transversal não tem (a passagem fica livre); só nas bordas dela
      for (let k = kLo; k <= kHi + 1; k++) {
        const vaoAntes = k > kLo && G.isGap(a, bayOf(k - 1)), vaoDepois = k <= kHi && G.isGap(a, bayOf(k));
        if (vaoAntes && vaoDepois) continue;
        ups.push([x, y0 + k * BL, topo]);
      }
      // longarinas por trecho: na transversal só do nível do pulmão para cima; prateleira de 1 nível tem a longarina do topo
      const nivelTopo = Math.max(1, nl - 1);
      let k0 = kLo, lv0 = null;
      for (let k = kLo; k <= kHi + 1; k++) {
        const from = k === kHi + 1 ? -1 : G.isGap(a, bayOf(k)) ? G.gapFrom(a, bayOf(k)) : 1;
        if (lv0 === null) { lv0 = from; k0 = k; continue; }
        if (from !== lv0) {
          for (let lv = Math.max(1, lv0 - 1); lv <= nivelTopo; lv++) beams.push([x, y0 + (k0 + k) / 2 * BL, lv * LH, (k - k0) * BL]);
          lv0 = from; k0 = k;
        }
      }
    }
    const lab = textSprite(String(a).padStart(2, '0'), { size: 2.2, color: '#ffffff', bg: '#0e3d8c' });
    lab.position.copy(V(xc, y0 - 1.6, 7.5)); labelScene.add(lab);
  }
  // marcação da curva no fundo das ruas que dão a volta
  if (G.curva?.ruas?.length === 2) {
    const [r1, r2] = G.curva.ruas, A1 = G.aisle(r1), A2 = G.aisle(r2);
    const yc = (G.fimLado(r1, 1) + A1.y1) / 2;
    scene.add(slab(A1.xc, yc - 0.06, 0.004, A2.xc, yc + 0.06, 0.02, MAT.yellow));
    for (const A of [A1, A2]) scene.add(slab(A.xc - 0.06, yc - 6, 0.004, A.xc + 0.06, yc, 0.02, MAT.yellow));
    const lab = textSprite('Curva', { size: 1.2, color: '#0e3d8c', bg: '#fac800' }); lab.position.copy(V((A1.xc + A2.xc) / 2, yc, 1.5)); labelScene.add(lab);
  }
  const upMesh = new THREE.InstancedMesh(upGeo, longe(new THREE.MeshStandardMaterial({ map: TEX.upright, roughness: 0.45, metalness: 0.4 })), ups.length * 2);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  let ui = 0;
  for (const [x, y, h] of ups) for (const dx of [-G.DEPTH / 2 + 0.05, G.DEPTH / 2 - 0.05]) { m4.compose(V(x + dx, y, h / 2), q, sc.set(0.09, h, 0.09)); upMesh.setMatrixAt(ui++, m4); }
  upMesh.castShadow = true; upMesh.receiveShadow = true; scene.add(upMesh);
  // contraventamento das cabeceiras (diagonais em zigue-zague entre o montante da frente e o de trás) e travessas
  {
    const passo = 1.6, diag = [];
    for (const [x, y, h] of ups) for (let z = 0.25, k = 0; z + passo <= h; z += passo, k++) diag.push([x, y, z, k % 2 ? 1 : -1]);
    const len = Math.hypot(G.DEPTH - 0.1, passo), ang = Math.atan2(passo, G.DEPTH - 0.1);
    const br = new THREE.InstancedMesh(upGeo, longe(new THREE.MeshStandardMaterial({ color: '#2f5fae', roughness: 0.5, metalness: 0.4 })), diag.length);
    const rot = new THREE.Quaternion();
    diag.forEach(([x, y, z, s], i) => { rot.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -s * ang); m4.compose(V(x, y, z + passo / 2), rot, sc.set(len, 0.035, 0.05)); br.setMatrixAt(i, m4); });
    br.visible = false; scene.add(br); extrasAlta.push(br);
    // protetor amarelo e preto no pé das colunas da ponta de cada rua (onde a empilhadeira faz a curva)
    const pontas = [];
    const porRua = new Map();
    for (const u of ups) { const k = u[0].toFixed(2); const v = porRua.get(k); if (!v) porRua.set(k, [u, u]); else { if (u[1] < v[0][1]) v[0] = u; if (u[1] > v[1][1]) v[1] = u; } }
    for (const [a, b] of porRua.values()) for (const u of [a, b]) for (const dx of [-G.DEPTH / 2 + 0.05, G.DEPTH / 2 - 0.05]) pontas.push([u[0] + dx, u[1]]);
    const pt = new THREE.InstancedMesh(upGeo, new THREE.MeshStandardMaterial({ map: TEX.hazard ?? null, color: TEX.hazard ? '#ffffff' : '#fac800', roughness: 0.6 }), pontas.length);
    pontas.forEach(([x, y], i) => { m4.compose(V(x, y, 0.3), q, sc.set(0.2, 0.2, 0.6)); pt.setMatrixAt(i, m4); });
    pt.visible = false; scene.add(pt); extrasAlta.push(pt);
  }
  const bmMesh = new THREE.InstancedMesh(upGeo, longe(new THREE.MeshStandardMaterial({ color: '#e46d14', roughness: 0.4, metalness: 0.3 }), 30, 100, 0.85), beams.length * 2);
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

  pisoAssado(pegadas, mapa.layout.plan);

  // ruas transversais: faixa amarela no piso cruzando as ruas cortadas + nome
  G.crossY = [];
  for (const t of G.trans) {
    // trecho contínuo de ruas que têm o vão (em pelo menos um lado)
    let al = [], cur = [];
    for (const a of t.al) {
      const ok = G.aisleBlock[a]?.b.kind === 'rack' && range(t.lo, t.hi).some((b) => G.isGap(a, b));
      if (ok) cur.push(a); else { if (cur.length > al.length) al = cur; cur = []; }
    }
    if (cur.length > al.length) al = cur;
    if (al.length < 2) continue;
    const am = al[Math.floor(al.length / 2)], ya = G.bayY(am, t.lo), yb = G.bayY(am, t.hi), yc = (ya.y + yb.y) / 2, half = (yb.y - ya.y + ya.BL) / 2;
    const xa = G.aisle(al[0]).xc - G.aisle(al[0]).module / 2, xb = G.aisle(al[al.length - 1]).xc + G.aisle(al[al.length - 1]).module / 2;
    G.crossY.push({ y: yc, x0: xa, x1: xb });
    for (const s of [-1, 1]) scene.add(slab(xa, yc + s * half - 0.06, 0.004, xb, yc + s * half + 0.06, 0.02, yel));
    const lab = textSprite(t.label ?? t.id, { size: 1.8, color: '#0e3d8c', bg: '#fac800' }); lab.position.copy(V(xa - 3, yc, 2.5)); labelScene.add(lab);
  }

  // paletes: base de madeira + carga de caixas com filme (uma instância por endereço; some quando vazio)
  const store = mapa.locais.filter((l) => ['PICKING', 'BULK_STORAGE', 'FLOW_RACK', 'TRANSIT'].includes(l[2]));
  pallets = new THREE.InstancedMesh(upGeo, new THREE.MeshStandardMaterial({ map: TEX.carton, roughness: 0.78 }), store.length);
  palletBase = new THREE.InstancedMesh(upGeo, new THREE.MeshStandardMaterial({ map: TEX.pallet, roughness: 0.9 }), store.length);
  pallets.userData.base = [];
  store.forEach((l, i) => {
    const g = G.where(l);
    if (!g) { pallets.userData.base.push(null); return; }
    pallets.userData.base.push(g);
    byBarcode.set(l[0], { i, loc: l, g, zone: l[1] }); byIdx[i] = byBarcode.get(l[0]);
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
      const { y, BL } = G.bayY(a, bay), x = xc + G.side(a, bay) * off;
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
  renderer.domElement.addEventListener('pointermove', onHover);
  renderer.domElement.addEventListener('pointerleave', () => { $('tip').hidden = true; });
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
let ocupado = new Set();
function setOccupied(set) {
  ocupado = set;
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
  const fb = G.blocks.FLOWRACK;   // flowrack de frente: esteira com as caixas e os separadores nas letras
  const es = G.blocks.ESTEIRA ?? fb;
  if (fb) cams.flow = [V(fb.x + fb.w / 2 + 3, es.y - 15, 7.5), V(fb.x + fb.w / 2, es.y + 3, 0.8)];
  if (name === 'seguir') { if (!follow) { toast('Clique num operador e depois em Seguir.'); return; } return; }
  follow = null;
  document.querySelectorAll('#views button[data-cam]').forEach((b) => b.classList.toggle('on', b.dataset.cam === name));
  const [p, t] = cams[name];
  if (instant) { camera.position.copy(p); controls.target.copy(t); } else flyTo(p, t);
}
function focusPlan(x, y, z = 0, dist = 26) { follow = null; flyTo(V(x + dist * 0.45, y - dist * 0.9, z + dist * 0.75), V(x, y, z)); }
function painel(mostrar) {
  document.querySelector('.main').classList.toggle('sem-painel', !mostrar);
  $('btnPainel').textContent = mostrar ? 'Ocultar painel' : 'Mostrar painel';
  try { localStorage.setItem('torrePainel', mostrar ? '1' : '0'); } catch { /* ok */ }
  if (renderer) resize();
}
$('btnPainel').addEventListener('click', () => painel(document.querySelector('.main').classList.contains('sem-painel')));
addEventListener('keydown', (e) => {
  if ((e.key === 'p' || e.key === 'P') && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) $('btnPainel').click();
});
try { if (localStorage.getItem('torrePainel') === '0') painel(false); } catch { /* ok */ }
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

let OP_SCALE = 1.45;            // pessoas um pouco maiores para enxergar de longe (no modelo 3D novo, 1,2)
const SCALE = { empilhadeira: 1.0, jet: 1.05 };   // máquinas no tamanho real: cabem no corredor sem bater na estante
let simVel = 1;                    // velocidade da operação (0 = pausada); as animações acompanham
function makeOp(o) {
  let g, kind = 'pessoa', forks = null, mastro = null, load = null, cart = null, jack = null, legs = [], pessoa = null;
  const glb = hasModels(), recuo = glb ? 1.32 : 1.0;   // a paleteira de verdade tem o timão comprido: fica mais à frente
  if (o.papel === 'FORKLIFT') {
    kind = 'empilhadeira';
    g = makeForklift(); forks = g.userData.forks; mastro = g.userData.mastro ?? null; pessoa = g.userData.pessoa ?? null;
    load = makePalletLoad(); load.position.set(0, glb ? 0.07 : 0.12, -1.75); load.visible = false; forks.add(load);
  } else if (o.papel === 'JET') {
    // jet laranja com o operador em pé na plataforma; o jetão leva dois paletes
    kind = 'jet';
    const jetao = o.equipamento === 'JETAO';
    g = makeJet(jetao); pessoa = g.userData.pessoa ?? null;
    load = new THREE.Group();
    for (let k = 0; k < (jetao ? 2 : 1); k++) { const pl = makePalletLoad(); pl.position.set(0, glb ? 0.1 : 0.12, -0.72 - k * 1.2); load.add(pl); }
    load.visible = false; g.add(load);
  } else {
    g = new THREE.Group();
    const loader = /^CRACHA-07/.test(o.cracha ?? '');
    const vest = o.papel === 'PICKER' ? '#fac800' : o.papel === 'AUDITOR' ? '#8f5bd6' : o.papel === 'REPLENISHER' ? '#3ea0ff' : loader ? '#f08c1e' : '#00964a';
    const p = makePerson(vest); g.add(p); legs = p.userData.legs; pessoa = p;
    if (o.papel === 'REPLENISHER') { kind = 'repositor'; cart = makeCart(); cart.position.set(0, 0, -0.95); g.add(cart); }
    if (CREW[o.equipamento]) {
      kind = 'carga';
      load = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.3, 0.34), new THREE.MeshStandardMaterial({ map: TEX.carton, roughness: 0.8 }));
      load.position.set(0, glb ? 1.12 : 1.05, glb ? -0.36 : -0.32); load.visible = false; g.add(load);
    }
    if (o.papel === 'PICKER') {
      const pal = o.equipamento === 'PALETEIRA';
      cart = makeCart(); cart.position.set(0, 0, -0.95); cart.visible = !pal; g.add(cart);
      jack = makeJack(); jack.position.set(0, 0, -recuo); jack.visible = pal; g.add(jack);
      load = makePalletLoad(); load.scale.set(0.9, 0.55, 0.85); load.position.set(0, glb ? 0.09 : 0.16, -recuo); load.visible = false; g.add(load);
    }
  }
  const sc = SCALE[kind] ?? (glb ? 1.2 : OP_SCALE);
  g.scale.setScalar(sc);
  const tag = textSprite(o.nome, { size: 0.32, color: '#ffffff', bg: '#0b1322cc', bold: false });
  tag.position.y = o.papel === 'FORKLIFT' ? 3.3 : o.papel === 'JET' ? 2.4 : (glb ? 2.1 : 2.25); g.add(tag); tag.material.depthTest = false; tag.renderOrder = 10;
  g.userData.opId = o.id;
  g.traverse((m) => { m.userData.opId = o.id; });
  scene.add(g);
  return { g, kind, sc, forks, mastro, load, cart, jack, legs, pessoa, pos: null, path: null, fork: 0, forkFrom: 0, forkTo: 0, forkT0: 0, forkMs: 1, phase: null, key: null, data: o };
}

function planOf(barcode) { const r = byBarcode.get(barcode); if (r) return r.g; const l = locByBarcode.get(barcode); return l ? G.where(l) : null; }
let locByBarcode = new Map();

/** Caminho pelo corredor: sai da rua até a via principal, anda na via e entra na rua de destino. */
function route(a, b) {
  const pts = [a];
  if (Math.abs(a.x - b.x) > 1.5 || Math.abs(a.y - b.y) > 60) {
    // atravessa pela rua transversal que der o menor caminho (ou pela via principal)
    let ry = G.roadY, best = Math.abs(a.y - ry) + Math.abs(b.y - ry);
    for (const c of G.crossY ?? []) {
      if (Math.min(a.x, b.x) < c.x0 - 2 || Math.max(a.x, b.x) > c.x1 + 2) continue;
      const d = Math.abs(a.y - c.y) + Math.abs(b.y - c.y);
      if (d < best) { best = d; ry = c.y; }
    }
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
const VEL_OP = { empilhadeira: 2.2, jet: 2.4, repositor: 1.2, carga: 1.1 };   // pessoas a pé: 1,3 m/s
function go(op, target, ms) {
  const from = op.pos ?? target;
  const p = route(from, target);
  // velocidade constante por tipo (m/s), igual em qualquer distância: nada de correr no caminho curto e voar no longo
  const v = Math.max(simVel, 1), mps = VEL_OP[op.kind] ?? 1.3;
  op.path = { p, t0: performance.now(), ms: Math.max(500, (p.len / mps) * 1000) / v };
}
function lift(op, toZ, ms = 1800) { op.forkFrom = op.fork; op.forkTo = toZ; op.forkT0 = performance.now(); op.forkMs = (ms * 2.5) / Math.max(simVel, 1); }
/** Vira a máquina de frente para o endereço (garfo apontando para a estante ou para a tag). */
function face(op, alvo) {
  if (!op.pos || !alvo) return;
  const dx = alvo.x - op.pos.x, dy = alvo.y - op.pos.y;
  if (Math.hypot(dx, dy) > 0.2) op.g.rotation.y = Math.atan2(dx, dy) + Math.PI;
}

let dockPark = 0;
/** Como mostrar um endereço: a tag do chão (uso interno) vira "chão da rua X, prédio Y". */
function nomeLoc(bc) {
  const m = /^\d+\.(\w+)\.(\d+)\.0\.0$/.exec(String(bc ?? ''));
  return m ? `chão da rua ${m[1].replace(/^0+/, '')}, prédio ${+m[2]}` : (bc ?? '');
}
const CREW = { CANTADOR: 'Cantador', AUXILIAR: 'Auxiliar de carregamento', ARRUMADOR: 'Arrumador' };
/** Caminhão que a equipe de carregamento está carregando agora (o primeiro encostado em carregamento). */
function cargaNaDoca() {
  const cs = (state?.cargas ?? []).filter((c) => c.chegou && ['LOADING', 'STAGED'].includes(c.status));
  return cs.find((c) => c.status === 'LOADING') ?? cs[0] ?? null;
}
/** Posições da equipe no box do caminhão: cantador na porta, arrumadores dentro do baú, auxiliares entre a pilha e a esteira. */
function posEquipe(o, x) {
  const crew = (state?.equipe ?? []).filter((e) => e.equipamento === o.equipamento), k = Math.max(0, crew.findIndex((e) => e.id === o.id));
  if (o.equipamento === 'CANTADOR') return { a: { x: x + 1.35, y: 1.2 } };
  if (o.equipamento === 'ARRUMADOR') return { a: { x: x + (k ? 0.65 : -0.65), y: -6.5 - k * 1.4 }, z: 1.3 };
  return { a: { x: x - 1.4 + k * 0.7, y: 7.5 + k * 0.6 }, b: { x: x - 0.75, y: 3.9 } };   // auxiliar: pilha -> esteira
}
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
      else if (['REPLENISH', 'VERT_DOWN', 'VERT_UP'].includes(o.tipo) && src) {
        if (op.key !== key) {   // nova descida de palete: ir, subir, pegar, descer, levar
          op.key = key; op.phase = 'ir'; op.src = src; op.dst = dst;
          go(op, src.front); if (op.load) op.load.visible = false;
        }
        continue;
      }
      else if ((op.kind === 'jet' || op.kind === 'repositor') && src) {
        if (op.key !== key) {   // pega no chão (ou no ponto do flowrack) e leva até o destino
          op.key = key; op.phase = 'ir'; op.src = src; op.dst = dst;
          go(op, src.front); if (op.load) op.load.visible = false;
        }
        continue;
      }
    } else if (o.contando) { const c = planOf(o.contando); if (c) tgt = c.front; key = `conta-${o.contando}`; }
    if (CREW[o.equipamento]) {
      const c = cargaNaDoca(), x = c ? G.boxX[boxNum(c.box)] : null;
      if (x != null) {
        const p = posEquipe(o, x), k2 = `carga-${c.id}`;
        if (op.key !== k2) { op.key = k2; op.zOff = 0; op.vai = p.b ? 'b' : null; op.pts = p; go(op, p.a); op.chegaZ = p.z ?? 0; }
        continue;
      }
      if (op.key && op.key.startsWith('carga-')) { op.key = 'idle'; op.zOff = 0; op.vai = null; if (op.load) op.load.visible = false; }
    }
    if ((op.kind === 'jet' || op.kind === 'repositor') && !o.tarefa_id && op.phase && op.phase !== 'fim') {
      const ms = 2500;
      if (op.load && op.phase === 'ir') op.load.visible = true;    // já pegou o palete no chão
      op.phase = 'fim'; if (op.dst) go(op, op.dst.front, ms); else if (op.load) op.load.visible = false;   // some ao chegar (stepOps)
      op.key = 'idle'; continue;
    }
    if (op.kind === 'empilhadeira' && !o.tarefa_id && op.phase && op.phase !== 'fim') {
      // a tarefa terminou no WMS: termina a animação rápido e solta o palete na apanha
      op.phase = 'fim'; if (op.dst) go(op, op.dst.front, 1500); else if (op.load) op.load.visible = false; lift(op, 0, 1200);
      op.key = 'idle'; continue;
    }
    if (!tgt && !op.pos) {
      const last = o.ultimo ? planOf(o.ultimo) : null;
      if (last) tgt = last.front;
      else { const bxs = Object.values(G.boxX); tgt = { x: bxs[(dockPark++ * 3) % bxs.length] + 2.6, y: 20 }; }
    }
    if (op.cart && o.tarefa_id && o.tipo === 'PICK') {
      const z = locByBarcode.get(o.origem)?.[1];
      const useCart = o.equipamento === 'PALETEIRA' ? false : z === 'MIUDEZA' || z === 'NOBRE' || /^F-/.test(o.origem ?? '');
      op.cart.visible = useCart; op.jack.visible = !useCart;
    }
    if (tgt && op.key !== key) {
      op.key = key; go(op, tgt);
      if (op.load) op.load.visible = o.tipo === 'PICK' ? false : op.load.visible;
    }
    if (o.tipo === 'PICK' && op.load && op.path && performance.now() - op.path.t0 > op.path.ms) op.load.visible = true;
  }
  for (const [id, op] of ops) if (!seen.has(id)) { scene.remove(op.g); soltar(op.g); ops.delete(id); }
}

function stepOps(now) {
  for (const op of ops.values()) {
    if (op.path) {
      const f = (now - op.path.t0) / op.path.ms;
      const p = along(op.path.p, f);
      op.pos = { x: p.x, y: p.y };
      op.g.position.copy(V(p.x, p.y, op.zOff ?? 0));
      if (f < 1) op.g.rotation.y = p.dir + Math.PI;
      const walking = f < 1;
      op.legs.forEach((l, k) => { l.rotation.x = walking ? Math.sin(now * 0.012 + k * Math.PI) * 0.45 : 0; });
      if (op.pessoa && !op.forks && op.kind !== 'jet') {
        // passo do modelo 3D: o ciclo de "Andar" cobre 1,4 m (na escala 1); a cadência acompanha a velocidade real
        const mps = op.path.p.len / Math.max(0.2, op.path.ms / 1000);
        const nome = !walking ? 'Parado' : (op.cart?.visible || op.jack?.visible) ? 'Empurrar' : (op.kind === 'carga' && op.load?.visible) ? 'Carregar' : 'Andar';
        animar(op.pessoa, nome, walking ? Math.min(4, Math.max(0.4, mps / (1.4 * op.sc))) : 1);
      }
      if (f >= 1 && (op.kind === 'jet' || op.kind === 'repositor') && op.phase === 'ir') {
        op.phase = 'levar'; if (op.load) op.load.visible = true; if (op.dst) go(op, op.dst.front, 4000);
      } else if (f >= 1 && (op.kind === 'jet' || op.kind === 'repositor') && op.phase === 'levar') { op.phase = 'entregue'; if (op.load) op.load.visible = false; }
      if (f >= 1 && op.phase === 'fim' && op.load && op.kind !== 'carga') { op.load.visible = false; op.phase = null; }
      if (f >= 1 && op.kind === 'carga' && op.pts) {
        if (op.chegaZ) op.zOff = op.chegaZ;
        if (op.vai && simVel > 0) {   // auxiliar: leva a caixa da pilha até a esteira e volta
          const ida = op.vai === 'b'; op.load.visible = ida; op.vai = ida ? 'a' : 'b';
          go(op, ida ? op.pts.b : op.pts.a, 5000);
        }
      }
      if (f >= 1 && op.kind === 'empilhadeira' && op.phase) {
        if (op.phase === 'ir') { op.phase = 'subir'; face(op, op.src); lift(op, Math.max(0, op.src.z), 1800); op.path = null; }
        else if (op.phase === 'levar') { op.phase = 'baixar'; face(op, op.dst); lift(op, Math.max(0, (op.dst?.z ?? 0)), 1200); op.path = null; }
      }
    }
    if (op.forks) {
      const f = Math.min(1, (now - op.forkT0) / op.forkMs);
      op.fork = op.forkFrom + (op.forkTo - op.forkFrom) * f;
      op.forks.position.y = op.fork / op.sc;
      if (op.mastro) op.mastro.position.y = op.forks.position.y * 0.5;   // o mastro interno sobe a metade
      if (f >= 1 && op.phase === 'subir') { op.phase = 'descer'; op.load.visible = true; lift(op, 0, 1600); }
      else if (f >= 1 && op.phase === 'descer') { op.phase = 'levar'; if (op.dst) go(op, op.dst.front, 2500); }
    }
  }
  if (follow && ops.get(follow)) {
    const p = ops.get(follow).pos;
    if (p) { const t = V(p.x, p.y, 1); controls.target.lerp(t, 0.08); camera.position.lerp(V(p.x + 5, p.y - 14, 20), 0.05); }
  }
}

// Peças finas (montantes e longarinas) vistas de longe viram centenas de riscos de 1 pixel que "tremem"
// na tela (moiré). Com a distância a cor delas se funde à cor das caixas: de perto nada muda; de longe
// o porta-palete aparece como um bloco limpo.
function longe(mat, perto = 45, longe = 130, maximo = 0.75, cor = '#9a8a72') {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uLongeCor = { value: new THREE.Color(cor) };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uLongeCor;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb, uLongeCor, ${maximo.toFixed(2)} * smoothstep(${perto.toFixed(1)}, ${longe.toFixed(1)}, length(vViewPosition)));`);
  };
  return mat;
}

let fpsT0 = 0, fpsN = 0, fpsChecked = false;
let tAnt = 0;
function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();
  const dt = tAnt ? Math.min(0.1, (now - tAnt) / 1000) : 0; tAnt = now;
  if (simVel > 0) for (const m of mixers) m.update(dt);
  if (camAnim) {
    const f = Math.min(1, (now - camAnim.s) / camAnim.ms), e = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2;
    camera.position.lerpVectors(camAnim.p0, camAnim.p1, e); controls.target.lerpVectors(camAnim.t0, camAnim.t1, e);
    if (f >= 1) camAnim = null;
  }
  stepOps(now);
  if (marks) placeMarks(now - markT0);
  stepCaixas();
  if (blink) blink.material.opacity = 0.25 + 0.55 * Math.abs(Math.sin(now / 280));
  controls.update();
  if (quality === 'alta' && composer) composer.render(); else renderer.render(scene, camera);
  for (const l of labelScene.children) {
    const d = l.position.distanceTo(camera.position);
    const k = Math.max(0, Math.min(1, (d - 34) / 22));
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
  if (e.button !== 0) return;                                               // só o botão esquerdo seleciona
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
      const ent = byIdx[h.instanceId];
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

// ======================= menu do botão direito =======================
const ctxMenu = document.createElement('div'); ctxMenu.className = 'ctxmenu'; ctxMenu.hidden = true; document.body.appendChild(ctxMenu);
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.ctxmenu')) ctxMenu.hidden = true; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') ctxMenu.hidden = true; });
function onMenu(e) {
  e.preventDefault();
  const r = renderer.domElement.getBoundingClientRect();
  const m = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(m, camera);
  const opMeshes = []; for (const op of ops.values()) op.g.traverse((x) => { if (x.isMesh) opMeshes.push(x); });
  const hit = raycaster.intersectObjects([...opMeshes, pallets, bayPick, ...Object.values(boxMarks)], false)[0];
  const ground = new THREE.Vector3(); const temChao = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), ground);
  const pt = hit ? { x: hit.point.x, y: -hit.point.z, z: Math.max(0, hit.point.y) } : temChao ? { x: ground.x, y: -ground.z, z: 0 } : null;
  const itens = [];   // [rótulo, função] ou ['-'] para separador
  if (hit?.object.userData.opId) {
    const id = hit.object.userData.opId, o = ops.get(id)?.data;
    itens.push([`<b>${esc(o?.nome ?? 'Operador')}</b>`]);
    itens.push(['Ver tarefa', () => openOp(id)], ['Seguir com a câmera', () => { selOp = id; act('seguir'); }]);
  } else if (hit?.object.userData.box) {
    const bx = hit.object.userData.box, c = (state?.cargas ?? []).find((x) => boxKey(x.box) === bx && x.status !== 'DISPATCHED');
    itens.push([`<b>${esc(bx)}</b>`]);
    if (c) itens.push(['Ver carga', () => openLoad(c.id)], ['Priorizar esta carga', () => act('prio1', c.id)]);
    else itens.push(['Box livre agora']);
  } else if (hit?.object === pallets) {
    const ent = byIdx[hit.instanceId];
    if (ent) {
      const [bc, , usage, aisle, bay] = ent.loc;
      itens.push([`<b>${esc(bc)}</b>`]);
      itens.push(['Abrir o prédio', () => openBay({ rua: aisle, predio: usage === 'FLOW_RACK' || bc.startsWith('B-') ? null : bay, titulo: tituloLoc(ent.loc) }, ent.g)]);
      if (usage !== 'TRANSIT') itens.push(['Pedir contagem', () => act('contar', bc)], ['Bloquear o endereço', () => act('bloq', bc)], ['Liberar o endereço', () => act('desbloq', bc)]);
    }
  } else if (hit?.object === bayPick) {
    const c = pickInfo[hit.instanceId];
    itens.push([`<b>${esc(c.info.titulo)}</b>`], ['Abrir o prédio', () => openBay(c.info, c)]);
  }
  if (itens.length) itens.push(['-']);
  if (pt) itens.push(['Aproximar aqui', () => focusPlan(pt.x, pt.y, pt.z, 18)]);
  itens.push(['Visão geral', () => setCam('geral')], ['Planta (de cima)', () => setCam('cima')], ['Docas', () => setCam('docas')]);
  itens.push(['-'], [soVazios ? 'Mostrar o estoque de novo' : 'Mostrar só os espaços vazios', () => { setSoVazios(!soVazios); renderPanel(); }]);
  itens.push([simVel === 0 ? 'Continuar a operação' : 'Pausar a operação', () => document.querySelector(`#vel [data-vel="${simVel === 0 ? 1 : 0}"]`)?.click()]);
  ctxMenu.innerHTML = itens.map(([t, f], i) => (t === '-' ? '<hr>' : f ? `<button data-i="${i}">${t}</button>` : `<div class="h">${t}</div>`)).join('');
  ctxMenu.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { ctxMenu.hidden = true; itens[+b.dataset.i][1](); }));
  ctxMenu.hidden = false; $('tip').hidden = true;
  const w = ctxMenu.offsetWidth, h = ctxMenu.offsetHeight;
  ctxMenu.style.left = `${Math.min(e.clientX, innerWidth - w - 8)}px`; ctxMenu.style.top = `${Math.min(e.clientY, innerHeight - h - 8)}px`;
}

// ======================= cartões =======================
function showCard(html) { $('cardBody').innerHTML = html; $('card').hidden = false; }
$('cardClose').addEventListener('click', () => { $('card').hidden = true; selBox.visible = false; clearMarks(); });

let lastBay = null;
async function openBay(info, g) {
  lastBay = [info, g];
  if (g) {
    selBox.visible = true;
    const h = g.h && g.kind ? (g.kind === 'rack' ? G.NL * G.LH : g.h) : g.h ?? 4;
    selBox.position.copy(V(g.x, g.bayY ?? g.y, h / 2)); selBox.scale.set((g.w ?? 1) + 0.3, h + 0.3, (g.BL ?? g.d ?? 1) + 0.3);
  }
  showCard(`<h2>${esc(info.titulo)}</h2><p class="who">Carregando...</p>`);
  try {
    const q = new URLSearchParams({ rua: info.rua }); if (info.predio) q.set('predio', info.predio);
    const d = await api('GET', `/torre/predio?${q}`);
    const pos = d.posicoes, reais = pos.filter((p) => p.usage !== 'TRANSIT');   // a tag do chão não conta como posição
    const ocup = reais.filter((p) => p.itens.length).length;
    let h = `<h2>${esc(info.titulo)}</h2><p class="who">${reais.length} posições · ${ocup} ocupadas · ${reais.length - ocup} vazias${pos.some((p) => p.bloqueado) ? ' · <span class="tag b">bloqueio por ruptura</span>' : ''}</p>`;
    h += '<table><tr><th>Posição</th><th>Produto</th><th class="n">Saldo</th><th class="n">Reserv.</th><th>Palete / validade</th></tr>';
    // apanha primeiro; depois o pulmão do nível mais baixo para o mais alto; a tag do chão por último
    const ordem = (p) => (['PICKING', 'FLOW_RACK'].includes(p.usage) ? 0 : p.usage === 'TRANSIT' ? 2 : 1);
    const sorted = [...pos].sort((a, b) => ordem(a) - ordem(b) || Number(a.level) - Number(b.level) || String(a.position).localeCompare(String(b.position)) || a.barcode.localeCompare(b.barcode));
    for (const p of sorted.slice(0, 160)) {
      const travado = !p.armazena;
      const TIPO_ARM = { INFLAMAVEL_IIIB: 'inflamável III-B', INFLAMAVEL_I_II_IIIA: 'inflamável I/II/III-A', FORRO: 'forro', MANUTENCAO: 'em manutenção' };
      if (p.usage === 'TRANSIT') {   // tag do chão: ponto de troca entre empilhadeira e jet, não é endereço da planilha
        const tx = `<span class="lv">No chão</span><br><span class="who">palete esperando movimentação</span>`;
        if (!p.itens.length) continue;
        p.itens.forEach((it, k) => { h += `<tr>${k === 0 ? `<td rowspan="${p.itens.length}">${tx}</td>` : ''}<td><b>${esc(it.sku)}</b><br><span class="who">${esc(it.produto)}</span></td><td class="n">${num(it.saldo)}</td><td class="n">${num(it.reservado)}</td><td>${esc(it.palete ?? '')}</td></tr>`; });
        continue;
      }
      const tags = `${p.is_pickable ? '<span class="tag y">apanha</span> ' : ''}${p.bloqueado ? '<span class="tag b">em contagem</span> ' : ''}${travado ? '<span class="tag b">bloqueado</span>' : ''}${TIPO_ARM[p.tipo] ? ` <span class="tag y">${TIPO_ARM[p.tipo]}</span>` : ''}`
        + `<br><button class="mini" data-act="contar" data-id="${esc(p.barcode)}">Contar</button><button class="mini" data-act="${travado ? 'desbloq' : 'bloq'}" data-id="${esc(p.barcode)}">${travado ? 'Liberar' : 'Bloquear'}</button>`;
      if (!p.itens.length) { h += `<tr><td><span class="lv">${esc(p.barcode)}</span><br>${tags}</td><td colspan="4" class="who">vazio</td></tr>`; continue; }
      p.itens.forEach((it, k) => {
        h += `<tr>${k === 0 ? `<td rowspan="${p.itens.length}"><span class="lv">${esc(p.barcode)}</span><br>${tags}</td>` : ''}
          <td><a class="sku" data-focus="produto" data-v="${esc(it.produto_id)}"><b>${esc(it.sku)}</b></a><br><span class="who">${esc(it.produto)}</span>${it.status !== 'AVAILABLE' ? ` <span class="tag b">${esc(EST_NOME[it.status] ?? it.status)}</span>` : ''}</td>
          <td class="n">${num(it.saldo)}</td><td class="n">${num(it.reservado)}</td>
          <td>${esc(it.palete ?? 'solto')}${it.validade ? `<br><span class="who">val. ${new Date(it.validade).toLocaleDateString('pt-BR')}</span>` : ''}</td></tr>`;
      });
    }
    h += '</table>';
    if (d.tarefas.length) h += `<div class="sec">Tarefas abertas aqui</div>` + d.tarefas.map((t) => `<div class="who">${esc(t.tipo)} · ${esc(t.sku)} · ${esc(nomeLoc(t.origem))} → ${esc(nomeLoc(t.destino))} · ${num(t.qtd)} un. · ${esc(t.operador ?? 'na fila')}</div>`).join('');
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
    if (c.status === 'PLANNED') h += `<button class="b1" data-act="liberar" data-id="${id}">Liberar lote</button>`;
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
      h += `<div class="item"><h3>${TIPO_NOME[o.tipo] ?? o.tipo}${o.carga ? ` · carga ${esc(o.carga)}` : ''}</h3>
        <p>${esc(o.sku)} · ${esc(o.produto)}<br>${esc(nomeLoc(o.origem))} → ${esc(nomeLoc(o.destino))} · ${num(o.qtd)} un.${o.palete ? ` · ${esc(o.palete)}` : ''}<br>desde ${hora(o.desde)}</p>`;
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
    else if (kind === 'liberar') r = { message: `Lote liberado: ${(await api('POST', `/loads/${id}/release-wave`)).pickTasks} tarefas` };
    else if (kind === 'prio1' || kind === 'prio0') r = await api('POST', `/torre/cargas/${id}/prioridade`, { prioridade: kind === 'prio1' ? 1 : 0 });
    else if (kind === 'passar') r = await api('POST', `/torre/tarefas/${id}/atribuir`, { operadorId: $('opPara').value });
    else if (kind === 'devolver') r = await api('POST', `/torre/tarefas/${id}/atribuir`, { operadorId: null });
    else if (kind === 'contar') r = await api('POST', `/torre/enderecos/${encodeURIComponent(id)}/contagem`);
    else if (kind === 'bloq' || kind === 'desbloq') r = await api('POST', `/torre/enderecos/${encodeURIComponent(id)}/bloqueio`, { bloquear: kind === 'bloq' });
    else if (kind === 'ressuprir') r = await api('POST', `/torre/produto/${id}/ressuprir`);
    else if (kind === 'modoA' || kind === 'modoP') r = await api('POST', `/torre/autonomia/${id}`, { modo: kind === 'modoA' ? 'AUTO' : 'APPROVAL' });
    else if (kind === 'aprovarTodas') {
      const ps = (state?.decisoes?.pendentes ?? []).filter((d) => d.acao === id);
      let ok = 0; for (const d of ps) { try { await api('POST', `/torre/decisoes/${d.id}/aprovar`); ok++; } catch { /* segue */ } }
      r = { message: `${ok} de ${ps.length} aprovadas` };
    } else if (kind === 'seguir') { follow = selOp; document.querySelectorAll('#views button').forEach((x) => x.classList.toggle('on', x.dataset.cam === 'seguir')); return; }
    toast(r?.message ?? 'Feito');
    await poll();
    if (['liberar', 'prio1', 'prio0'].includes(kind)) openLoad(id);
    if (['contar', 'bloq', 'desbloq'].includes(kind) && lastBay) openBay(...lastBay);
    if (kind === 'ressuprir') openProduct(id, false);
    if (camada !== 'deposito') applyLayer(camada);
  } catch (err) { toast(err.message, true); } finally { el && (el.disabled = false); }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (b) { act(b.dataset.act, b.dataset.id, b); return; }
  const f = e.target.closest('[data-focus]');
  if (f) {
    const k = f.dataset.focus, v = f.dataset.v;
    if (k === 'carga') openLoad(v);
    else if (k === 'produto') openProduct(v);
    else if (k === 'op') openOp(v);
    else if (k === 'box') { const bx = boxNum(v); if (G.boxX[bx] != null) focusPlan(G.boxX[bx], 8, 0, 34); }
    else if (k === 'local') { const r = byBarcode.get(v); if (r) { focusPlan(r.g.x, r.g.y, r.g.z, 18); openBay({ rua: r.loc[3], predio: r.loc[2] === 'FLOW_RACK' || v.startsWith('B-') ? null : r.loc[4], titulo: tituloLoc(r.loc) }, r.g); } }
  }
});

// ======================= painel lateral =======================
let tab = 'decisoes', state = null, cargaFiltro = 'ativas', movFila = null, paineis = null, paineisT = 0;
async function loadPaineis() {
  try { paineis = await api('GET', '/torre/paineis'); paineisT = Date.now(); $('nEst').textContent = paineis.alertas.vencido.n || ''; if (alertaSel) showBlink(); } catch (err) { console.warn(err); }
}
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', async () => {
  const antes = tab; tab = b.dataset.tab;
  if (antes === 'slot' && tab !== 'slot') leaveSlot();
  if (tab === 'mov') { try { movFila = await api('GET', '/torre/fila'); } catch { /* segue */ } }
  if (tab === 'estoque' || tab === 'cargas') await loadPaineis();
  if (tab === 'slot') { try { slot = slot ?? await api('GET', '/torre/slotting'); showSlot(); if (antes !== 'slot') document.querySelector('#views [data-cam=cima]')?.click(); } catch (err) { toast(err.message, true); } } document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b)); renderPanel();
}));
const TIPO_NOME = { PICK: 'Separando', PACK: 'Conferindo', REPLENISH: 'Descendo palete', VERT_DOWN: 'Mov. vertical ↓ (descendo do pulmão)', VERT_UP: 'Mov. vertical ↑ (subindo a sobra)', HORIZ: 'Mov. horizontal (levando à apanha)', HORIZ_RET: 'Mov. horizontal (sobra de volta à tag)', REPOS_FLOW: 'Abastecendo o flowrack' };
const ACAO = { RELEASE_WAVE: 'Liberar lote', CUT_LINE: 'Cortar item', REPLENISH: 'Reposição', COUNT_ADJUST: 'Ajuste de contagem' };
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
    if (paineis) {
      const o = paineis.operacao;
      h += `<div class="grid2" style="margin-top:0">
        <div class="kc"><b>${num(o.movimentacoes)}</b><span>movimentações hoje</span></div><div class="kc"><b>${num(o.reposicoes)}</b><span>reposições feitas</span></div>
        <div class="kc"><b>${num(o.separadas)}</b><span>itens separados</span></div><div class="kc"><b>${num(o.conferidas)}</b><span>itens conferidos</span></div></div>`;
    }
    const ET = new Map((paineis?.operacao.etapas ?? []).map((e) => [e.id, e]));
    const pc = (a, b) => (b ? Math.round(100 * a / b) : 0);
    h += `<div class="row" style="margin:0 0 8px">${Object.entries(F).map(([k, [n]]) => `<button class="${k === cargaFiltro ? 'b3' : 'b2'}" data-filtro="${k}">${n}</button>`).join('')}</div>`;
    const list = state.cargas.filter(F[cargaFiltro][1]);
    h += list.map((c) => {
      const pct = parseFloat(String(c.pct).replace(',', '.')) || 0;
      return `<div class="item click" data-focus="carga" data-v="${c.id}"><h3>${c.prioridade > 0 ? '★ ' : ''}${esc(c.carga)} · Box ${boxNum(c.box)} · ${esc(c.veiculo)}</h3>
        <p>${esc(c.nome)}<br><span class="tag ${c.atrasada ? 'b' : c.status === 'DISPATCHED' ? 'g' : 'bl'}">${esc(c.etapa)}</span> ${esc(c.pct)}${c.gargalo ? ` · gargalo ${esc(DEP_NOME[c.gargalo] ?? c.gargalo)}` : ''} · vol. ${c.volumes_carregados}/${c.volumes} · partida ${hora(c.partida_prevista)}</p>
        ${ET.has(c.id) ? (() => { const e = ET.get(c.id); return `<div class="stages">
          <div><small>Separação ${pc(e.pick_ok, e.pick_total)}%</small><div class="bar"><i style="width:${pc(e.pick_ok, e.pick_total)}%"></i></div></div>
          <div><small>Conferência ${pc(e.pack_ok, e.pack_total)}%</small><div class="bar"><i class="c" style="width:${pc(e.pack_ok, e.pack_total)}%"></i></div></div>
          <div><small>Carregamento ${pc(e.vol_ok, e.vol_total)}%</small><div class="bar"><i class="k" style="width:${pc(e.vol_ok, e.vol_total)}%"></i></div></div></div>`; })()
          : `<div class="bar"><i class="${c.atrasada ? 'late' : ''}" style="width:${Math.min(100, pct)}%"></i></div>`}</div>`;
    }).join('') || '<p class="empty">Nenhuma carga neste filtro.</p>';
  } else if (tab === 'equipe') {
    for (const papel of ['PICKER', 'FORKLIFT', 'JET', 'REPLENISHER', 'PACKER', 'AUDITOR']) {
      const es = state.equipe.filter((o) => o.papel === papel); if (!es.length) continue;
      h += `<div class="sec">${ROLE_PL[papel]} · ${es.filter((o) => o.tarefa_id || o.contando).length} de ${es.length} trabalhando</div>`;
      h += es.map((o) => `<div class="item click" data-focus="op" data-v="${o.id}"><h3>${esc(o.nome)}</h3><p>${CREW[o.equipamento] ? `${CREW[o.equipamento]}${cargaNaDoca() ? ` · carregando a carga ${esc(cargaNaDoca().carga)} no box ${boxNum(cargaNaDoca().box)}` : ' · esperando caminhão'}` : o.tarefa_id ? `${TIPO_NOME[o.tipo] ?? o.tipo} ${esc(o.sku)} · ${esc(nomeLoc(o.origem))}${o.mapa ? ` · mapa ${esc(o.mapa)} (${esc(o.mapa_prog)})` : o.carga ? ` · carga ${esc(o.carga)}` : ''}` : o.contando ? `Contando ${esc(o.contando)}` : 'Sem tarefa'}${o.letras ? `<br><span class="who">fixo no flowrack, letras ${esc(o.letras)}</span>` : ''}</p></div>`).join('');
    }
  } else if (tab === 'mov') {
    // igual ao apontamento de atividades do WMS: vertical (empilhadeira) e horizontal (jet / repositor)
    const fila = movFila ?? [];
    const grupo = (titulo, tipos) => {
      const ts = fila.filter((t) => tipos.includes(t.tipo));
      h += `<div class="sec">${titulo} · ${ts.length}</div>`;
      h += ts.map((t) => `<div class="item click" data-focus="local" data-v="${esc(t.origem)}"><h3><span class="tag ${t.status === 'PENDING' ? '' : 'y'}">P${t.prioridade}</span> ${esc(TIPO_NOME[t.tipo] ?? t.tipo)}</h3>
        <p><span class="lv">${esc(nomeLoc(t.origem))}</span> → <span class="lv">${esc(nomeLoc(t.destino))}</span><br>${esc(t.sku)} ${esc(t.produto ?? '')} · ${num(t.qtd)} un.<br>
        <span class="who">${t.operador ? `com ${esc(t.operador)}` : 'na fila'}${t.palete ? ` · ${esc(t.palete)}` : ''}</span></p></div>`).join('') || '<p class="empty">Nada agora.</p>';
    };
    grupo('Mov. vertical (empilhadeira)', ['VERT_DOWN', 'VERT_UP', 'REPLENISH']);
    grupo('Mov. horizontal (jet)', ['HORIZ', 'HORIZ_RET']);
    grupo('Abastecimento do flowrack (repositor)', ['REPOS_FLOW']);
  } else if (tab === 'estoque') {
    if (!paineis) h += '<p class="empty">Carregando...</p>';
    else {
      const o = paineis.ocupacao, A = paineis.alertas;
      h += `<div class="sec">Ocupação do pulmão</div><div class="big">${String(o.pct).replace('.', ',')}%</div>
        <div class="bar"><i style="width:${o.pct}%;background:#3ea0ff"></i></div>
        <p class="who">${num(o.ocupadas)} de ${num(o.posicoes)} posições de palete ocupadas</p>
        <label class="chk"><input type="checkbox" id="chkVazios" ${soVazios ? 'checked' : ''}> Mostrar só os espaços vazios (esconde o estoque)</label>
        <div class="grid2">
          <div class="kc"><b>${num(o.livres)}</b><span>posições livres: paletes que ainda cabem</span></div>
          <div class="kc"><b>${num(o.m3_livre)} m³</b><span>espaço livre (estimado, palete de 1,40 m)</span></div>
          <div class="kc"><b>${num(o.apanha.com_saldo)}/${num(o.apanha.total)}</b><span>apanhas com produto</span></div>
          <div class="kc"><b>${o.docas.em_uso} de ${o.docas.total}</b><span>boxes com carga em andamento</span></div>
        </div>`;
      h += o.por_deposito.filter((d) => d.total).map((d) => { const p = Math.round(100 * d.ocupadas / d.total);
        return `<div class="depbar">${esc(DEP_NOME[d.deposito] ?? d.deposito)} · ${p}% <span class="who">(${num(d.ocupadas)}/${num(d.total)})</span><div class="bar"><i style="width:${p}%;background:#3ea0ff"></i></div></div>`; }).join('');
      h += `<div class="sec">Alertas de estoque</div><div class="grid2">` + Object.entries(ALERTA).map(([k, [col, nome, sub]]) =>
        `<div class="kc click ${alertaSel === k ? 'sel' : ''}" data-alerta="${k}"><span><i class="dot" style="background:${col}"></i>${nome}</span><b style="color:${col}">${num(A[k].n)}</b><span>${sub}</span></div>`).join('')
        + `<div class="kc click ${alertaSel === 'todos' ? 'sel' : ''}" data-alerta="todos"><span>Todos os alertas</span><b>${num(Object.values(A).reduce((a, x) => a + x.n, 0))}</b><span>piscar tudo no mapa</span></div></div>`;
      h += `<p class="who">Clique num tipo: os paletes piscam no 3D na cor do alerta. Clique de novo para apagar. Clique num item para ir até ele.</p>`;
      if (alertaSel) {
        const tipos = alertaSel === 'todos' ? Object.keys(ALERTA) : [alertaSel];
        for (const t of tipos) {
          const it = A[t].itens; if (!it.length) continue;
          h += `<div class="sec">${ALERTA[t][1]} · ${num(A[t].n)}</div>`;
          h += it.slice(0, alertaSel === 'todos' ? 15 : 120).map((r) => `<div class="item click" data-focus="local" data-v="${esc(r.endereco)}"><h3><i class="dot" style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${ALERTA[t][0]}"></i> <span class="lv">${esc(r.endereco)}</span> ${esc(r.produto)}</h3>
            <p>${esc(r.sku)} · ${num(r.qtd)} un.${r.palete ? ` · ${esc(r.palete)}` : ''}${r.lote ? ` · lote ${esc(r.lote)}` : ''}<br><span class="who">${
              t === 'vencido' ? `venceu há ${r.dias} dia(s)` : t === 'vence7' ? (r.dias === 0 ? 'vence hoje' : `vence em ${r.dias} dia(s)`) : t === 'parado' ? `sem movimentação há ${r.dias} dias` : t === 'quarentena' ? 'em quarentena' : 'avariado'}</span></p></div>`).join('');
        }
      }
    }
  } else if (tab === 'slot') {
    if (!slot) h += '<p class="empty">Calculando a proposta...</p>';
    else if (slotParams) {
      h += `<div class="sec">Parâmetros da engine</div><p class="who" style="margin:0 0 8px">Valores de partida, ainda sem calibração. Salve e rode de novo para valer.</p>`;
      if (slotFaixas?.length) {
        // tabela de penalidades do conceito da equipe: até x / entre x e y / mais de y, com os pontos de cada faixa
        const NOME = { A: 'endereço curva A', B: 'endereço curva B', C: 'endereço curva C', BAIXO: 'nível baixo', MEIO: 'nível do meio', ALTO: 'nível alto', '*': 'rua inteira' };
        const CRIT = { VISITAS: 'Visitas por dia', PESO: 'Peso da caixa (kg)', REPOSICAO: 'Reposições por dia' };
        h += `<div class="depbar">Penalidades (conceito da equipe)</div><p class="who" style="margin:0 0 6px">Pontos que o produto ganha em cada endereço. O CD ideal é o de menor penalidade.</p>
          <table class="fx"><tr><th></th><th>até</th><th>mais de</th><th>pts até</th><th>pts entre</th><th>pts acima</th></tr>`;
        let crit = '';
        for (const f of slotFaixas) {
          const ch = `${f.escopo}|${f.criterio}|${f.chave}`;
          if (`${f.escopo}${f.criterio}` !== crit) { crit = `${f.escopo}${f.criterio}`; h += `<tr><td colspan="6" class="fxh">${esc(CRIT[f.criterio])}${f.escopo === 'RUA' ? ' na rua (congestionamento)' : ''}</td></tr>`; }
          h += `<tr><td>${esc(NOME[f.chave] ?? f.chave)}</td>` + ['x', 'y', 'p_ate', 'p_entre', 'p_acima'].map((c) =>
            `<td><input type="number" step="any" min="0" data-fx="${esc(ch)}" data-campo="${c}" value="${f[c]}"></td>`).join('') + '</tr>';
        }
        h += '</table>';
      }
      let g = '';
      for (const r of slotParams) {
        if (r.grupo !== g) { g = r.grupo; h += `<div class="depbar">${esc(SLOT_GRUPO[g] ?? g)}</div>`; }
        h += `<label class="prm"><span>${esc(r.rotulo)}</span><input type="number" step="any" min="0" data-prm="${esc(r.chave)}" value="${r.valor}"><em>${esc(r.unidade)}</em></label>`;
      }
      h += `<div class="seg"><button data-slotact="salvar">Salvar parâmetros</button><button data-slotact="fechar">Voltar</button></div>`;
    } else {
      const R = slot.resumo;
      const FONTE = { ERP: 'histórico de expedição do ERP', WMS: 'linhas de pedido do WMS', ESTIMATIVA: 'estimativa pela curva ABC cadastrada (ainda sem histórico de expedição)' };
      h += `<div class="sec">Slotting autônomo</div>
        <p class="who" style="margin:0 0 6px">Demanda: <b>${esc(FONTE[R.fonte] ?? R.fonte)}</b>. Cada troca só entra se o ganho em ${slotHorizonte} dias paga o tempo de fazê-la. Flowrack (Nobre) fica para a próxima versão.</p>
        <div class="big">−${String(R.reducao_pct).replace('.', ',')}%</div><p class="who" style="margin-top:0">no trabalho de separação e reposição das apanhas${R.fonte === 'ESTIMATIVA' ? ' (com a demanda estimada)' : ''}</p>
        ${R.penalidade_antes != null ? `<p class="who" style="margin:0 0 6px">Penalidade do CD: <b>${num(R.penalidade_antes)}</b> → <b>${num(R.penalidade_depois)}</b> pontos (−${String(R.penalidade_reducao_pct).replace('.', ',')}%)</p>` : ''}
        <div class="grid2"><div class="kc"><b>${num(R.trocas)}</b><span>trocas propostas</span></div><div class="kc"><b>${num(R.aumentar)}</b><span>apanhas pequenas demais</span></div>
        <div class="kc"><b>${num(R.diminuir)}</b><span>apanhas grandes demais</span></div><div class="kc"><b>${num(R.caixa_fechada + R.rotativo)}</b><span>caixa fechada e rotativo</span></div></div>
        <div class="seg"><button data-slotv="antes" class="${slotVista === 'antes' ? 'on' : ''}">Curva hoje</button><button data-slotv="depois" class="${slotVista === 'depois' ? 'on' : ''}">Com as trocas</button></div>
        <div class="seg"><button data-slotact="rodar">Rodar de novo</button><button data-slotact="params">Parâmetros</button></div>`;
      const aprov = slot.etapas.reduce((n, e) => n + e.trocas.filter((t) => t.status === 'APROVADA').length, 0);
      if (aprov) {
        const n = Math.min(aprov, slot.lote ?? slotLote);
        h += `<div class="seg"><button data-slotact="executar" class="on">Executar ${n === aprov ? '' : 'lote de '}${n} troca${n > 1 ? 's' : ''}${n === aprov ? ` aprovada${n > 1 ? 's' : ''}` : ` (de ${aprov} aprovadas)`}</button></div>`;
      }
      h += `<div class="sec">Trocas por etapa</div><p class="who" style="margin:0 0 6px">Do maior ganho para o menor. Aprovar deixa a troca pronta para virar tarefa; bloquear tira o produto das próximas rodadas.</p>`;
      const botoes = (t) => t.status === 'PROPOSTA'
        ? `<span class="acts"><button data-prop="${t.id}" data-acao="aprovar">Aprovar</button><button data-prop="${t.id}" data-acao="adiar">Adiar</button><button data-prop="${t.id}" data-acao="bloquear">Bloquear</button></span>`
        : `<span class="st ${t.status}">${esc(SLOT_ST[t.status] ?? t.status)}</span>`;
      h += slot.etapas.slice(0, 40).map((e) => `<div class="item etapa"><h3 data-etapa="${e.n}">${slotAberta === e.n ? '▾' : '▸'} Etapa ${e.n} · ${esc(DEP_NOME[e.deposito] ?? e.deposito)} · ${e.trocas.length} trocas · ${num(Math.round(e.ganho_s / 60))} min/dia</h3>${slotAberta === e.n ? e.trocas.map((t) =>
          `<div class="troca"><span data-focus="local" data-v="${esc(t.para)}"><b>${esc(t.sku)}</b> ${esc(t.produto)}<br><span class="lv">${esc(t.de)}</span> → <span class="lv">${esc(t.para)}</span></span><br><span class="who">${esc(t.motivo)}</span><br>${botoes(t)}</div>`).join('') : ''}</div>`).join('');
      for (const [tipo, titulo] of [['AUMENTAR', 'Apanha pequena demais'], ['CAIXA_FECHADA', 'Abrir apanha de caixa fechada'], ['ROTATIVO', 'Endereço rotativo'], ['DIMINUIR', 'Apanha grande demais']]) {
        const ps = slot.propostas.filter((x) => x.tipo === tipo);
        if (!ps.length) continue;
        const aberto = slotTipo === tipo;
        h += `<div class="item etapa"><h3 data-slottipo="${tipo}">${aberto ? '▾' : '▸'} ${titulo} · ${num(R[{ AUMENTAR: 'aumentar', CAIXA_FECHADA: 'caixa_fechada', ROTATIVO: 'rotativo', DIMINUIR: 'diminuir' }[tipo]])}</h3>${aberto ? ps.slice(0, 50).map((t) =>
          `<div class="troca"><span data-focus="local" data-v="${esc(t.de)}"><b>${esc(t.sku)}</b> ${esc(t.produto)} · <span class="lv">${esc(t.de)}</span></span><br><span class="who">${esc(t.motivo)}</span><br>${botoes(t)}</div>`).join('') : ''}</div>`;
      }
    }
  } else if (tab === 'autonomia') {
    h += '<p class="who" style="margin:0 0 10px">Escolha o que o sistema faz sozinho e o que espera a sua aprovação. A mudança vale na hora e fica registrada na auditoria.</p>';
    h += state.autonomia.map((r) => `<div class="item"><h3>${esc(r.nome)}</h3><p>${esc(r.descricao)}</p><div class="auto">
        <button class="${r.modo === 'AUTO' ? 'on a' : ''}" data-act="modoA" data-id="${r.acao}">Automático</button>
        <button class="${r.modo === 'APPROVAL' ? 'on p' : ''}" data-act="modoP" data-id="${r.acao}">Com aprovação</button></div></div>`).join('');
    h += `<p class="who">Limite de cargas no chão ao mesmo tempo: ${state.kpis.limite_no_chao}. Acima disso o sistema não libera nem propõe novos lotes.</p>`;
  }
  const keep = P.scrollTop; P.innerHTML = h; P.scrollTop = keep;
  P.querySelectorAll('[data-filtro]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); cargaFiltro = b.dataset.filtro; renderPanel(); }));
}

document.querySelectorAll('#vel button').forEach((b) => b.addEventListener('click', async () => {
  try {
    const r = await api('POST', '/torre/simulacao', { velocidade: Number(b.dataset.vel) });
    simVel = r.velocidade; toast(r.message);
    document.querySelectorAll('#vel button').forEach((x) => x.classList.toggle('on', Number(x.dataset.vel) === simVel));
  } catch (err) { toast(err.message, true); }
}));

// cliques dos painéis novos por delegação (o painel é redesenhado a cada atualização)
$('panel').addEventListener('click', (e) => {
  const a = e.target.closest('[data-alerta]'); if (a) { alertaSel = alertaSel === a.dataset.alerta ? null : a.dataset.alerta; showBlink(); renderPanel(); return; }
  const v = e.target.closest('[data-slotv]'); if (v) { slotVista = v.dataset.slotv; showSlot(); renderPanel(); return; }
  const et = e.target.closest('[data-etapa]'); if (et) { const n = Number(et.dataset.etapa); slotAberta = slotAberta === n ? 0 : n; renderPanel(); }
  const tp = e.target.closest('[data-slottipo]'); if (tp) { slotTipo = slotTipo === tp.dataset.slottipo ? '' : tp.dataset.slottipo; renderPanel(); return; }
  const pr = e.target.closest('[data-prop]'); if (pr) { slotDecidir(pr.dataset.prop, pr.dataset.acao); return; }
  const sa = e.target.closest('[data-slotact]'); if (sa) { slotAcao(sa.dataset.slotact); return; }
});
$('panel').addEventListener('change', (e) => { if (e.target.id === 'chkVazios') setSoVazios(e.target.checked); });

function renderTop() {
  const k = state.kpis, t = k.tarefas;
  const pend = state.decisoes.pendentes.length, al = state.alertas.length, alto = state.alertas.filter((a) => a.nivel === 'alto').length;
  const K = [
    [`${k.despachadas}/${k.cargas}`, 'cargas despachadas'], [`${k.no_chao}/${k.limite_no_chao}`, 'cargas no chão'], [k.prontas, 'prontas na doca'],
    [t.separar, 'a separar'], [t.conferir, 'a conferir'], [t.ressuprir, 'reposições'], [t.separadas_1h, 'separações/hora'],
    [state.equipe.filter((o) => o.tarefa_id).length + '/' + state.equipe.length, 'operadores ativos'],
    [pend, 'decisões', pend ? 'warn' : ''], [al, 'alertas', alto ? 'bad' : al ? 'warn' : ''],
  ];
  $('kpis').innerHTML = K.map(([v, l, c]) => `<div class="kpi ${c ?? ''}"><b>${v}</b><span>${l}</span></div>`).join('');
  $('nDec').textContent = pend || ''; $('nAl').textContent = al || '';
}

// volumes da carga empilhados no box (separados/conferidos, ainda não carregados) e esteira de roletes no caminhão
let pilhas = null; const esteiras = {};
function makeEsteira() {
  const g = new THREE.Group(), L = 10, W = 0.62, steel = MAT.steel;
  for (const s of [-1, 1]) g.add(slab(s * W / 2 - 0.04, 0, 0, s * W / 2 + 0.04, L, 0.12, steel));
  const rolo = new THREE.CylinderGeometry(0.035, 0.035, W - 0.06, 8); rolo.rotateZ(Math.PI / 2);
  const rm = new THREE.InstancedMesh(rolo, new THREE.MeshStandardMaterial({ color: '#c9ced6', metalness: 0.7, roughness: 0.3 }), Math.floor(L / 0.12));
  for (let i = 0; i < rm.count; i++) { _m.compose(new THREE.Vector3(0, 0.12, -(0.06 + i * 0.12)), _q, _s.set(1, 1, 1)); rm.setMatrixAt(i, _m); }
  g.add(rm);
  for (const yy of [1, 5, 9]) for (const s of [-1, 1]) g.add(slab(s * W / 2 - 0.03, yy, -0.9, s * W / 2 + 0.03, yy + 0.06, 0, steel));   // pés
  return g;
}
function paintPilhas() {
  const lst = [];
  for (const c of state?.cargas ?? []) {
    if (['DISPATCHED', 'PLANNED', 'CANCELLED'].includes(c.status)) continue;
    const x = G.boxX[boxNum(c.box)]; if (x == null) continue;
    const n = Math.min(72, c.volumes > 0 ? Math.max(0, c.volumes - c.volumes_carregados) : Math.ceil((c.separados ?? 0) / 3));
    for (let i = 0; i < n; i++) {
      const col = i % 4, row = Math.floor(i / 4) % 6, lay = Math.floor(i / 24);
      lst.push([x - 1.2 + col * 0.8, 6 + row * 0.85, lay * 0.36]);
    }
  }
  if (!pilhas || pilhas.userData.cap < lst.length) {
    if (pilhas) scene.remove(pilhas);
    const cap = Math.max(256, lst.length * 2);
    pilhas = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.34, 0.7), new THREE.MeshStandardMaterial({ map: TEX.carton, roughness: 0.8 }), cap);
    pilhas.userData.cap = cap; pilhas.castShadow = true; scene.add(pilhas);
  }
  lst.forEach(([x, y, z], i) => { _m.compose(V(x, y, z + 0.17), _q, _s.set(1, 1, 1)); pilhas.setMatrixAt(i, _m); });
  pilhas.count = lst.length; pilhas.instanceMatrix.needsUpdate = true;
  // esteira de roletes: do box para dentro do caminhão enquanto carrega
  const carregando = new Set();
  for (const c of state?.cargas ?? []) if (c.chegou && ['STAGED', 'LOADING'].includes(c.status)) carregando.add(boxKey(c.box));
  for (const [bx, e] of Object.entries(esteiras)) if (!carregando.has(bx)) { scene.remove(e); delete esteiras[bx]; }
  for (const bx of carregando) {
    if (esteiras[bx]) continue;
    const x = G.boxX[boxNum(bx)]; if (x == null) continue;
    const e = makeEsteira();
    e.position.copy(V(x - 0.75, -5.8, 0.9));   // vai de dentro do baú (6 m) até o box (4 m), na altura da mão
    scene.add(e); esteiras[bx] = e;
  }
}
function paintBoxes() {
  paintPilhas();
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
    if (tab === 'mov') movFila = await api('GET', '/torre/fila');
    if ((tab === 'estoque' || tab === 'cargas' || !paineis) && Date.now() - paineisT > 15000) await loadPaineis();
    if (state.velocidade != null && state.velocidade !== simVel) { simVel = state.velocidade; }
    document.querySelectorAll('#vel button').forEach((b) => b.classList.toggle('on', Number(b.dataset.vel) === simVel));
    renderTop(); renderPanel(); paintBoxes(); updateOps(state.equipe); updateCaixas(state.caixas ?? []);
    if (cursor) {
      const oc = await api('GET', `/torre/ocupacao?desde=${encodeURIComponent(cursor)}`);
      cursor = oc.cursor;
      for (const [bc, on] of oc.mudou) { if (on) ocupado.add(bc); else ocupado.delete(bc); const r = byBarcode.get(bc); if (r && !soVazios && camada !== 'slot') setOne(r.i, !!on); }
      if (oc.mudou.length) { pallets.instanceMatrix.needsUpdate = true; palletBase.instanceMatrix.needsUpdate = true; }
    }
  } catch (err) { console.warn(err); } finally { busy = false; }
}
setInterval(() => { $('clock').textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }, 1000);

let started = false;
async function start() {
  if (started) return; started = true;
  try {
    const [mapa] = await Promise.all([api('GET', '/torre/mapa'), loadModels()]);
    locByBarcode = new Map(mapa.locais.map((l) => [l[0], l]));
    buildScene(mapa);
    cursor = mapa.cursor;
    $('loading').hidden = true;
    await poll();
    setInterval(poll, 1500);
  } catch (err) { started = false; $('loading').textContent = `Não consegui carregar o CD: ${err.message}`; }
}
if (TOKEN) { $('login').hidden = true; start(); }
// ?ver=1 na URL: atalhos para conferir o 3D de perto (câmera e operadores) pelo console
if (new URLSearchParams(location.search).get('ver')) window.torreVer = { ops, focusPlan, G: () => G, V: (x, y, z) => V(x, y, z), cam: () => camera, alvo: () => controls.target, segue: (id) => { follow = id; } };


// ======================= interação com o mapa =======================
// Busca única, ficha do produto com pinos no mapa, camadas de cor e dica ao passar o mouse.

/** Pinos verticais que marcam onde um produto está (ou o resultado de uma busca). */
let marks = null, markT0 = 0;
function clearMarks() { if (marks) { scene.remove(marks); marks.geometry.dispose(); marks.material.dispose(); marks = null; } }
function showMarks(list) {           // list: [{g, color}]
  clearMarks(); if (!list.length) return;
  const geo = new THREE.CylinderGeometry(0.22, 0.22, 1, 10); geo.translate(0, 0.5, 0);
  marks = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthTest: false, toneMapped: false }), list.length);
  marks.renderOrder = 10; marks.userData.list = list;
  list.forEach((m, i) => marks.setColorAt(i, new THREE.Color(m.color)));
  markT0 = performance.now(); placeMarks(0); scene.add(marks);
}
function placeMarks(t) {
  if (!marks) return;
  const k = 1 + 0.25 * Math.sin(t / 220);
  marks.userData.list.forEach(({ g }, i) => {
    const top = Math.max(g.z + (g.h ?? 1.5), (G.NL ?? 6) * (G.LH ?? 1.8)) + 3;
    _m.compose(V(g.x, g.bayY ?? g.y, g.z ?? 0), _q, _s.set(k, top - (g.z ?? 0), k)); marks.setMatrixAt(i, _m);
  });
  marks.instanceMatrix.needsUpdate = true;
}
/** Enquadra a câmera num conjunto de pontos do mapa. */
function fitTo(gs) {
  if (!gs.length) return;
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const g of gs) { x0 = Math.min(x0, g.x); x1 = Math.max(x1, g.x); y0 = Math.min(y0, g.y); y1 = Math.max(y1, g.y); }
  const span = Math.max(x1 - x0, y1 - y0), dist = Math.max(42, span * 1.15);
  // o cartão ocupa a direita da tela: mira um pouco à direita para os pinos ficarem à vista
  focusPlan((x0 + x1) / 2 + dist * 0.28, (y0 + y1) / 2, 0, dist);
}

// ---------------- ficha do produto ----------------
async function openProduct(id, voar = true) {
  showCard('<h2>Produto</h2><p class="who">Carregando...</p>');
  try {
    const d = await api('GET', `/torre/produto/${id}`), p = d.produto;
    const pts = [];
    const add = (bc, color) => { const r = byBarcode.get(bc); if (r) pts.push({ g: r.g, color }); };
    d.faces.forEach((f) => add(f.barcode, '#fac800'));
    d.locais.forEach((l) => { if (!d.faces.some((f) => f.barcode === l.barcode)) add(l.barcode, l.usage === 'FLOW_RACK' || l.usage === 'PICKING' ? '#fac800' : '#3ea0ff'); });
    showMarks(pts); if (voar) fitTo(pts.map((x) => x.g));
    const livre = d.total.saldo - d.total.reservado;
    let h = `<h2>${esc(p.sku)}</h2><p><b>${esc(p.descricao)}</b></p>
      <p class="who">${esc(DEP_NOME[p.deposito] ?? p.deposito ?? 'sem depósito')} · curva ${esc(p.abc ?? '-')}${p.un_caixa ? ` · ${num(p.un_caixa)} un./caixa` : ''}${p.validade_dias ? ` · validade ${num(p.validade_dias)} dias` : ''}</p>
      <p>Saldo <b>${num(d.total.saldo)}</b> · reservado ${num(d.total.reservado)} · livre <b>${num(livre)}</b></p>
      <p class="who"><span class="tag y">amarelo</span> apanha · <span class="tag bl">azul</span> pulmão (pinos no mapa)</p>
      <div class="row"><button class="b3" data-act="ressuprir" data-id="${esc(p.id)}">Repor agora</button>${d.faces[0] ? `<button class="b2" data-act="contar" data-id="${esc(d.faces[0].barcode)}">Contar a apanha</button>` : ''}</div>`;
    if (d.faces.length) {
      h += '<div class="sec">Apanha</div><table><tr><th>Endereço</th><th class="n">Livre</th><th class="n">Mín.</th><th class="n">Máx.</th></tr>';
      for (const f of d.faces) {
        const pct = Number(f.maximo) ? Math.round(100 * Number(f.livre) / Number(f.maximo)) : 0;
        h += `<tr><td><a class="sku" data-focus="local" data-v="${esc(f.barcode)}"><span class="lv">${esc(f.barcode)}</span></a>${f.apanha_ativa ? '' : ' <span class="tag b">bloqueado</span>'}
          <div class="bar"><i class="${Number(f.livre) <= Number(f.minimo) ? 'late' : ''}" style="width:${Math.min(100, pct)}%"></i></div></td>
          <td class="n">${num(f.livre)}</td><td class="n">${num(f.minimo)}</td><td class="n">${num(f.maximo)}</td></tr>`;
      }
      h += '</table>';
    }
    const pul = d.locais.filter((l) => !d.faces.some((f) => f.barcode === l.barcode));
    if (pul.length) {
      h += `<div class="sec">Pulmão e outros endereços (${pul.length})</div><table><tr><th>Endereço</th><th class="n">Saldo</th><th>Palete</th><th>Validade</th></tr>`;
      for (const l of pul.slice(0, 60)) h += `<tr><td><a class="sku" data-focus="local" data-v="${esc(l.barcode)}"><span class="lv">${esc(l.barcode)}</span></a>${l.status !== 'AVAILABLE' ? ` <span class="tag b">${esc(EST_NOME[l.status] ?? l.status)}</span>` : ''}</td>
        <td class="n">${num(l.saldo)}</td><td>${esc(l.palete ?? 'solto')}</td><td>${l.validade ? new Date(l.validade).toLocaleDateString('pt-BR') : '-'}</td></tr>`;
      h += '</table>';
    }
    if (d.demanda.length) {
      h += '<div class="sec">Pedido nas cargas abertas</div><table><tr><th>Carga</th><th class="n">Pedido</th><th class="n">Separado</th><th class="n">Cortado</th></tr>';
      for (const c of d.demanda) h += `<tr><td><a class="sku" data-focus="carga" data-v="${esc(c.id)}">${esc(c.carga)}</a> <span class="who">${esc(c.status)}</span></td><td class="n">${num(c.pedido)}</td><td class="n">${num(c.separado)}</td><td class="n">${num(c.cortado)}</td></tr>`;
      h += '</table>';
    }
    if (d.tarefas.length) h += '<div class="sec">Tarefas abertas</div>' + d.tarefas.map((t) => `<div class="who">${esc(t.tipo)} · ${esc(nomeLoc(t.origem))} → ${esc(nomeLoc(t.destino))} · ${num(t.qtd)} un. · ${esc(t.operador ?? 'na fila')}</div>`).join('');
    showCard(h);
  } catch (err) { showCard(`<h2>Produto</h2><p class="err">${esc(err.message)}</p>`); }
}

// ---------------- busca única ----------------
let qT = 0, qSel = -1, qItems = [];
const qInput = $('q'), qBox = $('qres');
function goLocal(bc) {
  const r = byBarcode.get(bc);
  if (!r) { toast(`Endereço ${bc} não está no mapa.`, true); return; }
  showMarks([{ g: r.g, color: '#fac800' }]);
  focusPlan(r.g.x + 7, r.g.y, r.g.z, 26);
  openBay({ rua: r.loc[3], predio: r.loc[2] === 'FLOW_RACK' || bc.startsWith('B-') ? null : r.loc[4], titulo: tituloLoc(r.loc) }, r.g);
}
function runItem(it) {
  qBox.hidden = true; qInput.blur();
  if (it.t === 'produto') openProduct(it.id);
  else if (it.t === 'local') goLocal(it.id);
  else if (it.t === 'carga') { clearMarks(); openLoad(it.id); }
  else if (it.t === 'op') { clearMarks(); openOp(it.id); }
}
async function search() {
  const q = qInput.value.trim();
  if (q.length < 2) { qBox.hidden = true; return; }
  try {
    const d = await api('GET', `/torre/busca?q=${encodeURIComponent(q)}`);
    if (qInput.value.trim() !== q) return;
    qItems = []; let h = '';
    const grp = (titulo, arr, f) => { if (!arr.length) return; h += `<div class="g">${titulo}</div>`; for (const x of arr) { const it = f(x); h += `<div class="r" data-i="${qItems.length}">${it.html}</div>`; qItems.push(it); } };
    grp('Produtos', d.produtos, (p) => ({ t: 'produto', id: p.id, html: `<span><b>${esc(p.sku)}</b> ${esc(p.descricao)}</span><small>${esc(DEP_NOME[p.deposito] ?? '')} · saldo ${num(p.saldo)}</small>` }));
    grp('Endereços', d.enderecos, (l) => ({ t: 'local', id: l.barcode, html: `<span class="lv">${esc(l.barcode)}</span><small>${esc(DEP_NOME[l.zone] ?? l.zone)} · ${l.usage === 'PICKING' || l.usage === 'FLOW_RACK' ? 'apanha' : 'pulmão'}</small>` }));
    grp('Cargas', d.cargas, (c) => ({ t: 'carga', id: c.id, html: `<span><b>${esc(c.carga)}</b> ${esc(c.rota ?? '')}</span><small>${esc(c.status)}</small>` }));
    grp('Equipe', d.operadores, (o) => ({ t: 'op', id: o.id, html: `<span>${esc(o.nome)}</span><small>${esc(o.cracha)}</small>` }));
    qBox.innerHTML = h || '<div class="none">Nada encontrado.</div>';
    qSel = qItems.length ? 0 : -1; markSel(); qBox.hidden = false;
  } catch (err) { qBox.innerHTML = `<div class="none">${esc(err.message)}</div>`; qBox.hidden = false; }
}
function markSel() { qBox.querySelectorAll('.r').forEach((r) => r.classList.toggle('sel', Number(r.dataset.i) === qSel)); }
qInput.addEventListener('input', () => { clearTimeout(qT); qT = setTimeout(search, 220); });
qInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (qItems.length) { qSel = (qSel + (e.key === 'ArrowDown' ? 1 : -1) + qItems.length) % qItems.length; markSel(); } }
  else if (e.key === 'Enter') {
    e.preventDefault();
    const v = qInput.value.trim();
    if (byBarcode.has(v)) { goLocal(v); qBox.hidden = true; return; }   // bipou/digitou o endereço exato
    if (qSel >= 0 && qItems[qSel]) runItem(qItems[qSel]); else search();
  } else if (e.key === 'Escape') { qBox.hidden = true; qInput.blur(); }
});
qBox.addEventListener('click', (e) => { const r = e.target.closest('.r'); if (r) runItem(qItems[Number(r.dataset.i)]); });
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement !== qInput && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName ?? '')) { e.preventDefault(); qInput.focus(); qInput.select(); }
  if (e.key === 'Escape' && document.activeElement !== qInput) { $('card').hidden = true; selBox && (selBox.visible = false); clearMarks(); }
});
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.search')) qBox.hidden = true; });

// ---------------- camadas de cor ----------------
let camada = 'deposito', layerVals = null;
const LAYERS = {
  abc: { cor: (v) => ({ A: '#d8432f', B: '#fac800', C: '#3ea0ff' }[v] ?? null), leg: [['#d8432f', 'Curva A (mais saída)'], ['#fac800', 'Curva B'], ['#3ea0ff', 'Curva C'], ['#5d6675', 'sem produto com curva']] },
  validade: { cor: (v) => (v == null ? null : v < 0 ? '#7a1020' : v <= 30 ? '#d8432f' : v <= 90 ? '#fac800' : '#00964a'), leg: [['#7a1020', 'vencido'], ['#d8432f', 'vence em até 30 dias'], ['#fac800', '31 a 90 dias'], ['#00964a', 'mais de 90 dias'], ['#5d6675', 'sem validade']] },
  bloqueio: { cor: (v) => (v === 'CONT' ? '#fac800' : v === 'BLOQ' ? '#d8432f' : null), leg: [['#d8432f', 'bloqueado / inativo (planilha ou torre)'], ['#fac800', 'contagem aberta'], ['#5d6675', 'liberado']], placas: true },
  armazenagem: { cor: (v) => ({ INFLAMAVEL_IIIB: '#ff8a3d', INFLAMAVEL_I_II_IIIA: '#d8432f', FORRO: '#8f5bd6', MANUTENCAO: '#9aa3ad' }[v] ?? null),
    leg: [['#ff8a3d', 'aerossol / inflamável classe III-B'], ['#d8432f', 'inflamável classe I, II e III-A'], ['#8f5bd6', 'depósito forro'], ['#9aa3ad', 'em manutenção (não recebe palete)'], ['#5d6675', 'normal']], placas: true },
  apanha: { cor: (v) => (v == null ? null : v <= 0 ? '#d8432f' : v < 30 ? '#ff8a3d' : v < 70 ? '#fac800' : '#00964a'), leg: [['#d8432f', 'apanha vazia'], ['#ff8a3d', 'abaixo de 30%'], ['#fac800', '30 a 70%'], ['#00964a', 'acima de 70%'], ['#5d6675', 'não é apanha']], placas: true },
};
let plates = null;
function clearPlates() { if (plates) { scene.remove(plates); plates.material.dispose(); plates = null; } }
async function applyLayer(kind) {
  if (camada === 'slot' && kind !== 'slot') { if (soVazios) setSoVazios(true); else setOccupied(ocupado); }
  camada = kind; clearPlates();
  const L = LAYERS[kind];
  if (!L) { layerVals = null; $('lleg').hidden = true; paintPallets(); return; }
  try {
    const d = await api('GET', `/torre/camada?tipo=${kind}`);
    if (camada !== kind) return;
    showLayer(L, d.valores);
  } catch (err) { toast(err.message, true); }
}
/** Pinta o mapa com uma lista [endereço, valor] usando as cores e a legenda da camada L. */
function showLayer(L, valores, titulo) {
  clearPlates();
  {
    layerVals = new Map(valores);
    const c = new THREE.Color(), grey = new THREE.Color('#5d6675');
    for (const [bc, r] of byBarcode) { const col = L.cor(layerVals.get(bc)); pallets.setColorAt(r.i, col ? c.set(col) : grey); }
    pallets.instanceColor.needsUpdate = true;
    if (L.placas) {      // placa colorida no endereço, para enxergar também os endereços vazios
      const list = [...layerVals].map(([bc, v]) => [byBarcode.get(bc), L.cor(v)]).filter(([r, col]) => r && col);
      plates = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75, toneMapped: false }), Math.max(1, list.length));
      list.forEach(([r, col], i) => { const g = r.g; _m.compose(V(g.x, g.y, g.z + 0.09), _q, _s.set(Math.max(0.4, g.w), 0.14, Math.max(0.4, g.d))); plates.setMatrixAt(i, _m); plates.setColorAt(i, c.set(col)); });
      plates.count = list.length; scene.add(plates);
    }
    $('lleg').innerHTML = (titulo ? `<b>${esc(titulo)}</b> ` : '') + L.leg.map(([col, t]) => `<span><i style="background:${col}"></i>${t}</span>`).join('') + `<span class="who">· ${layerVals.size} endereços</span>`;
    $('lleg').hidden = false;
  }
}
$('camada').addEventListener('change', (e) => applyLayer(e.target.value));

// ---------------- alertas de estoque piscando no 3D ----------------
const EST_NOME = { EXPIRED: 'vencido', QC_HOLD: 'quarentena', DAMAGED: 'avariado', BLOCKED: 'bloqueado' };
const ALERTA = {
  vencido: ['#d8432f', 'Vencidos', 'validade passou'],
  vence7: ['#ff8a3d', 'Vencem em até 7 dias', 'separar primeiro (FEFO)'],
  quarentena: ['#8f5bd6', 'Em quarentena', 'bloqueado para separação'],
  avaria: ['#ff5fa2', 'Avariados', 'fora da separação'],
  parado: ['#3ea0ff', 'Parados há mais de 180 dias', 'sem movimentação'],
};
let blink = null, alertaSel = null;
function clearBlink() { if (blink) { scene.remove(blink); blink.geometry.dispose(); blink.material.dispose(); blink = null; } }
function showBlink() {
  clearBlink();
  if (!paineis || !alertaSel) return;
  const tipos = alertaSel === 'todos' ? Object.keys(ALERTA) : [alertaSel];
  const list = [];
  for (const t of tipos) for (const bc of paineis.alertas[t].enderecos) { const r = byBarcode.get(bc); if (r) list.push([r.g, ALERTA[t][0]]); }
  if (!list.length) return;
  blink = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.7, toneMapped: false, depthWrite: false }), list.length);
  const c = new THREE.Color();
  list.forEach(([g, col], i) => { _m.compose(V(g.x, g.y, g.z + g.h / 2), _q, _s.set(g.w + 0.16, g.h + 0.16, g.d + 0.16)); blink.setMatrixAt(i, _m); blink.setColorAt(i, c.set(col)); });
  blink.renderOrder = 2; scene.add(blink);
}

// só os espaços vazios: esconde o estoque e acende onde ainda cabe palete
let soVazios = false, vazios = null;
function setSoVazios(on) {
  soVazios = on;
  if (vazios) { scene.remove(vazios); vazios.geometry.dispose(); vazios.material.dispose(); vazios = null; }
  if (on) {
    const list = [...byBarcode].filter(([bc, r]) => !ocupado.has(bc) && ['BULK_STORAGE', 'PICKING'].includes(r.loc[2]) && r.g.kind !== 'flow');
    for (const [, r] of byBarcode) setOne(r.i, false);
    vazios = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: '#00c060', transparent: true, opacity: 0.55, toneMapped: false }), Math.max(1, list.length));
    list.forEach(([, r], i) => { const g = r.g; _m.compose(V(g.x, g.y, g.z + 0.35), _q, _s.set(g.w * 0.9, 0.7, g.d * 0.9)); vazios.setMatrixAt(i, _m); });
    vazios.count = list.length; scene.add(vazios);
    pallets.instanceMatrix.needsUpdate = true; palletBase.instanceMatrix.needsUpdate = true;
  } else setOccupied(ocupado);
}

// slotting: antes e depois em 3D, pela curva ABC de quem fica em cada apanha
let slot = null, slotVista = 'antes', slotAberta = 1, slotTipo = '', slotParams = null, slotFaixas = null, slotHorizonte = 30, slotLote = 20;
const SLOT_GRUPO = { tempo: 'Tempos', decisao: 'Quando trocar', apanha: 'Tamanho da apanha, caixa fechada e rotativo', ergonomia: 'Ergonomia', montagem: 'Sequência de montagem', demanda: 'Demanda', penalidade: 'Curva e altura dos endereços' };
const SLOT_ST = { APROVADA: 'Aprovada', ADIADA: 'Adiada', BLOQUEADA: 'Produto bloqueado', FEITA: 'Feita' };
const SLOT_LAYER = { cor: LAYERS.abc.cor, leg: [['#d8432f', 'Curva A'], ['#fac800', 'Curva B'], ['#3ea0ff', 'Curva C']], placas: true };
function showSlot() {
  if (!slot) return;
  if (camada !== 'slot') {   // esconde os paletes para enxergar as apanhas de cima
    for (const [, r] of byBarcode) setOne(r.i, false);
    pallets.instanceMatrix.needsUpdate = true; palletBase.instanceMatrix.needsUpdate = true;
  }
  camada = 'slot';
  showLayer(SLOT_LAYER, slotVista === 'antes' ? slot.antes : slot.depois, slotVista === 'antes' ? 'Hoje:' : 'Com a proposta:');
}
async function slotDecidir(id, acao) {
  try {
    const r = await api('POST', `/torre/slotting/propostas/${id}/${acao}`, {});
    for (const lista of [slot.propostas, ...slot.etapas.map((e) => e.trocas)]) for (const t of lista) if (t.id === id) t.status = r.status;
    toast(r.message); renderPanel();
  } catch (err) { toast(err.message, true); }
}
async function slotAcao(a) {
  try {
    if (a === 'rodar') { toast('Rodando o slotting...'); slot = await api('POST', '/torre/slotting/rodar', {}); toast(slot.message); showSlot(); }
    else if (a === 'executar') {
      const r = await api('POST', '/torre/slotting/executar', {}); toast(r.message, r.severity === 'WARN');
      slot = await api('GET', '/torre/slotting'); showSlot();
    }
    else if (a === 'params') [slotParams, slotFaixas] = await Promise.all([api('GET', '/torre/slotting/parametros'), api('GET', '/torre/slotting/penalidades')]);
    else if (a === 'fechar') slotParams = null;
    else if (a === 'salvar') {
      const body = {}; document.querySelectorAll('[data-prm]').forEach((i) => { body[i.dataset.prm] = Number(i.value); });
      const fx = new Map();
      document.querySelectorAll('[data-fx]').forEach((i) => {
        const [escopo, criterio, chave] = i.dataset.fx.split('|');
        const f = fx.get(i.dataset.fx) ?? { escopo, criterio, chave }; f[i.dataset.campo] = Number(i.value); fx.set(i.dataset.fx, f);
      });
      if (fx.size) await api('POST', '/torre/slotting/penalidades', [...fx.values()]);
      const r = await api('POST', '/torre/slotting/parametros', body); toast(r.message);
      slotHorizonte = body.horizonte_dias ?? slotHorizonte; slotLote = body.trocas_por_lote ?? slotLote; slotParams = null;
    }
    renderPanel();
  } catch (err) { toast(err.message, true); }
}
function leaveSlot() { if (camada === 'slot') { camada = ''; if (soVazios) setSoVazios(true); else setOccupied(ocupado); applyLayer($('camada').value); } }

// ---------------- dica ao passar o mouse ----------------
let tipT = 0;
function onHover(e) {
  const now = performance.now(); if (now - tipT < 90 || !raycaster) return; tipT = now;
  const tip = $('tip'), r = renderer.domElement.getBoundingClientRect();
  if (e.buttons) { tip.hidden = true; return; }
  const m = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(m, camera);
  const hit = raycaster.intersectObjects([pallets, bayPick], false)[0];
  let html = null;
  if (hit?.object === pallets) {
    const ent = byIdx[hit.instanceId];
    if (ent) {
      const v = layerVals?.get(ent.loc[0]);
      html = `<b>${esc(nomeLoc(ent.loc[0]))}</b> · ${esc(DEP_NOME[ent.zone] ?? ent.zone)} · ${ent.loc[2] === 'PICKING' || ent.loc[2] === 'FLOW_RACK' ? 'apanha' : 'pulmão'}${v != null ? ` · ${esc(camada === 'validade' ? `${v} dias` : camada === 'apanha' ? `${v}%` : v)}` : ''}`;
    }
  } else if (hit?.object === bayPick) html = `<b>${esc(pickInfo[hit.instanceId].info.titulo)}</b> · clique para abrir`;
  if (!html) { tip.hidden = true; renderer.domElement.style.cursor = ''; return; }
  tip.innerHTML = html; tip.style.left = `${e.clientX - r.left}px`; tip.style.top = `${e.clientY - r.top}px`; tip.hidden = false;
  renderer.domElement.style.cursor = 'pointer';
}


// ---------------- caixas do flowrack na esteira ----------------
// Cada mapa do Nobre é uma caixa que anda pela esteira e para na letra do próximo item;
// o separador fixo naquela letra coloca o produto e a caixa segue. Pronta, vai para o checkout.
const caixas = new Map();
function updateCaixas(list) {
  const est = G?.blocks?.ESTEIRA; if (!est || !scene) return;
  const vivos = new Set();
  list.forEach((c, k) => {
    vivos.add(c.mapa);
    let cx = caixas.get(c.mapa);
    if (!cx) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.38, 0.42), new THREE.MeshStandardMaterial({ map: TEX.carton, roughness: 0.8 }));
      m.castShadow = true; m.userData.mapa = c.mapa;
      const tag = textSprite(c.mapa.split('.').slice(-1)[0], { size: 0.28, color: '#ffffff', bg: '#5b2f91cc', bold: true });
      tag.position.y = 0.45; tag.material.depthTest = false; m.add(tag);
      m.position.copy(V(est.x + 0.3, est.y + est.d / 2, 1.1)); scene.add(m);
      cx = { m, x: est.x + 0.3 }; caixas.set(c.mapa, cx);
    }
    const f = c.letra ? G.flow[c.letra] : null;
    // caixas na mesma letra fazem fila (uma atrás da outra)
    const fila = list.slice(0, k).filter((o) => o.letra === c.letra).length;
    cx.alvo = f ? f.xc - fila * 0.7 : est.x + est.w + 1.5;
    cx.fim = !c.letra;
  });
  for (const [mapa, cx] of caixas) if (!vivos.has(mapa)) { scene.remove(cx.m); caixas.delete(mapa); }
}
let caixaT = 0;
function stepCaixas() {
  const est = G?.blocks?.ESTEIRA; if (!est) return;
  const now = performance.now(), dt = Math.min(1, (now - (caixaT || now)) / 1000); caixaT = now;
  for (const cx of caixas.values()) {
    if (cx.alvo == null) continue;
    const dx = cx.alvo - cx.x; cx.x += Math.sign(dx) * Math.min(Math.abs(dx), 2.5 * dt);   // esteira a ~2,5 m/s
    cx.m.position.copy(V(cx.x, est.y + est.d / 2, 1.1));
  }
}
