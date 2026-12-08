/**
 * BUFFER DA SITUACAO DE CARGA — o "Agente Sincronizador" (28/11).
 *
 * O gerente: "cada clique na Situacao de Carga demora". O motivo: cada
 * gravacao abria a planilha (SpreadsheetApp), escrevia, esperava o flush e
 * so entao a tela recebia a resposta. O Firebase e barrado pelo firewall e
 * servidor local nao passa na governanca: tudo fica dentro do GSL.
 *
 * O QUE MUDA. As 10 tabelas leves da Situacao de Carga (BUF_TABELAS) passam a
 * ser gravadas primeiro na memoria do servidor:
 *
 *   CacheService      a tabela inteira (so as linhas vivas e as mexidas desde a
 *                     ultima descida), chave buf_tb|<filial><TABELA>, 6 h. E daqui
 *                     que as telas leem. Fatiada em pedacos de 90 KB (o limite e
 *                     100 KB por valor).
 *   PropertiesService a COPIA DE SEGURANCA: so as linhas mexidas desde a ultima
 *                     descida (BFC_D_<chave>_N + BFC_D_<chave>_0..k, pedacos de ate
 *                     8.000 bytes) e a fila (BFC_SUJAS). Uma gravacao so e
 *                     confirmada para a tela depois que esta copia foi gravada.
 *   A planilha        recebe tudo de uma vez, a cada 5 minutos (o gatilho
 *                     aquecerCache, de 5h a 21h e tambem de madrugada), no botao
 *                     "Sincronizar" da tela, ou na hora quando a fila fica grande.
 *
 * A DESCIDA (sincronizarBufferCarga_) e uma MESCLA, nao uma copia: para cada
 * linha mexida, so as colunas mexidas sao escritas na linha dela (achada pelo
 * numero da linha e conferida pelo ID); linha nova entra no fim. As linhas que o
 * GSL nao mexeu ficam como estao na planilha, e a planilha resultante e a mesma
 * que as gravacoes diretas teriam deixado (o teste testes/buffer.js confere).
 * Depois da descida a copia do cache e remontada da propria planilha (o que
 * alguem digitou a mao em outra celula aparece).
 *
 * NAO MEXA A MAO NESTAS 10 ABAS ENTRE UMA DESCIDA E OUTRA: uma celula que o GSL
 * tambem mudou nesse intervalo volta ao valor do GSL na descida. Para corrigir
 * algo a mao: Sincronizar (selo "Planilha em dia"), editar, e "Atualizar dados".
 *
 * TRAVA. Toda gravacao roda dentro do comTrava; a memoria desta execucao
 * (_bufMem) cai quando a trava e pega (outra execucao pode ter gravado) e a
 * tabela e relida do cache conferindo a versao com a fila das propriedades.
 *
 * SEGURANCA DOS DADOS. Cache sumiu com a tabela na fila: a tabela e remontada
 * da planilha + as linhas da copia de seguranca (nunca so da planilha velha).
 * Copia grande (> 180 KB numa tabela, > 320 KB no total — a loja aceita 500 KB):
 * desce para a planilha na hora. Propriedades fora do ar: idem.
 *
 * DESLIGAR. Propriedade do script BUFFER_CARGA_ATIVO = NAO: a fila desce na
 * proxima chamada e dai em diante tudo vai direto para a planilha (como antes).
 */
const BUILD_BUFFER_CARGA = '2026.12.08';   // carimbo da entrega — ver APP.build no Codigo.gs

const BUF_TABELAS = {
  CARGA_EQUIPE: 1, CARGA_EQUIPAMENTOS: 1, CARGA_SEQUENCIA: 1, CARGA_PRESENCA: 1, CARGA_PASSAGEM: 1,
  CARGA_BOXES: 1, CARGA_CARREGAMENTO: 1, CARGA_PESSOAS: 1, CARGA_ALOCACOES: 1, CARGA_CADASTRO: 1
};
const BUF_TTL = 21600;                    // 6 h, o maximo do CacheService
const BUF_FATIA_PROP = 8000;              // bytes por propriedade (o limite e 9 KB por valor)
const BUF_FATIA_CACHE = 90000;            // bytes por valor do cache (o limite e 100 KB)
const BUF_MAX_FATIAS_CACHE = 24;          // ~2 MB: tabela maior que isso fica fora do buffer
const BUF_LIMITE_TOTAL = 320 * 1024;      // fila de todas as tabelas (a loja de propriedades aceita 500 KB)
const BUF_LIMITE_TABELA = 180 * 1024;     // fila de uma tabela so
const BUF_LOTE_LOG = 50;                  // o balde do LOG desce a cada 50 linhas (era 10) nas tabelas do buffer

var _bufMem = {};          // chave da tabela -> estado (so nesta execucao)
var _bufCopias = {};       // chave|versao|todos -> lista entregue ao listar (copias rasas)
var _bufPausado = false;   // migracao do banco em andamento: tudo direto na planilha
var _bufGravando = false;  // o proprio buffer chamando limparCache (nao descartar a copia)
var _bufDesligando = false;
/*
 * Gravacoes feitas DENTRO de uma trava de fora (o Salvar da alocacao em lote: 5, 50, 300 pessoas numa trava so):
 * a copia de seguranca e o cache de cada tabela saem UMA vez, no fim da trava de fora (comTrava chama
 * bufGravarPendentes_ antes de soltar a trava e antes de responder). Uma escrita de propriedade por tabela,
 * nao uma por pessoa.
 */
var _bufPendentes = {};

/* ------------------------------------------------------------------ */
/* LIGADO? QUAL TABELA? QUAL CHAVE?                                    */
/* ------------------------------------------------------------------ */

function bufAtivo_() {
  if (_bufPausado) return false;
  const v = String(prop('BUFFER_CARGA_ATIVO', 'SIM')).toUpperCase().replace('Ã', 'A').trim();
  return ['NAO', 'N', 'FALSE', '0', 'DESLIGADO'].indexOf(v) === -1;
}

/*
 * true = esta tabela passa pelo buffer. Desligado (ou pausado): a fila desta tabela desce antes de a
 * gravacao ir direto para a planilha. Se a descida falhar, a tabela continua no buffer — nunca fica dado
 * preso nas propriedades com a planilha andando por fora.
 */
