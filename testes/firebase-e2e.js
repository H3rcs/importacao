#!/usr/bin/env node
/*
 * SITUACAO DE CARGA NO FIREBASE — de ponta a ponta: o GSL no emulador do Apps Script (moldura e sandbox do
 * Google, apagador de comentarios), num Chromium de verdade, falando com o emulador do Firestore e do Auth.
 *
 *   node testes/firebase-e2e.js [pasta-do-GSL]
 *
 * Sem FIRESTORE_EMULATOR_HOST, sobe o Firebase Local Emulator Suite sozinho (firebase/; precisa do Java).
 *
 * Cenarios: duas pessoas com a tela aberta — o Salvar da alocacao de uma aparece na outra em menos de 1 s
 * (escuta do Firestore, sem pergunta ao servidor); o envio do PDF (lido no navegador, gravado direto no
 * Firestore) aparece na outra tela e a sequencia e mesclada pelo servidor; quem so ve (Ver) le e nao grava
 * (as regras recusam ate a gravacao feita "na mao" pelo console); outra filial nao le; sair do GSL sai do
 * Firebase; e o SDK que veio do projeto fica guardado no navegador.
 */
'use strict';
process.env.TZ = 'America/Bahia';
const path = require('path');
const { spawnSync } = require('child_process');
const PASTA = path.resolve(process.argv[2] || path.join(__dirname, '..', 'GSL'));

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const r = spawnSync('npx', ['firebase', 'emulators:exec', '--only', 'firestore,auth', '--project', 'demo-gsl',
    JSON.stringify(process.execPath) + ' ' + JSON.stringify(__filename) + ' ' + JSON.stringify(PASTA)],
  { cwd: path.join(__dirname, '..', 'firebase'), stdio: ['ignore', 'pipe', 'inherit'] });
  process.stdout.write(String(r.stdout || '').split('\n').filter((l) => !/^(i |✔ |⚠ )/.test(l.trim())).join('\n') + '\n');
  process.exit(r.status === null ? 1 : r.status);
}

let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/opt/node22/lib/node_modules/playwright'); }
const { criarServidor } = require('./emulador/servidor.js');
const { ponteFirestore, configurarFirebase, limparEmulador } = require('./emulador/firestore.js');

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const HOST_AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const DONO = 'dono@bartofil.com.br';
const GERENTE = 'joao.lima@bartofil.com.br';
const CONSULTA = 'carla.dias@bartofil.com.br';
const PDF_REAL = path.join(__dirname, 'fixtures', 'situacao-carga-real.pdf');
const resultados = [];
let navegador;
function afirmar(cond, msg) { if (!cond) throw new Error('FALHOU: ' + msg); }
async function cenario(nome, fn) {
  const ini = Date.now();
  try { await fn(); resultados.push(true); console.log('  ok   ' + nome + ' (' + Math.round((Date.now() - ini) / 1000) + ' s)'); }
  catch (e) { resultados.push(false); console.log('  FALHA ' + nome + '\n        ' + String(e.stack || e.message).split('\n').slice(0, 5).join('\n        ')); }
}

