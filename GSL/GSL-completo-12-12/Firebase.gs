/**
 * FIREBASE (CLOUD FIRESTORE) — fase 1: a Situacao de Carga (09/12).
 *
 * O GSL vai para o Firebase modulo a modulo. A Situacao de Carga e o primeiro: o "ao vivo" dela, sobre a
 * planilha, era uma pergunta ao servidor de 6 em 6 s. Com o Firebase, cada tela aberta escuta o Firestore
 * (onSnapshot) e ve a mudanca de outra pessoa em menos de 1 s.
 *
 * O QUE NAO MUDA. O endereco /exec, a entrada (usuario + PIN), a matriz de acesso (Oculto / Ver / Ver e
 * editar por menu e por filial, a trava do ADMIN) e a tela. A implantacao continua "Executar como: Eu" +
 * "Qualquer pessoa em Bartofil".
 *
 * A CHAVE. Propriedade do script FIREBASE_CARGA_ATIVO = SIM liga; qualquer outra coisa (ou nada) deixa
 * tudo exatamente como antes (planilha + o Agente Sincronizador). FIREBASE_CONFIG e o JSON do app web
 * (apiKey, authDomain, projectId, appId...). FIREBASE_SA_JSON e a chave da conta de servico (NUNCA no
 * codigo nem no repositorio: so nas Propriedades do script). Ver docs/firebase-setup.md.
 *
 * A PONTE DE ENTRADA. Depois do PIN, a tela pede tokenFirebase: o servidor assina um TOKEN PERSONALIZADO
 * (JWT RS256 com a chave da conta de servico, Utilities.computeRsaSha256Signature) com:
 *   uid    'g' + 31 letras do SHA-256 do e-mail (estavel, sem o e-mail no id)
 *   claims gsl: 1, em (o e-mail: "email" o Firebase reserva e descarta), pf (nivel), adm (administrador), nv: { FILIAL: { carga: 0|1|2 } }
 *          (0 = Oculto, 1 = Ver, 2 = Ver e editar — a mesma conta do nivelNaTela, filial por filial)
 * A tela entra com signInWithCustomToken (persistencia so em memoria: computador dividido nao guarda a
 * conta) e pede um token novo antes de 1 h. Sair do GSL sai do Firebase. As regras (firebase/firestore.rules)
 * leem as claims: ler pede Ver na carga daquela filial; gravar pede Ver e editar; outra filial, nada.
 *
 * ONDE ESTAO OS DADOS. Uma colecao por tabela CARGA_*, por filial:
 *   filiais/{FILIAL}/carga/{TABELA}                      o "documento da tabela": g (geracao, sobe a cada
 *                                                        gravacao), em (hora do servidor), por; na
 *                                                        CARGA_SNAPSHOTS tambem ultimo { id, emitido, assinatura }
 *   filiais/{FILIAL}/carga/{TABELA}/linhas/{ID}          uma linha da planilha: as mesmas colunas, so texto,
 *                                                        mais _ord (a ordem de chegada, numero)
 *   .../CARGA_SNAPSHOTS/linhas/{ID}/partes/{0..n}        o JSON das cargas de um envio, em pedacos de ate
 *                                                        700 mil caracteres (o documento aceita 1 MiB);
 *                                                        a linha leva CARGAS = 'FB:<n>'
 * IDs: os da planilha. CARGA_EQUIPE usa a PESSOA como id (uma linha viva por pessoa, garantida pelo proprio
 * banco) e CARGA_PRESENCA usa DATA_PESSOA: a tela consegue ler e gravar a pessoa numa transacao.
 *
 * QUEM GRAVA. As contas da Situacao de Carga continuam no Carga.gs: com a chave ligada, o listar/inserir/
 * atualizar/excluir do Banco.gs mandam as tabelas CARGA_* para ca (fbListar_ e cia.), pela API REST do
 * Firestore com o token OAuth da conta de servico (o servidor passa por cima das regras). Cada gravacao do
 * servidor leva a condicao "o documento ainda e o que eu li" (updateTime): se outra pessoa gravou no meio, a
 * gravacao e recusada e a tela pede para tentar de novo (nada e sobrescrito as cegas).
 * A TELA grava direto no Firestore (transacao, conferida pelas regras) o que precisa ser instantaneo:
 * mover pessoa, a alocacao em lote, a falta, o estado da paleteira/check-out/carrinho e o envio do PDF.
 * O resto (sequencia, boxes e carregamento, passagem, subturnos, cadastros, parametros, importar, desfazer
 * envio, alocacao automatica) continua acao do servidor: as regras dependem dos parametros da filial, do
 * Quadro do CD (outra planilha) e de contas que as regras do Firestore nao conseguem fazer.
 *
 * COPIA NA PLANILHA. As abas CARGA_* viram copia: exportarFirebaseCarga_ (no gatilho do aquecimento, de
 * 15 em 15 min, e no botao do Diagnostico) escreve na planilha o que mudou no Firestore. Relatorios e BI
 * continuam lendo a planilha.
 *
 * MIGRACAO. acaoMigrarCargaFirebase (so o administrador, pelo Diagnostico): simulacao (relatorio) ou de
 * verdade. Copia as linhas CARGA_* de cada filial (pelo listar: planilha + a fila do Agente Sincronizador)
 * para o Firestore, com os mesmos IDs: rodar de novo regrava o mesmo. Com "ligar", grava a chave
 * FIREBASE_CARGA_ATIVO = SIM no fim, dentro da mesma trava (nenhuma gravacao fica no meio).
 *
 * EMULADOR (so testes). FIREBASE_EMULADOR = host:porta do emulador do Firestore (e FIREBASE_EMULADOR_AUTH,
 * o do Auth). So vale com um projectId "demo-..." (a convencao do Firebase para projeto que so existe no
 * emulador): em producao a propriedade e ignorada.
 */
const BUILD_FIREBASE = '2026.12.09';   // carimbo da entrega — ver APP.build no Codigo.gs

const FB_TABELAS_CARGA = ['CARGA_SNAPSHOTS', 'CARGA_EQUIPE', 'CARGA_EQUIPAMENTOS', 'CARGA_SEQUENCIA', 'CARGA_PRESENCA',
  'CARGA_PASSAGEM', 'CARGA_BOXES', 'CARGA_CARREGAMENTO', 'CARGA_PESSOAS', 'CARGA_ALOCACOES', 'CARGA_CADASTRO'];
const FB_CHAVE = { CARGA_EQUIPE: ['PESSOA'], CARGA_PRESENCA: ['DATA', 'PESSOA'] };   // id do documento = estas colunas
const FB_TELAS = ['carga'];                // as telas que ja estao no Firebase (entram nas claims)
const FB_PARTE_MAX = 700000;               // caracteres por pedaco das cargas de um envio
const FB_LOTE = 400;                       // gravacoes por commit (o Firestore aceita 500)
const FB_SDK_ARQUIVO = 'FirebaseSdk';
const FB_EXPORTAR_MIN_PADRAO = 15;