function bufUsaTabela_(tabela) {
  const t = String(tabela || '').toUpperCase();
  if (!BUF_TABELAS[t]) return false;
  if (bufAtivo_()) return true;
  if (_bufDesligando) return false;
  const pk = bufChaveProp_(t);
  if (!bufSujas_()[pk]) return false;
  _bufDesligando = true;
  try { sincronizarBufferCarga_({ forcar: true }); } catch (e) { /* fica no buffer */ } finally { _bufDesligando = false; }
  return !!bufSujas_()[pk];
}

/* SSA|CARGA_EQUIPE (a filial entra na chave, como no cache das tabelas: espacoDaTabela). */
function bufChaveTabela_(tabela) { return espacoDaTabela(tabela) + String(tabela).toUpperCase(); }
function bufChaveProp_(tabela) { return bufChaveTabela_(tabela).replace(/\|/g, '_'); }
function bufFilialDaChave_(tabela) { return espacoDaTabela(tabela).replace(/\|/g, ''); }

function bufVersao_() {
  return Date.now().toString(36) + Math.floor(Math.random() * 1679616).toString(36);
}

/* As propriedades desta execucao (a mesma foto do prop(); dentro da trava, relida na entrada). */
function bufProps_() { prop('BFC_SUJAS', ''); return _props || {}; }
function bufSujas_() {
  try { return JSON.parse(prop('BFC_SUJAS', '{}')) || {}; } catch (e) { return {}; }
}

/* A memoria desta execucao. Dentro da trava ela e a verdade (ninguem mais grava); na entrada da trava cai (comTrava). */
function bufLimparMemoria_(forcar) {
  if (_travaAberta > 0 && !forcar) return;
  _bufMem = {};
  _bufCopias = {};
  if (forcar) _bufPendentes = {};
}

/* A chave das propriedades e a filial do estado (guardadas na chave dele: valem em qualquer filial em uso). */
function bufPkDe_(st) { return String(st.k).replace(/\|/g, '_'); }
function bufFDe_(st) { const i = String(st.k).indexOf('|'); return i === -1 ? '' : String(st.k).slice(0, i); }

/* Fim da trava de fora: a copia de seguranca (e o cache) do que foi gravado dentro dela. Erro sobe (a tela nao recebe "ok"). */
function bufGravarPendentes_() {
  const ks = Object.keys(_bufPendentes);
  if (!ks.length) return;
  const antes = _filialDaVez;
  let erro = null;
  try {
    ks.forEach(function (k) {
      const novo = _bufPendentes[k];
      delete _bufPendentes[k];
      try {
        const f = bufFDe_(novo);
        if (f !== String(_filialDaVez || '')) definirFilial(f);
        _bufMem[k] = bufPersistir_(novo);
      } catch (e) { delete _bufMem[k]; if (!erro) erro = e; }
    });
  } finally {
    if (_filialDaVez !== antes) definirFilial(antes);
  }
  if (erro) throw erro;
}

/* ------------------------------------------------------------------ */
/* TEXTO: BYTES, FATIAS, VALORES                                       */
/* ------------------------------------------------------------------ */

function bufBytes_(s) {
  s = String(s);
  if (!/[^\x00-\x7f]/.test(s)) return s.length;
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xD800 && c <= 0xDBFF) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

/* Pedacos de no maximo `max` bytes em UTF-8 (sem partir um caractere). */
function bufFatiar_(s, max) {
  s = String(s);
  const saida = [];
  if (!/[^\x00-\x7f]/.test(s)) {
    for (let i = 0; i < s.length; i += max) saida.push(s.substring(i, i + max));
    if (!saida.length) saida.push('');
    return saida;
  }
  let ini = 0, n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const par = c >= 0xD800 && c <= 0xDBFF;
    const b = c < 0x80 ? 1 : (c < 0x800 ? 2 : (par ? 4 : 3));
    if (n + b > max) { saida.push(s.substring(ini, i)); ini = i; n = 0; }
    n += b;
    if (par) i++;
  }
  saida.push(s.substring(ini));
  return saida;
}

/*
 * Valor de celula para o buffer: Date vira texto (aaaa-mm-ddThh:mm:ss, a hora do CD; 08/12: DATA vira aaaa-mm-dd
 * e CRIADO_EM/ATUALIZADO_EM dd/mm/aaaa hh:mm:ss, o formato que o GSL grava — ver textoDaCelula_); vazio vira ''.
 */
function bufValor_(v, coluna) {
  if (v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    if (isNaN(v.getTime())) return '';
    return coluna ? textoDaCelula_(coluna, v) : Utilities.formatDate(v, fuso(), "yyyy-MM-dd'T'HH:mm:ss");
  }
  if (typeof v === 'object') return String(v);
  return v;
}

function bufSuja_(x) { return !!(x && x.m && (x.m === '*' || Object.keys(x.m).length)); }
function bufQuantasSujas_(st) { let n = 0; st.l.forEach(function (x) { if (bufSuja_(x)) n++; }); return n; }

/*
 * O estado de uma tabela: { k, t, v (versao), supera, c (colunas da aba), l: [{ v: {COL: valor}, l: linha na
 * planilha (0 = ainda nao desceu), m: null | '*' (linha nova) | { COL: 1 } (colunas mexidas) }] }.
 * Texto: { v, s, c, r: [[linha, 0 | 1 | [indices das colunas mexidas], [valores na ordem de c]]] }.
 */
function bufSerializar_(st, soSujas) {
  const idx = {};
  st.c.forEach(function (c, i) { if (c && idx[c] === undefined) idx[c] = i; });
  const r = [];
  st.l.forEach(function (x) {
    const suja = bufSuja_(x);
    if (soSujas && !suja) return;
    const m = !suja ? 0 : (x.m === '*' ? 1 : Object.keys(x.m).map(function (c) { return idx[c]; }).filter(function (i) { return i !== undefined; }));
    r.push([x.l || 0, m, st.c.map(function (c) { return c && x.v[c] !== undefined ? x.v[c] : ''; })]);
  });
  return JSON.stringify({ v: st.v, s: st.supera || '', c: st.c, r: r });
}

