/**
 * Engine de slotting (endereçamento autônomo das apanhas).
 *
 * Mesma lógica dos grandes WMS, em cinco passos:
 *   1. Perfil      — visitas previstas por dia de cada produto (histórico + reserva de vendas + promoção)
 *   2. Restrições  — em que apanhas o produto pode ficar (mesmo depósito, caixa cabe, produto não bloqueado)
 *   3. Custo       — segundos de trabalho por dia do produto em cada apanha (caminhada, reposição, ergonomia, montagem)
 *   4. Busca       — do produto de maior visita para o de menor, a troca que mais economiza; só entra se o ganho
 *                    no horizonte paga o tempo de executar a troca (com penalidade para produto que já mudou muito)
 *   5. Decisões    — aumentar/diminuir apanha, abrir apanha de caixa fechada, abrir endereço rotativo
 *
 * Por cima do tempo vem a penalidade do conceito da equipe do CD: cada endereço tem faixas de visitas (pela curva
 * do endereço), peso e reposição (pela altura do nível), e cada rua tem faixas de visitas e reposições somadas
 * (rua congestionada). O objetivo é o CD com a menor penalidade; 1 ponto vale `seg_por_ponto` segundos por dia.
 *
 * As funções de cálculo são puras (sem banco) para poderem ser testadas e trocadas.
 * A demanda vem de uma fonte plugável: ERP (tabela slot_demanda) > linhas de pedido do WMS > estimativa pela curva ABC.
 */

export type Params = Record<string, number>;

export interface Apanha {
  id: string; barcode: string; zona: string; rua: number | null; predio: number | null; nivel: number;
  volume_cm3: number | null; tamanho: string | null; dist_m: number;
  curva?: 'A' | 'B' | 'C';            // curva do endereço (pela distância até a saída, dentro do depósito)
}
export interface Produto {
  id: string; sku: string; nome: string; zona: string; abc: string;
  apanha_id: string | null;
  visitas_dia: number; unidades_dia: number; share_cx: number; pico: number;
  reserva_un: number; promo_fator: number; trocas_90d: number; bloqueado: boolean;
  caixa_cm3: number | null; caixa_kg: number | null; unid_cm3: number | null; upc: number;
}
export interface Proposta {
  tipo: 'TROCA' | 'AUMENTAR' | 'DIMINUIR' | 'CAIXA_FECHADA' | 'ROTATIVO';
  produto: Produto; de: Apanha | null; para: Apanha | null; par: Produto | null;
  ganho_s_dia: number; custo_s: number; payback_dias: number | null; motivo: string;
}

/* ------------------------------------------------------------------ geometria */

interface Bloco { x: number; y: number; w: number; d: number; aisles?: number[] | { from: number; to: number }; id?: string; kind?: string }
const ruasDo = (b: Bloco): number[] => {
  if (Array.isArray(b.aisles)) return b.aisles;
  if (!b.aisles) return [];
  const { from, to } = b.aisles;
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
};

/** Metros de caminhada (só ida) da apanha até o ponto de saída do depósito, pelo corredor e pela frente das ruas. */
export function fazDistancia(layout: any): (zona: string, rua: number | null, predio: number | null) => number {
  const bw = layout?.rack?.bay_width_m ?? 1.35;
  const first = layout?.rack?.bay_first_number ?? 10;
  const blocos: Bloco[] = layout?.plan?.blocks ?? [];
  const primeiroPorRua = new Map<number, number>();
  for (const rb of layout?.rack_blocks ?? []) for (const r of ruasDo(rb)) if (rb.bay_first_number) primeiroPorRua.set(r, rb.bay_first_number);
  const centro = (id: string) => { const b = blocos.find((x) => x.id === id); return b ? { x: b.x + b.w / 2, y: b.y + b.d / 2 } : null; };
  const bx = layout?.plan?.boxes_band;
  const saidaPadrao = bx ? { x: bx.x + bx.w / 2, y: bx.y + bx.d } : { x: 0, y: 0 };
  const saida: Record<string, { x: number; y: number }> = {
    MIUDEZA: centro('CHECKOUT-MIUD') ?? saidaPadrao,
    NOBRE: centro('CHECKOUT-NOBRE') ?? saidaPadrao,
  };
  const posRua = new Map<number, { x: number; y: number }>();
  for (const b of blocos) {
    const rs = ruasDo(b); if (!rs.length) continue;
    rs.forEach((r, i) => posRua.set(r, { x: b.x + ((i + 0.5) * b.w) / rs.length, y: b.y }));
  }
  return (zona, rua, predio) => {
    const p = rua != null ? posRua.get(rua) : undefined;
    if (!p || predio == null) return (predio ?? 0) * bw;               // sem geometria: distância pelo prédio
    const s = saida[zona] ?? saidaPadrao;
    const fundo = Math.max(0, (predio - (primeiroPorRua.get(rua!) ?? first)) * bw);
    return fundo + Math.abs(p.x - s.x) + Math.max(0, p.y - s.y);
  };
}