var _fbPausado = false;      // migracao/exportacao: o listar volta a ler a planilha
var _fbMem = {};             // FILIAL|TABELA -> { docs: { id: { r, u } }, ordem: [ids] } (so nesta execucao)
var _fbCargas = {};          // id do envio -> cargas (so nesta execucao)
var _fbGeracao = null;
var _fbSeq = 0;

/* ------------------------------------------------------------------ */
/* CHAVE, CONFIGURACAO E CONTA DE SERVICO                              */
/* ------------------------------------------------------------------ */

function fbSim_(v) {
  const t = String(v == null ? '' : v).toUpperCase().replace('Ã', 'A').trim();
  return ['SIM', 'S', 'TRUE', '1', 'LIGADO'].indexOf(t) !== -1;
}

/* O JSON do app web (Configuracoes do projeto > Seus apps). Sem projectId: nao serve. */
function fbConfigWeb_() {
  let c = null;
  try { c = JSON.parse(String(prop('FIREBASE_CONFIG', '') || '')); } catch (e) { c = null; }
  if (!c || typeof c !== 'object' || !/^[a-z0-9-]{4,40}$/.test(String(c.projectId || ''))) return null;
  const saida = {};
  ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'].forEach(function (k) {
    if (c[k] != null && c[k] !== '') saida[k] = String(c[k]);
  });
  return saida;
}

/* O emulador (so testes, so projeto demo-...). */
function fbEmulador_() {
  const c = fbConfigWeb_();
  const host = String(prop('FIREBASE_EMULADOR', '') || '').trim();
  if (!c || !host || String(c.projectId).indexOf('demo-') !== 0) return null;
  if (!/^[\w.-]+:\d{2,5}$/.test(host)) return null;
  const auth = String(prop('FIREBASE_EMULADOR_AUTH', '') || '').trim();
  return { firestore: host, auth: /^[\w.-]+:\d{2,5}$/.test(auth) ? auth : '' };
}

/* A chave liga a Situacao de Carga no Firebase (e so com o app web configurado). */
function fbAtivoCarga_() {
  if (_fbPausado) return false;
  let ligado = false;
  try { ligado = fbSim_(prop('FIREBASE_CARGA_ATIVO', 'NAO')); } catch (e) { return false; }
  return ligado && !!fbConfigWeb_();
}

/* Esta tabela vai para o Firestore? (o Banco.gs pergunta antes do buffer e da planilha) */
function fbUsaTabela_(tabela) {
  return FB_TABELAS_CARGA.indexOf(String(tabela || '').toUpperCase()) !== -1 && fbAtivoCarga_();
}

/* A conta de servico: { client_email, private_key, project_id }. A chave privada nunca sai do servidor. */
function fbSa_() {
  let sa = null;
  try { sa = JSON.parse(String(prop('FIREBASE_SA_JSON', '') || '')); } catch (e) { sa = null; }
  if (!sa || !sa.client_email || !/BEGIN PRIVATE KEY/.test(String(sa.private_key || ''))) {
    throw new Error('O Firebase está ligado, mas a chave da conta de serviço (propriedade FIREBASE_SA_JSON) não está configurada. Veja docs/firebase-setup.md.');
  }
  return { client_email: String(sa.client_email), private_key: String(sa.private_key), project_id: String(sa.project_id || '') };
}
function fbTemSa_() { try { fbSa_(); return true; } catch (e) { return false; } }

/* ------------------------------------------------------------------ */
/* TOKENS (JWT RS256)                                                  */
/* ------------------------------------------------------------------ */

function fbB64_(v) { return Utilities.base64EncodeWebSafe(v).replace(/=+$/, ''); }
function fbJwt_(payload, pem) {
  const cab = fbB64_(Utilities.newBlob(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).getBytes());
  const corpo = fbB64_(Utilities.newBlob(JSON.stringify(payload)).getBytes());
  const assinatura = Utilities.computeRsaSha256Signature(cab + '.' + corpo, pem);
  return cab + '.' + corpo + '.' + fbB64_(assinatura);
}

function fbUid_(email) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(email || '').toLowerCase().trim(), Utilities.Charset.UTF_8);
  return 'g' + bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('').slice(0, 31);
}

/*
 * As claims: o nivel da pessoa em cada tela do Firebase, filial por filial (a mesma conta da matriz: painel
 * da filial -> ajuste da pessoa -> nivel). So entram as filiais em que ela ve alguma tela do Firebase.
 */
function fbClaims_(usuario) {
  const nv = {};
  const antes = _filialDaVez;
  try {
    filiaisDoUsuario(usuario).forEach(function (f) {
      definirFilial(f.principal ? '' : f.codigo);
      const telas = {};
      let algum = false;
      FB_TELAS.forEach(function (t) {
        const n = PESO_NIVEL[nivelNaTela(usuario, t)] || 0;
        telas[t] = n;
        if (n) algum = true;
      });
      if (algum) nv[fbCodigo_(f.codigo)] = telas;
    });
  } finally { definirFilial(antes); }
  return { gsl: 1, em: String(usuario.email || '').toLowerCase(), pf: String(usuario.perfil || ''), adm: !!ehAdministrador(usuario), nv: nv };
}

/* O token personalizado (vale 1 h para a troca; a tela pede outro antes disso). */
function fbTokenPersonalizado_(usuario, claims) {
  const sa = fbSa_();
  const agora = Math.floor(Date.now() / 1000);
  return fbJwt_({
    iss: sa.client_email, sub: sa.client_email,
    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat: agora, exp: agora + 3600, uid: fbUid_(usuario.email), claims: claims || fbClaims_(usuario)
  }, sa.private_key);
}

/* O token OAuth do servidor para a API REST (conta de servico; 50 min no cache). No emulador: 'owner'. */
function fbTokenAcesso_() {
  if (fbEmulador_()) return 'owner';
  const cache = CacheService.getScriptCache();
  const guardado = cache.get('fb_oauth');
  if (guardado) return guardado;
  const sa = fbSa_();
  const agora = Math.floor(Date.now() / 1000);
  const jwt = fbJwt_({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token', iat: agora, exp: agora + 3600 }, sa.private_key);
  const r = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', { method: 'post', muteHttpExceptions: true,
    payload: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt } });
  let j = {};
  try { j = JSON.parse(r.getContentText() || '{}'); } catch (e) { j = {}; }
  if (r.getResponseCode() !== 200 || !j.access_token) {
    throw new Error('O Google recusou a conta de serviço do Firebase (' + r.getResponseCode() + ' ' + String(j.error_description || j.error || '').slice(0, 120) + ').');
  }
  try { cache.put('fb_oauth', j.access_token, 3000); } catch (e) { /* sem cache: pede de novo na proxima */ }
  return j.access_token;
}