function bufDesserializar_(texto, tabela, k) {
  const o = JSON.parse(texto);
  if (!o || !Array.isArray(o.c) || !Array.isArray(o.r)) throw new Error('copia do buffer ilegivel');
  const l = o.r.map(function (x) {
    const v = {};
    o.c.forEach(function (c, i) { if (c) v[c] = (x[2] && x[2][i] !== undefined && x[2][i] !== null) ? x[2][i] : ''; });
    let m = null;
    if (x[1] === 1) m = '*';
    else if (Array.isArray(x[1]) && x[1].length) { m = {}; x[1].forEach(function (i) { if (o.c[i]) m[o.c[i]] = 1; }); }
    return { v: v, l: Number(x[0]) || 0, m: m };
  });
  return { k: k, t: tabela, v: String(o.v || ''), supera: String(o.s || ''), c: o.c.map(String), l: l };
}

/* ------------------------------------------------------------------ */
/* CACHE (a copia que as telas leem)                                   */
/* ------------------------------------------------------------------ */

/* null = nao esta no cache · { grande: true } = tabela grande demais para o buffer · estado */
function bufLerCache_(k, tabela) {
  const ch = 'buf_tb|' + k, cg = 'buf_g|' + k;
  let r = {};
  try { r = CacheService.getScriptCache().getAll([ch, cg]) || {}; } catch (e) { return null; }
  if (r[cg]) return { grande: true, k: k, t: tabela };
  const cab = r[ch];
  if (!cab) return null;
  let texto = cab, versao = '';
  if (cab.charAt(0) !== '{') {
    const m = /^P\|([0-9a-z]+)\|(\d+)$/.exec(cab);
    if (!m) return null;
    versao = m[1];
    const nomes = [];
    for (let i = 0; i < Number(m[2]); i++) nomes.push(ch + '|' + versao + ':' + i);
    let p = {};
    try { p = CacheService.getScriptCache().getAll(nomes) || {}; } catch (e) { return null; }
    texto = '';
    for (let i = 0; i < nomes.length; i++) {
      if (p[nomes[i]] === undefined || p[nomes[i]] === null) return null;   // uma fatia venceu: tudo vale nada
      texto += p[nomes[i]];
    }
  }
  try {
    const st = bufDesserializar_(texto, tabela, k);
    if (versao && st.v !== versao) return null;
    return st;
  } catch (e) { return null; }
}

/* true · false (o cache recusou: a copia velha sai, ninguem le dado velho) · 'grande' */
function bufGravarCache_(st) {
  const k = st.k, ch = 'buf_tb|' + k;
  const cache = CacheService.getScriptCache();
  try {
    const texto = bufSerializar_(st, false);
    if (bufBytes_(texto) <= BUF_FATIA_CACHE) { cache.put(ch, texto, BUF_TTL); return true; }
    const pedacos = bufFatiar_(texto, BUF_FATIA_CACHE);
    if (pedacos.length > BUF_MAX_FATIAS_CACHE) {
      cache.remove(ch);
      cache.put('buf_g|' + k, '1', BUF_TTL);
      return 'grande';
    }
    const mapa = {};
    pedacos.forEach(function (p, i) { mapa[ch + '|' + st.v + ':' + i] = p; });
    cache.putAll(mapa, BUF_TTL);
    cache.put(ch, 'P|' + st.v + '|' + pedacos.length, BUF_TTL);   // o cabecalho por ultimo: so aponta para fatias que ja estao la
    return true;
  } catch (e) {
    try { cache.remove(ch); } catch (x) { /* o cabecalho velho venceria sozinho */ }
    console.error('GSL buffer: o cache recusou ' + k + ': ' + ((e && e.message) || e));
    return false;
  }
}

/* Gravacao direta na planilha (buffer desligado, migracao, ID fora do buffer): a copia desta tabela sai. */
function bufDescartarCopia_(tabela) {
  const k = bufChaveTabela_(tabela);
  delete _bufMem[k];
  try { CacheService.getScriptCache().remove('buf_tb|' + k); } catch (e) { /* vence sozinha */ }
}
function bufDescartarCopias_() {
  const ks = Object.keys(BUF_TABELAS).map(bufChaveTabela_);
  ks.forEach(function (k) { delete _bufMem[k]; });
  _bufCopias = {};
  try {
    CacheService.getScriptCache().removeAll(ks.map(function (k) { return 'buf_tb|' + k; }).concat(ks.map(function (k) { return 'buf_g|' + k; })));
  } catch (e) { /* vencem sozinhas */ }
}

/* limparCache(tabela) de quem gravou na planilha sem passar pelo buffer: a copia do buffer nao vale mais. */
function bufAoGravarDireto_(tabela) {
  const t = String(tabela || '').toUpperCase();
  if (BUF_TABELAS[t] && !_bufGravando) bufDescartarCopia_(t);
}

/* limparCache() sem tabela ("Atualizar dados", instalacao, migracao): a fila desce e as copias saem (relidas da planilha). */
function bufAoLimparTudo_() {
  if (_bufGravando) return;
  try { sincronizarBufferCarga_({ forcar: true }); } catch (e) { /* a fila continua nas propriedades */ }
  bufDescartarCopias_();
}

/* ------------------------------------------------------------------ */
/* PROPRIEDADES (a copia de seguranca: so as linhas mexidas)           */
/* ------------------------------------------------------------------ */

function bufChavesProps_(pk, atual) {
  const re = new RegExp('^BFC_D_' + pk.replace(/[^\w]/g, '') + '_(N|\\d+)$');
  return Object.keys(atual || {}).filter(function (k) { return re.test(k); });
}

/* Bytes do buffer nas propriedades (chave + valor), sem as chaves da tabela `semPk`. */
function bufTamanhoProps_(semPk) {
  const atual = bufProps_();
  const fora = {};
  if (semPk) bufChavesProps_(semPk, atual).forEach(function (k) { fora[k] = true; });
  let n = 0;
  Object.keys(atual).forEach(function (k) {
    if (k.indexOf('BFC_') !== 0 || fora[k]) return;
    n += bufBytes_(k) + bufBytes_(atual[k]);
  });
  return n;
}