function codigoDoEmail(s, email) {
  const m = s.mundo.emails.filter((x) => x.to === email && /código de primeiro acesso/i.test(x.subject)).pop();
  return m ? (m.subject.match(/(\d{6})\s*$/) || [])[1] : '';
}
function criarPin(s, email, pin) {
  let r = JSON.parse(s.chamar(email, 'entrar', email, pin, '', '', '').valor);
  if (r.pedirCodigo) r = JSON.parse(s.chamar(email, 'entrar', email, pin, pin, '', codigoDoEmail(s, email)).valor);
  else if (r.criarPin) r = JSON.parse(s.chamar(email, 'entrar', email, pin, pin, '', '').valor);
  afirmar(r.token, 'PIN de ' + email + ': ' + JSON.stringify(r).slice(0, 200));
  return r;
}
function quadroDeTeste(s) {
  const { abas } = require('./dados-quadro.js')(s.mundo.DataDoScript, new Date());
  const pl = s.mundo.novaPlanilha('BI Quadro CD Feira');
  const Aba = Object.getPrototypeOf(pl.abas[0]).constructor;
  Object.keys(abas).forEach((nome, i) => {
    const a = i === 0 ? pl.abas[0] : new Aba(pl, nome, 1000, 26);
    if (i === 0) a.nome = nome; else pl.abas.push(a);
    abas[nome].forEach((linha, l) => { if (linha) a.dados[l] = linha.slice(); });
  });
  return 'https://docs.google.com/spreadsheets/d/' + pl.id + '/edit';
}
async function frame(page) {
  for (let i = 0; i < 80; i++) {
    const h = await page.$('#userHtmlFrame');
    const f = h && await h.contentFrame();
    if (f) { try { await f.waitForLoadState('load', { timeout: 5000 }); } catch (e) {} return f; }
    await page.waitForTimeout(100);
  }
  throw new Error('iframe do GSL nao apareceu');
}
/* Abre o GSL, entra com e-mail e PIN pela tela e abre a Situacao de Carga na aba pedida. */
async function abrirCarga(s, email, pin, aba) {
  const contexto = await navegador.newContext({ viewport: { width: 1440, height: 1000 } });
  await contexto.addCookies([{ name: 'gas_conta', value: email, url: s.url }]);
  const page = await contexto.newPage();
  const erros = [];
  page.on('pageerror', (e) => erros.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.googleapis|Failed to load resource|ERR_CERT/.test(m.text())) erros.push('console: ' + m.text()); });
  await page.goto(s.url, { waitUntil: 'domcontentloaded' });
  const f = await frame(page);
  await f.waitForSelector('#entrar-email', { timeout: 20000 });
  await f.fill('#entrar-email', email);
  await f.fill('#entrar-pin', pin);
  await f.click('#entrar-botao');
  await f.waitForFunction(() => { const e = document.getElementById('aplicacao'); return e && !e.classList.contains('oculto'); }, null, { timeout: 20000 });
  await f.evaluate((a) => { CG.aba = a; abrir('carga'); }, aba || 'equipe');
  await f.waitForSelector('#cg', { timeout: 20000 });
  await f.waitForFunction(() => window.__cgFb && __cgFb.estado === 'ao-vivo' && Object.keys(__cgFb.prontas).length === 11, null, { timeout: 30000 })
    .catch(async () => { throw new Error('Firebase nao ficou ao vivo para ' + email + ': ' + JSON.stringify(await f.evaluate(() => ({ e: __cgFb.estado, erro: __cgFb.erro, prontas: Object.keys(__cgFb.prontas) })))); });
  await f.evaluate(() => { window.__avisos = []; const original = window.avisar; window.avisar = function (t, e) { __avisos.push((e ? '[erro] ' : '') + t); return original.apply(this, arguments); }; });
  return { contexto, page, f, erros };
}
const avisosDe = (x) => x.f.evaluate(() => window.__avisos.slice(-4).join(' | '));

