#!/usr/bin/env node
/*
 * REGRAS DO FIRESTORE (firebase/firestore.rules) no emulador — @firebase/rules-unit-testing.
 *
 *   cd firebase && npm test          (sobe o emulador, roda este arquivo e o carga-cliente.test.js)
 *   ou, com o emulador ja no ar:     FIRESTORE_EMULATOR_HOST=127.0.0.1:8088 node testes/regras.test.js
 *
 * Confere a matriz do GSL no Firebase: sem token do GSL nada; Ver le e nao grava; Ver e editar grava so o
 * que a tela grava, com cada campo conferido e o documento da tabela junto; outra filial nada; apagar nunca;
 * o envio do PDF so se for mais novo que o ultimo (repetido e mais velho sao recusados); os pedacos das
 * cargas so junto com o envio; as tabelas do servidor (sequencia, boxes...) a tela nao grava.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, getDoc, getDocs, collection, setDoc, deleteDoc, writeBatch, serverTimestamp, increment, setLogLevel } = require('firebase/firestore');
setLogLevel('silent');   // as recusas esperadas nao enchem a saida

const [HOST, PORTA] = String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8088').split(':');
const resultados = [];
async function caso(nome, fn) {
  try { await fn(); resultados.push(true); console.log('  ok   ' + nome); }
  catch (e) { resultados.push(false); console.log('  FALHA ' + nome + '\n        ' + String((e && e.message) || e).split('\n').join('\n        ')); }
}

const AGORA = '08/12/2026 10:00:00';
function linhaEquipe(k, extra, quem) {
  return Object.assign({ ID: k, PESSOA: k, NOME: 'Ana Souza', FUNCAO: 'SEPARADOR', EQUIPE: '1° TURNO', DEPOSITO: 'GRANDEZA', PAPEL: 'SEPARADOR',
    ANDAR: '', DESDE: '2026-12-08T10:00:00', RUA: '', CRIADO_EM: AGORA, CRIADO_POR: quem, ATUALIZADO_EM: AGORA, ATUALIZADO_POR: quem, EXCLUIDO: 'NAO', _ord: 1765000000000000 }, extra || {});
}
function meta(quem, extra) { return Object.assign({ g: increment(1), em: serverTimestamp(), por: quem }, extra || {}); }

async function principal() {
  const env = await initializeTestEnvironment({
    projectId: 'demo-gsl',
    firestore: { host: HOST, port: Number(PORTA), rules: fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8') }
  });
  await env.clearFirestore();
  // A semente (sem regras): as tabelas e um equipamento de cada filial
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const f of ['SSA', 'FSA']) {
      for (const t of ['CARGA_EQUIPE', 'CARGA_PRESENCA', 'CARGA_EQUIPAMENTOS', 'CARGA_SNAPSHOTS', 'CARGA_SEQUENCIA']) {
        await setDoc(doc(db, 'filiais', f, 'carga', t), { g: 1, em: new Date(), por: 'servidor' });
      }
      await setDoc(doc(db, 'filiais', f, 'carga', 'CARGA_EQUIPAMENTOS', 'linhas', 'CAR-PAL-1'), { ID: 'CAR-PAL-1', TIPO: 'PALETEIRA', DEPOSITO: '', NUMERO: '1', ESTADO: 'LIVRE', OBSERVACAO: '',
        CRIADO_EM: AGORA, CRIADO_POR: 'servidor', ATUALIZADO_EM: AGORA, ATUALIZADO_POR: 'servidor', EXCLUIDO: 'NAO', _ord: 1 });
      await setDoc(doc(db, 'filiais', f, 'carga', 'CARGA_EQUIPAMENTOS', 'linhas', 'CAR-CAR-1'), { ID: 'CAR-CAR-1', TIPO: 'CARRINHO', DEPOSITO: 'MIUDEZA', NUMERO: '1', ESTADO: 'LIVRE', OBSERVACAO: '',
        CRIADO_EM: AGORA, CRIADO_POR: 'servidor', ATUALIZADO_EM: AGORA, ATUALIZADO_POR: 'servidor', EXCLUIDO: 'NAO', _ord: 2 });
      await setDoc(doc(db, 'filiais', f, 'carga', 'CARGA_SEQUENCIA', 'linhas', 'CAR-SEQ-1'), { ID: 'CAR-SEQ-1', CARGA: '762480', POSICAO: '1', EXCLUIDO: 'NAO', _ord: 3 });
    }
  });

  const EDITOR = 'maria.souza@bartofil.com.br', LEITOR = 'carla.dias@bartofil.com.br';
  const editor = env.authenticatedContext('gEDITOR', { gsl: 1, email: EDITOR, pf: 'COORDENADOR', nv: { SSA: { carga: 2 }, FSA: { carga: 1 } } }).firestore();
  const leitor = env.authenticatedContext('gLEITOR', { gsl: 1, email: LEITOR, pf: 'CONSULTA', nv: { SSA: { carga: 1 } } }).firestore();
  const oculto = env.authenticatedContext('gOCULTO', { gsl: 1, email: 'x@bartofil.com.br', nv: { SSA: { carga: 0 } } }).firestore();
  const semGsl = env.authenticatedContext('gOUTRO', { email: EDITOR, nv: { SSA: { carga: 2 } } }).firestore();
  const anonimo = env.unauthenticatedContext().firestore();
  const linhas = (db, f, t) => collection(db, 'filiais', f, 'carga', t, 'linhas');
  const ref = (db, f, t, id) => (id === undefined ? doc(db, 'filiais', f, 'carga', t) : doc(db, 'filiais', f, 'carga', t, 'linhas', id));
  const moverEm = (db, f, k, extra, quem) => {
    const b = writeBatch(db);
    b.set(ref(db, f, 'CARGA_EQUIPE', k), linhaEquipe(k, extra, quem || EDITOR));
    b.set(ref(db, f, 'CARGA_EQUIPE'), meta(quem || EDITOR), { merge: true });
    return b.commit();
  };

  console.log('Regras do Firestore (GSL, Situação de Carga)');
  await caso('sem entrar no GSL (anônimo, ou token sem a claim gsl) não lê nada', async () => {
    await assertFails(getDocs(linhas(anonimo, 'SSA', 'CARGA_EQUIPE')));
    await assertFails(getDocs(linhas(semGsl, 'SSA', 'CARGA_EQUIPE')));
    await assertFails(getDoc(ref(anonimo, 'SSA', 'CARGA_EQUIPE')));
  });
  await caso('Oculto na Situação de Carga não lê; Ver lê as 11 tabelas da filial dele', async () => {
    await assertFails(getDocs(linhas(oculto, 'SSA', 'CARGA_EQUIPE')));
    await assertSucceeds(getDocs(linhas(leitor, 'SSA', 'CARGA_EQUIPE')));
    await assertSucceeds(getDocs(linhas(leitor, 'SSA', 'CARGA_SEQUENCIA')));
    await assertSucceeds(getDoc(ref(leitor, 'SSA', 'CARGA_SNAPSHOTS')));
  });
  await caso('outra filial: quem só tem SSA não lê FSA; Ver em FSA não grava em FSA', async () => {
    await assertFails(getDocs(linhas(leitor, 'FSA', 'CARGA_EQUIPE')));
    await assertSucceeds(getDocs(linhas(editor, 'FSA', 'CARGA_EQUIPE')));
    await assertFails(moverEm(editor, 'FSA', 'C100'));
  });
  await caso('Ver não grava (nem a linha, nem o documento da tabela)', async () => {
    await assertFails(moverEm(leitor, 'SSA', 'C100', {}, LEITOR));
    await assertFails(setDoc(ref(leitor, 'SSA', 'CARGA_EQUIPE'), meta(LEITOR), { merge: true }));
  });
  await caso('Ver e editar grava a pessoa (linha + documento da tabela na mesma gravação)', async () => {
    await assertSucceeds(moverEm(editor, 'SSA', 'C100'));
    await assertSucceeds(moverEm(editor, 'SSA', 'C100', { DEPOSITO: 'NOBRE', ANDAR: '2', RUA: '3' }));
    await assertSucceeds(moverEm(editor, 'SSA', 'C100', { EXCLUIDO: 'SIM' }));
  });
  await caso('a linha sozinha (sem subir o documento da tabela) é recusada', async () => {
    await assertFails(setDoc(ref(editor, 'SSA', 'CARGA_EQUIPE', 'C101'), linhaEquipe('C101', {}, EDITOR)));
  });
  await caso('campos conferidos: depósito, papel, andar, rua, id = pessoa, quem gravou, colunas a mais, nome vazio', async () => {
    await assertFails(moverEm(editor, 'SSA', 'C102', { DEPOSITO: 'QUALQUER' }));
    await assertFails(moverEm(editor, 'SSA', 'C102', { PAPEL: 'GERENTE' }));
    await assertFails(moverEm(editor, 'SSA', 'C102', { ANDAR: '5' }));
    await assertFails(moverEm(editor, 'SSA', 'C102', { RUA: 'abc' }));
    await assertFails(moverEm(editor, 'SSA', 'C102', { PESSOA: 'C999' }));
    await assertFails(moverEm(editor, 'SSA', 'C102', { ATUALIZADO_POR: 'outro@bartofil.com.br' }));
    await assertFails(moverEm(editor, 'SSA', 'C102', { PERFIL: 'ADMIN' }));
    await assertFails(moverEm(editor, 'SSA', 'C102', { NOME: '' }));
    await assertFails(moverEm(editor, 'SSA', 'X102'));
    await assertSucceeds(moverEm(editor, 'SSA', 'C102'));
  });
  await caso('apagar nunca (exclusão lógica)', async () => {
    await assertFails(deleteDoc(ref(editor, 'SSA', 'CARGA_EQUIPE', 'C102')));
    await assertFails(deleteDoc(ref(editor, 'SSA', 'CARGA_EQUIPE')));
  });
  await caso('o documento da tabela: g sobe exatamente 1, em = hora do servidor, por = quem grava', async () => {
    const b = writeBatch(editor);
    b.set(ref(editor, 'SSA', 'CARGA_EQUIPE', 'C103'), linhaEquipe('C103', {}, EDITOR));
    b.set(ref(editor, 'SSA', 'CARGA_EQUIPE'), { g: increment(2), em: serverTimestamp(), por: EDITOR }, { merge: true });
    await assertFails(b.commit());
    await assertFails(setDoc(ref(editor, 'SSA', 'CARGA_EQUIPE'), { g: increment(1), em: new Date(2020, 1, 1), por: EDITOR }, { merge: true }));
    await assertFails(setDoc(ref(editor, 'SSA', 'CARGA_EQUIPE'), { g: increment(1), em: serverTimestamp(), por: 'outro@bartofil.com.br' }, { merge: true }));
    await assertFails(setDoc(ref(editor, 'SSA', 'CARGA_EQUIPE'), meta(EDITOR, { ultimo: { id: 'X', emitido: '2030-01-01T00:00:00', assinatura: '' } }), { merge: true }));
  });
  await caso('as tabelas do servidor (sequência, boxes, carregamento...) a tela não grava', async () => {
    const b = writeBatch(editor);
    b.update(ref(editor, 'SSA', 'CARGA_SEQUENCIA', 'CAR-SEQ-1'), { POSICAO: '9' });
    b.set(ref(editor, 'SSA', 'CARGA_SEQUENCIA'), meta(EDITOR), { merge: true });
    await assertFails(b.commit());
    await assertFails(setDoc(ref(editor, 'SSA', 'CARGA_BOXES', 'B1'), { ID: 'B1', NUMERO: '1', ESTADO: 'BLOQUEADO' }));
  });

  const falta = (db, k, extra, quem) => {
    const b = writeBatch(db);
    const id = '2026-12-08_' + k;
    b.set(ref(db, 'SSA', 'CARGA_PRESENCA', (extra && extra.ID) || id), Object.assign({ ID: id, DATA: '2026-12-08', PESSOA: k, NOME: 'Ana Souza', EQUIPE: '1° TURNO', STATUS: 'FALTA',
      OBSERVACAO: '', POR_NOME: 'Maria', CRIADO_EM: AGORA, CRIADO_POR: quem || EDITOR, ATUALIZADO_EM: AGORA, ATUALIZADO_POR: quem || EDITOR, EXCLUIDO: 'NAO', _ord: 5 }, extra || {}));
    b.set(ref(db, 'SSA', 'CARGA_PRESENCA'), meta(quem || EDITOR), { merge: true });
    return b.commit();
  };
  await caso('falta: o id é DATA_PESSOA; só STATUS FALTA; Ver não marca', async () => {
    await assertSucceeds(falta(editor, 'C200'));
    await assertSucceeds(falta(editor, 'C200', { EXCLUIDO: 'SIM' }));
    await assertFails(falta(editor, 'C201', { ID: 'OUTRO' }));
    await assertFails(falta(editor, 'C202', { STATUS: 'PRESENTE' }));
    await assertFails(falta(editor, 'C203', { DATA: '08/12/2026' }));
    await assertFails(falta(leitor, 'C204', {}, LEITOR));
  });

  const equip = (db, id, campos, quem) => {
    const b = writeBatch(db);
    b.update(ref(db, 'SSA', 'CARGA_EQUIPAMENTOS', id), Object.assign({ ATUALIZADO_EM: AGORA, ATUALIZADO_POR: quem || EDITOR }, campos));
    b.set(ref(db, 'SSA', 'CARGA_EQUIPAMENTOS'), meta(quem || EDITOR), { merge: true });
    return b.commit();
  };
  await caso('equipamento: só o estado (livre, manutenção) de um que existe; paleteira não vai para "em uso" à mão; tipo e número não mudam', async () => {
    await assertSucceeds(equip(editor, 'CAR-PAL-1', { ESTADO: 'MANUTENCAO', OBSERVACAO: 'roda quebrada' }));
    await assertSucceeds(equip(editor, 'CAR-CAR-1', { ESTADO: 'USO' }));
    await assertFails(equip(editor, 'CAR-PAL-1', { ESTADO: 'USO' }));
    await assertFails(equip(editor, 'CAR-PAL-1', { NUMERO: '99' }));
    await assertFails(equip(editor, 'CAR-PAL-1', { ESTADO: 'QUEBRADA' }));
    await assertFails(equip(leitor, 'CAR-PAL-1', { ESTADO: 'LIVRE' }, LEITOR));
    const b = writeBatch(editor);
    b.set(ref(editor, 'SSA', 'CARGA_EQUIPAMENTOS', 'NOVO'), { ID: 'NOVO', TIPO: 'PALETEIRA', NUMERO: '50', ESTADO: 'LIVRE' });
    b.set(ref(editor, 'SSA', 'CARGA_EQUIPAMENTOS'), meta(EDITOR), { merge: true });
    await assertFails(b.commit());
  });

  const envio = (db, id, emitido, opcoes) => {
    opcoes = opcoes || {};
    const quem = opcoes.quem || EDITOR;
    const assinatura = opcoes.assinatura || ('a'.repeat(31) + String(id.length % 10));
    const b = writeBatch(db);
    b.set(ref(db, 'SSA', 'CARGA_SNAPSHOTS', id), Object.assign({ ID: id, EMITIDO_EM: emitido, ENVIADO_EM: '2026-12-08T10:05:00', ENVIADO_POR: quem, ENVIADO_NOME: 'Maria',
      ARQUIVO: 'situacao.pdf', PAGINAS: '2', TOTAL_CARGAS: '1', NAO_LIDAS: '0', ASSINATURA: assinatura, DEPOSITOS: '[]', RESUMO: '{}',
      CARGAS: 'FB:' + (opcoes.nPartes || 1), CARGAS_2: '', CARGAS_3: '', CRIADO_EM: AGORA, CRIADO_POR: quem, ATUALIZADO_EM: AGORA, ATUALIZADO_POR: quem, EXCLUIDO: 'NAO', _ord: 9 }, opcoes.extra || {}));
    for (let i = 0; i < (opcoes.partes === undefined ? 1 : opcoes.partes); i++) {
      b.set(doc(db, 'filiais', 'SSA', 'carga', 'CARGA_SNAPSHOTS', 'linhas', id, 'partes', String(i)), { t: '[]' });
    }
    if (!opcoes.semMeta) b.set(ref(db, 'SSA', 'CARGA_SNAPSHOTS'), meta(quem, { ultimo: { id: opcoes.ultimoId || id, emitido: emitido, assinatura: assinatura } }), { merge: true });
    return b.commit();
  };
  await caso('envio do PDF: o primeiro e um mais novo passam; repetido e mais velho são recusados', async () => {
    await assertSucceeds(envio(editor, 'CAR-ENV-1', '2026-12-08T08:00:00'));
    await assertFails(envio(editor, 'CAR-ENV-2', '2026-12-08T08:00:00'));
    await assertFails(envio(editor, 'CAR-ENV-3', '2026-12-08T07:59:59'));
    await assertSucceeds(envio(editor, 'CAR-ENV-4', '2026-12-08T09:30:00'));
  });
  await caso('envio do PDF: sem apontar o último para ele, por outra pessoa, sem as cargas em pedaços, ou por quem só vê — recusado', async () => {
    await assertFails(envio(editor, 'CAR-ENV-5', '2026-12-08T10:00:00', { semMeta: true }));
    await assertFails(envio(editor, 'CAR-ENV-6', '2026-12-08T10:00:00', { ultimoId: 'CAR-ENV-4' }));
    await assertFails(envio(editor, 'CAR-ENV-7', '2026-12-08T10:00:00', { extra: { ENVIADO_POR: 'outro@bartofil.com.br' } }));
    await assertFails(envio(editor, 'CAR-ENV-8', '2026-12-08T10:00:00', { extra: { CARGAS: '[{"n":"1"}]' } }));
    await assertFails(envio(editor, 'CAR-ENV-9', '2026-12-08T10:00:00', { partes: 2, nPartes: 1 }));
    await assertFails(envio(leitor, 'CAR-ENV-10', '2026-12-08T10:00:00', { quem: LEITOR }));
    await assertFails(envio(editor, 'CAR-ENV-11', '2026-12-08T10:00:00', { extra: { EMITIDO_EM: '08/12/2026 10:00' } }));
  });
  await caso('envio já gravado não muda e os pedaços não são regravados', async () => {
    const b = writeBatch(editor);
    b.update(ref(editor, 'SSA', 'CARGA_SNAPSHOTS', 'CAR-ENV-4'), { TOTAL_CARGAS: '999', ATUALIZADO_POR: EDITOR });
    b.set(ref(editor, 'SSA', 'CARGA_SNAPSHOTS'), meta(EDITOR), { merge: true });
    await assertFails(b.commit());
    await assertFails(setDoc(doc(editor, 'filiais', 'SSA', 'carga', 'CARGA_SNAPSHOTS', 'linhas', 'CAR-ENV-4', 'partes', '0'), { t: 'x' }));
    await assertSucceeds(getDoc(doc(leitor, 'filiais', 'SSA', 'carga', 'CARGA_SNAPSHOTS', 'linhas', 'CAR-ENV-4', 'partes', '0')));
  });
  await caso('o resto do banco (outros módulos) fica fechado', async () => {
    await assertFails(getDoc(doc(editor, 'filiais', 'SSA')));
    await assertFails(setDoc(doc(editor, 'qualquer', 'coisa'), { a: 1 }));
  });

  await env.cleanup();
  const ok = resultados.filter(Boolean).length;
  console.log('\n' + ok + '/' + resultados.length + ' casos ok');
  process.exit(ok === resultados.length ? 0 : 1);
}
principal().catch((e) => { console.error(e); process.exit(1); });