function bufGravarProps_(st, texto) {
  const pk = bufPkDe_(st);
  const pedacos = bufFatiar_(texto, BUF_FATIA_PROP);
  const atual = bufProps_();
  const mapa = {};
  // So as fatias que mudaram (a fila de uma tabela costuma caber em uma).
  pedacos.forEach(function (p, i) { const k = 'BFC_D_' + pk + '_' + i; if (atual[k] !== p) mapa[k] = p; });
  const kn = 'BFC_D_' + pk + '_N';
  const nAntes = Number(atual[kn] || 0);
  if (String(atual[kn] || '') !== String(pedacos.length)) mapa[kn] = String(pedacos.length);
  const sujas = bufSujas_();
  const antes = sujas[pk];
  sujas[pk] = { t: st.t, f: bufFDe_(st), v: st.v, n: bufQuantasSujas_(st), em: (antes && antes.em) || Date.now() };
  mapa.BFC_SUJAS = JSON.stringify(sujas);
  const loja = PropertiesService.getScriptProperties();
  loja.setProperties(mapa);                     // uma escrita: as fatias, a contagem e a fila juntas
  Object.keys(mapa).forEach(function (k) { atual[k] = mapa[k]; });
  for (let i = pedacos.length; i < nAntes; i++) {
    try { loja.deleteProperty('BFC_D_' + pk + '_' + i); delete atual['BFC_D_' + pk + '_' + i]; } catch (e) { /* sobra: vai na proxima */ }
  }
}

function bufLerCopiaProps_(pk, s, tabela, k) {
  const atual = bufProps_();
  const n = Number(atual['BFC_D_' + pk + '_N'] || 0);
  if (!n) return null;
  let texto = '';
  for (let i = 0; i < n; i++) {
    const p = atual['BFC_D_' + pk + '_' + i];
    if (p === undefined || p === null) return null;
    texto += p;
  }
  try {
    const d = bufDesserializar_(texto, tabela, k);
    return d.v === String(s.v) ? d : null;
  } catch (e) { return null; }
}

/* A tabela desceu: sai da fila e as fatias saem da loja. */
function bufLimparProps_(pk) {
  const atual = bufProps_();
  const loja = PropertiesService.getScriptProperties();
  const sujas = bufSujas_();
  delete sujas[pk];
  const mapa = { BFC_SUJAS: JSON.stringify(sujas), BFC_ULTIMO_SYNC: String(Date.now()) };
  loja.setProperties(mapa);
  Object.keys(mapa).forEach(function (k) { atual[k] = mapa[k]; });
  bufChavesProps_(pk, atual).forEach(function (k) {
    try { loja.deleteProperty(k); delete atual[k]; } catch (e) { /* sobra: a proxima descida tenta de novo */ }
  });
}

/* ------------------------------------------------------------------ */
/* LEITURA                                                             */
/* ------------------------------------------------------------------ */

/*
 * A aba inteira: { cab, valores } e o estado com as linhas VIVAS (o historico das excluidas fica na
 * planilha; `excl` = ID -> linha da primeira excluida, para a copia de seguranca achar a linha certa).
 */
function bufLerPlanilha_(tabela, k) {
  if (typeof _dspLeituras === 'number') _dspLeituras++;
  const aba = abaDe(tabela);
  const ul = aba.getLastRow(), uc = aba.getLastColumn();
  const valores = (ul >= 1 && uc >= 1) ? aba.getRange(1, 1, ul, uc).getValues() : [[]];
  return bufEstadoDosValores_(tabela, k, valores);
}

function bufEstadoDosValores_(tabela, k, valores) {
  const c = (valores[0] || []).map(function (x) { return String(x).trim().toUpperCase(); });
  const st = { k: k, t: tabela, v: '', supera: '', c: c, l: [], excl: {} };
  for (let i = 1; i < valores.length; i++) {
    const linha = valores[i];
    if (linha.every(function (x) { return x === '' || x === null; })) continue;
    const v = {};
    c.forEach(function (col, j) { if (col) v[col] = bufValor_(linha[j], col); });
    if (marcado(v.EXCLUIDO)) {
      const id = String(v.ID === undefined ? '' : v.ID);
      if (id && st.excl[id] === undefined) st.excl[id] = i + 1;
      continue;
    }
    st.l.push({ v: v, l: i + 1, m: null });
  }
  return st;
}

/* A copia de seguranca (linhas mexidas) por cima do que a planilha tem. Idempotente: acha cada linha pelo ID. */
function bufAplicarCopia_(base, d) {
  d.c.forEach(function (c) { if (c && base.c.indexOf(c) === -1) base.c.push(c); });
  const porLinha = {}, porId = {};
  base.l.forEach(function (x, i) {
    if (x.l) porLinha[x.l] = i;
    const id = String(x.v.ID);
    if (porId[id] === undefined) porId[id] = i;
  });
  d.l.forEach(function (x) {
    if (!bufSuja_(x)) return;
    const id = String(x.v.ID);
    let i = (x.l && porLinha[x.l] !== undefined && String(base.l[porLinha[x.l]].v.ID) === id) ? porLinha[x.l] : -1;
    if (i === -1 && porId[id] !== undefined) i = porId[id];
    if (i === -1) {
      // nao esta viva na planilha: excluida la (a fila ja tinha descido) ou nova
      const naPlanilha = base.excl && base.excl[id] ? base.excl[id] : 0;
      const m = naPlanilha ? (x.m === '*' ? bufTodas_(x.v) : x.m) : '*';
      base.l.push({ v: Object.assign({}, x.v), l: naPlanilha, m: m });
      if (porId[id] === undefined) porId[id] = base.l.length - 1;
      return;
    }
    const alvo = base.l[i];
    const cols = x.m === '*' ? Object.keys(x.v) : Object.keys(x.m);
    cols.forEach(function (c) { alvo.v[c] = x.v[c] === undefined ? '' : x.v[c]; });
    // linha nova que ja tinha descido (a limpeza da fila falhou): vira atualizacao da mesma linha
    const m = alvo.m && alvo.m !== '*' ? alvo.m : {};
    cols.forEach(function (c) { m[c] = 1; });
    alvo.m = m;
  });
  delete base.excl;
  return base;
}
function bufTodas_(v) { const m = {}; Object.keys(v).forEach(function (c) { m[c] = 1; }); return m; }

/*
 * O estado DENTRO da trava: memoria desta trava -> cache (se a versao bate com a fila) -> planilha + copia
 * de seguranca (se a tabela esta na fila) -> planilha.
 */