/* ------------------------------------------------------------------ */
/* A TELA: token, SDK e o que vai junto com dadosCarga                 */
/* ------------------------------------------------------------------ */

function fbCodigo_(c) { return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'FSA'; }
function fbFilial_() { return fbCodigo_(filialAtual().codigo); }

/* Vai na tela (dadosCarga): sem segredo nenhum — a config do app web e publica por natureza. */
function fbInfoTela_() {
  if (!fbAtivoCarga_()) return null;
  return { ativo: true, filial: fbFilial_(), config: fbConfigWeb_(), emulador: fbEmulador_(), sdk: fbSdkCabecalho_() };
}

/* tokenFirebase (leitura da carga): o token personalizado da pessoa, com os niveis dela. */
function acaoTokenFirebase(usuario) {
  exigirPorta_();
  if (!fbAtivoCarga_()) return { ok: false, erro: 'O Firebase não está ligado nesta instalação do GSL.' };
  const claims = fbClaims_(usuario);
  // FIREBASE_CACHE = MEMORIA: a tela nao guarda o Firestore no navegador (computadores muito compartilhados)
  const cache = String(prop('FIREBASE_CACHE', 'PERSISTENTE')).toUpperCase().indexOf('MEM') === 0 ? 'memoria' : 'persistente';
  return { ok: true, token: fbTokenPersonalizado_(usuario, claims), uid: fbUid_(usuario.email), validoAte: Date.now() + 3600 * 1000,
    filial: fbFilial_(), config: fbConfigWeb_(), emulador: fbEmulador_(), nv: claims.nv, cache: cache };
}

/* O SDK que mora no projeto (FirebaseSdk.html, gerado por ferramentas/embutir-firebase.js). */
function fbSdkTexto_() {
  try { return HtmlService.createHtmlOutputFromFile(FB_SDK_ARQUIVO).getContent(); } catch (e) { return ''; }
}
function fbSdkCabecalho_() {
  const m = /GSL-FIREBASE (\S+) (\S+) (\d+) (\w+)/.exec(fbSdkTexto_().slice(0, 300));
  return m ? { versao: m[1], carimbo: m[2], bytes: Number(m[3]), sha: m[4] } : null;
}
function acaoSdkFirebase() {
  exigirPorta_();
  const texto = fbSdkTexto_();
  if (!texto) return { ok: false, erro: 'O arquivo FirebaseSdk.html não está no projeto do Apps Script (Atualização incompleta).' };
  const m = /GSL-FIREBASE (\S+) (\S+) (\d+) (\w+)\s*\n([\s\S]*?)\n\s*FIM/.exec(texto);
  if (!m) return { ok: false, erro: 'O arquivo FirebaseSdk.html está incompleto: cole de novo o arquivo inteiro.' };
  return { ok: true, versao: m[1], carimbo: m[2], bytes: Number(m[3]), sha: m[4], b64: m[5].replace(/[^A-Za-z0-9_-]/g, '') };
}

/* ------------------------------------------------------------------ */
/* API REST DO FIRESTORE                                               */
/* ------------------------------------------------------------------ */

function fbProjeto_() {
  const c = fbConfigWeb_();
  if (!c) throw new Error('FIREBASE_CONFIG não está configurada (o JSON do app web do Firebase).');
  return c.projectId;
}
function fbRaiz_() { return 'projects/' + fbProjeto_() + '/databases/(default)/documents'; }
function fbBase_() {
  const em = fbEmulador_();
  return (em ? 'http://' + em.firestore : 'https://firestore.googleapis.com') + '/v1/';
}
function fbNome_(rel) { return fbRaiz_() + '/' + rel; }
function fbRelTabela_(tabela, filial) { return 'filiais/' + (filial || fbFilial_()) + '/carga/' + tabela; }
function fbRelLinha_(tabela, id, filial) { return fbRelTabela_(tabela, filial) + '/linhas/' + id; }

function fbOpcoes_(metodo, corpo) {
  const op = { method: metodo, muteHttpExceptions: true, contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + fbTokenAcesso_() } };
  if (corpo !== undefined) op.payload = JSON.stringify(corpo);
  return op;
}
function fbResposta_(r, onde) {
  const codigo = r.getResponseCode();
  let j = {};
  try { j = JSON.parse(r.getContentText() || '{}'); } catch (e) { j = {}; }
  if (codigo >= 200 && codigo < 300) return j;
  const status = String((j.error && j.error.status) || codigo);
  const msg = String((j.error && j.error.message) || r.getContentText() || '').slice(0, 200);
  const e = new Error(status === 'FAILED_PRECONDITION' || status === 'ALREADY_EXISTS' || /precondition|already exists/i.test(msg)
    ? 'Outra pessoa mudou a Situação de Carga ao mesmo tempo. Atualize e tente de novo.'
    : 'O Firestore recusou (' + onde + ': ' + status + ' ' + msg + ').');
  e.fbStatus = status;
  throw e;
}
function fbPedir_(metodo, caminho, corpo, onde) {
  return fbResposta_(UrlFetchApp.fetch(fbBase_() + caminho, fbOpcoes_(metodo, corpo)), onde || caminho);
}

/* Valores do Firestore <-> JS */
function fbValor_(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Math.floor(v) === v && Math.abs(v) < 9e15 ? { integerValue: String(v) } : { doubleValue: v };
  if (Object.prototype.toString.call(v) === '[object Date]') return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(fbValor_) } };
  return { mapValue: { fields: fbCampos_(v) } };
}
function fbCampos_(o) {
  const f = {};
  Object.keys(o || {}).forEach(function (k) { if (o[k] !== undefined) f[k] = fbValor_(o[k]); });
  return f;
}
function fbDeValor_(x) {
  if (!x) return null;
  if ('stringValue' in x) return x.stringValue;
  if ('integerValue' in x) return Number(x.integerValue);
  if ('doubleValue' in x) return Number(x.doubleValue);
  if ('booleanValue' in x) return !!x.booleanValue;
  if ('timestampValue' in x) return String(x.timestampValue);
  if ('mapValue' in x) return fbDeCampos_(x.mapValue.fields);
  if ('arrayValue' in x) return (x.arrayValue.values || []).map(fbDeValor_);
  return null;
}
function fbDeCampos_(f) {
  const o = {};
  Object.keys(f || {}).forEach(function (k) { o[k] = fbDeValor_(f[k]); });
  return o;
}

