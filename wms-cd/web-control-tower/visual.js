// Acabamento visual da torre: texturas geradas no navegador e modelos 3D detalhados
// (carretas, trucks). Operador, empilhadeira, jet, paleteira e carrinho vêm dos modelos 3D em models/*.glb
// (feitos no Blender por modelagem/modelos.py); se algum arquivo faltar, cai na versão simples desenhada aqui.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

// ======================= texturas =======================
function canvasTex(w, h, draw, { repeat = [1, 1], srgb = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat);
  t.anisotropy = 8;
  return t;
}
function noise(ctx, w, h, amt, alpha = 0.08) {
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (Math.random() - 0.5) * amt; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  ctx.putImageData(img, 0, 0);
}
export const TEX = {};
/** Fotos (geradas e tratadas à parte) por cima das texturas desenhadas: se o arquivo faltar, fica a desenhada. */
export function loadPhotoTextures() {
  const swap = (tex, url) => { const im = new Image(); im.onload = () => { tex.image = im; tex.needsUpdate = true; }; im.src = url; };
  swap(TEX.trailer, 'img/bau.jpg');
  swap(TEX.carton, 'img/caixa.jpg');
  swap(TEX.concrete, 'img/piso.jpg');
  swap(TEX.wall, 'img/parede.jpg');
  swap(TEX.pallet, 'img/palete.jpg');
  swap(TEX.asphalt, 'img/asfalto.jpg');
  swap(TEX.door, 'img/porta.jpg');
  swap(TEX.grille, 'img/grade.jpg');
  swap(TEX.grass, 'img/grama.jpg');
}
export function buildTextures() {
  // piso de concreto polido com juntas de dilatação
  TEX.concrete = canvasTex(512, 512, (x, w, h) => {
    x.fillStyle = '#a3a6a9'; x.fillRect(0, 0, w, h); noise(x, w, h, 26);
    for (let i = 0; i < 40; i++) { x.fillStyle = `rgba(90,90,95,${Math.random() * 0.05})`; x.beginPath(); x.ellipse(Math.random() * w, Math.random() * h, 30 + Math.random() * 90, 20 + Math.random() * 60, Math.random() * 3, 0, 7); x.fill(); }
    x.strokeStyle = 'rgba(70,70,75,.45)'; x.lineWidth = 2; x.strokeRect(0, 0, w, h);
  });
  TEX.asphalt = canvasTex(256, 256, (x, w, h) => { x.fillStyle = '#4a4e55'; x.fillRect(0, 0, w, h); noise(x, w, h, 40); });
  TEX.grass = canvasTex(256, 256, (x, w, h) => { x.fillStyle = '#5d7d45'; x.fillRect(0, 0, w, h); noise(x, w, h, 50); });
  // uma caixa só (qualidade alta, cada caixa é uma peça): abas, fita no meio e etiqueta branca
  TEX.cartonOne = canvasTex(256, 256, (x, w, h) => {
    x.fillStyle = '#d2a873'; x.fillRect(0, 0, w, h); noise(x, w, h, 20);
    const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(255,255,255,.06)'); g.addColorStop(1, 'rgba(0,0,0,.10)'); x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.fillStyle = 'rgba(205,180,130,.85)'; x.fillRect(w / 2 - 14, 0, 28, h);
    x.strokeStyle = 'rgba(110,75,40,.5)'; x.lineWidth = 4; x.strokeRect(2, 2, w - 4, h - 4);
    x.fillStyle = '#f4f2ec'; x.fillRect(w * 0.62, h * 0.58, w * 0.28, h * 0.22);
    x.fillStyle = '#333'; for (let i = 0; i < 9; i++) x.fillRect(w * 0.64 + i * 7, h * 0.62, i % 3 ? 2 : 4, h * 0.1);
  });
  // faixa zebrada amarela e preta dos protetores de coluna
  TEX.hazard = canvasTex(128, 128, (x, w, h) => {
    x.fillStyle = '#f5c400'; x.fillRect(0, 0, w, h); x.fillStyle = '#1b1b1b';
    for (let i = -w; i < w * 2; i += 32) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + 16, 0); x.lineTo(i + 16 - h, h); x.lineTo(i - h, h); x.fill(); }
  });
  // caixa de papelão: emendas das caixas empilhadas, fita e etiqueta
  TEX.carton = canvasTex(256, 256, (x, w, h) => {
    x.fillStyle = '#d2a873'; x.fillRect(0, 0, w, h); noise(x, w, h, 22);
    x.strokeStyle = 'rgba(110,75,40,.55)'; x.lineWidth = 3;
    for (let k = 0; k <= 4; k++) { x.beginPath(); x.moveTo(0, k * h / 4); x.lineTo(w, k * h / 4); x.stroke(); }
    for (let r = 0; r < 4; r++) for (let k = 0; k <= 2; k++) { const off = r % 2 ? w / 4 : 0; x.beginPath(); x.moveTo(off + k * w / 2, r * h / 4); x.lineTo(off + k * w / 2, (r + 1) * h / 4); x.stroke(); }
    x.fillStyle = 'rgba(215,190,140,.75)'; for (let r = 0; r < 4; r++) x.fillRect(0, r * h / 4 + h / 8 - 5, w, 10);
    x.fillStyle = '#f4f4f0'; x.fillRect(w * 0.62, h * 0.06, w * 0.24, h * 0.12);
    x.fillStyle = '#222'; for (let k = 0; k < 9; k++) x.fillRect(w * 0.64 + k * 5, h * 0.08, 2 + (k % 3), h * 0.07);
  });
  // filme stretch: brilho leve por cima da carga
  TEX.wrap = canvasTex(128, 128, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, 'rgba(255,255,255,.0)'); g.addColorStop(0.5, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
  });
  // palete de madeira (tábuas)
  TEX.pallet = canvasTex(256, 64, (x, w, h) => {
    x.fillStyle = '#6d5236'; x.fillRect(0, 0, w, h);
    for (let k = 0; k < 7; k++) { x.fillStyle = k % 2 ? '#b08a5c' : '#a57f52'; x.fillRect(k * w / 7 + 3, 0, w / 7 - 6, h); }
    noise(x, w, h, 30);
    x.fillStyle = '#3d2c1c'; x.fillRect(0, h * 0.4, w, h * 0.25);
  });
  // montante de porta-palete (furação)
  TEX.upright = canvasTex(32, 256, (x, w, h) => {
    x.fillStyle = '#2f62b6'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#13284d'; for (let k = 0; k < 32; k++) x.fillRect(w * 0.35, k * 8 + 2, w * 0.3, 4);
  }, { repeat: [1, 6] });
  // telha / parede metálica ondulada
  TEX.wall = canvasTex(256, 64, (x, w, h) => {
    for (let i = 0; i < w; i++) { const v = 200 + Math.round(30 * Math.sin(i / w * Math.PI * 16)); x.fillStyle = `rgb(${v},${v + 3},${v + 8})`; x.fillRect(i, 0, 1, h); }
  }, { repeat: [40, 1] });
  // lateral de baú (chapa ondulada) — cor clara
  TEX.trailer = canvasTex(512, 128, (x, w, h) => {
    for (let i = 0; i < w; i++) { const v = 236 + Math.round(10 * Math.sin(i / 6)); x.fillStyle = `rgb(${v},${v},${v + 2})`; x.fillRect(i, 0, 1, h); }
    x.fillStyle = 'rgba(0,0,0,.08)'; for (let k = 0; k < 12; k++) x.fillRect(k * w / 12, 0, 2, h);
  });
  // grade frontal do caminhão
  TEX.grille = canvasTex(128, 64, (x, w, h) => {
    x.fillStyle = '#15181d'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#9aa1ab'; for (let k = 0; k < 7; k++) x.fillRect(4, 6 + k * 8, w - 8, 3);
  });
  // porta seccional da doca
  TEX.door = canvasTex(128, 128, (x, w, h) => {
    x.fillStyle = '#d9dde3'; x.fillRect(0, 0, w, h);
    x.fillStyle = 'rgba(0,0,0,.18)'; for (let k = 1; k < 6; k++) x.fillRect(0, k * h / 6, w, 3);
    x.fillStyle = '#9fb7d6'; x.fillRect(w * 0.2, h * 0.36, w * 0.6, h * 0.08);
  });
  // colete refletivo
  TEX.vest = (color) => canvasTex(64, 64, (x, w, h) => {
    x.fillStyle = color; x.fillRect(0, 0, w, h);
    x.fillStyle = '#e8e8e8'; x.fillRect(0, h * 0.55, w, h * 0.1); x.fillRect(0, h * 0.75, w, h * 0.1);
  });
  return TEX;
}