function bufEstadoNaTrava_(tabela) {
  const k = bufChaveTabela_(tabela);
  if (_bufMem[k]) return _bufMem[k];
  const pk = bufChaveProp_(tabela);
  const s = bufSujas_()[pk];
  let st = bufLerCache_(k, tabela);
  if (st && st.grande) { _bufMem[k] = st; return st; }
  if (st && s && st.supera && st.supera === String(s.v)) {
    // a fila ja desceu (a planilha e o cache tem tudo); so a limpeza das propriedades tinha falhado
    try { bufLimparProps_(pk); } catch (e) { /* tenta de novo na proxima */ }
  } else if (st && s && st.v !== String(s.v)) st = null;
  if (!st) {
    const base = bufLerPlanilha_(tabela, k);
    if (s) {
      const d = bufLerCopiaProps_(pk, s, tabela, k);
      if (d) { bufAplicarCopia_(base, d); base.v = String(s.v); }
      else {
        // A copia de seguranca sumiu ou nao se le: o que a planilha tem e o que sobrou.
        console.error('GSL buffer: copia de seguranca de ' + pk + ' ilegivel');
        try { registrarLog('sistema', 'ERRO', 'BUFFER ' + tabela, pk, 'copia de seguranca ilegivel: a tabela voltou ao que a planilha tem'); } catch (e) {}
        try { bufLimparProps_(pk); } catch (e) {}
        base.v = bufVersao_();
      }
    } else base.v = bufVersao_();
    delete base.excl;
    st = base;
    const ok = bufGravarCache_(st);
    if (ok === 'grande') {
      if (bufQuantasSujas_(st)) st = bufSincronizarEstado_(st);
      st = { grande: true, k: k, t: tabela };
    }
  }
  _bufMem[k] = st;
  return st;
}

/* O estado para LER (fora da trava: do cache; sem cache, entra na trava e monta). */
function bufLerTodos_(tabela) {
  const k = bufChaveTabela_(tabela);
  if (_bufMem[k]) return _bufMem[k];
  if (_travaAberta > 0) return bufEstadoNaTrava_(tabela);
  let st = bufLerCache_(k, tabela);
  if (st && !st.grande) {
    // A fila (foto desta execucao) diz outra versao: confere dentro da trava.
    const s = bufSujas_()[bufChaveProp_(tabela)];
    if (s && st.v !== String(s.v) && st.supera !== String(s.v)) st = null;
  }
  if (st) { _bufMem[k] = st; return st; }
  return comTrava(function () { return bufEstadoNaTrava_(tabela); });
}

/*
 * listar() das tabelas do buffer: as linhas vivas, copias rasas (quem mexer no objeto devolvido nao mexe no
 * buffer). incluirExcluidos (as migracoes): a fila da tabela desce e a leitura vai a planilha (o historico
 * mora la). undefined = o listar de sempre.
 */
function bufListar_(tabela, incluirExcluidos) {
  if (incluirExcluidos) {
    bufGarantirNaPlanilha_(tabela);
    return undefined;
  }
  const st = bufLerTodos_(tabela);
  if (!st || st.grande) return undefined;
  const chave = st.k + '|' + st.v;
  if (_bufCopias[chave]) return _bufCopias[chave];
  const lista = [];
  st.l.forEach(function (x) {
    if (marcado(x.v.EXCLUIDO)) return;
    const r = { _linha: x.l || 0 };
    Object.keys(x.v).forEach(function (c) { r[c] = x.v[c]; });
    lista.push(r);
  });
  _bufCopias[chave] = lista;
  return lista;
}

/* A fila desta tabela desce agora (antes de uma leitura do historico na planilha). */
function bufGarantirNaPlanilha_(tabela) {
  const pk = bufChaveProp_(tabela);
  comTrava(function () {
    if (!bufSujas_()[pk]) return;
    const st = bufEstadoNaTrava_(tabela);
    if (st && !st.grande && bufQuantasSujas_(st)) bufSincronizarEstado_(st);
  });
}

/* ------------------------------------------------------------------ */
/* ESCRITA                                                             */
/* ------------------------------------------------------------------ */

/*
 * Toda gravacao: dentro da trava, o estado atual (relido na entrada da trava), a mudanca numa copia
 * (copy-on-write: se algo falhar, a memoria fica como estava), a copia de seguranca nas propriedades
 * (ou a planilha na hora), o cache, a geracao (as outras telas e a TV veem no proximo "ao vivo") e o LOG.
 * fn(st, copiar) devolve { valor, log } · { nada: true, valor } · { fora: true } (vai pelo caminho direto).
 */
function bufMudar_(tabela, fn) {
  return comTrava(function () {
    const st = bufEstadoNaTrava_(tabela);
    if (!st || st.grande) return undefined;
    const novo = { k: st.k, t: st.t, v: st.v, supera: '', c: st.c.slice(), l: st.l.slice() };
    const copiadas = {};
    const copiar = function (i) {
      if (copiadas[i]) return novo.l[i];
      const x = novo.l[i];
      const y = { v: Object.assign({}, x.v), l: x.l, m: x.m === '*' ? '*' : (x.m ? Object.assign({}, x.m) : null) };
      novo.l[i] = y;
      copiadas[i] = true;
      return y;
    };
    const r = fn(novo, copiar);
    if (!r || r.fora) return undefined;
    if (r.nada) return r.valor;
    novo.v = bufVersao_();
    if (_travaAberta > 1) {
      // dentro de outra trava: a copia de seguranca e o cache saem juntos no fim dela (bufGravarPendentes_)
      _bufPendentes[st.k] = novo;
      _bufGravando = true;
      try { limparCache(tabela); } finally { _bufGravando = false; }
      _bufMem[st.k] = novo;
      if (r.log) registrarLog.apply(null, r.log);
      return r.valor;
    }
    let salvo;
    try { salvo = bufPersistir_(novo); }
    catch (e) { delete _bufMem[st.k]; throw e; }
    _bufGravando = true;
    try { limparCache(tabela); } finally { _bufGravando = false; }
    _bufMem[st.k] = salvo;
    if (r.log) registrarLog.apply(null, r.log);
    return r.valor;
  });
}

/*
 * A copia de seguranca (so as linhas mexidas) e o cache. Fila grande demais, propriedades fora do ar ou a
 * loja cheia: a tabela desce para a planilha agora (a gravacao continua valendo; so nao e instantanea).
 */
