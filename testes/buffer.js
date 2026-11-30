#!/usr/bin/env node
/*
 * AGENTE SINCRONIZADOR (28/11) — o buffer das 10 tabelas leves da Situacao de Carga (BufferCarga.gs).
 *
 *   node testes/buffer.js [pasta-do-GSL]
 *
 * No emulador (testes/emulador/gas.js, com os limites do CacheService e do PropertiesService):
 *   - a gravacao vai para o cache + a copia de seguranca e a planilha so recebe na descida;
 *   - a planilha depois de (buffer + descida) e IDENTICA a de (gravacoes diretas), na mesma sequencia;
 *   - trava: duas execucoes intercaladas nao perdem a gravacao uma da outra (e sem a correcao, perdem);
 *   - cache apagado / execucao morta antes da descida: a tabela volta das propriedades;
 *   - propriedades fora do ar, fila grande (180 KB numa tabela, 320 KB no total): a planilha na hora;
 *   - o desligamento (BUFFER_CARGA_ATIVO = NAO) desce a fila ANTES e nunca deixa dado preso;
 *   - geracao/ao vivo, cache fatiado (tabela grande), migracoes, "Atualizar dados", edicao a mao,
 *     filiais separadas, o gatilho da madrugada;
 *   - a medida de antes/depois (modelo de latencia do Google, ver o fim).
 */
'use strict';
process.env.TZ = 'America/Bahia';
const path = require('path');
const { Mundo, novaExecucao, chamarPeloNavegador } = require('./emulador/gas.js');

const PASTA = path.resolve(process.argv[2] || path.join(__dirname, '..', 'GSL'));
const OP = { apagarComentarios: 'nenhum' };
const DONO = 'dono@bartofil.com.br';
const GERENTE = 'joao.lima@bartofil.com.br';
const CONSULTA = 'carla.dias@bartofil.com.br';
const AGORA = '2026-11-25T18:00:00-03:00';
const resultados = [];
function afirmar(cond, msg) { if (!cond) throw new Error('FALHOU: ' + msg); }
function caso(nome, fn) {
  try { fn(); resultados.push(true); console.log('  ok   ' + nome); }
  catch (e) { resultados.push(false); console.log('  FALHA ' + nome + '\n        ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n        ')); }
}

/* ---------------- o mundo ---------------- */
/* m.fixo: IDs e carimbos previsiveis (a comparacao buffer x direto precisa das mesmas linhas). */
function ctx(m, conta) {
  const c = novaExecucao(m, PASTA, { contaGoogle: conta || DONO }, OP);
  c._porta = true;
  if (m.fixo) {
    c.gerarId = (t) => String(t).slice(0, 3).toUpperCase() + '-T' + String(++m.seqId).padStart(5, '0');
    c.agoraTexto = () => m.hora;       // o roteiro avanca o relogio a cada passo
  }
  return c;
}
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
function mundo(opcoes) {
  opcoes = opcoes || {};
  const m = new Mundo({ dono: DONO, agora: opcoes.agora || AGORA });
  m.fixo = !!opcoes.fixo; m.seqId = 0; m.hora = '25/11/2026 17:00:00';
  ctx(m).instalar(DONO);
  if (opcoes.semPessoas) return m;
  const admin = { email: DONO, perfil: 'ADMIN', permissoes: ctx(m).permissoesDe('ADMIN') };
  ctx(m).acaoSalvarUsuario(admin, { email: GERENTE, nome: 'João Lima', perfil: 'GERENTE', turno: '', filiais: '*', papel: 'Gerente' });
  ctx(m).acaoSalvarUsuario(admin, { email: CONSULTA, nome: 'Carla Dias', perfil: 'CONSULTA', turno: '', filiais: '*', papel: 'Consulta' });
  return m;
}
function tela(m, s) {
  const r = chamar(m, s.email, 'carregarTela', { t: s.t, f: s.f }, 'carga', {});
  if (!r.ok) throw new Error('tela: ' + r.erro.message);
  return JSON.parse(r.valor).dados;
}
function acaoBruta(m, s, nome, params) {
  const r = chamar(m, s.email, 'executarAcao', { t: s.t, f: s.f }, nome, params || {});
  if (!r.ok) throw new Error(nome + ': ' + r.erro.message);
  return JSON.parse(r.valor);
}
function acao(m, s, nome, params) {
  const x = acaoBruta(m, s, nome, params);
  if (x && x.ok === false) throw new Error(x.erro);
  return x;
}
function erroDe(fn) { try { fn(); return ''; } catch (e) { return e.message; } }
function bancoDe(m, id) { return m.planilhas.get(id || m.props.script.ID_BANCO); }
function aba(m, nome, idBanco) { return bancoDe(m, idBanco).abas.find((a) => a.nome === nome); }
/* As linhas da aba (sem o cabecalho), como texto, ate a ultima com conteudo. */
function linhasDaAba(m, nome, idBanco) {
  const a = aba(m, nome, idBanco);
  const n = a.ultimaLinha(), nc = a.ultimaColuna();
  const out = [];
  for (let l = 0; l < n; l++) { const r = []; for (let c = 0; c < nc; c++) r.push(a.ler(l, c)); out.push(r); }
  return out;
}
function objetosDaAba(m, nome, idBanco) {
  const l = linhasDaAba(m, nome, idBanco);
  const cab = l[0] || [];
  return l.slice(1).map((r) => { const o = {}; cab.forEach((c, i) => { o[c] = r[i]; }); return o; });
}
const fila = (m) => JSON.parse(m.props.script.BFC_SUJAS || '{}');
const chavesBfcD = (m) => Object.keys(m.props.script).filter((k) => /^BFC_D_/.test(k));
const bytesProps = (m) => Object.keys(m.props.script).reduce((n, k) => n + Buffer.byteLength(k) + Buffer.byteLength(m.props.script[k]), 0);
const bytesBfc = (m) => Object.keys(m.props.script).filter((k) => /^BFC_/.test(k)).reduce((n, k) => n + Buffer.byteLength(k) + Buffer.byteLength(m.props.script[k]), 0);
function descer(m) { return ctx(m).sincronizarBufferCarga_(); }
const pessoa = (i, nome) => ({ k: 'C' + (1000 + i), nome: nome || ('Pessoa ' + i), funcao: 'SEPARADOR', equipe: '2° TURNO' })   // o B esta no turno as 18h (o A ja saiu: a saida automatica o libera);
const semLinha = (lista) => lista.map((r) => { const o = Object.assign({}, r); delete o._linha; return o; });