/** Céu em degradê para o fundo e para a neblina. */
export function skyTexture() {
  const t = canvasTex(16, 512, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#5f8fc9'); g.addColorStop(0.45, '#a9c7e6'); g.addColorStop(0.52, '#dbe6ef'); g.addColorStop(1, '#c9d2da');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
  });
  t.mapping = THREE.EquirectangularReflectionMapping;
  return t;
}

// ======================= materiais =======================
const std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.0, ...o });
export const MAT = {};
export function buildMaterials() {
  MAT.paintBlue = std({ color: '#0e3d8c', roughness: 0.35, metalness: 0.3 });
  MAT.white = std({ color: '#f2f3f5', roughness: 0.4, metalness: 0.15 });
  MAT.trailer = std({ map: TEX.trailer, roughness: 0.45, metalness: 0.2 });
  MAT.chrome = std({ color: '#c9ced6', roughness: 0.2, metalness: 0.9 });
  MAT.black = std({ color: '#1a1c20', roughness: 0.8 });
  MAT.tire = std({ color: '#141416', roughness: 0.95 });
  MAT.rim = std({ color: '#b8bec7', roughness: 0.3, metalness: 0.85 });
  MAT.glass = std({ color: '#1d2b3a', roughness: 0.08, metalness: 0.6 });
  MAT.grille = std({ map: TEX.grille, roughness: 0.5, metalness: 0.5 });
  MAT.light = std({ color: '#fff6d8', emissive: '#fff1c4', emissiveIntensity: 1.2 });
  MAT.tail = std({ color: '#8a1010', emissive: '#c01a1a', emissiveIntensity: 0.8 });
  MAT.green = std({ color: '#00964a', roughness: 0.4 });
  MAT.yellow = std({ color: '#fac800', roughness: 0.4 });
  MAT.forklift = std({ color: '#f07c16', roughness: 0.35, metalness: 0.25 });   // empilhadeiras e jets do CD são laranja
  MAT.steel = std({ color: '#5b616b', roughness: 0.5, metalness: 0.7 });
  MAT.skin = std({ color: '#b98260', roughness: 0.8 });
  MAT.jeans = std({ color: '#73777e', roughness: 0.9 });   // calça cinza do uniforme
  MAT.shoe = std({ color: '#222', roughness: 0.9 });
  MAT.helmet = std({ color: '#f5f5f0', roughness: 0.3 });
  MAT.cartGray = std({ color: '#8e98a6', roughness: 0.4, metalness: 0.6 });
  return MAT;
}