function bufPersistir_(novo) {
  const pk = bufPkDe_(novo);
  const texto = bufSerializar_(novo, true);
  const bytes = bufBytes_(texto) + 64;
  let direto = '';
  if (bytes > BUF_LIMITE_TABELA) direto = 'a fila desta tabela passou de ' + Math.round(BUF_LIMITE_TABELA / 1024) + ' KB';
  else if (bufTamanhoProps_(pk) + bytes > BUF_LIMITE_TOTAL) {
    bufDescerOutras_(pk);
    if (bufTamanhoProps_(pk) + bytes > BUF_LIMITE_TOTAL) direto = 'a fila passou de ' + Math.round(BUF_LIMITE_TOTAL / 1024) + ' KB';
  }
  if (!direto) {
    try { bufGravarProps_(novo, texto); }
    catch (e) {
      try { Utilities.sleep(300); bufGravarProps_(novo, texto); }
      catch (e2) { direto = 'as propriedades recusaram: ' + ((e2 && e2.message) || e2); }
    }
  }
  if (direto) {
    console.warn('GSL buffer: ' + novo.t + ' direto na planilha (' + direto + ')');
    return bufSincronizarEstado_(novo);
  }
  if (bufGravarCache_(novo) === 'grande') {
    bufSincronizarEstado_(novo);
    return { grande: true, k: novo.k, t: novo.t };
  }
  return novo;
}

/* A fila das OUTRAS tabelas desce (a loja de propriedades esta enchendo). */
function bufDescerOutras_(pkAtual) {
  const sujas = bufSujas_();
  Object.keys(sujas).forEach(function (pk) {
    if (pk === pkAtual) return;
    try { bufDescerPk_(pk, sujas[pk]); }
    catch (e) { console.error('GSL buffer: ' + pk + ' nao desceu: ' + ((e && e.message) || e)); }
  });
}

/* Primeira linha viva com o ID; sem ela, a primeira excluida (ainda no buffer). -1 = nao esta no buffer. */
function bufAcharId_(st, id) {
  let excluida = -1;
  for (let i = 0; i < st.l.length; i++) {
    if (String(st.l[i].v.ID) !== String(id)) continue;
    if (!marcado(st.l[i].v.EXCLUIDO)) return i;
    if (excluida === -1) excluida = i;
  }
  return excluida;
}

function bufPor_(x, c, v) {
  x.v[c] = bufValor_(v);
  if (x.m !== '*') { x.m = x.m || {}; x.m[c] = 1; }
}
function bufTemColuna_(st, c) { return !!c && st.c.indexOf(c) !== -1; }

/* Os mesmos campos que o inserirVarios grava na planilha: ID, CRIADO_*, ATUALIZADO_*, EXCLUIDO = NAO. */
function bufInserirVarios_(tabela, registros, quem, unico) {
  if (!registros || !registros.length) return [];
  return bufMudar_(tabela, function (st) {
    if (!bufTemColuna_(st, 'ID')) return { fora: true };
    const agora = agoraTexto();
    const ids = [];
    registros.forEach(function (campos) {
      const r = {};
      Object.keys(campos).forEach(function (k) { r[k.toUpperCase()] = campos[k]; });
      r.ID = r.ID || gerarId(tabela);
      r.CRIADO_EM = agora; r.CRIADO_POR = quem;
      r.ATUALIZADO_EM = agora; r.ATUALIZADO_POR = quem;
      r.EXCLUIDO = 'NAO';
      ids.push(r.ID);
      const v = {};
      st.c.forEach(function (c) { if (c) v[c] = bufValor_(r[c]); });   // como o colunas.map do caminho direto
      st.l.push({ v: v, l: 0, m: '*' });
    });
    return unico
      ? { valor: ids[0], log: [quem, 'INSERIR', tabela, ids[0], resumirCampos(registros[0])] }
      : { valor: ids, log: [quem, 'INSERIR LOTE', tabela, ids.length + ' registros', ''] };
  });
}
function bufInserir_(tabela, campos, quem) { return bufInserirVarios_(tabela, [campos], quem, true); }

function bufAtualizar_(tabela, id, campos, quem) {
  return bufMudar_(tabela, function (st, copiar) {
    const i = bufAcharId_(st, id);
    if (i === -1) return { fora: true };          // nao esta no buffer (historico): o caminho direto acha ou recusa
    const x = copiar(i);
    Object.keys(campos).forEach(function (k) { const c = k.toUpperCase(); if (bufTemColuna_(st, c)) bufPor_(x, c, campos[k]); });
    if (bufTemColuna_(st, 'ATUALIZADO_EM')) bufPor_(x, 'ATUALIZADO_EM', agoraTexto());
    if (bufTemColuna_(st, 'ATUALIZADO_POR')) bufPor_(x, 'ATUALIZADO_POR', quem);
    return { valor: { ok: true, id: id }, log: [quem, 'ATUALIZAR', tabela, id, resumirCampos(campos)] };
  });
}

function bufAtualizarVarios_(tabela, mudancas, quem) {
  if (!mudancas || !mudancas.length) return { ok: true, alterados: 0 };
  return bufMudar_(tabela, function (st, copiar) {
    if (!st.l.length) return { nada: true, valor: { ok: true, alterados: 0 } };
    if (!bufTemColuna_(st, 'ID')) throw new Error('A tabela ' + tabela + ' nao tem coluna ID.');
    // A primeira linha VIVA de cada ID (a mesma do atualizarVarios da planilha), montada uma vez.
    const viva = {}, porLinha = {};
    st.l.forEach(function (x, i) {
      const id = String(x.v.ID);
      if (viva[id] === undefined && !marcado(x.v.EXCLUIDO)) viva[id] = i;
      if (x.l) porLinha[x.l] = i;
    });
    const agora = agoraTexto();
    let n = 0;
    mudancas.forEach(function (m) {
      let i = -1;
      const f = m.linha ? porLinha[Number(m.linha)] : undefined;
      if (f !== undefined && String(st.l[f].v.ID) === String(m.id) && !marcado(st.l[f].v.EXCLUIDO)) i = f;
      else if (viva[String(m.id)] !== undefined) i = viva[String(m.id)];
      if (i === -1) return;
      const x = copiar(i);
      Object.keys(m.campos).forEach(function (k) { const c = k.toUpperCase(); if (bufTemColuna_(st, c)) bufPor_(x, c, m.campos[k]); });
      if (bufTemColuna_(st, 'ATUALIZADO_EM')) bufPor_(x, 'ATUALIZADO_EM', agora);
      if (bufTemColuna_(st, 'ATUALIZADO_POR')) bufPor_(x, 'ATUALIZADO_POR', quem);
      n++;
    });
    if (!n) return { nada: true, valor: { ok: true, alterados: 0 } };
    return { valor: { ok: true, alterados: n }, log: [quem, 'ATUALIZAR LOTE', tabela, n + ' registros', ''] };
  });
}

