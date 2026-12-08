/*
 * PONTE PARA O EMULADOR DO FIRESTORE (09/12) — so testes.
 *
 * O UrlFetchApp do Apps Script e sincrono; o do emulador (gas.js) tambem: ele chama m.opcoes.urlFetch(url, op)
 * e espera a resposta na hora. Esta ponte leva os pedidos para o emulador do Firestore de verdade (Firebase
 * Local Emulator Suite) com o curl, sincrono. So os enderecos do emulador passam; o resto segue para `outro`.
 *
 *   const { ponteFirestore, chaveDeTeste, configurarFirebase } = require('./emulador/firestore.js');
 *   mundo.opcoes.urlFetch = ponteFirestore('127.0.0.1:8088', outroRoteador);
 *
 * chaveDeTeste(): uma conta de servico de mentira (par RSA gerado aqui, nunca uma chave de verdade) para o
 * Firebase.gs assinar o token personalizado. O emulador do Auth nao confere a assinatura; os testes conferem
 * com a chave publica.
 */
'use strict';
const { execFileSync } = require('child_process');
const crypto = require('crypto');

function ponteFirestore(hosts, outro) {
  const lista = [].concat(hosts).filter(Boolean).map((h) => 'http://' + h + '/');
  return function (url, op) {
    if (!lista.some((h) => String(url).indexOf(h) === 0)) return outro ? outro(url, op) : null;
    op = op || {};
    const args = ['-s', '-S', '--noproxy', '*', '-X', String(op.method || 'get').toUpperCase(), '-w', '\n%{http_code}'];
    const cab = Object.assign({}, op.headers || {});
    if (op.contentType) cab['Content-Type'] = op.contentType;
    Object.keys(cab).forEach((k) => { args.push('-H', k + ': ' + cab[k]); });
    let corpo = '';
    if (op.payload !== undefined) {
      corpo = typeof op.payload === 'string' ? op.payload : new URLSearchParams(op.payload).toString();
      args.push('--data-binary', '@-');
    }
    args.push(String(url));
    const saida = execFileSync('curl', args, { input: corpo, maxBuffer: 256 * 1024 * 1024 }).toString('utf8');
    const i = saida.lastIndexOf('\n');
    return { codigo: Number(saida.slice(i + 1)), texto: saida.slice(0, i) };
  };
}

let _chave = null;
function chaveDeTeste() {
  if (_chave) return _chave;
  const par = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  _chave = {
    sa: { type: 'service_account', project_id: 'demo-gsl', client_email: 'gsl-teste@demo-gsl.iam.gserviceaccount.com',
      private_key: par.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() },
    publica: par.publicKey
  };
  return _chave;
}

/* As propriedades do script que ligam o Firebase do GSL no emulador (projeto demo-gsl). */
function configurarFirebase(mundo, opcoes) {
  opcoes = opcoes || {};
  const k = chaveDeTeste();
  const valores = {
    FIREBASE_CONFIG: JSON.stringify({ apiKey: 'chave-de-teste', authDomain: 'demo-gsl.firebaseapp.com', projectId: 'demo-gsl', appId: '1:0:web:teste' }),
    FIREBASE_SA_JSON: JSON.stringify(k.sa),
    FIREBASE_EMULADOR: opcoes.firestore || '127.0.0.1:8088',
    FIREBASE_EMULADOR_AUTH: opcoes.auth || '127.0.0.1:9099',
    FIREBASE_CARGA_ATIVO: opcoes.ativo === false ? 'NAO' : 'SIM'
  };
  Object.assign(mundo.props.script, valores);
  return valores;
}

/* Confere um JWT RS256 com a chave publica de teste e devolve o corpo. */
function lerJwt(token) {
  const [cab, corpo, assinatura] = String(token).split('.');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(cab + '.' + corpo), chaveDeTeste().publica, Buffer.from(assinatura, 'base64url'));
  return { valido: ok, cabecalho: JSON.parse(Buffer.from(cab, 'base64url').toString()), corpo: JSON.parse(Buffer.from(corpo, 'base64url').toString()) };
}

/* Limpa o banco do emulador (a API do emulador). */
function limparEmulador(host, projeto) {
  execFileSync('curl', ['-s', '--noproxy', '*', '-X', 'DELETE', 'http://' + host + '/emulator/v1/projects/' + (projeto || 'demo-gsl') + '/databases/(default)/documents']);
}

module.exports = { ponteFirestore, chaveDeTeste, configurarFirebase, lerJwt, limparEmulador };