const rbox = (w, h, d, r, mat, seg = 3) => new THREE.Mesh(new RoundedBoxGeometry(w, h, d, seg, r), mat);
const bx = (w, h, d, mat) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
const cyl = (r1, r2, h, mat, seg = 20) => new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg), mat);
function at(m, x, y, z, rx = 0, ry = 0, rz = 0) { m.position.set(x, y, z); m.rotation.set(rx, ry, rz); return m; }
function shadows(g) { g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } }); return g; }

/** Roda: pneu, aro cromado e cubo. Eixo no X. */
function wheel(r = 0.52, w = 0.32) {
  const g = new THREE.Group();
  g.add(at(cyl(r, r, w, MAT.tire, 24), 0, 0, 0, 0, 0, Math.PI / 2));
  g.add(at(cyl(r * 0.6, r * 0.6, w + 0.02, MAT.rim, 18), 0, 0, 0, 0, 0, Math.PI / 2));
  g.add(at(cyl(r * 0.2, r * 0.2, w + 0.06, MAT.chrome, 10), 0, 0, 0, 0, 0, Math.PI / 2));
  return g;
}
function axle(g, z, track = 2.0, dual = true, r = 0.52) {
  for (const s of [-1, 1]) {
    g.add(at(wheel(r), s * (track / 2), r, z));
    if (dual) g.add(at(wheel(r), s * (track / 2 - 0.34), r, z));
  }
}

