#!/usr/bin/env node
/*
 * FIREBASE JS SDK DENTRO DO APPS SCRIPT (09/12).
 *
 *   cd firebase && npm install      (uma vez: baixa o firebase, o esbuild e o emulador)
 *   node ferramentas/embutir-firebase.js [--conferir]
 *
 * A Situacao de Carga com o Firebase (FIREBASE_CARGA_ATIVO = SIM) precisa do SDK web do Firebase na tela.
 * A rede da Bartofil ja barrou CDN antes (a cdnjs do leitor de PDF), entao o SDK vai DENTRO do projeto,
 * como o leitor de PDF:
 *
 *   firebase/sdk/entrada.js  -> esbuild (iife, chrome109, minificado) -> GSL/FirebaseSdk.html
 *
 * O arquivo leva o bundle comprimido (gzip) em base64url, em linhas de 100 letras: so letras, numeros,
 * "-" e "_" (nada que o HtmlService apague ou troque). A tela pede pela acao sdkFirebase (Firebase.gs),
 * descomprime (DecompressionStream) e roda; a copia fica guardada no navegador.
 *
 * Formato (o servidor procura a linha GSL-FIREBASE e o FIM):
 *   <pre>
 *   GSL-FIREBASE <versao-do-sdk> <carimbo> <bytes> <sha256-12>
 *   H4sIAAAA...
 *   FIM
 *   </pre>
 *
 * --conferir: so confere se o GSL/FirebaseSdk.html bate com o bundle refeito agora (sai 1 se nao).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const RAIZ = path.resolve(__dirname, '..');
const PASTA_FB = path.join(RAIZ, 'firebase');
const CARIMBO = '2026.12.09';
const DESTINO = path.join(RAIZ, 'GSL', 'FirebaseSdk.html');

function exigir(nome) {
  try { return require(require.resolve(nome, { paths: [PASTA_FB] })); }
  catch (e) { console.error('Rode antes: cd firebase && npm install  (' + nome + ' nao encontrado)'); process.exit(2); }
}

function versaoDoSdk() {
  return JSON.parse(fs.readFileSync(require.resolve('firebase/package.json', { paths: [PASTA_FB] }), 'utf8')).version;
}

function montarBundle() {
  const esbuild = exigir('esbuild');
  const r = esbuild.buildSync({
    entryPoints: [path.join(PASTA_FB, 'sdk', 'entrada.js')],
    absWorkingDir: PASTA_FB,
    bundle: true, format: 'iife', minify: true, target: ['chrome109'], platform: 'browser',
    legalComments: 'none', write: false, charset: 'utf8', logLevel: 'error'
  });
  return Buffer.from(r.outputFiles[0].contents);
}

/* O que o Chrome 109 (o dos computadores do CD) nao tem: o bundle nao pode usar. */
const PROIBIDOS = [/\.toSorted\(/, /\.toReversed\(/, /\.withResolvers\(/, /Object\.groupBy\(/, /\.findLastIndex\(/];
function conferirChrome109(texto) {
  const achados = PROIBIDOS.filter((re) => re.test(texto)).map(String);
  if (achados.length) throw new Error('O bundle usa o que o Chrome 109 nao tem: ' + achados.join(', '));
}

const sha12 = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);

function montarArquivo() {
  const bruto = montarBundle();
  conferirChrome109(bruto.toString('utf8'));
  const versao = versaoDoSdk();
  const gz = zlib.gzipSync(bruto, { level: 9 });
  gz.writeUInt32LE(0, 4);
  const b64 = gz.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const texto = '<pre>\n' +
    'GSL-FIREBASE ' + versao + ' ' + CARIMBO + ' ' + bruto.length + ' ' + sha12(bruto) + '\n' +
    b64.match(/.{1,100}/g).join('\n') + '\nFIM\n</pre>\n' +
    '<p>GSL Bartofil: Firebase JS SDK ' + versao + ' (Google LLC, licenca Apache 2.0) para a Situacao de Carga,' +
    ' comprimido. Nao edite: gerado por ferramentas/embutir-firebase.js.</p>\n';
  return { texto, versao, bytes: bruto.length };
}

function principal() {
  const a = montarArquivo();
  if (process.argv.includes('--conferir')) {
    const atual = fs.existsSync(DESTINO) ? fs.readFileSync(DESTINO, 'utf8') : '';
    if (atual !== a.texto) { console.error('DIFERENTE: GSL/FirebaseSdk.html nao bate com o firebase ' + a.versao + ' do firebase/package.json'); process.exit(1); }
    console.log('GSL/FirebaseSdk.html confere (firebase ' + a.versao + ')');
    return;
  }
  fs.writeFileSync(DESTINO, a.texto, 'utf8');
  console.log('GSL/FirebaseSdk.html: ' + a.texto.length + ' caracteres (bundle de ' + a.bytes + ' bytes, firebase ' + a.versao + ')');
}

if (require.main === module) principal();
module.exports = { montarArquivo, CARIMBO };
