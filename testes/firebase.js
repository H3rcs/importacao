#!/usr/bin/env node
/*
 * SITUACAO DE CARGA NO FIREBASE — o servidor (Firebase.gs + Banco.gs + Carga.gs) contra o emulador do Firestore.
 *
 *   node testes/firebase.js [pasta-do-GSL]
 *
 * Precisa do Firebase Local Emulator Suite (cd firebase && npm install; Java). Sem FIRESTORE_EMULATOR_HOST, este
 * arquivo sobe o emulador sozinho (firebase emulators:exec, projeto demo-gsl) e roda dentro dele.
 *
 * Confere: a chave desligada (nada muda), a migracao (simulacao, de verdade, de novo = igual, ligar), a tela
 * igual antes e depois, as gravacoes do servidor no Firestore (com a condicao "o documento ainda e o que eu li"),
 * o envio do PDF pelo servidor (pedacos), desfazer envio, o token personalizado (RS256, uid estavel, niveis por
 * filial), a geracao, a copia de volta na planilha (exportar) e o depois do envio feito pela tela (aposEnvioCarga).
 */
'use strict';
process.env.TZ = 'America/Bahia';
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const PASTA = path.resolve(process.argv[2] || path.join(__dirname, '..', 'GSL'));
const PASTA_FB = path.join(__dirname, '..', 'firebase');

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  const r = spawnSync('npx', ['firebase', 'emulators:exec', '--only', 'firestore,auth', '--project', 'demo-gsl',
    JSON.stringify(process.execPath) + ' ' + JSON.stringify(__filename) + ' ' + JSON.stringify(PASTA)], { cwd: PASTA_FB, stdio: ['ignore', 'pipe', 'inherit'] });
  const saida = String(r.stdout || '');
  // so a saida do teste (o firebase-tools fala muito)
  process.stdout.write(saida.split('\n').filter((l) => !/^(i |✔ |⚠ )/.test(l.trim())).join('\n') + '\n');
  process.exit(r.status === null ? 1 : r.status);
}