/** Cavalo mecânico / cabine (frente para -Z no espaço local). */
function cab(len = 2.3, h = 3.0, cabColor = MAT.paintBlue) {
  const g = new THREE.Group(), W = 2.45;
  g.add(at(rbox(W, h - 1.0, len, 0.18, cabColor), 0, 1.0 + (h - 1.0) / 2, 0));
  g.add(at(rbox(W - 0.1, 0.55, len - 0.3, 0.2, cabColor), 0, h + 0.2, 0.15));                 // defletor
  g.add(at(bx(W - 0.3, 0.95, 0.06, MAT.glass), 0, h - 0.6, -len / 2 - 0.02, -0.08));          // para-brisa
  for (const s of [-1, 1]) g.add(at(bx(0.05, 0.7, len * 0.45, MAT.glass), s * (W / 2 + 0.01), h - 0.65, -len * 0.18));
  g.add(at(bx(W - 0.6, 0.55, 0.08, MAT.grille), 0, 1.45, -len / 2 - 0.03));                    // grade
  g.add(at(rbox(W + 0.06, 0.38, 0.3, 0.1, MAT.black), 0, 0.85, -len / 2 - 0.05));             // para-choque
  for (const s of [-1, 1]) {
    g.add(at(bx(0.42, 0.2, 0.06, MAT.light), s * 0.9, 1.05, -len / 2 - 0.2));                 // faróis
    g.add(at(bx(0.05, 0.5, 0.05, MAT.black), s * (W / 2 + 0.25), h - 0.8, -len / 2 + 0.1));   // retrovisor
    g.add(at(bx(0.18, 0.35, 0.06, MAT.chrome), s * (W / 2 + 0.25), h - 0.55, -len / 2 + 0.1));
    g.add(at(bx(0.08, 0.04, 0.35, MAT.black), s * (W / 2 + 0.12), h - 0.3, -len / 2 + 0.25));
    g.add(at(bx(0.5, 0.06, 0.4, MAT.steel), s * (W / 2 - 0.1), 0.55, -len / 2 + 0.5));       // degraus
  }
  g.add(at(bx(W, 0.06, 0.06, MAT.yellow), 0, h - 0.15, -len / 2 - 0.03));                     // luzes de teto
  return g;
}

/** Baú com a marca: chapa ondulada, faixas verde e amarela, frisos. Começa em z0 e vai até z0+len. */
function boxBody(len, h = 2.9, z0 = 0, y0 = 1.25) {
  const g = new THREE.Group(), W = 2.6;
  const body = bx(W, h, len, [MAT.trailer, MAT.trailer, MAT.white, MAT.white, MAT.white, MAT.white]);
  g.add(at(body, 0, y0 + h / 2, z0 + len / 2));
  for (const s of [-1, 1]) {
    g.add(at(bx(0.02, 0.22, len, MAT.green), s * (W / 2 + 0.01), y0 + 0.28, z0 + len / 2));
    g.add(at(bx(0.02, 0.1, len, MAT.yellow), s * (W / 2 + 0.01), y0 + 0.45, z0 + len / 2));
    g.add(at(bx(0.02, 0.08, len, MAT.paintBlue), s * (W / 2 + 0.01), y0 + h - 0.08, z0 + len / 2));
  }
  g.add(at(bx(W + 0.04, 0.12, len + 0.04, MAT.steel), 0, y0 - 0.05, z0 + len / 2));          // chassi do baú
  for (const s of [-1, 1]) g.add(at(bx(0.05, h - 0.1, 0.05, MAT.chrome), s * 0.02, y0 + h / 2, z0 + len + 0.01)); // trava das portas
  for (const s of [-1, 1]) g.add(at(bx(0.3, 0.12, 0.05, MAT.tail), s * 1.05, y0 + 0.2, z0 + len + 0.02));
  return g;
}

/**
 * Veículo completo de expedição (frente para -Z; traseira em z = 0 encostada na doca, então tudo fica em z < 0).
 * CARRETA: cavalo + semirreboque de 3 eixos; TRUCK/TOCO/MEDIO/VUC/LEVE: caminhão rígido com baú.
 */
