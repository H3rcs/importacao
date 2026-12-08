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
 * As funções de cálculo são puras (sem banco) para poderem ser testadas e trocadas.
 * A demanda vem de uma fonte plugável: ERP (tabela slot_demanda) > linhas de pedido do WMS > estimativa pela curva ABC.
 */

export type Params = Record<string, number>;

export interface Apanha {
  id: string; barcode: string; zona: string; rua: number | null; predio: number | null; nivel: number;
  volume_cm3: number | null; tamanho: string | null; dist_m: number;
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

export function otimizar(produtos: Produto[], apanhas: Apanha[], P: Params) {
  const porId = new Map(apanhas.map((a) => [a.id, a]));
  const zonas = [...new Set(apanhas.map((a) => a.zona))];
  const propostas: Proposta[] = [];
  let antes = 0, depois = 0;
  const limite = P.max_trocas;

  for (const z of zonas) {
    const az = apanhas.filter((a) => a.zona === z).sort((x, y) => x.dist_m - y.dist_m);
    const vols = az.map((a) => a.volume_cm3).filter((v): v is number => !!v).sort((x, y) => x - y);
    const volZona = vols.length ? vols[Math.floor(vols.length / 2)] : 0;
    const distMax = az.length ? az[az.length - 1].dist_m : 0;
    const ocup = new Map<string, Produto>();             // apanha -> produto (estado durante a busca)
    const onde = new Map<string, Apanha>();              // produto -> apanha
    const pz = produtos.filter((p) => p.zona === z && p.apanha_id && porId.has(p.apanha_id));
    for (const p of pz) { const a = porId.get(p.apanha_id!)!; ocup.set(a.id, p); onde.set(p.id, a); }
    const c = (p: Produto, a: Apanha) => custoDia(p, a, P, volZona, distMax);
    for (const p of pz) antes += c(p, onde.get(p.id)!);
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
        if (a.dist_m >= atual.dist_m) break;                               // só olha apanhas melhores que a atual
        if (!elegivel(p, a)) continue;
        const q = ocup.get(a.id) ?? null;
        if (q && (q.bloqueado || mexido.has(q.id) || !elegivel(q, atual))) continue;
        const ganho = q ? cAtual + c(q, a) - c(p, a) - c(q, atual) : cAtual - c(p, a);
        if (ganho <= 0) continue;
        const custo = (q ? 2 : 1) * P.t_troca * (1 + P.fator_troca_recente * (p.trocas_90d + (q?.trocas_90d ?? 0)));
        const liquido = ganho * P.horizonte_dias - custo;
        if (liquido > 0 && (!melhor || liquido > melhor.liquido)) melhor = { a, q, liquido, ganho, custo };
      }
      if (!melhor) continue;
      const { a, q, ganho, custo } = melhor;
      const metros = Math.round(atual.dist_m - a.dist_m);
      const motivo = `${fmt(p.visitas_dia, 1)} visitas/dia; ${metros} m mais perto da saída` +
        (q ? `; troca com ${q.sku} (${fmt(q.visitas_dia, 1)} visitas/dia)` : '; apanha de destino vazia') +
        (p.promo_fator > 1 ? `; promoção x${fmt(p.promo_fator, 1)}` : '') +
        `; ganha ${fmt(ganho / 60, 1)} min/dia, a troca leva ${fmt(custo / 60, 0)} min`;
      propostas.push({ tipo: 'TROCA', produto: p, de: atual, para: a, par: q, ganho_s_dia: ganho, custo_s: custo,
        payback_dias: ganho > 0 ? custo / ganho : null, motivo });
      nTrocas++;
      if (q) { ocup.set(atual.id, q); onde.set(q.id, atual); mexido.add(q.id); } else ocup.delete(atual.id);
      ocup.set(a.id, p); onde.set(p.id, a); mexido.add(p.id);
    }
    for (const p of pz) depois += c(p, onde.get(p.id)!);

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
  return { propostas, antes_s_dia: antes, depois_s_dia: depois };
}