async function rodar() {
  console.log('Situação de Carga no Firebase (navegador) — Firestore ' + HOST + ', Auth ' + HOST_AUTH + '\n');
  navegador = await playwright.chromium.launch();
  limparEmulador(HOST);
  const s = await criarServidor({ pasta: PASTA, apagarComentarios: 'simples', dono: DONO, agora: new Date(Date.now()).toISOString() });
  s.mundo.opcoes.urlFetch = ponteFirestore([HOST]);
  afirmar(s.chamar(DONO, 'instalar', DONO).ok, 'instalar');
  const ctx = s.contexto(DONO); ctx._porta = true;
  const admin = { email: DONO, perfil: 'ADMIN', permissoes: ctx.permissoesDe('ADMIN') };
  ctx.acaoSalvarUsuario(admin, { email: GERENTE, nome: 'João Lima', perfil: 'GERENTE', turno: '', filiais: '*', papel: 'Gerente' });
  s.contexto(DONO).acaoSalvarUsuario(admin, { email: CONSULTA, nome: 'Carla Dias', perfil: 'CONSULTA', turno: '', filiais: '*', papel: 'Consulta' });
  const eDono = criarPin(s, DONO, '4321'); criarPin(s, GERENTE, '5555'); criarPin(s, CONSULTA, '1357');
  const r = s.chamar(DONO, 'executarAcao', { t: eDono.token, f: eDono.filial.codigo }, 'salvarFonteQuadro', { link: quadroDeTeste(s) });
  afirmar(r.ok && JSON.parse(r.valor).ok !== false, 'quadro');
  configurarFirebase(s.mundo, { firestore: HOST, auth: HOST_AUTH });
  const FILIAL = eDono.filial.codigo;

  let A = null, B = null;
  await cenario('as duas telas entram no Firebase (token do servidor, SDK do projeto) e escutam as 11 tabelas', async () => {
    A = await abrirCarga(s, DONO, '4321', 'equipe');
    B = await abrirCarga(s, GERENTE, '5555', 'equipe');
    const x = await A.f.evaluate(() => ({ origem: __cgFb.origem, cache: __cgFb.cache, selo: (document.getElementById('cg-buf') || {}).textContent, guardado: !!localStorage.getItem('gsl_firebase_sdk') }));
    afirmar(x.origem === 'servidor' && x.cache === 'memória' && /Ao vivo · Firebase/.test(x.selo) && x.guardado, JSON.stringify(x));
    const y = await B.f.evaluate(() => __cgFb.origem);
    afirmar(y === 'servidor', 'origem B ' + y);
  });

  await cenario('arrastar e Salvar num navegador aparece no outro em menos de 1 s (escuta do Firestore, sem perguntar ao servidor)', async () => {
    const zonaG = '.cg-quadro-dep .cg-zona[data-dep="GRANDEZA"][data-papel="SEPARADOR"]';
    await A.f.waitForSelector('.cg-pool .cg-boneco', { timeout: 10000 });
    const k = await A.f.evaluate(() => document.querySelector('.cg-pool .cg-boneco').dataset.k);
    await A.f.dragAndDrop('.cg-pool .cg-boneco[data-k="' + k + '"]', zonaG);
    await A.f.waitForSelector(zonaG + ' .cg-boneco[data-k="' + k + '"]', { timeout: 5000 });
    await A.f.evaluate(() => { window.enviarMedicoes = () => {}; DSP.fila = []; });      // as idas ao servidor ficam na fila do medidor
    // o relogio de B fica pronto ANTES do clique: a espera comeca no mesmo instante
    const visto = B.f.waitForSelector(zonaG + ' .cg-boneco[data-k="' + k + '"]', { timeout: 10000 }).then(() => Date.now());
    const t0 = Date.now();
    await A.f.click('#cg-salvar-edicao');
    const t1 = await visto.catch(async (e) => { throw new Error(e.message.split('\n')[0] + ' — avisos em A: ' + await avisosDe(A) + ' — B: ' + JSON.stringify(await B.f.evaluate(() => [__cgFb.estado, __cgFb.erro, Object.keys(__cgFb.docs.CARGA_EQUIPE || {})]))); });
    const ms = t1 - t0;
    console.log('        (o outro navegador viu em ' + ms + ' ms)');
    afirmar(ms < 1000, 'demorou ' + ms + ' ms');
    const acoes = await A.f.evaluate(() => DSP.fila.filter((x) => x.k === 'run').map((x) => x.x));
    afirmar(!acoes.some((x) => /edicaoEquipeCarga|moverPessoaCarga/.test(x)), 'o Salvar foi ao servidor: ' + acoes.join(','));
    const doc = await B.f.evaluate((kk) => (__cgFb.docs.CARGA_EQUIPE || {})[kk], k);
    afirmar(doc && doc.DEPOSITO === 'GRANDEZA' && doc.ATUALIZADO_POR === DONO && doc.EXCLUIDO === 'NAO', 'doc ' + JSON.stringify(doc));
    afirmar(!(await B.f.$('.cg-pool .cg-boneco[data-k="' + k + '"]')), 'continua nos disponíveis em B');
    // e o servidor (que le o Firestore) concorda
    const t = JSON.parse(s.chamar(DONO, 'carregarTela', { t: eDono.token, f: FILIAL }, 'carga', {}).valor).dados;
    afirmar(t.equipe.some((p) => p.k === k && p.dep === 'GRANDEZA'), 'servidor nao viu');
  });

  await cenario('falta marcada em B tira a pessoa da alocação em A na hora; desfazer volta', async () => {
    const k = await A.f.evaluate(() => CG.dados.equipe[0].k);
    await B.f.evaluate((kk) => cgMarcarFalta(kk, true), k);
    await B.f.click('#cg-salvar-edicao');
    await A.f.waitForFunction((kk) => !CG.dados.equipe.some((p) => p.k === kk) && cgFaltou(kk), k, { timeout: 5000 });
    const d = await A.f.evaluate(() => Object.values(__cgFb.docs.CARGA_PRESENCA || {})[0]);
    afirmar(d && d.STATUS === 'FALTA' && d.ATUALIZADO_POR === GERENTE, JSON.stringify(d));
    await B.f.evaluate((kk) => cgMarcarFalta(kk, false), k);
    await B.f.click('#cg-salvar-edicao');
    await A.f.waitForFunction((kk) => !cgFaltou(kk), k, { timeout: 5000 });
  });

  await cenario('envio do PDF lido no navegador vai direto para o Firestore e aparece na outra tela; o servidor confere (e mescla a sequência)', async () => {
    await A.contexto.route(/cdnjs\.cloudflare\.com/, (rota) => rota.abort());          // o leitor vem do projeto
    await A.f.evaluate(() => { CG.aba = 'cargas'; cgDesenhar(); });
    await A.f.click('.cg-btn-primario');
    await A.f.waitForSelector('#cg-arquivo', { state: 'attached', timeout: 10000 });
    await A.f.setInputFiles('#cg-arquivo', PDF_REAL);
    await A.f.waitForSelector('.cg-previa-ok', { timeout: 60000 });
    await A.f.waitForFunction(() => !document.getElementById('cg-salvar').disabled, null, { timeout: 5000 });
    await A.f.evaluate(() => { DSP.fila = []; });
    const t0 = Date.now();
    await A.f.click('#cg-salvar');
    await A.f.waitForFunction(() => { const t = document.querySelector('.cg-hero-titulo'); return t && t.textContent.indexOf('47 cargas') !== -1; }, null, { timeout: 20000 });
    await B.f.waitForFunction(() => CG.dados.snapshot && CG.dados.snapshot.cargas.length === 47, null, { timeout: 20000 });
    console.log('        (gravado e visto no outro navegador em ' + (Date.now() - t0) + ' ms)');
    const acoes = await A.f.evaluate(() => DSP.fila.filter((x) => x.k === 'run').map((x) => x.x));
    afirmar(!acoes.includes('enviarSituacaoCarga') && acoes.includes('aposEnvioCarga'), 'o envio foi pelo servidor: ' + acoes.join(','));
    const meta = JSON.parse(require('child_process').execFileSync('curl', ['-s', '--noproxy', '*', '-H', 'Authorization: Bearer owner',
      'http://' + HOST + '/v1/projects/demo-gsl/databases/(default)/documents/filiais/' + FILIAL + '/carga/CARGA_SNAPSHOTS']).toString());
    afirmar(meta.fields.ultimo.mapValue.fields.emitido.stringValue === '2026-11-25T08:48:58', 'ultimo ' + JSON.stringify(meta.fields.ultimo));
    const t = JSON.parse(s.chamar(DONO, 'carregarTela', { t: eDono.token, f: FILIAL }, 'carga', {}).valor).dados;
    afirmar(t.snapshot && t.snapshot.cargas.length === 47 && t.snapshot.por, 'servidor lendo o envio da tela');
    // repetido: as regras e a tela recusam
    const rep = await A.f.evaluate(async () => { try { await cgFbEnviar({ emitidoEm: '2026-11-25T08:48:58', depositos: [{ id: 'GRANDEZA' }], cargas: [{ nro: '123456', d: { GRANDEZA: ['1/2', '0/2'] } }] }); return 'gravou'; } catch (e) { return e.message; } });
    afirmar(/já foi enviada/.test(rep), 'repetido: ' + rep);
    // o servidor conferiu o envio feito pela tela (aposEnvioCarga): a faixa verde
    await A.f.waitForSelector('.cg-envio-info.ok', { timeout: 10000 });
  });

  let C = null;
  await cenario('quem só vê (Ver): lê ao vivo e não grava — nem pela tela, nem "na mão" pelo console (as regras recusam)', async () => {
    C = await abrirCarga(s, CONSULTA, '1357', 'equipe');
    const x = await C.f.evaluate(async () => {
      const F = window.GSLFirebase;
      let direto = '';
      try {
        await F.runTransaction(__cgFb.db, async (tx) => {
          tx.set(F.doc(__cgFb.db, 'filiais', __cgFb.filial, 'carga', 'CARGA_EQUIPE', 'linhas', 'C999'), { ID: 'C999' });
        });
        direto = 'gravou';
      } catch (e) { direto = String(e.code || e.message); }
      return { pode: cgFbPodeGravar(), editar: CG.dados.podeEditar, direto, n: Object.keys(__cgFb.docs.CARGA_SNAPSHOTS || {}).length, cargas: CG.dados.snapshot && CG.dados.snapshot.cargas.length };
    });
    afirmar(!x.pode && !x.editar && /permission-denied/.test(x.direto) && x.n === 1 && x.cargas === 47, JSON.stringify(x));
  });

  await cenario('outra filial: o token só tem as filiais da pessoa — ler XYZ é recusado', async () => {
    const x = await C.f.evaluate(async () => {
      const F = window.GSLFirebase;
      try { await F.getDocs(F.collection(__cgFb.db, 'filiais', 'XYZ', 'carga', 'CARGA_EQUIPE', 'linhas')); return 'leu'; }
      catch (e) { return String(e.code || e.message); }
    });
    afirmar(/permission-denied/.test(x), x);
  });

  await cenario('sair do GSL sai do Firebase (e a escuta para)', async () => {
    await A.f.evaluate(() => sair());
    await A.f.waitForFunction(() => __cgFb.estado === 'desligado' && !__cgFb.app && !__cgFb.parar.length, null, { timeout: 5000 });
  });

  await cenario('sem erros no console das telas', async () => {
    [A, B, C].forEach((x, i) => afirmar(!x || !x.erros.length, 'tela ' + i + ': ' + (x ? x.erros.join(' | ') : '')));
  });

  await navegador.close();
  await s.fechar();
  const ok = resultados.filter(Boolean).length;
  console.log('\n' + ok + '/' + resultados.length + ' cenários ok');
  process.exit(ok === resultados.length ? 0 : 1);
}
rodar().catch((e) => { console.error(e); process.exit(1); });
