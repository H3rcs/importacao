#!/usr/bin/env node
/*
 * AS CONTAS DA TELA = AS CONTAS DO SERVIDOR (Situacao de Carga no Firebase, 09/12).
 *
 *   node testes/carga-cliente.test.js        (da pasta firebase; nao precisa do emulador)
 *
 * Com o Firebase, a tela grava o envio do PDF direto no Firestore: as contas que o servidor fazia
 * (conferir cada carga, a assinatura, o acompanhamento entre envios e o resumo por deposito) foram
 * copiadas para o Carga.html (cgFb*). Este teste roda as duas versoes — o Carga.gs no emulador do Apps
 * Script e o bloco da tela num contexto separado — com os mesmos envios (sinteticos, com X, -, a/b,
 * cargas de 24 h, repetidas, invalidas, deposito novo) e confere que dao exatamente o mesmo resultado.
 * Tambem confere o miolo do mover/falta da tela (validacao, DESDE mantido, uma linha por pessoa).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const RAIZ = path.join(__dirname, '..', '..');
const PASTA = path.join(RAIZ, 'GSL');
const { Mundo, novaExecucao } = require(path.join(RAIZ, 'testes', 'emulador', 'gas.js'));
const { blocosDe } = require(path.join(RAIZ, 'ferramentas', 'montar-local.js'));

const resultados = [];
function afirmar(cond, msg) { if (!cond) throw new Error('FALHOU: ' + msg); }
async function caso(nome, fn) {
  try { await fn(); resultados.push(true); console.log('  ok   ' + nome); }
  catch (e) { resultados.push(false); console.log('  FALHA ' + nome + '\n        ' + String(e.stack || e.message).split('\n').slice(0, 4).join('\n        ')); }
}

/* O bloco principal do Carga.html num contexto com o minimo do App.html (a tela de verdade roda no navegador). */
function tela() {
  const scripts = blocosDe(fs.readFileSync(path.join(PASTA, 'Carga.html'), 'utf8'), 'Carga').filter((b) => b.tipo === 'script');
  const nada = () => undefined;
  const ctx = vm.createContext({
    console, crypto: globalThis.crypto, TextEncoder, performance, setTimeout, clearTimeout, setInterval, clearInterval,
    window: { addEventListener: nada }, document: { documentElement: { classList: { add: nada, remove: nada, toggle: nada } }, addEventListener: nada },
    lerLocal: () => null, gravarLocal: nada, el: () => null, esc: (t) => String(t), jsArg: (t) => JSON.stringify(t), avisar: nada, MODO_LOCAL: false,
    CANAL_BARRADO: false, paginaAtual: 'carga', esquecerTela: nada, medirEvento: nada, localStorage: { getItem: () => null, setItem: nada, removeItem: nada }
  });
  ctx.window = ctx; ctx.globalThis = ctx;
  ctx.window.addEventListener = nada;
  scripts.forEach((b) => vm.runInContext(b.conteudo, ctx, { filename: 'Carga.html' }));
  return ctx;
}

/* O Carga.gs no emulador do Apps Script. */
function servidor() {
  const m = new Mundo({ dono: 'dono@bartofil.com.br', agora: '2026-11-25T18:00:00-03:00' });
  const c = novaExecucao(m, PASTA, { contaGoogle: 'dono@bartofil.com.br' }, { apagarComentarios: 'nenhum' });
  c._porta = true;
  return c;
}

const DEPS = ['GRANDEZA', 'MIUDEZA', 'BLOCADO', 'PESAVEIS', 'NOBRE', 'NOBRE_GRANDEZA'];
const VALORES = ['X', '-', '0/5', '4/9', '42/45', '2/3', '0/47', '1/2', '5/5', ' 3 / 8 ', '9/4', 'abc', '', '–', 'ok'];
function envioSintetico(semente, n, extra) {
  let x = semente;
  const sorte = () => { x = (x * 1103515245 + 12345) % 2147483648; return x; };
  const cargas = [];
  for (let i = 0; i < n; i++) {
    const d = {};
    DEPS.concat(extra || []).forEach((id) => { d[id] = [VALORES[sorte() % VALORES.length], VALORES[sorte() % VALORES.length]]; });
    cargas.push({ nro: i === 3 ? 'abc' : String(762480 + (i === 7 ? 0 : i)), nome: 'CARGA  ' + i + '\u0007 NOME', veiculo: ['MEDIO', 'VUC 2700', ''][i % 3], box: String(1 + i % 26) + (i % 5 ? '' : '!'), h24: i % 4 === 1, d: d });
  }
  return cargas;
}
const limpo = (o) => JSON.parse(JSON.stringify(o));