const { Mundo, novaExecucao, chamarPeloNavegador } = require('./emulador/gas.js');
const { ponteFirestore, configurarFirebase, lerJwt, limparEmulador } = require('./emulador/firestore.js');
const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const OP = { apagarComentarios: 'nenhum' };
const DONO = 'dono@bartofil.com.br';
const COORD = 'maria.souza@bartofil.com.br';
const CONSULTA = 'carla.dias@bartofil.com.br';
const AGORA = '2026-11-25T18:00:00-03:00';
const resultados = [];
function afirmar(cond, msg) { if (!cond) throw new Error('FALHOU: ' + msg); }
async function caso(nome, fn) {
  try { await fn(); resultados.push(true); console.log('  ok   ' + nome); }
  catch (e) { resultados.push(false); console.log('  FALHA ' + nome + '\n        ' + String(e.stack || e.message).split('\n').slice(0, 4).join('\n        ')); }
}
function ctx(m, conta) { const c = novaExecucao(m, PASTA, { contaGoogle: conta || DONO }, OP); c._porta = true; return c; }
function chamar(m, conta, fn, ...args) { return chamarPeloNavegador(m, PASTA, { contaGoogle: conta }, fn, args, OP); }
function codigoDoEmail(m, email) {
  const x = m.emails.filter((e) => e.to === email && /código de primeiro acesso/i.test(e.subject)).pop();
  return x ? (x.subject.match(/(\d{6})\s*$/) || [])[1] : '';
}
function entrar(m, email, pin) {
  let r = JSON.parse(chamar(m, email, 'entrar', email, pin, '', '', '').valor);
  if (r.pedirCodigo) r = JSON.parse(chamar(m, email, 'entrar', email, pin, pin, '', codigoDoEmail(m, email)).valor);
  else if (r.criarPin) r = JSON.parse(chamar(m, email, 'entrar', email, pin, pin, '', '').valor);
  if (!r.token) throw new Error('entrar ' + email + ': ' + JSON.stringify(r).slice(0, 300));
  return { t: r.token, f: r.filial.codigo, email };
}
function tela(m, s) {
  const r = chamar(m, s.email, 'carregarTela', { t: s.t, f: s.f }, 'carga', {});
  if (!r.ok) throw new Error('tela: ' + r.erro.message);
  return JSON.parse(r.valor).dados;
}
function acao(m, s, nome, params) {
  const r = chamar(m, s.email, 'executarAcao', { t: s.t, f: s.f }, nome, params || {});
  if (!r.ok) throw new Error(nome + ': ' + r.erro.message);
  const x = JSON.parse(r.valor);
  if (x && x.ok === false) throw new Error(x.erro);
  return x;
}
function erroDe(fn) { try { fn(); return ''; } catch (e) { return e.message; } }
const DEPS = ['GRANDEZA', 'MIUDEZA', 'BLOCADO', 'PESAVEIS', 'NOBRE', 'NOBRE_GRANDEZA'];
function envio(emitidoEm, cargas) {
  return { emitidoEm, arquivo: 'teste.pdf', paginas: 1, depositos: DEPS.map((id) => ({ id })),
    cargas: Object.keys(cargas).map((nro) => {
      const d = {};
      DEPS.forEach((id) => { d[id] = cargas[nro][id] || ['-', '-']; });
      return { nro, nome: 'CARGA ' + nro, veiculo: 'MEDIO', box: '9', h24: false, d };
    }) };
}
/* O Firestore do emulador, direto (como o console do Firebase): owner passa por cima das regras. */
function fs(metodo, caminho, corpo) {
  const args = ['-s', '--noproxy', '*', '-X', metodo, '-H', 'Authorization: Bearer owner', '-H', 'Content-Type: application/json'];
  if (corpo) args.push('--data-binary', JSON.stringify(corpo));
  args.push('http://' + HOST + '/v1/projects/demo-gsl/databases/(default)/documents/' + caminho);
  return JSON.parse(execFileSync('curl', args).toString() || '{}');
}
function campos(d) { const o = {}; Object.keys((d && d.fields) || {}).forEach((k) => { const v = d.fields[k]; o[k] = 'stringValue' in v ? v.stringValue : ('integerValue' in v ? Number(v.integerValue) : v); }); return o; }
function docs(f, t) {
  let lista = [], token = '';
  do {
    const j = fs('GET', 'filiais/' + f + '/carga/' + t + '/linhas?pageSize=300' + (token ? '&pageToken=' + token : ''));
    lista = lista.concat(j.documents || []);
    token = j.nextPageToken || '';
  } while (token);
  return lista.map((d) => Object.assign({ _id: d.name.split('/').pop(), _u: d.updateTime }, campos(d)));
}
function abaComo(m, nome) {
  const p = [...m.planilhas.values()].find((x) => x.abas.some((a) => a.nome === nome));
  const aba = p.abas.find((a) => a.nome === nome);
  const cab = aba.dados[0].map((c) => String(c).toUpperCase());
  return aba.dados.slice(1).filter((l) => l && l.some((c) => c !== '' && c != null)).map((l) => { const o = {}; cab.forEach((c, i) => { o[c] = l[i]; }); return o; });
}