/* ------------------------------------------------------------------ penalidade (conceito da equipe) */

export interface Faixa {
  escopo: 'APANHA' | 'RUA'; criterio: 'VISITAS' | 'PESO' | 'REPOSICAO'; chave: string;
  x: number; y: number; p_ate: number; p_entre: number; p_acima: number; rotulo?: string;
}
export type Faixas = Map<string, Faixa>;
export const chaveFaixa = (f: Pick<Faixa, 'escopo' | 'criterio' | 'chave'>) => `${f.escopo}|${f.criterio}|${f.chave}`;
export const faixas = (lista: Faixa[]): Faixas => new Map(lista.map((f) => [chaveFaixa(f), f]));

/** Até x -> p_ate; entre x e y -> p_entre; mais de y -> p_acima. */
export function pontos(f: Faixa | undefined, v: number): number {
  if (!f || !Number.isFinite(v)) return 0;
  return v <= f.x ? f.p_ate : v <= f.y ? f.p_entre : f.p_acima;
}
export const faixaNivel = (nivel: number, P: Params) =>
  nivel <= (P.nivel_baixo_ate ?? 1) ? 'BAIXO' : nivel <= (P.nivel_meio_ate ?? 3) ? 'MEIO' : 'ALTO';

/** Reposições por dia do produto nesta apanha (volume vendido por dia / volume da apanha). */
export function reposicoesDia(p: Produto, a: Apanha, volZona: number): number {
  const vol = a.volume_cm3 ?? volZona, cubo = p.unidades_dia * (p.unid_cm3 ?? 0);
  return vol > 0 && cubo > 0 ? cubo / vol : 0;
}

/** Pontos de penalidade do produto neste endereço (visitas x curva do endereço, peso e reposição x nível). */
export function penalidade(p: Produto, a: Apanha, F: Faixas, P: Params, volZona: number): number {
  const nv = faixaNivel(a.nivel, P);
  return pontos(F.get(`APANHA|VISITAS|${a.curva ?? 'C'}`), p.visitas_dia)
    + (p.caixa_kg != null ? pontos(F.get(`APANHA|PESO|${nv}`), p.caixa_kg) : 0)
    + pontos(F.get(`APANHA|REPOSICAO|${nv}`), reposicoesDia(p, a, volZona));
}

/** Pontos da rua inteira (congestionamento): visitas e reposições somadas. */
export function penalidadeRua(vis: number, rep: number, F: Faixas): number {
  return pontos(F.get('RUA|VISITAS|*'), vis) + pontos(F.get('RUA|REPOSICAO|*'), rep);
}

/** Curva do endereço pela distância até a saída: A os mais perto (curva_a_pct), B até curva_b_pct, C o resto. */
export function curvaEnderecos(az: Apanha[], P: Params) {
  const n = az.length, a = (P.curva_a_pct ?? 20) / 100, b = (P.curva_b_pct ?? 50) / 100;
  az.forEach((x, i) => { const f = n ? i / n : 1; x.curva = f < a ? 'A' : f < b ? 'B' : 'C'; });
}