export function makeVehicle(type = 'TRUCK') {
  const g = new THREE.Group();
  const spec = { CARRETA: [14.5, 3], TRUCK: [8.0, 2], TOCO: [6.5, 1], MEDIO: [5.4, 1], VUC: [4.2, 1], LEVE: [3.2, 1] }[type] ?? [7, 1];
  const [bodyLen, rearAxles] = spec;
  if (type === 'CARRETA') {
    const trailer = boxBody(bodyLen, 2.9, -bodyLen, 1.3);
    g.add(trailer);
    for (let k = 0; k < 3; k++) axle(g, -1.4 - k * 1.35);
    g.add(at(bx(0.15, 0.9, 0.15, MAT.steel), -0.9, 0.75, -bodyLen + 3.2)); g.add(at(bx(0.15, 0.9, 0.15, MAT.steel), 0.9, 0.75, -bodyLen + 3.2)); // pés de apoio
    const tractor = new THREE.Group();
    tractor.add(at(cab(2.3, 3.1), 0, 0, -1.2));
    tractor.add(at(bx(1.1, 0.35, 4.2, MAT.black), 0, 0.85, 1.0));                            // chassi
    tractor.add(at(cyl(0.32, 0.32, 1.0, MAT.chrome, 16), 1.15, 0.85, 0.5, 0, 0, Math.PI / 2)); // tanque
    tractor.add(at(cyl(0.08, 0.08, 1.6, MAT.chrome, 8), -1.05, 3.4, 0.05));                    // escapamento
    axle(tractor, -0.6, 2.0, false); axle(tractor, 2.2); axle(tractor, 3.5);
    tractor.position.z = -bodyLen - 2.4;
    g.add(tractor);
  } else {
    const h = type === 'LEVE' ? 2.0 : type === 'VUC' ? 2.3 : 2.7, y0 = type === 'LEVE' ? 0.9 : 1.15;
    g.add(boxBody(bodyLen, h, -bodyLen, y0));
    const c = cab(type === 'LEVE' || type === 'VUC' ? 1.8 : 2.1, type === 'LEVE' ? 2.4 : 2.9);
    if (type === 'LEVE' || type === 'VUC') c.scale.set(0.82, 0.85, 0.9);
    g.add(at(c, 0, 0, -bodyLen - 1.3));
    g.add(at(bx(1.0, 0.3, bodyLen + 1.5, MAT.black), 0, y0 - 0.3, -bodyLen / 2 - 0.6));
    const r = type === 'LEVE' ? 0.38 : 0.5;
    axle(g, -bodyLen - 1.6, 2.0, false, r);
    for (let k = 0; k < rearAxles; k++) axle(g, -1.2 - k * 1.3, 2.0, type !== 'LEVE', r);
  }
  return shadows(g);
}

/** Pessoa com colete, capacete e braços (frente para -Z). Devolve também as pernas para animar o passo. */
function personSimples(vestColor = '#fac800') {
  const g = new THREE.Group();
  const vest = std({ map: TEX.vest(vestColor), roughness: 0.7 });
  const legs = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group(); leg.position.set(s * 0.11, 0.86, 0);
    leg.add(at(new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.62, 4, 8), MAT.jeans), 0, -0.4, 0));
    leg.add(at(bx(0.13, 0.08, 0.26, MAT.shoe), 0, -0.82, -0.05));
    g.add(leg); legs.push(leg);
  }
  g.add(at(new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.42, 4, 12), vest), 0, 1.22, 0));
  for (const s of [-1, 1]) g.add(at(new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.5, 4, 8), vest), s * 0.27, 1.2, -0.04, 0.25, 0, s * 0.12));
  g.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), MAT.skin), 0, 1.68, 0));
  g.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.145, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), MAT.helmet), 0, 1.72, 0));
  g.add(at(bx(0.2, 0.02, 0.1, MAT.helmet), 0, 1.72, -0.13));
  g.userData.legs = legs;
  return shadows(g);
}

