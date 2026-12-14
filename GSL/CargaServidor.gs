/**
 * SITUACAO DE CARGA — o relatorio "Situacao de Expedicao das Cargas em
 * Processo" (Stimulsoft) virando indicadores do CD.
 *
 * Como funciona:
 *   - a tela le o PDF NO NAVEGADOR (pdf.js, ver Carga.html) e manda as
 *     cargas ja em tabela; aqui cada envio vira um SNAPSHOT (CARGA_SNAPSHOTS)
 *     com a data e hora de emissao do relatorio. O historico fica: e dele que
 *     saem o ritmo (tarefas por hora entre um envio e outro), a previsao de
 *     termino e as cargas paradas;
 *   - o servidor NAO confia no que veio da tela: confere cada campo, refaz o
 *     resumo e recusa o relatorio mais velho que o ultimo (ou o mesmo de novo);
 *   - a equipe de cada deposito (separadores, conferentes e os andares do
 *     flowrack do Nobre) vem do Quadro do CD (aba GERAL, lida pelo Quadro.gs)
 *     e a alocacao fica em CARGA_EQUIPE: uma linha viva por pessoa, entao a
 *     pessoa esta num lugar so;
 *   - paleteiras e carrinhos ficam em CARGA_EQUIPAMENTOS (livre, em uso,
 *     em manutencao);
 *   - a tela pergunta de tempos em tempos a "geracao" (acaoGeracaoCarga, que
 *     so le tres numeros) e redesenha quando alguem mexeu.
 *
 * Toda gravacao passa pelo executarAcao (faixa "Ver e editar" na tela
 * carga da matriz de acesso) e pelo comTrava; o inserir/atualizar do Banco.gs grava o LOG.
 *
 * ONDE ESTAO OS DADOS (para trocar o armazenamento do "ao vivo" sem mexer
 * nas contas): so este arquivo toca nas tabelas CARGA_*. Leitura:
 * cgSnapshots_ + cgCargasDe_ (envios), cgEquipe_ (alocacao),
 * cgEquipamentos_ (paleteiras e carrinhos) e cgGeracao_ (o numero que a
 * tela pergunta). Gravacao: as acao...Carga abaixo, cada uma numa trava.
 *
 * Celulas do relatorio: "X" = pronto, "-" = o deposito nao tem nada nesta
 * carga, "a/b" = a de b tarefas feitas. A carga marcada com "*" e de 24 horas.
 *
 * FASE 2 (8.15), no fim deste arquivo: o historico de cada envio (cgSnapshotDaTela_ e a comparacao
 * entre dois envios), a SEQUENCIA das cargas (CARGA_SEQUENCIA), os TURNOS pelo horario (parametros
 * CARGA_TURNO_A/B/C) e a FALTA do dia (CARGA_PRESENCA), as paleteiras e os check-outs que acompanham
 * separadores e conferentes, os BOXES E O CARREGAMENTO (o controle das docas, no lugar da planilha), o modelo do
 * FLOWRACK (ruas por andar) e a PASSAGEM DE TURNO (CARGA_PASSAGEM).
 */

/*
 * Os depositos na ordem do relatorio. equip: o que cada um usa (o Nobre e flowrack: pessoas por andar).
 * PALETEIRAS (decisao da gerencia em 25/11): UM POOL SO de 12 paleteiras para o CD. Grandeza, Nobre
 * Grandeza, Pesaveis e Blocado estao sob a mesma supervisao e tiram do mesmo pool: cada paleteira esta
 * LIVRE (no pool), em USO num desses quatro depositos, ou em MANUTENCAO. CARRINHOS: 35, da Miudeza.
 * As duas quantidades mudam na tela (quem edita) e ficam gravadas.
 */
const BUILD_CARGA = '2026.12.09';   // carimbo da entrega — ver APP.build no Codigo.gs

const CG_DEPOSITOS = [
  { id: 'GRANDEZA',       nome: 'Grandeza',       equip: 'PALETEIRA', grupo: 'GNPB' },
  { id: 'MIUDEZA',        nome: 'Miudeza',        equip: 'CARRINHO' },
  { id: 'BLOCADO',        nome: 'Blocado',        equip: 'PALETEIRA', grupo: 'GNPB' },
  { id: 'PESAVEIS',       nome: 'Pesáveis',       equip: 'PALETEIRA', grupo: 'GNPB' },
  { id: 'NOBRE',          nome: 'Nobre',          equip: '',          andares: 4 },
  { id: 'NOBRE_GRANDEZA', nome: 'Nobre Grandeza', equip: 'PALETEIRA', grupo: 'GNPB' }
];
/* Os quatro depositos de uma supervisao so (a tela "Supervisao" mostra os quatro lado a lado). */
const CG_GRUPO_SUPERVISAO = ['GRANDEZA', 'NOBRE_GRANDEZA', 'PESAVEIS', 'BLOCADO'];
const CG_EQUIP_PADRAO = { PALETEIRA: 12, CARRINHO: 35, CHECKOUT: 18, COLETOR: 12 };
const CG_EQUIP_DONO = { CARRINHO: 'MIUDEZA' };       // carrinho e sempre da Miudeza; paleteira vai e volta do pool
/*
 * 8.15 (pedido da gerencia): a paleteira e o check-out deixam de ser arrastados. Cada SEPARADOR alocado na
 * Grandeza, Nobre Grandeza, Pesaveis ou Blocado usa uma paleteira do pool do CD; cada CONFERENTE alocado
 * (em qualquer deposito) usa um check-out (estacao de conferencia) — um pool so para o CD. Livres = total -
 * manutencao - em uso. A manutencao continua manual. Quem chegou por ultimo (DESDE) e quem fica sem.
 */
/* 12/12 (gerente): o carrinho e o coletor tambem seguem as pessoas — cada separador da Miudeza usa um carrinho e cada
 * separador da Grandeza, Nobre Grandeza, Pesaveis ou Blocado usa um coletor (o mesmo esquema da paleteira). */
const CG_EQUIP_CONSUMO = { PALETEIRA: 'SEPARADOR', CHECKOUT: 'CONFERENTE', CARRINHO: 'SEPARADOR', COLETOR: 'SEPARADOR' };
/*
 * 8.16 (modelo 5x2 da gerencia): so a Miudeza e o Nobre tem check-out — um pool em cada um (Miudeza 8,
 * Nobre 10, confirmado pela gerencia em 26/11; editaveis). O conferente dos outros depositos nao usa.
 * Cada POOL: o tipo e, no check-out, o deposito (a coluna DEPOSITO da linha).
 */
const CG_POOLS = [
  { id: 'PALETEIRA', tipo: 'PALETEIRA', dep: '', padrao: 12, papel: 'SEPARADOR', deps: ['GRANDEZA', 'NOBRE_GRANDEZA', 'PESAVEIS', 'BLOCADO'] },
  { id: 'CARRINHO', tipo: 'CARRINHO', dep: 'MIUDEZA', padrao: 35, papel: 'SEPARADOR', deps: ['MIUDEZA'] },
  { id: 'COLETOR', tipo: 'COLETOR', dep: '', padrao: 12, papel: 'SEPARADOR', deps: ['GRANDEZA', 'NOBRE_GRANDEZA', 'PESAVEIS', 'BLOCADO'] },
  { id: 'CHECKOUT_MIUDEZA', tipo: 'CHECKOUT', dep: 'MIUDEZA', padrao: 8, papel: 'CONFERENTE', deps: ['MIUDEZA'] },
  { id: 'CHECKOUT_NOBRE', tipo: 'CHECKOUT', dep: 'NOBRE', padrao: 10, papel: 'CONFERENTE', deps: ['NOBRE'] }
];
function cgPool_(tipo, dep) {
  tipo = String(tipo || '').toUpperCase(); dep = String(dep || '').toUpperCase();
  return CG_POOLS.filter(function (x) { return x.tipo === tipo && (tipo !== 'CHECKOUT' || x.dep === dep); })[0] || null;
}
function cgDoPool_(r, pool) { return String(r.TIPO) === pool.tipo && (pool.tipo !== 'CHECKOUT' || String(r.DEPOSITO || '') === pool.dep); }
const CG_EQUIP_NOME = { PALETEIRA: ['Paleteira', 'paleteira', 'paleteiras'], CARRINHO: ['Carrinho', 'carrinho', 'carrinhos'], CHECKOUT: ['Check-out', 'check-out', 'check-outs'], COLETOR: ['Coletor', 'coletor', 'coletores'] };
/*
 * EQUILIBRIO ENTRE DEPOSITOS (25/11): os depositos tem que andar juntos — a carga so sai quando
 * TODOS os depositos dela terminam. Diferenca entre o mais adiantado e o mais atrasado, em pontos
 * percentuais: ate EQUILIBRADO = Equilibrado; ate ATENCAO = Atencao; acima = Desequilibrado.
 * Os limites ficam em PARAMETROS (CARGA_EQUILIBRIO_PP e CARGA_ATENCAO_PP), editaveis na Configuracao.
 */
const CG_EQUILIBRIO_PADRAO = { equilibrado: 10, atencao: 20, peso24h: 2 };
/*
 * 30/11 (gerente): o flowrack do Nobre tem QUATRO andares, 1º ao 4º — o do chao e o 1º (nao ha "terreo"). O
 * ANDAR gravado e o numero do andar (1 a 4); CG_ANDARES[andar - 1] e o nome. Ver cgMigrarAndares_ (de 0-4 para 1-4).
 */
const CG_ANDARES = ['1º andar', '2º andar', '3º andar', '4º andar'];
function cgAndarValido_(d, andar) { return d && d.andares && andar >= 1 && andar <= d.andares && Math.floor(andar) === andar; }
function cgNomeAndar_(andar) { return CG_ANDARES[andar - 1] || ('andar ' + andar); }
const CG_PAPEIS = ['SEPARADOR', 'CONFERENTE'];
const CG_ESTADOS_EQUIP = ['LIVRE', 'USO', 'MANUTENCAO'];
const CG_MAX_CARGAS = 3000;
const CG_MAX_EQUIP = 60;
const CG_CELULA_MAX = 45000;          // a celula do Sheets aceita 50 mil caracteres
const CG_SNAPSHOTS_NA_PLANILHA = 6;   // os mais novos guardam as cargas na propria planilha; os outros vao para o Drive
const CG_JANELA_RITMO_H = 3;          // o ritmo olha as ultimas 3 horas de envios
const CG_INTERVALO_MAX_H = 4;         // dois envios com mais de 4 h entre eles (a noite) nao entram no ritmo
const CG_HISTORICO_H = 36;            // a linha do tempo mostra as ultimas 36 horas

/* ------------------------------------------------------------------ */
/* DATAS (o relatorio traz a hora local; as contas sao em minutos)      */
/* ------------------------------------------------------------------ */

/*
 * "2026-11-25T08:05:37" (hora local do CD) ou ''.
 * 08/12: tambem aceita o que a planilha faz com esse texto numa celula que nao esta como texto (@): a Date
 * (formatada na hora do CD — era o envio que "sumia" da tela) e o numero de serie de data do Sheets
 * (dias desde 30/12/1899, com a hora em fracao). E "2026-11-25 08:05:37" (com espaco).
 */
function cgIso_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') {
    if (isNaN(v.getTime())) return '';
    v = Utilities.formatDate(v, fuso(), "yyyy-MM-dd'T'HH:mm:ss");
  } else if (typeof v === 'number' && v > 40000 && v < 80000) {
    v = Utilities.formatDate(new Date(Math.round((v - 25569) * 86400) * 1000), 'UTC', "yyyy-MM-dd'T'HH:mm:ss");
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(v || '').trim());
  if (!m) return '';
  const a = +m[1], me = +m[2], d = +m[3], h = +m[4], mi = +m[5], s = +(m[6] || 0);
  if (a < 2020 || a > 2100 || me < 1 || me > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return '';
  const dt = new Date(Date.UTC(a, me - 1, d, h, mi, s));
  if (dt.getUTCDate() !== d) return '';                      // 31/11 nao existe
  return m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + (m[6] || '00');
}
/* Minutos "de relogio" desde 1970, contando a hora local como se fosse UTC: so serve para diferencas. */
function cgMin_(iso) {
  if (typeof iso !== 'string') iso = cgIso_(iso);      // 08/12: Date ou numero que veio da planilha
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(iso || ''));
  if (!m) return 0;
  return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) / 60000);
}
function cgAgoraIso_() { return Utilities.formatDate(new Date(), fuso(), "yyyy-MM-dd'T'HH:mm:ss"); }
function cgBr_(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(iso || ''));
  return m ? m[3] + '/' + m[2] + '/' + m[1] + ' ' + m[4] + ':' + m[5] : String(iso || '');
}

/* ------------------------------------------------------------------ */
/* CELULAS                                                             */
/* ------------------------------------------------------------------ */

/* Uma celula do relatorio: 'X' · '-' · 'a/b' · '' (nao lida). Qualquer outra coisa vira ''. */
function cgCelula_(v) {
  const t = String(v == null ? '' : v).replace(/\s+/g, '').toUpperCase();
  if (t === 'X' || t === '✓' || t === 'OK') return 'X';
  if (t === '-' || t === '–' || t === '—') return '-';
  const m = /^(\d{1,5})\/(\d{1,5})$/.exec(t);
  if (m) {
    const a = +m[1], b = +m[2];
    if (b > 0 && a <= b) return a + '/' + b;
  }
  return '';
}
/* { a, b, x, nada } de uma celula ja normalizada. */
function cgPartes_(c) {
  if (c === 'X') return { x: true, a: 0, b: 0 };
  if (c === '-') return { nada: true, a: 0, b: 0 };
  const m = /^(\d+)\/(\d+)$/.exec(c || '');
  if (m) return { a: +m[1], b: +m[2], completa: +m[1] >= +m[2] };
  return { vazia: true, a: 0, b: 0 };
}
function cgCompleta_(c) { const p = cgPartes_(c); return !!(p.x || p.completa); }

/* ------------------------------------------------------------------ */
/* VALIDACAO DO QUE VEIO DA TELA                                       */
/* ------------------------------------------------------------------ */

function cgTexto_(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }

/* Os depositos do relatorio: os conhecidos pelo id; um deposito novo no relatorio entra com o nome dele. */
function cgDepositosDoEnvio_(lista) {
  const saida = [], vistos = {};
  (Array.isArray(lista) && lista.length ? lista : CG_DEPOSITOS).slice(0, 12).forEach(function (d) {
    const bruto = typeof d === 'string' ? d : (d && (d.id || d.nome));
    const id = cgIdDeposito_(bruto);
    if (!id || vistos[id]) return;
    vistos[id] = true;
    const conhecido = CG_DEPOSITOS.filter(function (x) { return x.id === id; })[0];
    saida.push({ id: id, nome: conhecido ? conhecido.nome : cgTexto_(d && d.nome || bruto, 30) });
  });
  if (!saida.length) throw new Error('A situação de carga veio sem nenhum depósito.');
  return saida;
}
function cgIdDeposito_(v) {
  const t = String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  if (!t) return '';
  if (/NOBRE/.test(t) && /GRAND/.test(t)) return 'NOBRE_GRANDEZA';
  if (/NOBRE/.test(t)) return 'NOBRE';
  if (/GRAND/.test(t)) return 'GRANDEZA';
  if (/MIUD/.test(t)) return 'MIUDEZA';
  if (/BLOC/.test(t)) return 'BLOCADO';
  if (/PESAV|PESAD/.test(t)) return 'PESAVEIS';
  return t.replace(/ /g, '_').slice(0, 24);
}

/* As cargas que vieram da tela, conferidas. Devolve { cargas, recusadas }. */
function cgCargasDoEnvio_(lista, depositos) {
  if (!Array.isArray(lista) || !lista.length) throw new Error('Nenhuma carga lida. Confira se o PDF é a Situação de Expedição das Cargas.');
  if (lista.length > CG_MAX_CARGAS) throw new Error('São ' + lista.length + ' linhas: mais do que uma situação de carga costuma ter (' + CG_MAX_CARGAS + ').');
  const cargas = [], recusadas = [], vistas = {};
  lista.forEach(function (c, i) {
    c = c || {};
    const n = String(c.nro || c.n || '').replace(/\D+/g, '');
    if (!/^\d{3,10}$/.test(n)) { recusadas.push('linha ' + (i + 1) + ': número da carga inválido'); return; }
    if (vistas[n]) { recusadas.push('carga ' + n + ' repetida'); return; }
    vistas[n] = true;
    const s = {};
    let lidas = 0;
    depositos.forEach(function (d) {
      const par = (c.d && (c.d[d.id] || c.d[d.nome])) || (c.s && c.s[d.id]) || [];
      const sep = cgCelula_(Array.isArray(par) ? par[0] : par.sep);
      const conf = cgCelula_(Array.isArray(par) ? par[1] : par.conf);
      if (sep || conf) lidas++;
      s[d.id] = [sep, conf];
    });
    if (!lidas) { recusadas.push('carga ' + n + ': nenhuma célula de depósito lida'); return; }
    cargas.push({
      n: n,
      nm: cgTexto_(c.nome || c.nm, 160),
      v: cgTexto_(c.veiculo || c.v, 40),
      bx: cgTexto_(c.box || c.bx, 8).replace(/[^\w-]/g, ''),
      h: c.h24 || c.h ? 1 : 0,
      s: s
    });
  });
  if (!cargas.length) throw new Error('Nenhuma carga ficou de pé depois da conferência: ' + recusadas.slice(0, 3).join('; ') + '.');
  return { cargas: cargas, recusadas: recusadas };
}

/* Assinatura do conteudo (para recusar o mesmo arquivo duas vezes). */
function cgAssinatura_(emitido, cargas) {
  const texto = emitido + '|' + cargas.map(function (c) {
    return [c.n, c.nm, c.v, c.bx, c.h, Object.keys(c.s).sort().map(function (k) { return k + ':' + c.s[k].join(','); }).join(';')].join('|');
  }).join('\n');
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texto, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('').slice(0, 32);
}

/* ------------------------------------------------------------------ */
/* LEITURA DOS SNAPSHOTS                                               */
/* ------------------------------------------------------------------ */

function cgJson_(t, padrao) { try { const v = JSON.parse(String(t || '')); return v == null ? padrao : v; } catch (e) { return padrao; } }

/* Os snapshots vivos, do mais novo para o mais velho (pela emissao; empate pelo envio). */
function cgSnapshots_() {
  return listar('CARGA_SNAPSHOTS').filter(function (r) { return cgIso_(r.EMITIDO_EM); }).sort(function (a, b) {
    const d = cgMin_(b.EMITIDO_EM) - cgMin_(a.EMITIDO_EM);
    return d || String(b.ENVIADO_EM || '').localeCompare(String(a.ENVIADO_EM || ''));
  });
}

/* As cargas de um snapshot: da planilha ou, nos mais antigos, do arquivo no Drive. */
function cgCargasDe_(linha) {
  const bruto = String(linha && linha.CARGAS || '');
  if (!bruto) return [];
  // 09/12: no Firebase as cargas ficam nos pedacos do envio (filiais/F/carga/CARGA_SNAPSHOTS/linhas/ID/partes)
  if (bruto.indexOf('FB:') === 0) return typeof fbCargasDoSnapshot_ === 'function' ? fbCargasDoSnapshot_(linha.ID) : [];
  if (bruto.indexOf('DRIVE:') === 0) {
    try { return cgJson_(DriveApp.getFileById(bruto.slice(6)).getBlob().getDataAsString(), []); }
    catch (e) { return []; }
  }
  // Envio grande: o texto continua nas colunas CARGAS_2 e CARGAS_3.
  return cgJson_(bruto + String(linha.CARGAS_2 || '') + String(linha.CARGAS_3 || ''), []);
}

/* ------------------------------------------------------------------ */
/* RESUMO DE UM SNAPSHOT                                               */
/* ------------------------------------------------------------------ */

/*
 * Por deposito:
 *   cargas        cargas com trabalho no deposito (SEP ou CONF diferente de "-")
 *   concluidas    SEP e CONF prontos (X, ou a/b com a = b)
 *   naoIniciadas  nada separado ainda (0/b)
 *   emSep         separacao comecada e nao terminada
 *   emConf        separacao pronta, conferencia por terminar
 *   restSep/Conf  tarefas que faltam: soma de (b - a) das celulas a/b
 *   sepFeitas/Total, confFeitas/Total: tarefas feitas e totais; a celula X
 *                 conta o tamanho que a carga teve no ultimo a/b visto (tb);
 *                 sem tamanho conhecido, a media de tarefas por carga do deposito
 *   h24Pend       cargas de 24 horas com o deposito por terminar
 */
function cgResumo_(cargas, depositos) {
  const dep = {};
  depositos.forEach(function (d) {
    const r = { cargas: 0, concluidas: 0, naoIniciadas: 0, emSep: 0, emConf: 0, restSep: 0, restConf: 0,
      sepFeitas: 0, sepTotal: 0, confFeitas: 0, confTotal: 0, h24Pend: 0, estimadas: 0 };
    let somaB = 0, nB = 0;
    cargas.forEach(function (c) {
      const par = c.s[d.id] || ['', ''];
      [0, 1].forEach(function (k) { const p = cgPartes_(par[k]); if (p.b) { somaB += p.b; nB++; } });
    });
    const media = nB ? somaB / nB : 1;
    cargas.forEach(function (c) {
      const par = c.s[d.id] || ['', ''];
      const ps = cgPartes_(par[0]), pc = cgPartes_(par[1]);
      if ((ps.nada || ps.vazia) && (pc.nada || pc.vazia)) return;
      r.cargas++;
      const tam = (c.tb && c.tb[d.id]) || 0;
      const sepOk = ps.x || ps.completa || ps.nada, confOk = pc.x || pc.completa || pc.nada;
      if (sepOk && confOk) r.concluidas++;
      else if (sepOk) r.emConf++;
      else if (ps.a > 0) r.emSep++;
      else r.naoIniciadas++;
      if (c.h && !(sepOk && confOk)) r.h24Pend++;
      [[ps, 'Sep'], [pc, 'Conf']].forEach(function (x) {
        const p = x[0];
        if (p.nada || p.vazia) return;
        if (p.x) {
          const t = tam || media;
          if (!tam) r.estimadas++;
          r[x[1].toLowerCase() + 'Feitas'] += t; r[x[1].toLowerCase() + 'Total'] += t;
          return;
        }
        r[x[1].toLowerCase() + 'Feitas'] += p.a; r[x[1].toLowerCase() + 'Total'] += p.b;
        r['rest' + x[1]] += p.b - p.a;
      });
    });
    ['sepFeitas', 'sepTotal', 'confFeitas', 'confTotal'].forEach(function (k) { r[k] = Math.round(r[k]); });
    dep[d.id] = r;
  });
  const total = cargas.length;
  const prontas = cargas.filter(function (c) {
    return depositos.every(function (d) { const par = c.s[d.id] || ['', '']; return cgCompletaOuNada_(par[0]) && cgCompletaOuNada_(par[1]); });
  }).length;
  const h24 = cargas.filter(function (c) { return c.h; });
  const h24Pend = h24.filter(function (c) {
    return !depositos.every(function (d) { const par = c.s[d.id] || ['', '']; return cgCompletaOuNada_(par[0]) && cgCompletaOuNada_(par[1]); });
  }).length;
  return { v: 1, total: total, prontas: prontas, h24: h24.length, h24Pend: h24Pend, dep: dep };
}
function cgCompletaOuNada_(c) { const p = cgPartes_(c); return !!(p.x || p.completa || p.nada || p.vazia); }

/* Tarefas feitas por deposito numa carga (a celula X conta o tamanho conhecido). */
function cgFeitas_(c, idDep) {
  const par = (c.s && c.s[idDep]) || ['', ''];
  const tam = (c.tb && c.tb[idDep]) || 0;
  return [0, 1].map(function (k) {
    const p = cgPartes_(par[k]);
    if (p.x) return tam;
    return p.a || 0;
  });
}

/*
 * ACOMPANHAMENTO de uma carga entre envios (vai junto com cada carga):
 *   pv  minuto da primeira emissao em que a carga apareceu
 *   um  { deposito: minuto da ultima emissao em que a celula mudou }
 *   tb  { deposito: maior b ja visto (o tamanho da carga no deposito) }
 * E o "desde": tarefas feitas desde o envio anterior, por deposito.
 */
function cgAcompanhar_(cargas, anteriores, depositos, minNovo, minAnterior) {
  const antes = {};
  (anteriores || []).forEach(function (c) { antes[c.n] = c; });
  const desde = {};
  depositos.forEach(function (d) { desde[d.id] = { sep: 0, conf: 0, cargas: 0 }; });
  cargas.forEach(function (c) {
    const a = antes[c.n];
    c.pv = a && a.pv ? a.pv : minNovo;
    c.um = {}; c.tb = {};
    depositos.forEach(function (d) {
      const par = c.s[d.id] || ['', ''];
      const parAntes = a && a.s && a.s[d.id];
      const tamAntes = (a && a.tb && a.tb[d.id]) || 0;
      const bs = par.map(function (x) { return cgPartes_(x).b || 0; });
      c.tb[d.id] = Math.max(tamAntes, bs[0], bs[1]);
      if (!c.tb[d.id]) delete c.tb[d.id];
      const igual = parAntes && parAntes[0] === par[0] && parAntes[1] === par[1];
      c.um[d.id] = igual && a.um && a.um[d.id] ? a.um[d.id] : minNovo;
      if (!a && !minAnterior) return;
      const agora = cgFeitas_(c, d.id), ant = a ? cgFeitas_(a, d.id) : [0, 0];
      desde[d.id].sep += Math.max(0, agora[0] - ant[0]);
      desde[d.id].conf += Math.max(0, agora[1] - ant[1]);
      if (cgCompleta_(par[0]) && cgCompleta_(par[1]) && !(parAntes && cgCompleta_(parAntes[0]) && cgCompleta_(parAntes[1]))) desde[d.id].cargas++;
    });
  });
  return { desde: desde, horas: minAnterior ? Math.max(0, (minNovo - minAnterior) / 60) : 0 };
}

/* ------------------------------------------------------------------ */
/* EQUIPE (Quadro do CD) E ALOCACAO                                    */
/* ------------------------------------------------------------------ */

/* As pessoas ativas da aba GERAL do Quadro (a copia de 5 minutos do Quadro.gs). */
function cgPessoasDoQuadro_() {
  const id = typeof idPlanilhaQuadro_ === 'function' ? idPlanilhaQuadro_() : '';
  if (!id) return { pessoas: [], aviso: 'Ligue a planilha do Quadro do CD (módulo Quadro do CD) para trazer a lista de funcionários.' };
  let q;
  try { q = quadroLidoQ_(id, parametrosFeriasQ_()); }
  catch (e) { return { pessoas: [], aviso: 'Não consegui ler o Quadro do CD: ' + (e.message || e) }; }
  const vistas = {};
  const pessoas = [];
  (q.geral || []).forEach(function (g) {
    if (!g.ativo || !g.nome) return;
    let k = g.cod ? 'C' + String(g.cod).replace(/[^\w-]/g, '') : (g.rh ? 'R' + String(g.rh).replace(/[^\w-]/g, '') : 'N' + cgChaveNome_(g.nome));
    if (vistas[k]) k = k + '-' + g.ref;
    vistas[k] = true;
    pessoas.push({ k: k, nome: g.nome, funcao: g.funcao || '', equipe: g.equipe || g.equipeBruta || '', situacao: g.situacao || 'ATIVO' });
  });
  return { pessoas: pessoas, aviso: '', fonte: q.fonte ? q.fonte.nome : '' };
}
function cgChaveNome_(nome) {
  return String(nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]+/g, '').slice(0, 40);
}

function cgEquipe_() {
  return listar('CARGA_EQUIPE').map(function (r) {
    return { id: r.ID, k: String(r.PESSOA || ''), nome: String(r.NOME || ''), funcao: String(r.FUNCAO || ''), equipe: String(r.EQUIPE || ''),
      dep: String(r.DEPOSITO || ''), papel: String(r.PAPEL || ''), andar: r.ANDAR === '' || r.ANDAR == null ? -1 : Number(r.ANDAR),
      desde: String(r.DESDE || ''), por: String(r.ATUALIZADO_POR || r.CRIADO_POR || ''),
      rua: r.RUA === '' || r.RUA == null ? 0 : (Number(r.RUA) || 0), he: cgIso_(r.HORA_EXTRA_ATE) || '' };
  }).filter(function (x) { return x.k && x.dep; });
}

/* Contagem de quem esta em cada deposito agora: { DEP: { sep, conf, andares: [..] } } */
function cgContagemEquipe_(equipe) {
  const c = {};
  CG_DEPOSITOS.forEach(function (d) { c[d.id] = { sep: 0, conf: 0, andares: [0, 0, 0, 0] }; });
  equipe.forEach(function (p) {
    const x = c[p.dep];
    if (!x) return;
    if (p.papel === 'CONFERENTE') x.conf++;
    else { x.sep++; if (p.andar >= 1 && p.andar <= 4) x.andares[p.andar - 1]++; }
  });
  return c;
}

/* ------------------------------------------------------------------ */
/* EQUIPAMENTOS                                                        */
/* ------------------------------------------------------------------ */

/*
 * Os equipamentos: { id, tipo, numero, estado, dep, obs, quando, por }. dep: onde a paleteira esta em
 * uso ('' = no pool ou na manutencao); carrinho: sempre MIUDEZA. Tipo que nunca foi gravado (banco
 * antigo sem a semente) aparece com a quantidade padrao, tudo livre — a primeira mudanca grava.
 */
function cgEquipamentos_() {
  const linhas = listar('CARGA_EQUIPAMENTOS');
  const saida = [];
  CG_POOLS.forEach(function (pool) {
    const minhas = linhas.filter(function (r) { return cgDoPool_(r, pool); }).sort(function (a, b) { return Number(a.NUMERO) - Number(b.NUMERO); });
    if (!minhas.length) {
      for (let i = 1; i <= pool.padrao; i++) saida.push(cgEquipVirtual_(pool, i));
      return;
    }
    minhas.forEach(function (r) {
      if (Number(r.NUMERO) < 1) return;          // a linha 0 so guarda que a quantidade foi para zero
      let estado = CG_ESTADOS_EQUIP.indexOf(String(r.ESTADO)) !== -1 ? String(r.ESTADO) : 'LIVRE';
      if (CG_EQUIP_CONSUMO[pool.tipo] && estado === 'USO') estado = 'LIVRE';   // 8.15: o uso vem das pessoas alocadas
      saida.push({ id: r.ID, tipo: pool.tipo, pool: pool.id, numero: Number(r.NUMERO), estado: estado, dep: pool.dep,
        obs: String(r.OBSERVACAO || ''), quando: String(r.ATUALIZADO_EM || ''), por: String(r.ATUALIZADO_POR || '') });
    });
  });
  return saida;
}
function cgEquipVirtual_(pool, i) {
  return { id: '', tipo: pool.tipo, pool: pool.id, numero: i, estado: 'LIVRE', dep: pool.dep, obs: '', quando: '', por: '' };
}
function cgSementeDoPool_(pool) {
  const l = [];
  for (let i = 1; i <= pool.padrao; i++) l.push({ TIPO: pool.tipo, DEPOSITO: pool.dep, NUMERO: String(i), ESTADO: 'LIVRE' });
  return l;
}

/*
 * SEMENTE (instalacao, migracoes e filial nova): 12 paleteiras no pool do CD, 35 carrinhos na Miudeza e
 * os check-outs (8 na Miudeza, 10 no Nobre), tudo livre. So o POOL que nunca teve linha nenhuma (nem a
 * linha 0 de quem zerou) — o que a gerencia ajustou depois fica.
 */
function semearEquipamentosCarga_() {
  const todas = listar('CARGA_EQUIPAMENTOS', true);
  let linhas = [];
  CG_POOLS.forEach(function (pool) {
    if (todas.some(function (r) { return cgDoPool_(r, pool); })) return;
    linhas = linhas.concat(cgSementeDoPool_(pool));
  });
  if (!linhas.length) return false;
  inserirVarios('CARGA_EQUIPAMENTOS', linhas, 'sistema');
  return true;
}

/*
 * MIGRACAO 8.15: a paleteira "em uso" num deposito (arrastada a mao ate a 8.14) volta para LIVRE — o uso
 * agora e calculado pelos separadores alocados; a manutencao fica como estava.
 * 8.16: o check-out do CD inteiro (DEPOSITO vazio, da 8.15) sai; entram os da Miudeza e os do Nobre.
 * As duas podem rodar de novo: so mexem no que ainda esta no jeito antigo.
 */
function migrarCarga815_() {
  let mexeu = false;
  const vivas = listar('CARGA_EQUIPAMENTOS');
  const emUso = vivas.filter(function (r) { return CG_EQUIP_CONSUMO[String(r.TIPO)] && String(r.ESTADO) === 'USO'; });
  if (emUso.length) {
    atualizarVarios('CARGA_EQUIPAMENTOS', emUso.map(function (r) { return { id: r.ID, linha: r._linha, campos: { ESTADO: 'LIVRE', DEPOSITO: '' } }; }), 'migracao');
    mexeu = true;
  }
  if (migrarCheckoutsPorDeposito_()) mexeu = true;
  if (semearEquipamentosCarga_()) mexeu = true;
  return mexeu;
}
function migrarCheckoutsPorDeposito_() {
  const velhos = listar('CARGA_EQUIPAMENTOS', true).filter(function (r) {
    return String(r.TIPO) === 'CHECKOUT' && ['MIUDEZA', 'NOBRE'].indexOf(String(r.DEPOSITO || '')) === -1 && String(r.EXCLUIDO || '') !== 'SIM';
  });
  if (!velhos.length) return false;
  atualizarVarios('CARGA_EQUIPAMENTOS', velhos.map(function (r) { return { id: r.ID, linha: r._linha, campos: { EXCLUIDO: 'SIM' } }; }), 'migracao');
  esquecerLeituras();
  return true;
}

/* Dentro da trava: grava as linhas do pool que so existiam no padrao (banco sem a semente). */
function cgMaterializar_(pool, quem) {
  if (listar('CARGA_EQUIPAMENTOS').some(function (r) { return cgDoPool_(r, pool); })) return;
  inserirVarios('CARGA_EQUIPAMENTOS', cgSementeDoPool_(pool), quem);
  esquecerLeituras();
}

/* ------------------------------------------------------------------ */
/* GERACAO (a tela pergunta de tempos em tempos)                        */
/* ------------------------------------------------------------------ */

const CG_TABELAS_VIVAS = ['CARGA_SNAPSHOTS', 'CARGA_EQUIPE', 'CARGA_EQUIPAMENTOS', 'CARGA_SEQUENCIA', 'CARGA_PRESENCA', 'CARGA_PASSAGEM', 'CARGA_OCORRENCIAS', 'CARGA_IRREGULARIDADES',
  'CARGA_BOXES', 'CARGA_CARREGAMENTO', 'CARGA_PESSOAS', 'CARGA_ALOCACOES', 'CARGA_CADASTRO'];
function cgGeracao_() {
  // 09/12: com o Firebase ligado, a geracao e o g de cada tabela no Firestore (Firebase.gs) — a tela que nao abriu o SDK pergunta isto.
  if (typeof fbUsaTabela_ === 'function' && fbUsaTabela_('CARGA_SNAPSHOTS')) return fbGeracaoCarga_();
  return CG_TABELAS_VIVAS.map(function (t) { return geracaoTabela(t); }).join('.');
}

function acaoGeracaoCarga(usuario) {
  cgAutoTurno_();          // a alocacao automatica da entrada/saida do turno (rapida quando ja foi feita)
  // 28/11: buf = o selo do Agente Sincronizador (quantas alteracoes ainda nao desceram para a planilha).
  const fb = typeof fbUsaTabela_ === 'function' && fbUsaTabela_('CARGA_SNAPSHOTS');
  return { ok: true, g: cgGeracao_(), buf: !fb && typeof bufResumoCurto_ === 'function' ? bufResumoCurto_() : null };
}