/* Todos os documentos de uma colecao (paginas de 300; a primeira pagina de varias colecoes vai junta). */
function fbListarColecoes_(rels) {
  const saida = rels.map(function () { return []; });
  let pendentes = rels.map(function (rel, i) { return { i: i, rel: rel, token: '' }; });
  while (pendentes.length) {
    const respostas = UrlFetchApp.fetchAll(pendentes.map(function (p) {
      const op = fbOpcoes_('get');
      op.url = fbBase_() + fbNome_(p.rel) + '?pageSize=300' + (p.token ? '&pageToken=' + encodeURIComponent(p.token) : '');
      return op;
    }));
    const proximos = [];
    respostas.forEach(function (r, k) {
      const p = pendentes[k];
      const j = fbResposta_(r, 'listar ' + p.rel);
      (j.documents || []).forEach(function (d) { saida[p.i].push(d); });
      if (j.nextPageToken) proximos.push({ i: p.i, rel: p.rel, token: j.nextPageToken });
    });
    pendentes = proximos;
  }
  return saida;
}
function fbIdDoNome_(nome) { return String(nome || '').split('/').pop(); }

/* commit: writes = [{ update, updateMask?, updateTransforms?, currentDocument? }] -> writeResults */
function fbCommit_(writes, onde) {
  let resultados = [];
  for (let i = 0; i < writes.length; i += FB_LOTE) {
    const j = fbPedir_('post', fbRaiz_() + ':commit', { writes: writes.slice(i, i + FB_LOTE) }, onde || 'gravar');
    resultados = resultados.concat(j.writeResults || []);
  }
  return resultados;
}

/* ------------------------------------------------------------------ */
/* AS TABELAS CARGA_* NO FIRESTORE (o Banco.gs chama)                  */
/* ------------------------------------------------------------------ */

function fbChaveMem_(tabela) { return fbFilial_() + '|' + tabela; }

/* Fora da trava a memoria cai a cada esquecerLeituras (como a do buffer); dentro, ela e a verdade desta execucao. */
function fbLimparMemoria_(forcar) {
  if (typeof _travaAberta !== 'undefined' && _travaAberta > 0 && !forcar) return;
  _fbMem = {}; _fbGeracao = null;
}

/* Linha (o que o resto do GSL ve): so as colunas, em texto (como a planilha so texto das CARGA_*). */
function fbLinhaDoDoc_(campos) {
  const r = {};
  Object.keys(campos || {}).forEach(function (k) {
    if (k.charAt(0) === '_') return;
    const v = campos[k];
    r[k] = v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v));
  });
  return r;
}

/* Carrega as tabelas pedidas (e, na primeira vez, todas as da carga juntas: uma ida so ao Google). */
function fbCarregar_(tabelas) {
  const f = fbFilial_();
  const faltam = FB_TABELAS_CARGA.filter(function (t) { return !_fbMem[f + '|' + t]; });
  const pedir = tabelas.some(function (t) { return !_fbMem[f + '|' + t]; }) ? faltam : [];
  if (!pedir.length) return;
  const listas = fbListarColecoes_(pedir.map(function (t) { return fbRelTabela_(t, f) + '/linhas'; }));
  pedir.forEach(function (t, i) {
    const m = { docs: {}, ordem: [] };
    listas[i].map(function (d) {
      const campos = fbDeCampos_(d.fields);
      return { id: fbIdDoNome_(d.name), u: d.updateTime, ord: Number(campos._ord || 0), r: fbLinhaDoDoc_(campos) };
    }).sort(function (a, b) { return (a.ord - b.ord) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); }).forEach(function (x) {
      x.r.ID = x.r.ID || x.id;
      m.docs[x.id] = { r: x.r, u: x.u, ord: x.ord };
      m.ordem.push(x.id);
    });
    _fbMem[f + '|' + t] = m;
  });
}
function fbMem_(tabela) { fbCarregar_([tabela]); return _fbMem[fbChaveMem_(tabela)]; }

function fbListar_(tabela, incluirExcluidos) {
  const m = fbMem_(String(tabela).toUpperCase());
  const saida = [];
  m.ordem.forEach(function (id) {
    const d = m.docs[id];
    if (!d || (!incluirExcluidos && marcado(d.r.EXCLUIDO))) return;
    saida.push(Object.assign({}, d.r));
  });
  return saida;
}

function fbOrdem_() { return Date.now() * 1000 + ((_fbSeq++) % 1000); }
function fbTexto_(v) { return v === null || v === undefined ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v)); }