/* ------------------------------------------------------------------ custo */

/** Segundos de trabalho por dia do produto na apanha. */
export function custoDia(p: Produto, a: Apanha, P: Params, volZona: number, distMax: number): number {
  const caminhada = p.visitas_dia * (P.t_visita_fixo + (2 * a.dist_m) / P.vel_caminhada);
  const vol = a.volume_cm3 ?? volZona;
  const cubo = p.unidades_dia * (p.unid_cm3 ?? 0);
  const reposicao = vol > 0 && cubo > 0 ? (cubo / vol) * P.t_reposicao : 0;
  const pesado = (p.caixa_kg ?? 0) >= P.peso_pesado_kg;
  const ergonomia = pesado && a.nivel >= 3 ? p.visitas_dia * P.pen_pesado_alto : 0;
  const montagem = pesado && distMax > 0 ? p.visitas_dia * P.pen_montagem * (a.dist_m / distMax) : 0;
  return caminhada + reposicao + ergonomia + montagem;
}

/** Regra dura: o produto pode ficar nesta apanha? */
export function elegivel(p: Produto, a: Apanha): boolean {
  if (p.bloqueado || p.zona !== a.zona) return false;
  if (a.volume_cm3 && p.caixa_cm3 && p.caixa_cm3 > a.volume_cm3) return false;   // a caixa não cabe
  return true;
}

/* ------------------------------------------------------------------ busca */

const fmt = (n: number, d = 0) => n.toLocaleString('pt-BR', { maximumFractionDigits: d });