/** Carrinho de separação (gaiola com rodízios), à frente da pessoa. */
function cartSimples() {
  const g = new THREE.Group();
  g.add(at(bx(0.7, 0.04, 1.0, MAT.cartGray), 0, 0.25, 0));
  for (const [x, z] of [[-0.32, -0.46], [0.32, -0.46], [-0.32, 0.46], [0.32, 0.46]]) {
    g.add(at(cyl(0.02, 0.02, 1.1, MAT.cartGray, 6), x, 0.8, z));
    g.add(at(cyl(0.06, 0.06, 0.05, MAT.black, 10), x, 0.07, z, 0, 0, Math.PI / 2));
  }
  for (const y of [0.7, 1.3]) { g.add(at(bx(0.7, 0.03, 0.03, MAT.cartGray), 0, y, -0.48)); g.add(at(bx(0.7, 0.03, 0.03, MAT.cartGray), 0, y, 0.48)); }
  g.add(at(cyl(0.02, 0.02, 0.7, MAT.black, 6), 0, 1.0, 0.55, 0, 0, Math.PI / 2));
  return shadows(g);
}

/** Paleteira manual com o palete. */
function jackSimples() {
  const g = new THREE.Group();
  for (const s of [-1, 1]) g.add(at(bx(0.16, 0.08, 1.15, MAT.steel), s * 0.27, 0.08, 0));
  g.add(at(bx(0.7, 0.25, 0.2, MAT.forklift), 0, 0.2, 0.6));
  g.add(at(cyl(0.02, 0.02, 1.1, MAT.black, 6), 0, 0.75, 0.75, 0.35));
  g.add(at(bx(0.3, 0.05, 0.05, MAT.black), 0, 1.25, 0.95));
  return shadows(g);
}

/** Jet (transpaleteira elétrica com plataforma): corpo laranja, timão, operador em pé atrás.
 *  O jetão tem garfo comprido e leva 2 paletes. Frente -Z (garfos). */
function jetSimples(jetao = false) {
  const g = new THREE.Group();
  const L = jetao ? 2.4 : 1.2;
  for (const s of [-1, 1]) g.add(at(bx(0.18, 0.08, L, MAT.steel), s * 0.28, 0.08, -L / 2 - 0.1));      // garfos
  g.add(at(rbox(0.85, 1.05, 0.6, 0.08, MAT.forklift), 0, 0.6, 0.25));                                    // corpo (bateria/motor)
  g.add(at(bx(0.86, 0.12, 0.62, MAT.black), 0, 1.16, 0.25));
  g.add(at(bx(0.8, 0.06, 0.55, MAT.black), 0, 0.12, 0.85));                                              // plataforma
  g.add(at(cyl(0.025, 0.025, 0.7, MAT.black, 6), 0, 1.35, 0.15, 0.3));                                   // timão
  g.add(at(bx(0.42, 0.06, 0.08, MAT.black), 0, 1.68, 0.02));
  g.add(at(bx(0.06, 0.12, 0.06, MAT.light), 0.3, 1.0, -0.06));
  g.add(at(wheel(0.14, 0.12), 0, 0.14, 0.4));
  const forks = new THREE.Group(); g.add(forks);
  g.userData.forks = forks; g.userData.L = L;
  return shadows(g);
}