function rodar() {
  console.log('Agente Sincronizador (buffer da Situação de Carga) em ' + PASTA + '\n');

  caso('gravar: vai para o cache e a cópia de segurança (só a linha mexida), a planilha não é aberta; a tela e o ao vivo já mostram; a descida grava e limpa a fila', () => {
    const m = mundo(); const s = entrar(m, GERENTE, '5555');
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(0), destino: { dep: 'GRANDEZA', papel: 'SEPARADOR' } });   // aquece (PARAMETROS, sessao)
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(0), destino: { dep: 'PESAVEIS', papel: 'SEPARADOR' } });  // (um ajuste de uma vez gravado no 1o clique esfria a copia dele)
    descer(m);
    const p0 = m.chamadas.planilha;
    const r = acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(1), destino: { dep: 'NOBRE', papel: 'CONFERENTE' } });
    afirmar(m.chamadas.planilha === p0, 'a acao nao abriu a planilha: ' + (m.chamadas.planilha - p0) + ' idas');
    afirmar(r.buf && r.buf.p === 1 && r.buf.a === 1, 'selo na resposta: ' + JSON.stringify(r.buf));
    afirmar(objetosDaAba(m, 'CARGA_EQUIPE').length === 1, 'a planilha ainda nao tem: ' + objetosDaAba(m, 'CARGA_EQUIPE').length);
    afirmar(fila(m).CARGA_EQUIPE && fila(m).CARGA_EQUIPE.n === 1 && m.props.script.BFC_D_CARGA_EQUIPE_N === '1', 'fila ' + m.props.script.BFC_SUJAS);
    const copia = JSON.parse(m.props.script.BFC_D_CARGA_EQUIPE_0);
    afirmar(copia.r.length === 1 && copia.v === fila(m).CARGA_EQUIPE.v, 'a copia tem so a linha mexida: ' + copia.r.length);
    const d = tela(m, s);
    // (a tela tambem fez a alocacao automatica da entrada do turno B: CARGA_ALOCACOES entra na fila)
    afirmar(d.equipe.length === 2 && d.buffer && d.buffer.p >= 1 && fila(m).CARGA_EQUIPE.n === 1, 'tela ' + d.equipe.length + ' ' + JSON.stringify(d.buffer));
    const con = entrar(m, CONSULTA, '7777');
    const g = acao(m, con, 'geracaoCarga', {});
    afirmar(g.buf && g.buf.p === d.buffer.p && JSON.stringify(g).length < 120, 'ao vivo leva o selo: ' + JSON.stringify(g));
    const x = descer(m);
    afirmar(x.ok && x.tabelas >= 1 && x.linhas === d.buffer.p, 'descida ' + JSON.stringify(x));
    const linhas = objetosDaAba(m, 'CARGA_EQUIPE');
    afirmar(linhas.length === 2 && linhas[1].PESSOA === 'C1001' && linhas[1].DEPOSITO === 'NOBRE' && linhas[1].EXCLUIDO === 'NAO' && linhas[1].CRIADO_POR === GERENTE, 'planilha ' + JSON.stringify(linhas[1]));
    afirmar(!Object.keys(fila(m)).length && !chavesBfcD(m).length && Number(m.props.script.BFC_ULTIMO_SYNC) > 0, 'fila e fatias limpas: ' + chavesBfcD(m).join());
    afirmar(acao(m, con, 'geracaoCarga', {}).buf.p === 0, 'selo em dia');
    const y = descer(m);
    afirmar(y.tabelas === 0, 'sem fila: nada a fazer');
  });

  caso('a planilha depois de (buffer + descida) é IDÊNTICA à das gravações diretas, na mesma sequência (IDs, CRIADO/ATUALIZADO, EXCLUIDO, linhas repetidas, colunas que não existem, LOG)', () => {
    const roteiro = (m, comBuffer) => {
      let passo = 0;
      const c = () => { passo++; m.hora = '25/11/2026 18:' + String(Math.floor(passo / 60)).padStart(2, '0') + ':' + String(passo % 60).padStart(2, '0'); return ctx(m); };
      const ids = c().inserirVarios('CARGA_EQUIPE', [
        { PESSOA: 'C1', NOME: 'Ana', DEPOSITO: 'GRANDEZA', PAPEL: 'SEPARADOR', ANDAR: '', DESDE: '2026-11-25T08:00:00' },
        { pessoa: 'C2', nome: 'Bia', deposito: 'MIUDEZA', papel: 'CONFERENTE' },
        { PESSOA: 'C3', NOME: 'Caio', DEPOSITO: 'NOBRE', PAPEL: 'SEPARADOR', ANDAR: 2, NAO_EXISTE: 'x' }], 'a@bartofil.com.br');
      const cad = c().inserir('CARGA_CADASTRO', { TIPO: 'DESTINO', VALOR: 'FEIRA DE SANTANA', CODIGO: '', PLACA: '' }, 'a@bartofil.com.br');
      c().atualizar('CARGA_EQUIPE', ids[1], { DEPOSITO: 'NOBRE', ANDAR: '2', INEXISTENTE: 'x' }, 'b@bartofil.com.br');
      if (comBuffer === 'meio') descer(m);          // descida no meio: o resto mescla por cima
      const vivas = c().listar('CARGA_EQUIPE');
      c().atualizarVarios('CARGA_EQUIPE', vivas.map((r) => ({ id: r.ID, linha: r._linha, campos: { RUA: '3' } })), 'c@bartofil.com.br');
      c().excluir('CARGA_EQUIPE', ids[0], 'd@bartofil.com.br');
      c().inserir('CARGA_EQUIPE', { PESSOA: 'C1', NOME: 'Ana', DEPOSITO: 'MIUDEZA', PAPEL: 'CONFERENTE' }, 'e@bartofil.com.br');
      c().atualizarVarios('CARGA_EQUIPE', [{ id: ids[2], campos: { EXCLUIDO: 'SIM' } }, { id: 'NAO-EXISTE', campos: { NOME: 'x' } }], 'f@bartofil.com.br');
      // linhas que ja estavam na planilha (a semente dos equipamentos)
      const eq = c().listar('CARGA_EQUIPAMENTOS');
      c().atualizar('CARGA_EQUIPAMENTOS', eq[4].ID, { ESTADO: 'MANUTENCAO', OBSERVACAO: 'roda quebrada' }, 'g@bartofil.com.br');
      c().atualizarVarios('CARGA_EQUIPAMENTOS', [{ id: eq[7].ID, linha: eq[7]._linha, campos: { ESTADO: 'MANUTENCAO' } }, { id: eq[30].ID, campos: { OBSERVACAO: 'ok' } }], 'h@bartofil.com.br');
      c().excluir('CARGA_EQUIPAMENTOS', eq[64].ID, 'i@bartofil.com.br');
      c().excluir('CARGA_CADASTRO', cad, 'j@bartofil.com.br');
      c().atualizar('CARGA_EQUIPE', ids[1], { NOME: 'Bia Souza' }, 'k@bartofil.com.br');
      return { equipe: semLinha(c().listar('CARGA_EQUIPE')), eqp: semLinha(c().listar('CARGA_EQUIPAMENTOS')), cad: semLinha(c().listar('CARGA_CADASTRO')) };
    };
    const comparar = (comBuffer) => {
      const mb = mundo({ fixo: true, semPessoas: true });
      const md = mundo({ fixo: true, semPessoas: true });
      md.props.script.BUFFER_CARGA_ATIVO = 'NAO';
      const vb = roteiro(mb, comBuffer), vd = roteiro(md, false);
      ['equipe', 'eqp', 'cad'].forEach((k) => {
        const a = JSON.stringify(vb[k]), b = JSON.stringify(vd[k]);
        let i = 0; while (i < a.length && a[i] === b[i]) i++;
        afirmar(a === b, comBuffer + ': listar ' + k + ' antes da descida, diferente em: ' + a.slice(Math.max(0, i - 200), i + 100) + '\n x ' + b.slice(Math.max(0, i - 200), i + 100));
      });
      afirmar(Object.keys(fila(mb)).length === 3 && !Object.keys(fila(md)).length, 'fila so no buffer: ' + Object.keys(fila(mb)).join());
      descer(mb);
      ['CARGA_EQUIPE', 'CARGA_EQUIPAMENTOS', 'CARGA_CADASTRO'].forEach((t) => {
        const a = JSON.stringify(linhasDaAba(mb, t)), b = JSON.stringify(linhasDaAba(md, t));
        afirmar(a === b, comBuffer + ': aba ' + t + ' diferente:\n buffer ' + a.slice(0, 600) + '\n direto ' + b.slice(0, 600));
      });
      afirmar(JSON.stringify(ctx(mb).listar('CARGA_EQUIPE')) === JSON.stringify(ctx(md).listar('CARGA_EQUIPE')), 'listar depois da descida (com _linha)');
      // o LOG: as mesmas linhas (o balde desce a cada 50 no buffer e a cada 10 no direto: desce tudo antes de comparar)
      ctx(mb).descarregarLog(); ctx(md).descarregarLog();
      const log = (m) => JSON.stringify(objetosDaAba(m, 'LOG').filter((l) => /^CARGA_/.test(l.TABELA)).map((l) => [l.QUEM, l.ACAO, l.TABELA, l.REGISTRO, l.DETALHE]));
      afirmar(log(mb) === log(md) && log(mb).length > 50, 'LOG:\n ' + log(mb).slice(0, 400) + '\n ' + log(md).slice(0, 400));
    };
    comparar('fim');
    comparar('meio');
  });

  caso('trava: duas execuções intercaladas (A leu antes, B gravou, A grava) não perdem a gravação uma da outra — e sem soltar a memória na trava, perderiam', () => {
    const m = mundo();
    const nova = (k) => ({ PESSOA: k, NOME: 'Nome ' + k, DEPOSITO: 'GRANDEZA', PAPEL: 'SEPARADOR' });
    const A = ctx(m); const B = ctx(m);
    afirmar(A.listar('CARGA_EQUIPE').length === 0, 'A leu (fora da trava)');
    B.inserir('CARGA_EQUIPE', nova('CB1'), 'b');                  // B grava enquanto A esta "parada"
    A.inserir('CARGA_EQUIPE', nova('CA1'), 'a');                  // A entra na trava: a memoria dela cai e relê
    afirmar(ctx(m).listar('CARGA_EQUIPE').map((r) => r.PESSOA).sort().join() === 'CA1,CB1', 'as duas: ' + ctx(m).listar('CARGA_EQUIPE').map((r) => r.PESSOA).join());
    // a mesma linha, colunas diferentes
    const id = ctx(m).listar('CARGA_EQUIPE').find((r) => r.PESSOA === 'CB1').ID;
    const A2 = ctx(m); A2.listar('CARGA_EQUIPE');
    ctx(m).atualizar('CARGA_EQUIPE', id, { NOME: 'Mudado por B' }, 'b');
    A2.atualizar('CARGA_EQUIPE', id, { DEPOSITO: 'NOBRE' }, 'a');
    // dentro de uma trava de A (como o cgMoverPessoa_): o que A le e grava e o estado atual
    const A3 = ctx(m); A3.listar('CARGA_EQUIPE');
    ctx(m).inserir('CARGA_EQUIPE', nova('CB2'), 'b');
    A3.comTrava(() => {
      const n = A3.listar('CARGA_EQUIPE').length;
      afirmar(n === 3, 'dentro da trava A ve a linha de B: ' + n);
      A3.inserir('CARGA_EQUIPE', nova('CA2'), 'a');
      afirmar(A3.listar('CARGA_EQUIPE').length === 4, 'e a propria');
    });
    descer(m);
    const linhas = objetosDaAba(m, 'CARGA_EQUIPE');
    const cb1 = linhas.find((r) => r.PESSOA === 'CB1');
    afirmar(linhas.length === 4 && cb1.NOME === 'Mudado por B' && cb1.DEPOSITO === 'NOBRE', 'planilha: ' + JSON.stringify(linhas.map((r) => [r.PESSOA, r.NOME, r.DEPOSITO])));
    // a prova: sem soltar a memoria na entrada da trava, a gravacao de B some
    const m2 = mundo();
    const X = ctx(m2); X.listar('CARGA_EQUIPE');
    ctx(m2).inserir('CARGA_EQUIPE', nova('CB9'), 'b');
    X.bufLimparMemoria_ = function () {};
    X.inserir('CARGA_EQUIPE', nova('CA9'), 'a');
    afirmar(ctx(m2).listar('CARGA_EQUIPE').map((r) => r.PESSOA).join() === 'CA9', 'sem a correcao o teste pega a perda: ' + ctx(m2).listar('CARGA_EQUIPE').map((r) => r.PESSOA).join());
  });

  caso('várias gravações numa trava só (o Salvar da alocação em lote): uma cópia de segurança por tabela no fim da trava; erro no meio não perde o que já foi gravado', () => {
    const m = mundo(); const s = entrar(m, GERENTE, '5555');
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(0), destino: { dep: 'GRANDEZA', papel: 'SEPARADOR' } });
    const sets = [];
    const ida = m.ida.bind(m);
    m.ida = (sv, d) => { if (sv === 'props' && /^set:.*BFC_/.test(d || '')) sets.push(d); return ida(sv, d); };
    const ops = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ tipo: 'mover', pessoa: pessoa(i), destino: { dep: 'MIUDEZA', papel: 'SEPARADOR' }, de: null }))
      .concat([{ tipo: 'falta', pessoa: pessoa(20), falta: true, de: false }]);
    const r = acao(m, s, 'edicaoEquipeCarga', { ops });
    m.ida = ida;
    afirmar(r.feitas === 9 && r.equipe.length === 9, 'feitas ' + r.feitas);
    afirmar(sets.length === 2, 'uma escrita por tabela (EQUIPE e PRESENCA): ' + sets.length + ' ' + sets.map((x) => x.slice(0, 60)).join(' | '));
    afirmar(fila(m).CARGA_EQUIPE.n === 9 && fila(m).CARGA_PRESENCA.n === 1, 'fila ' + m.props.script.BFC_SUJAS);
    m.cache.clear();
    afirmar(ctx(m).listar('CARGA_EQUIPE').length === 9, 'a copia de seguranca tem tudo');
    // erro no meio da trava: o que foi gravado antes vale (como na planilha), e o erro chega a quem chamou
    const c = ctx(m);
    const e = erroDe(() => c.comTrava(() => { c.inserir('CARGA_CADASTRO', { TIPO: 'DESTINO', VALOR: 'ANTES DO ERRO' }, 'x'); throw new Error('quebrou no meio'); }));
    afirmar(/quebrou no meio/.test(e) && fila(m).CARGA_CADASTRO && ctx(m).listar('CARGA_CADASTRO').some((x) => x.VALOR === 'ANTES DO ERRO'), 'gravado antes do erro: ' + e);
    // a copia de seguranca falhou no fim da trava: vai direto para a planilha; se a planilha tambem falhar, a tela recebe o erro
    m.falhar.props = (x) => /^set:.*BFC_D_/.test(x);
    m.falhar.planilha = (x) => /^setValues:CARGA_PESSOAS$/.test(x);
    const c2 = ctx(m);
    const e2 = erroDe(() => c2.comTrava(() => { c2.inserir('CARGA_PESSOAS', { PESSOA: 'C1', NOME: 'X', SUBTURNO: 'A1' }, 'x'); }));
    m.falhar.props = null; m.falhar.planilha = null;
    afirmar(/falha simulada/.test(e2) && !fila(m).CARGA_PESSOAS && ctx(m).listar('CARGA_PESSOAS').length === 0, 'nada confirmado, nada fica: ' + e2);
  });

  caso('cache apagado (ou execução morta antes de gravar o cache) com a tabela na fila: a tabela volta da planilha + cópia de segurança, nunca só da planilha velha', () => {
    const m = mundo(); const s = entrar(m, GERENTE, '5555');
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(1), destino: { dep: 'GRANDEZA', papel: 'SEPARADOR' } });
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(2), destino: { dep: 'MIUDEZA', papel: 'CONFERENTE' } });
    m.cache.clear();                                                   // o CacheService perdeu tudo
    let d = tela(m, s);
    afirmar(d.equipe.length === 2 && fila(m).CARGA_EQUIPE.n === 2, 'voltou das propriedades: ' + d.equipe.length);
    // execucao que grava a copia de seguranca e "morre" antes do cache (o put e o remove falham): o cache fica na versao velha
    m.falhar.cache = (x) => /^(put|remove):buf_tb\|CARGA_EQUIPE/.test(x) || x === 'remove';
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(3), destino: { dep: 'NOBRE', papel: 'CONFERENTE' } });
    m.falhar.cache = null;
    afirmar(fila(m).CARGA_EQUIPE.n === 3, 'a copia de seguranca tem as 3');
    d = tela(m, s);
    afirmar(d.equipe.length === 3, 'a versao velha do cache nao vale (a fila diz outra): ' + d.equipe.length);
    m.cache.clear();
    afirmar(ctx(m).listar('CARGA_EQUIPE').length === 3, 'de novo do zero');
    descer(m);
    afirmar(objetosDaAba(m, 'CARGA_EQUIPE').length === 3 && !Object.keys(fila(m)).length, 'desceu as 3 (sem repetir)');
    // a copia ja desceu mas a fila nao saiu (propriedades falharam na limpeza): descer de novo nao duplica
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(4), destino: { dep: 'PESAVEIS', papel: 'SEPARADOR' } });
    m.falhar.props = (x) => /^(set|delete):.*BFC_(SUJAS|D_)/.test(x);
    const r = descer(m);
    m.falhar.props = null;
    afirmar(objetosDaAba(m, 'CARGA_EQUIPE').length === 4, 'desceu: ' + JSON.stringify(r));
    afirmar(fila(m).CARGA_EQUIPE, 'a fila ficou (a limpeza falhou)');
    m.cache.clear();
    descer(m);
    afirmar(objetosDaAba(m, 'CARGA_EQUIPE').length === 4 && !Object.keys(fila(m)).length, 'descer de novo nao duplica: ' + objetosDaAba(m, 'CARGA_EQUIPE').length);
  });

  caso('propriedades fora do ar na gravação: vai direto para a planilha (com o que já estava na fila), nada se perde', () => {
    const m = mundo(); const s = entrar(m, GERENTE, '5555');
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(1), destino: { dep: 'GRANDEZA', papel: 'SEPARADOR' } });
    m.falhar.props = (x) => /^set:.*BFC_D_/.test(x);
    const r = acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(2), destino: { dep: 'MIUDEZA', papel: 'SEPARADOR' } });
    m.falhar.props = null;
    afirmar(objetosDaAba(m, 'CARGA_EQUIPE').length === 2 && !fila(m).CARGA_EQUIPE && r.buf.p === 0, 'as duas na planilha: ' + objetosDaAba(m, 'CARGA_EQUIPE').length);
    // as propriedades inteiras fora (nem a limpeza da fila passa): a copia do cache "supera" a fila velha
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(3), destino: { dep: 'PESAVEIS', papel: 'SEPARADOR' } });
    m.falhar.props = (x) => /^(set|delete)/.test(x);
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(4), destino: { dep: 'BLOCADO', papel: 'SEPARADOR' } });
    m.falhar.props = null;
    afirmar(objetosDaAba(m, 'CARGA_EQUIPE').length === 4, 'as quatro na planilha');
    afirmar(tela(m, s).equipe.length === 4, 'a tela tem as quatro (a fila velha nao volta por cima)');
    descer(m);
    afirmar(objetosDaAba(m, 'CARGA_EQUIPE').length === 4 && !Object.keys(fila(m)).length, 'sem duplicar, fila limpa');
  });

  caso('fila grande: uma tabela acima de 180 KB vai direto para a planilha; o total acima de 320 KB faz as outras descerem; a loja de 500 KB nunca estoura', () => {
    const m = mundo();
    const texto = (n, l) => (l + '-').repeat(Math.ceil(n / 2)).slice(0, n);
    const lote = (n, tam, campo, extra) => Array.from({ length: n }, (x, i) => Object.assign({ [campo]: texto(tam, String.fromCharCode(65 + (i % 26))) + i }, extra));
    ctx(m).inserirVarios('CARGA_CADASTRO', lote(260, 800, 'VALOR', { TIPO: 'DESTINO' }), 'x');
    afirmar(!fila(m).CARGA_CADASTRO && objetosDaAba(m, 'CARGA_CADASTRO').length === 260, 'tabela grande direto: ' + objetosDaAba(m, 'CARGA_CADASTRO').length);
    ctx(m).inserirVarios('CARGA_PESSOAS', lote(140, 800, 'NOME', { SUBTURNO: 'A1' }), 'x');
    ctx(m).inserirVarios('CARGA_PASSAGEM', lote(140, 800, 'RESUMO', { DATA: '2026-11-25' }), 'x');
    afirmar(fila(m).CARGA_PESSOAS && fila(m).CARGA_PASSAGEM && bytesBfc(m) < 320 * 1024, 'duas na fila: ' + Math.round(bytesBfc(m) / 1024) + ' KB');
    ctx(m).inserirVarios('CARGA_PRESENCA', lote(140, 800, 'OBSERVACAO', { DATA: '2026-11-25', STATUS: 'FALTA' }), 'x');
    afirmar(fila(m).CARGA_PRESENCA && !fila(m).CARGA_PESSOAS && !fila(m).CARGA_PASSAGEM, 'as outras desceram: ' + Object.keys(fila(m)).join());
    afirmar(objetosDaAba(m, 'CARGA_PESSOAS').length === 140 && objetosDaAba(m, 'CARGA_PASSAGEM').length === 140, 'na planilha');
    afirmar(bytesBfc(m) < 320 * 1024 && bytesProps(m) < 500 * 1024, 'propriedades: ' + Math.round(bytesBfc(m) / 1024) + ' KB do buffer, ' + Math.round(bytesProps(m) / 1024) + ' KB no total');
    // cada pedaco da copia cabe no limite de 9 KB por valor (o emulador recusa acima)
    afirmar(chavesBfcD(m).every((k) => Buffer.byteLength(m.props.script[k]) <= 8000), 'pedacos de ate 8000 bytes');
    // com acento (2 bytes por letra): o pedaco conta bytes, nao letras
    ctx(m).inserirVarios('CARGA_CADASTRO', lote(40, 600, 'VALOR', { TIPO: 'HORARIO' }).map((r) => ({ TIPO: r.TIPO, VALOR: r.VALOR.replace(/[A-Z]/g, 'Ç') })), 'x');
    afirmar(chavesBfcD(m).every((k) => Buffer.byteLength(m.props.script[k]) <= 8000) && fila(m).CARGA_CADASTRO, 'acentos');
    descer(m);
    afirmar(objetosDaAba(m, 'CARGA_CADASTRO').length === 300 && objetosDaAba(m, 'CARGA_CADASTRO')[299].VALOR.indexOf('Ç') === 0, 'desceu com acento');
  });

  caso('desligar (BUFFER_CARGA_ATIVO = NAO): a fila desce ANTES e daí em diante tudo vai direto; se a descida falhar, a tabela continua no buffer; religar não lê cópia velha', () => {
    const m = mundo(); const s = entrar(m, GERENTE, '5555');
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(1), destino: { dep: 'GRANDEZA', papel: 'SEPARADOR' } });
    m.props.script.BUFFER_CARGA_ATIVO = 'NAO';
    // a planilha fora do ar na hora de descer: a gravacao nova continua no buffer (nada preso, nada perdido)
    m.falhar.planilha = (x) => /^setValues:CARGA_EQUIPE$/.test(x);
    const r0 = acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(2), destino: { dep: 'MIUDEZA', papel: 'SEPARADOR' } });
    m.falhar.planilha = null;
    afirmar(fila(m).CARGA_EQUIPE && fila(m).CARGA_EQUIPE.n === 2 && r0.buf.a === 0, 'continuou no buffer: ' + JSON.stringify(fila(m)));
    const r = acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(3), destino: { dep: 'BLOCADO', papel: 'SEPARADOR' } });
    afirmar(!Object.keys(fila(m)).length && !chavesBfcD(m).length, 'a fila desceu: ' + m.props.script.BFC_SUJAS);
    afirmar(objetosDaAba(m, 'CARGA_EQUIPE').length === 3 && r.buf.p === 0 && r.buf.a === 0, 'as tres na planilha (a terceira direto)');
    afirmar(!m.cache.has('buf_tb|CARGA_EQUIPE'), 'a copia do buffer saiu (a planilha andou sem ele)');
    afirmar(tela(m, s).equipe.length === 3, 'tela');
    delete m.props.script.BUFFER_CARGA_ATIVO;
    afirmar(tela(m, s).equipe.length === 3, 'religado: le a planilha de agora');
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(4), destino: { dep: 'BLOCADO', papel: 'SEPARADOR' } });
    afirmar(fila(m).CARGA_EQUIPE && objetosDaAba(m, 'CARGA_EQUIPE').length === 3 && tela(m, s).equipe.length === 4, 'de volta ao buffer');
  });

  caso('ao vivo: cada gravação no buffer muda a geração na hora (as outras telas e a TV veem no próximo "ao vivo", ≤ 6 s), antes da descida; a descida não pisca a tela', () => {
    const m = mundo(); const s = entrar(m, GERENTE, '5555'); const tv = entrar(m, CONSULTA, '7777');
    const g0 = acao(m, tv, 'geracaoCarga', {}).g;
    acao(m, s, 'equipamentoCarga', { tipo: 'CARRINHO', numero: 1, estado: 'USO' });
    const g1 = acao(m, tv, 'geracaoCarga', {});
    afirmar(g1.g !== g0 && g1.buf.p >= 1, 'mudou: ' + g0 + ' -> ' + g1.g);
    afirmar(tela(m, tv).equipamentos.find((e) => e.tipo === 'CARRINHO' && e.numero === 1).estado === 'USO', 'a TV ve antes da descida');
    acao(m, s, 'carregamentoCarga', { op: 'salvar', carga: '900001', box: 4 });
    const g2 = acao(m, tv, 'geracaoCarga', {});
    afirmar(g2.g !== g1.g && g2.buf.p === g1.buf.p + 1, 'carregamento');
    descer(m);
    const g3 = acao(m, tv, 'geracaoCarga', {});
    afirmar(g3.g === g2.g && g3.buf.p === 0, 'a descida nao muda a geracao (nada mudou na tela)');
    const html = require('fs').readFileSync(path.join(PASTA, 'Carga.html'), 'utf8');
    afirmar(/intervalo: 6000/.test(html) && /cgAtualizarSeloBuffer\(r\.buf\)/.test(html), 'a tela pergunta de 6 em 6 s e atualiza o selo');
  });

  caso('cache fatiado: tabela grande (CARGA_CARREGAMENTO com HISTORICO) fica em pedaços de até 90 KB e volta inteira sem abrir a planilha; tabela grande demais sai do buffer', () => {
    const m = mundo();
    const hist = JSON.stringify(Array.from({ length: 30 }, (x, i) => ['2026-11-25T0' + (i % 10) + ':00:00', 'Coordenadora do Turno', 'box ' + i + ' · chegou · carregando']));
    ctx(m).inserirVarios('CARGA_CARREGAMENTO', Array.from({ length: 160 }, (x, i) => ({ CARGA: String(900000 + i), BOX: String(1 + i % 26), ETAPA: 'BOX', HISTORICO: hist })), 'x');
    const cab = m.cache.get('buf_tb|CARGA_CARREGAMENTO');
    afirmar(cab && /^P\|/.test(cab.v), 'fatiado: ' + (cab && cab.v.slice(0, 30)));
    const fatias = [...m.cache.keys()].filter((k) => k.indexOf('buf_tb|CARGA_CARREGAMENTO|') === 0);
    afirmar(fatias.length >= 3 && fatias.every((k) => Buffer.byteLength(m.cache.get(k).v) <= 100 * 1024), 'fatias ' + fatias.length);
    const p0 = m.chamadas.planilha;
    const c = ctx(m);
    afirmar(c.listar('CARGA_CARREGAMENTO').length === 160 && m.chamadas.planilha === p0, 'voltou inteira do cache (' + (m.chamadas.planilha - p0) + ' idas a planilha)');
    afirmar(c.cgCarregamentos_()[5].hist.length === 30, 'historico');
    // uma fatia venceu: tudo vale nada (relido da planilha, dentro da trava)
    m.cache.delete(fatias[1]);
    afirmar(ctx(m).listar('CARGA_CARREGAMENTO').length === 160, 'relido');
    // grande demais (mais de 24 fatias): o buffer devolve 'grande' e a tabela segue o caminho de sempre
    const c2 = ctx(m);
    const st = { k: 'TESTE', t: 'CARGA_CADASTRO', v: 'abc', supera: '', c: ['ID', 'VALOR'], l: Array.from({ length: 2300 }, (x, i) => ({ v: { ID: 'X' + i, VALOR: 'y'.repeat(1000) }, l: i + 2, m: null })) };
    afirmar(c2.bufGravarCache_(st) === 'grande' && m.cache.get('buf_g|TESTE'), 'grande');
  });

  caso('leitores fora do listar: o histórico (incluirExcluidos) e as migrações descem a fila antes; "Atualizar dados" desce e relê; obter() passa pelo buffer', () => {
    const m = mundo(); const s = entrar(m, GERENTE, '5555');
    const id = ctx(m).inserir('CARGA_EQUIPAMENTOS', { TIPO: 'PALETEIRA', DEPOSITO: '', NUMERO: '13', ESTADO: 'LIVRE' }, 'x');
    afirmar(ctx(m).obter('CARGA_EQUIPAMENTOS', id).NUMERO === '13', 'obter');
    const todos = ctx(m).listar('CARGA_EQUIPAMENTOS', true);
    afirmar(todos.some((r) => r.ID === id) && !fila(m).CARGA_EQUIPAMENTOS, 'incluirExcluidos: desceu e leu a planilha');
    // sincronizarEsquema (migracao): desce antes, pausa, as copias saem
    ctx(m).inserir('CARGA_CADASTRO', { TIPO: 'DESTINO', VALOR: 'ALAGOINHAS' }, 'x');
    ctx(m).sincronizarEsquema();
    afirmar(!Object.keys(fila(m)).length && objetosDaAba(m, 'CARGA_CADASTRO').length === 1 && !m.cache.has('buf_tb|CARGA_CADASTRO'), 'sincronizarEsquema desceu');
    // garantirEsquema com versao velha: desce antes, migra direto, as copias saem; o buffer volta depois
    ctx(m).inserir('CARGA_CADASTRO', { TIPO: 'DESTINO', VALOR: 'SERRINHA' }, 'x');
    m.props.script.VERSAO_ESQUEMA = '8.15';
    ctx(m).garantirEsquema();
    afirmar(m.props.script.VERSAO_ESQUEMA === '8.16' && objetosDaAba(m, 'CARGA_CADASTRO').length === 2 && !Object.keys(fila(m)).length, 'garantirEsquema');
    ctx(m).inserir('CARGA_CADASTRO', { TIPO: 'DESTINO', VALOR: 'CRUZ' }, 'x');
    afirmar(fila(m).CARGA_CADASTRO, 'buffer de volta depois da migracao');
    // "Atualizar dados": desce e rele (a mao na planilha aparece)
    acao(m, s, 'atualizarDados', {});
    afirmar(!Object.keys(fila(m)).length && objetosDaAba(m, 'CARGA_CADASTRO').length === 3, 'atualizar dados desceu');
  });

  caso('edição à mão na planilha: célula que o GSL não mexeu fica; linha nova digitada fica; a mesma célula mexida pelos dois volta ao valor do GSL (documentado)', () => {
    const m = mundo(); const s = entrar(m, GERENTE, '5555');
    const a = aba(m, 'CARGA_EQUIPAMENTOS');
    const cab = a.dados[0];
    const eq = ctx(m).listar('CARGA_EQUIPAMENTOS');
    const l5 = eq[5]._linha - 1;
    a.dados[l5][cab.indexOf('OBSERVACAO')] = 'escrito a mao';          // a mao, na planilha
    a.dados[l5][cab.indexOf('NUMERO')] = '99';                          // a mao, e o GSL vai mexer na mesma celula
    const nova = cab.map((c) => ({ ID: 'CAR-A-MAO', TIPO: 'CARRINHO', DEPOSITO: 'MIUDEZA', NUMERO: '36', ESTADO: 'LIVRE', EXCLUIDO: 'NAO' }[c] || ''));
    a.dados[a.ultimaLinha()] = nova;                                   // linha digitada no fim
    ctx(m).atualizar('CARGA_EQUIPAMENTOS', eq[5].ID, { ESTADO: 'MANUTENCAO', NUMERO: '6' }, 'x');
    descer(m);
    const depois = objetosDaAba(m, 'CARGA_EQUIPAMENTOS');
    const r5 = depois.find((r) => r.ID === eq[5].ID);
    afirmar(r5.OBSERVACAO === 'escrito a mao' && r5.ESTADO === 'MANUTENCAO' && r5.NUMERO === '6', 'mescla por celula: ' + JSON.stringify(r5));
    afirmar(depois.some((r) => r.ID === 'CAR-A-MAO') && depois.length === 66, 'a linha digitada ficou: ' + depois.length);
    // depois da descida a copia e remontada da planilha: a tela ja ve o que foi digitado
    afirmar(ctx(m).listar('CARGA_EQUIPAMENTOS').some((r) => r.ID === 'CAR-A-MAO') && ctx(m).obter('CARGA_EQUIPAMENTOS', eq[5].ID).OBSERVACAO === 'escrito a mao', 'a copia remontada');
    // atualizar um ID que nao esta no buffer (so na planilha, excluido): o caminho direto acha, como antes
    a.dados[a.ultimaLinha()] = cab.map((c) => ({ ID: 'CAR-VELHO', TIPO: 'CARRINHO', NUMERO: '37', EXCLUIDO: 'SIM' }[c] || ''));
    ctx(m).atualizar('CARGA_EQUIPAMENTOS', 'CAR-VELHO', { OBSERVACAO: 'historico' }, 'x');
    afirmar(objetosDaAba(m, 'CARGA_EQUIPAMENTOS').find((r) => r.ID === 'CAR-VELHO').OBSERVACAO === 'historico', 'o historico continua atualizavel');
    afirmar(/nao encontrado/.test(erroDe(() => ctx(m).atualizar('CARGA_EQUIPAMENTOS', 'NAO-EXISTE', { ESTADO: 'X' }, 'x'))), 'ID inexistente: o mesmo erro de antes');
  });

  caso('filiais: cada filial tem a sua fila e a sua cópia (chave com a filial), e a descida grava cada uma no banco dela', () => {
    const m = mundo(); const s = entrar(m, DONO, '4321');
    acao(m, s, 'salvarFilial', { nome: 'CD Salvador', cidade: 'Salvador', codigo: 'SSA', paineis: { carga: 'ATIVO' } });
    descer(m);
    const c = ctx(m);
    const ssa = c.listarFiliais().find((f) => f.codigo === 'SSA');
    c.inserir('CARGA_EQUIPE', { PESSOA: 'CF1', NOME: 'Feira', DEPOSITO: 'GRANDEZA', PAPEL: 'SEPARADOR' }, 'x');
    const c2 = ctx(m); c2.definirFilial('SSA');
    c2.inserir('CARGA_EQUIPE', { PESSOA: 'CS1', NOME: 'Salvador', DEPOSITO: 'NOBRE', PAPEL: 'SEPARADOR' }, 'x');
    afirmar(fila(m).CARGA_EQUIPE && fila(m).SSA_CARGA_EQUIPE && fila(m).SSA_CARGA_EQUIPE.f === 'SSA' && m.props.script.BFC_D_SSA_CARGA_EQUIPE_N, 'filas separadas: ' + Object.keys(fila(m)).join());
    afirmar(ctx(m).listar('CARGA_EQUIPE').map((r) => r.PESSOA).join() === 'CF1', 'Feira so ve Feira');
    const c3 = ctx(m); c3.definirFilial('SSA');
    afirmar(c3.listar('CARGA_EQUIPE').map((r) => r.PESSOA).join() === 'CS1', 'Salvador so ve Salvador');
    // a descida de quem esta em Salvador grava as duas, cada uma no seu banco
    const c4 = ctx(m); c4.definirFilial('SSA');
    const r = c4.sincronizarBufferCarga_();
    afirmar(r.tabelas === 2 && !Object.keys(fila(m)).length, 'desceu as duas: ' + JSON.stringify(r));
    afirmar(objetosDaAba(m, 'CARGA_EQUIPE').map((x) => x.PESSOA).join() === 'CF1' && objetosDaAba(m, 'CARGA_EQUIPE', ssa.bancoId).map((x) => x.PESSOA).join() === 'CS1', 'cada uma no seu banco');
  });

  caso('o gatilho (aquecerCache, de 5 em 5 min) desce a fila também de madrugada; sem fila não abre a planilha', () => {
    const m = mundo({ agora: '2026-11-26T02:10:00-03:00' }); const s = entrar(m, GERENTE, '5555');
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(1), destino: { dep: 'GRANDEZA', papel: 'SEPARADOR' } });
    const gat = ctx(m).ScriptApp.newTrigger('aquecerCache').timeBased().everyMinutes(5).create();
    const r = chamar(m, '', 'aquecerCache', { triggerUid: gat.getUniqueId() });
    afirmar(r.ok && /fora de horario/.test(r.valor.pulou) && r.valor.buffer.tabelas === 1, 'madrugada: ' + JSON.stringify(r.valor || r.erro));
    afirmar(!Object.keys(fila(m)).length && objetosDaAba(m, 'CARGA_EQUIPE').length === 1, 'desceu');
    const p0 = m.chamadas.planilha, q0 = m.chamadas.props;
    // (o aquecimento acerta o proprio gatilho para 5 em 5 min: o ID pode ter mudado)
    const gat2 = m.gatilhos.find((g) => g.fn === 'aquecerCache');
    const r2 = chamar(m, '', 'aquecerCache', { triggerUid: gat2.id });
    afirmar(r2.ok && r2.valor.buffer.tabelas === 0 && m.chamadas.planilha === p0, 'sem fila, sem planilha (' + (m.chamadas.planilha - p0) + ' idas; ' + (m.chamadas.props - q0) + ' as propriedades) ' + JSON.stringify(r2.valor || r2.erro));
    const sel = chamar(m, CONSULTA, 'acaoSincronizarBufferCarga', { email: CONSULTA, perfil: 'ADMIN' });
    afirmar(!sel.ok && /Acesso negado/.test(sel.erro.message), 'a acao direta pelo console e barrada');
  });

  caso('selo "Sincronizar": quem edita desce a fila na hora; quem só vê não', () => {
    const m = mundo(); const s = entrar(m, GERENTE, '5555'); const con = entrar(m, CONSULTA, '7777');
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(1), destino: { dep: 'GRANDEZA', papel: 'SEPARADOR' } });
    afirmar(/só para ver|permiss/i.test(erroDe(() => acao(m, con, 'sincronizarBufferCarga', {}))), 'consulta nao sincroniza');
    const r = acao(m, s, 'sincronizarBufferCarga', {});
    afirmar(r.buf.p === 0 && /1 alteração gravada/.test(r.recado) && objetosDaAba(m, 'CARGA_EQUIPE').length === 1, JSON.stringify(r));
    afirmar(/já estava em dia/.test(acao(m, s, 'sincronizarBufferCarga', {}).recado), 'em dia');
  });

  /* ------------------------------------------------------------------ */
  /* A MEDIDA: antes (direto na planilha) x depois (buffer)               */
  /* ------------------------------------------------------------------ */
  caso('medida (modelo de latência do Google no emulador): o tempo do servidor das ações típicas antes x depois; a ação no buffer não abre a planilha', () => {
    // Modelo (ms por ida): planilha 150, openById 500, flush 300; cache 15; propriedades 40. E um modelo, nao o Google.
    const LAT = { planilha: 150, 'planilha:openById': 500, 'planilha:flush': 300, cache: 15, props: 40 };
    const medir = (comBuffer) => {
      const m = mundo();
      if (!comBuffer) m.props.script.BUFFER_CARGA_ATIVO = 'NAO';
      const s = entrar(m, GERENTE, '5555');
      // aquece (como em producao: sessao, parametros e as copias ja no cache)
      acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(90), destino: { dep: 'GRANDEZA', papel: 'SEPARADOR' } });
      acao(m, s, 'carregamentoCarga', { op: 'salvar', carga: '900090', box: 20 });
      tela(m, s);
      m.latencia = LAT;
      const linhas = [];
      const uma = (rotulo, nome, params) => {
        const c0 = Object.assign({}, m.chamadas);
        const t0 = Date.now();
        const x = acaoBruta(m, s, nome, params);
        const total = Date.now() - t0;
        if (x.ok === false) throw new Error(nome + ': ' + x.erro);
        linhas.push({ rotulo, srv: x._srv ? x._srv.ms : -1, total, planilha: m.chamadas.planilha - c0.planilha, cache: m.chamadas.cache - c0.cache, props: m.chamadas.props - c0.props, r: x });
        return x;
      };
      uma('mover pessoa', 'moverPessoaCarga', { pessoa: pessoa(1), destino: { dep: 'NOBRE', papel: 'CONFERENTE' } });
      uma('salvar alocação (5 em lote)', 'edicaoEquipeCarga', { ops: [2, 3, 4, 5, 6].map((i) => ({ tipo: 'mover', pessoa: pessoa(i), destino: { dep: 'MIUDEZA', papel: 'SEPARADOR' }, de: null })) });
      const sal = uma('carregamento: registrar', 'carregamentoCarga', { op: 'salvar', carga: '900001', box: 3 });
      uma('carregamento: chegou', 'carregamentoCarga', { op: 'chegou', id: sal.id });
      uma('carregamento: box', 'carregamentoCarga', { op: 'box', id: sal.id, box: 5 });
      uma('equipamento', 'equipamentoCarga', { tipo: 'CARRINHO', numero: 2, estado: 'USO' });
      m.latencia = null;
      return linhas;
    };
    const antes = medir(false), depois = medir(true);
    console.log('        ação                          antes: servidor (idas planilha/cache/prop)   depois: servidor (idas planilha/cache/prop)');
    antes.forEach((a, i) => {
      const d = depois[i];
      console.log('        ' + a.rotulo.padEnd(30) + String(a.srv).padStart(6) + ' ms (' + a.planilha + '/' + a.cache + '/' + a.props + ')' + ''.padEnd(24 - String(a.planilha + a.cache + a.props).length) +
        String(d.srv).padStart(6) + ' ms (' + d.planilha + '/' + d.cache + '/' + d.props + ')');
    });
    depois.forEach((d) => afirmar(d.planilha === 0, d.rotulo + ': a ação no buffer abriu a planilha ' + d.planilha + ' vezes'));
    depois.forEach((d, i) => afirmar(d.srv > 0 && d.srv < antes[i].srv, d.rotulo + ': ' + d.srv + ' ms x ' + antes[i].srv + ' ms'));
    // cota das propriedades: escritas por clique (setProperties + deleteProperty)
    const m = mundo(); const s = entrar(m, GERENTE, '5555');
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(1), destino: { dep: 'NOBRE', papel: 'CONFERENTE' } });
    const contar = () => m.chamadas.props;
    const q0 = contar();
    acao(m, s, 'moverPessoaCarga', { pessoa: pessoa(2), destino: { dep: 'NOBRE', papel: 'CONFERENTE' } });
    console.log('        propriedades por clique (leituras + escritas, inclusive a geração que já existia): ' + (contar() - q0));
  });

  const ok = resultados.filter(Boolean).length;
  console.log('\n' + ok + '/' + resultados.length + ' casos ok');
  process.exit(ok === resultados.length ? 0 : 1);
}
rodar();