async function rodar() {
  console.log('Situação de Carga no Firebase (servidor) — emulador em ' + HOST + '\n');
  limparEmulador(HOST);
  const m = new Mundo({ dono: DONO, agora: AGORA });
  m.opcoes.urlFetch = ponteFirestore([HOST]);
  ctx(m).instalar(DONO);
  const c0 = ctx(m);
  const admin = { email: DONO, perfil: 'ADMIN', permissoes: c0.permissoesDe('ADMIN') };
  c0.acaoSalvarUsuario(admin, { email: COORD, nome: 'Maria Souza', perfil: 'COORDENADOR', turno: 'A', filiais: '*', papel: 'Coordenadora' });
  ctx(m).acaoSalvarUsuario(admin, { email: CONSULTA, nome: 'Carla Dias', perfil: 'CONSULTA', turno: '', filiais: '*', papel: 'Consulta' });
  const sAdm = entrar(m, DONO, '1234'), s = entrar(m, COORD, '2468'), sVer = entrar(m, CONSULTA, '1357');
  const F = s.f;
  const pessoa = (k, nome) => ({ k, nome, funcao: 'SEPARADOR', equipe: '2° TURNO' });   // o turno B esta em servico as 18h (o A sairia na alocacao automatica)

  let antes = null;
  await caso('chave desligada (padrão): nada do Firebase — a tela, as gravações e o token como antes', () => {
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa('C101', 'ANA SOUZA'), destino: { dep: 'GRANDEZA', papel: 'SEPARADOR' } });
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa('C102', 'BRUNO LIMA'), destino: { dep: 'NOBRE', papel: 'SEPARADOR', andar: 2 } });
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa('C103', 'CAIO DIAS'), destino: { dep: 'MIUDEZA', papel: 'CONFERENTE' } });
    acao(m, s, 'presencaCarga', { pessoa: pessoa('C104', 'DORA REIS'), falta: true });
    acao(m, s, 'enviarSituacaoCarga', envio('2026-11-25T14:00:00', { 762480: { GRANDEZA: ['2/10', '0/10'] }, 762481: { MIUDEZA: ['X', '1/5'] } }));
    acao(m, s, 'enviarSituacaoCarga', envio('2026-11-25T16:00:00', { 762480: { GRANDEZA: ['6/10', '2/10'] }, 762481: { MIUDEZA: ['X', 'X'] }, 762482: { BLOCADO: ['0/4', '0/4'] } }));
    acao(m, s, 'equipamentoCarga', { tipo: 'PALETEIRA', numero: 3, estado: 'MANUTENCAO', obs: 'roda' });
    acao(m, s, 'boxCarga', { numero: 5, estado: 'BLOQUEADO', obs: 'doca quebrada' });
    antes = tela(m, s);
    afirmar(antes.firebase === null, 'firebase na tela: ' + JSON.stringify(antes.firebase));
    afirmar(/não está ligado/.test(erroDe(() => acao(m, s, 'tokenFirebase', {}))), 'token com a chave desligada');
    configurarFirebase(m, { ativo: false, firestore: HOST });
    afirmar(tela(m, s).firebase === null, 'config sem a chave');
    afirmar(docs(F, 'CARGA_EQUIPE').length === 0, 'nada no Firestore');
  });

  await caso('migração — simulação: o relatório de cada tabela e nada gravado; só o administrador', () => {
    afirmar(/administrador/.test(erroDe(() => acao(m, s, 'migrarCargaFirebase', { aplicar: false }))), 'coordenador migrando');
    const r = acao(m, sAdm, 'migrarCargaFirebase', { aplicar: false }).relatorio;
    const f = r.filiais[0];
    afirmar(!r.aplicar && f && !f.erro, JSON.stringify(r).slice(0, 300));
    afirmar(f.tabelas.CARGA_EQUIPE.novos === 3 && f.tabelas.CARGA_SNAPSHOTS.novos === 2 && f.tabelas.CARGA_PRESENCA.novos === 1, JSON.stringify(f.tabelas).slice(0, 400));
    afirmar(docs(F, 'CARGA_EQUIPE').length === 0, 'simulação gravou');
  });

  await caso('migração de verdade + ligar: as linhas no Firestore (mesmos IDs; EQUIPE pela pessoa, PRESENCA por DATA_PESSOA) e a chave SIM', () => {
    const r = acao(m, sAdm, 'migrarCargaFirebase', { aplicar: true, ligar: true }).relatorio;
    afirmar(r.ligou && m.props.script.FIREBASE_CARGA_ATIVO === 'SIM', 'ligou ' + JSON.stringify(r).slice(0, 200));
    const eq = docs(F, 'CARGA_EQUIPE');
    afirmar(eq.length === 3 && eq.every((d) => d._id === d.PESSOA && d.ID === d.PESSOA), 'equipe ' + JSON.stringify(eq.map((d) => d._id)));
    const pr = docs(F, 'CARGA_PRESENCA');
    afirmar(pr.length === 1 && pr[0]._id === pr[0].DATA + '_C104', 'presença ' + JSON.stringify(pr.map((d) => d._id)));
    const sn = docs(F, 'CARGA_SNAPSHOTS');
    afirmar(sn.length === 2 && sn.every((d) => /^FB:1$/.test(d.CARGAS) && d.CARGAS_2 === ''), 'envios ' + JSON.stringify(sn.map((d) => d.CARGAS)));
    const partes = fs('GET', 'filiais/' + F + '/carga/CARGA_SNAPSHOTS/linhas/' + sn[1]._id + '/partes');
    afirmar((partes.documents || []).length === 1 && /762482/.test(JSON.stringify(partes.documents[0])), 'pedaços');
    const meta = fs('GET', 'filiais/' + F + '/carga/CARGA_SNAPSHOTS');
    afirmar(meta.fields.ultimo.mapValue.fields.emitido.stringValue === '2026-11-25T16:00:00', 'ultimo ' + JSON.stringify(meta.fields.ultimo));
    afirmar(docs(F, 'CARGA_EQUIPAMENTOS').length >= 12 && docs(F, 'CARGA_BOXES').length === 1, 'equipamentos/boxes');
  });

  await caso('migrar de novo: tudo igual (idempotente); com a chave ligada só a simulação', () => {
    const r = acao(m, sAdm, 'migrarCargaFirebase', { aplicar: false }).relatorio;
    const t = r.filiais[0].tabelas;
    Object.keys(t).forEach((k) => afirmar(t[k].novos === 0 && t[k].diferentes === 0 && t[k].iguais === t[k].documentos, k + ' ' + JSON.stringify(t[k])));
    afirmar(/já está ligado/.test(erroDe(() => acao(m, sAdm, 'migrarCargaFirebase', { aplicar: true }))), 'aplicar com a chave ligada');
  });

  let depois = null;
  await caso('a tela lida do Firestore é a mesma da planilha (equipe, faltas, envios, cargas, indicadores, equipamentos, boxes)', () => {
    depois = tela(m, s);
    afirmar(depois.firebase && depois.firebase.ativo && depois.firebase.filial === F && depois.firebase.config.projectId === 'demo-gsl', 'firebase ' + JSON.stringify(depois.firebase));
    afirmar(!JSON.stringify(depois.firebase).includes('PRIVATE'), 'a chave privada foi para a tela');
    const eq = (d) => d.equipe.map((p) => [p.k, p.dep, p.papel, p.andar].join()).sort().join('|');
    afirmar(eq(antes) === eq(depois), 'equipe\n' + eq(antes) + '\n' + eq(depois));
    afirmar(JSON.stringify(antes.faltas.map((f) => f.k)) === JSON.stringify(depois.faltas.map((f) => f.k)), 'faltas');
    afirmar(antes.snapshot.id === depois.snapshot.id && JSON.stringify(antes.snapshot.cargas) === JSON.stringify(depois.snapshot.cargas), 'snapshot');
    afirmar(JSON.stringify(antes.indicadores) === JSON.stringify(depois.indicadores), 'indicadores');
    afirmar(JSON.stringify(antes.envios.map((e) => e.id)) === JSON.stringify(depois.envios.map((e) => e.id)), 'envios');
    afirmar(JSON.stringify(antes.equipamentos.map((e) => [e.numero, e.estado, e.obs])) === JSON.stringify(depois.equipamentos.map((e) => [e.numero, e.estado, e.obs])), 'equipamentos');
    afirmar(JSON.stringify(antes.patio) === JSON.stringify(depois.patio), 'pátio/boxes');
  });

  await caso('gravação pelo servidor vai para o Firestore (não para a planilha) e a tela (sem cópia no servidor) já mostra', () => {
    const g0 = acao(m, s, 'geracaoCarga', {}).g;
    afirmar(/^fb\./.test(g0), 'geracao ' + g0);
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa('C101', 'ANA SOUZA'), destino: { dep: 'BLOCADO', papel: 'CONFERENTE' } });
    const d = docs(F, 'CARGA_EQUIPE').find((x) => x._id === 'C101');
    afirmar(d.DEPOSITO === 'BLOCADO' && d.PAPEL === 'CONFERENTE' && d.ATUALIZADO_POR === COORD, 'doc ' + JSON.stringify(d));
    afirmar(abaComo(m, 'CARGA_EQUIPE').find((x) => x.PESSOA === 'C101').DEPOSITO === 'GRANDEZA', 'a planilha mudou antes da cópia');
    afirmar(acao(m, s, 'geracaoCarga', {}).g !== g0, 'a geração não subiu');
    // a tela grava direto no Firestore (sem passar pelo servidor): a próxima tela já mostra (a carga não guarda cópia no servidor)
    fs('PATCH', 'filiais/' + F + '/carga/CARGA_EQUIPE/linhas/C103?updateMask.fieldPaths=DEPOSITO', { fields: { DEPOSITO: { stringValue: 'PESAVEIS' } } });
    afirmar(tela(m, s).equipe.find((p) => p.k === 'C103').dep === 'PESAVEIS', 'tela velha');
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa('C105', 'EVA NUNES'), destino: { dep: 'NOBRE_GRANDEZA', papel: 'SEPARADOR' } });
    afirmar(docs(F, 'CARGA_EQUIPE').some((x) => x._id === 'C105' && x.EXCLUIDO === 'NAO'), 'pessoa nova');
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa('C105', 'EVA NUNES'), destino: null });
    afirmar(docs(F, 'CARGA_EQUIPE').find((x) => x._id === 'C105').EXCLUIDO === 'SIM', 'voltar para disponíveis = exclusão lógica');
    afirmar(!tela(m, s).equipe.some((p) => p.k === 'C105'), 'excluída na tela');
  });

  await caso('condição de gravação: se outra pessoa gravou depois da leitura, o servidor recusa (não sobrescreve às cegas)', () => {
    const c = ctx(m, COORD);
    c.entrarNaFilial({ email: DONO, perfil: 'ADMIN', permissoes: c.permissoesDe('ADMIN') }, F);
    c.listar('CARGA_EQUIPE');                                       // a memória desta execução lê o documento
    fs('PATCH', 'filiais/' + F + '/carga/CARGA_EQUIPE/linhas/C102?updateMask.fieldPaths=RUA', { fields: { RUA: { stringValue: '1' } } });
    const e = erroDe(() => c.fbAtualizar_('CARGA_EQUIPE', 'C102', { ANDAR: '3' }, COORD));
    afirmar(/Outra pessoa mudou/.test(e), 'sem conflito: ' + e);
    afirmar(docs(F, 'CARGA_EQUIPE').find((x) => x._id === 'C102').RUA === '1', 'sobrescreveu');
  });

  await caso('falta e equipamento pelo servidor; Ver não grava (a porta do servidor continua valendo)', () => {
    acao(m, s, 'presencaCarga', { pessoa: pessoa('C102', 'BRUNO LIMA'), falta: true });
    afirmar(docs(F, 'CARGA_EQUIPE').find((x) => x._id === 'C102').EXCLUIDO === 'SIM', 'falta tira da alocação');
    afirmar(/só para ver|Ver e editar/.test(erroDe(() => acao(m, sVer, 'moverPessoaCarga', { pessoa: pessoa('C101', 'ANA'), destino: { dep: 'GRANDEZA', papel: 'SEPARADOR' } }))), 'Ver gravou');
    acao(m, s, 'equipamentoCarga', { tipo: 'PALETEIRA', numero: 3, estado: 'LIVRE' });
    afirmar(tela(m, s).equipamentos.find((e) => e.tipo === 'PALETEIRA' && e.numero === 3).estado === 'LIVRE', 'paleteira');
  });

  await caso('envio do PDF pelo servidor (computador sem o SDK): as cargas em pedaços, a tela lê, o "último" anda; desfazer volta o anterior', () => {
    const r = acao(m, s, 'enviarSituacaoCarga', envio('2026-11-25T17:30:00', { 762480: { GRANDEZA: ['10/10', '5/10'] }, 762483: { NOBRE: ['1/3', '0/3'] } }));
    afirmar(r.envio.conferencia.lidoPelaTela && r.envio.conferencia.firebase, 'conferência ' + JSON.stringify(r.envio.conferencia));
    const d = docs(F, 'CARGA_SNAPSHOTS').find((x) => x._id === r.id);
    afirmar(d && d.CARGAS === 'FB:1', 'doc ' + JSON.stringify(d && d.CARGAS));
    const t = tela(m, s);
    afirmar(t.snapshot.id === r.id && t.snapshot.cargas.length === 2 && t.historico.length === 3, 'tela ' + t.snapshot.id);
    afirmar(/já foi enviada/.test(erroDe(() => acao(m, s, 'enviarSituacaoCarga', envio('2026-11-25T17:30:00', { 762499: { GRANDEZA: ['1/2', '0/2'] } })))), 'repetido');
    acao(m, s, 'excluirSituacaoCarga', { id: r.id });
    const meta = fs('GET', 'filiais/' + F + '/carga/CARGA_SNAPSHOTS');
    afirmar(meta.fields.ultimo.mapValue.fields.emitido.stringValue === '2026-11-25T16:00:00', 'ultimo depois de desfazer ' + JSON.stringify(meta.fields.ultimo));
    afirmar(tela(m, s).snapshot.emitido === '2026-11-25T16:00:00', 'tela depois de desfazer');
  });

  await caso('token personalizado: RS256 com a chave da conta de serviço, uid estável sem o e-mail, níveis da carga por filial; Ver = 1, Editar = 2', () => {
    const a = acao(m, s, 'tokenFirebase', {}), b = acao(m, s, 'tokenFirebase', {}), v = acao(m, sVer, 'tokenFirebase', {});
    const j = lerJwt(a.token);
    afirmar(j.valido && j.cabecalho.alg === 'RS256', 'assinatura');
    afirmar(j.corpo.aud === 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit' && j.corpo.iss === j.corpo.sub && /gserviceaccount/.test(j.corpo.iss), 'aud/iss');
    afirmar(j.corpo.exp - j.corpo.iat === 3600, 'validade');
    afirmar(a.uid === b.uid && a.uid === j.corpo.uid && !/@/.test(a.uid) && a.uid.length === 32, 'uid ' + a.uid);
    afirmar(j.corpo.claims.gsl === 1 && j.corpo.claims.email === COORD && j.corpo.claims.nv[F].carga === 2, 'claims ' + JSON.stringify(j.corpo.claims));
    afirmar(lerJwt(v.token).corpo.claims.nv[F].carga === 1, 'consulta ' + JSON.stringify(lerJwt(v.token).corpo.claims));
    afirmar(JSON.stringify(j.corpo).length < 1000, 'claims grandes');
    afirmar(a.emulador && a.emulador.firestore === HOST && a.config.projectId === 'demo-gsl' && !a.config.private_key, 'config');
    const sdk = acao(m, s, 'sdkFirebase', {});
    afirmar(sdk.ok && /^\d+\.\d+\.\d+$/.test(sdk.versao) && sdk.carimbo === '2026.12.09' && /^[A-Za-z0-9_-]+$/.test(sdk.b64), 'sdk');
  });

  await caso('depois do envio feito pela tela (aposEnvioCarga): a sequência ganha as cargas novas e a conferência volta; repetir não duplica', () => {
    acao(m, s, 'sequenciaCarga', { op: 'mover', carga: '762482', para: 1 });
    const seq0 = docs(F, 'CARGA_SEQUENCIA').filter((x) => x.EXCLUIDO === 'NAO').length;
    // o envio como a tela grava (direto no Firestore): linha + pedaço + o último
    const id = 'CAR-TELA-1', cargas = [{ n: '762490', nm: 'NOVA', v: 'VUC', bx: '3', h: 0, s: { GRANDEZA: ['0/5', '0/5'] } }];
    const s0 = (v) => ({ stringValue: v });
    fs('PATCH', 'filiais/' + F + '/carga/CARGA_SNAPSHOTS/linhas/' + id, { fields: { ID: s0(id), EMITIDO_EM: s0('2026-11-25T17:45:00'), ENVIADO_EM: s0('2026-11-25T17:46:00'),
      ENVIADO_POR: s0(COORD), ENVIADO_NOME: s0('Maria'), TOTAL_CARGAS: s0('1'), RESUMO: s0('{}'), DEPOSITOS: s0(JSON.stringify(DEPS.map((x) => ({ id: x, nome: x })))),
      CARGAS: s0('FB:1'), CARGAS_2: s0(''), CARGAS_3: s0(''), EXCLUIDO: s0('NAO'), _ord: { integerValue: String(Date.now() * 1000) } } });
    fs('PATCH', 'filiais/' + F + '/carga/CARGA_SNAPSHOTS/linhas/' + id + '/partes/0', { fields: { t: s0(JSON.stringify(cargas)) } });
    const r = acao(m, s, 'aposEnvioCarga', { id });
    afirmar(r.mesclou && r.conferencia.lidoPelaTela, JSON.stringify(r));
    const seq = docs(F, 'CARGA_SEQUENCIA').filter((x) => x.EXCLUIDO === 'NAO');
    afirmar(seq.some((x) => x.CARGA === '762490') && seq.length >= seq0, 'sequência ' + JSON.stringify(seq.map((x) => x.CARGA)));
    acao(m, s, 'aposEnvioCarga', { id });
    afirmar(docs(F, 'CARGA_SEQUENCIA').filter((x) => x.EXCLUIDO === 'NAO' && x.CARGA === '762490').length === 1, 'duplicou');
  });

  await caso('a cópia na planilha (exportar): as abas CARGA_* recebem o que mudou no Firestore, como texto; só o administrador', () => {
    afirmar(/administrador/.test(erroDe(() => acao(m, s, 'exportarCargaFirebase', {}))), 'coordenador exportando');
    const r = acao(m, sAdm, 'exportarCargaFirebase', {}).relatorio;
    afirmar(r.ok && r.filiais[0].tabelas.CARGA_EQUIPE.mudadas >= 2, JSON.stringify(r.filiais[0].tabelas.CARGA_EQUIPE));
    const eq = abaComo(m, 'CARGA_EQUIPE');
    afirmar(eq.find((x) => x.PESSOA === 'C101').DEPOSITO === 'BLOCADO' && eq.find((x) => x.PESSOA === 'C105'), 'aba equipe');
    const sn = abaComo(m, 'CARGA_SNAPSHOTS').find((x) => x.ID === 'CAR-TELA-1');
    afirmar(sn && /762490/.test(sn.CARGAS) && sn.EMITIDO_EM === '2026-11-25T17:45:00', 'envio da tela na aba: ' + JSON.stringify(sn && sn.CARGAS));
    const r2 = acao(m, sAdm, 'exportarCargaFirebase', {}).relatorio;
    afirmar(Object.values(r2.filiais[0].tabelas).every((x) => !x.novas && !x.mudadas), 'exportar de novo mudou ' + JSON.stringify(r2.filiais[0].tabelas));
    // o gatilho do aquecimento exporta sozinho de 15 em 15 min (o cedo nao repete)
    afirmar(ctx(m).exportarFirebaseCarga_().pulou === 'cedo', 'gatilho');
  });

  await caso('desligar de novo (FIREBASE_CARGA_ATIVO = NAO): a tela volta para a planilha (a cópia) sem perder o que foi feito no Firebase', () => {
    m.props.script.FIREBASE_CARGA_ATIVO = 'NAO';
    m.cache.clear();
    const t = tela(m, s);
    afirmar(t.firebase === null, 'firebase');
    afirmar(t.equipe.find((p) => p.k === 'C101').dep === 'BLOCADO' && !t.equipe.some((p) => p.k === 'C105'), 'equipe pela planilha');
    afirmar(t.snapshot.emitido === '2026-11-25T17:45:00' && t.snapshot.cargas.length === 1, 'envio pela planilha ' + t.snapshot.emitido);
    m.props.script.FIREBASE_CARGA_ATIVO = 'SIM';
  });

  const ok = resultados.filter(Boolean).length;
  console.log('\n' + ok + '/' + resultados.length + ' casos ok');
  process.exit(ok === resultados.length ? 0 : 1);
}
rodar().catch((e) => { console.error(e); process.exit(1); });