/** Empilhadeira contrabalançada: contrapeso, proteção, mastro com corrente, garfos e operador. Frente -Z. */
function forkliftSimples() {
  const g = new THREE.Group();
  g.add(at(rbox(1.15, 0.9, 2.1, 0.12, MAT.forklift), 0, 0.75, 0.25));
  g.add(at(rbox(1.15, 0.7, 0.55, 0.15, MAT.black), 0, 1.0, 1.2));                              // contrapeso
  for (const [x, z] of [[-0.5, -0.65], [0.5, -0.65], [-0.5, 1.05], [0.5, 1.05]]) g.add(at(cyl(0.05, 0.05, 1.5, MAT.black, 8), x, 1.95, z)); // colunas
  g.add(at(bx(1.1, 0.06, 1.8, MAT.black), 0, 2.7, 0.2));                                         // teto
  g.add(at(bx(0.5, 0.45, 0.5, MAT.black), 0, 1.45, 0.5));                                        // banco
  g.add(at(new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.025, 6, 16), MAT.black), 0, 1.75, -0.25, -0.9));
  g.add(at(bx(0.12, 0.08, 0.04, MAT.tail), -0.45, 1.25, 1.49)); g.add(at(bx(0.12, 0.08, 0.04, MAT.tail), 0.45, 1.25, 1.49));
  g.add(at(bx(0.12, 0.08, 0.04, MAT.light), -0.45, 1.25, -0.85)); g.add(at(bx(0.12, 0.08, 0.04, MAT.light), 0.45, 1.25, -0.85));
  for (const s of [-1, 1]) { g.add(at(wheel(0.33, 0.25), s * 0.55, 0.33, -0.55)); g.add(at(wheel(0.28, 0.22), s * 0.5, 0.28, 0.95)); }
  // mastro
  for (const s of [-1, 1]) g.add(at(bx(0.1, 4.0, 0.12, MAT.steel), s * 0.38, 2.05, -1.05));
  g.add(at(bx(0.86, 0.1, 0.12, MAT.steel), 0, 4.0, -1.05));
  const forks = new THREE.Group();
  forks.add(at(bx(0.95, 0.55, 0.08, MAT.steel), 0, 0.35, -1.18));
  for (const s of [-1, 1]) forks.add(at(bx(0.12, 0.05, 1.15, MAT.steel), s * 0.28, 0.08, -1.75));
  for (const s of [-1, 1]) forks.add(at(cyl(0.012, 0.012, 3.6, MAT.chrome, 4), s * 0.2, 2.1, -1.12));  // correntes
  g.add(forks);
  const drv = personSimples('#f2b705'); drv.scale.setScalar(0.92); drv.position.set(0, 0.55, 0.45);
  drv.userData.legs.forEach((l) => { l.rotation.x = -1.3; });
  g.add(drv);
  g.userData.forks = forks;
  return shadows(g);
}

/** Palete carregado (madeira + carga com filme) para levar no garfo. */
export function makePalletLoad(color = '#d2a873') {
  const g = new THREE.Group();
  g.add(at(bx(1.0, 0.14, 1.2, std({ map: TEX.pallet, roughness: 0.9 })), 0, 0.07, 0));
  g.add(at(bx(0.96, 1.1, 1.16, std({ map: TEX.carton, color, roughness: 0.75 })), 0, 0.7, 0));
  return shadows(g);
}

/* ------------------------------------------------------------------ detalhe para a qualidade alta
 * Geometrias no mesmo cubo unitário do palete simples (-0,5 a 0,5), para trocar sem mexer nas instâncias:
 * a carga vira uma pilha de caixas com frestas e o estrado vira tábuas e blocos de verdade.
 */
function juntar(partes) {
  const pos = [], nor = [], uv = [];
  for (const [w, d, h, x, y, z] of partes) {
    const g = new THREE.BoxGeometry(w, d, h).toNonIndexed();
    g.translate(x, y, z);
    pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); uv.push(...g.attributes.uv.array);
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.computeBoundingBox(); out.computeBoundingSphere();
  return out;
}
export function palletGeometries() {
  // carga: 2 x 2 colunas, 3 camadas; a do meio deslocada (amarração), frestas de 1,5% entre as caixas
  const carga = [], gap = 0.015, cw = (1 - gap) / 2, ch = (1 - 2 * gap) / 3;
  for (let k = 0; k < 3; k++) {
    const z = -0.5 + ch / 2 + k * (ch + gap), off = k === 1 ? 0.012 : 0;
    for (const i of [0, 1]) for (const j of [0, 1]) carga.push([cw - (k === 1 ? 0.02 : 0), cw, ch, -0.5 + cw / 2 + i * (cw + gap) + off, -0.5 + cw / 2 + j * (cw + gap) - off, z]);
  }
  // estrado PBR: 5 tábuas em cima, 9 blocos, 3 tábuas embaixo (altura do cubo = altura do estrado)
  const base = [];
  for (let i = 0; i < 5; i++) base.push([1, 0.13, 0.2, 0, -0.5 + 0.065 + i * (0.87 / 4), 0.4]);
  for (const x of [-0.43, 0, 0.43]) for (const y of [-0.43, 0, 0.43]) base.push([0.14, 0.14, 0.58, x, y, 0.0]);
  for (const x of [-0.43, 0, 0.43]) base.push([0.14, 1, 0.2, x, 0, -0.4]);
  return { carga: juntar(carga), base: juntar(base) };
}