function bufExcluir_(tabela, id, quem) {
  return bufMudar_(tabela, function (st, copiar) {
    const i = bufAcharId_(st, id);
    if (i === -1) return { fora: true };
    if (!bufTemColuna_(st, 'EXCLUIDO')) throw new Error('A tabela ' + tabela + ' nao permite exclusao.');
    const x = copiar(i);
    bufPor_(x, 'EXCLUIDO', 'SIM');
    if (bufTemColuna_(st, 'ATUALIZADO_POR')) bufPor_(x, 'ATUALIZADO_POR', quem);
    if (bufTemColuna_(st, 'ATUALIZADO_EM')) bufPor_(x, 'ATUALIZADO_EM', agoraTexto());
    return { valor: { ok: true, id: id }, log: [quem, 'EXCLUIR', tabela, id, ''] };
  });
}

/* ------------------------------------------------------------------ */
/* A DESCIDA PARA A PLANILHA                                           */
/* ------------------------------------------------------------------ */

/*
 * Escreve na aba as linhas mexidas do estado (a mescla: so as colunas mexidas de cada linha; linha nova no
 * fim) e devolve { valores, cab, linhas, novas }. Coluna que o buffer tem e a aba nao: entra no fim do
 * cabecalho, como no sincronizarEsquema. Dentro da trava.
 */
function bufEscreverPlanilhaDireto_(st) {
  const tabela = st.t;
  const aba = abaDe(tabela);
  _planilhaEscreveu = true;
  const ul = Math.max(1, aba.getLastRow()), uc = Math.max(1, aba.getLastColumn());
  const valores = aba.getRange(1, 1, ul, uc).getValues();
  let cab = valores[0].map(function (x) { return String(x).trim().toUpperCase(); });
  const vazio = cab.length === 1 && !cab[0];
  const faltam = st.c.filter(function (c, i) { return c && st.c.indexOf(c) === i && cab.indexOf(c) === -1; });
  if (faltam.length) {
    const ini = vazio ? 1 : cab.length + 1;
    garantirColunas_(aba, ini + faltam.length - 1);
    aba.getRange(1, ini, 1, faltam.length).setValues([faltam])
       .setFontWeight('bold').setBackground('#111785').setFontColor('#FFFFFF');
    aba.getRange(1, ini, aba.getMaxRows(), faltam.length).setNumberFormat('@');
    cab = (vazio ? [] : cab).concat(faltam);
    valores[0] = cab.slice();
    for (let i = 1; i < valores.length; i++) while (valores[i].length < cab.length) valores[i].push('');
  }
  const pos = {};
  cab.forEach(function (c, i) { if (c && pos[c] === undefined) pos[c] = i; });
  if (pos.ID === undefined) throw new Error('A tabela ' + tabela + ' nao tem coluna ID.');
  const colId = pos.ID, colExc = pos.EXCLUIDO;
  const viva = {}, qualquer = {};
  for (let i = 1; i < valores.length; i++) {
    const id = String(valores[i][colId]);
    if (id === '') continue;
    if (qualquer[id] === undefined) qualquer[id] = i;
    if (viva[id] === undefined && !(colExc !== undefined && marcado(valores[i][colExc]))) viva[id] = i;
  }
  const mexidas = {};
  let novas = 0;
  st.l.forEach(function (x) {
    if (!bufSuja_(x)) return;
    const id = String(x.v.ID);
    let i = -1;
    if (x.l >= 2 && x.l - 1 < valores.length && String(valores[x.l - 1][colId]) === id) i = x.l - 1;
    else if (viva[id] !== undefined) i = viva[id];
    else if (qualquer[id] !== undefined) i = qualquer[id];
    if (i === -1) {
      valores.push(cab.map(function (c) { return c && x.v[c] !== undefined ? x.v[c] : ''; }));
      i = valores.length - 1;
      viva[id] = i; qualquer[id] = i;
      mexidas[i] = true;
      novas++;
      return;
    }
    const cols = x.m === '*' ? Object.keys(x.v) : Object.keys(x.m);
    cols.forEach(function (c) { if (pos[c] !== undefined) valores[i][pos[c]] = x.v[c] === undefined ? '' : x.v[c]; });
    mexidas[i] = true;
  });
  const linhas = Object.keys(mexidas).map(Number).sort(function (a, b) { return a - b; });
  if (linhas.length) {
    const ultima = linhas[linhas.length - 1] + 1;
    if (aba.getMaxRows() < ultima) aba.insertRowsAfter(aba.getMaxRows(), ultima - aba.getMaxRows());
    // Trechos seguidos de linhas, uma escrita por trecho; muitos trechos espalhados: um bloco so.
    const trechos = [];
    linhas.forEach(function (i) {
      const t = trechos[trechos.length - 1];
      if (t && t.fim === i - 1) t.fim = i; else trechos.push({ ini: i, fim: i });
    });
    const blocos = trechos.length > 12 ? [{ ini: linhas[0], fim: linhas[linhas.length - 1] }] : trechos;
    blocos.forEach(function (b) {
      // 08/12: o bloco vira texto (@) antes dos valores, e o que a planilha ja tinha convertido em Date volta a texto
      const bloco = linhasEmTexto_(cab, valores.slice(b.ini, b.fim + 1));
      aba.getRange(b.ini + 1, 1, b.fim - b.ini + 1, cab.length).setNumberFormat('@').setValues(bloco);
    });
  }
  SpreadsheetApp.flush();
  return { valores: valores, cab: cab, linhas: linhas.length, novas: novas };
}

function bufVista_(st) {
  return JSON.stringify(st.l.filter(function (x) { return !marcado(x.v.EXCLUIDO); }).map(function (x) { return x.v; }));
}

/*
 * A fila de uma tabela desce (dentro da trava): escreve, remonta o estado com o que a planilha tem agora,
 * grava o cache, tira a tabela da fila e, se a tela mudar (alguem mexeu a mao numa celula), avanca a geracao.
 */