/*
 * LEITOR DE PDF DENTRO DO PROJETO (27/11). A rede da Bartofil (ou o proxy do servidor em nuvem)
 * barrava a cdnjs: "Nao consegui carregar o leitor de PDF". O pdf.js agora mora nos arquivos
 * LeitorPdf.html (pdf.min.js) e LeitorPdfTrabalhador.html (o "trabalhador"), comprimidos (gzip) em
 * base64url — so letras, numeros, - e _: o HtmlService nao apaga nem troca nada (ver
 * ferramentas/embutir-pdfjs.js). A tela pede um por vez (qual: 'trabalhador' ou 'leitor') quando a
 * janela "Enviar situacao" abre, descomprime no navegador e guarda neste navegador (a proxima abertura
 * nem pergunta). Leitura do menu Situacao de Carga: basta Ver.
 */
const CG_LEITOR_PDF = { leitor: 'LeitorPdf', trabalhador: 'LeitorPdfTrabalhador' };
function acaoLeitorPdf(usuario, params) {
  exigirPorta_();
  const qual = String((params && params.qual) || 'leitor');
  if (qual === 'veiculos') return cgVeiculosDoArquivo_();
  const nome = Object.prototype.hasOwnProperty.call(CG_LEITOR_PDF, qual) ? CG_LEITOR_PDF[qual] : '';
  if (!nome) throw new Error('Pedido inválido para o leitor de PDF.');
  return cgLeitorPdfDoArquivo_(nome);
}
/* { arquivo, versao, carimbo, bytes, sha, b64 } — ou { ok: false } quando o arquivo nao foi colado no projeto. */
function cgLeitorPdfDoArquivo_(nome) {
  let texto = '';
  try { texto = HtmlService.createHtmlOutputFromFile(nome).getContent(); }
  catch (e) { return { ok: false, erro: 'O arquivo ' + nome + '.html não está no projeto do Apps Script (Atualização incompleta).' }; }
  const m = /GSL-PDFJS (\S+) (\S+) (\S+) (\d+) (\w+)\s*\n([\s\S]*?)\n\s*FIM/.exec(texto);
  if (!m) return { ok: false, erro: 'O arquivo ' + nome + '.html está incompleto: cole de novo o arquivo inteiro.' };
  return { ok: true, arquivo: m[1], versao: m[2], carimbo: m[3], bytes: Number(m[4]), sha: m[5],
    b64: m[6].replace(/[^A-Za-z0-9_-]/g, '') };
}

/*
 * OS VEICULOS VISTOS DE CIMA (28/11). A Situacao dos BOXs desenha as docas com os caminhoes da Bartofil
 * de re na porta; as imagens (WebP) moram no arquivo CargaVeiculos.html, em base64url (so letras, numeros,
 * - e _), gerado por ferramentas/embutir-veiculos.js. A tela pede pela mesma acao do leitor de PDF
 * (leitorPdf, qual: 'veiculos': leitura do menu Situacao de Carga) so quando a vista dos boxes aparece, e
 * guarda na sessao do navegador. Sem o arquivo, a tela fica com os desenhos dela.
 * -> { ok, carimbo, imgs: { carreta: { w, h, bytes, b64 }, ... } } ou { ok: false, erro }.
 */
function cgVeiculosDoArquivo_() {
  let texto = '';
  try { texto = HtmlService.createHtmlOutputFromFile('CargaVeiculos').getContent(); }
  catch (e) { return { ok: false, erro: 'O arquivo CargaVeiculos.html não está no projeto do Apps Script (Atualização incompleta).' }; }
  const cab = /GSL-VEICULOS (\S+) (\d+)/.exec(texto);
  if (!cab) return { ok: false, erro: 'O arquivo CargaVeiculos.html está incompleto: cole de novo o arquivo inteiro.' };
  const imgs = {};
  const re = /IMG ([a-z0-9]+) (\d+) (\d+) (\d+) (\w+)\s*\n([\s\S]*?)\n\s*FIM/g;
  let m;
  while ((m = re.exec(texto))) imgs[m[1]] = { w: Number(m[2]), h: Number(m[3]), bytes: Number(m[4]), b64: m[6].replace(/[^A-Za-z0-9_-]/g, '') };
  if (Object.keys(imgs).length !== Number(cab[2])) return { ok: false, erro: 'O arquivo CargaVeiculos.html está incompleto: cole de novo o arquivo inteiro.' };
  return { ok: true, carimbo: cab[1], imgs: imgs };
}

/* ------------------------------------------------------------------ */
/* TELA                                                                */
/* ------------------------------------------------------------------ */

function dadosCarga(usuario, params) {
  cgAutoTurno_();
  const snaps = cgSnapshots_();
  const ultimo = snaps[0] || null;
  // 08/12: linhas gravadas que a leitura nao reconhece (a tela avisa em vermelho em vez de "nenhuma situacao")
  const ignorados = listar('CARGA_SNAPSHOTS').length - snaps.length;
  const equipe = cgEquipe_();
  const contagem = cgContagemEquipe_(equipe);
  const quadro = cgPessoasDoQuadro_();
  const agora = cgAgoraIso_();
  const turnos = cgTurnos_();
  const base = {
    g: cgGeracao_(),
    podeEditar: podeEditar(usuario, 'carga'),
    podeSequencia: cgPodeSequencia_(usuario),   // 14/12: a ordem da Sequencia e do coordenador
    depositos: CG_DEPOSITOS.map(function (d) { return { id: d.id, nome: d.nome, equip: d.equip, andares: d.andares || 0 }; }),
    andares: CG_ANDARES,
    filial: filialAtual().nome,
    pessoas: quadro.pessoas,
    avisoQuadro: quadro.aviso,
    fonteQuadro: quadro.fonte || '',
    equipe: equipe,
    equipamentos: cgEquipamentos_(),
    agora: agora,
    snapshot: null,
    historico: [],
    // fase 2 (8.15)
    turnos: turnos,
    turnoAgora: cgTurnosNoHorario_(turnos, cgMinDoDia_(agora)),
    faltas: cgFaltas_(turnos, agora, true),
    flowrack: { ruas: cgRuasFlowrack_() },
    envios: cgListaEnvios_(snaps),
    passagens: cgPassagens_(),
    sequencia: null,
    patio: null,
    voce: { email: usuario.email, nome: String(usuario.nome || usuario.email || '') },
    // fase 3 (8.16)
    subturnos: cgSubturnos_(),
    turnoAdm: cgHorarioAdm_(),
    automaticas: cgAutoDaTela_(agora),
    cadastro: cgCadastro_(),
    // 12/12: as ocorrencias do turno
    ocorrencias: cgOcorrenciasDaTela_(),
    // 14/12: irregularidade de deposito (a tela fica vermelha enquanto houver uma aberta)
    irregularidades: cgIrregularidadesDaTela_(),
    irregLog: cgIrregLog_(usuario),   // so para administradores (null para os outros)
    pools: CG_POOLS.map(function (x) { return { id: x.id, tipo: x.tipo, dep: x.dep, papel: x.papel || '', deps: x.deps || [], padrao: x.padrao }; }),
    // 28/11: o Agente Sincronizador (BufferCarga.gs) — o selo "Planilha em dia" / "N alteracoes na fila".
    buffer: typeof bufStatusCarga_ === 'function' ? bufStatusCarga_() : null,
    // 08/12: o Diagnostico da Situacao de Carga (so o administrador) e os envios que a leitura nao reconhece
    admin: ehAdministrador(usuario),
    snapshotsIgnorados: ignorados,
    // 09/12: o Firebase (FIREBASE_CARGA_ATIVO = SIM): a tela escuta o Firestore e grava direto nele (null = como antes)
    firebase: typeof fbInfoTela_ === 'function' ? fbInfoTela_() : null
  };
  if (!ultimo) { base.sequencia = cgSequenciaDaTela_([]); base.patio = cgPatioDaTela_([]); return base; }

  const depositos = cgJson_(ultimo.DEPOSITOS, null) || CG_DEPOSITOS.map(function (d) { return { id: d.id, nome: d.nome }; });
  const cargas = cgCargasDe_(ultimo);
  const resumo = cgJson_(ultimo.RESUMO, {}) || {};
  const minUlt = cgMin_(ultimo.EMITIDO_EM);

  // Historico: as ultimas 36 horas de envios (a linha do tempo e o ritmo)
  const recentes = snaps.filter(function (s) { return minUlt - cgMin_(s.EMITIDO_EM) <= CG_HISTORICO_H * 60; }).slice(0, 60);
  base.historico = recentes.map(function (s) {
    const r = cgJson_(s.RESUMO, {}) || {};
    const t = cgTotais_(r);
    return { id: s.ID, emitido: cgIso_(s.EMITIDO_EM), enviado: String(s.ENVIADO_EM || ''), por: String(s.ENVIADO_NOME || s.ENVIADO_POR || ''),
      total: r.total || 0, prontas: r.prontas || 0, h24Pend: r.h24Pend || 0, pctSep: t.pctSep, pctConf: t.pctConf, restSep: t.restSep, restConf: t.restConf,
      arquivo: String(s.ARQUIVO || '') };
  });

  base.snapshot = {
    id: ultimo.ID, emitido: cgIso_(ultimo.EMITIDO_EM), enviado: String(ultimo.ENVIADO_EM || ''),
    por: String(ultimo.ENVIADO_NOME || ultimo.ENVIADO_POR || ''), arquivo: String(ultimo.ARQUIVO || ''),
    paginas: Number(ultimo.PAGINAS || 0), naoLidas: Number(ultimo.NAO_LIDAS || 0),
    depositos: depositos, cargas: cargas, resumo: resumo
  };
  base.indicadores = cgIndicadores_(recentes, cargas, depositos, resumo, contagem);
  base.indicadores.equilibrio = cgEquilibrio_(cargas, depositos, contagem, cgLimitesEquilibrio_());
  base.sequencia = cgSequenciaDaTela_(cargas);
  base.patio = cgPatioDaTela_(cargas);
  return base;
}

/* Totais do CD num resumo (para a linha do tempo). */
function cgTotais_(r) {
  let sf = 0, st = 0, cf = 0, ct = 0, rs = 0, rc = 0;
  Object.keys((r && r.dep) || {}).forEach(function (k) {
    const d = r.dep[k];
    sf += d.sepFeitas || 0; st += d.sepTotal || 0; cf += d.confFeitas || 0; ct += d.confTotal || 0;
    rs += d.restSep || 0; rc += d.restConf || 0;
  });
  return { pctSep: st ? Math.round(sf / st * 1000) / 10 : 100, pctConf: ct ? Math.round(cf / ct * 1000) / 10 : 100, restSep: rs, restConf: rc };
}

/*
 * INDICADORES por deposito (ver tambem cgResumo_):
 *   pctSep / pctConf   tarefas feitas / tarefas totais
 *   ritmoSep / Conf    tarefas por hora: soma do "feitas desde o envio anterior" dos envios das ultimas 3 h
 *                      (intervalos de mais de 4 h ficam de fora) / soma das horas desses intervalos
 *   porPessoaSep/Conf  ritmo / media de pessoas alocadas no deposito nesses envios (a alocacao fica gravada em cada envio)
 *   etaMin             minutos para zerar o deposito no ritmo atual: o maior entre restSep/ritmoSep e restConf/ritmoConf
 *   paradas            cargas por terminar, da mais parada para a menos (minutos sem mudar a celula)
 */
function cgIndicadores_(recentes, cargas, depositos, resumo, contagem) {
  const minUlt = recentes.length ? cgMin_(recentes[0].EMITIDO_EM) : 0;
  const janela = recentes.filter(function (s) { return minUlt - cgMin_(s.EMITIDO_EM) <= CG_JANELA_RITMO_H * 60; })
    .map(function (s) { return cgJson_(s.RESUMO, {}) || {}; })
    .filter(function (r) { return r.desde && r.desde.horas > 0 && r.desde.horas <= CG_INTERVALO_MAX_H; });
  const porDep = {};
  depositos.forEach(function (d) {
    const r = (resumo.dep && resumo.dep[d.id]) || {};
    let horas = 0, sep = 0, conf = 0, cargasFeitas = 0, pesSep = 0, pesConf = 0;
    janela.forEach(function (x) {
      const ds = x.desde.dep && x.desde.dep[d.id];
      if (!ds) return;
      horas += x.desde.horas; sep += ds.sep || 0; conf += ds.conf || 0; cargasFeitas += ds.cargas || 0;
      const eq = x.equipe && x.equipe[d.id];
      if (eq) { pesSep += (eq.sep || 0) * x.desde.horas; pesConf += (eq.conf || 0) * x.desde.horas; }
    });
    const ritmoSep = horas ? sep / horas : null, ritmoConf = horas ? conf / horas : null;
    const mediaSep = horas ? pesSep / horas : 0, mediaConf = horas ? pesConf / horas : 0;
    const eta = function (rest, ritmo) { return rest <= 0 ? 0 : (ritmo ? rest / ritmo * 60 : null); };
    const etaSep = eta(r.restSep || 0, ritmoSep), etaConf = eta(r.restConf || 0, ritmoConf);
    const paradas = cargas.filter(function (c) {
      const par = c.s[d.id] || ['', ''];
      if (par[0] === '-' && par[1] === '-') return false;
      if (!par[0] && !par[1]) return false;
      return !(cgCompletaOuNada_(par[0]) && cgCompletaOuNada_(par[1]));
    }).map(function (c) {
      return { n: c.n, nm: c.nm, h: c.h, s: c.s[d.id], parada: Math.max(0, minUlt - ((c.um && c.um[d.id]) || minUlt)),
        fila: Math.max(0, minUlt - (c.pv || minUlt)) };
    }).sort(function (a, b) { return (b.h - a.h) || (b.parada - a.parada) || (b.fila - a.fila); }).slice(0, 12);
    porDep[d.id] = {
      pctSep: r.sepTotal ? Math.round(r.sepFeitas / r.sepTotal * 1000) / 10 : (r.cargas ? 0 : 100),
      pctConf: r.confTotal ? Math.round(r.confFeitas / r.confTotal * 1000) / 10 : (r.cargas ? 0 : 100),
      horasRitmo: Math.round(horas * 100) / 100,
      ritmoSep: ritmoSep == null ? null : Math.round(ritmoSep * 10) / 10,
      ritmoConf: ritmoConf == null ? null : Math.round(ritmoConf * 10) / 10,
      cargasHora: horas ? Math.round(cargasFeitas / horas * 10) / 10 : null,
      porPessoaSep: mediaSep && ritmoSep ? Math.round(ritmoSep / mediaSep * 10) / 10 : null,
      porPessoaConf: mediaConf && ritmoConf ? Math.round(ritmoConf / mediaConf * 10) / 10 : null,
      etaMin: etaSep == null || etaConf == null ? (r.restSep || r.restConf ? null : 0) : Math.round(Math.max(etaSep, etaConf)),
      etaSepMin: etaSep == null ? null : Math.round(etaSep), etaConfMin: etaConf == null ? null : Math.round(etaConf),
      paradas: paradas,
      maisParadaMin: paradas.length ? Math.max.apply(null, paradas.map(function (p) { return p.parada; })) : 0
    };
  });
  return { porDep: porDep, envios: recentes.length, janelaH: CG_JANELA_RITMO_H };
}

/* ------------------------------------------------------------------ */
/* EQUILIBRIO ENTRE DEPOSITOS                                          */
/* ------------------------------------------------------------------ */

function cgLimitesEquilibrio_() {
  const n = function (chave, padrao) { const v = Number(String(parametro(chave, '') || '').replace(',', '.')); return v > 0 && v < 100 ? v : padrao; };
  const eq = n('CARGA_EQUILIBRIO_PP', CG_EQUILIBRIO_PADRAO.equilibrado);
  return { equilibrado: eq, atencao: Math.max(eq, n('CARGA_ATENCAO_PP', CG_EQUILIBRIO_PADRAO.atencao)), peso24h: n('CARGA_PESO_24H', CG_EQUILIBRIO_PADRAO.peso24h) };
}

/*
 * % CONCLUIDO de um deposito, ponderado: (tarefas de SEP + CONF feitas) / (tarefas totais), e cada tarefa
 * de carga de 24 horas pesa `peso24h` (2 = vale o dobro). A celula X conta o tamanho conhecido da carga
 * (o maior b ja visto); sem tamanho, a media de tarefas por celula do deposito.
 */
function cgPctPonderado_(cargas, idDep, peso24h) {
  let somaB = 0, nB = 0;
  cargas.forEach(function (c) { ((c.s && c.s[idDep]) || []).forEach(function (v) { const p = cgPartes_(v); if (p.b) { somaB += p.b; nB++; } }); });
  const media = nB ? somaB / nB : 1;
  let feitas = 0, total = 0, rest = 0;
  cargas.forEach(function (c) {
    const w = c.h ? peso24h : 1;
    ((c.s && c.s[idDep]) || []).forEach(function (v) {
      const p = cgPartes_(v);
      if (p.nada || p.vazia) return;
      if (p.x) { const t = (c.tb && c.tb[idDep]) || media; feitas += t * w; total += t * w; return; }
      feitas += p.a * w; total += p.b * w; rest += p.b - p.a;
    });
  });
  return { pct: total ? feitas / total * 100 : null, restante: rest };
}

/*
 * EQUILIBRIO: os depositos tem que andar juntos (a carga so sai quando todos terminam).
 *   pct por deposito (ponderado), media do grupo, spread = maior - menor (pontos percentuais);
 *   status: Equilibrado (spread <= equilibrado), Atencao (<= atencao), Desequilibrado (acima);
 *   atrasado / adiantado: o menor e o maior pct;
 *   sugestao: mover N pessoas do deposito com menos tarefas por pessoa para o atrasado — N e o que
 *   deixa as tarefas por pessoa dos dois mais perto (separador se o atrasado tem mais separacao por
 *   fazer, conferente se tem mais conferencia).
 * Grupos: o CD inteiro (os seis) e a supervisao Grandeza · Nobre Grandeza · Pesaveis · Blocado.
 * Cargas desequilibradas: um deposito da carga pronto e outro com 50 pontos ou mais de atraso.
 */
function cgEquilibrio_(cargas, depositos, contagem, limites) {
  const porDep = {};
  depositos.forEach(function (d) {
    const r = cgPctPonderado_(cargas, d.id, limites.peso24h);
    const sepRest = cargas.reduce(function (t, c) { const p = cgPartes_(((c.s || {})[d.id] || [])[0]); return t + (p.b ? p.b - p.a : 0); }, 0);
    const eq = contagem[d.id] || { sep: 0, conf: 0 };
    porDep[d.id] = { pct: r.pct == null ? null : Math.round(r.pct * 10) / 10, restante: r.restante, restSep: sepRest, restConf: r.restante - sepRest,
      sep: eq.sep, conf: eq.conf };
  });
  const grupo = function (ids, nome) {
    const comTrabalho = ids.filter(function (id) { return porDep[id] && porDep[id].pct != null; });
    const saida = { nome: nome, ids: ids, deps: comTrabalho };
    if (comTrabalho.length < 2) { saida.status = 'sem'; saida.texto = 'Só um depósito com trabalho'; return saida; }
    const pcts = comTrabalho.map(function (id) { return porDep[id].pct; });
    const max = Math.max.apply(null, pcts), min = Math.min.apply(null, pcts);
    saida.media = Math.round(pcts.reduce(function (a, b) { return a + b; }, 0) / pcts.length * 10) / 10;
    saida.spread = Math.round((max - min) * 10) / 10;
    saida.status = saida.spread <= limites.equilibrado ? 'equilibrado' : (saida.spread <= limites.atencao ? 'atencao' : 'desequilibrado');
    saida.texto = { equilibrado: 'Equilibrado', atencao: 'Atenção', desequilibrado: 'Desequilibrado' }[saida.status];
    saida.atrasado = comTrabalho.filter(function (id) { return porDep[id].pct === min; })[0];
    saida.adiantado = comTrabalho.filter(function (id) { return porDep[id].pct === max; })[0];
    saida.desvios = {};
    comTrabalho.forEach(function (id) { saida.desvios[id] = Math.round((porDep[id].pct - saida.media) * 10) / 10; });
    if (saida.status !== 'equilibrado') saida.sugestao = cgSugestao_(porDep, comTrabalho, saida.atrasado);
    return saida;
  };
  const cargasDes = [];
  cargas.forEach(function (c) {
    const pcts = [];
    Object.keys(c.s || {}).forEach(function (id) {
      let f = 0, t = 0;
      (c.s[id] || []).forEach(function (v) {
        const p = cgPartes_(v);
        if (p.nada || p.vazia) return;
        if (p.x) { f += 1; t += 1; return; }
        f += p.a / p.b; t += 1;
      });
      if (t) pcts.push({ dep: id, pct: Math.round(f / t * 1000) / 10 });
    });
    if (pcts.length < 2) return;
    const prontos = pcts.filter(function (x) { return x.pct >= 100; });
    const atrasados = pcts.filter(function (x) { return x.pct <= 50; });
    if (!prontos.length || !atrasados.length) return;
    cargasDes.push({ n: c.n, nm: c.nm, h: c.h, prontos: prontos.map(function (x) { return x.dep; }),
      atrasados: atrasados.sort(function (a, b) { return a.pct - b.pct; }), gap: 100 - atrasados[0].pct });
  });
  cargasDes.sort(function (a, b) { return (b.h - a.h) || (b.gap - a.gap) || String(a.n).localeCompare(String(b.n)); });
  return {
    limites: limites, porDep: porDep,
    cd: grupo(depositos.map(function (d) { return d.id; }), 'CD'),
    supervisao: grupo(CG_GRUPO_SUPERVISAO.filter(function (id) { return depositos.some(function (d) { return d.id === id; }); }), 'Grandeza · Nobre Grandeza · Pesáveis · Blocado'),
    cargas: cargasDes.slice(0, 30), totalCargas: cargasDes.length
  };
}

/* Quem mover para o deposito atrasado: do que tem menos tarefas por pessoa, o N que mais aproxima os dois. */
function cgSugestao_(porDep, ids, atrasado) {
  const alvo = porDep[atrasado];
  const papel = alvo.restSep >= alvo.restConf ? 'SEPARADOR' : 'CONFERENTE';
  const chave = papel === 'SEPARADOR' ? 'sep' : 'conf';
  const restKey = papel === 'SEPARADOR' ? 'restSep' : 'restConf';
  const carga = function (rest, pessoas) { return pessoas > 0 ? rest / pessoas : (rest > 0 ? Infinity : 0); };
  let melhor = null;
  ids.forEach(function (id) {
    if (id === atrasado) return;
    const d = porDep[id];
    if (d[chave] < 2 && !(d[chave] >= 1 && d[restKey] === 0)) return;      // nao deixa um deposito com trabalho sem ninguem
    const maxN = d[restKey] === 0 ? d[chave] : d[chave] - 1;
    for (let n = 1; n <= maxN; n++) {
      const depois = Math.abs(carga(alvo[restKey], alvo[chave] + n) - carga(d[restKey], d[chave] - n));
      const antes = Math.abs(carga(alvo[restKey], alvo[chave]) - carga(d[restKey], d[chave]));
      if (!(depois < antes)) continue;
      if (!melhor || depois < melhor.dif) melhor = { de: id, n: n, dif: depois };
    }
  });
  if (!melhor) {
    if (!alvo[chave] && alvo[restKey] > 0) return { tipo: 'alocar', papel: papel, para: atrasado, n: 1,
      texto: 'Aloque ' + (papel === 'SEPARADOR' ? 'separadores' : 'conferentes') + ' em ' + cgNomeDep_(atrasado) + ': ' + alvo[restKey] + ' lotes e ninguém lá.' };
    return null;
  }
  const nomePapel = papel === 'SEPARADOR' ? (melhor.n === 1 ? 'separador' : 'separadores') : (melhor.n === 1 ? 'conferente' : 'conferentes');
  return { tipo: 'mover', papel: papel, de: melhor.de, para: atrasado, n: melhor.n,
    texto: 'Mover ' + melhor.n + ' ' + nomePapel + ' de ' + cgNomeDep_(melhor.de) + ' → ' + cgNomeDep_(atrasado) };
}

/* ------------------------------------------------------------------ */
/* ACOES                                                               */
/* ------------------------------------------------------------------ */

/*
 * ENVIAR A SITUACAO. params: { emitidoEm, arquivo, paginas, depositos, cargas, naoLidas }.
 * Recusa: relatorio mais velho que o ultimo, o mesmo relatorio (mesma emissao ou mesmo conteudo),
 * data de emissao no futuro.
 */
function acaoEnviarSituacaoCarga(usuario, params) {
  // 08/12: o erro do envio fica guardado para o Diagnostico (o gerente nao mandou os logs do Apps Script).
  try { return cgEnviarSituacao_(usuario, params); }
  catch (e) { cgGuardarErro_('enviarSituacaoCarga', e, usuario); throw e; }
}
function cgEnviarSituacao_(usuario, params) {
  const p = params || {};
  const emitido = cgIso_(p.emitidoEm);
  if (!emitido) throw new Error('Falta a data e a hora de emissão do relatório (o que vem embaixo do título, como 25/11/2026 08:05:37).');
  const agora = cgAgoraIso_();
  if (cgMin_(emitido) - cgMin_(agora) > 15) throw new Error('A emissão (' + cgBr_(emitido) + ') está no futuro. Confira a data e a hora do relatório.');
  const depositos = cgDepositosDoEnvio_(p.depositos);
  const lidas = cgCargasDoEnvio_(p.cargas, depositos);
  const cargas = lidas.cargas;
  const assinatura = cgAssinatura_(emitido, cargas);
  const quem = usuario.email;

  // 12/12 (pedido do gerente): ENVIO FORCADO. Com forcar, o envio com a mesma emissao (ou o mesmo conteudo) e
  // SUBSTITUIDO por este, e o relatorio mais velho que o atual entra no historico (a tela continua no mais novo).
  const forcar = p.forcar === true || p.forcar === 'true';
  let substituido = null, entrouNoHistorico = false;
  const salvo = comTrava(function () {
    let snaps = cgSnapshots_();
    const mesma = snaps.filter(function (s) { return cgIso_(s.EMITIDO_EM) === emitido || String(s.ASSINATURA || '') === assinatura; })[0];
    if (mesma && !forcar) {
      throw new Error('Esta situação de carga (emitida em ' + cgBr_(emitido) + ') já foi enviada' +
        (mesma.ENVIADO_NOME ? ' por ' + mesma.ENVIADO_NOME : '') + (mesma.ENVIADO_EM ? ' em ' + cgBr_(mesma.ENVIADO_EM) : '') +
        '. Para substituir, marque "Enviar mesmo assim".');
    }
    if (mesma) {
      excluir('CARGA_SNAPSHOTS', mesma.ID, quem);
      substituido = { id: String(mesma.ID), por: String(mesma.ENVIADO_NOME || mesma.ENVIADO_POR || ''), em: String(mesma.ENVIADO_EM || '') };
      snaps = snaps.filter(function (s) { return String(s.ID) !== String(mesma.ID); });
    }
    const ultimo = snaps[0] || null;
    if (ultimo && cgMin_(emitido) < cgMin_(ultimo.EMITIDO_EM)) {
      if (!forcar) {
        throw new Error('Esta situação foi emitida em ' + cgBr_(emitido) + ', antes da mais recente do GSL (' + cgBr_(ultimo.EMITIDO_EM) +
          (ultimo.ENVIADO_NOME ? ', enviada por ' + ultimo.ENVIADO_NOME : '') + '). Envie um PDF mais novo ou marque "Enviar mesmo assim" (ela entra só no histórico).');
      }
      entrouNoHistorico = true;
    }
    const anteriores = ultimo ? cgCargasDe_(ultimo) : [];
    const acomp = cgAcompanhar_(cargas, anteriores, depositos, cgMin_(emitido), ultimo ? cgMin_(ultimo.EMITIDO_EM) : 0);
    const resumo = cgResumo_(cargas, depositos);
    const contagem = cgContagemEquipe_(cgEquipe_());
    resumo.equipe = {};
    Object.keys(contagem).forEach(function (k) { resumo.equipe[k] = { sep: contagem[k].sep, conf: contagem[k].conf }; });
    resumo.desde = { horas: Math.round(acomp.horas * 1000) / 1000, dep: acomp.desde };
    const json = JSON.stringify(cargas);
    // 08/12: os pedacos de ate 45 mil caracteres cortam num lugar seguro (ver cgFatiarJson_)
    const fatias = cgFatiarJson_(json, CG_CELULA_MAX);
    const campos = {
      EMITIDO_EM: emitido, ENVIADO_EM: agora, ENVIADO_POR: quem, ENVIADO_NOME: cgTexto_(usuario.nome || quem, 80),
      ARQUIVO: cgTexto_(p.arquivo, 120), PAGINAS: String(Math.max(0, Math.min(99, Number(p.paginas) || 0))),
      TOTAL_CARGAS: String(cargas.length), NAO_LIDAS: String(Math.max(0, Number(p.naoLidas) || 0) + lidas.recusadas.length),
      ASSINATURA: assinatura, DEPOSITOS: JSON.stringify(depositos), RESUMO: JSON.stringify(resumo),
      CARGAS: fatias[0] || '', CARGAS_2: fatias[1] || '', CARGAS_3: fatias[2] || ''
    };
    const noFirebase = typeof fbUsaTabela_ === 'function' && fbUsaTabela_('CARGA_SNAPSHOTS');
    if (noFirebase) { campos.CARGAS = json; campos.CARGAS_2 = ''; campos.CARGAS_3 = ''; }   // 09/12: o Firebase.gs guarda em pedacos
    else if (fatias.length > 3) {
      // Muito grande ate para tres celulas: as cargas vao para um arquivo no Drive (o resumo fica na planilha).
      const arq = pastaDoRegistro('CARGA_SNAPSHOTS', 'envios').createFile(Utilities.newBlob(json, 'application/json', 'situacao-' + emitido.replace(/[^\d]/g, '') + '.json'));
      campos.CARGAS = 'DRIVE:' + arq.getId(); campos.CARGAS_2 = ''; campos.CARGAS_3 = '';
    }
    if (forcar) campos.OBSERVACAO = substituido ? 'envio forçado: substituiu o de ' + cgBr_(substituido.em) + (substituido.por ? ' (' + substituido.por + ')' : '') : 'envio forçado';
    const id = inserir('CARGA_SNAPSHOTS', campos, quem);
    cgArquivarAntigos_(snaps, quem);
    if (!entrouNoHistorico) cgMesclarSequencia_(cargas, emitido, quem);   // o relatorio velho nao mexe na fila de agora
    return { id: id, resumo: resumo, drive: campos.CARGAS.indexOf('DRIVE:') === 0,
      anteriores: entrouNoHistorico ? [] : anteriores, emitidoAntes: ultimo ? cgIso_(ultimo.EMITIDO_EM) : '' };
  });
  const r = salvo.resumo;
  // 14/12: irregularidade de deposito (loja trabalhada com 24 h parada). Nunca derruba o envio.
  let irregs = [];
  try { irregs = cgDetectarIrregularidade_(cargas, salvo.anteriores, emitido, salvo.emitidoAntes, usuario, salvo.id); }
  catch (e) { cgGuardarErro_('irregularidadeDeposito', e, usuario); }
  let recado = 'Situação de ' + cgBr_(emitido) + ' salva: ' + cargas.length + (cargas.length === 1 ? ' carga' : ' cargas') +
    (r.h24Pend ? ', ' + r.h24Pend + ' de 24 horas por terminar' : '') + '.';
  if (lidas.recusadas.length) recado += ' ' + lidas.recusadas.length + ' linha(s) ficaram de fora.';
  if (substituido) recado += ' Substituiu o envio anterior com a mesma emissão.';
  if (entrouNoHistorico) recado += ' Ela é mais velha que a atual: entrou só no histórico.';
  if (irregs.length) recado += ' ATENÇÃO: irregularidade de depósito em ' + irregs.map(function (x) { return cgNomeDep_(x.dep); }).join(', ') + ' (carga feita fora da ordem da sequência).';
  // 08/12: o servidor confere, depois de soltar a trava, se a tela vai ler o que acabou de gravar.
  const conferencia = cgConferirEnvio_(salvo.id, cargas.length);
  if (!conferencia.lidoPelaTela) cgGuardarErro_('enviarSituacaoCarga', new Error('gravado mas a tela não lê: ' + conferencia.motivo), usuario);
  return { ok: true, id: salvo.id, recado: recado, g: cgGeracao_(),
    envio: { id: String(salvo.id), emitido: emitido, enviado: agora, cargas: cargas.length, recusadas: lidas.recusadas.length,
      h24Pend: r.h24Pend || 0, drive: !!salvo.drive, conferencia: conferencia } };
}

/*
 * 08/12 — OS PEDACOS DO JSON DAS CARGAS (CARGAS, CARGAS_2, CARGAS_3). A celula aceita 50 mil caracteres; cada
 * pedaco tem ate `max` e corta num lugar seguro: nunca entre as duas metades de um emoji (par substituto) e
 * nunca de modo que um pedaco comece com o que a planilha come ou troca — ' (marca de texto: some), = + - @
 * (formula) ou espaco — nem que o anterior termine em espaco. Juntos, os pedacos sao o JSON exato.
 */
function cgFatiarJson_(json, max) {
  const t = String(json || ''), saida = [];
  let i = 0;
  const seguro = function (k) {
    const antes = t.charCodeAt(k - 1);
    if (/[\s'=+\-@]/.test(t.charAt(k))) return false;
    if (antes >= 0xD800 && antes <= 0xDBFF) return false;          // o par do emoji ficaria partido
    return !/\s/.test(t.charAt(k - 1));
  };
  while (i < t.length) {
    let fim = Math.min(t.length, i + max);
    if (fim < t.length) {
      let k = fim;
      while (k > i + 1 && !seguro(k)) k--;
      if (k > i + 1) fim = k;
    }
    saida.push(t.slice(i, fim));
    i = fim;
  }
  return saida;
}

/* Os ultimos erros do servidor na Situacao de Carga (cache, 6 h): o Diagnostico mostra. */
function cgGuardarErro_(onde, erro, usuario) {
  try {
    const cache = CacheService.getScriptCache();
    let lista = [];
    try { lista = JSON.parse(cache.get('cg_erros') || '[]') || []; } catch (x) { lista = []; }
    lista.push({ em: cgAgoraIso_(), onde: String(onde).slice(0, 40), quem: String((usuario && usuario.email) || '').split('@')[0].slice(0, 40),
      erro: String((erro && erro.message) || erro).slice(0, 400) });
    cache.put('cg_erros', JSON.stringify(lista.slice(-8)), 21600);
  } catch (e) { /* o diagnostico nunca derruba o envio */ }
}
function cgErrosGuardados_() {
  try { return JSON.parse(CacheService.getScriptCache().get('cg_erros') || '[]') || []; } catch (e) { return []; }
}

/*
 * 08/12 — CONFERENCIA DEPOIS DO ENVIO. Le a linha gravada direto da planilha (sem copia) e pelo mesmo
 * caminho da tela (cgSnapshots_). Se a planilha tem e a tela nao le, joga fora a copia do cache e confere
 * de novo. -> { naPlanilha, lidoPelaTela, reparado, cargasLidas, linha, emitidoBruto, emitidoTipo, motivo }.
 */
function cgConferirEnvio_(id, nCargas) {
  const c = { naPlanilha: false, lidoPelaTela: false, reparado: false, cargasLidas: 0, linha: 0, emitidoBruto: '', emitidoTipo: '', motivo: '' };
  // 09/12: no Firebase o envio esta no Firestore (a planilha e copia): confere la.
  const noFirebase = typeof fbUsaTabela_ === 'function' && fbUsaTabela_('CARGA_SNAPSHOTS');
  if (noFirebase) {
    try {
      esquecerLeituras();
      const r = obter('CARGA_SNAPSHOTS', id);
      c.naPlanilha = !!r; c.firebase = true;
      if (r) { c.emitidoTipo = 'String'; c.emitidoBruto = String(r.EMITIDO_EM || ''); }
      else c.motivo = 'o envio não foi achado no Firestore';
    } catch (e) { c.motivo = 'o Firestore não respondeu: ' + ((e && e.message) || e); }
  } else try {
    const aba = abaDe('CARGA_SNAPSHOTS');
    const alvo = linhaDoId(aba, id);
    const linha = aba.getRange(alvo.linha, 1, 1, alvo.colunas.length).getValues()[0];
    const em = linha[alvo.colunas.indexOf('EMITIDO_EM')];
    c.naPlanilha = true;
    c.linha = alvo.linha;
    c.emitidoTipo = cgTipoDe_(em);
    c.emitidoBruto = cgBrutoTexto_(em);
  } catch (e) { c.motivo = 'a linha não foi achada na planilha: ' + ((e && e.message) || e); }
  const ler = function () {
    esquecerLeituras();
    const snaps = cgSnapshots_();
    return snaps[0] && String(snaps[0].ID) === String(id) ? snaps[0] : null;
  };
  try {
    let s = ler();
    if (!s && c.naPlanilha) { descartarCopiaDaTabela_('CARGA_SNAPSHOTS'); s = ler(); c.reparado = !!s; }
    c.lidoPelaTela = !!s;
    if (s) {
      c.cargasLidas = cgCargasDe_(s).length;
      if (c.cargasLidas !== nCargas) {
        c.lidoPelaTela = false;
        c.motivo = 'a tela leu ' + c.cargasLidas + ' de ' + nCargas + ' cargas (o texto das cargas voltou diferente do gravado)';
      }
    } else if (c.naPlanilha) {
      c.motivo = 'a planilha tem a linha ' + c.linha + ', mas a leitura da tela não a reconhece (EMITIDO_EM voltou como ' + c.emitidoTipo + ': ' + c.emitidoBruto + ')';
    }
  } catch (e) { c.motivo = 'a releitura falhou: ' + ((e && e.message) || e); }
  return c;
}
function cgTipoDe_(v) {
  if (v === null) return 'null';
  const t = Object.prototype.toString.call(v).slice(8, -1);
  return t === 'Object' ? typeof v : t;
}
function cgBrutoTexto_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v.getTime()) ? 'Invalid Date' : v.toISOString();
  return String(v == null ? '' : v).slice(0, 80);
}