/* ------------------------------------------------------------------ modelos 3D (models/*.glb)
 * Cada arquivo é carregado uma vez e clonado por operador. O operador tem esqueleto e animações
 * (Andar, Parado, Empurrar, Carregar, Sentado, Plataforma); a cor do colete muda conforme a função.
 */
const GLB = {};
export const mixers = new Set();
export async function loadModels() {
  const loader = new GLTFLoader();
  await Promise.all(['operador', 'empilhadeira', 'jet', 'jetao', 'paleteira', 'carrinho'].map((n) =>
    loader.loadAsync(`models/${n}.glb`).then((g) => {
      g.scene.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      GLB[n] = g;
    }).catch((e) => console.warn(`modelo ${n} não carregou, uso o simples`, e))));
}
export const hasModels = () => !!GLB.operador;

const coletes = new Map();
function geoColete(geo, cor) {
  if (!coletes.has(cor)) {
    const g = geo.clone(), c = g.attributes.color, marca = g.attributes._colete, alvo = new THREE.Color(cor);
    if (c && marca) {
      for (let i = 0; i < c.count; i++) if (marca.getX(i) > 0.5) c.setXYZ(i, alvo.r, alvo.g, alvo.b);
      c.needsUpdate = true;
    }
    coletes.set(cor, g);
  }
  return coletes.get(cor);
}
/** Troca a animação do operador (com transição curta) e ajusta a velocidade do passo. */
export function animar(p, nome, vel = 1) {
  const u = p?.userData;
  if (!u?.acoes?.[nome]) return;
  if (u.anim !== nome) {
    const nova = u.acoes[nome], velha = u.acoes[u.anim];
    nova.reset().play();
    if (velha) nova.crossFadeFrom(velha, 0.25, false);
    u.anim = nome;
  }
  u.acoes[nome].timeScale = vel;
}
export function makePerson(vestColor = '#fac800', anim = 'Parado') {
  if (!GLB.operador) return personSimples('#111785');   // uniforme Bartofil (camisa azul)
  const g = SkeletonUtils.clone(GLB.operador.scene);
  g.traverse((m) => { if (m.isSkinnedMesh) { m.geometry = geoColete(m.geometry, vestColor); m.frustumCulled = false; } });
  const mixer = new THREE.AnimationMixer(g);
  g.userData.acoes = Object.fromEntries(GLB.operador.animations.map((c) => [c.name, mixer.clipAction(c)]));
  g.userData.mixer = mixer; g.userData.legs = [];
  mixers.add(mixer);   // quem tira o operador da cena chama soltar()
  animar(g, anim, 0.8 + Math.random() * 0.4);
  mixer.setTime(Math.random() * 3);
  return g;
}
/** Tira as animações de um grupo que saiu da cena. */
export function soltar(g) { g.traverse((m) => { if (m.userData.mixer) mixers.delete(m.userData.mixer); }); }
function clonar(n) { const g = GLB[n].scene.clone(true); return g; }
export function makeCart() { return GLB.carrinho ? clonar('carrinho') : cartSimples(); }
export function makeJack() { return GLB.paleteira ? clonar('paleteira') : jackSimples(); }
export function makeJet(jetao = false) {
  const n = jetao ? 'jetao' : 'jet';
  if (!GLB[n] || !GLB.operador) { const g = jetSimples(jetao); g.add(at(personSimples('#f08c1e'), 0, 0.15, 0.85)); return g; }
  const g = clonar(n);
  const p = makePerson('#f08c1e', 'Plataforma'); p.position.set(0, 0.155, 0.88); g.add(p);
  g.userData.L = jetao ? 2.4 : 1.2; g.userData.pessoa = p;
  return g;
}
export function makeForklift() {
  if (!GLB.empilhadeira || !GLB.operador) return forkliftSimples();
  const g = clonar('empilhadeira');
  const drv = makePerson('#f2b705', 'Sentado'); drv.position.set(0, 0.40, 0.58); g.add(drv);
  g.userData.forks = g.getObjectByName('Garfos');
  g.userData.mastro = g.getObjectByName('MastroInterno');
  g.userData.pessoa = drv;
  return g;
}
