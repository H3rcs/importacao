#!/usr/bin/env node
/*
 * OS CAMINHOES DA BARTOFIL VISTOS DE CIMA, DENTRO DO APPS SCRIPT (28/11).
 *
 *   node ferramentas/embutir-veiculos.js [--conferir]
 *
 * A Situacao dos BOXs (Situacao de Carga > Boxes e patio) desenha a parede das docas vista de cima,
 * com os caminhoes de re na porta. As imagens (WebP, 200 px de largura, fundo transparente, cabine
 * em CIMA e traseira EMBAIXO) ficam em ferramentas/imagens/veiculos/<nome>.webp e vao para o projeto
 * num arquivo HTML so de dados:
 *
 *   GSL/CargaVeiculos.html
 *
 * que a pagina NAO carrega na abertura: a tela pede pela acao leitorPdf { qual: 'veiculos' } (Carga.gs)
 * quando a vista dos boxes aparece, e guarda na sessao do navegador. Cada imagem vai em base64url, em
 * linhas de 100 letras: so letras, numeros, "-" e "_" (nada que o HtmlService apague ou troque).
 *
 * Formato (o servidor procura a linha GSL-VEICULOS e cada bloco IMG ... FIM):
 *   <pre>
 *   GSL-VEICULOS <carimbo> <quantas>
 *   IMG <nome> <largura> <altura> <bytes> <sha256-12>
 *   UklGR...               (linhas de base64url)
 *   FIM
 *   </pre>
 *
 * Os nomes que a tela usa (CG_CAM_IMG no Carga.html): carreta, truck, toco, tresquartos, vuc e fiorino
 * (o Leve). Uma imagem que falta (o fiorino.webp ainda nao veio) fica com o desenho da propria tela:
 * para trocar, basta por o arquivo na pasta e rodar esta ferramenta de novo.
 *
 * --conferir: so confere se o GSL/CargaVeiculos.html bate com a pasta (sai 1 se nao).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const RAIZ = path.resolve(__dirname, '..');
const PASTA = path.join(RAIZ, 'ferramentas', 'imagens', 'veiculos');
const DESTINO = path.join(RAIZ, 'GSL', 'CargaVeiculos.html');
const CARIMBO = '2026.11.28';

const sha12 = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);

/* Largura e altura de um WebP (VP8X, VP8L ou VP8). */
function tamanhoWebp(b) {
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') throw new Error('nao e WebP');
  for (let i = 12; i + 8 <= b.length;) {
    const tipo = b.toString('ascii', i, i + 4), n = b.readUInt32LE(i + 4), d = i + 8;
    if (tipo === 'VP8X') return [1 + b.readUIntLE(d + 4, 3), 1 + b.readUIntLE(d + 7, 3)];
    if (tipo === 'VP8L') { const x = b.readUInt32LE(d + 1); return [(x & 0x3fff) + 1, ((x >> 14) & 0x3fff) + 1]; }
    if (tipo === 'VP8 ') return [b.readUInt16LE(d + 6) & 0x3fff, b.readUInt16LE(d + 8) & 0x3fff];
    i = d + n + (n & 1);
  }
  throw new Error('WebP sem tamanho');
}

function montarArquivo() {
  const nomes = fs.readdirSync(PASTA).filter((n) => /^[a-z0-9]+\.webp$/.test(n)).sort();
  const blocos = nomes.map((n) => {
    const bruto = fs.readFileSync(path.join(PASTA, n));
    const [w, h] = tamanhoWebp(bruto);
    const b64 = bruto.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return 'IMG ' + n.replace(/\.webp$/, '') + ' ' + w + ' ' + h + ' ' + bruto.length + ' ' + sha12(bruto) + '\n' + b64.match(/.{1,100}/g).join('\n') + '\nFIM';
  });
  return '<pre>\nGSL-VEICULOS ' + CARIMBO + ' ' + blocos.length + '\n' + blocos.join('\n') + '\n</pre>\n' +
    '<p>GSL Bartofil: os veiculos vistos de cima da Situacao dos BOXs (imagens geradas com o Gemini, ver ' +
    'ferramentas/imagens/veiculos/LEIA-ME.md). Nao edite: gerado por ferramentas/embutir-veiculos.js.</p>\n';
}

function principal() {
  const texto = montarArquivo();
  if (process.argv.includes('--conferir')) {
    const atual = fs.existsSync(DESTINO) ? fs.readFileSync(DESTINO, 'utf8') : '';
    if (atual !== texto) { console.error('DIFERENTE: GSL/CargaVeiculos.html nao bate com ferramentas/imagens/veiculos'); process.exit(1); }
    console.log('OK: GSL/CargaVeiculos.html bate com a pasta das imagens.');
    return;
  }
  fs.writeFileSync(DESTINO, texto, 'utf8');
  console.log('GSL/CargaVeiculos.html: ' + texto.length + ' caracteres (' + (texto.match(/^IMG /gm) || []).length + ' imagens)');
}

module.exports = { montarArquivo, tamanhoWebp, CARIMBO };
if (require.main === module) principal();