async function principal() {
  console.log('Contas da tela (Firebase) = contas do servidor (Carga.gs)');
  const T = tela(), S = servidor();
  const depsServidor = vm.runInContext('CG_DEPOSITOS', S);
  vm.runInContext('CG.dados = ' + JSON.stringify({ depositos: DEPS.map((id) => ({ id, nome: depsServidor.find((d) => d.id === id).nome, andares: depsServidor.find((d) => d.id === id).andares || 0 })),
    equipe: [], flowrack: { ruas: [6, 6, 8, 8] }, turnos: [], voce: { email: 'maria@bartofil.com.br', nome: 'Maria' } }), T);

  await caso('depósitos do envio: os conhecidos pelo id, um depósito novo com o nome dele, repetidos fora', () => {
    [[DEPS.map((id) => ({ id }))], [['Grandeza', 'MIUDEZA', 'Nobre Grandeza', 'Pesáveis', 'Frios', 'grandeza']], [[]]].forEach(([l]) => {
      afirmar(JSON.stringify(limpo(T.cgFbDepositosDoEnvio(l))) === JSON.stringify(limpo(S.cgDepositosDoEnvio_(l))), JSON.stringify(l));
    });
  });

  await caso('cargas do envio: células (X, -, a/b com espaço, a > b, texto), número inválido, repetida, nome com controle, box — igual ao servidor', () => {
    for (let semente = 1; semente <= 30; semente++) {
      const deps = S.cgDepositosDoEnvio_(DEPS.map((id) => ({ id })).concat(semente % 3 ? [] : [{ id: 'FRIOS', nome: 'Frios' }]));
      const lista = envioSintetico(semente, 25, semente % 3 ? [] : ['FRIOS']);
      const a = limpo(T.cgFbCargasDoEnvio(lista, deps)), b = limpo(S.cgCargasDoEnvio_(lista, deps));
      afirmar(JSON.stringify(a) === JSON.stringify(b), 'semente ' + semente + '\n tela ' + JSON.stringify(a).slice(0, 300) + '\n serv ' + JSON.stringify(b).slice(0, 300));
    }
    const erroT = (() => { try { T.cgFbCargasDoEnvio([], []); } catch (e) { return e.message; } })();
    const erroS = (() => { try { S.cgCargasDoEnvio_([], []); } catch (e) { return e.message; } })();
    afirmar(erroT === erroS, erroT + ' / ' + erroS);
  });

  await caso('assinatura (SHA-256) igual à do servidor', async () => {
    const deps = S.cgDepositosDoEnvio_(DEPS.map((id) => ({ id })));
    for (let semente = 1; semente <= 5; semente++) {
      const c = S.cgCargasDoEnvio_(envioSintetico(semente, 20), deps).cargas;
      const a = await T.cgFbAssinatura('2026-11-25T08:48:58', limpo(c)), b = S.cgAssinatura_('2026-11-25T08:48:58', c);
      afirmar(a === b && /^[0-9a-f]{32}$/.test(a), a + ' / ' + b);
    }
  });

  await caso('acompanhamento entre envios (pv, um, tb, "desde") e resumo por depósito (com a média das células X) — iguais em 3 envios seguidos', () => {
    const deps = S.cgDepositosDoEnvio_(DEPS.map((id) => ({ id })));
    let antT = [], antS = [], minAnt = 0;
    ['2026-11-25T08:00:00', '2026-11-25T09:30:00', '2026-11-25T12:10:00'].forEach((em, k) => {
      const lista = envioSintetico(40 + k, 30);
      const cT = limpo(T.cgFbCargasDoEnvio(lista, deps).cargas), cS = S.cgCargasDoEnvio_(lista, deps).cargas;
      const min = S.cgMin_(em);
      afirmar(T.cgFbMin(em) === min, 'minutos');
      const aT = limpo(T.cgFbAcompanhar(cT, antT, deps, min, minAnt)), aS = limpo(S.cgAcompanhar_(cS, antS, deps, min, minAnt));
      afirmar(JSON.stringify(aT) === JSON.stringify(aS), em + ' acompanhar\n' + JSON.stringify(aT).slice(0, 300) + '\n' + JSON.stringify(aS).slice(0, 300));
      afirmar(JSON.stringify(limpo(cT)) === JSON.stringify(limpo(cS)), em + ' cargas acompanhadas');
      const rT = limpo(T.cgFbResumo(cT, deps)), rS = limpo(S.cgResumo_(cS, deps));
      afirmar(JSON.stringify(rT) === JSON.stringify(rS), em + ' resumo\n' + JSON.stringify(rT).slice(0, 300) + '\n' + JSON.stringify(rS).slice(0, 300));
      antT = cT; antS = cS; minAnt = min;
    });
  });

  await caso('mover na tela: depósito, papel, andar e rua conferidos como no servidor; mesmo lugar não grava; DESDE fica ao trocar só a rua; falta impede', () => {
    const pessoa = { k: 'C101', nome: 'ana souza', funcao: 'SEPARADOR', equipe: '2° TURNO' };
    const st = { eq: null, falta: null };
    afirmar(T.cgFbMoverNoEstado(st, pessoa, { dep: 'NOBRE', papel: 'SEPARADOR', andar: 2, rua: 3 }, 'maria@bartofil.com.br') === true, 'mover');
    afirmar(st.eq.ID === 'C101' && st.eq.PESSOA === 'C101' && st.eq.DEPOSITO === 'NOBRE' && st.eq.ANDAR === '2' && st.eq.RUA === '3' && st.eq.EXCLUIDO === 'NAO' && typeof st.eq._ord === 'number', JSON.stringify(st.eq));
    const desde = st.eq.DESDE;
    afirmar(T.cgFbMoverNoEstado(st, pessoa, { dep: 'NOBRE', papel: 'SEPARADOR', andar: 2, rua: 3 }, 'maria@bartofil.com.br') === false, 'mesmo lugar');
    st.eq.DESDE = '2026-11-25T06:00:00';
    T.cgFbMoverNoEstado(st, pessoa, { dep: 'NOBRE', papel: 'SEPARADOR', andar: 3, rua: '' }, 'maria@bartofil.com.br');
    afirmar(st.eq.DESDE === '2026-11-25T06:00:00' && desde, 'DESDE ' + st.eq.DESDE);
    const erros = [{ dep: 'XYZ', papel: 'SEPARADOR' }, { dep: 'GRANDEZA', papel: 'GERENTE' }, { dep: 'NOBRE', papel: 'SEPARADOR', andar: 5 }, { dep: 'NOBRE', papel: 'SEPARADOR', andar: 1, rua: 9 }]
      .map((d) => { try { T.cgFbMoverNoEstado({ eq: null, falta: null }, pessoa, d, 'x'); return ''; } catch (e) { return e.message; } });
    afirmar(/Depósito desconhecido/.test(erros[0]) && /separador ou conferente/.test(erros[1]) && /andar do flowrack/.test(erros[2]) && /8 ruas: escolha de 1 a 8|6 ruas/.test(erros[3]), JSON.stringify(erros));
    const comFalta = { eq: null, falta: { STATUS: 'FALTA', EXCLUIDO: 'NAO', POR_NOME: 'Joana' } };
    afirmar(/marcado como falta/.test((() => { try { T.cgFbMoverNoEstado(comFalta, pessoa, { dep: 'GRANDEZA', papel: 'SEPARADOR' }, 'x'); return ''; } catch (e) { return e.message; } })()), 'falta');
    afirmar(T.cgFbMoverNoEstado(st, pessoa, null, 'maria@bartofil.com.br') === true && st.eq.EXCLUIDO === 'SIM', 'voltar aos disponíveis');
  });

  await caso('falta na tela: marcar tira da alocação; marcar de novo não duplica; desfazer = exclusão lógica', () => {
    const pessoa = { k: 'C102', nome: 'bruno', equipe: '2° TURNO' };
    const st = { idFalta: 'X', eq: { PESSOA: 'C102', DEPOSITO: 'GRANDEZA', EXCLUIDO: 'NAO' }, falta: null };
    const m1 = T.cgFbFaltaNoEstado(st, pessoa, true, 'maria@bartofil.com.br');
    afirmar(m1.falta && m1.eq && st.falta.STATUS === 'FALTA' && st.eq.EXCLUIDO === 'SIM' && /^\d{4}-\d{2}-\d{2}$/.test(st.falta.DATA), JSON.stringify(st));
    const m2 = T.cgFbFaltaNoEstado(st, pessoa, true, 'maria@bartofil.com.br');
    afirmar(!m2.falta && !m2.eq, 'de novo');
    const m3 = T.cgFbFaltaNoEstado(st, pessoa, false, 'maria@bartofil.com.br');
    afirmar(m3.falta && st.falta.EXCLUIDO === 'SIM', 'desfazer');
  });

  const ok = resultados.filter(Boolean).length;
  console.log('\n' + ok + '/' + resultados.length + ' casos ok');
  process.exit(ok === resultados.length ? 0 : 1);
}
principal().catch((e) => { console.error(e); process.exit(1); });