export function otimizar(produtos: Produto[], apanhas: Apanha[], P: Params, F: Faixas = new Map()) {
  const porId = new Map(apanhas.map((a) => [a.id, a]));
  const zonas = [...new Set(apanhas.map((a) => a.zona))];
  const propostas: Proposta[] = [];
  let antes = 0, depois = 0, penAntes = 0, penDepois = 0;
  const limite = P.max_trocas;
  const spp = P.seg_por_ponto ?? 0;

  for (const z of zonas) {
    const az = apanhas.filter((a) => a.zona === z).sort((x, y) => x.dist_m - y.dist_m);
    const vols = az.map((a) => a.volume_cm3).filter((v): v is number => !!v).sort((x, y) => x - y);
    const volZona = vols.length ? vols[Math.floor(vols.length / 2)] : 0;
    const distMax = az.length ? az[az.length - 1].dist_m : 0;
    curvaEnderecos(az, P);
    const ocup = new Map<string, Produto>();             // apanha -> produto (estado durante a busca)
    const onde = new Map<string, Apanha>();              // produto -> apanha
    const pz = produtos.filter((p) => p.zona === z && p.apanha_id && porId.has(p.apanha_id));
    for (const p of pz) { const a = porId.get(p.apanha_id!)!; ocup.set(a.id, p); onde.set(p.id, a); }
    const pen = (p: Produto, a: Apanha) => penalidade(p, a, F, P, volZona);
    const t = (p: Produto, a: Apanha) => custoDia(p, a, P, volZona, distMax);            // segundos de trabalho
    const c = (p: Produto, a: Apanha) => t(p, a) + spp * pen(p, a);                       // o que a busca minimiza
    // carga de cada rua (visitas e reposições por dia) para a penalidade de rua congestionada
    const ruaVis = new Map<number, number>(), ruaRep = new Map<number, number>();
    const soma = (m: Map<number, number>, r: number | null, v: number) => { if (r != null) m.set(r, (m.get(r) ?? 0) + v); };
    for (const p of pz) { const a = onde.get(p.id)!; soma(ruaVis, a.rua, p.visitas_dia); soma(ruaRep, a.rua, reposicoesDia(p, a, volZona)); }
    const penRuas = () => [...ruaVis.keys()].reduce((s, r) => s + penalidadeRua(ruaVis.get(r) ?? 0, ruaRep.get(r) ?? 0, F), 0);
    /** Diferença de pontos das ruas se p sai de A para B (e q, se houver, faz o caminho contrário). */
    const deltaRua = (p: Produto, A: Apanha, B: Apanha, q: Produto | null) => {
      if (A.rua === B.rua || A.rua == null || B.rua == null) return 0;
      const dv = p.visitas_dia - (q?.visitas_dia ?? 0);
      const rA = reposicoesDia(p, A, volZona) - (q ? reposicoesDia(q, A, volZona) : 0);
      const rB = reposicoesDia(p, B, volZona) - (q ? reposicoesDia(q, B, volZona) : 0);
      const vA = ruaVis.get(A.rua) ?? 0, vB = ruaVis.get(B.rua) ?? 0, eA = ruaRep.get(A.rua) ?? 0, eB = ruaRep.get(B.rua) ?? 0;
      const antesR = penalidadeRua(vA, eA, F) + penalidadeRua(vB, eB, F);
      const depoisR = penalidadeRua(vA - dv, eA - rA, F) + penalidadeRua(vB + dv, eB + rB, F);
      return depoisR - antesR;
    };
    for (const p of pz) { antes += t(p, onde.get(p.id)!); penAntes += pen(p, onde.get(p.id)!); }
    penAntes += penRuas();
    const mexido = new Set<string>();
    let nTrocas = 0;                                     // limite de trocas por depósito em cada rodada

    const ranking = [...pz].sort((x, y) => y.visitas_dia - x.visitas_dia);
    for (const p of ranking) {
      if (nTrocas >= limite) break;
      if (p.bloqueado || mexido.has(p.id) || p.visitas_dia <= 0) continue;
      const atual = onde.get(p.id)!;
      const cAtual = c(p, atual);
      let melhor: { a: Apanha; q: Produto | null; liquido: number; ganho: number; custo: number } | null = null;
      for (const a of az) {
        if (a.id === atual.id || !elegivel(p, a)) continue;
        const q = ocup.get(a.id) ?? null;
        if (q && (q.bloqueado || mexido.has(q.id) || !elegivel(q, atual))) continue;
        let ganho = q ? cAtual + c(q, a) - c(p, a) - c(q, atual) : cAtual - c(p, a);
        if (ganho <= 0) continue;
        ganho -= spp * deltaRua(p, atual, a, q);                        // não entupir a rua de destino
        if (ganho <= 0) continue;
        const custo = (q ? 2 : 1) * P.t_troca * (1 + P.fator_troca_recente * (p.trocas_90d + (q?.trocas_90d ?? 0)));
        const liquido = ganho * P.horizonte_dias - custo;
        if (liquido > 0 && (!melhor || liquido > melhor.liquido)) melhor = { a, q, liquido, ganho, custo };
      }
      if (!melhor) continue;
      const { a, q, ganho, custo } = melhor;
      const metros = Math.round(atual.dist_m - a.dist_m);
      const pa = pen(p, atual) + (q ? pen(q, a) : 0), pd = pen(p, a) + (q ? pen(q, atual) : 0);
      const lugar = metros > 0 ? `${metros} m mais perto da saída` : metros < 0 ? `${-metros} m mais longe, em endereço mais adequado` : 'mesma distância';
      const motivo = `${fmt(p.visitas_dia, 1)} visitas/dia; ${lugar}; endereço curva ${atual.curva}→${a.curva}, nível ${atual.nivel}→${a.nivel}` +
        (pa !== pd ? `; penalidade ${fmt(pa)}→${fmt(pd)} pontos` : '') +
        (q ? `; troca com ${q.sku} (${fmt(q.visitas_dia, 1)} visitas/dia)` : '; apanha de destino vazia') +
        (p.promo_fator > 1 ? `; promoção x${fmt(p.promo_fator, 1)}` : '') +
        `; ganha ${fmt(ganho / 60, 1)} min/dia, a troca leva ${fmt(custo / 60, 0)} min`;
      propostas.push({ tipo: 'TROCA', produto: p, de: atual, para: a, par: q, ganho_s_dia: ganho, custo_s: custo,
        payback_dias: ganho > 0 ? custo / ganho : null, motivo });
      nTrocas++;
      if (atual.rua !== a.rua) {
        const dv = p.visitas_dia - (q?.visitas_dia ?? 0);
        soma(ruaVis, atual.rua, -dv); soma(ruaVis, a.rua, dv);
        soma(ruaRep, atual.rua, -(reposicoesDia(p, atual, volZona) - (q ? reposicoesDia(q, atual, volZona) : 0)));
        soma(ruaRep, a.rua, reposicoesDia(p, a, volZona) - (q ? reposicoesDia(q, a, volZona) : 0));
      }
      if (q) { ocup.set(atual.id, q); onde.set(q.id, atual); mexido.add(q.id); } else ocup.delete(atual.id);
      ocup.set(a.id, p); onde.set(p.id, a); mexido.add(p.id);
    }
    for (const p of pz) { depois += t(p, onde.get(p.id)!); penDepois += pen(p, onde.get(p.id)!); }
    penDepois += penRuas();

    // decisões de apanha (independem das trocas)
    for (const p of pz) {
      if (p.bloqueado || p.visitas_dia <= 0) continue;
      const a = onde.get(p.id)!;
      const vol = a.volume_cm3 ?? volZona;
      const cuboDia = p.unidades_dia * (p.unid_cm3 ?? 0);
      if (vol > 0 && cuboDia > 0) {
        const cob = vol / cuboDia, repDia = cuboDia / vol;
        const nome = a.tamanho ? `apanha ${a.tamanho.toLowerCase()}` : 'apanha';
        if (cob < P.cobertura_min) propostas.push({ tipo: 'AUMENTAR', produto: p, de: a, para: null, par: null,
          ganho_s_dia: repDia * P.t_reposicao / 2, custo_s: P.t_troca, payback_dias: null,
          motivo: `${nome} segura só ${fmt(cob, 1)} dia de venda: ${fmt(repDia, 1)} reposições por dia` });
        else if (cob > P.cobertura_max && vols.length && vol > vols[0]) propostas.push({ tipo: 'DIMINUIR', produto: p, de: a, para: null, par: null,
          ganho_s_dia: 0, custo_s: P.t_troca, payback_dias: null,
          motivo: `${nome} segura ${fmt(cob, 0)} dias de venda: espaço parado que serve a quem gira mais` });
      }
      if (p.share_cx >= P.cx_fechada_share && p.visitas_dia * p.share_cx >= P.cx_fechada_visitas)
        propostas.push({ tipo: 'CAIXA_FECHADA', produto: p, de: a, para: null, par: null,
          ganho_s_dia: p.visitas_dia * p.share_cx * P.t_visita_fixo, custo_s: P.t_troca, payback_dias: null,
          motivo: `${fmt(p.share_cx * 100, 0)}% das linhas saem em caixa fechada (${fmt(p.visitas_dia * p.share_cx, 0)} visitas/dia)` });
      const capUn = p.unid_cm3 ? vol / p.unid_cm3 : 0;
      const motivosRot: string[] = [];
      if (p.pico >= P.rotativo_pico) motivosRot.push(`pico de ${fmt(p.pico, 1)}x a média`);
      if (p.promo_fator > 1) motivosRot.push(`promoção x${fmt(p.promo_fator, 1)}`);
      if (capUn > 0 && p.reserva_un >= P.rotativo_reserva * capUn) motivosRot.push(`reserva de ${fmt(p.reserva_un)} un. (${fmt(p.reserva_un / capUn, 1)}x a apanha)`);
      if (motivosRot.length) propostas.push({ tipo: 'ROTATIVO', produto: p, de: a, para: null, par: null,
        ganho_s_dia: 0, custo_s: P.t_troca, payback_dias: null, motivo: `Endereço rotativo: ${motivosRot.join('; ')}` });
    }
  }
  return { propostas, antes_s_dia: antes, depois_s_dia: depois, pen_antes: penAntes, pen_depois: penDepois };
}