/*
 * 08/12 — DIAGNOSTICO DA SITUACAO DE CARGA (so o administrador). O que a planilha tem de verdade, o que a
 * tela le, de qual banco/filial, os fusos, a copia do cache, a fila do buffer, os ultimos erros do servidor
 * (envios, geracao, medidor de desempenho) e o leitor de PDF do projeto. E assim que se confere em producao.
 */
function acaoDiagnosticoCarga(usuario) {
  exigirPorta_();
  if (!ehAdministrador(usuario)) return { ok: true, semAcesso: true };
  const d = { quando: cgAgoraIso_(), build: APP.build, buildCarga: BUILD_CARGA };
  const tenta = function (fn) { try { return fn(); } catch (e) { return { erro: String((e && e.message) || e).slice(0, 300) }; } };
  d.filial = tenta(function () { const f = filialAtual(); return { codigo: f.codigo, nome: f.nome, principal: !!f.principal }; });
  d.banco = tenta(function () {
    const pl = abrirBanco('CARGA_SNAPSHOTS');
    return { id: pl.getId(), nome: pl.getName(), fuso: pl.getSpreadsheetTimeZone(), mestre: pl.getId() === idBancoMestre() };
  });
  d.fusos = tenta(function () { return { script: Session.getScriptTimeZone(), gsl: fuso(), padrao: FUSO_PADRAO }; });
  d.aba = tenta(function () {
    const aba = abaDe('CARGA_SNAPSHOTS');
    const ul = aba.getLastRow(), uc = aba.getLastColumn();
    const valores = ul >= 1 && uc >= 1 ? aba.getRange(1, 1, ul, uc).getValues() : [[]];
    const cab = valores[0].map(function (x) { return String(x).trim().toUpperCase(); });
    const pos = function (c) { return cab.indexOf(c); };
    const linhas = [];
    for (let i = 1; i < valores.length; i++) {
      if (valores[i].some(function (x) { return x !== '' && x !== null; })) linhas.push({ v: valores[i], n: i + 1 });
    }
    const excl = pos('EXCLUIDO') === -1 ? 0 : linhas.filter(function (l) { return marcado(l.v[pos('EXCLUIDO')]); }).length;
    const val = function (l, c) { return pos(c) === -1 ? '' : l.v[pos(c)]; };
    const formato = function (col) {
      if (pos(col) === -1) return '';
      try { return aba.getRange(Math.max(2, ul), pos(col) + 1).getNumberFormat(); } catch (e) { return '?'; }
    };
    return {
      linhas: linhas.length, vivas: linhas.length - excl, excluidas: excl, maxLinhas: aba.getMaxRows(), maxColunas: aba.getMaxColumns(),
      colunas: cab.filter(Boolean), faltam: colunasDe('CARGA_SNAPSHOTS').filter(function (c) { return cab.indexOf(c) === -1; }),
      formatoEmitido: formato('EMITIDO_EM'), formatoCargas: formato('CARGAS'),
      ultimas: linhas.slice(-3).reverse().map(function (l) {
        const em = val(l, 'EMITIDO_EM'), env = val(l, 'ENVIADO_EM');
        const reg = {};
        cab.forEach(function (c, j) { if (c) reg[c] = textoDaCelula_(c, l.v[j]); });
        let nCargas = null, erroCargas = '';
        try { nCargas = cgCargasDe_(reg).length; } catch (e) { erroCargas = String((e && e.message) || e); }
        const tam = function (c) { const x = val(l, c); return String(x == null ? '' : x).length; };
        return { linha: l.n, id: String(val(l, 'ID') || ''), excluido: String(val(l, 'EXCLUIDO') || ''),
          emitidoBruto: cgBrutoTexto_(em), emitidoTipo: cgTipoDe_(em), emitidoLido: cgIso_(em),
          enviadoBruto: cgBrutoTexto_(env), enviadoTipo: cgTipoDe_(env), por: String(val(l, 'ENVIADO_NOME') || val(l, 'ENVIADO_POR') || '').slice(0, 60),
          total: String(val(l, 'TOTAL_CARGAS') || ''), tamanhos: { CARGAS: tam('CARGAS'), CARGAS_2: tam('CARGAS_2'), CARGAS_3: tam('CARGAS_3'), RESUMO: tam('RESUMO') },
          drive: String(val(l, 'CARGAS') || '').indexOf('DRIVE:') === 0, cargasLidas: nCargas, erroCargas: erroCargas };
      })
    };
  });
  d.tela = tenta(function () {
    esquecerLeituras();
    const brutos = listar('CARGA_SNAPSHOTS');
    const snaps = cgSnapshots_();
    return { brutos: brutos.length, lidos: snaps.length, ignorados: brutos.length - snaps.length,
      ultimo: snaps[0] ? { id: String(snaps[0].ID), emitido: cgIso_(snaps[0].EMITIDO_EM), cargas: cgCargasDe_(snaps[0]).length } : null };
  });
  d.geracao = tenta(function () {
    const gt = geracaoTabela('CARGA_SNAPSHOTS');
    const copia = lerTextoCache('tb|' + gt + '|' + espacoDaTabela('CARGA_SNAPSHOTS') + 'CARGA_SNAPSHOTS');
    let nCopia = null;
    try { nCopia = copia ? JSON.parse(copia).length : null; } catch (e) { nCopia = -1; }
    let propsBytes = 0, nProps = 0;
    try {
      const todas = PropertiesService.getScriptProperties().getProperties();
      Object.keys(todas).forEach(function (k) { nProps++; propsBytes += k.length + String(todas[k]).length; });
    } catch (e) { propsBytes = -1; }
    return { dados: geracaoDados(), tabela: gt, cg: cgGeracao_(), copiaNoCache: nCopia, propriedades: { n: nProps, kb: Math.round(propsBytes / 1024) } };
  });
  d.erros = tenta(function () {
    let geracao = null;
    try { geracao = JSON.parse(CacheService.getScriptCache().get('gsl_erro_geracao') || 'null'); } catch (e) { geracao = null; }
    if (geracao && geracao.em) geracao.em = Utilities.formatDate(new Date(geracao.em), fuso(), "yyyy-MM-dd'T'HH:mm:ss");
    let medidor = [];
    try {
      medidor = dspTodas_().amostras.filter(function (x) { return !x[7] && (/carga|pdf/i.test(String(x[4]) + ' ' + String(x[5])) || x[3] === 'pdf' || x[3] === 'post'); })
        .slice(-5).reverse().map(function (x) {
          return { em: Utilities.formatDate(new Date(x[0]), fuso(), "yyyy-MM-dd'T'HH:mm:ss"), quem: x[1], nome: x[3] + ':' + x[4] + (x[5] ? ':' + x[5] : ''), via: x[12], erro: x[13] };
        });
    } catch (e) { medidor = []; }
    return { servidor: cgErrosGuardados_().slice().reverse(), geracao: geracao, medidor: medidor };
  });
  d.buffer = tenta(function () { return typeof bufStatusCarga_ === 'function' ? bufStatusCarga_() : null; });
  d.firebase = tenta(function () { return typeof fbDiagnostico_ === 'function' ? fbDiagnostico_() : null; });
  // 14/12: o Agente Sincronizador (fila, copia de seguranca, descidas recentes)
  d.agente = tenta(function () { return typeof bufDiagnostico_ === 'function' ? bufDiagnostico_() : null; });
  d.leitor = ['leitor', 'trabalhador'].map(function (q) {
    return tenta(function () {
      const x = cgLeitorPdfDoArquivo_(CG_LEITOR_PDF[q]);
      return { qual: q, ok: x.ok !== false, erro: x.erro || '', versao: x.versao || '', carimbo: x.carimbo || '', bytes: x.bytes || 0, b64: x.b64 ? x.b64.length : 0 };
    });
  });
  return { ok: true, diag: d };
}


/* Os envios mais antigos passam as cargas para o Drive: a planilha fica leve (o resumo continua nela). */
function cgArquivarAntigos_(snaps, quem) {
  if (typeof fbUsaTabela_ === 'function' && fbUsaTabela_('CARGA_SNAPSHOTS')) return;   // 09/12: no Firebase nao ha celula para aliviar
  const velhos = snaps.slice(CG_SNAPSHOTS_NA_PLANILHA - 1).filter(function (s) {
    const c = String(s.CARGAS || '');
    return c && c.indexOf('DRIVE:') !== 0;
  }).slice(0, 3);                                     // no maximo 3 por envio: o envio nao fica lento
  if (!velhos.length) return;
  const mudancas = [];
  velhos.forEach(function (s) {
    try {
      const json = String(s.CARGAS || '') + String(s.CARGAS_2 || '') + String(s.CARGAS_3 || '');
      const arq = pastaDoRegistro('CARGA_SNAPSHOTS', 'envios').createFile(
        Utilities.newBlob(json, 'application/json', 'situacao-' + String(s.EMITIDO_EM || '').replace(/[^\d]/g, '') + '.json'));
      mudancas.push({ id: s.ID, linha: s._linha, campos: { CARGAS: 'DRIVE:' + arq.getId(), CARGAS_2: '', CARGAS_3: '' } });
    } catch (e) { /* sem o Drive, as cargas ficam na planilha */ }
  });
  if (mudancas.length) atualizarVarios('CARGA_SNAPSHOTS', mudancas, quem);
}

/* DESFAZER O ULTIMO ENVIO (PDF errado). So o mais recente sai; o anterior volta a ser o atual. */
function acaoExcluirSituacaoCarga(usuario, params) {
  const id = String((params && params.id) || '');
  comTrava(function () {
    const ultimo = cgSnapshots_()[0];
    if (!ultimo || String(ultimo.ID) !== id) throw new Error('Só dá para desfazer o envio mais recente. Atualize a tela e confira.');
    excluir('CARGA_SNAPSHOTS', id, usuario.email);
  });
  return { ok: true, recado: 'Envio desfeito. A situação anterior voltou a valer.', g: cgGeracao_() };
}

/*
 * MOVER UMA PESSOA. params: { pessoa: { k, nome, funcao, equipe }, destino: { dep, papel, andar } | null }.
 * Sem destino = de volta aos disponiveis. Uma linha viva por pessoa: mover troca o lugar dela.
 */
function acaoMoverPessoaCarga(usuario, params) {
  cgMigrarAndares_();       // 30/11: o andar que chega ja e 1-4
  cgMoverPessoa_(usuario, params);
  esquecerLeituras();
  return { ok: true, equipe: cgEquipe_(), g: cgGeracao_() };
}
/* O miolo do mover (tambem usado pela edicao em lote, dentro da mesma trava). */
function cgMoverPessoa_(usuario, params) {
  const p = params || {};
  const pessoa = p.pessoa || {};
  const k = String(pessoa.k || '');
  if (!/^[CRN][\w#-]{1,80}$/.test(k)) throw new Error('Pessoa inválida.');
  const nome = cgTexto_(pessoa.nome, 80);
  if (!nome) throw new Error('Pessoa sem nome.');
  let destino = null;
  if (p.destino && p.destino.dep) {
    const d = CG_DEPOSITOS.filter(function (x) { return x.id === String(p.destino.dep); })[0];
    if (!d) throw new Error('Depósito desconhecido: ' + cgTexto_(p.destino.dep, 30) + '.');
    const papel = String(p.destino.papel || '').toUpperCase();
    if (CG_PAPEIS.indexOf(papel) === -1) throw new Error('Escolha separador ou conferente.');
    let andar = '', rua = '';
    if (d.andares && papel === 'SEPARADOR') {
      andar = Number(p.destino.andar);
      if (!cgAndarValido_(d, andar)) throw new Error('Escolha o andar do flowrack (1º ao 4º).');
      const r = Number(p.destino.rua || 0);
      const ruas = cgRuasFlowrack_()[andar - 1] || 0;
      if (r) {
        if (!(r >= 1 && r <= ruas && Math.floor(r) === r)) throw new Error('O ' + cgNomeAndar_(andar) + ' tem ' + ruas + ' ruas: escolha de 1 a ' + ruas + '.');
        rua = String(r);
      }
    }
    destino = { dep: d.id, papel: papel, andar: andar === '' ? '' : String(andar), rua: rua };
  }
  const quem = usuario.email;
  comTrava(function () {
    if (destino) {
      const falta = cgFaltaDe_(k, cgTurnos_(), cgAgoraIso_());
      if (falta) throw new Error(cgTitulo_(nome) + ' está marcado como falta neste turno (por ' + (falta.porNome || falta.por || 'alguém') + '). Desfaça a falta para alocar.');
    }
    const vivas = listar('CARGA_EQUIPE').filter(function (r) { return String(r.PESSOA) === k; });
    // Linha repetida (duas gravacoes da versao anterior, ou planilha mexida a mao): fica uma so.
    vivas.slice(destino ? 1 : 0).forEach(function (r) { excluir('CARGA_EQUIPE', r.ID, quem); });
    if (!destino) return;
    const campos = { PESSOA: k, NOME: nome, FUNCAO: cgTexto_(pessoa.funcao, 60), EQUIPE: cgTexto_(pessoa.equipe, 30),
      DEPOSITO: destino.dep, PAPEL: destino.papel, ANDAR: destino.andar, RUA: destino.rua, DESDE: cgAgoraIso_() };
    if (vivas.length) {
      const atual = vivas[0];
      if (String(atual.DEPOSITO) === destino.dep && String(atual.PAPEL) === destino.papel && String(atual.ANDAR) === destino.andar &&
        String(atual.RUA || '') === destino.rua) return;
      // Trocar so a rua (ou o andar) dentro do mesmo deposito e papel nao muda o DESDE: a paleteira continua com ela.
      if (String(atual.DEPOSITO) === destino.dep && String(atual.PAPEL) === destino.papel && atual.DESDE) campos.DESDE = String(atual.DESDE);
      atualizar('CARGA_EQUIPE', atual.ID, campos, quem);
    } else {
      inserir('CARGA_EQUIPE', campos, quem);
    }
  });
}

/*
 * LIMPAR A ALOCACAO (troca de turno). params: { turno } (A, B, C ou ADM, pelo turno do Quadro: "1° TURNO" e
 * "1º TURNO" sao o A) ou { equipe } (o texto exato) — vazio = todo mundo.
 */
function acaoLimparAlocacaoCarga(usuario, params) {
  const turno = String((params && params.turno) || '').toUpperCase();
  if (turno && ['A', 'B', 'C', 'ADM'].indexOf(turno) === -1) throw new Error('Turno inválido.');
  const so = turno ? (turno === 'ADM' ? 'ADM' : 'turno ' + turno) : cgTexto_(params && params.equipe, 30);
  let n = 0;
  comTrava(function () {
    const alvo = listar('CARGA_EQUIPE').filter(function (r) { return turno ? cgTurnoDaEquipe_(r.EQUIPE) === turno : (!so || String(r.EQUIPE || '') === so); });
    n = alvo.length;
    if (n) atualizarVarios('CARGA_EQUIPE', alvo.map(function (r) { return { id: r.ID, linha: r._linha, campos: { EXCLUIDO: 'SIM' } }; }), usuario.email);
  });
  esquecerLeituras();
  return { ok: true, recado: n ? n + (n === 1 ? ' pessoa voltou' : ' pessoas voltaram') + ' para os disponíveis.' : 'Ninguém estava alocado' + (so ? ' no ' + so : '') + '.',
    equipe: cgEquipe_(), g: cgGeracao_() };
}

/*
 * PALETEIRA, CHECK-OUT OU CARRINHO: o estado de um. params: { tipo, numero, estado, obs }.
 *   paleteira e check-out (8.15): LIVRE (funcionando) · MANUTENCAO. O "em uso" vem dos separadores
 *              (paleteira) e dos conferentes (check-out) alocados: nao se marca a mao.
 *   carrinho:  LIVRE · USO · MANUTENCAO (sempre da Miudeza).
 */
function acaoEquipamentoCarga(usuario, params) {
  const p = params || {};
  const tipo = String(p.tipo || '').toUpperCase();
  if (!CG_EQUIP_PADRAO[tipo]) throw new Error('Equipamento desconhecido.');
  const pool = cgPool_(tipo, p.dep);
  if (!pool) throw new Error('Check-out só na Miudeza ou no Nobre: diga de qual depósito.');
  const estado = String(p.estado || '').toUpperCase();
  if (CG_ESTADOS_EQUIP.indexOf(estado) === -1) throw new Error('Estado inválido.');
  if (CG_EQUIP_CONSUMO[tipo] && estado === 'USO') {
    throw new Error({ PALETEIRA: 'A paleteira entra em uso sozinha: cada separador alocado na Grandeza, Nobre Grandeza, Pesáveis ou Blocado usa uma.',
      COLETOR: 'O coletor entra em uso sozinho: cada separador alocado na Grandeza, Nobre Grandeza, Pesáveis ou Blocado usa um.',
      CARRINHO: 'O carrinho entra em uso sozinho: cada separador alocado na Miudeza usa um.',
      CHECKOUT: 'O check-out entra em uso sozinho: cada conferente alocado usa um.' }[tipo] + ' Aqui só se marca manutenção.');
  }
  const dep = pool.dep;
  const obs = estado === 'MANUTENCAO' ? cgTexto_(p.obs, 120) : '';
  const nome = CG_EQUIP_NOME[tipo][0] + (tipo === 'CHECKOUT' ? (dep === 'NOBRE' ? ' do ' : ' da ') + cgNomeDep_(dep) : '');
  let numero = p.numero === '' || p.numero == null ? 0 : Number(p.numero);
  comTrava(function () {
    cgMaterializar_(pool, usuario.email);
    const todas = listar('CARGA_EQUIPAMENTOS').filter(function (r) { return cgDoPool_(r, pool) && Number(r.NUMERO) >= 1; });
    if (!numero) throw new Error('Diga qual ' + CG_EQUIP_NOME[tipo][1] + '.');
    const linha = todas.filter(function (r) { return Number(r.NUMERO) === numero; })[0];
    if (!linha) throw new Error(nome + ' ' + numero + ' não existe.');
    atualizar('CARGA_EQUIPAMENTOS', linha.ID, { ESTADO: estado, DEPOSITO: dep, OBSERVACAO: obs }, usuario.email);
  });
  esquecerLeituras();
  const onde = estado === 'USO' ? 'em uso' : (estado === 'LIVRE' ? (CG_EQUIP_CONSUMO[tipo] ? 'funcionando (no pool' + (tipo === 'CHECKOUT' ? ')' : ' do CD)') : 'livre') : 'em manutenção');
  return { ok: true, equipamentos: cgEquipamentos_(), g: cgGeracao_(), recado: CG_EQUIP_NOME[tipo][0] + ' ' + numero + (tipo === 'CHECKOUT' ? (dep === 'NOBRE' ? ' do ' : ' da ') + cgNomeDep_(dep) : '') + ': ' + onde + '.' };
}
function cgNomeDep_(id) { const d = CG_DEPOSITOS.filter(function (x) { return x.id === id; })[0]; return d ? d.nome : id; }

/* QUANTIDADE de paleteiras (o pool do CD), carrinhos (Miudeza) ou check-outs (Miudeza ou Nobre). params: { tipo, dep, quantidade } */
function acaoQuantidadeEquipamentoCarga(usuario, params) {
  const p = params || {};
  const tipo = String(p.tipo || '').toUpperCase();
  if (!CG_EQUIP_PADRAO[tipo]) throw new Error('Equipamento desconhecido.');
  const pool = cgPool_(tipo, p.dep);
  if (!pool) throw new Error('Check-out só na Miudeza ou no Nobre: diga de qual depósito.');
  const qtd = Number(p.quantidade);
  if (!(qtd >= 0 && qtd <= CG_MAX_EQUIP && Math.floor(qtd) === qtd)) throw new Error('Quantidade de 0 a ' + CG_MAX_EQUIP + '.');
  comTrava(function () {
    cgMaterializar_(pool, usuario.email);
    const minhas = listar('CARGA_EQUIPAMENTOS').filter(function (r) { return cgDoPool_(r, pool); });
    const zero = minhas.filter(function (r) { return Number(r.NUMERO) < 1; });
    const numeradas = minhas.filter(function (r) { return Number(r.NUMERO) >= 1; });
    const existe = {};
    numeradas.forEach(function (r) { existe[Number(r.NUMERO)] = r; });
    const novas = [];
    for (let i = 1; i <= qtd; i++) if (!existe[i]) novas.push({ TIPO: tipo, DEPOSITO: pool.dep, NUMERO: String(i), ESTADO: 'LIVRE' });
    if (!qtd && !zero.length) novas.push({ TIPO: tipo, DEPOSITO: pool.dep, NUMERO: '0', ESTADO: 'LIVRE' });
    const sobra = numeradas.filter(function (r) { return Number(r.NUMERO) > qtd; }).concat(qtd ? zero : [])
      .map(function (r) { return { id: r.ID, linha: r._linha, campos: { EXCLUIDO: 'SIM' } }; });
    if (sobra.length) atualizarVarios('CARGA_EQUIPAMENTOS', sobra, usuario.email);
    if (novas.length) inserirVarios('CARGA_EQUIPAMENTOS', novas, usuario.email);
  });
  esquecerLeituras();
  const nome = (qtd === 1 ? CG_EQUIP_NOME[tipo][1] : CG_EQUIP_NOME[tipo][2]) + (pool.dep ? (pool.dep === 'NOBRE' ? ' no ' : ' na ') + cgNomeDep_(pool.dep) : ' no CD');
  return { ok: true, equipamentos: cgEquipamentos_(), g: cgGeracao_(), recado: qtd + ' ' + nome + '.' };
}

/* ================================================================== */
/* FASE 2 (8.15)                                                       */
/* ================================================================== */

function cgTitulo_(t) { return String(t || '').toLowerCase().replace(/(^|\s)(\S)/g, function (m, a, b) { return a + b.toUpperCase(); }); }
function cgNorm_(t) { return String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim(); }
function cgMinDoDia_(iso) { const m = /T(\d{2}):(\d{2})/.exec(String(iso || '')); return m ? +m[1] * 60 + +m[2] : 0; }
function cgDiaMais_(dia, n) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dia || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n));
  return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2);
}
function cgInteiro_(v, min, max, padrao) { const n = Number(String(v == null ? '' : v).trim()); return String(v == null ? '' : v).trim() !== '' && Math.floor(n) === n && n >= min && n <= max ? n : padrao; }

/* Grava um parametro da filial (o mesmo que a Configuracao grava) sem pedir a tela Configuracao: so os da carga. */
function cgSalvarParametro_(chave, valor, quem) {
  const linha = listar('PARAMETROS').filter(function (p) { return String(p.CHAVE).toUpperCase().trim() === chave; })[0];
  if (linha) { if (String(linha.VALOR) !== String(valor)) atualizar('PARAMETROS', linha.ID, { VALOR: valor }, quem); }
  else {
    const desc = (typeof PARAMETROS_NOVOS !== 'undefined' ? PARAMETROS_NOVOS : []).filter(function (p) { return p[0] === chave; }).map(function (p) { return p[1]; })[0] || '';
    inserir('PARAMETROS', { CHAVE: chave, VALOR: valor, DESCRICAO: desc }, quem);
  }
  limparCache('PARAMETROS');
}

/* ------------------------------------------------------------------ */
/* TURNOS PELO HORARIO                                                 */
/* ------------------------------------------------------------------ */

/*
 * Os tres turnos do 5x2 (parametros CARGA_TURNO_A/B/C, editaveis): A 06:50-16:14, B 16:04-01:01 e
 * C 23:00-07:00. B e C passam da meia-noite (cruza). Onde dois se sobrepoem e a passagem de turno.
 * O Quadro do CD diz o turno de cada pessoa: 1° TURNO = A, 2° = B, 3° = C; ADM e outro valor (ex.: um
 * "4° TURNO" escrito a mao) ficam fora do filtro "no turno agora" — aparecem no chip deles e em Todos.
 */
const CG_TURNOS_PADRAO = { A: '06:50-16:14', B: '16:04-01:01', C: '23:00-07:00' };
const CG_TURNO_EQUIPE = { A: '1° TURNO', B: '2° TURNO', C: '3° TURNO' };

/* "06:50-16:14", "6h50 às 16h14", "06:50 a 16:14" -> { ini, fim } em minutos do dia (ou null) */
function cgHorarioTurno_(texto) {
  const t = String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const m = /^(\d{1,2})\s*[:h]\s*(\d{2})\s*(?:-|–|—|a|as|ate)\s*(\d{1,2})\s*[:h]\s*(\d{2})$/.exec(t);
  if (!m) return null;
  const a = +m[1], b = +m[2], c = +m[3], d = +m[4];
  if (a > 23 || c > 23 || b > 59 || d > 59) return null;
  const ini = a * 60 + b, fim = c * 60 + d;
  if (ini === fim) return null;
  return { ini: ini, fim: fim };
}
function cgHoraTexto_(min) { return ('0' + Math.floor(min / 60)).slice(-2) + ':' + ('0' + (min % 60)).slice(-2); }
function cgTurnos_() {
  return ['A', 'B', 'C'].map(function (id) {
    const h = cgHorarioTurno_(parametro('CARGA_TURNO_' + id, '')) || cgHorarioTurno_(CG_TURNOS_PADRAO[id]);
    return { id: id, nome: 'Turno ' + id, equipe: CG_TURNO_EQUIPE[id], ini: h.ini, fim: h.fim, cruza: h.fim < h.ini,
      texto: cgHoraTexto_(h.ini) + '–' + cgHoraTexto_(h.fim) };
  });
}
function cgNoTurno_(t, min) { return t.cruza ? (min >= t.ini || min < t.fim) : (min >= t.ini && min < t.fim); }
/* Quem esta em servico num minuto do dia: { ativos: ['A','B'], passagem: { sai, entra } | null } */
function cgTurnosNoHorario_(turnos, min) {
  const ativos = turnos.filter(function (t) { return cgNoTurno_(t, min); });
  const saida = { ativos: ativos.map(function (t) { return t.id; }), passagem: null, min: min };
  if (ativos.length >= 2) {
    const desdeInicio = function (t) { return (min - t.ini + 1440) % 1440; };
    const ateFim = function (t) { return (t.fim - min + 1440) % 1440; };
    const entra = ativos.slice().sort(function (a, b) { return desdeInicio(a) - desdeInicio(b); })[0];
    const sai = ativos.filter(function (t) { return t.id !== entra.id; }).sort(function (a, b) { return ateFim(a) - ateFim(b); })[0];
    saida.passagem = { sai: sai.id, entra: entra.id, ate: cgHoraTexto_(sai.fim) };
  }
  return saida;
}
/* O turno (A, B, C, ADM ou '') de quem o Quadro do CD diz "1° TURNO", "2º TURNO", "TURNO 3", "ADM"... */
function cgTurnoDaEquipe_(equipe) {
  const t = cgNorm_(equipe).replace(/[^A-Z0-9]+/g, ' ').trim();
  if (!t) return '';
  if (/^ADM/.test(t)) return 'ADM';
  let m = /^(\d)\s*O?\s*TURNO$/.exec(t) || /^TURNO\s*(\d)$/.exec(t) || /^T\s*(\d)$/.exec(t) || /^(\d)$/.exec(t);
  if (m) return ['', 'A', 'B', 'C'][+m[1]] || '';
  m = /^(?:TURNO\s*|T\s*)?([ABC])$/.exec(t);
  return m ? m[1] : '';
}
/*
 * O DIA DO TURNO (a falta vale ate o fim do turno): o turno que passa da meia-noite e do dia em que
 * comecou. O C as 02:00 de 26/11 e o C de 25/11; o C as 15:00 de 26/11 ja e o de 26/11 (o proximo).
 */
function cgDiaDoTurno_(turnoId, agoraIso, turnos) {
  const dia = String(agoraIso || '').slice(0, 10);
  const t = (turnos || []).filter(function (x) { return x.id === turnoId; })[0];
  if (!t || !t.cruza) return dia;
  return cgMinDoDia_(agoraIso) < t.fim ? cgDiaMais_(dia, -1) : dia;
}

/* ------------------------------------------------------------------ */
/* FALTA DO DIA (CARGA_PRESENCA)                                       */
/* ------------------------------------------------------------------ */

/*
 * As faltas que valem agora. recentes = true: as de ontem e de hoje, cada uma com `ativa` na hora do
 * servidor — e o que a tela leva (a tela guardada no servidor vale o dia todo; quem decide se a falta
 * ainda vale e o relogio da tela, pelo mesmo cgDiaDoTurno).
 */
function cgFaltas_(turnos, agora, recentes) {
  const hoje = String(agora).slice(0, 10), ontem = cgDiaMais_(hoje, -1);
  return listar('CARGA_PRESENCA').filter(function (r) {
    if (String(r.STATUS) !== 'FALTA') return false;
    const ativa = String(r.DATA) === cgDiaDoTurno_(cgTurnoDaEquipe_(r.EQUIPE), agora, turnos);
    return recentes ? (ativa || String(r.DATA) === hoje || String(r.DATA) === ontem) : ativa;
  }).map(function (r) {
    return { id: r.ID, k: String(r.PESSOA), nome: String(r.NOME || ''), equipe: String(r.EQUIPE || ''), turno: cgTurnoDaEquipe_(r.EQUIPE),
      data: String(r.DATA), por: String(r.CRIADO_POR || ''), porNome: String(r.POR_NOME || ''), em: String(r.CRIADO_EM || ''),
      ativa: String(r.DATA) === cgDiaDoTurno_(cgTurnoDaEquipe_(r.EQUIPE), agora, turnos) };
  });
}
function cgFaltaDe_(k, turnos, agora) { return cgFaltas_(turnos, agora).filter(function (f) { return f.k === k; })[0] || null; }

/*
 * FALTOU. params: { pessoa: { k, nome, equipe }, falta: true | false }.
 * Marca (a pessoa sai da alocacao na mesma trava e nao pode ser alocada ate o fim do turno dela) ou
 * desfaz. No dia seguinte (o proximo turno da pessoa) a falta deixa de valer sozinha.
 */