function bufSincronizarEstado_(st) {
  const antes = bufVista_(st);
  const pk = bufPkDe_(st);
  delete _bufPendentes[st.k];   // a descida leva tudo o que estava pendente nesta trava
  const r = bufEscreverPlanilhaDireto_(st);
  const novo = bufEstadoDosValores_(st.t, st.k, r.valores);
  delete novo.excl;
  novo.v = bufVersao_();
  const s = bufSujas_()[pk];
  if (s) novo.supera = String(s.v);   // se a limpeza da fila falhar, esta copia ja tem tudo o que a fila tinha
  let ok = bufGravarCache_(novo);
  if (s) {
    try { bufLimparProps_(pk); }
    catch (e) { console.error('GSL buffer: a fila de ' + pk + ' nao saiu das propriedades: ' + ((e && e.message) || e)); }
  } else {
    try { PropertiesService.getScriptProperties().setProperty('BFC_ULTIMO_SYNC', String(Date.now())); bufProps_().BFC_ULTIMO_SYNC = String(Date.now()); } catch (e) {}
  }
  let saida = novo;
  if (ok === 'grande') saida = { grande: true, k: st.k, t: st.t };
  _bufMem[st.k] = saida;
  if (ok !== 'grande' && bufVista_(novo) !== antes) {
    _bufGravando = true;
    try { limparCache(st.t); } finally { _bufGravando = false; }
    _bufMem[st.k] = saida;
  }
  return saida;
}

/* Uma tabela da fila (de qualquer filial) desce. Dentro da trava. */
function bufDescerPk_(pk, s) {
  const antes = _filialDaVez;
  try {
    if (String(s.f || '') !== String(antes || '')) definirFilial(s.f || '');
    if (bufChaveProp_(s.t) !== pk) throw new Error('a filial ' + (s.f || '(principal)') + ' não foi encontrada');
    const st = bufEstadoNaTrava_(s.t);
    if (!st || st.grande) return { t: s.t, f: s.f || '', linhas: 0 };
    const n = bufQuantasSujas_(st);
    if (n) bufSincronizarEstado_(st);
    else bufLimparProps_(pk);
    return { t: s.t, f: s.f || '', linhas: n };
  } finally {
    if (_filialDaVez !== antes) definirFilial(antes);
  }
}

/*
 * O SINCRONIZADOR. Sem fila: uma leitura de propriedade e volta (~20 ms, sem abrir a planilha). Com fila:
 * cada tabela numa trava propria (quem grava espera no maximo uma tabela), a filial de cada uma, e no fim
 * o balde do LOG. opcoes.forcar: roda mesmo com o buffer desligado (e o que o desligamento faz).
 */
function sincronizarBufferCarga_(opcoes) {
  opcoes = opcoes || {};
  const t0 = Date.now();
  let fila = {};
  try { fila = JSON.parse(PropertiesService.getScriptProperties().getProperty('BFC_SUJAS') || '{}') || {}; } catch (e) { fila = {}; }
  const pks = Object.keys(fila);
  if (!pks.length) return { ok: true, tabelas: 0, linhas: 0, erros: [], ms: Date.now() - t0 };
  const feitas = [], erros = [];
  pks.forEach(function (pk) {
    try {
      comTrava(function () {
        const s = bufSujas_()[pk];
        if (!s) return;
        feitas.push(bufDescerPk_(pk, s));
      }, 30000);
    } catch (e) {
      const msg = String((e && e.message) || e);
      erros.push((fila[pk].t || pk) + ': ' + msg);
      try { registrarLog('sistema', 'ERRO', 'BUFFER ' + (fila[pk].t || pk), pk, msg); } catch (x) {}
    }
  });
  if (feitas.length) { try { descarregarLog(); } catch (e) { /* o LOG desce na proxima */ } }
  let linhas = 0;
  feitas.forEach(function (f) { linhas += f.linhas || 0; });
  return { ok: !erros.length, tabelas: feitas.length, linhas: linhas, erros: erros, ms: Date.now() - t0 };
}

/* ------------------------------------------------------------------ */
/* MIGRACAO DO BANCO                                                   */
/* ------------------------------------------------------------------ */

/*
 * garantirEsquema / sincronizarEsquema: a fila desce ANTES (a migracao le e mexe nas abas), o buffer fica
 * pausado durante (tudo direto na planilha) e as copias saem no fim (as colunas novas aparecem).
 */
function bufDuranteMigracao_(fn) {
  if (_bufPausado) return fn();
  try { sincronizarBufferCarga_({ forcar: true }); } catch (e) { /* tabela que falhou continua no buffer */ }
  _bufPausado = true;
  try { return fn(); }
  finally {
    _bufPausado = false;
    try { sincronizarBufferCarga_({ forcar: true }); } catch (e) {}
    bufDescartarCopias_();
  }
}

/* ------------------------------------------------------------------ */
/* A TELA                                                              */
/* ------------------------------------------------------------------ */

/* { a: ligado, p: alteracoes na fila, t: tabelas na fila, u: ultima descida (ms), d: fila desde (ms) } */
function bufStatusCarga_() {
  const s = bufSujas_();
  let p = 0, desde = 0;
  Object.keys(s).forEach(function (k) {
    p += Number(s[k].n) || 0;
    if (s[k].em && (!desde || s[k].em < desde)) desde = Number(s[k].em);
  });
  return { a: bufAtivo_() ? 1 : 0, p: p, t: Object.keys(s).length, u: Number(prop('BFC_ULTIMO_SYNC', 0)) || 0, d: desde };
}
/* O que a pergunta ao vivo leva (a cada 6 s): poucos bytes. */
function bufResumoCurto_() { const x = bufStatusCarga_(); return { a: x.a, p: x.p }; }

/* Botao "Sincronizar" do selo (quem edita a Situacao de Carga). */
function acaoSincronizarBufferCarga(usuario) {
  exigirPorta_();
  const r = sincronizarBufferCarga_({ forcar: true });
  esquecerLeituras();
  return { ok: true, buf: bufResumoCurto_(), g: cgGeracao_(), linhas: r.linhas,
    recado: r.erros.length ? 'Parte da fila não desceu (' + r.erros.join('; ') + '). Tente de novo em instantes.'
      : (r.linhas ? r.linhas + (r.linhas === 1 ? ' alteração gravada' : ' alterações gravadas') + ' na planilha.' : 'A planilha já estava em dia.') };
}