/* O id do documento: as colunas-chave (EQUIPE: PESSOA; PRESENCA: DATA_PESSOA), senao o ID que veio ou um novo. */
function fbIdDoRegistro_(tabela, r) {
  const chave = FB_CHAVE[tabela];
  if (chave) {
    const id = chave.map(function (c) { return String(r[c] || ''); }).join('_').replace(/[^\w#-]/g, '_').slice(0, 120);
    if (id.replace(/_/g, '')) return id;
  }
  const id = String(r.ID || '').replace(/[\/\s]/g, '_');
  return id || gerarId(tabela);
}

/*
 * O pedido de gravacao de uma linha inteira (o documento e sempre a linha toda: _ord + colunas). A condicao
 * e o que foi lido: updateTime (o documento nao mudou desde a leitura) ou exists: false (e novo mesmo).
 */
function fbWriteLinha_(tabela, id, r, ord, u) {
  const campos = fbCampos_(r);
  campos._ord = { integerValue: String(ord) };
  return { update: { name: fbNome_(fbRelLinha_(tabela, id)), fields: campos }, currentDocument: u ? { updateTime: u } : { exists: false } };
}

/* O documento da tabela: g + 1, em = hora do servidor, por (e o ultimo envio, na CARGA_SNAPSHOTS). */
function fbWriteMeta_(tabela, quem, extra) {
  const campos = { por: String(quem || '') };
  const mask = ['por'];
  if (extra) Object.keys(extra).forEach(function (k) { campos[k] = extra[k]; mask.push(k); });
  return { update: { name: fbNome_(fbRelTabela_(tabela)), fields: fbCampos_(campos) }, updateMask: { fieldPaths: mask },
    updateTransforms: [{ fieldPath: 'g', increment: { integerValue: '1' } }, { fieldPath: 'em', setToServerValue: 'REQUEST_TIME' }] };
}

/* O envio mais recente (o que a regra "so mais novo" compara). */
function fbUltimoEnvio_(m) {
  let melhor = null;
  m.ordem.forEach(function (id) {
    const r = m.docs[id].r;
    if (marcado(r.EXCLUIDO)) return;
    const em = cgIso_(r.EMITIDO_EM);
    if (!em) return;
    if (!melhor || em > melhor.emitido || (em === melhor.emitido && String(r.ENVIADO_EM || '') > melhor.enviado)) {
      melhor = { id: id, emitido: em, enviado: String(r.ENVIADO_EM || ''), assinatura: String(r.ASSINATURA || '') };
    }
  });
  return melhor ? { id: melhor.id, emitido: melhor.emitido, assinatura: melhor.assinatura } : { id: '', emitido: '', assinatura: '' };
}

/*
 * As cargas de um envio que chega pelo servidor saem das colunas CARGAS/CARGAS_2/CARGAS_3 e vao para os
 * pedacos (partes). 'DRIVE:' (os antigos que a migracao trouxe) fica como esta: o arquivo continua no Drive.
 */
function fbSepararCargas_(id, r, writes) {
  const bruto = String(r.CARGAS || '');
  if (!bruto || bruto.indexOf('DRIVE:') === 0 || bruto.indexOf('FB:') === 0) return;
  const json = bruto + String(r.CARGAS_2 || '') + String(r.CARGAS_3 || '');
  const partes = [];
  for (let i = 0; i < json.length; i += FB_PARTE_MAX) partes.push(json.slice(i, i + FB_PARTE_MAX));
  partes.forEach(function (t, i) {
    writes.push({ update: { name: fbNome_(fbRelLinha_('CARGA_SNAPSHOTS', id) + '/partes/' + i), fields: fbCampos_({ t: t }) } });
  });
  r.CARGAS = 'FB:' + partes.length; r.CARGAS_2 = ''; r.CARGAS_3 = '';
  try { _fbCargas[id] = JSON.parse(json); } catch (e) { /* lido de novo dos pedacos */ }
}

/*
 * Grava linhas inteiras (lista de { id, r, ord, u }) e o documento da tabela, num commit (ou alguns, se
 * forem muitas). A memoria desta execucao fica com o que foi gravado (e o updateTime novo).
 */
function fbGravarLinhas_(tabela, linhas, quem) {
  const m = fbMem_(tabela);
  const writes = [];
  const indices = [];
  linhas.forEach(function (x) {
    if (tabela === 'CARGA_SNAPSHOTS') fbSepararCargas_(x.id, x.r, writes);
    indices.push(writes.length);
    writes.push(fbWriteLinha_(tabela, x.id, x.r, x.ord, x.u));
  });
  // A memoria primeiro (o ultimo envio e calculado com as linhas novas); se o commit falhar, ela cai.
  const antes = {};
  linhas.forEach(function (x) {
    antes[x.id] = m.docs[x.id];
    if (!m.docs[x.id]) m.ordem.push(x.id);
    m.docs[x.id] = { r: Object.assign({}, x.r), u: x.u, ord: x.ord };
  });
  writes.push(fbWriteMeta_(tabela, quem, tabela === 'CARGA_SNAPSHOTS' ? { ultimo: fbUltimoEnvio_(m) } : null));
  let res;
  try { res = fbCommit_(writes, 'gravar ' + tabela); }
  catch (e) { delete _fbMem[fbChaveMem_(tabela)]; _fbGeracao = null; throw e; }
  linhas.forEach(function (x, k) {
    const w = res[indices[k]];
    if (w && w.updateTime) m.docs[x.id].u = w.updateTime;
  });
  _fbGeracao = null;
}

function fbRegistroNovo_(tabela, campos, quem, agora) {
  const r = {};
  Object.keys(campos || {}).forEach(function (k) { r[k.toUpperCase()] = fbTexto_(campos[k]); });
  r.CRIADO_EM = agora; r.CRIADO_POR = String(quem || '');
  r.ATUALIZADO_EM = agora; r.ATUALIZADO_POR = String(quem || '');
  r.EXCLUIDO = 'NAO';
  r.ID = fbIdDoRegistro_(tabela, r);
  return r;
}

function fbInserirVarios_(tabela, registros, quem) {
  tabela = String(tabela).toUpperCase();
  const m = fbMem_(tabela);
  const agora = agoraTexto();
  const ids = [];
  const linhas = [];
  const vistos = {};
  registros.forEach(function (campos) {
    const r = fbRegistroNovo_(tabela, campos, quem, agora);
    const id = r.ID;
    ids.push(id);
    const existe = m.docs[id];
    const ord = existe && !marcado(existe.r.EXCLUIDO) ? existe.ord : fbOrdem_();
    if (vistos[id] !== undefined) { linhas[vistos[id]].r = r; return; }   // a mesma chave duas vezes: fica a ultima
    vistos[id] = linhas.length;
    linhas.push({ id: id, r: r, ord: ord, u: existe ? existe.u : null });
  });
  fbGravarLinhas_(tabela, linhas, quem);
  registrarLog(quem, registros.length === 1 ? 'INSERIR' : 'INSERIR LOTE', tabela, registros.length === 1 ? ids[0] : ids.length + ' registros',
    registros.length === 1 ? resumirCampos(registros[0]) : '');
  return ids;
}
function fbInserir_(tabela, campos, quem) { return fbInserirVarios_(tabela, [campos], quem)[0]; }

/* mudancas: [{ id, campos }] — so as linhas vivas (a primeira viva do ID, como o Banco.gs). */
function fbAtualizarVarios_(tabela, mudancas, quem, excluindo) {
  tabela = String(tabela).toUpperCase();
  const m = fbMem_(tabela);
  const agora = agoraTexto();
  const linhas = [];
  const porId = {};
  mudancas.forEach(function (mu) {
    const id = String(mu.id);
    const d = m.docs[id];
    if (!d) return;
    const base = porId[id] !== undefined ? linhas[porId[id]].r : Object.assign({}, d.r);
    Object.keys(mu.campos || {}).forEach(function (k) { base[k.toUpperCase()] = fbTexto_(mu.campos[k]); });
    base.ATUALIZADO_EM = agora; base.ATUALIZADO_POR = String(quem || '');
    if (porId[id] === undefined) { porId[id] = linhas.length; linhas.push({ id: id, r: base, ord: d.ord || fbOrdem_(), u: d.u }); }
  });
  if (!linhas.length) return { ok: true, alterados: 0 };
  fbGravarLinhas_(tabela, linhas, quem);
  registrarLog(quem, excluindo ? 'EXCLUIR' : (linhas.length === 1 ? 'ATUALIZAR' : 'ATUALIZAR LOTE'), tabela,
    linhas.length === 1 ? linhas[0].id : linhas.length + ' registros', excluindo || linhas.length !== 1 ? '' : resumirCampos(mudancas[0].campos || {}));
  return { ok: true, alterados: linhas.length };
}
function fbAtualizar_(tabela, id, campos, quem) {
  const m = fbMem_(String(tabela).toUpperCase());
  if (!m.docs[String(id)]) throw new Error('Registro ' + id + ' nao encontrado em ' + tabela + '.');
  fbAtualizarVarios_(tabela, [{ id: id, campos: campos }], quem);
  return { ok: true, id: id };
}
function fbExcluir_(tabela, id, quem) {
  const m = fbMem_(String(tabela).toUpperCase());
  if (!m.docs[String(id)]) throw new Error('Registro ' + id + ' nao encontrado em ' + tabela + '.');
  fbAtualizarVarios_(tabela, [{ id: id, campos: { EXCLUIDO: 'SIM' } }], quem, true);
  return { ok: true, id: id };
}

/* As cargas de um envio (CARGAS = 'FB:<n>'): os pedacos juntos. */
function fbCargasDoSnapshot_(id) {
  id = String(id || '');
  if (_fbCargas[id]) return _fbCargas[id];
  const docs = fbListarColecoes_([fbRelLinha_('CARGA_SNAPSHOTS', id) + '/partes'])[0];
  const texto = docs.map(function (d) { return { i: Number(fbIdDoNome_(d.name)), t: String(fbDeCampos_(d.fields).t || '') }; })
    .sort(function (a, b) { return a.i - b.i; }).map(function (x) { return x.t; }).join('');
  let cargas = [];
  try { cargas = JSON.parse(texto || '[]') || []; } catch (e) { cargas = []; }
  _fbCargas[id] = cargas;
  return cargas;
}

/* A geracao da carga (a pergunta do ao vivo de reserva, quando o SDK nao abre): o g de cada tabela. */
function fbGeracaoCarga_() {
  if (_fbGeracao) return _fbGeracao;
  const f = fbFilial_();
  const j = fbPedir_('post', fbRaiz_() + ':batchGet', { documents: FB_TABELAS_CARGA.map(function (t) { return fbNome_(fbRelTabela_(t, f)); }) }, 'geracao');
  const g = {};
  (Array.isArray(j) ? j : []).forEach(function (x) { if (x.found) g[fbIdDoNome_(x.found.name)] = Number((fbDeCampos_(x.found.fields) || {}).g || 0); });
  _fbGeracao = 'fb.' + FB_TABELAS_CARGA.map(function (t) { return g[t] || 0; }).join('.');
  return _fbGeracao;
}

/* ------------------------------------------------------------------ */
/* DEPOIS DO ENVIO PELA TELA                                           */
/* ------------------------------------------------------------------ */

/*
 * A tela gravou um envio direto no Firestore (transacao conferida pelas regras). Aqui o servidor faz o que
 * as regras nao fazem: mescla a SEQUENCIA com as cargas novas (cgMesclarSequencia_, com os parametros da
 * filial) e confere se a tela le o que foi gravado. Rodar de novo nao duplica nada.
 */
function acaoAposEnvioCarga(usuario, params) {
  exigirPorta_();
  if (!fbAtivoCarga_()) throw new Error('O Firebase não está ligado.');
  const id = String((params && params.id) || '');
  let r = null;
  comTrava(function () {
    fbLimparMemoria_(true);
    const ultimo = cgSnapshots_()[0];
    if (!ultimo || String(ultimo.ID) !== id) { r = { ok: true, mesclou: false }; return; }
    const cargas = cgCargasDe_(ultimo);
    cgMesclarSequencia_(cargas, cgIso_(ultimo.EMITIDO_EM), usuario.email);
    r = { ok: true, mesclou: true, cargas: cargas.length };
  });
  esquecerLeituras();
  if (r.mesclou) r.conferencia = cgConferirEnvio_(id, r.cargas);
  return r;
}

/* ------------------------------------------------------------------ */
/* MIGRACAO (planilha -> Firestore)                                    */
/* ------------------------------------------------------------------ */

function fbFiliaisDaCarga_() {
  return listarFiliais().filter(function (f) {
    if (!f.ativa) return false;
    const e = (f.paineis || {}).carga || '';
    return e === PAINEL_ATIVO || e === PAINEL_OCULTO;
  });
}

/* Roda fn em cada filial com a Situacao de Carga (mesmo dentro de uma acao, que fixa a filial). */
function fbEmCadaFilial_(fn) {
  const antes = _filialDaVez;
  const saida = [];
  try {
    fbFiliaisDaCarga_().forEach(function (f) {
      definirFilial(f.principal ? '' : f.codigo);
      fbLimparMemoria_(true);
      try { saida.push(fn(f)); }
      catch (e) { saida.push({ filial: f.codigo, erro: String((e && e.message) || e).slice(0, 300) }); }
    });
  } finally { definirFilial(antes); fbLimparMemoria_(true); }
  return saida;
}

/* As linhas de uma tabela como estao HOJE no GSL sem o Firebase (planilha + a fila do Agente Sincronizador). */
function fbLinhasDaPlanilha_(tabela) {
  const antes = _fbPausado;
  _fbPausado = true;
  try { esquecerLeituras(); return listar(tabela, true); }
  finally { _fbPausado = antes; esquecerLeituras(); }
}

/*
 * A copia de uma filial. aplicar = false: so o relatorio (simulacao). Igual = mesmo conteudo ja no Firestore.
 * Linhas com a mesma chave (EQUIPE: PESSOA; PRESENCA: DATA_PESSOA) viram um documento so: fica a viva mais
 * nova (o relatorio conta as juntadas).
 */
function fbMigrarFilial_(f, aplicar, quem) {
  const filial = fbCodigo_(f.codigo);
  const rel = { filial: filial, nome: f.nome, tabelas: {} };
  FB_TABELAS_CARGA.forEach(function (t) {
    const linhas = fbLinhasDaPlanilha_(t);
    const docs = {};
    let juntadas = 0, drive = 0, maior = 0;
    linhas.forEach(function (r0, i) {
      const r = {};
      Object.keys(r0).forEach(function (k) { if (k.charAt(0) !== '_' && k) r[k] = r0[k]; });
      Object.keys(r).forEach(function (k) { r[k] = fbTexto_(r[k]); });
      r.EXCLUIDO = marcado(r.EXCLUIDO) ? 'SIM' : 'NAO';     // a escuta da tela filtra por EXCLUIDO = NAO (o '' antigo vira NAO)
      if (!r.ID) r.ID = gerarId(t);
      const id = fbIdDoRegistro_(t, r);
      if (FB_CHAVE[t]) r.ID = id;
      if (docs[id]) {
        juntadas++;
        if (marcado(r.EXCLUIDO) && !marcado(docs[id].r.EXCLUIDO)) return;     // a viva fica
      }
      if (t === 'CARGA_SNAPSHOTS' && String(r.CARGAS || '').indexOf('DRIVE:') === 0) drive++;
      const tam = JSON.stringify(r).length;
      if (tam > maior) maior = tam;
      docs[id] = { r: r, ord: (i + 1) * 1000 };
    });
    // O que ja esta no Firestore (para dizer igual / diferente / novo, e para a condicao de gravacao)
    fbLimparMemoria_(true);
    const m = fbMem_(t);
    let iguais = 0, diferentes = 0, novos = 0;
    const gravar = [];
    Object.keys(docs).forEach(function (id) {
      const x = docs[id], ja = m.docs[id];
      const r = Object.assign({}, x.r);
      if (t === 'CARGA_SNAPSHOTS') {
        // comparar sem as colunas das cargas (no Firestore elas estao nos pedacos)
        const cmp = function (o) { const c = Object.assign({}, o); delete c.CARGAS; delete c.CARGAS_2; delete c.CARGAS_3; return JSON.stringify(c); };
        if (ja && cmp(ja.r) === cmp(r)) { iguais++; return; }
      } else if (ja && JSON.stringify(ja.r) === JSON.stringify(r)) { iguais++; return; }
      if (ja) diferentes++; else novos++;
      gravar.push({ id: id, r: r, ord: x.ord, u: ja ? ja.u : null });
    });
    const soNoFirebase = m.ordem.filter(function (id) { return !docs[id]; }).length;
    rel.tabelas[t] = { planilha: linhas.length, vivas: linhas.filter(function (r) { return !marcado(r.EXCLUIDO); }).length,
      documentos: Object.keys(docs).length, iguais: iguais, diferentes: diferentes, novos: novos, soNoFirebase: soNoFirebase,
      juntadas: juntadas, cargasNoDrive: drive, maiorLinha: maior };
    if (aplicar && gravar.length) {
      for (let i = 0; i < gravar.length; i += 150) fbGravarLinhas_(t, gravar.slice(i, i + 150), quem);
      rel.tabelas[t].gravados = gravar.length;
    } else if (aplicar) {
      fbCommit_([fbWriteMeta_(t, quem, t === 'CARGA_SNAPSHOTS' ? { ultimo: fbUltimoEnvio_(m) } : null)], 'tabela ' + t);   // o documento da tabela existe
    }
  });
  return rel;
}

/*
 * acaoMigrarCargaFirebase (so o administrador). params: { aplicar: bool, ligar: bool }.
 * Simulacao: o relatorio de cada filial. De verdade: a fila do Agente Sincronizador desce, as linhas vao
 * para o Firestore e (ligar) a chave FIREBASE_CARGA_ATIVO = SIM e gravada — tudo na mesma trava.
 * Com a chave ja ligada, so a simulacao: a planilha agora e a copia (regravar voltaria dados velhos).
 */
function acaoMigrarCargaFirebase(usuario, params) {
  exigirPorta_();
  if (!ehAdministrador(usuario)) throw new Error('Só o administrador migra a Situação de Carga para o Firebase.');
  if (!fbConfigWeb_()) throw new Error('Configure antes a propriedade FIREBASE_CONFIG (o JSON do app web do Firebase).');
  if (!fbEmulador_()) fbSa_();
  const p = params || {};
  const aplicar = p.aplicar === true || p.aplicar === 'true';
  const ligar = aplicar && (p.ligar === true || p.ligar === 'true');
  let ligadoAntes = false;
  try { ligadoAntes = fbSim_(prop('FIREBASE_CARGA_ATIVO', 'NAO')); } catch (e) { ligadoAntes = false; }
  if (aplicar && ligadoAntes) throw new Error('O Firebase já está ligado: a planilha agora é a cópia. A migração de verdade só roda com FIREBASE_CARGA_ATIVO = NAO.');
  const t0 = Date.now();
  let relatorio = null;
  comTrava(function () {
    if (aplicar && typeof sincronizarBufferCarga_ === 'function') {
      try { sincronizarBufferCarga_({ forcar: true }); } catch (e) { /* o listar ja junta a fila com a planilha */ }
    }
    const antes = _fbPausado;
    _fbPausado = false;
    try {
      relatorio = fbEmCadaFilial_(function (f) { return fbMigrarFilial_(f, aplicar, usuario.email); });
    } finally { _fbPausado = antes; }
    const erros = relatorio.filter(function (r) { return r.erro; });
    if (ligar && !erros.length) {
      PropertiesService.getScriptProperties().setProperty('FIREBASE_CARGA_ATIVO', 'SIM');
      esquecerProps();
    }
  });
  const resumo = { quando: cgAgoraIso_(), aplicar: aplicar, ligou: ligar && !relatorio.some(function (r) { return r.erro; }), ms: Date.now() - t0, filiais: relatorio };
  try { CacheService.getScriptCache().put('fb_ultima_migracao', JSON.stringify(resumo).slice(0, 90000), 21600); } catch (e) {}
  registrarLog(usuario.email, aplicar ? 'MIGRAR FIREBASE' : 'SIMULAR MIGRACAO FIREBASE', 'CARGA_*', '', JSON.stringify(relatorio.map(function (r) { return r.filial + (r.erro ? ' ERRO' : ''); })));
  return { ok: true, relatorio: resumo,
    recado: aplicar ? ('Situação de Carga copiada para o Firebase' + (resumo.ligou ? ' e ligada (FIREBASE_CARGA_ATIVO = SIM).' : '.')) : 'Simulação pronta: nada foi gravado.' };
}

/* ------------------------------------------------------------------ */
/* COPIA NA PLANILHA (Firestore -> abas CARGA_*)                       */
/* ------------------------------------------------------------------ */

/*
 * Uma tabela: as linhas do Firestore que a planilha nao tem entram no fim; as que mudaram sao reescritas
 * na linha delas (achada pelo ID). Linhas que so a planilha tem ficam como estao. Tudo como texto (@).
 * Envio novo: as cargas voltam para CARGAS/CARGAS_2/CARGAS_3 (cgFatiarJson_); maior que tres celulas fica
 * 'FIRESTORE:<id>' (o envio continua inteiro no Firebase).
 */
function fbExportarTabela_(t) {
  const docs = fbListar_(t, true);
  const aba = abaDe(t);
  const ul = aba.getLastRow(), uc = aba.getLastColumn();
  const valores = ul >= 1 && uc >= 1 ? aba.getRange(1, 1, ul, uc).getValues() : [[]];
  const cab = valores[0].map(function (c) { return String(c).trim().toUpperCase(); });
  const colId = cab.indexOf('ID');
  if (colId === -1) throw new Error('A aba ' + t + ' não tem a coluna ID.');
  const texto = linhasEmTexto_(cab, valores.slice(1));
  /*
   * A linha de cada documento: pelo ID; nas tabelas com chave (EQUIPE: PESSOA; PRESENCA: DATA_PESSOA) pela
   * chave — a planilha guardava um ID gerado e o Firestore usa a chave. A linha viva da chave recebe o ID novo;
   * as outras vivas da mesma chave (repetidas de versoes antigas) saem (EXCLUIDO = SIM), como no Firestore.
   */
  const chave = FB_CHAVE[t];
  const colExc = cab.indexOf('EXCLUIDO');
  const viva = function (i) { return colExc === -1 || !marcado(texto[i - 1][colExc]); };
  const chaveDaLinha = function (i) {
    if (!chave) return String(valores[i][colId] || '');
    const o = {};
    chave.forEach(function (c) { o[c] = texto[i - 1][cab.indexOf(c)]; });
    return fbIdDoRegistro_(t, o);
  };
  const linhaDe = {}, repetidas = {};
  for (let i = 1; i < valores.length; i++) {
    const k = chaveDaLinha(i);
    if (!k) continue;
    if (linhaDe[k] === undefined || (viva(i) && !viva(linhaDe[k]))) { if (linhaDe[k] !== undefined && chave && viva(linhaDe[k])) (repetidas[k] = repetidas[k] || []).push(linhaDe[k]); linhaDe[k] = i; }
    else if (chave && viva(i)) (repetidas[k] = repetidas[k] || []).push(i);
  }
  const mudadas = [], novas = [];
  if (colExc !== -1) Object.keys(repetidas).forEach(function (k) {
    repetidas[k].forEach(function (i) {
      const l = texto[i - 1].map(function (v) { return v == null ? '' : String(v); });
      l[colExc] = 'SIM';
      mudadas.push({ i: i, linha: l });
    });
  });
  docs.forEach(function (r) {
    const i = linhaDe[String(r.ID)];
    const atual = i === undefined ? null : texto[i - 1];
    const campo = function (c) {
      if (t === 'CARGA_SNAPSHOTS' && /^CARGAS(_2|_3)?$/.test(c)) return null;     // decidido abaixo
      return r[c] === undefined ? (atual ? atual[cab.indexOf(c)] : '') : String(r[c]);
    };
    const linha = cab.map(function (c) { const v = campo(c); return v === null ? (atual ? atual[cab.indexOf(c)] : '') : v; });
    if (t === 'CARGA_SNAPSHOTS' && (!atual || String(atual[cab.indexOf('CARGAS')] || '') === '')) {
      const bruto = String(r.CARGAS || '');
      let fatias = [bruto, String(r.CARGAS_2 || ''), String(r.CARGAS_3 || '')];
      if (bruto.indexOf('FB:') === 0) {
        const json = JSON.stringify(fbCargasDoSnapshot_(r.ID));
        const f = cgFatiarJson_(json, CG_CELULA_MAX);
        fatias = f.length > 3 ? ['FIRESTORE:' + r.ID, '', ''] : [f[0] || '', f[1] || '', f[2] || ''];
      }
      ['CARGAS', 'CARGAS_2', 'CARGAS_3'].forEach(function (c, k) { if (cab.indexOf(c) !== -1) linha[cab.indexOf(c)] = fatias[k]; });
    }
    if (!atual) { novas.push(linha); return; }
    if (JSON.stringify(linha.map(String)) !== JSON.stringify(atual.map(function (v) { return v == null ? '' : String(v); }))) mudadas.push({ i: i, linha: linha });
  });
  mudadas.forEach(function (x) {
    garantirTextoNoBloco_(aba, x.i + 1, 1, cab.length);
    aba.getRange(x.i + 1, 1, 1, cab.length).setValues([x.linha]);
  });
  if (novas.length) {
    const primeira = Math.max(ul, 1) + 1;
    garantirTextoNoBloco_(aba, primeira, novas.length, cab.length);
    aba.getRange(primeira, 1, novas.length, cab.length).setValues(novas);
  }
  return { documentos: docs.length, novas: novas.length, mudadas: mudadas.length };
}

/* Exporta todas as filiais (o gatilho chama a cada FIREBASE_EXPORTAR_MIN minutos; forcar = agora). */
function exportarFirebaseCarga_(opcoes) {
  opcoes = opcoes || {};
  if (!fbAtivoCarga_()) return { ok: true, pulou: 'firebase desligado' };
  const cache = CacheService.getScriptCache();
  const intervalo = Math.max(5, Number(prop('FIREBASE_EXPORTAR_MIN', FB_EXPORTAR_MIN_PADRAO)) || FB_EXPORTAR_MIN_PADRAO);
  const ultima = Number(cache.get('fb_exportado_em') || 0);
  if (!opcoes.forcar && ultima && Date.now() - ultima < (intervalo - 1) * 60000) return { ok: true, pulou: 'cedo' };
  try { cache.put('fb_exportado_em', String(Date.now()), 21600); } catch (e) {}
  const t0 = Date.now();
  const filiais = fbEmCadaFilial_(function (f) {
    const rel = { filial: fbCodigo_(f.codigo), tabelas: {} };
    FB_TABELAS_CARGA.forEach(function (t) {
      try { rel.tabelas[t] = fbExportarTabela_(t); }
      catch (e) { rel.tabelas[t] = { erro: String((e && e.message) || e).slice(0, 200) }; }
    });
    return rel;
  });
  try { SpreadsheetApp.flush(); } catch (e) {}
  const resumo = { ok: true, quando: cgAgoraIso_(), ms: Date.now() - t0, filiais: filiais };
  try { cache.put('fb_ultima_exportacao', JSON.stringify(resumo).slice(0, 90000), 21600); } catch (e) {}
  return resumo;
}

/* Exportar agora (o administrador, pelo Diagnostico). */
function acaoExportarCargaFirebase(usuario) {
  exigirPorta_();
  if (!ehAdministrador(usuario)) throw new Error('Só o administrador exporta a cópia da Situação de Carga.');
  if (!fbAtivoCarga_()) throw new Error('O Firebase não está ligado: as abas CARGA_* já são a Situação de Carga.');
  const r = exportarFirebaseCarga_({ forcar: true });
  return { ok: true, relatorio: r, recado: 'Cópia da Situação de Carga gravada nas abas CARGA_* da planilha.' };
}

/* O bloco Firebase do Diagnostico (so o administrador ve). */
function fbDiagnostico_() {
  const c = fbConfigWeb_();
  const d = { chave: String(prop('FIREBASE_CARGA_ATIVO', 'NAO')), ativo: fbAtivoCarga_(), projeto: c ? c.projectId : '',
    configurado: !!c, contaDeServico: '', emulador: fbEmulador_(), sdk: fbSdkCabecalho_(), build: BUILD_FIREBASE };
  try { d.contaDeServico = fbSa_().client_email; } catch (e) { d.contaDeServico = ''; d.erroConta = String(e.message || e); }
  const cache = CacheService.getScriptCache();
  try { d.ultimaExportacao = JSON.parse(cache.get('fb_ultima_exportacao') || 'null'); } catch (e) { d.ultimaExportacao = null; }
  try { d.ultimaMigracao = JSON.parse(cache.get('fb_ultima_migracao') || 'null'); } catch (e) { d.ultimaMigracao = null; }
  if (d.ativo) {
    try { d.geracao = fbGeracaoCarga_(); } catch (e) { d.erroGeracao = String(e.message || e); }
  }
  return d;
}