function acaoPresencaCarga(usuario, params) {
  const x = cgPresenca_(usuario, params);
  esquecerLeituras();
  const nomeCurto = cgTitulo_(x.nome);
  return { ok: true, faltas: cgFaltas_(cgTurnos_(), cgAgoraIso_(), true), equipe: cgEquipe_(), g: cgGeracao_(),
    recado: x.marcar ? nomeCurto + ' marcado como falta' + (x.tirou ? ' e tirado da alocação' : '') + '.' : 'Falta de ' + nomeCurto + ' desfeita.' };
}
/* O miolo da falta (tambem usado pela edicao em lote). Devolve { nome, marcar, tirou }. */
function cgPresenca_(usuario, params) {
  const p = params || {};
  const pessoa = p.pessoa || {};
  const k = String(pessoa.k || '');
  if (!/^[CRN][\w#-]{1,80}$/.test(k)) throw new Error('Pessoa inválida.');
  const nome = cgTexto_(pessoa.nome, 80);
  if (!nome) throw new Error('Pessoa sem nome.');
  const equipe = cgTexto_(pessoa.equipe, 30);
  const marcar = p.falta !== false && p.falta !== 'false';
  const quem = usuario.email;
  let tirou = false;
  comTrava(function () {
    const turnos = cgTurnos_(), agora = cgAgoraIso_();
    const ativas = cgFaltas_(turnos, agora).filter(function (f) { return f.k === k; });
    if (marcar) {
      if (!ativas.length) {
        inserir('CARGA_PRESENCA', { DATA: cgDiaDoTurno_(cgTurnoDaEquipe_(equipe), agora, turnos), PESSOA: k, NOME: nome, EQUIPE: equipe,
          STATUS: 'FALTA', POR_NOME: cgTexto_(usuario.nome || quem, 80) }, quem);
      }
      listar('CARGA_EQUIPE').filter(function (r) { return String(r.PESSOA) === k; }).forEach(function (r) { excluir('CARGA_EQUIPE', r.ID, quem); tirou = true; });
    } else {
      ativas.forEach(function (f) { excluir('CARGA_PRESENCA', f.id, quem); });
    }
  });
  return { nome: nome, marcar: marcar, tirou: tirou };
}

/*
 * EDICAO DA ALOCACAO EM LOTE (27/11). O gerente arrasta varias pessoas (entre depositos, papeis, andares e
 * ruas) e marca faltas NA TELA, sem ir ao servidor a cada arrasto; o "Salvar" manda tudo aqui, de uma vez.
 * params: { ops: [ { tipo: 'mover', pessoa, destino, de } | { tipo: 'falta', pessoa, falta, de } ] }
 *   de: onde a pessoa estava (mover: { dep, papel, andar, rua } ou null) — ou se tinha falta (falta: true/false) —
 *       quando a edicao comecou. Se alguem mudou a pessoa nesse meio tempo, aquela alteracao NAO e feita e volta
 *       na lista de falhas (com onde ela esta agora); as outras sao feitas.
 * Tudo numa trava so: a geracao sobe uma vez e as outras telas abertas atualizam (o ao vivo).
 */
const CG_EDICAO_MAX = 300;
function cgLugarAtual_(k) {
  const r = listar('CARGA_EQUIPE').filter(function (x) { return String(x.PESSOA) === k; })[0];
  if (!r) return null;
  const andar = String(r.ANDAR) === '' ? -1 : Number(r.ANDAR), rua = Number(r.RUA || 0) || 0;
  return { dep: String(r.DEPOSITO || ''), papel: String(r.PAPEL || ''), andar: isFinite(andar) ? andar : -1, rua: rua };
}
function cgMesmoLugar_(a, b) {
  if (!a || !b) return !a && !b;
  const n = function (v, padrao) { return v === '' || v == null || !isFinite(Number(v)) ? padrao : Number(v); };
  return String(a.dep) === String(b.dep) && String(a.papel) === String(b.papel) && n(a.andar, -1) === n(b.andar, -1) && n(a.rua, 0) === n(b.rua, 0);
}
function cgDescreverLugar_(l) {
  if (!l) return 'disponíveis';
  const d = CG_DEPOSITOS.filter(function (x) { return x.id === l.dep; })[0];
  return (d ? d.nome : l.dep) + (l.andar >= 1 ? ' (' + cgNomeAndar_(l.andar) + ')' : '') + ' · ' + (l.papel === 'CONFERENTE' ? 'conferente' : 'separador');
}
function acaoEdicaoEquipeCarga(usuario, params) {
  cgMigrarAndares_();
  const ops = Array.isArray(params && params.ops) ? params.ops : [];
  if (!ops.length) throw new Error('Nenhuma alteração para salvar.');
  if (ops.length > CG_EDICAO_MAX) throw new Error('Alterações demais de uma vez (' + ops.length + '): salve em partes de até ' + CG_EDICAO_MAX + '.');
  const feitas = [], falhas = [];
  comTrava(function () {
    const turnos = cgTurnos_(), agora = cgAgoraIso_();
    ops.forEach(function (op) {
      op = op && typeof op === 'object' ? op : {};
      const k = String((op.pessoa && op.pessoa.k) || '');
      const nome = cgTitulo_(cgTexto_(op.pessoa && op.pessoa.nome, 80) || 'Pessoa');
      try {
        if (op.tipo === 'mover') {
          if (Object.prototype.hasOwnProperty.call(op, 'de')) {
            const agoraEm = cgLugarAtual_(k);
            if (!cgMesmoLugar_(agoraEm, op.de || null)) throw new Error('outra pessoa mudou ' + nome + ' enquanto você editava (agora em ' + cgDescreverLugar_(agoraEm) + ')');
          }
          cgMoverPessoa_(usuario, { pessoa: op.pessoa, destino: op.destino || null });
        } else if (op.tipo === 'falta') {
          if (Object.prototype.hasOwnProperty.call(op, 'de')) {
            const tinha = !!cgFaltaDe_(k, turnos, agora);
            if (tinha !== !!op.de && tinha !== (op.falta !== false && op.falta !== 'false')) throw new Error('outra pessoa mudou a falta de ' + nome + ' enquanto você editava');
          }
          cgPresenca_(usuario, { pessoa: op.pessoa, falta: op.falta });
        } else throw new Error('alteração desconhecida');
        feitas.push(k);
      } catch (e) {
        falhas.push({ k: k, nome: nome, motivo: String((e && e.message) || e).replace(/\.$/, '') });
      }
      esquecerLeituras();             // a proxima conferencia le a planilha como ficou
    });
  });
  esquecerLeituras();
  const n = feitas.length;
  return { ok: true, feitas: n, falhas: falhas, equipe: cgEquipe_(), faltas: cgFaltas_(cgTurnos_(), cgAgoraIso_(), true), g: cgGeracao_(),
    recado: (n ? n + (n === 1 ? ' alteração salva' : ' alterações salvas') : 'Nenhuma alteração salva') +
      (falhas.length ? '; ' + falhas.length + (falhas.length === 1 ? ' não foi feita' : ' não foram feitas') + ' (veja na tela).' : '.') };
}

/* ------------------------------------------------------------------ */
/* PALETEIRAS E CHECK-OUTS QUE ACOMPANHAM AS PESSOAS                   */
/* ------------------------------------------------------------------ */

function cgUsaPaleteira_(dep) { return CG_DEPOSITOS.some(function (d) { return d.id === dep && d.equip === 'PALETEIRA'; }); }
/*
 * Por tipo: total, manutencao, disponiveis (total - manutencao), pessoas (separadores dos quatro depositos
 * de paleteira / conferentes de todos), emUso, livres e falta; porDep { pessoas, com, sem }; sem = as
 * pessoas sem equipamento (as que chegaram por ultimo).
 */
function cgConsumoEquip_(equipe, equipamentos) {
  const saida = {};
  CG_POOLS.filter(function (pool) { return pool.papel; }).forEach(function (pool) {
    const lista = equipamentos.filter(function (e) { return (e.pool || e.tipo) === pool.id || (!e.pool && e.tipo === pool.tipo && e.dep === pool.dep); });
    const manut = lista.filter(function (e) { return e.estado === 'MANUTENCAO'; }).length;
    const disponiveis = lista.length - manut;
    const pessoas = equipe.filter(function (p) { return p.papel === pool.papel && pool.deps.indexOf(p.dep) !== -1; })
      .sort(function (a, b) { return String(a.desde || '9999').localeCompare(String(b.desde || '9999')) || String(a.nome).localeCompare(String(b.nome)); });
    const porDep = {}, sem = [];
    pessoas.forEach(function (p, i) {
      const d = porDep[p.dep] = porDep[p.dep] || { pessoas: 0, com: 0, sem: 0 };
      d.pessoas++;
      if (i < disponiveis) d.com++; else { d.sem++; sem.push(p.k); }
    });
    saida[pool.id] = { total: lista.length, manutencao: manut, disponiveis: disponiveis, pessoas: pessoas.length,
      emUso: Math.min(pessoas.length, disponiveis), livres: Math.max(0, disponiveis - pessoas.length),
      falta: Math.max(0, pessoas.length - disponiveis), porDep: porDep, sem: sem };
  });
  return saida;
}

/* ------------------------------------------------------------------ */
/* ESTADO DE UMA CARGA (o mesmo do cgEstadoCarga da tela)              */
/* ------------------------------------------------------------------ */

function cgEstadoCarga_(c, idDep) {
  const deps = idDep ? [idDep] : Object.keys((c && c.s) || {});
  // 14/12: o gargalo e o deposito com MAIS LOTES FALTANDO (antes: o de menor %); no empate, o de menor %.
  let n = 0, soma = 0, pronta = true, algo = false, gargalo = '', gargaloPct = 101, gargaloFalta = -1;
  deps.forEach(function (d) {
    let nd = 0, sd = 0, ok = true, falta = 0;
    ((c.s && c.s[d]) || ['', '']).forEach(function (v) {
      const p = cgPartes_(v);
      if (p.nada || p.vazia) return;
      nd++;
      if (p.x) { sd += 1; algo = true; return; }
      sd += p.a / p.b;
      if (p.a > 0) algo = true;
      if (!p.completa) { ok = false; falta += Math.max(0, p.b - p.a); }
    });
    if (!nd) return;
    n += nd; soma += sd;
    if (!ok) { pronta = false; const pd = sd / nd * 100; if (falta > gargaloFalta || (falta === gargaloFalta && pd < gargaloPct)) { gargaloFalta = falta; gargaloPct = pd; gargalo = d; } }
  });
  if (!n) return { estado: 'sem', pct: 100, gargalo: '', gargaloPct: null };
  return { estado: pronta ? 'pronta' : (algo ? 'andamento' : 'naoIniciada'), pct: Math.round(soma / n * 1000) / 10,
    gargalo: gargalo, gargaloPct: gargalo ? Math.round(gargaloPct * 10) / 10 : null };
}

/* ------------------------------------------------------------------ */
/* SEQUENCIA DAS CARGAS (CARGA_SEQUENCIA)                              */
/* ------------------------------------------------------------------ */

/*
 * A ordem em que as cargas devem ser feitas, montada pelo supervisor (arrastar, subir, descer, mandar
 * para a posicao N). Enquanto ninguem mexeu, a sequencia e a do relatorio e nada e gravado (as cargas
 * aparecem como "virtuais"); a primeira mudanca grava a fila inteira. Cada PDF novo poe as cargas
 * novas no fim (a de 24 horas ganha a sugestao "trazer para o topo") e marca a que saiu do relatorio.
 * POSICAO 0 = tirada da fila (Limpar concluidas): nao volta como virtual.
 * "Confere pela situacao de carga": as N primeiras por terminar devem estar em andamento (N =
 * CARGA_SEQ_EM_CURSO); carga mais para tras andando com uma anterior sem comecar = fora de sequencia.
 */
function cgNEmCurso_() { return cgInteiro_(parametro('CARGA_SEQ_EM_CURSO', ''), 1, 30, 5); }
function cgSequenciaLinhas_() {
  return listar('CARGA_SEQUENCIA').map(function (r) {
    return { id: r.ID, linha: r._linha, n: String(r.CARGA || '').replace(/\D+/g, ''), pos: Number(r.POSICAO) || 0, nm: String(r.NOME || ''),
      h: String(r.H24) === '1' || String(r.H24).toUpperCase() === 'SIM' ? 1 : 0, entrou: String(r.ENTROU_EM || ''), saiu: String(r.SAIU_EM || ''),
      por: String(r.ATUALIZADO_POR || ''), em: String(r.ATUALIZADO_EM || '') };
  }).filter(function (x) { return x.n; });
}
/* A fila de agora: as gravadas (pela POSICAO) e, no fim, as do relatorio que ainda nao estao nela. */
function cgOrdemAtual_(linhas, cargas) {
  const vistos = {}, ordem = [];
  linhas.slice().sort(function (a, b) { return (a.pos - b.pos) || a.entrou.localeCompare(b.entrou); }).forEach(function (l) {
    if (vistos[l.n]) return;
    vistos[l.n] = true;
    if (l.pos > 0) ordem.push({ n: l.n, nm: l.nm, h: l.h, entrou: l.entrou, saiu: l.saiu, linha: l });
  });
  cargas.forEach(function (c) {
    if (vistos[c.n]) return;
    vistos[c.n] = true;
    ordem.push({ n: c.n, nm: c.nm, h: c.h ? 1 : 0, entrou: '', saiu: '', virtual: true });
  });
  return ordem;
}
/* Pura: a fila conferida com a situacao de carga. */
function cgConferirSequencia_(ordem, cargas, nEmCurso) {
  const porN = {};
  cargas.forEach(function (c) { porN[c.n] = c; });
  const itens = ordem.map(function (o, i) {
    const c = porN[o.n];
    const e = c ? cgEstadoCarga_(c) : { estado: 'saiu', pct: null, gargalo: '', gargaloPct: null };
    return { n: o.n, nm: c ? c.nm : o.nm, h: c ? (c.h ? 1 : 0) : o.h, v: c ? c.v : '', bx: c ? c.bx : '', pos: i + 1, virtual: !!o.virtual,
      saiu: !c, estado: e.estado, pct: e.pct, gargalo: e.gargalo, gargaloPct: e.gargaloPct, entrou: o.entrou || '', flags: [] };
  });
  const ativo = function (x) { return !x.saiu && x.estado !== 'pronta' && x.estado !== 'sem'; };
  const ativos = itens.filter(ativo);
  ativos.slice(0, nEmCurso).forEach(function (x) { x.flags.push('emCurso'); if (x.estado === 'naoIniciada') x.flags.push('deveria'); });
  /*
   * 14/12 — FORA DE SEQUENCIA POR DEPOSITO E POR ETAPA (pedido: "o Nobre ja separou tudo que tinha e agora esta
   * dando andamento" — a tela marcava fora de sequencia uma carga que o Nobre fez certinho, porque a anterior da
   * fila do CD so tinha trabalho em OUTRO deposito). Agora cada deposito tem duas filas, a da SEPARACAO e a da
   * CONFERENCIA: as cargas com aquela etapa por fazer ali, na ordem da Sequencia. As CARGA_SEQ_EM_CURSO primeiras
   * de cada fila podem andar juntas; uma carga depois delas que ja comecou aquela etapa, com uma das primeiras sem
   * comecar, e "fora de sequencia" (e a primeira sem comecar e a "pulada").
   */
  ativos.forEach(function (x) { x.antes = []; });
  Object.keys(CG_DEPOSITOS.reduce(function (m, d) { m[d.id] = 1; return m; }, {})).forEach(function (d) {
    [0, 1].forEach(function (etapa) {
      const fila = ativos.filter(function (x) { const c = porN[x.n]; return c && cgEtapaPendente_(c, d, etapa); });
      if (fila.length <= nEmCurso) return;
      const parada = fila.slice(0, nEmCurso).filter(function (x) { return cgEtapaFeitos_(porN[x.n], d, etapa) === 0; })[0];
      if (!parada) return;
      fila.slice(nEmCurso).forEach(function (x) {
        if (cgEtapaFeitos_(porN[x.n], d, etapa) > 0) {
          if (x.flags.indexOf('fora') === -1) { x.flags.push('fora'); x.antesDe = parada.n; }
          x.antes.push({ n: parada.n, dep: d, etapa: etapa ? 'conferência' : 'separação' });
          if (parada.flags.indexOf('pulada') === -1) parada.flags.push('pulada');
        }
      });
    });
  });
  let haNao24 = false;
  ativos.forEach(function (x) {
    if (!x.antes.length) delete x.antes;
    if (x.h && haNao24) x.flags.push('prioridade');
    if (!x.h) haNao24 = true;
  });
  const conta = function (f) { return itens.filter(function (x) { return x.flags.indexOf(f) !== -1; }).length; };
  return { itens: itens, nEmCurso: nEmCurso, usada: ordem.some(function (o) { return !o.virtual; }),
    alertas: { fora: conta('fora'), deveria: conta('deveria'), prioridade: conta('prioridade') },
    ativas: ativos.length, prontas: itens.filter(function (x) { return x.estado === 'pronta'; }).length, sairam: itens.filter(function (x) { return x.saiu; }).length };
}
function cgSequenciaDaTela_(cargas) {
  const linhas = cgSequenciaLinhas_();
  const r = cgConferirSequencia_(cgOrdemAtual_(linhas, cargas), cargas, cgNEmCurso_());
  const ultima = linhas.filter(function (l) { return l.em; }).sort(function (a, b) { return b.em.localeCompare(a.em); })[0];
  r.mexida = ultima ? { por: ultima.por, em: ultima.em } : null;
  return r;
}
/* Grava a fila na ordem dada: so as linhas que mudaram de posicao e as virtuais que passam a existir. */
function cgGravarOrdem_(ordem, quem) {
  const agora = cgAgoraIso_();
  const mudar = [], novas = [];
  ordem.forEach(function (o, i) {
    const pos = String(i + 1);
    if (o.linha) { if (String(o.linha.pos) !== pos) mudar.push({ id: o.linha.id, linha: o.linha.linha, campos: { POSICAO: pos } }); }
    else novas.push({ CARGA: o.n, POSICAO: pos, NOME: cgTexto_(o.nm, 160), H24: o.h ? '1' : '', ENTROU_EM: agora, SAIU_EM: '' });
  });
  if (mudar.length) atualizarVarios('CARGA_SEQUENCIA', mudar, quem);
  if (novas.length) inserirVarios('CARGA_SEQUENCIA', novas, quem);
  return mudar.length + novas.length;
}
/*
 * MEXER NA SEQUENCIA. params: { op, carga, para }.
 *   mover    a carga vai para a posicao `para` (1 = primeira)
 *   topo24   as cargas de 24 horas por terminar sobem para o topo (na ordem em que estao)
 *   limpar   tira da fila as prontas e as que sairam do relatorio
 */
/*
 * 14/12 — A ORDEM DA SEQUENCIA E DO COORDENADOR (ela vira regra: trabalhar fora dela gera irregularidade de
 * deposito). Mexe nela quem e COORDENADOR, GERENTE ou ADMIN e pode editar a Situacao de Carga; o supervisor ve.
 */
function cgPodeSequencia_(usuario) {
  if (!usuario || !podeEditar(usuario, 'carga')) return false;
  return ['COORDENADOR', 'GERENTE', 'ADMIN'].indexOf(String(usuario.perfil || '').toUpperCase().trim()) !== -1;
}
function acaoSequenciaCarga(usuario, params) {
  if (!cgPodeSequencia_(usuario)) throw new Error('A ordem da sequência é definida pelo coordenador do turno (ou pela gerência).');
  const p = params || {};
  const op = String(p.op || '');
  if (['mover', 'topo24', 'limpar'].indexOf(op) === -1) throw new Error('Operação desconhecida na sequência.');
  const quem = usuario.email;
  let recado = '';
  comTrava(function () {
    const ult = cgSnapshots_()[0];
    const cargas = ult ? cgCargasDe_(ult) : [];
    const linhas = cgSequenciaLinhas_();
    let ordem = cgOrdemAtual_(linhas, cargas);
    const conf = cgConferirSequencia_(ordem, cargas, cgNEmCurso_());
    if (op === 'mover') {
      const n = String(p.carga || '').replace(/\D+/g, '');
      const i = ordem.map(function (o) { return o.n; }).indexOf(n);
      if (i === -1) throw new Error('A carga ' + n + ' não está na sequência. Atualize a tela.');
      let para = Math.round(Number(p.para));
      if (!(para >= 1)) throw new Error('Diga para qual posição (1 = a primeira).');
      para = Math.min(para, ordem.length);
      const item = ordem.splice(i, 1)[0];
      ordem.splice(para - 1, 0, item);
      recado = 'Carga ' + n + ' na posição ' + para + '.';
    } else if (op === 'topo24') {
      const sobe = {};
      conf.itens.forEach(function (x) { if (x.h && !x.saiu && x.estado !== 'pronta') sobe[x.n] = true; });
      const topo = ordem.filter(function (o) { return sobe[o.n]; });
      if (!topo.length) throw new Error('Nenhuma carga de 24 horas por terminar.');
      ordem = topo.concat(ordem.filter(function (o) { return !sobe[o.n]; }));
      recado = topo.length + (topo.length === 1 ? ' carga de 24 horas subiu' : ' cargas de 24 horas subiram') + ' para o topo.';
    } else {
      const fora = {};
      conf.itens.forEach(function (x) { if (x.saiu || x.estado === 'pronta') fora[x.n] = true; });
      const tirar = ordem.filter(function (o) { return fora[o.n]; });
      if (!tirar.length) throw new Error('Nenhuma carga pronta ou fora do relatório na fila.');
      ordem = ordem.filter(function (o) { return !fora[o.n]; });
      const zerar = tirar.filter(function (o) { return o.linha; }).map(function (o) { return { id: o.linha.id, linha: o.linha.linha, campos: { POSICAO: '0' } }; });
      if (zerar.length) atualizarVarios('CARGA_SEQUENCIA', zerar, quem);
      const virtuaisProntas = tirar.filter(function (o) { return !o.linha; }).map(function (o) {
        return { CARGA: o.n, POSICAO: '0', NOME: cgTexto_(o.nm, 160), H24: o.h ? '1' : '', ENTROU_EM: cgAgoraIso_(), SAIU_EM: '' };
      });
      if (virtuaisProntas.length) inserirVarios('CARGA_SEQUENCIA', virtuaisProntas, quem);
      recado = tirar.length + (tirar.length === 1 ? ' carga saiu' : ' cargas saíram') + ' da fila.';
    }
    cgGravarOrdem_(ordem, quem);
  });
  esquecerLeituras();
  const ult = cgSnapshots_()[0];
  return { ok: true, sequencia: cgSequenciaDaTela_(ult ? cgCargasDe_(ult) : []), g: cgGeracao_(), recado: recado };
}
/*
 * PDF NOVO (dentro da trava do envio): com a fila em uso, as cargas novas entram no fim; a que saiu do
 * relatorio ganha SAIU_EM (some da fila 24 h depois); a que voltou perde o SAIU_EM. Fila nunca usada:
 * nada a gravar (ela segue o relatorio).
 */
function cgMesclarSequencia_(cargas, emitido, quem) {
  const linhas = cgSequenciaLinhas_();
  if (!linhas.length) return;
  const porN = {}, noPdf = {};
  linhas.forEach(function (l) { if (!porN[l.n]) porN[l.n] = l; });
  cargas.forEach(function (c) { noPdf[c.n] = c; });
  let fim = linhas.reduce(function (m, l) { return Math.max(m, l.pos); }, 0);
  const novas = [], mudar = [];
  cargas.forEach(function (c) {
    const l = porN[c.n];
    if (!l) { novas.push({ CARGA: c.n, POSICAO: String(++fim), NOME: c.nm, H24: c.h ? '1' : '', ENTROU_EM: emitido, SAIU_EM: '' }); return; }
    const campos = {};
    if (l.saiu) campos.SAIU_EM = '';
    if (l.nm !== c.nm) campos.NOME = c.nm;
    if (l.h !== (c.h ? 1 : 0)) campos.H24 = c.h ? '1' : '';
    if (Object.keys(campos).length) mudar.push({ id: l.id, linha: l.linha, campos: campos });
  });
  linhas.forEach(function (l) {
    if (noPdf[l.n]) return;
    if (!l.saiu) mudar.push({ id: l.id, linha: l.linha, campos: { SAIU_EM: emitido } });
    else if (cgMin_(emitido) - cgMin_(l.saiu) > 24 * 60) mudar.push({ id: l.id, linha: l.linha, campos: { EXCLUIDO: 'SIM' } });
  });
  if (mudar.length) atualizarVarios('CARGA_SEQUENCIA', mudar, quem);
  if (novas.length) inserirVarios('CARGA_SEQUENCIA', novas, quem);
}

/* ------------------------------------------------------------------ */
/* HISTORICO: ABRIR UM ENVIO E COMPARAR DOIS                           */
/* ------------------------------------------------------------------ */

function cgListaEnvios_(snaps) {
  return snaps.slice(0, 200).map(function (s) {
    const r = cgJson_(s.RESUMO, {}) || {};
    const t = cgTotais_(r);
    return { id: s.ID, emitido: cgIso_(s.EMITIDO_EM), enviado: String(s.ENVIADO_EM || ''), por: String(s.ENVIADO_NOME || s.ENVIADO_POR || ''),
      total: r.total || 0, prontas: r.prontas || 0, h24Pend: r.h24Pend || 0, pctSep: t.pctSep, pctConf: t.pctConf, restSep: t.restSep, restConf: t.restConf,
      arquivo: String(s.ARQUIVO || ''), drive: String(s.CARGAS || '').indexOf('DRIVE:') === 0 };
  });
}
/* Um envio como a tela mostra (as cargas do Drive quando e um dos antigos), com os indicadores daquela hora. */
function cgSnapshotDaTela_(snaps, linha) {
  const bruto = String(linha.CARGAS || '');
  const cargas = cgCargasDe_(linha);
  if (bruto && !cargas.length) throw new Error('Não consegui ler as cargas deste envio' + (bruto.indexOf('DRIVE:') === 0 ? ' no Drive (o arquivo foi apagado ou a conta dona do GSL perdeu o acesso)' : '') + '.');
  const depositos = cgJson_(linha.DEPOSITOS, null) || CG_DEPOSITOS.map(function (d) { return { id: d.id, nome: d.nome }; });
  const resumo = cgJson_(linha.RESUMO, {}) || {};
  const minAlvo = cgMin_(linha.EMITIDO_EM);
  const recentes = snaps.filter(function (s) { const m = cgMin_(s.EMITIDO_EM); return m <= minAlvo && minAlvo - m <= CG_HISTORICO_H * 60; });
  const contagem = {};
  CG_DEPOSITOS.forEach(function (d) { const e = (resumo.equipe || {})[d.id] || {}; contagem[d.id] = { sep: e.sep || 0, conf: e.conf || 0, andares: [0, 0, 0, 0] }; });
  const indicadores = cgIndicadores_(recentes, cargas, depositos, resumo, contagem);
  indicadores.equilibrio = cgEquilibrio_(cargas, depositos, contagem, cgLimitesEquilibrio_());
  return {
    snapshot: { id: linha.ID, emitido: cgIso_(linha.EMITIDO_EM), enviado: String(linha.ENVIADO_EM || ''), por: String(linha.ENVIADO_NOME || linha.ENVIADO_POR || ''),
      arquivo: String(linha.ARQUIVO || ''), paginas: Number(linha.PAGINAS || 0), naoLidas: Number(linha.NAO_LIDAS || 0),
      depositos: depositos, cargas: cargas, resumo: resumo, drive: bruto.indexOf('DRIVE:') === 0 },
    indicadores: indicadores
  };
}
/*
 * O QUE ANDOU ENTRE DOIS ENVIOS (a = o mais velho, b = o mais novo): por deposito, as tarefas feitas e o %
 * antes e depois; por carga: nova, saiu do relatorio, ficou pronta, avancou ou parada.
 */
function cgComparar_(a, b, depositos) {
  const ra = cgResumo_(a.cargas, depositos), rb = cgResumo_(b.cargas, depositos);
  const pct = function (r) { const f = (r.sepFeitas || 0) + (r.confFeitas || 0), t = (r.sepTotal || 0) + (r.confTotal || 0); return t ? Math.round(f / t * 1000) / 10 : null; };
  const antes = {}, depois = {};
  a.cargas.forEach(function (c) { antes[c.n] = c; });
  b.cargas.forEach(function (c) { depois[c.n] = c; });
  const porDep = {}, totais = { sep: 0, conf: 0, concluidas: 0, novas: 0, sairam: 0, avancaram: 0, paradas: 0 };
  depositos.forEach(function (d) {
    let sep = 0, conf = 0, concl = 0;
    b.cargas.forEach(function (c) {
      const ant = antes[c.n];
      const fa = ant ? cgFeitas_(ant, d.id) : [0, 0], fb = cgFeitas_(c, d.id);
      sep += Math.max(0, fb[0] - fa[0]); conf += Math.max(0, fb[1] - fa[1]);
      const par = (c.s || {})[d.id] || ['', ''], parA = ant && ant.s && ant.s[d.id];
      if (cgCompleta_(par[0]) && cgCompleta_(par[1]) && !(parA && cgCompleta_(parA[0]) && cgCompleta_(parA[1]))) concl++;
    });
    porDep[d.id] = { nome: d.nome, sep: sep, conf: conf, concluidas: concl, pctAntes: pct((ra.dep || {})[d.id] || {}), pctDepois: pct((rb.dep || {})[d.id] || {}) };
    totais.sep += sep; totais.conf += conf;
  });
  const cargas = [];
  b.cargas.forEach(function (c) {
    const eb = cgEstadoCarga_(c), ant = antes[c.n];
    if (!ant) { cargas.push({ n: c.n, nm: c.nm, h: c.h ? 1 : 0, tipo: 'nova', antes: null, depois: eb.pct }); totais.novas++; return; }
    const ea = cgEstadoCarga_(ant);
    let tipo = 'parada';
    if (eb.estado === 'pronta' && ea.estado !== 'pronta') { tipo = 'concluiu'; totais.concluidas++; }
    else if (eb.estado === 'pronta') tipo = 'pronta';
    else if (eb.pct > ea.pct + 0.05) { tipo = 'avancou'; totais.avancaram++; }
    else if (eb.pct < ea.pct - 0.05) tipo = 'voltou';
    else totais.paradas++;
    cargas.push({ n: c.n, nm: c.nm, h: c.h ? 1 : 0, tipo: tipo, antes: ea.pct, depois: eb.pct });
  });
  a.cargas.forEach(function (c) {
    if (depois[c.n]) return;
    cargas.push({ n: c.n, nm: c.nm, h: c.h ? 1 : 0, tipo: 'saiu', antes: cgEstadoCarga_(c).pct, depois: null }); totais.sairam++;
  });
  const ordem = { concluiu: 0, avancou: 1, parada: 2, voltou: 3, nova: 4, saiu: 5, pronta: 6 };
  cargas.sort(function (x, y) {
    return (ordem[x.tipo] - ordem[y.tipo]) || (y.h - x.h) || ((y.depois || 0) - (y.antes || 0) - ((x.depois || 0) - (x.antes || 0))) || String(x.n).localeCompare(String(y.n));
  });
  return { de: a.emitido, para: b.emitido, horas: Math.round((cgMin_(b.emitido) - cgMin_(a.emitido)) / 60 * 100) / 100,
    porDep: porDep, totais: totais, cargas: cargas.slice(0, 400), total: cargas.length };
}
/*
 * ABRIR UM ENVIO ANTIGO (so leitura). params: { id, com } — com: o id de outro envio, ou 'atual' (o mais
 * recente), para ver o que andou entre os dois.
 */
function acaoSnapshotCarga(usuario, params) {
  const p = params || {};
  const snaps = cgSnapshots_();
  const alvo = snaps.filter(function (s) { return String(s.ID) === String(p.id || ''); })[0];
  if (!alvo) throw new Error('Este envio não existe mais (foi desfeito?). Atualize a tela.');
  const r = cgSnapshotDaTela_(snaps, alvo);
  const saida = { ok: true, snapshot: r.snapshot, indicadores: r.indicadores };
  if (p.com) {
    const outro = p.com === 'atual' ? snaps[0] : snaps.filter(function (s) { return String(s.ID) === String(p.com); })[0];
    if (outro && String(outro.ID) !== String(alvo.ID)) {
      const b = { emitido: cgIso_(outro.EMITIDO_EM), cargas: cgCargasDe_(outro) };
      const a = { emitido: r.snapshot.emitido, cargas: r.snapshot.cargas };
      const velho = cgMin_(a.emitido) <= cgMin_(b.emitido) ? a : b, novo = velho === a ? b : a;
      saida.comparacao = cgComparar_(velho, novo, r.snapshot.depositos);
      saida.comparacao.com = String(outro.ID);
    }
  }
  return saida;
}

/* ------------------------------------------------------------------ */
/* FLOWRACK (Nobre): ruas por andar                                    */
/* ------------------------------------------------------------------ */

/*
 * [1o, 2o, 3o, 4o]: "6" vale para todos; "6,6,8,8" um por andar (1 a 20). O texto antigo de cinco (terreo ao 4o,
 * ate 29/11) e lido como as pessoas foram migradas: o terreo vira o 1o, ..., o 3o vira o 4o, e o 4o antigo se junta
 * ao 4o (fica o maior dos dois).
 */
function cgRuasFlowrack_(texto) {
  const bruto = texto == null ? String(parametro('CARGA_FLOWRACK_RUAS', '') || '') : String(texto);
  const partes = bruto.split(/[^\d]+/).filter(Boolean).map(Number);
  const ok = function (n) { return n >= 1 && n <= 20; };
  if (partes.length === 1 && ok(partes[0])) return [0, 1, 2, 3].map(function () { return partes[0]; });
  if (partes.length === 4 && partes.every(ok)) return partes;
  if (partes.length === 5 && partes.every(ok)) return [partes[0], partes[1], partes[2], Math.max(partes[3], partes[4])];
  return texto == null ? [6, 6, 6, 6] : null;
}
/*
 * MIGRACAO DOS ANDARES (30/11): o ANDAR gravado era 0 (terreo) a 4; agora e 1 a 4. 0 -> 1, 1 -> 2, 2 -> 3, 3 -> 4 e o
 * 4 antigo -> 4 (junta no andar de cima; o LOG conta quantos). A rua fica. As ruas por andar (cinco numeros) viram
 * quatro do mesmo jeito. Uma vez por filial: o parametro CARGA_FLOWRACK_ANDARES = 4 marca que ja foi (rodar de novo
 * nao mexe). Roda na primeira abertura ou pergunta da tela depois da atualizacao (cgAutoTurno_).
 */
let CG_ANDARES_MIGRADOS = false;
function cgMigrarAndares_() {
  if (CG_ANDARES_MIGRADOS) return false;
  if (String(parametro('CARGA_FLOWRACK_ANDARES', '') || '') === '4') { CG_ANDARES_MIGRADOS = true; return false; }
  let mexeu = false;
  comTrava(function () {
    esquecerLeituras();
    if (String(parametro('CARGA_FLOWRACK_ANDARES', '') || '') === '4') return;
    let topo = 0;
    const mudar = listar('CARGA_EQUIPE').filter(function (r) {
      return String(r.DEPOSITO) === 'NOBRE' && r.ANDAR !== '' && r.ANDAR != null && isFinite(Number(r.ANDAR));
    }).map(function (r) {
      const a = Number(r.ANDAR);
      if (a >= 4) topo++;
      return { id: r.ID, linha: r._linha, campos: { ANDAR: String(Math.max(1, Math.min(4, a + 1))) } };
    });
    if (mudar.length) atualizarVarios('CARGA_EQUIPE', mudar, 'migracao');
    const ruas = String(parametro('CARGA_FLOWRACK_RUAS', '') || '');
    const ruasAntes = ruas.split(/[^\d]+/).filter(Boolean).length === 5 ? ruas : '';
    if (ruasAntes) {
      const r = cgRuasFlowrack_(ruas);
      if (r) cgSalvarParametro_('CARGA_FLOWRACK_RUAS', r.every(function (x) { return x === r[0]; }) ? String(r[0]) : r.join(','), 'migracao');
    }
    cgSalvarParametro_('CARGA_FLOWRACK_ANDARES', '4', 'migracao');
    if (mudar.length || ruasAntes) registrarLog('migracao', 'MIGRACAO', 'CARGA_EQUIPE', 'andares 1-4',
      mudar.length + ' separador(es) do Nobre de 0-4 para 1-4' + (topo ? '; ' + topo + ' do 4º antigo junto(s) no 4º' : '') + (ruasAntes ? '; ruas de cinco: ' + ruasAntes : ''));
    mexeu = true;
  });
  esquecerLeituras();
  CG_ANDARES_MIGRADOS = true;
  return mexeu;
}

/* ------------------------------------------------------------------ */
/* PARAMETROS DA CARGA (tela, para quem edita)                         */
/* ------------------------------------------------------------------ */

/* params: { turnos: { A, B, C }, boxes, ordemBoxes, lojas, permanencia, ruas, emCurso } — so o que vier. */
function acaoParametrosCarga(usuario, params) {
  const p = params || {};
  const gravar = [];
  if (p.turnos) {
    ['A', 'B', 'C'].forEach(function (id) {
      if (p.turnos[id] == null) return;
      const h = cgHorarioTurno_(p.turnos[id]);
      if (!h) throw new Error('Turno ' + id + ': escreva o horário como 06:50-16:14.');
      gravar.push(['CARGA_TURNO_' + id, cgHoraTexto_(h.ini) + '-' + cgHoraTexto_(h.fim)]);
    });
  }
  if (p.boxes != null && p.boxes !== '') {
    const n = cgInteiro_(p.boxes, 1, 99, 0);
    if (!n) throw new Error('Quantidade de boxes: de 1 a 99.');
    gravar.push(['CARGA_BOXES', String(n)]);
  }
  if (p.ordemBoxes != null && p.ordemBoxes !== '') {
    const n = p.boxes != null && p.boxes !== '' ? cgInteiro_(p.boxes, 1, 99, 0) : cgNBoxes_();
    const o = cgLerOrdemBoxes_(p.ordemBoxes, n);
    if (!o) throw new Error('Ordem dos boxes: números de 1 a ' + n + ' sem repetir, da esquerda para a direita, com faixas (ex.: 26-1 ou 1-10, 12).');
    gravar.push(['CARGA_BOXES_ORDEM', String(p.ordemBoxes).replace(/\s+/g, ' ').trim()]);
  }
  if (p.lojas != null && String(p.lojas).trim() !== '') {
    const n = p.boxes != null && p.boxes !== '' ? cgInteiro_(p.boxes, 1, 99, 0) : cgNBoxes_();
    const l = cgLerBoxesLoja_(p.lojas, n);
    if (!l) throw new Error('Boxes das lojas: box = loja, separados por ponto e vírgula (ex.: 1-2 = Feira de Santana; 3 = Vitória da Conquista), boxes de 1 a ' + n + ', ou "nenhum".');
    gravar.push(['CARGA_BOXES_LOJA', cgTextoBoxesLoja_(l)]);
  }
  if (p.ruas != null && p.ruas !== '') {
    const r = cgRuasFlowrack_(String(p.ruas));
    if (!r) throw new Error('Ruas do flowrack: um número de 1 a 20 (o mesmo para todos os andares) ou quatro, do 1º ao 4º (ex.: 6,6,8,8).');
    gravar.push(['CARGA_FLOWRACK_RUAS', r.every(function (x) { return x === r[0]; }) ? String(r[0]) : r.join(',')]);
  }
  if (p.permanencia != null && p.permanencia !== '') {
    const n = cgInteiro_(p.permanencia, 10, 1440, 0);
    if (!n) throw new Error('Tempo no box antes do alerta: de 10 a 1440 minutos.');
    gravar.push(['CARGA_BOX_PERMANENCIA_MIN', String(n)]);
  }
  if (p.emCurso != null && p.emCurso !== '') {
    const n = cgInteiro_(p.emCurso, 1, 30, 0);
    if (!n) throw new Error('Cargas em andamento ao mesmo tempo: de 1 a 30.');
    gravar.push(['CARGA_SEQ_EM_CURSO', String(n)]);
  }
  if (!gravar.length) throw new Error('Nada para salvar.');
  comTrava(function () { gravar.forEach(function (x) { cgSalvarParametro_(x[0], x[1], usuario.email); }); });
  return { ok: true, recado: 'Ajustes da situação de carga salvos.', invalidarTudo: true };
}

/* ------------------------------------------------------------------ */
/* BOXES E CARREGAMENTO — o controle das docas dentro do GSL           */
/* ------------------------------------------------------------------ */

/*
 * Pedido da gerencia (25/11): o setor de carregamento deixa a planilha de controle dos boxes e passa a
 * controlar as docas aqui. CARGA_CARREGAMENTO: uma linha por carga no carregamento, com o box, o veiculo
 * (placa ou numero e o tipo, que vira o desenho), o motorista, a situacao (a lista do parametro
 * CARGA_SITUACOES_BOX, a mesma das observacoes da planilha antiga), a chegada, a previsao e o historico.
 * ETAPA: FILA (no patio, sem box) · BOX (box reservado; com CHEGADA e NO_BOX_EM, o veiculo esta encostado)
 * · CARREGANDO · CARREGADA (libera o box; a linha fica de historico). CARGA_BOXES: so os boxes bloqueados
 * (ou com observacao); o box sem linha e livre. Cada mudanca muda a geracao: todo mundo ve na hora.
 * Cruzamento com o PDF: carga pronta sem veiculo no box, veiculo no box com a carga longe de pronta,
 * box diferente do relatorio, prioridade com situacao de risco, carga de fora num box de loja e carga que ja saiu
 * do relatorio sem estar carregada. (O alerta de permanencia no box saiu em 26/11; o parametro
 * CARGA_BOX_PERMANENCIA_MIN fica guardado, sem uso.) Boxes das lojas: CARGA_BOXES_LOJA (cgBoxesLoja_).
 * A planilha antiga so e lida (Importar da planilha antiga, uma vez); o GSL nunca grava nela.
 */
const CG_OBS_CATEGORIA = {
  ok: ['JA NO BOX', 'CARREGANDO', 'MOTORISTA A CAMINHO', 'CARRO NO PATIO', 'MOTORISTA AGENDADO'],
  espera: ['AMANHA CEDO', 'CARREGA PELA MANHA', 'CARREGAR AMANHA', 'CARREGAR SO A NOITE', 'CARREGAR SO A TARDE', 'VEM NA MADRUGADA',
    'BOX ALTERADO', 'PRIORIDADE ALTERADA', 'MOTORRISTA CHEGOU ATRASADO', 'MOTORISTA CHEGOU ATRASADO', 'CARRO PINTANDO', 'FALTA LIGAR'],
  risco: ['MARCOU E NAO VEIO', 'CARRO COM DEFEITO', 'CARRO NA OFICINA', 'MOTORISTA NAO ATENDE', 'NAO CONSIGO CONTATO', 'NAO ESCALADO',
    'SEM ESCALAR', 'SEM O NUMERO DO MOTORISTA', 'SEM PREVISAO']
};
/* A lista da planilha deles, como eles escrevem (o parametro CARGA_SITUACOES_BOX comeca com ela). */
const CG_SITUACOES_PADRAO = ['AMANHA CEDO', 'BOX ALTERADO', 'CARREGA PELA MANHA', 'CARREGANDO', 'CARREGAR AMANHÃ', 'CARREGAR SÓ À NOITE',
  'CARREGAR SÓ À TARDE', 'CARRO COM DEFEITO', 'CARRO NA OFICINA', 'CARRO NO PATIO', 'CARRO PINTANDO', 'FALTA LIGAR', 'JÁ NO BOX',
  'MARCOU E NAO VEIO', 'MOTORISTA A CAMINHO', 'MOTORISTA AGENDADO', 'MOTORISTA NAO ATENDE', 'MOTORRISTA CHEGOU ATRASADO',
  'NAO CONSIGO CONTATO', 'NÃO ESCALADO', 'PRIORIDADE ALTERADA', 'SEM ESCALAR', 'SEM O NUMERO DO MOTORISTA', 'SEM PREVISÃO', 'VEM NA MADRUGADA'];
const CG_ETAPAS = ['FILA', 'BOX', 'CARREGANDO', 'CARREGADA'];
/* Tipos de veiculo (cada um tem o seu desenho na tela). */
const CG_TIPOS_VEICULO = ['LEVE', 'VUC', 'MEDIO', 'TOCO', 'TRUCK', 'CARRETA', 'OUTRO'];

function cgObsNorm_(obs) { return cgNorm_(obs).replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function cgCategoriaObs_(obs) {
  const t = cgObsNorm_(obs);
  if (!t) return '';
  let cat = 'outra';
  ['risco', 'ok', 'espera'].some(function (k) { if (CG_OBS_CATEGORIA[k].indexOf(t) !== -1) { cat = k; return true; } return false; });
  return cat;
}
function cgNBoxes_() { return cgInteiro_(parametro('CARGA_BOXES', ''), 1, 99, 26); }
/*
 * A ORDEM DOS BOXES NA FILA, como as docas estao no CD (a aba "Situacao dos BOXs" da planilha antiga: da
 * esquerda para a direita 26, 25 ... 2, 1). Texto com numeros e faixas: "26-1", "1-10, 12".
 * Devolve a lista (so boxes de 1 a n, sem repetir) ou null se o texto nao serve.
 */
const CG_BOXES_ORDEM_PADRAO = '26-1';
function cgLerOrdemBoxes_(texto, n) {
  const partes = String(texto || '').split(/[,;\s]+/).filter(Boolean);
  if (!partes.length) return null;
  const saida = [];
  for (let i = 0; i < partes.length; i++) {
    const m = /^(\d{1,2})(?:[-–](\d{1,2}))?$/.exec(partes[i]);
    if (!m) return null;
    const a = +m[1], b = m[2] ? +m[2] : a, passo = b >= a ? 1 : -1;
    for (let x = a; ; x += passo) { if (x < 1 || x > n || saida.indexOf(x) !== -1) return null; saida.push(x); if (x === b) break; }
  }
  return saida;
}
function cgOrdemBoxes_() {
  const n = cgNBoxes_();
  const lido = cgLerOrdemBoxes_(parametro('CARGA_BOXES_ORDEM', '') || CG_BOXES_ORDEM_PADRAO, 99);
  const ordem = (lido || []).filter(function (x) { return x <= n; });
  if (ordem.length) return ordem;
  const tudo = [];
  for (let i = n; i >= 1; i--) tudo.push(i);
  return tudo;
}
/*
 * BOXES RESERVADOS PARA AS LOJAS (pedido da gerencia, 26/11): os boxes 1 e 2 sao das cargas da loja de Feira de
 * Santana e o 3, das da loja de Vitoria da Conquista. A carga que vem no relatorio com o BOX de uma loja e "da loja":
 * fica sozinha no box dela (sem registro, sem veiculo) e nao entra nos avisos de "pronta sem veiculo", "sem registro
 * no patio" nem "box diferente". Texto: "1-2 = Feira de Santana; 3 = Vitoria da Conquista" (ou "nenhum").
 * Devolve { box: nome } ou null se o texto nao serve.
 */
const CG_BOXES_LOJA_PADRAO = '1-2 = Feira de Santana; 3 = Vitória da Conquista';
function cgLerBoxesLoja_(texto, n) {
  const t = String(texto == null ? '' : texto).trim();
  if (/^(nenhum|nenhuma|-)$/i.test(t)) return {};
  const saida = {};
  const partes = t.split(/[;\n]+/).map(function (x) { return x.trim(); }).filter(Boolean);
  if (!partes.length) return null;
  for (let i = 0; i < partes.length; i++) {
    const m = /^([\d\s,–-]+?)\s*[=:]\s*(.+)$/.exec(partes[i]);
    if (!m) return null;
    const boxes = cgLerOrdemBoxes_(m[1], n);
    const nome = cgTexto_(m[2], 40).replace(/^loja\s+(d[aeo]s?\s+)?/i, '');
    if (!boxes || !nome) return null;
    for (let j = 0; j < boxes.length; j++) { if (saida[boxes[j]]) return null; saida[boxes[j]] = nome; }
  }
  return saida;
}
/* { 1: 'A', 2: 'A', 3: 'B' } -> "1-2 = A; 3 = B" (faixas seguidas juntas). */
function cgTextoBoxesLoja_(l) {
  const porNome = {}, ordem = [];
  Object.keys(l).map(Number).sort(function (a, b) { return a - b; }).forEach(function (b) {
    if (!porNome[l[b]]) { porNome[l[b]] = []; ordem.push(l[b]); }
    porNome[l[b]].push(b);
  });
  if (!ordem.length) return 'nenhum';
  return ordem.map(function (nome) {
    const faixas = [];
    porNome[nome].forEach(function (b) { const f = faixas[faixas.length - 1]; if (f && f[1] === b - 1) f[1] = b; else faixas.push([b, b]); });
    return faixas.map(function (f) { return f[0] === f[1] ? String(f[0]) : f[0] + '-' + f[1]; }).join(', ') + ' = ' + nome;
  }).join('; ');
}
function cgBoxesLoja_() {
  const n = cgNBoxes_();
  const lido = cgLerBoxesLoja_(parametro('CARGA_BOXES_LOJA', '') || CG_BOXES_LOJA_PADRAO, 99) || cgLerBoxesLoja_(CG_BOXES_LOJA_PADRAO, 99);
  const saida = {};
  Object.keys(lido).forEach(function (b) { if (Number(b) <= n) saida[b] = lido[b]; });
  return saida;
}
/* A lista de situacoes (parametro, uma por linha ou separadas por ;) mais as que os botoes usam. */
function cgSituacoesBox_() {
  const bruto = String(parametro('CARGA_SITUACOES_BOX', '') || '');
  const lista = bruto ? bruto.split(/[;\n]+/).map(function (x) { return cgTexto_(x, 40).toUpperCase(); }).filter(Boolean) : CG_SITUACOES_PADRAO.slice();
  ['JÁ NO BOX', 'CARREGANDO', 'CARRO NO PATIO', 'MARCOU E NAO VEIO'].forEach(function (x) {
    if (!lista.some(function (y) { return cgObsNorm_(y) === cgObsNorm_(x); })) lista.push(x);
  });
  return lista;
}
/* A situacao como esta na lista (sem diferenca de acento e maiuscula), ou '' se nao esta. */
function cgSituacaoDaLista_(texto, lista) {
  const t = cgObsNorm_(texto);
  if (!t) return '';
  return (lista || cgSituacoesBox_()).filter(function (x) { return cgObsNorm_(x) === t; })[0] || '';
}
/* "VUC 2700", "MEDIO - DEP", "3/4", "TOCO", "TRUCK", "BI-TRUCK", "CARRETA", "LEVE"... -> o tipo do desenho */
function cgTipoDoVeiculo_(texto) {
  const t = cgNorm_(texto);
  if (!t) return '';
  if (/CARRETA|SEMI ?REBOQUE|BITREM|RODOTREM|CAVALO/.test(t)) return 'CARRETA';
  if (/TRUCK|TRUCAD/.test(t)) return 'TRUCK';
  if (/TOCO/.test(t)) return 'TOCO';
  if (/\bVUC\b/.test(t)) return 'VUC';
  if (/3\/4|TRES QUARTOS|MEDIO/.test(t)) return 'MEDIO';
  if (/LEVE|UTILIT|VAN\b|FIORINO|PICK|SAVEIRO|KOMBI|STRADA|MONTANA|HR\b/.test(t)) return 'LEVE';
  return 'OUTRO';
}
/* O tipo so quando o texto diz qual (uma placa diz "OUTRO": ai vale o tipo do relatorio). */
function cgTipoConhecido_(texto) { const t = cgTipoDoVeiculo_(texto); return t === 'OUTRO' ? '' : t; }
/* "05:40" -> o ISO de hoje (ou de ontem, se a hora ainda nao chegou: o carro chegou de madrugada). */
function cgHoraParaIso_(hora, agoraIso) {
  const m = /^(\d{1,2})[:h](\d{2})$/.exec(String(hora || '').trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return '';
  const hh = ('0' + m[1]).slice(-2) + ':' + m[2];
  let dia = String(agoraIso).slice(0, 10);
  if (hh > String(agoraIso).slice(11, 16)) dia = cgDiaMais_(dia, -1);
  return dia + 'T' + hh + ':00';
}

function cgCarregamentos_() {
  return listar('CARGA_CARREGAMENTO').map(function (r) {
    return { id: r.ID, linha: r._linha, n: String(r.CARGA || ''), comp: String(r.COMPLEMENTO || ''), prio: String(r.PRIORIDADE || ''),
      box: Number(r.BOX) || 0, veiculo: String(r.VEICULO || ''), tipo: String(r.TIPO_VEICULO || ''), motorista: String(r.MOTORISTA || ''),
      situacao: String(r.SITUACAO || ''), situacaoCat: cgCategoriaObs_(r.SITUACAO), etapa: CG_ETAPAS.indexOf(String(r.ETAPA)) !== -1 ? String(r.ETAPA) : 'FILA',
      chegada: cgIso_(r.CHEGADA), noBox: cgIso_(r.NO_BOX_EM), previsao: String(r.PREVISAO || ''), carregadaEm: cgIso_(r.CARREGADA_EM), descricao: String(r.DESCRICAO || ''),
      carregadaPor: String(r.CARREGADA_POR || ''), obs: String(r.OBSERVACAO || ''), hist: cgJson_(r.HISTORICO, []) || [],
      por: String(r.ATUALIZADO_POR || ''), em: String(r.ATUALIZADO_EM || '') };
  }).filter(function (x) { return x.n; });
}
function cgBoxesGravados_() {
  const saida = {};
  listar('CARGA_BOXES').forEach(function (r) {
    const n = Number(r.NUMERO);
    if (n >= 1) saida[n] = { id: r.ID, linha: r._linha, estado: String(r.ESTADO) === 'BLOQUEADO' ? 'BLOQUEADO' : 'LIVRE', obs: String(r.OBSERVACAO || '') };
  });
  return saida;
}

/* Andamento de uma carga do PDF (para o box): % geral, % da separacao e da conferencia, gargalo. */
function cgAndamentoCarga_(c) {
  const e = cgEstadoCarga_(c);
  const lado = function (k) {
    let n = 0, soma = 0;
    Object.keys(c.s || {}).forEach(function (d) {
      const p = cgPartes_((c.s[d] || [])[k]);
      if (p.nada || p.vazia) return;
      n++; soma += p.x ? 1 : p.a / p.b;
    });
    return n ? Math.round(soma / n * 1000) / 10 : null;
  };
  return { n: c.n, nm: c.nm, h: c.h ? 1 : 0, bx: c.bx || '', v: c.v || '', estado: e.estado, pct: e.pct, sep: lado(0), conf: lado(1), gargalo: e.gargalo, gargaloPct: e.gargaloPct };
}

/*
 * PURA: o patio. carregamentos (cgCarregamentos_), boxes gravados, cargas do ultimo PDF, n de boxes,
 * boxes das lojas ({ box: nome }, cgBoxesLoja_) e agora -> { mapa, fila, carregadas, semRegistro, alertas, porCarga, lojas, ... }.
 * A carga da loja (o BOX dela no relatorio e um box de loja) sem registro no patio entra sozinha no box da loja
 * (item "virtual": sem id, sem veiculo); com registro, vale o registro. O tempo do veiculo encostado nao e mais
 * mostrado nem gera aviso (26/11): a CHEGADA e o NO_BOX_EM continuam gravados.
 */
function cgPatio_(carregamentos, gravados, cargas, nBoxes, lojas, agora) {
  lojas = lojas || {};
  const porN = {};
  cargas.forEach(function (c) { porN[c.n] = c; });
  const boxDoPdf = function (c) { return c ? Number(String(c.bx || '').replace(/\D+/g, '')) || 0 : 0; };
  const lojaDe = function (c) { const b = boxDoPdf(c); return b && lojas[b] ? lojas[b] : ''; };
  const minAgora = cgMin_(agora);
  const comAndamento = function (x) {
    const c = porN[x.n];
    const o = Object.assign({}, x, { pdf: c ? cgAndamentoCarga_(c) : null, loja: lojaDe(c) });
    delete o.linha;
    if (!o.tipo) o.tipo = cgTipoConhecido_(x.veiculo) || (c ? cgTipoConhecido_(c.v) : '') || 'OUTRO';
    return o;
  };
  const abertos = carregamentos.filter(function (x) { return x.etapa !== 'CARREGADA'; }).map(comAndamento);
  const carregadas = carregamentos.filter(function (x) { return x.etapa === 'CARREGADA' && x.carregadaEm && minAgora - cgMin_(x.carregadaEm) <= 24 * 60; })
    .map(comAndamento).sort(function (a, b) { return b.carregadaEm.localeCompare(a.carregadaEm); });
  const registradas = {};
  carregamentos.forEach(function (x) { if (x.etapa !== 'CARREGADA' || (x.carregadaEm && minAgora - cgMin_(x.carregadaEm) <= 48 * 60)) registradas[x.n] = x; });
  // as cargas da loja sem registro: no box da loja, como o relatorio diz
  const daLoja = cargas.filter(function (c) { return lojaDe(c) && !registradas[c.n] && boxDoPdf(c) <= nBoxes; }).map(function (c) {
    return { id: '', virtual: true, n: c.n, comp: '', prio: '', box: boxDoPdf(c), veiculo: '', tipo: '', motorista: '', situacao: '', situacaoCat: '',
      etapa: 'BOX', chegada: '', noBox: '', previsao: '', carregadaEm: '', descricao: '', carregadaPor: '', obs: '', hist: [], por: '', em: '', pdf: cgAndamentoCarga_(c), loja: lojaDe(c) };
  }).sort(function (a, b) { return a.n.localeCompare(b.n); });
  const mapa = [];
  for (let i = 1; i <= nBoxes; i++) {
    const g = gravados[i] || { estado: 'LIVRE', obs: '' };
    const itens = abertos.filter(function (x) { return x.box === i; }).concat(daLoja.filter(function (x) { return x.box === i; }));
    let estado = 'LIVRE';
    if (g.estado === 'BLOQUEADO') estado = 'BLOQUEADO';
    else if (itens.some(function (x) { return x.etapa === 'CARREGANDO'; })) estado = 'CARREGANDO';
    else if (itens.some(function (x) { return x.noBox; })) estado = 'OCUPADO';
    else if (itens.length) estado = 'RESERVADO';
    const noBox = itens.filter(function (x) { return x.noBox; }).map(function (x) { return x.noBox; }).sort()[0] || '';
    mapa.push({ numero: i, estado: estado, obs: g.obs, itens: itens, noBox: noBox, loja: lojas[i] || '' });
  }
  const fila = abertos.filter(function (x) { return !x.box || x.box > nBoxes; }).sort(function (a, b) {
    const ha = (a.pdf && a.pdf.h) || a.prio ? 1 : 0, hb = (b.pdf && b.pdf.h) || b.prio ? 1 : 0;
    return (hb - ha) || ((b.pdf ? b.pdf.pct : -1) - (a.pdf ? a.pdf.pct : -1)) || a.n.localeCompare(b.n);
  });
  const semRegistro = cargas.filter(function (c) { return !registradas[c.n] && !lojaDe(c); }).map(cgAndamentoCarga_)
    .sort(function (a, b) { return (b.h - a.h) || ((b.estado === 'pronta') - (a.estado === 'pronta')) || (b.pct - a.pct) || a.n.localeCompare(b.n); });
  const porCarga = {};
  abertos.concat(carregadas).concat(daLoja).forEach(function (x) {
    if (porCarga[x.n] && porCarga[x.n].etapa !== 'CARREGADA') return;
    porCarga[x.n] = { id: x.id, box: x.box, etapa: x.etapa, situacao: x.situacao, situacaoCat: x.situacaoCat, veiculo: x.veiculo, tipo: x.tipo,
      chegada: x.chegada, noBox: x.noBox, carregadaEm: x.carregadaEm, loja: x.loja || '', virtual: x.virtual ? 1 : 0,
      retirada: /^RETIRADA/.test(String(x.descricao || '')) ? 1 : 0 };   // 14/12: carga da loja que o cliente retirou
  });
  // a loja de cada carga do relatorio (a tela marca "Loja" na lista, na sequencia e no box)
  const lojaPorCarga = {};
  cargas.forEach(function (c) { const l = lojaDe(c); if (l) lojaPorCarga[c.n] = l; });
  // alertas
  const alertas = [];
  abertos.forEach(function (x) {
    const p = x.pdf;
    if (x.noBox && p && p.estado !== 'pronta' && p.pct < 50) {
      alertas.push({ tipo: 'boxLonge', grav: 'atencao', box: x.box, carga: x.n, h: p.h,
        texto: 'Box ' + x.box + ': o veículo está encostado e a carga ' + x.n + ' está em ' + Math.round(p.pct) + '%' + (p.gargalo ? ' (gargalo: ' + cgNomeDep_(p.gargalo) + ')' : '') + '.' });
    }
    if (p && p.bx && x.box && Number(p.bx) !== x.box && !x.loja) {
      alertas.push({ tipo: 'boxDiferente', grav: 'atencao', box: x.box, carga: x.n, h: p.h, texto: 'Carga ' + x.n + ': box ' + p.bx + ' no relatório e ' + x.box + ' no pátio.' });
    }
    if (((p && p.h) || x.prio) && x.situacaoCat === 'risco') {
      alertas.push({ tipo: 'prioridadeRisco', grav: 'alerta', box: x.box, carga: x.n, h: p ? p.h : 0,
        texto: 'Carga ' + x.n + (p && p.h ? ' (24 h)' : ' (prioridade ' + x.prio + ')') + ': ' + x.situacao + '.' });
    }
    if (x.box && lojas[x.box] && !x.loja) {
      alertas.push({ tipo: 'boxDaLoja', grav: 'atencao', box: x.box, carga: x.n, h: p ? p.h : 0,
        texto: 'Box ' + x.box + ' é reservado para a Loja ' + lojas[x.box] + ': a carga ' + x.n + ' não é da loja.' });
    }
    if (!p && cargas.length) {
      alertas.push({ tipo: 'foraDoPdf', grav: 'info', box: x.box, carga: x.n, h: 0, texto: 'Carga ' + x.n + ' não está mais na situação de carga: já foi carregada?' });
    }
  });
  cargas.forEach(function (c) {
    const a = cgAndamentoCarga_(c);
    if (a.estado !== 'pronta' || lojaDe(c)) return;
    const x = porCarga[c.n];
    if (x && (x.etapa === 'CARREGADA' || x.etapa === 'CARREGANDO' || (x.box && x.noBox))) return;
    alertas.push({ tipo: 'prontaSemBox', grav: c.h ? 'alerta' : 'atencao', box: x ? x.box : 0, carga: c.n, h: c.h ? 1 : 0,
      texto: 'Carga ' + c.n + (c.h ? ' (24 h)' : '') + ' está pronta e não tem veículo no box' + (x && x.situacao ? ' — ' + x.situacao : (x ? '' : ' (nem registro no pátio)')) + '.' });
  });
  const peso = { alerta: 0, atencao: 1, info: 2 };
  alertas.sort(function (a, b) { return (peso[a.grav] - peso[b.grav]) || ((b.h || 0) - (a.h || 0)) || String(a.carga).localeCompare(String(b.carga)); });
  return { n: nBoxes, mapa: mapa, fila: fila, carregadas: carregadas.slice(0, 60), semRegistro: semRegistro.slice(0, 200),
    alertas: alertas.slice(0, 120), porCarga: porCarga, lojaPorCarga: lojaPorCarga,
    lojas: Object.keys(lojas).map(Number).sort(function (a, b) { return a - b; }).map(function (b) { return { box: b, nome: lojas[b] }; }),
    contagem: { livres: mapa.filter(function (b) { return b.estado === 'LIVRE' && !b.loja; }).length, // 12/12: box de loja vazio nao serve a rota
      reservados: mapa.filter(function (b) { return b.estado === 'RESERVADO' || (b.estado === 'LIVRE' && b.loja); }).length,
      ocupados: mapa.filter(function (b) { return b.estado === 'OCUPADO' || b.estado === 'CARREGANDO'; }).length,
      bloqueados: mapa.filter(function (b) { return b.estado === 'BLOQUEADO'; }).length, fila: fila.length, carregadasHoje: carregadas.length } };
}
function cgPatioDaTela_(cargas) {
  const lojas = cgBoxesLoja_();
  const p = cgPatio_(cgCarregamentos_(), cgBoxesGravados_(), cargas || [], cgNBoxes_(), lojas, cgAgoraIso_());
  p.lojasTexto = cgTextoBoxesLoja_(lojas);
  p.situacoes = cgSituacoesBox_();
  p.situacoesCat = p.situacoes.map(cgCategoriaObs_);
  p.ordem = cgOrdemBoxes_();
  p.ordemTexto = String(parametro('CARGA_BOXES_ORDEM', '') || CG_BOXES_ORDEM_PADRAO);
  p.tipos = CG_TIPOS_VEICULO;
  return p;
}
function cgCargasDoUltimo_() { const u = cgSnapshots_()[0]; return u ? cgCargasDe_(u) : []; }

/* O numero da carga: completo, ou o curto (3 digitos, como no quadro dos boxes) que so uma carga do PDF termina. */
function cgResolverCarga_(texto, cargas) {
  const num = String(texto || '').replace(/\D+/g, '');
  if (!num || num.length < 2) return { n: '', erro: 'Informe o número da carga.' };
  if (cargas.some(function (c) { return c.n === num; })) return { n: num };
  if (num.length <= 5) {
    const m = cargas.filter(function (c) { return c.n.length > num.length && c.n.slice(-num.length) === num; });
    if (m.length === 1) return { n: m[0].n, curto: num };
    if (m.length > 1) return { n: '', erro: '"' + num + '" pode ser ' + m.map(function (c) { return c.n; }).join(' ou ') + ': digite o número inteiro.', ambigua: m.map(function (c) { return c.n; }) };
    if (num.length < 4) return { n: '', erro: 'Nenhuma carga da situação de carga termina em ' + num + ': digite o número inteiro.' };
  }
  return /^\d{4,10}$/.test(num) ? { n: num, fora: true } : { n: '', erro: 'Número da carga inválido.' };
}
function cgHist_(x, quem, texto, agora) {
  const h = (x && x.hist ? x.hist.slice() : []);
  h.push([agora, quem, texto]);
  return JSON.stringify(h.slice(-40));
}

/*
 * CARREGAMENTO. params: { op, id, ... }
 *   salvar      { id?, carga, complemento, prioridade, box, veiculo, tipo, motorista, situacao, chegada (hh:mm), previsao (hh:mm), observacao }
 *   box         { id, box }        0 = de volta ao patio (fila)
 *   chegou      { id }             o veiculo chegou (no box, se ja tem box; senao, no patio)
 *   carregando  { id }             comecou a carregar (precisa de box)
 *   carregada   { id }             terminou: libera o box, fica no historico
 *   situacao    { id, situacao }
 *   reabrir     { id }             desfaz o "carregada"
 *   excluir     { id }
 */
function acaoCarregamentoCarga(usuario, params) {
  const p = params || {};
  const op = String(p.op || '');
  if (['salvar', 'box', 'chegou', 'carregando', 'carregada', 'retirada', 'situacao', 'reabrir', 'excluir'].indexOf(op) === -1) throw new Error('Operação desconhecida no carregamento.');
  const quem = usuario.email, nomeQuem = cgTexto_(usuario.nome || quem, 60);
  let recado = '', idFinal = String(p.id || '');
  // 28/11: as cargas do PDF (CARGA_SNAPSHOTS, fora do buffer) sao lidas ANTES da trava, da copia do cache: dentro
  // dela a leitura ia a planilha (5 idas ao Google) so para achar o numero completo da carga.
  const cargasPdf = op === 'salvar' || op === 'retirada' ? cgCargasDoUltimo_() : null;
  comTrava(function () {
    const agora = cgAgoraIso_();
    const todos = cgCarregamentos_();
    const nBoxes = cgNBoxes_(), gravados = cgBoxesGravados_();
    const atual = idFinal ? todos.filter(function (x) { return x.id === idFinal; })[0] : null;
    /*
     * 14/12 — RETIRADA PELO CLIENTE (carga da loja). { id } de um registro do patio, ou { carga } da carga da loja
     * que so existe no relatorio (sem registro): nasce ja CARREGADA, no box da loja, com a descricao de retirada.
     */
    if (op === 'retirada') {
      const desc = 'RETIRADA PELO CLIENTE NA LOJA';
      if (atual) {
        if (atual.etapa === 'CARREGADA') throw new Error('A carga ' + atual.n + ' já foi concluída.');
        gravar({ ETAPA: 'CARREGADA', CARREGADA_EM: agora, CARREGADA_POR: quem, DESCRICAO: desc }, 'retirada pelo cliente na loja' + (atual.box ? ' (box ' + atual.box + ' liberado)' : ''));
        recado = 'Carga ' + atual.n + ' retirada pelo cliente: concluída.';
        return;
      }
      const res = cgResolverCarga_(p.carga, cargasPdf);
      if (!res.n) throw new Error(res.erro);
      const aberta = todos.filter(function (x) { return x.n === res.n && x.etapa !== 'CARREGADA'; })[0];
      if (aberta) throw new Error('A carga ' + res.n + ' já está no pátio: use o botão dela.');
      const c = cargasPdf.filter(function (x) { return x.n === res.n; })[0];
      const box = Number(String((c && c.bx) || '').replace(/\D+/g, '')) || 0;
      idFinal = inserir('CARGA_CARREGAMENTO', { CARGA: res.n, BOX: box && box <= nBoxes ? String(box) : '', ETAPA: 'CARREGADA', CARREGADA_EM: agora, CARREGADA_POR: quem,
        DESCRICAO: desc, HISTORICO: cgHist_(null, nomeQuem, 'retirada pelo cliente na loja', agora) }, quem);
      recado = 'Carga ' + res.n + ' retirada pelo cliente: concluída.';
      return;
    }
    if (op !== 'salvar' && !atual) throw new Error('Este carregamento não existe mais. Atualize a tela.');
    const conferirBox = function (b) {
      if (!b) return 0;
      if (!(b >= 1 && b <= nBoxes && Math.floor(b) === b)) throw new Error('Box de 1 a ' + nBoxes + '.');
      if (gravados[b] && gravados[b].estado === 'BLOQUEADO') throw new Error('O box ' + b + ' está bloqueado' + (gravados[b].obs ? ' (' + gravados[b].obs + ')' : '') + '.');
      return b;
    };
    const gravar = function (campos, texto) {
      campos.HISTORICO = cgHist_(atual, nomeQuem, texto, agora);
      atualizar('CARGA_CARREGAMENTO', atual.id, campos, quem);
    };
    if (op === 'salvar') {
      const r = cgAplicarLinha_(atual, p, { todos: todos, cargas: cargasPdf, conferirBox: conferirBox, agora: agora, quem: quem, nomeQuem: nomeQuem }, false);
      idFinal = r.id; recado = r.recado;
      return;
    }
    if (op === 'box') {
      const box = conferirBox(Number(p.box) || 0);
      if (atual.etapa === 'CARREGADA') throw new Error('A carga ' + atual.n + ' já foi carregada.');
      if (box === atual.box) return;
      const campos = { BOX: box ? String(box) : '' };
      if (!box) { campos.ETAPA = 'FILA'; campos.NO_BOX_EM = ''; }
      else { if (atual.etapa === 'FILA') campos.ETAPA = 'BOX'; campos.NO_BOX_EM = atual.chegada ? agora : ''; }
      gravar(campos, box ? 'box ' + box : 'voltou ao pátio');
      recado = 'Carga ' + atual.n + (box ? ' no box ' + box : ' de volta ao pátio') + '.';
    } else if (op === 'chegou') {
      const campos = {};
      if (!atual.chegada) campos.CHEGADA = agora;
      if (atual.box && !atual.noBox) campos.NO_BOX_EM = agora;
      campos.SITUACAO = cgSituacaoDaLista_(atual.box ? 'JÁ NO BOX' : 'CARRO NO PATIO') || (atual.box ? 'JÁ NO BOX' : 'CARRO NO PATIO');
      gravar(campos, 'chegou' + (atual.box ? ' (box ' + atual.box + ')' : ' (pátio)'));
      recado = 'Veículo da carga ' + atual.n + ' chegou' + (atual.box ? ' ao box ' + atual.box : ' (no pátio)') + ' às ' + agora.slice(11, 16) + '.';
    } else if (op === 'carregando') {
      if (!atual.box) throw new Error('Ponha a carga ' + atual.n + ' num box antes de carregar.');
      gravar({ ETAPA: 'CARREGANDO', SITUACAO: cgSituacaoDaLista_('CARREGANDO') || 'CARREGANDO', CHEGADA: atual.chegada || agora, NO_BOX_EM: atual.noBox || agora }, 'carregando');
      recado = 'Carga ' + atual.n + ' carregando no box ' + atual.box + '.';
    } else if (op === 'carregada') {
      if (atual.etapa === 'CARREGADA') throw new Error('A carga ' + atual.n + ' já está carregada.');
      gravar({ ETAPA: 'CARREGADA', CARREGADA_EM: agora, CARREGADA_POR: quem }, 'carregada' + (atual.box ? ' (box ' + atual.box + ' liberado)' : ''));
      recado = 'Carga ' + atual.n + ' carregada' + (atual.box ? ': box ' + atual.box + ' liberado' : '') + '.';
    } else if (op === 'situacao') {
      const s = cgSituacaoDaLista_(p.situacao);
      if (p.situacao && !s) throw new Error('Situação fora da lista.');
      gravar({ SITUACAO: s }, s ? 'situação: ' + s : 'tirou a situação');
      recado = 'Carga ' + atual.n + ': ' + (s || 'sem situação') + '.';
    } else if (op === 'reabrir') {
      if (atual.etapa !== 'CARREGADA') throw new Error('A carga ' + atual.n + ' não está carregada.');
      if (todos.some(function (x) { return x.n === atual.n && x.etapa !== 'CARREGADA'; })) throw new Error('A carga ' + atual.n + ' já está aberta de novo no pátio.');
      const box = atual.box && !(gravados[atual.box] && gravados[atual.box].estado === 'BLOQUEADO') ? atual.box : 0;
      gravar({ ETAPA: box ? 'BOX' : 'FILA', BOX: box ? String(box) : '', CARREGADA_EM: '', CARREGADA_POR: '' }, 'reabriu');
      recado = 'Carga ' + atual.n + ' reaberta' + (box ? ' no box ' + box : ' no pátio') + '.';
    } else {
      excluir('CARGA_CARREGAMENTO', atual.id, quem);
      recado = 'Carga ' + atual.n + ' tirada do pátio.';
    }
  });
  esquecerLeituras();
  return { ok: true, id: idFinal, patio: cgPatioDaTela_(cgCargasDoUltimo_()), g: cgGeracao_(), recado: recado };
}

/*
 * UMA LINHA DO CARREGAMENTO (o formulario, a grade "Controle" e o colar da planilha passam por aqui).
 * p: { carga, complemento, prioridade, box, veiculo (o CARRO da planilha), tipo, descricao, motorista,
 *      situacao (a OBSERVACAO da planilha), previsao (o HORARIO CHEGADA), chegada (hh:mm, so no registro),
 *      carregada ('SIM' / 'NAO'), observacao }.
 * parcial = true (a grade): so os campos que vieram mudam. Sem `atual` e com a carga ja aberta no patio,
 * a linha aberta e que e atualizada (colar a mesma carga de novo nao duplica).
 */
function cgAplicarLinha_(atual, p, ctx, parcial) {
  const tem = function (k) { return !parcial || (p[k] !== undefined && p[k] !== null); };
  const cargas = ctx.cargas, todos = ctx.todos, agora = ctx.agora;
  let n = atual ? atual.n : '', res = {};
  if (!atual || (tem('carga') && String(p.carga || '').replace(/\D+/g, '') && String(p.carga).replace(/\D+/g, '') !== atual.n)) {
    res = cgResolverCarga_(p.carga, cargas);
    if (!res.n) throw new Error(res.erro);
    n = res.n;
    const aberta = todos.filter(function (x) { return x.n === n && x.etapa !== 'CARREGADA' && (!atual || x.id !== atual.id); })[0];
    if (aberta && !atual && parcial) atual = aberta;
    else if (aberta) throw new Error('A carga ' + n + ' já está ' + (aberta.box ? 'no box ' + aberta.box : 'no pátio') + '.');
  }
  const c = cargas.filter(function (x) { return x.n === n; })[0];
  const campos = {};
  if (n !== (atual ? atual.n : '')) campos.CARGA = n;
  if (tem('complemento')) campos.COMPLEMENTO = cgTexto_(p.complemento, 40);
  if (tem('prioridade')) campos.PRIORIDADE = cgTexto_(p.prioridade, 20);
  if (tem('veiculo')) campos.VEICULO = cgTexto_(p.veiculo, 30).toUpperCase();
  if (tem('motorista')) campos.MOTORISTA = cgTexto_(p.motorista, 80);
  if (tem('descricao')) campos.DESCRICAO = cgTexto_(p.descricao, 80).toUpperCase();
  if (!atual && !campos.DESCRICAO && c) campos.DESCRICAO = cgTexto_(c.nm, 80);
  if (tem('observacao')) campos.OBSERVACAO = cgTexto_(p.observacao, 300);
  if (tem('situacao')) {
    const s = p.situacao ? cgSituacaoDaLista_(p.situacao) : '';
    if (p.situacao && !s) throw new Error('Observação "' + cgTexto_(p.situacao, 40).toUpperCase() + '" não está na lista (Boxes › Cadastros › Observações).');
    campos.SITUACAO = s;
  }
  if (tem('tipo') && p.tipo) {
    const t = String(p.tipo).toUpperCase();
    if (CG_TIPOS_VEICULO.indexOf(t) === -1) throw new Error('Tipo de veículo desconhecido.');
    campos.TIPO_VEICULO = t;
  }
  if (!(atual && atual.tipo) && !campos.TIPO_VEICULO) campos.TIPO_VEICULO = cgTipoConhecido_(campos.VEICULO || (atual ? atual.veiculo : '')) || (c ? cgTipoConhecido_(c.v) : '') || '';
  if (tem('previsao')) {
    const prev = String(p.previsao || '').trim();
    if (prev && !/^([01]?\d|2[0-3])[:h][0-5]\d$/.test(prev)) throw new Error('Horário de chegada: escreva como 14:30.');
    campos.PREVISAO = prev ? prev.replace('h', ':').replace(/^(\d):/, '0$1:') : '';
  }
  let chegada = '';
  if (p.chegada) { chegada = cgHoraParaIso_(p.chegada, agora); if (!chegada) throw new Error('Chegada: escreva a hora como 05:40.'); }
  const boxAntes = atual ? atual.box : 0;
  let box = boxAntes;
  if (tem('box')) box = ctx.conferirBox(Number(String(p.box == null ? '' : p.box).replace(/\D+/g, '')) || 0);
  const etapaAntes = atual ? atual.etapa : '';
  let carregar = null;
  if (tem('carregada') && p.carregada !== '' && p.carregada != null) {
    carregar = /^(S|SIM|X|OK|TRUE|1)$/i.test(cgNorm_(p.carregada).replace(/[^A-Z0-9]+/g, '')) ? true : false;
  }
  const textos = [];
  if (atual) {
    if (box !== boxAntes) {
      campos.BOX = box ? String(box) : '';
      if (etapaAntes !== 'CARREGADA') {
        if (!box) { campos.ETAPA = 'FILA'; campos.NO_BOX_EM = ''; }
        else { if (etapaAntes === 'FILA') campos.ETAPA = 'BOX'; campos.NO_BOX_EM = atual.chegada ? agora : ''; }
      }
      textos.push(box ? 'box ' + box : 'voltou ao pátio');
    }
    if (chegada && !atual.chegada) { campos.CHEGADA = chegada; if (box && !atual.noBox) campos.NO_BOX_EM = chegada; }
  } else {
    campos.BOX = box ? String(box) : '';
    campos.ETAPA = box ? 'BOX' : 'FILA';
    if (chegada) { campos.CHEGADA = chegada; if (box) campos.NO_BOX_EM = chegada; }
  }
  if (carregar === true && etapaAntes !== 'CARREGADA') { campos.ETAPA = 'CARREGADA'; campos.CARREGADA_EM = agora; campos.CARREGADA_POR = ctx.quem; textos.push('carregada'); }
  if (carregar === false && etapaAntes === 'CARREGADA') { campos.ETAPA = box ? 'BOX' : 'FILA'; campos.CARREGADA_EM = ''; campos.CARREGADA_POR = ''; textos.push('reabriu'); }
  // como na planilha antiga (e no importar): OBSERVACAO "JA NO BOX" ou "CARREGANDO" com box = o veiculo esta no box
  const sitFinal = campos.SITUACAO !== undefined ? campos.SITUACAO : (atual ? atual.situacao : '');
  const boxFinal = campos.BOX !== undefined ? (Number(campos.BOX) || 0) : box;
  if ((campos.SITUACAO !== undefined || campos.BOX !== undefined) && boxFinal && (campos.ETAPA || etapaAntes) !== 'CARREGADA' &&
      ['JA NO BOX', 'CARREGANDO'].indexOf(cgObsNorm_(sitFinal)) !== -1) {
    if (!(atual && atual.chegada) && !campos.CHEGADA) campos.CHEGADA = agora;
    if (!(atual && atual.noBox) && !campos.NO_BOX_EM) campos.NO_BOX_EM = campos.CHEGADA || agora;
    if (cgObsNorm_(sitFinal) === 'CARREGANDO') campos.ETAPA = 'CARREGANDO';
  }
  if (campos.SITUACAO !== undefined && atual && campos.SITUACAO !== atual.situacao && campos.SITUACAO) textos.push(campos.SITUACAO);
  if (atual) {
    if (!Object.keys(campos).length) return { id: atual.id, recado: 'Carga ' + atual.n + ': nada mudou.' };
    campos.HISTORICO = cgHist_(atual, ctx.nomeQuem, 'editou' + (textos.length ? ' · ' + textos.join(' · ') : ''), agora);
    atualizar('CARGA_CARREGAMENTO', atual.id, campos, ctx.quem);
    return { id: atual.id, recado: 'Carga ' + n + ' atualizada.' };
  }
  campos.CARGA = n;
  campos.HISTORICO = cgHist_(null, ctx.nomeQuem, 'registrou' + (box ? ' no box ' + box : ' no pátio') + (textos.length ? ' · ' + textos.join(' · ') : ''), agora);
  const id = inserir('CARGA_CARREGAMENTO', campos, ctx.quem);
  todos.push({ id: id, n: n, etapa: campos.ETAPA, box: box });
  return { id: id, recado: 'Carga ' + n + (box ? ' no box ' + box : ' no pátio') + (res.curto ? ' (' + res.curto + ' = ' + n + ')' : '') + (res.fora ? ' — não está na situação de carga' : '') + '.' };
}

/*
 * A GRADE "CONTROLE" (as colunas da planilha antiga): varias linhas de uma vez — a edicao de uma celula,
 * o colar de varias linhas do Excel / Sheets, "trazer as cargas do relatorio". params: { linhas: [{ id?, ... }] }
 * (os campos do cgAplicarLinha_, so os que vierem). Cada linha da certo ou errado sozinha: devolve
 * resultados [{ ok, id, erro }].
 */
function acaoCarregamentoLoteCarga(usuario, params) {
  const linhas = (params && params.linhas) || [];
  if (!Array.isArray(linhas) || !linhas.length) throw new Error('Nenhuma linha.');
  if (linhas.length > 300) throw new Error('No máximo 300 linhas de uma vez.');
  const quem = usuario.email, nomeQuem = cgTexto_(usuario.nome || quem, 60);
  const resultados = [];
  const cargas = cgCargasDoUltimo_();      // 28/11: fora da trava (do cache), como no carregamentoCarga
  comTrava(function () {
    const agora = cgAgoraIso_(), todos = cgCarregamentos_();
    const nBoxes = cgNBoxes_(), gravados = cgBoxesGravados_();
    const conferirBox = function (b) {
      if (!b) return 0;
      if (!(b >= 1 && b <= nBoxes && Math.floor(b) === b)) throw new Error('Box de 1 a ' + nBoxes + '.');
      if (gravados[b] && gravados[b].estado === 'BLOQUEADO') throw new Error('O box ' + b + ' está bloqueado' + (gravados[b].obs ? ' (' + gravados[b].obs + ')' : '') + '.');
      return b;
    };
    const ctx = { todos: todos, cargas: cargas, conferirBox: conferirBox, agora: agora, quem: quem, nomeQuem: nomeQuem };
    linhas.forEach(function (l, i) {
      try {
        l = l || {};
        const atual = l.id ? todos.filter(function (x) { return x.id === String(l.id); })[0] : null;
        if (l.id && !atual) throw new Error('não existe mais');
        const r = cgAplicarLinha_(atual || null, l, ctx, true);
        resultados.push({ ok: true, id: r.id, linha: i + 1 });
      } catch (e) { resultados.push({ ok: false, linha: i + 1, erro: String(e.message || e) }); }
    });
  });
  esquecerLeituras();
  const ok = resultados.filter(function (r) { return r.ok; }).length, erros = resultados.length - ok;
  return { ok: true, resultados: resultados, patio: cgPatioDaTela_(cgCargasDoUltimo_()), g: cgGeracao_(),
    recado: (resultados.length === 1 ? (ok ? 'Salvo.' : 'Não salvou: ' + resultados[0].erro) : ok + (ok === 1 ? ' linha salva' : ' linhas salvas') + (erros ? ', ' + erros + ' com erro' : '') + '.') };
}

/* BLOQUEAR / LIBERAR UM BOX. params: { numero, estado: 'BLOQUEADO' | 'LIVRE', obs } */
function acaoBoxCarga(usuario, params) {
  const p = params || {};
  const n = cgNBoxes_(), numero = Number(p.numero);
  if (!(numero >= 1 && numero <= n && Math.floor(numero) === numero)) throw new Error('Box de 1 a ' + n + '.');
  const estado = String(p.estado || '').toUpperCase() === 'BLOQUEADO' ? 'BLOQUEADO' : 'LIVRE';
  const obs = cgTexto_(p.obs, 120);
  comTrava(function () {
    if (estado === 'BLOQUEADO' && cgCarregamentos_().some(function (x) { return x.box === numero && x.etapa !== 'CARREGADA'; })) {
      throw new Error('O box ' + numero + ' tem carga: tire as cargas dele (de volta ao pátio) antes de bloquear.');
    }
    const g = cgBoxesGravados_()[numero];
    const campos = { NUMERO: String(numero), ESTADO: estado, OBSERVACAO: estado === 'BLOQUEADO' ? obs : '' };
    if (g) atualizar('CARGA_BOXES', g.id, campos, usuario.email); else inserir('CARGA_BOXES', campos, usuario.email);
  });
  esquecerLeituras();
  return { ok: true, patio: cgPatioDaTela_(cgCargasDoUltimo_()), g: cgGeracao_(),
    recado: 'Box ' + numero + (estado === 'BLOQUEADO' ? ' bloqueado' + (obs ? ' (' + obs + ')' : '') : ' liberado') + '.' };
}

/*
 * IMPORTAR DA PLANILHA ANTIGA (uma vez, para comecar com o estado de hoje). params: { link }.
 * So LE a planilha (abas Controle e Situacao dos BOXs). Cada linha do Controle vira um carregamento
 * (a carga que ja esta aberta no GSL fica como esta; a CARREGADA = SIM nao entra); a carga que so
 * aparece no quadro dos boxes entra no box dela. Numero curto casa com a carga do PDF que termina nele.
 */
function acaoImportarBoxesCarga(usuario, params) {
  const link = String((params && params.link) || '').trim();
  const m = link.match(/\/d\/([\w-]{20,})/);
  const id = m ? m[1] : (/^[\w-]{20,}$/.test(link) ? link : '');
  if (!id) throw new Error('Cole o link da planilha antiga dos boxes (uma planilha do Google).');
  exigirPorta_();
  let lido;
  try { lido = cgLerPlanilhaBoxes_(id); }
  catch (e) { throw new Error('Não consegui abrir a planilha. A conta dona do GSL precisa ter acesso a ela (só leitura basta).'); }
  if (!lido.abas.controle && !lido.abas.situacao && !lido.abas.cadastro) throw new Error('A planilha "' + lido.fonte.nome + '" não tem a aba Controle (CARGA, BOX...), a Situação dos BOXs nem o Cadastro.');
  const quem = usuario.email, nomeQuem = cgTexto_(usuario.nome || quem, 60);
  let novos = 0, pulados = 0, cadNovos = 0;
  comTrava(function () {
    const agora = cgAgoraIso_();
    const cargas = cgCargasDoUltimo_(), nBoxes = cgNBoxes_();
    // a aba Cadastro: as observacoes dela se juntam a lista antes (as linhas do Controle usam a lista)
    const cad = lido.cadastro || { motoristas: [], destinos: [], horarios: [], situacoes: [] };
    let lista = cgSituacoesBox_();
    const mais = (cad.situacoes || []).filter(function (x, i, t) {
      return !lista.some(function (y) { return cgObsNorm_(y) === cgObsNorm_(x); }) && t.findIndex(function (y) { return cgObsNorm_(y) === cgObsNorm_(x); }) === i;
    });
    if (mais.length) { lista = lista.concat(mais); cgSalvarParametro_('CARGA_SITUACOES_BOX', lista.join('; '), quem); }
    const abertas = {};
    cgCarregamentos_().forEach(function (x) { if (x.etapa !== 'CARREGADA') abertas[x.n] = true; });
    const boxDoQuadro = {};
    (lido.boxes || []).forEach(function (b) { b.cargas.forEach(function (curto) { const r = cgResolverCarga_(curto, cargas); if (r.n) boxDoQuadro[r.n] = { box: b.numero, ocupado: b.estado === 'OCUPADO', veiculo: b.veiculo }; }); });
    const linhas = [];
    const novo = function (n, campos) {
      if (abertas[n]) { pulados++; return; }
      abertas[n] = true;
      linhas.push(campos); novos++;
    };
    (lido.controle || []).forEach(function (r) {
      if (r.carregadaSim) return;
      const res = cgResolverCarga_(r.carga, cargas);
      if (!res.n) { pulados++; return; }
      const q = boxDoQuadro[res.n];
      let box = Number(r.box) || (q ? q.box : 0);
      if (!(box >= 1 && box <= nBoxes)) box = 0;
      const situacao = cgSituacaoDaLista_(r.obs, lista);
      const noBox = box && ((q && q.ocupado) || ['JA NO BOX', 'CARREGANDO'].indexOf(cgObsNorm_(r.obs)) !== -1);
      const chegada = noBox ? (cgHoraParaIso_(cgHoraDaCelula_(r.chegada), agora) || agora) : '';
      const c = cargas.filter(function (x) { return x.n === res.n; })[0];
      novo(res.n, { CARGA: res.n, COMPLEMENTO: cgTexto_(r.complemento, 40), PRIORIDADE: cgTexto_(r.prioridade, 20), BOX: box ? String(box) : '',
        VEICULO: cgTexto_(r.carro, 30).toUpperCase(), TIPO_VEICULO: cgTipoConhecido_(r.carro) || (q ? cgTipoConhecido_(q.veiculo) : '') || (c ? cgTipoConhecido_(c.v) : ''),
        MOTORISTA: cgTexto_(r.motorista, 80), SITUACAO: situacao, DESCRICAO: cgTexto_(r.descricao, 80).toUpperCase() || (c ? cgTexto_(c.nm, 80) : ''),
        PREVISAO: cgHoraDaCelula_(r.chegada),
        ETAPA: cgObsNorm_(r.obs) === 'CARREGANDO' && box ? 'CARREGANDO' : (box ? 'BOX' : 'FILA'),
        CHEGADA: chegada, NO_BOX_EM: noBox ? chegada : '', OBSERVACAO: situacao ? '' : cgTexto_(r.obs, 300),
        HISTORICO: cgHist_(null, nomeQuem, 'importou da planilha antiga (linha ' + r.linha + ')', agora) });
    });
    Object.keys(boxDoQuadro).forEach(function (n) {
      const q = boxDoQuadro[n];
      if (!(q.box >= 1 && q.box <= nBoxes)) return;
      const c = cargas.filter(function (x) { return x.n === n; })[0];
      novo(n, { CARGA: n, BOX: String(q.box), VEICULO: /^\d{3,}$/.test(q.veiculo) ? q.veiculo : '', DESCRICAO: c ? cgTexto_(c.nm, 80) : '', TIPO_VEICULO: cgTipoConhecido_(q.veiculo) || (c ? cgTipoConhecido_(c.v) : ''), ETAPA: 'BOX',
        CHEGADA: q.ocupado ? agora : '', NO_BOX_EM: q.ocupado ? agora : '', SITUACAO: q.ocupado ? (cgSituacaoDaLista_('JÁ NO BOX', lista) || '') : '',
        HISTORICO: cgHist_(null, nomeQuem, 'importou do quadro dos boxes da planilha antiga', agora) });
    });
    if (linhas.length) inserirVarios('CARGA_CARREGAMENTO', linhas, quem);
    // a aba Cadastro: motoristas, destinos e horarios entram (o que ja existe fica)
    const tem = {};
    listar('CARGA_CADASTRO').forEach(function (r) { tem[String(r.TIPO) + '|' + cgNorm_(r.VALOR)] = true; });
    const novosCad = [];
    const add = function (tipo, campos) { const k = tipo + '|' + cgNorm_(campos.VALOR); if (!campos.VALOR || tem[k]) return; tem[k] = true; campos.TIPO = tipo; novosCad.push(campos); };
    cad.motoristas.forEach(function (x) { add('MOTORISTA', { VALOR: cgTexto_(x.nome, 80), CODIGO: x.codigo, PLACA: x.placa }); });
    cad.destinos.forEach(function (v) { add('DESTINO', { VALOR: cgTexto_(v, 80), CODIGO: '', PLACA: '' }); });
    cad.horarios.forEach(function (v) { add('HORARIO', { VALOR: v, CODIGO: '', PLACA: '' }); });
    if (novosCad.length) inserirVarios('CARGA_CADASTRO', novosCad, quem);
    cadNovos = novosCad.length;
  });
  esquecerLeituras();
  return { ok: true, patio: cgPatioDaTela_(cgCargasDoUltimo_()), g: cgGeracao_(),
    recado: novos + (novos === 1 ? ' carga importada' : ' cargas importadas') + ' da planilha "' + lido.fonte.nome + '"' + (pulados ? ' (' + pulados + ' já estavam no GSL ou sem número)' : '') +
      (cadNovos ? '; ' + cadNovos + ' itens no cadastro' : '') + '. A planilha não foi alterada.', cadastro: cgCadastro_() };
}

/* ---- planilha antiga dos boxes (so para Importar) ---- */
/* A planilha inteira (texto como aparece na tela), aba por aba. */
function cgLerPlanilhaBoxes_(id) {
  exigirPorta_();
  const ss = SpreadsheetApp.openById(id);
  const abas = ss.getSheets().slice(0, 12).map(function (aba) {
    const nl = Math.min(800, Math.max(1, aba.getLastRow())), nc = Math.min(60, aba.getMaxColumns(), Math.max(1, aba.getLastColumn()));
    return { nome: aba.getName(), valores: aba.getRange(1, 1, nl, nc).getDisplayValues() };
  });
  const lido = cgInterpretarBoxes_(abas);
  const cad = abas.filter(function (a) { return /^CADASTRO/.test(cgNorm_(a.nome)); })[0];
  lido.cadastro = cad ? cgInterpretarCadastro_(cad.valores) : null;
  lido.abas.cadastro = cad ? cad.nome : '';
  lido.fonte = { nome: ss.getName(), url: ss.getUrl() };
  return lido;
}

/*
 * PURA: as abas da planilha -> { controle: [...], boxes: [...], abas, avisos }. Tolerante: acha as abas e os
 * cabecalhos pelo nome (sem acento nem maiuscula) e a linha dos numeros dos boxes pelo conteudo.
 *   Controle: CARGA | COMPLEMENTO | PRIORIDADE | BOX | CARRO | DESCRICAO | MOTORISTA | CARREGADA? | OBSERVACAO | HORARIO CHEGADA
 *   Situacao dos BOXs: a linha com os numeros dos boxes (26 ... 1), embaixo "Livre"/"Ocupado", embaixo as
 *   cargas (numeros curtos separados por espaco) e, em cima, o veiculo de cada box.
 */
function cgInterpretarBoxes_(abas) {
  const nn = function (v) { return cgNorm_(v).replace(/[^A-Z0-9?]+/g, ' ').replace(/\s+/g, ' ').trim(); };
  const saida = { controle: [], boxes: [], abas: { controle: '', situacao: '' }, avisos: [] };
  const COLS = [
    ['carga', [/^CARGA$/, /^(N|NO|NRO|NUM|NUMERO) (DA )?CARGA$/, /^CARGAS?\b/]], ['complemento', [/^COMPLEMENTO/]], ['prioridade', [/^PRIORIDADE/]],
    ['box', [/^BOX$/, /^BOX\b/, /^DOCA/]], ['carro', [/^CARRO$/, /^VEICULO/, /^CARRO\b/, /^PLACA/]], ['descricao', [/^DESCRICAO/, /^DESCR/]],
    ['motorista', [/^MOTORISTA/]], ['carregada', [/^CARREGAD/]], ['obs', [/^OBSERVAC/, /^OBS\b/]], ['chegada', [/CHEGADA/, /^HORARIO/, /^HORA\b/]]
  ];
  const acharCabecalho = function (valores) {
    for (let l = 0; l < Math.min(15, valores.length); l++) {
      const linha = (valores[l] || []).map(nn);
      if (!linha.some(function (c) { return /\bCARGA/.test(c); }) || !linha.some(function (c) { return /^(BOX|DOCA)/.test(c); })) continue;
      const col = {}, usada = {};
      COLS.forEach(function (x) {
        x[1].some(function (re) {
          let j = -1;
          for (let i = 0; i < linha.length; i++) if (!usada[i] && re.test(linha[i])) { j = i; break; }
          if (j === -1) return false;
          col[x[0]] = j; usada[j] = true; return true;
        });
      });
      if (col.carga != null) return { linha: l, col: col };
    }
    return null;
  };
  const ehControle = function (a) { return /CONTROLE/.test(nn(a.nome)) ? 1 : 0; };
  const ordemControle = abas.slice().sort(function (a, b) { return ehControle(b) - ehControle(a); });
  let controle = null;
  ordemControle.some(function (aba) { const c = acharCabecalho(aba.valores || []); if (c) { controle = { aba: aba, cab: c }; return true; } return false; });
  if (controle) {
    saida.abas.controle = controle.aba.nome;
    const col = controle.cab.col;
    const v = function (linha, k) { return col[k] == null ? '' : String(linha[col[k]] == null ? '' : linha[col[k]]).replace(/\s+/g, ' ').trim(); };
    controle.aba.valores.slice(controle.cab.linha + 1).forEach(function (linha, i) {
      const numeros = v(linha, 'carga').split(/[^\d]+/).filter(function (x) { return x.length >= 2; });
      if (!numeros.length) return;
      const base = { complemento: v(linha, 'complemento'), prioridade: v(linha, 'prioridade'), box: v(linha, 'box').replace(/[^\d]+/g, ''),
        carro: v(linha, 'carro'), descricao: v(linha, 'descricao'), motorista: v(linha, 'motorista'), carregada: v(linha, 'carregada'),
        obs: v(linha, 'obs'), chegada: v(linha, 'chegada'), linha: controle.cab.linha + i + 2 };
      base.obsCat = cgCategoriaObs_(base.obs);
      base.carregadaSim = /^(S|SIM|OK|X|CARREGAD)\b/.test(nn(base.carregada));
      numeros.forEach(function (n) { saida.controle.push(Object.assign({ carga: n }, base)); });
    });
    ['box', 'obs'].forEach(function (k) { if (col[k] == null) saida.avisos.push('Aba "' + controle.aba.nome + '": não achei a coluna ' + (k === 'box' ? 'BOX' : 'OBSERVAÇÃO') + '.'); });
  } else saida.avisos.push('Não achei a aba "Controle" (cabeçalho com CARGA e BOX).');

  // Situacao dos boxes: a linha com mais numeros de box, a de Livre/Ocupado logo abaixo e as cargas embaixo dela.
  const ehBox = function (t) { return /^\d{1,2}$/.test(t) && +t >= 1 && +t <= 99; };
  const pesoSit = function (x) { const t = nn(x.nome); return (/SITUAC/.test(t) ? 2 : 0) + (/BOX/.test(t) ? 1 : 0); };
  const candidatas = abas.filter(function (a) { return !controle || a !== controle.aba; }).sort(function (a, b) { return pesoSit(b) - pesoSit(a); });
  let achou = null;
  candidatas.some(function (aba) {
    const val = aba.valores || [];
    let melhor = -1, nMelhor = 0;
    for (let l = 0; l < Math.min(40, val.length); l++) {
      const n = (val[l] || []).filter(function (c) { return ehBox(String(c).trim()); }).length;
      if (n > nMelhor) { nMelhor = n; melhor = l; }
    }
    if (nMelhor < 3) return false;
    achou = { aba: aba, linha: melhor };
    return true;
  });
  if (achou) {
    const val = achou.aba.valores, L = achou.linha;
    saida.abas.situacao = achou.aba.nome;
    let lStatus = -1, nStatus = 0;
    for (let l = L + 1; l <= Math.min(val.length - 1, L + 3); l++) {
      const n = (val[l] || []).filter(function (c) { return /^(LIVRE|OCUPAD)/.test(nn(c)); }).length;
      if (n > nStatus) { nStatus = n; lStatus = l; }
    }
    if (lStatus === -1) saida.avisos.push('Aba "' + achou.aba.nome + '": não achei a linha com Livre/Ocupado embaixo dos números dos boxes.');
    const lCargas = lStatus === -1 ? L + 1 : lStatus + 1;
    const vistos = {};
    (val[L] || []).forEach(function (c, j) {
      const t = String(c).trim();
      if (!ehBox(t) || vistos[t]) return;
      vistos[t] = true;
      const st = lStatus === -1 ? '' : nn((val[lStatus] || [])[j]);
      const cargasTxt = lCargas < val.length ? String((val[lCargas] || [])[j] || '') : '';
      saida.boxes.push({ numero: +t, estado: /^OCUPAD/.test(st) ? 'OCUPADO' : (/^LIVRE/.test(st) ? 'LIVRE' : ''),
        veiculo: L > 0 ? String((val[L - 1] || [])[j] || '').replace(/\s+/g, ' ').trim() : '',
        cargas: cargasTxt.split(/[^\d]+/).filter(function (x) { return x.length >= 2; }) });
    });
  } else saida.avisos.push('Não achei a aba "Situação dos BOXs" (a linha com os números dos boxes).');
  return saida;
}

/* ------------------------------------------------------------------ */
/* PASSAGEM DE TURNO (CARGA_PASSAGEM)                                  */
/* ------------------------------------------------------------------ */

/* O retrato para quem entra: cargas abertas (24 h primeiro) e o gargalo de cada, alocacao, manutencao, faltas. */
function cgResumoPassagem_(cargas, equipe, equipamentos, faltas) {
  const abertas = cargas.map(function (c) { const e = cgEstadoCarga_(c); return { n: c.n, nm: c.nm, h: c.h ? 1 : 0, bx: c.bx || '', pct: e.pct, estado: e.estado, gargalo: e.gargalo, gargaloPct: e.gargaloPct }; })
    .filter(function (x) { return x.estado === 'andamento' || x.estado === 'naoIniciada'; })
    .sort(function (a, b) { return (b.h - a.h) || (a.pct - b.pct) || String(a.n).localeCompare(String(b.n)); });
  const alocacao = {};
  CG_DEPOSITOS.forEach(function (d) { alocacao[d.id] = { sep: 0, conf: 0 }; });
  equipe.forEach(function (p) { const x = alocacao[p.dep]; if (x) x[p.papel === 'CONFERENTE' ? 'conf' : 'sep']++; });
  const consumo = cgConsumoEquip_(equipe, equipamentos);
  return {
    abertas: abertas.length, h24: abertas.filter(function (x) { return x.h; }).length, cargas: abertas.slice(0, 20),
    alocacao: alocacao, pessoas: equipe.length,
    manutencao: equipamentos.filter(function (e) { return e.estado === 'MANUTENCAO'; }).map(function (e) { return { tipo: e.tipo, numero: e.numero, obs: e.obs || '' }; }),
    faltam: { PALETEIRA: consumo.PALETEIRA.falta, CHECKOUT_MIUDEZA: consumo.CHECKOUT_MIUDEZA.falta, CHECKOUT_NOBRE: consumo.CHECKOUT_NOBRE.falta },
    faltas: faltas.map(function (f) { return { nome: f.nome, equipe: f.equipe }; })
  };
}
function cgPassagens_() {
  return listar('CARGA_PASSAGEM').map(function (r) {
    return { id: r.ID, data: String(r.DATA || ''), sai: String(r.TURNO_SAI || ''), entra: String(r.TURNO_ENTRA || ''), resumo: cgJson_(r.RESUMO, null),
      confirmadoPor: String(r.CONFIRMADO_POR || ''), confirmadoNome: String(r.CONFIRMADO_NOME || ''), confirmadoEm: String(r.CONFIRMADO_EM || ''),
      cientePor: String(r.CIENTE_POR || ''), cienteNome: String(r.CIENTE_NOME || ''), cienteEm: String(r.CIENTE_EM || ''), obs: String(r.OBSERVACAO || '') };
  }).sort(function (a, b) { return (b.confirmadoEm || '').localeCompare(a.confirmadoEm || ''); }).slice(0, 12);
}
/*
 * PASSAGEM. params: { op: 'confirmar' | 'ciente', sai, entra, obs }.
 *   confirmar  quem sai grava o retrato de agora (de novo = substitui, e o "ciente" volta a faltar)
 *   ciente     quem entra marca que leu. DATA = o dia do turno que entra.
 */
function acaoPassagemCarga(usuario, params) {
  const p = params || {};
  const op = String(p.op || '');
  const sai = String(p.sai || '').toUpperCase(), entra = String(p.entra || '').toUpperCase();
  if (['A', 'B', 'C'].indexOf(sai) === -1 || ['A', 'B', 'C'].indexOf(entra) === -1 || sai === entra) throw new Error('Diga o turno que sai e o que entra (A, B ou C).');
  if (op !== 'confirmar' && op !== 'ciente') throw new Error('Operação desconhecida na passagem de turno.');
  const quem = usuario.email, nome = cgTexto_(usuario.nome || quem, 80);
  let recado = '';
  comTrava(function () {
    const turnos = cgTurnos_(), agora = cgAgoraIso_();
    const data = cgDiaDoTurno_(entra, agora, turnos);
    const linha = listar('CARGA_PASSAGEM').filter(function (r) { return String(r.DATA) === data && String(r.TURNO_SAI) === sai && String(r.TURNO_ENTRA) === entra; })[0];
    if (op === 'confirmar') {
      const ult = cgSnapshots_()[0];
      const resumo = cgResumoPassagem_(ult ? cgCargasDe_(ult) : [], cgEquipe_(), cgEquipamentos_(), cgFaltas_(turnos, agora));
      resumo.emitido = ult ? cgIso_(ult.EMITIDO_EM) : '';
      const campos = { DATA: data, TURNO_SAI: sai, TURNO_ENTRA: entra, RESUMO: JSON.stringify(resumo), CONFIRMADO_POR: quem, CONFIRMADO_NOME: nome,
        CONFIRMADO_EM: agora, CIENTE_POR: '', CIENTE_NOME: '', CIENTE_EM: '', OBSERVACAO: cgTexto_(p.obs, 400) };
      if (linha) atualizar('CARGA_PASSAGEM', linha.ID, campos, quem); else inserir('CARGA_PASSAGEM', campos, quem);
      recado = 'Passagem do turno ' + sai + ' para o ' + entra + ' confirmada. Falta o turno ' + entra + ' marcar "Ciente".';
    } else {
      if (!linha) throw new Error('O turno ' + sai + ' ainda não confirmou a passagem para o ' + entra + '.');
      if (linha.CIENTE_EM) throw new Error('Já está ciente: ' + (linha.CIENTE_NOME || linha.CIENTE_POR) + ' às ' + String(linha.CIENTE_EM).slice(11, 16) + '.');
      atualizar('CARGA_PASSAGEM', linha.ID, { CIENTE_POR: quem, CIENTE_NOME: nome, CIENTE_EM: agora }, quem);
      recado = 'Ciente da passagem do turno ' + sai + ' para o ' + entra + '.';
    }
  });
  esquecerLeituras();
  return { ok: true, passagens: cgPassagens_(), g: cgGeracao_(), recado: recado };
}

/* ================================================================== */
/* FASE 3 (8.16): ESCALA 5x2, ALOCACAO AUTOMATICA E CADASTROS DO PATIO */
/* ================================================================== */

/*
 * A ESCALA 5x2 (o modelo da gerencia, 25/11):
 *   Turno A: subturnos A1 (folga domingo e segunda) e A2 (folga domingo e terca); no sabado A1 + A2.
 *            O Recebimento do Turno A (funcoes "Rec. mercadoria" e "Descarregador") e horario ADM, de
 *            segunda a sexta, sem divisao.
 *   Turno B: segunda a sexta (folga sabado e domingo), sem subturno.
 *   Turno C: C1 (folga domingo e segunda) e C2 (folga domingo e terca); de quarta a sabado C1 + C2. O C que
 *            comeca as 23:00 do dia D e do dia D (passa da meia-noite).
 *   ADM (equipe ADM do Quadro): segunda a sexta, no horario ADM (parametro CARGA_TURNO_ADM).
 * Quem e A ou C sem subturno marcado conta como "subturno a definir": trabalha de segunda a sabado
 * (a tela pede para marcar). Os dias: 0 = domingo ... 6 = sabado.
 */
const CG_DIAS_5X2 = { A1: [2, 3, 4, 5, 6], A2: [1, 3, 4, 5, 6], A: [1, 2, 3, 4, 5, 6], C1: [2, 3, 4, 5, 6], C2: [1, 3, 4, 5, 6], C: [1, 2, 3, 4, 5, 6],
  B: [1, 2, 3, 4, 5], ADM: [1, 2, 3, 4, 5] };
const CG_SUBTURNOS = { A: ['A1', 'A2'], C: ['C1', 'C2'] };
const CG_ADM_PADRAO = '08:00-17:48';

function cgDiaDaSemana_(dia) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dia || '')); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay() : -1; }
function cgHorarioAdm_() {
  const h = cgHorarioTurno_(parametro('CARGA_TURNO_ADM', '')) || cgHorarioTurno_(CG_ADM_PADRAO);
  return { id: 'ADM', nome: 'ADM', ini: h.ini, fim: h.fim, cruza: h.fim < h.ini, texto: cgHoraTexto_(h.ini) + '–' + cgHoraTexto_(h.fim) };
}
/* Recebimento do Turno A (horario ADM): "Rec. mercadoria", "Recebimento de mercadoria", "Descarregador". */
function cgEhRecebimento_(funcao) {
  const k = cgNorm_(funcao).replace(/[^A-Z0-9]+/g, ' ').trim();
  return /^DESCARREGADOR\b/.test(k) || /^REC(EBIMENTO)?\s+(DE\s+)?MERCADORIA/.test(k);
}
/*
 * O REGIME de uma pessoa: { turno: A|B|C|ADM|'', grade: A1|A2|A|B|C1|C2|C|ADM|'', sub, adm, aDefinir }.
 * grade e a chave de CG_DIAS_5X2; turno ADM usa o horario ADM.
 */
function cgRegime_(pessoa, subturnos) {
  const t = cgTurnoDaEquipe_(pessoa.equipe);
  const sub = String((subturnos || {})[pessoa.k] || '');
  if (t === 'ADM') return { turno: 'ADM', grade: 'ADM', sub: '', adm: true };
  if (t === 'A' && cgEhRecebimento_(pessoa.funcao)) return { turno: 'ADM', grade: 'ADM', sub: '', adm: true, recebimento: true };
  if (t === 'B') return { turno: 'B', grade: 'B', sub: '' };
  if (t === 'A' || t === 'C') {
    const ok = CG_SUBTURNOS[t].indexOf(sub) !== -1;
    return { turno: t, grade: ok ? sub : t, sub: ok ? sub : '', aDefinir: !ok };
  }
  return { turno: '', grade: '', sub: '' };
}
function cgTrabalhaNoDia_(regime, dia) { const d = cgDiaDaSemana_(dia); return !!(CG_DIAS_5X2[regime.grade] && CG_DIAS_5X2[regime.grade].indexOf(d) !== -1); }
/* O horario do regime (A/B/C dos parametros, ou o ADM). */
function cgHorarioDoRegime_(regime, turnos, adm) { return regime.turno === 'ADM' ? adm : (turnos || []).filter(function (t) { return t.id === regime.turno; })[0] || null; }
/*
 * Como a pessoa esta AGORA: { estado: 'servico' | 'folga' | 'fora' | 'sem', dia } — servico: dentro do
 * horario e o dia (o do inicio do turno) e de trabalho; folga: dentro do horario, mas o dia e de folga
 * (ou fora do horario, com o turno de hoje de folga: folgaHoje); fora: fora do horario.
 */
function cgSituacaoNaEscala_(regime, agoraIso, turnos, adm) {
  const T = cgHorarioDoRegime_(regime, turnos, adm);
  if (!T) return { estado: 'sem', dia: '', folgaHoje: false };
  const min = cgMinDoDia_(agoraIso), hoje = String(agoraIso).slice(0, 10);
  const dia = T.cruza && min < T.fim ? cgDiaMais_(hoje, -1) : hoje;
  const trabalha = cgTrabalhaNoDia_(regime, dia);
  if (!cgNoTurno_(T, min)) return { estado: 'fora', dia: dia, folgaHoje: !trabalha };
  return { estado: trabalha ? 'servico' : 'folga', dia: dia, folgaHoje: !trabalha };
}

/*
 * FUNCAO DO QUADRO -> DEPOSITO E PAPEL (tolerante, sem acento): "Separador nobre" -> Nobre/SEPARADOR,
 * "Sep. grandeza I" -> Grandeza, "Sep. miudeza I" -> Miudeza, "Conf. nobre" -> Nobre/CONFERENTE,
 * "Conf. miudeza II" -> Miudeza, "Conf. grandeza II" -> Grandeza; "Nobre grandeza" -> Nobre Grandeza;
 * Blocado e Pesaveis do mesmo jeito. So "Separador" (sem deposito no nome) -> papel com deposito a definir.
 * Outra funcao (carregamento, aux. expedicao...) -> null: a pessoa pode ser alocada a mao em qualquer lugar.
 */
function cgZonaDaFuncao_(funcao) {
  const t = cgNorm_(funcao).replace(/[^A-Z0-9]+/g, ' ').trim();
  let papel = '';
  if (/(^| )CONF(ERENTE|ERENCIA)?( |$)/.test(t)) papel = 'CONFERENTE';
  else if (/(^| )SEP(ARADORA?|ARADORES|ARACAO)?( |$)/.test(t)) papel = 'SEPARADOR';
  if (!papel) return null;
  let dep = '';
  if (/NOBRE/.test(t) && /GRAND/.test(t)) dep = 'NOBRE_GRANDEZA';
  else if (/NOBRE/.test(t)) dep = 'NOBRE';
  else if (/GRAND/.test(t)) dep = 'GRANDEZA';
  else if (/MIUD/.test(t)) dep = 'MIUDEZA';
  else if (/BLOC/.test(t)) dep = 'BLOCADO';
  else if (/PESAV|PESAD/.test(t)) dep = 'PESAVEIS';
  return { dep: dep, papel: papel };
}

/* Os subturnos gravados: { chave da pessoa: 'A1' | 'A2' | 'C1' | 'C2' }. */
function cgSubturnos_() {
  const saida = {};
  listar('CARGA_PESSOAS').forEach(function (r) { const s = String(r.SUBTURNO || ''); if (r.PESSOA && /^[AC][12]$/.test(s)) saida[String(r.PESSOA)] = s; });
  return saida;
}

/*
 * MARCAR O SUBTURNO. params: { pessoas: [{ k, nome, equipe, funcao }], subturno: 'A1' | 'A2' | 'C1' | 'C2' | '' }.
 * Cada pessoa tem que ser do turno do subturno (A1/A2 so do Turno A, fora o Recebimento; C1/C2 so do C).
 */
function acaoSubturnoCarga(usuario, params) {
  const p = params || {};
  const sub = String(p.subturno || '').toUpperCase();
  if (sub && !/^[AC][12]$/.test(sub)) throw new Error('Subturno é A1, A2, C1 ou C2.');
  const pessoas = Array.isArray(p.pessoas) ? p.pessoas.slice(0, 400) : [];
  if (!pessoas.length) throw new Error('Escolha as pessoas.');
  const erros = [];
  pessoas.forEach(function (x) {
    if (!/^[CRN][\w#-]{1,80}$/.test(String(x && x.k || ''))) throw new Error('Pessoa inválida.');
    if (!sub) return;
    const r = cgRegime_({ k: x.k, equipe: x.equipe, funcao: x.funcao }, {});
    if (r.turno !== sub.charAt(0)) erros.push(cgTitulo_(x.nome || x.k) + (r.recebimento ? ' (Recebimento: horário ADM)' : ' (' + (r.turno ? 'Turno ' + r.turno : 'sem turno') + ')'));
  });
  if (erros.length) throw new Error(sub + ' é só do Turno ' + sub.charAt(0) + (sub.charAt(0) === 'A' ? ', fora o Recebimento' : '') + ': ' + erros.slice(0, 5).join(', ') + (erros.length > 5 ? '…' : '') + '.');
  const quem = usuario.email;
  comTrava(function () {
    const porK = {};
    listar('CARGA_PESSOAS').forEach(function (r) { porK[String(r.PESSOA)] = r; });
    const mudar = [], novas = [];
    pessoas.forEach(function (x) {
      const r = porK[x.k];
      if (r) { if (String(r.SUBTURNO || '') !== sub) mudar.push({ id: r.ID, linha: r._linha, campos: { SUBTURNO: sub, NOME: cgTexto_(x.nome, 80) } }); }
      else if (sub) novas.push({ PESSOA: x.k, NOME: cgTexto_(x.nome, 80), SUBTURNO: sub });
    });
    if (mudar.length) atualizarVarios('CARGA_PESSOAS', mudar, quem);
    if (novas.length) inserirVarios('CARGA_PESSOAS', novas, quem);
  });
  esquecerLeituras();
  return { ok: true, subturnos: cgSubturnos_(), g: cgGeracao_(),
    recado: pessoas.length + (pessoas.length === 1 ? ' pessoa' : ' pessoas') + (sub ? ' no ' + sub : ' sem subturno') + '.' };
}

/*
 * DISPONIBILIDADE (pura): separadores e conferentes por deposito — agora, nos proximos turnos e na semana.
 *   pessoas do Quadro, subturnos, faltas valendo, turnos, horario ADM, agora.
 * zona = 'DEP|PAPEL' (DEP vazio = funcao de separacao/conferencia sem deposito no nome).
 */
function cgDisponibilidade_(pessoas, subturnos, faltas, turnos, adm, agoraIso) {
  const faltou = {};
  (faltas || []).forEach(function (f) { faltou[f.k] = true; });
  const zonas = {}, mapa = {}, semana = {};
  const zona = function (z) { return zonas[z] = zonas[z] || { servico: 0, folga: 0, falta: 0, fora: 0, total: 0 }; };
  let aDefinir = 0;
  pessoas.forEach(function (p) {
    if (p.situacao && p.situacao !== 'ATIVO') return;
    const z = cgZonaDaFuncao_(p.funcao);
    const fk = cgNorm_(p.funcao) || '(sem função)';
    mapa[fk] = mapa[fk] || { funcao: p.funcao || '(sem função)', dep: z ? z.dep : '', papel: z ? z.papel : '', n: 0 };
    mapa[fk].n++;
    if (!z) return;
    const reg = cgRegime_(p, subturnos);
    if (reg.aDefinir) aDefinir++;
    const k = z.dep + '|' + z.papel;
    const x = zona(k);
    x.total++;
    const sit = cgSituacaoNaEscala_(reg, agoraIso, turnos, adm);
    if (sit.estado === 'servico') { if (faltou[p.k]) x.falta++; else x.servico++; }
    else if (sit.estado === 'folga') x.folga++;
    else x.fora++;
    const s = semana[k] = semana[k] || {};
    s[reg.grade || '-'] = (s[reg.grade || '-'] || 0) + 1;
  });
  // os proximos dois turnos a comecar (A, B ou C), com o dia e quantos trabalham
  const min = cgMinDoDia_(agoraIso), hoje = String(agoraIso).slice(0, 10);
  const proximos = [];
  for (let d = 0; d <= 1; d++) turnos.forEach(function (t) {
    const dia = cgDiaMais_(hoje, d), ate = d * 1440 + t.ini - min;
    if (ate > 0) proximos.push({ turno: t.id, dia: dia, inicio: dia + 'T' + cgHoraTexto_(t.ini), emMin: ate });
  });
  proximos.sort(function (a, b) { return a.emMin - b.emMin; });
  const prox = proximos.slice(0, 3).map(function (x) {
    const cont = {};
    pessoas.forEach(function (p) {
      if (p.situacao && p.situacao !== 'ATIVO') return;
      const z = cgZonaDaFuncao_(p.funcao);
      if (!z) return;
      const reg = cgRegime_(p, subturnos);
      if (reg.turno !== x.turno || !cgTrabalhaNoDia_(reg, x.dia)) return;
      const k = z.dep + '|' + z.papel;
      cont[k] = (cont[k] || 0) + 1;
    });
    x.zonas = cont; x.diaSemana = cgDiaDaSemana_(x.dia);
    return x;
  });
  return { zonas: zonas, proximos: prox, semana: semana, mapeamento: Object.keys(mapa).map(function (k) { return mapa[k]; }).sort(function (a, b) { return b.n - a.n; }), aDefinir: aDefinir };
}

/* ------------------------------------------------------------------ */
/* ALOCACAO AUTOMATICA NA ENTRADA DO TURNO (CARGA_ALOCACOES)           */
/* ------------------------------------------------------------------ */

/*
 * Regra da gerencia (26/11): quando um turno comeca, cada separador e conferente desse turno vai sozinho
 * para o deposito e o papel da funcao dele no Quadro (cgZonaDaFuncao_), menos quem esta de folga hoje (5x2)
 * ou marcado como falta. Quem ja esta alocado (a mao) fica onde esta; a funcao sem deposito no nome nao entra.
 * Separadores do Nobre (flowrack) vao para o andar com menos gente (sem rua).
 * Quando um turno termina (passou o fim dele), quem e desse turno sai da alocacao (o "Limpar alocacao do turno").
 * Uma vez por turno e dia: a linha de CARGA_ALOCACOES (TIPO ENTRADA ou SAIDA) e o registro, com quem mexeu;
 * "Desfazer" devolve (so quem continua onde a automatica pos). Roda na primeira abertura ou pergunta ao vivo
 * depois da hora (a copia de 2 min no cache evita reler a tabela a cada 12 s).
 */
const CG_AUTO_JANELA_SAIDA_MIN = 8 * 60;
function cgAutoChaves_(agoraIso, turnos) {
  const min = cgMinDoDia_(agoraIso), hoje = String(agoraIso).slice(0, 10);
  const saida = [];
  turnos.forEach(function (t) {
    if (cgNoTurno_(t, min)) saida.push({ tipo: 'ENTRADA', turno: t.id, dia: t.cruza && min < t.fim ? cgDiaMais_(hoje, -1) : hoje, t: t });
    else {
      // o fim mais recente deste turno: hoje (ou ontem), ha menos de 8 h
      const desdeFim = (min - t.fim + 1440) % 1440;
      if (desdeFim > 0 && desdeFim <= CG_AUTO_JANELA_SAIDA_MIN) {
        const diaFim = min >= t.fim ? hoje : cgDiaMais_(hoje, -1);
        saida.push({ tipo: 'SAIDA', turno: t.id, dia: t.cruza ? cgDiaMais_(diaFim, -1) : diaFim, t: t });
      }
    }
  });
  return saida;
}
function cgAlocacoesAuto_() {
  return listar('CARGA_ALOCACOES').map(function (r) {
    return { id: r.ID, tipo: String(r.TIPO || ''), turno: String(r.TURNO || ''), dia: String(r.DATA || ''), em: String(r.EM || ''), qtd: Number(r.QTD) || 0,
      pessoas: cgJson_(r.PESSOAS, []) || [], desfeitaEm: String(r.DESFEITA_EM || ''), desfeitaPor: String(r.DESFEITA_POR || ''), puladas: cgJson_(r.PULADAS, {}) || {} };
  });
}
/* Chamado pela tela e pela pergunta ao vivo: faz o que faltar (rapido quando nao falta nada). */
function cgAutoTurno_() {
  try { cgMigrarAndares_(); } catch (e) { registrarLog('sistema', 'ERRO', 'CARGA_EQUIPE', 'andares 1-4', String(e && e.message || e)); }
  try { cgFimDaHoraExtra_(); } catch (e) { registrarLog('sistema', 'ERRO', 'CARGA_EQUIPE', 'hora extra', String(e && e.message || e)); }
  try {
    const turnos = cgTurnos_(), agora = cgAgoraIso_();
    // 12/12: o ADM tambem tem saida (quem e do ADM saia nunca; so os turnos A, B e C tinham fim).
    const chaves = cgAutoChaves_(agora, turnos).concat(cgAutoChaves_(agora, [cgHorarioAdm_()]).filter(function (c) { return c.tipo === 'SAIDA'; }));
    if (!chaves.length) return false;
    const marca = chaveNoEspaco('cgauto|' + chaves.map(function (c) { return c.tipo + c.turno + c.dia; }).join(','));
    if (lerTextoCache(marca)) return false;
    const feitas = {};
    cgAlocacoesAuto_().forEach(function (a) { feitas[a.tipo + a.turno + a.dia] = true; });
    const falta = chaves.filter(function (c) { return !feitas[c.tipo + c.turno + c.dia]; });
    if (!falta.length) { gravarTextoCache(marca, '1', 120); return false; }
    let mexeu = false;
    comTrava(function () {
      const ja = {};
      cgAlocacoesAuto_().forEach(function (a) { ja[a.tipo + a.turno + a.dia] = true; });
      // a saida primeiro (libera quem saiu), depois a entrada
      falta.sort(function (a, b) { return (a.tipo === 'SAIDA' ? 0 : 1) - (b.tipo === 'SAIDA' ? 0 : 1); }).forEach(function (c) {
        if (ja[c.tipo + c.turno + c.dia]) return;
        if (c.tipo === 'SAIDA') cgSaidaAuto_(c, agora); else cgEntradaAuto_(c, agora, turnos);
        mexeu = true;
      });
    });
    if (mexeu) esquecerLeituras();
    gravarTextoCache(marca, '1', 120);
    return mexeu;
  } catch (e) { registrarLog('sistema', 'ERRO', 'CARGA_ALOCACOES', '', String(e && e.message || e)); return false; }
}
function cgEntradaAuto_(c, agora, turnos) {
  const q = cgPessoasDoQuadro_();
  // sem a lista do Quadro (fonte nao ligada, planilha fora do ar) nao registra: tenta de novo na proxima pergunta
  if (!(q.pessoas || []).length) return;
  const subturnos = cgSubturnos_(), adm = cgHorarioAdm_();
  const faltou = {};
  cgFaltas_(turnos, agora).forEach(function (f) { faltou[f.k] = true; });
  const alocadas = {};
  const equipe = listar('CARGA_EQUIPE');
  equipe.forEach(function (r) { alocadas[String(r.PESSOA)] = true; });
  const andares = [0, 0, 0, 0];      // 1o ao 4o
  equipe.forEach(function (r) { const a = Number(r.ANDAR); if (String(r.DEPOSITO) === 'NOBRE' && String(r.PAPEL) === 'SEPARADOR' && r.ANDAR !== '' && a >= 1 && a <= 4) andares[a - 1]++; });
  const novas = [], pessoas = [], puladas = { folga: 0, falta: 0, jaAlocada: 0, semDeposito: 0 };
  (q.pessoas || []).forEach(function (p) {
    if (p.situacao && p.situacao !== 'ATIVO') return;
    const z = cgZonaDaFuncao_(p.funcao);
    if (!z) return;
    const reg = cgRegime_(p, subturnos);
    if (reg.turno !== c.turno) return;
    if (!cgTrabalhaNoDia_(reg, c.dia)) { puladas.folga++; return; }
    if (faltou[p.k]) { puladas.falta++; return; }
    if (alocadas[p.k]) { puladas.jaAlocada++; return; }
    if (!z.dep) { puladas.semDeposito++; return; }
    let andar = '';
    if (z.dep === 'NOBRE' && z.papel === 'SEPARADOR') { const i = andares.indexOf(Math.min.apply(null, andares)); andares[i]++; andar = i + 1; }
    novas.push({ PESSOA: p.k, NOME: p.nome, FUNCAO: cgTexto_(p.funcao, 60), EQUIPE: cgTexto_(p.equipe, 30), DEPOSITO: z.dep, PAPEL: z.papel,
      ANDAR: andar === '' ? '' : String(andar), RUA: '', DESDE: agora });
    pessoas.push({ k: p.k, dep: z.dep, papel: z.papel });
    alocadas[p.k] = true;
  });
  if (novas.length) inserirVarios('CARGA_EQUIPE', novas, 'automatico');
  inserir('CARGA_ALOCACOES', { TIPO: 'ENTRADA', TURNO: c.turno, DATA: c.dia, EM: agora, QTD: String(novas.length), PESSOAS: JSON.stringify(pessoas),
    PULADAS: JSON.stringify(puladas) }, 'automatico');
}
/*
 * 12/12 (pedido: "quem eu coloco a mao fica la para sempre"): antes so saia quem tinha no Quadro o turno que
 * terminou (1°, 2° ou 3° TURNO). Quem foi posto a mao sem turno reconhecido (EQUIPE vazia, "4° TURNO",
 * texto livre) nunca saia, e o ADM nao tinha saida. Agora: sai quem e do turno que terminou e tambem quem
 * nao tem turno reconhecido e foi alocado antes do fim deste turno (vale o turno em que a pessoa foi posta).
 */
function cgFimDoTurnoIso_(c) {
  const t = c.t;
  if (!t) return '';
  return (t.cruza ? cgDiaMais_(c.dia, 1) : c.dia) + 'T' + cgHoraTexto_(t.fim) + ':00';
}
function cgSaidaAuto_(c, agora) {
  const fim = cgFimDoTurnoIso_(c) || agora;
  const sai = listar('CARGA_EQUIPE').filter(function (r) {
    // 12/12: quem esta de hora extra (HORA_EXTRA_ATE depois do fim deste turno) fica; sai sozinho na hora marcada.
    const he = cgIso_(r.HORA_EXTRA_ATE);
    if (he && he > fim) return false;
    const t = cgTurnoDaEquipe_(r.EQUIPE);
    if (t === 'A' || t === 'B' || t === 'C' || t === 'ADM') return t === c.turno;
    const desde = String(r.DESDE || '');
    return !desde || desde < fim;
  });
  const pessoas = sai.map(function (r) {
    return { k: String(r.PESSOA), nome: String(r.NOME || ''), funcao: String(r.FUNCAO || ''), equipe: String(r.EQUIPE || ''), dep: String(r.DEPOSITO || ''),
      papel: String(r.PAPEL || ''), andar: String(r.ANDAR == null ? '' : r.ANDAR), rua: String(r.RUA == null ? '' : r.RUA), desde: String(r.DESDE || '') };
  });
  if (sai.length) atualizarVarios('CARGA_EQUIPE', sai.map(function (r) { return { id: r.ID, linha: r._linha, campos: { EXCLUIDO: 'SIM' } }; }), 'automatico');
  inserir('CARGA_ALOCACOES', { TIPO: 'SAIDA', TURNO: c.turno, DATA: c.dia, EM: agora, QTD: String(sai.length), PESSOAS: JSON.stringify(pessoas), PULADAS: '{}' }, 'automatico');
}
/* DESFAZER UMA AUTOMATICA. params: { id }. Entrada: tira quem ainda esta onde ela pos; saida: devolve quem nao foi alocado de novo. */
function acaoDesfazerAutoCarga(usuario, params) {
  const id = String((params && params.id) || '');
  let n = 0, tipo = '';
  comTrava(function () {
    const a = cgAlocacoesAuto_().filter(function (x) { return x.id === id; })[0];
    if (!a) throw new Error('Esta alocação automática não existe mais. Atualize a tela.');
    if (a.desfeitaEm) throw new Error('Já foi desfeita por ' + a.desfeitaPor + '.');
    tipo = a.tipo;
    const equipe = listar('CARGA_EQUIPE');
    if (a.tipo === 'ENTRADA') {
      const pos = {};
      a.pessoas.forEach(function (p) { pos[p.k] = p; });
      const tirar = equipe.filter(function (r) { const p = pos[String(r.PESSOA)]; return p && String(r.DEPOSITO) === p.dep && String(r.PAPEL) === p.papel && String(r.DESDE) === a.em; });
      n = tirar.length;
      if (n) atualizarVarios('CARGA_EQUIPE', tirar.map(function (r) { return { id: r.ID, linha: r._linha, campos: { EXCLUIDO: 'SIM' } }; }), usuario.email);
    } else {
      const ja = {};
      equipe.forEach(function (r) { ja[String(r.PESSOA)] = true; });
      const voltar = a.pessoas.filter(function (p) { return !ja[p.k]; }).map(function (p) {
        return { PESSOA: p.k, NOME: p.nome, FUNCAO: p.funcao, EQUIPE: p.equipe, DEPOSITO: p.dep, PAPEL: p.papel, ANDAR: p.dep === 'NOBRE' && String(p.andar) === '0' ? '1' : p.andar, RUA: p.rua, DESDE: p.desde };
      });
      n = voltar.length;
      if (n) inserirVarios('CARGA_EQUIPE', voltar, usuario.email);
    }
    atualizar('CARGA_ALOCACOES', a.id, { DESFEITA_EM: cgAgoraIso_(), DESFEITA_POR: cgTexto_(usuario.nome || usuario.email, 80) }, usuario.email);
  });
  esquecerLeituras();
  return { ok: true, equipe: cgEquipe_(), automaticas: cgAutoDaTela_(cgAgoraIso_()), g: cgGeracao_(),
    recado: tipo === 'ENTRADA' ? n + (n === 1 ? ' pessoa voltou' : ' pessoas voltaram') + ' para os disponíveis.' : n + (n === 1 ? ' pessoa voltou' : ' pessoas voltaram') + ' para onde estava.' };
}
/* As automaticas de hoje e de ontem (a nota da tela). */
function cgAutoDaTela_(agoraIso) {
  const hoje = String(agoraIso).slice(0, 10), ontem = cgDiaMais_(hoje, -1);
  return cgAlocacoesAuto_().filter(function (a) { return (a.dia === hoje || a.dia === ontem) && (a.qtd || a.tipo === 'ENTRADA'); })
    .sort(function (a, b) { return b.em.localeCompare(a.em); }).slice(0, 6).map(function (a) { delete a.pessoas; return a; });
}

/*
 * ALOCAR VARIAS PESSOAS DE UMA VEZ (o botao "Alocar pela função", na tela). params: { itens: [{ pessoa, destino }] }.
 * Cada uma como o moverPessoaCarga (quem faltou nao entra); devolve quantas foram e as que nao foram.
 */
function acaoAlocarLoteCarga(usuario, params) {
  cgMigrarAndares_();
  const itens = (params && params.itens) || [];
  let feitas = 0;
  const erros = [];
  exigirPorta_();             // quem chama de fora e barrado antes de ver as mensagens abaixo
  comTrava(function () {
    if (!Array.isArray(itens) || !itens.length) throw new Error('Ninguém para alocar.');
    if (itens.length > 300) throw new Error('No máximo 300 pessoas de uma vez.');
    const agora = cgAgoraIso_(), turnos = cgTurnos_();
    const faltou = {};
    cgFaltas_(turnos, agora).forEach(function (f) { faltou[f.k] = true; });
    const vivas = {};
    listar('CARGA_EQUIPE').forEach(function (r) { vivas[String(r.PESSOA)] = r; });
    const novas = [];
    itens.forEach(function (it) {
      const pe = (it && it.pessoa) || {}, de = (it && it.destino) || {};
      const k = String(pe.k || '');
      if (!/^[CRN][\w#-]{1,80}$/.test(k) || !cgTexto_(pe.nome, 80)) { erros.push('pessoa inválida'); return; }
      const d = CG_DEPOSITOS.filter(function (x) { return x.id === String(de.dep); })[0];
      const papel = String(de.papel || '').toUpperCase();
      if (!d || CG_PAPEIS.indexOf(papel) === -1) { erros.push(cgTitulo_(pe.nome) + ': destino inválido'); return; }
      if (faltou[k]) { erros.push(cgTitulo_(pe.nome) + ': faltou'); return; }
      if (vivas[k]) { erros.push(cgTitulo_(pe.nome) + ': já alocado'); return; }
      let andar = '';
      if (d.andares && papel === 'SEPARADOR') { andar = Number(de.andar); if (!cgAndarValido_(d, andar)) { erros.push(cgTitulo_(pe.nome) + ': escolha o andar'); return; } }
      novas.push({ PESSOA: k, NOME: cgTexto_(pe.nome, 80), FUNCAO: cgTexto_(pe.funcao, 60), EQUIPE: cgTexto_(pe.equipe, 30), DEPOSITO: d.id, PAPEL: papel,
        ANDAR: andar === '' ? '' : String(andar), RUA: '', DESDE: agora });
      vivas[k] = true;
    });
    if (novas.length) inserirVarios('CARGA_EQUIPE', novas, usuario.email);
    feitas = novas.length;
  });
  esquecerLeituras();
  return { ok: true, equipe: cgEquipe_(), g: cgGeracao_(),
    recado: feitas + (feitas === 1 ? ' pessoa alocada' : ' pessoas alocadas') + (erros.length ? '; ' + erros.length + ' não: ' + erros.slice(0, 3).join(', ') + (erros.length > 3 ? '…' : '') : '') + '.' };
}

/* ------------------------------------------------------------------ */
/* CADASTROS DO PATIO (o que a aba "Cadastro" da planilha tinha)       */
/* ------------------------------------------------------------------ */

/*
 * CARGA_CADASTRO: TIPO MOTORISTA (CODIGO, VALOR = o nome, PLACA), DESTINO (VALOR = a rota, como
 * "FPI-D-URUCUI") e HORARIO (VALOR = hh:mm, os horarios de chegada da lista). As observacoes (situacoes)
 * ficam no parametro CARGA_SITUACOES_BOX. Os nomes de verdade so entram pela tela ou pelo Importar.
 */
const CG_CAD_TIPOS = ['MOTORISTA', 'DESTINO', 'HORARIO'];
function cgCadastro_() {
  const saida = { motoristas: [], destinos: [], horarios: [] };
  listar('CARGA_CADASTRO').forEach(function (r) {
    const t = String(r.TIPO || ''), v = String(r.VALOR || '');
    if (!v) return;
    if (t === 'MOTORISTA') saida.motoristas.push({ id: r.ID, codigo: String(r.CODIGO || ''), nome: v, placa: String(r.PLACA || '') });
    else if (t === 'DESTINO') saida.destinos.push({ id: r.ID, valor: v });
    else if (t === 'HORARIO') saida.horarios.push({ id: r.ID, valor: v });
  });
  saida.motoristas.sort(function (a, b) { return a.nome.localeCompare(b.nome); });
  saida.destinos.sort(function (a, b) { return a.valor.localeCompare(b.valor); });
  saida.horarios.sort(function (a, b) { return a.valor.localeCompare(b.valor); });
  return saida;
}
/* "144381 - NOME DO MOTORISTA (ABC1D23)" -> { codigo, nome, placa } */
function cgLerMotorista_(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const m = /^(\d{2,10})\s*[-–—]\s*(.+?)\s*(?:\(\s*([A-Za-z0-9-]{4,10})\s*\))?\s*$/.exec(t);
  if (m) return { codigo: m[1], nome: m[2].toUpperCase(), placa: (m[3] || '').toUpperCase() };
  const s = /^(.+?)\s*(?:\(\s*([A-Za-z0-9-]{4,10})\s*\))?\s*$/.exec(t);
  return { codigo: '', nome: s[1].toUpperCase(), placa: (s[2] || '').toUpperCase() };
}
/* "0,0208333" (a hora do Sheets) ou "00:30" -> "00:30" */
function cgHoraDaCelula_(v) {
  const t = String(v == null ? '' : v).trim();
  let m = /^(\d{1,2})[:h](\d{2})/.exec(t);
  if (m && +m[1] < 24 && +m[2] < 60) return ('0' + m[1]).slice(-2) + ':' + m[2];
  const f = Number(t.replace(',', '.'));
  if (t && isFinite(f) && f >= 0 && f < 1) { const min = Math.round(f * 1440) % 1440; return cgHoraTexto_(min); }
  return '';
}
/*
 * MEXER NOS CADASTROS. params: { op: 'salvar' | 'excluir' | 'situacoes', tipo, id, valor, codigo, placa, lista }.
 *   salvar     inclui ou troca um (motorista: codigo, nome, placa; destino ou horario: valor)
 *   excluir    tira um
 *   situacoes  a lista das observacoes inteira (o parametro CARGA_SITUACOES_BOX)
 */
function acaoCadastroCarga(usuario, params) {
  const p = params || {};
  const op = String(p.op || '');
  const quem = usuario.email;
  let recado = '';
  if (op === 'situacoes') {
    const lista = (Array.isArray(p.lista) ? p.lista : String(p.lista || '').split(/[;\n]+/)).map(function (x) { return cgTexto_(x, 40).toUpperCase(); }).filter(Boolean);
    if (!lista.length) throw new Error('A lista de observações não pode ficar vazia.');
    const unicas = lista.filter(function (x, i) { return lista.map(cgObsNorm_).indexOf(cgObsNorm_(x)) === i; });
    comTrava(function () { cgSalvarParametro_('CARGA_SITUACOES_BOX', unicas.join('; '), quem); });
    esquecerLeituras();
    return { ok: true, recado: unicas.length + ' observações na lista.', patio: cgPatioDaTela_(cgCargasDoUltimo_()), g: cgGeracao_(), invalidarTudo: true };
  }
  if (op === 'excluir') {
    const id = String(p.id || '');
    comTrava(function () {
      const r = listar('CARGA_CADASTRO').filter(function (x) { return String(x.ID) === id; })[0];
      if (!r) throw new Error('Este cadastro não existe mais.');
      excluir('CARGA_CADASTRO', id, quem);
      recado = cgTitulo_(String(r.VALOR)) + ' saiu do cadastro.';
    });
  } else if (op === 'salvar') {
    const tipo = String(p.tipo || '').toUpperCase();
    if (CG_CAD_TIPOS.indexOf(tipo) === -1) throw new Error('Cadastro desconhecido.');
    let campos;
    if (tipo === 'MOTORISTA') {
      const nome = cgTexto_(p.valor || p.nome, 80).toUpperCase();
      if (!nome) throw new Error('Informe o nome do motorista.');
      campos = { TIPO: tipo, VALOR: nome, CODIGO: cgTexto_(p.codigo, 12).replace(/\D+/g, ''), PLACA: cgTexto_(p.placa, 10).toUpperCase().replace(/[^A-Z0-9-]/g, '') };
    } else if (tipo === 'HORARIO') {
      const h = cgHoraDaCelula_(p.valor);
      if (!h) throw new Error('Horário: escreva como 05:30.');
      campos = { TIPO: tipo, VALOR: h, CODIGO: '', PLACA: '' };
    } else {
      const v = cgTexto_(p.valor, 80).toUpperCase();
      if (!v) throw new Error('Informe o destino.');
      campos = { TIPO: tipo, VALOR: v, CODIGO: '', PLACA: '' };
    }
    comTrava(function () {
      const todas = listar('CARGA_CADASTRO');
      const igual = todas.filter(function (x) { return String(x.TIPO) === tipo && cgNorm_(x.VALOR) === cgNorm_(campos.VALOR) && String(x.ID) !== String(p.id || ''); })[0];
      if (igual) throw new Error('"' + campos.VALOR + '" já está no cadastro.');
      if (p.id) {
        if (!todas.some(function (x) { return String(x.ID) === String(p.id); })) throw new Error('Este cadastro não existe mais.');
        atualizar('CARGA_CADASTRO', String(p.id), campos, quem);
      } else inserir('CARGA_CADASTRO', campos, quem);
    });
    recado = cgTitulo_(campos.VALOR) + ' no cadastro.';
  } else throw new Error('Operação desconhecida no cadastro.');
  esquecerLeituras();
  return { ok: true, cadastro: cgCadastro_(), g: cgGeracao_(), recado: recado };
}

/*
 * A ABA "CADASTRO" DA PLANILHA ANTIGA (pura): as colunas sao reconhecidas pelo conteudo — motoristas
 * ("codigo - nome (placa)"), horarios (hh:mm ou a fracao do dia do Sheets), observacoes (a lista conhecida)
 * e destinos (o resto do texto).
 */
function cgInterpretarCadastro_(valores) {
  const saida = { motoristas: [], destinos: [], horarios: [], situacoes: [] };
  if (!valores || !valores.length) return saida;
  const nCol = valores.reduce(function (m, l) { return Math.max(m, (l || []).length); }, 0);
  for (let j = 0; j < nCol; j++) {
    const col = valores.map(function (l) { return String((l || [])[j] == null ? '' : l[j]).trim(); }).filter(Boolean);
    if (!col.length) continue;
    const conta = function (f) { return col.filter(f).length / col.length; };
    if (conta(function (v) { return /^\d{2,10}\s*[-–—]\s*\S/.test(v); }) >= 0.6) {
      col.forEach(function (v) { const m = cgLerMotorista_(v); if (m && /^\d/.test(v)) saida.motoristas.push(m); });
    } else if (conta(function (v) { return !!cgHoraDaCelula_(v); }) >= 0.6) {
      col.forEach(function (v) { const h = cgHoraDaCelula_(v); if (h) saida.horarios.push(h); });
    } else if (conta(function (v) { const c = cgCategoriaObs_(v); return c && c !== 'outra'; }) >= 0.4) {
      col.forEach(function (v) { if (!/^OBSERVA/i.test(cgNorm_(v))) saida.situacoes.push(cgTexto_(v, 40).toUpperCase()); });
    } else if (conta(function (v) { return /[A-Za-z]/.test(v); }) >= 0.6) {
      col.forEach(function (v) { if (!/^(DESCRICAO|DESTINOS?|ROTAS?)$/.test(cgNorm_(v))) saida.destinos.push(cgTexto_(v, 80).toUpperCase()); });
    }
  }
  return saida;
}


/* ------------------------------------------------------------------ */
/* HORA EXTRA (12/12)                                                  */
/* ------------------------------------------------------------------ */

/*
 * Pedido: "a pessoa alocada sai quando termina o turno dela, a menos que esteja de hora extra; o sistema
 * pergunta antes do fim do turno quem vai ficar". A tela pergunta (faixa "O turno X termina as hh:mm");
 * quem e marcado ganha HORA_EXTRA_ATE e a saida automatica nao tira; na hora marcada sai sozinho.
 * params: { pessoas: [k...], ate: 'hh:mm' } (ate vazio = tira a hora extra dessas pessoas).
 */
const CG_HORA_EXTRA_MAX_H = 6;
function acaoHoraExtraCarga(usuario, params) {
  const p = params || {};
  const ks = (Array.isArray(p.pessoas) ? p.pessoas : []).map(String).filter(function (k) { return /^[CRN][\w#-]{1,80}$/.test(k); });
  if (!ks.length) throw new Error('Escolha quem vai ficar de hora extra.');
  const agora = cgAgoraIso_();
  let ate = '';
  const hh = String(p.ate || '').trim();
  if (hh) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hh);
    if (!m || +m[1] > 23 || +m[2] > 59) throw new Error('Hora inválida: use hh:mm (ex.: 18:30).');
    const minAgora = cgMinDoDia_(agora), minAte = +m[1] * 60 + +m[2];
    const dia = minAte <= minAgora ? cgDiaMais_(agora.slice(0, 10), 1) : agora.slice(0, 10);
    ate = dia + 'T' + ('0' + m[1]).slice(-2) + ':' + m[2] + ':00';
    if (cgMin_(ate) - cgMin_(agora) > CG_HORA_EXTRA_MAX_H * 60) throw new Error('Hora extra de no máximo ' + CG_HORA_EXTRA_MAX_H + ' horas a partir de agora.');
  }
  let n = 0;
  comTrava(function () {
    const linhas = listar('CARGA_EQUIPE').filter(function (r) { return ks.indexOf(String(r.PESSOA)) !== -1; });
    n = linhas.length;
    if (n) atualizarVarios('CARGA_EQUIPE', linhas.map(function (r) { return { id: r.ID, linha: r._linha, campos: { HORA_EXTRA_ATE: ate } }; }), usuario.email);
  });
  esquecerLeituras();
  if (!n) throw new Error('Essas pessoas não estão mais alocadas.');
  return { ok: true, equipe: cgEquipe_(), g: cgGeracao_(),
    recado: ate ? n + (n === 1 ? ' pessoa fica' : ' pessoas ficam') + ' de hora extra até ' + ate.slice(11, 16) + '.' : 'Hora extra desfeita para ' + n + (n === 1 ? ' pessoa' : ' pessoas') + '.' };
}
/* Quem estava de hora extra e passou da hora: volta para os disponiveis (rapido: olha a cada 2 min). */
function cgFimDaHoraExtra_() {
  const marca = chaveNoEspaco('cghe');
  if (lerTextoCache(marca)) return false;
  gravarTextoCache(marca, '1', 120);
  const agora = cgAgoraIso_();
  const vencidas = listar('CARGA_EQUIPE').filter(function (r) { const he = cgIso_(r.HORA_EXTRA_ATE); return he && he <= agora; });
  if (!vencidas.length) return false;
  comTrava(function () {
    const ainda = listar('CARGA_EQUIPE').filter(function (r) { const he = cgIso_(r.HORA_EXTRA_ATE); return he && he <= agora; });
    if (ainda.length) atualizarVarios('CARGA_EQUIPE', ainda.map(function (r) { return { id: r.ID, linha: r._linha, campos: { EXCLUIDO: 'SIM' } }; }), 'automatico');
  });
  esquecerLeituras();
  return true;
}

/* ------------------------------------------------------------------ */
/* OCORRENCIAS DO TURNO (12/12)                                         */
/* ------------------------------------------------------------------ */

/*
 * Pedido do gerente: o supervisor registra um problema do setor (alguem faltou, equipamento quebrado, atraso,
 * qualquer outro); ele fica na tela, contando o tempo, ate o coordenador resolver e escrever o que fez. O
 * gerente ve o resumo no painel da Apresentacao (cgResumoOcorrencias_).
 */
const CG_OCORRENCIA_TIPOS = ['FALTA', 'EQUIPAMENTO', 'ATRASO', 'SEGURANCA', 'OUTRO'];
const CG_OCORRENCIA_NOMES = { FALTA: 'Falta', EQUIPAMENTO: 'Equipamento', ATRASO: 'Atraso', SEGURANCA: 'Segurança', OUTRO: 'Outro' };
function cgOcorrencia_(r) {
  return { id: r.ID, abertaEm: cgIso_(r.ABERTA_EM) || '', abertaNome: String(r.ABERTA_NOME || r.ABERTA_POR || ''), turno: String(r.TURNO || ''),
    tipo: String(r.TIPO || 'OUTRO'), dep: String(r.DEPOSITO || ''), pessoa: String(r.PESSOA || ''), descricao: String(r.DESCRICAO || ''),
    status: String(r.STATUS || 'ABERTA'), resolvidaEm: cgIso_(r.RESOLVIDA_EM) || '', resolvidaNome: String(r.RESOLVIDA_NOME || r.RESOLVIDA_POR || ''),
    solucao: String(r.SOLUCAO || '') };
}
/* A tela: todas as abertas e as resolvidas das ultimas 36 h (mais nova primeiro). */
function cgOcorrenciasDaTela_() {
  const agora = cgAgoraIso_();
  return listar('CARGA_OCORRENCIAS').map(cgOcorrencia_).filter(function (o) {
    return o.status === 'ABERTA' || (o.resolvidaEm && cgMin_(agora) - cgMin_(o.resolvidaEm) <= CG_HISTORICO_H * 60);
  }).sort(function (a, b) { return String(b.abertaEm).localeCompare(String(a.abertaEm)); }).slice(0, 200);
}
/* params: { op: 'abrir', tipo, dep, pessoa, descricao } | { op: 'resolver', id, solucao } | { op: 'reabrir', id } */
function acaoOcorrenciaCarga(usuario, params) {
  const p = params || {};
  const op = String(p.op || '');
  const quem = usuario.email, nome = cgTexto_(usuario.nome || quem, 80);
  const agora = cgAgoraIso_();
  let recado = '';
  if (op === 'abrir') {
    const tipo = String(p.tipo || 'OUTRO').toUpperCase();
    if (CG_OCORRENCIA_TIPOS.indexOf(tipo) === -1) throw new Error('Tipo de ocorrência inválido.');
    const dep = String(p.dep || '');
    if (dep && !CG_DEPOSITOS.some(function (d) { return d.id === dep; })) throw new Error('Depósito desconhecido.');
    const descricao = cgTexto_(p.descricao, 500);
    if (!descricao) throw new Error('Escreva qual é o problema.');
    const ativos = cgTurnosNoHorario_(cgTurnos_(), cgMinDoDia_(agora));
    const turno = ativos.passagem ? ativos.passagem.entra : (ativos.ativos[0] || 'ADM');
    comTrava(function () {
      inserir('CARGA_OCORRENCIAS', { ABERTA_EM: agora, ABERTA_POR: quem, ABERTA_NOME: nome, TURNO: turno, TIPO: tipo, DEPOSITO: dep,
        PESSOA: cgTexto_(p.pessoa, 80), DESCRICAO: descricao, STATUS: 'ABERTA' }, quem);
    });
    recado = 'Ocorrência registrada. Ela fica na tela até alguém resolver.';
  } else if (op === 'resolver' || op === 'reabrir') {
    const id = String(p.id || '');
    const solucao = cgTexto_(p.solucao, 800);
    if (op === 'resolver' && !solucao) throw new Error('Escreva o que foi feito para resolver.');
    comTrava(function () {
      const r = listar('CARGA_OCORRENCIAS').filter(function (x) { return String(x.ID) === id; })[0];
      if (!r) throw new Error('Ocorrência não encontrada. Atualize a tela.');
      if (op === 'resolver') {
        if (String(r.STATUS) === 'RESOLVIDA') throw new Error('Esta ocorrência já foi resolvida' + (r.RESOLVIDA_NOME ? ' por ' + r.RESOLVIDA_NOME : '') + '.');
        atualizar('CARGA_OCORRENCIAS', id, { STATUS: 'RESOLVIDA', RESOLVIDA_EM: agora, RESOLVIDA_POR: quem, RESOLVIDA_NOME: nome, SOLUCAO: solucao }, quem);
      } else {
        atualizar('CARGA_OCORRENCIAS', id, { STATUS: 'ABERTA', RESOLVIDA_EM: '', RESOLVIDA_POR: '', RESOLVIDA_NOME: '', SOLUCAO: '' }, quem);
      }
    });
    recado = op === 'resolver' ? 'Ocorrência resolvida.' : 'Ocorrência reaberta.';
  } else {
    throw new Error('Operação desconhecida.');
  }
  esquecerLeituras();
  return { ok: true, ocorrencias: cgOcorrenciasDaTela_(), g: cgGeracao_(), recado: recado };
}
/*
 * O RESUMO PARA O GERENTE (painel da Apresentacao): as ocorrencias dos ultimos `dias` dias. Totais, abertas agora,
 * tempo medio para resolver, por turno e por tipo, e a lista (problema -> o que foi feito, por quem, em quanto tempo).
 */
function cgResumoOcorrencias_(dias) {
  dias = dias || 7;
  let linhas;
  try { linhas = listar('CARGA_OCORRENCIAS'); } catch (e) { return null; }   // banco sem a tabela (antes da 8.17)
  const agora = cgAgoraIso_(), desde = cgMin_(agora) - dias * 1440;
  const lista = linhas.map(cgOcorrencia_).filter(function (o) { return o.status === 'ABERTA' || cgMin_(o.abertaEm) >= desde; })
    .sort(function (a, b) { return String(b.abertaEm).localeCompare(String(a.abertaEm)); });
  const resolvidas = lista.filter(function (o) { return o.status === 'RESOLVIDA' && o.resolvidaEm; });
  const tempos = resolvidas.map(function (o) { return Math.max(0, cgMin_(o.resolvidaEm) - cgMin_(o.abertaEm)); });
  const porTurno = {}, porTipo = {};
  lista.forEach(function (o) { porTurno[o.turno || '—'] = (porTurno[o.turno || '—'] || 0) + 1; porTipo[o.tipo] = (porTipo[o.tipo] || 0) + 1; });
  lista.forEach(function (o) { o.minutos = o.resolvidaEm ? Math.max(0, cgMin_(o.resolvidaEm) - cgMin_(o.abertaEm)) : Math.max(0, cgMin_(agora) - cgMin_(o.abertaEm)); o.tipoNome = CG_OCORRENCIA_NOMES[o.tipo] || o.tipo; o.depNome = o.dep ? cgNomeDep_(o.dep) : ''; });
  return { dias: dias, total: lista.length, abertas: lista.length - resolvidas.length, resolvidas: resolvidas.length,
    mediaMin: tempos.length ? Math.round(tempos.reduce(function (a, b) { return a + b; }, 0) / tempos.length) : 0,
    porTurno: porTurno, porTipo: porTipo, lista: lista.slice(0, 60), agora: agora };
}


/* ------------------------------------------------------------------ */
/* IRREGULARIDADE DE DEPOSITO (14/12)                                   */
/* ------------------------------------------------------------------ */

/*
 * Pedido: "passar as cargas fora da ordem que esta na tela de Sequencia gera irregularidade de deposito; a ordem
 * e definida pelo coordenador". Entre dois envios do PDF, em cada deposito:
 *   - as cargas com lote faltando ali (no envio anterior), na ORDEM DA SEQUENCIA, sao a fila do deposito;
 *   - as primeiras CARGA_SEQ_EM_CURSO dessa fila podem andar juntas (o mesmo "em curso" da tela de Sequencia);
 *   - uma carga DEPOIS delas que andou (>= CARGA_IRREG_MIN_LOTES lotes) enquanto uma das liberadas ficou PARADA
 *     e irregularidade: a carga foi feita fora da ordem.
 * So vale com a Sequencia em uso (o coordenador ja mexeu nela); fila nunca mexida segue o relatorio e nao vigia.
 * Para cada deposito assim: grava (CARGA_IRREGULARIDADES), cria a atividade de explicacao no Calendario para o
 * coordenador do turno (os dois, perto da troca), avisa por e-mail e a Situacao de Carga fica VERMELHA ate um
 * administrador aprovar.
 */
function cgIrregAtivo_() { return !/^(NAO|N|NÃO|0|DESLIGADO)$/i.test(String(parametro('CARGA_IRREG_ATIVO', 'SIM')).trim()); }

/* Lotes feitos de uma carga num deposito (separacao + conferencia). X = pronto (infinito); null = nada ali. */
function cgLotesFeitos_(c, dep) {
  const par = (c && c.s && c.s[dep]) || null;
  if (!par) return null;
  let n = 0, tem = false;
  for (let i = 0; i < par.length; i++) {
    const p = cgPartes_(par[i]);
    if (p.nada || p.vazia) continue;
    tem = true;
    if (p.x) return Infinity;
    n += p.a;
  }
  return tem ? n : null;
}
/* 14/12: uma ETAPA (0 = separacao, 1 = conferencia) de uma carga num deposito. */
function cgEtapaPendente_(c, dep, etapa) {
  const par = (c && c.s && c.s[dep]) || null;
  if (!par) return false;
  const p = cgPartes_(par[etapa]);
  return !(p.nada || p.vazia || p.x || p.completa);
}
/* Lotes feitos naquela etapa: X = Infinity; nada ali = null. */
function cgEtapaFeitos_(c, dep, etapa) {
  const par = (c && c.s && c.s[dep]) || null;
  if (!par) return null;
  const p = cgPartes_(par[etapa]);
  if (p.nada || p.vazia) return null;
  return p.x ? Infinity : p.a;
}
/* A carga tem lote faltando neste deposito? */
function cgPendenteNoDep_(c, dep) {
  const par = (c && c.s && c.s[dep]) || null;
  if (!par) return false;
  return par.some(function (v) { const p = cgPartes_(v); return !(p.nada || p.vazia || p.x || p.completa); });
}

/*
 * PURA: { dep: { fora: [{ n, pos }], puladas: [{ n, pos }] } } entre dois envios.
 * ordem: os numeros das cargas na ordem da Sequencia; emCurso: quantas da frente podem andar juntas.
 */
function cgIrregularidadesEntre_(cargas, anteriores, ordem, emCurso, minLotes) {
  const antes = {}, agora = {}, pos = {};
  (anteriores || []).forEach(function (c) { antes[c.n] = c; });
  cargas.forEach(function (c) { agora[c.n] = c; });
  ordem.forEach(function (n, i) { if (pos[n] === undefined) pos[n] = i + 1; });
  const deps = {};
  cargas.forEach(function (c) { Object.keys(c.s || {}).forEach(function (d) { deps[d] = 1; }); });
  const saida = {};
  Object.keys(deps).forEach(function (d) {
    /*
     * 14/12: SEPARACAO e CONFERENCIA sao filas diferentes (equipes diferentes): a fila de cada etapa sao as cargas
     * da sequencia com aquela etapa por fazer ali no envio anterior (e ainda no relatorio). Separar a carga 19
     * quando as anteriores ja estao todas separadas no deposito NAO e fora de ordem.
     */
    const fora = {}, puladas = {};
    [0, 1].forEach(function (etapa) {
      const fila = ordem.filter(function (n) { return antes[n] && agora[n] && cgEtapaPendente_(antes[n], d, etapa); });
      if (fila.length <= emCurso) return;
      const andou = function (n) {
        const x0 = cgEtapaFeitos_(antes[n], d, etapa), x1 = cgEtapaFeitos_(agora[n], d, etapa);
        return x0 !== null && x1 !== null && x1 - x0 >= minLotes;
      };
      const parou = function (n) {
        const x0 = cgEtapaFeitos_(antes[n], d, etapa), x1 = cgEtapaFeitos_(agora[n], d, etapa);
        return x0 !== null && x1 !== null && x1 <= x0 && cgEtapaPendente_(agora[n], d, etapa);
      };
      const p = fila.slice(0, emCurso).filter(parou);
      if (!p.length) return;
      const f = fila.slice(emCurso).filter(andou);
      if (!f.length) return;
      f.forEach(function (n) { fora[n] = 1; });
      p.forEach(function (n) { puladas[n] = 1; });
    });
    const nf = Object.keys(fora), np = Object.keys(puladas);
    if (!nf.length) return;
    const porPos = function (a, b) { return pos[a] - pos[b]; };
    saida[d] = { fora: nf.sort(porPos).map(function (n) { return { n: n, pos: pos[n] }; }), puladas: np.sort(porPos).map(function (n) { return { n: n, pos: pos[n] }; }) };
  });
  return saida;
}

/* Os turnos que respondem: os que estao trabalhando e, perto da troca, o que acabou de sair ou vai entrar. */
function cgTurnosDaIrregularidade_(agora) {
  const turnos = cgTurnos_(), min = cgMinDoDia_(agora);
  const troca = Math.max(0, Number(parametro('CARGA_IRREG_TROCA_MIN', '30')) || 30);
  const h = cgTurnosNoHorario_(turnos, min);
  const ids = {};
  h.ativos.forEach(function (t) { if (t !== 'ADM') ids[t] = 1; });
  turnos.forEach(function (t) {
    const vaiEntrar = (t.ini - min + 1440) % 1440, saiu = (min - t.fim + 1440) % 1440;
    if (vaiEntrar <= troca || saiu <= troca) ids[t.id] = 1;
  });
  if (!Object.keys(ids).length) {
    // fora de qualquer turno (madrugada de sabado, por exemplo): o mais perto
    const perto = turnos.slice().sort(function (a, b) { return ((a.ini - min + 1440) % 1440) - ((b.ini - min + 1440) % 1440); })[0];
    if (perto) ids[perto.id] = 1;
  }
  return Object.keys(ids).sort();
}

/* O dia do fim do turno (prazo da atividade): o turno que passa da meia-noite termina no dia seguinte. */
function cgDiaDoFimDoTurno_(idTurno, agora) {
  const t = cgTurnos_().filter(function (x) { return x.id === idTurno; })[0];
  const hoje = agora.slice(0, 10), min = cgMinDoDia_(agora);
  if (t && t.cruza && min >= t.ini) return cgDiaMais_(hoje, 1);
  return hoje;
}

/* Uma atividade avulsa no Calendario para o coordenador do turno (o mesmo caminho do "Nova atividade"). */
/* pessoa: { nome, email } (o coordenador do turno ou um supervisor escolhido pelo administrador). */
function cgCriarAtividadeIrreg_(turno, texto, setor, agora, quem, pessoaEscolhida) {
  turno = ['A', 'B', 'C'].indexOf(String(turno)) !== -1 ? String(turno) : cgTurnosDaIrregularidade_(agora)[0] || 'A';
  const data = paraData(cgDiaDoFimDoTurno_(turno, agora));
  const semana = semanaISO(data);
  const raiz = prefixoIdMes_(data.getFullYear(), data.getMonth()) + '-' + semana + '-' + SIGLA_AVULSA + '-' + turno + '-IRR';
  const nova = comTrava(function () {
    const existentes = {};
    listar('ATIVIDADES', true).forEach(function (x) { existentes[String(x.ID)] = true; });
    let id = raiz, n = 2;
    while (existentes[id]) { id = raiz + '-' + n; n++; }
    const pessoa = pessoaEscolhida || coordenadoresPorTurno()[turno] || { nome: '', email: '' };
    const registro = {
      ID: id, COMPETENCIA: competenciaDe(data), SEMANA: semana, PRAZO: paraISO(data),
      ATIVIDADE: texto, TIPO: SIGLA_AVULSA, TURNO: turno,
      COORDENADOR: pessoa.nome, COORDENADOR_EMAIL: pessoa.email, SETOR: setor,
      ANEXOS: '', ENTREGUE_EM: '', VALIDACAO: '', MOTIVO: '', STATUS: statusDe(data, '', '')
    };
    inserir('ATIVIDADES', registro, quem);
    return registro;
  });
  // o aviso por e-mail sai um so, forte, para todos os envolvidos (cgAvisarIrregularidade_)
  return nova.ID;
}

function cgDetectarIrregularidade_(cargas, anteriores, emitido, emitidoAntes, usuario, snapshotId) {
  if (!anteriores || !anteriores.length || !cgIrregAtivo_()) return [];
  const minLotes = Math.max(1, Number(parametro('CARGA_IRREG_MIN_LOTES', '1')) || 1);
  const linhas = cgSequenciaLinhas_();
  if (!linhas.length) return [];                                   // Sequencia nunca mexida pelo coordenador: nao vigia
  const ordem = cgOrdemAtual_(linhas, cargas).map(function (o) { return o.n; });
  const achadas = cgIrregularidadesEntre_(cargas, anteriores, ordem, cgNEmCurso_(), minLotes);
  const deps = Object.keys(achadas);
  if (!deps.length) return [];
  // o mesmo envio (reenviado com "Enviar mesmo assim") nao gera de novo
  const ja = {};
  listar('CARGA_IRREGULARIDADES').forEach(function (r) { ja[cgIso_(r.EMITIDO_EM) + '|' + r.DEPOSITO] = 1; });
  const agora = cgAgoraIso_(), quem = usuario.email;
  const turnos = cgTurnosDaIrregularidade_(agora);
  const saida = [];
  deps.forEach(function (d) {
    if (ja[emitido + '|' + d]) return;
    const x = achadas[d], nomeDep = cgNomeDep_(d);
    const quando = agora.slice(8, 10) + '/' + agora.slice(5, 7) + ' às ' + agora.slice(11, 16);
    const lista = function (v) { return v.map(function (y) { return y.n + ' (' + y.pos + 'ª na sequência)'; }).join(', '); };
    const texto = 'IRREGULARIDADE DE DEPÓSITO — ' + nomeDep + ' (' + quando + '): explique por que ' + (x.fora.length === 1 ? 'a carga ' : 'as cargas ') + lista(x.fora) +
      (x.fora.length === 1 ? ' foi separada/conferida' : ' foram separadas/conferidas') + ' fora da ordem da sequência enquanto ' +
      (x.puladas.length === 1 ? 'a carga ' : 'as cargas ') + lista(x.puladas) + (x.puladas.length === 1 ? ' ficou parada.' : ' ficaram paradas.');
    /*
     * 14/12 (revisao): a irregularidade NAO manda atividade sozinha. Ela entra no LOG dos administradores (aba
     * Irregularidades), que analisam e decidem: mandar atividade para o coordenador ou o supervisor, ou dispensar.
     * Ate a decisao (e, se mandou, ate a aprovacao), a Situacao de Carga fica vermelha.
     */
    const ids = [];
    comTrava(function () {
      inserir('CARGA_IRREGULARIDADES', { DETECTADA_EM: agora, EMITIDO_EM: emitido, EMITIDO_ANTES: emitidoAntes || '', DEPOSITO: d, TURNOS: turnos.join(','),
        CARGAS_FORA: x.fora.map(function (y) { return y.n + ':' + y.pos; }).join(','), CARGAS_PULADAS: x.puladas.map(function (y) { return y.n + ':' + y.pos; }).join(','), DETALHE: texto,
        ATIVIDADES: '', STATUS: 'ABERTA', SNAPSHOT: String(snapshotId || '') }, quem);
    });
    try { registrarLog(quem, 'IRREGULARIDADE', 'CARGA_IRREGULARIDADES', d, texto); } catch (e) {}
    try { cgAvisarIrregularidade_({ dep: d, nomeDep: nomeDep, fora: x.fora, puladas: x.puladas, quando: quando, turnos: turnos, texto: texto }, null); }
    catch (e) { cgGuardarErro_('irregularidadeEmail', e, usuario); }
    saida.push({ dep: d, fora: x.fora, puladas: x.puladas, atividades: ids });
  });
  esquecerLeituras();
  return saida;
}

/*
 * As irregularidades ABERTAS para a tela. Uma aberta deixa de contar quando todas as atividades dela foram
 * APROVADAS (ou canceladas pela gerencia) — mesmo antes de a linha virar RESOLVIDA (cgFecharIrregularidades_).
 */
function cgIrregularidadesDaTela_() {
  let linhas;
  try { linhas = listar('CARGA_IRREGULARIDADES').filter(function (r) { const st = String(r.STATUS || 'ABERTA'); return st === 'ABERTA' || st === 'ENVIADA'; }); }
  catch (e) { return []; }   // banco sem a tabela (antes da 8.18)
  if (!linhas.length) return [];
  const ativ = {};
  try { listar('ATIVIDADES', true).forEach(function (a) { ativ[String(a.ID)] = a; }); } catch (e) {}
  const saida = [];
  linhas.forEach(function (r) {
    const ids = String(r.ATIVIDADES || '').split(',').map(function (s) { return s.trim(); }).filter(String);
    const lista = ids.map(function (id) {
      const a = ativ[id] || {};
      const v = String(a.VALIDACAO || '').trim();
      return { id: id, turno: String(a.TURNO || ''), coord: String(a.COORDENADOR || ''), validacao: v,
        estado: v === 'Aprovado' ? 'aprovada' : (v === 'Cancelada' ? 'cancelada' : (v === 'Reprovado' ? 'reprovada' : (String(a.ENTREGUE_EM || '').trim() ? 'explicada' : 'aguardando'))) };
    });
    const enviada = String(r.STATUS) === 'ENVIADA';
    const fechada = enviada && lista.length && lista.every(function (x) { return x.estado === 'aprovada' || x.estado === 'cancelada'; });
    if (fechada) return;
    saida.push({ id: r.ID, em: cgIso_(r.DETECTADA_EM) || '', emitido: cgIso_(r.EMITIDO_EM) || '', dep: String(r.DEPOSITO || ''), depNome: cgNomeDep_(String(r.DEPOSITO || '')),
      turnos: String(r.TURNOS || ''), fora: cgListaNPos_(r.CARGAS_FORA), puladas: cgListaNPos_(r.CARGAS_PULADAS),
      atividades: lista, status: enviada ? 'enviada' : 'analise' });
  });
  return saida.sort(function (a, b) { return String(a.em).localeCompare(String(b.em)); });
}

/* "762610:7,762611:9" -> [{ n, pos }] */
function cgListaNPos_(texto) {
  return String(texto || '').split(',').filter(String).map(function (x) { const p = x.split(':'); return { n: p[0], pos: Number(p[1]) || 0 }; });
}
/* Depois de uma validacao no Calendario: a irregularidade com todas as atividades aprovadas vira RESOLVIDA (a tela sai do vermelho na hora). */
function cgFecharIrregularidades_(quem) {
  let abertas;
  try { abertas = listar('CARGA_IRREGULARIDADES').filter(function (r) { return String(r.STATUS || '') === 'ENVIADA'; }); }
  catch (e) { return 0; }
  if (!abertas.length) return 0;
  const naTela = {};
  cgIrregularidadesDaTela_().forEach(function (x) { naTela[String(x.id)] = 1; });
  const fechar = abertas.filter(function (r) { return !naTela[String(r.ID)]; });
  if (!fechar.length) return 0;
  const agora = cgAgoraIso_();
  comTrava(function () {
    atualizarVarios('CARGA_IRREGULARIDADES', fechar.map(function (r) { return { id: r.ID, linha: r._linha, campos: { STATUS: 'RESOLVIDA', RESOLVIDA_EM: agora, RESOLVIDA_POR: quem } }; }), quem);
  });
  esquecerLeituras();
  return fechar.length;
}

/*
 * O AVISO POR E-MAIL da irregularidade: para os coordenadores dos turnos envolvidos, com a gerencia e os
 * administradores em copia (os que aprovam a explicacao). Vermelho, para nao passar batido.
 */
function cgAvisarIrregularidade_(x, destinatarios) {
  const gestao = emailsDaGestao();
  const lista = function (v) { return v.map(function (y) { return y.n + ' (' + y.pos + 'ª)'; }).join(', '); };
  const analise = !destinatarios;
  const para = analise ? gestao : destinatarios.map(function (p) { return p.email; }).filter(Boolean);
  if (!para.length) return;
  const corpo = '<div style="background:#b3141b;color:#fff;padding:14px 16px;border-radius:6px;font-size:16px;font-weight:bold">⚠ IRREGULARIDADE DE DEPÓSITO — ' + htmlSeguro(x.nomeDep) + '</div>' +
    '<p>A Situação de Carga encontrou, no depósito <b>' + htmlSeguro(x.nomeDep) + '</b>, carga feita <b>fora da ordem da Sequência</b> definida pelo coordenador, enquanto uma carga que vinha antes dela ficou parada.</p>' +
    '<table style="border-collapse:collapse">' + linha('Quando', x.quando) + linha('Depósito', x.nomeDep) +
    linha('Feita(s) fora da ordem', lista(x.fora)) + linha('Pulada(s), ficou parada', lista(x.puladas)) +
    linha('Turno(s)', x.turnos.join(' e ')) + '</table>' +
    (analise
      ? caixa('Para os administradores', 'A irregularidade está no LOG da Situação de Carga (aba Irregularidades).\nAnalise e decida: mandar uma atividade de explicação para o coordenador ou o supervisor, ou dispensar.\nAté a decisão, a Situação de Carga fica VERMELHA.', '#b3141b', '#fdecec')
      : caixa('O que fazer', 'Explique o que aconteceu na atividade criada para você no Calendário (prazo: fim do turno).\nA Situação de Carga fica VERMELHA até um administrador aprovar a explicação.', '#b3141b', '#fdecec')) +
    rodapeLink(analise ? 'carga' : 'calendario');
  enviar(para, '⚠ IRREGULARIDADE DE DEPÓSITO — ' + x.nomeDep + ' (' + x.quando + ')' + (analise ? ' · para analisar' : ''), corpo, analise ? [] : gestao);
}

/* ------------------------------------------------------------------ */
/* O LOG DAS IRREGULARIDADES (so administradores)                       */
/* ------------------------------------------------------------------ */

function cgEhAdmin_(usuario) { return String((usuario && usuario.perfil) || '').toUpperCase().trim() === 'ADMIN'; }

/* As irregularidades dos ultimos 60 dias, mais nova primeiro, e quem pode receber a atividade. */
function cgIrregLog_(usuario) {
  if (!cgEhAdmin_(usuario)) return null;
  let linhas = [];
  try { linhas = listar('CARGA_IRREGULARIDADES'); } catch (e) { return { lista: [], pessoas: [] }; }
  const desde = cgMin_(cgAgoraIso_()) - 60 * 1440;
  const ativ = {};
  try { listar('ATIVIDADES', true).forEach(function (a) { ativ[String(a.ID)] = a; }); } catch (e) {}
  const lista = linhas.filter(function (r) { return cgMin_(cgIso_(r.DETECTADA_EM) || '') >= desde; }).map(function (r) {
    const ids = String(r.ATIVIDADES || '').split(',').map(function (x) { return x.trim(); }).filter(String);
    return { id: r.ID, em: cgIso_(r.DETECTADA_EM) || '', emitido: cgIso_(r.EMITIDO_EM) || '', emitidoAntes: cgIso_(r.EMITIDO_ANTES) || '',
      dep: String(r.DEPOSITO || ''), depNome: cgNomeDep_(String(r.DEPOSITO || '')), turnos: String(r.TURNOS || ''),
      fora: cgListaNPos_(r.CARGAS_FORA), puladas: cgListaNPos_(r.CARGAS_PULADAS), texto: String(r.DETALHE || ''),
      status: String(r.STATUS || 'ABERTA'), snapshot: String(r.SNAPSHOT || ''), analise: String(r.ANALISE || ''),
      analisadaPor: String(r.ANALISADA_POR || ''), analisadaEm: cgIso_(r.ANALISADA_EM) || '', destinatarios: String(r.DESTINATARIOS || ''),
      atividades: ids.map(function (id) { const a = ativ[id] || {}; return { id: id, quem: String(a.COORDENADOR || ''), validacao: String(a.VALIDACAO || ''), entregue: !!String(a.ENTREGUE_EM || '').trim() }; }) };
  }).sort(function (a, b) { return String(b.em).localeCompare(String(a.em)); }).slice(0, 200);
  // quem pode receber: coordenadores e supervisores ativos com e-mail
  const pessoas = pessoasDaFilial().filter(function (p) {
    const perfil = String(p.PERFIL || '').toUpperCase().trim();
    return marcado(p.ATIVO) && String(p.EMAIL || '').trim() && (perfil === 'COORDENADOR' || perfil === 'SUPERVISOR');
  }).map(function (p) {
    return { email: String(p.EMAIL).toLowerCase().trim(), nome: String(p.NOME || p.EMAIL), perfil: String(p.PERFIL || '').toUpperCase().trim(), turno: turnoDaPessoa(p) };
  }).sort(function (a, b) { return (a.perfil + a.turno + a.nome).localeCompare(b.perfil + b.turno + b.nome); });
  return { lista: lista, pessoas: pessoas };
}

/*
 * A DECISAO DO ADMINISTRADOR. params:
 *   { op: 'enviar', id, pessoas: [e-mails], texto }  cria uma atividade de explicacao para cada pessoa escolhida
 *                                                     (coordenador ou supervisor); a tela fica vermelha ate aprovar
 *   { op: 'dispensar', id, motivo }                   nao foi irregularidade de verdade: sai do vermelho
 */
function acaoIrregularidadeCarga(usuario, params) {
  if (!cgEhAdmin_(usuario)) throw new Error('Só um administrador analisa a irregularidade de depósito.');
  const p = params || {}, op = String(p.op || ''), id = String(p.id || '');
  const r = listar('CARGA_IRREGULARIDADES').filter(function (x) { return String(x.ID) === id; })[0];
  if (!r) throw new Error('Irregularidade não encontrada. Atualize a tela.');
  if (String(r.STATUS) !== 'ABERTA') throw new Error('Esta irregularidade já foi analisada' + (r.ANALISADA_POR ? ' por ' + r.ANALISADA_POR : '') + '.');
  const agora = cgAgoraIso_(), quem = usuario.email;
  let recado = '';
  if (op === 'dispensar') {
    const motivo = cgTexto_(p.motivo, 500);
    if (!motivo) throw new Error('Escreva por que não é irregularidade.');
    comTrava(function () {
      atualizar('CARGA_IRREGULARIDADES', id, { STATUS: 'DISPENSADA', ANALISADA_EM: agora, ANALISADA_POR: quem, ANALISE: motivo, RESOLVIDA_EM: agora, RESOLVIDA_POR: quem }, quem);
    });
    recado = 'Irregularidade dispensada.';
  } else if (op === 'enviar') {
    const emails = (Array.isArray(p.pessoas) ? p.pessoas : []).map(function (e) { return String(e).toLowerCase().trim(); }).filter(String);
    if (!emails.length) throw new Error('Escolha para quem vai a atividade (coordenador ou supervisor).');
    const todas = (cgIrregLog_(usuario) || { pessoas: [] }).pessoas;
    const escolhidas = emails.map(function (e) { return todas.filter(function (x) { return x.email === e; })[0]; }).filter(Boolean);
    if (!escolhidas.length) throw new Error('Essas pessoas não estão ativas em "Pessoas e acessos".');
    const texto = cgTexto_(p.texto, 900) || String(r.DETALHE || '');
    const nomeDep = cgNomeDep_(String(r.DEPOSITO || ''));
    const ids = [];
    escolhidas.forEach(function (x) { ids.push(cgCriarAtividadeIrreg_(x.turno, texto, nomeDep, agora, quem, { nome: x.nome, email: x.email })); });
    comTrava(function () {
      atualizar('CARGA_IRREGULARIDADES', id, { STATUS: 'ENVIADA', ATIVIDADES: ids.join(','), ANALISADA_EM: agora, ANALISADA_POR: quem,
        DESTINATARIOS: escolhidas.map(function (x) { return x.nome + ' <' + x.email + '>'; }).join('; ') }, quem);
    });
    try {
      const em = cgIso_(r.DETECTADA_EM) || agora;
      cgAvisarIrregularidade_({ dep: r.DEPOSITO, nomeDep: nomeDep, fora: cgListaNPos_(r.CARGAS_FORA), puladas: cgListaNPos_(r.CARGAS_PULADAS),
        quando: em.slice(8, 10) + '/' + em.slice(5, 7) + ' às ' + em.slice(11, 16), turnos: String(r.TURNOS || '').split(',').filter(String), texto: texto }, escolhidas);
    } catch (e) { cgGuardarErro_('irregularidadeEmail', e, usuario); }
    recado = 'Atividade enviada para ' + escolhidas.map(function (x) { return x.nome; }).join(', ') + '.';
  } else throw new Error('Operação desconhecida.');
  esquecerLeituras();
  return { ok: true, irregularidades: cgIrregularidadesDaTela_(), irregLog: cgIrregLog_(usuario), g: cgGeracao_(), recado: recado };
}
