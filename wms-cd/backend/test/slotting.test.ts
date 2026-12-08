import { describe, it, expect } from 'vitest';
import { otimizar, elegivel, custoDia, fazDistancia, pontos, penalidade, faixas, type Apanha, type Produto, type Faixa } from '../src/lib/slotting.js';

const P = { vel_caminhada: 1, t_visita_fixo: 12, t_reposicao: 240, t_troca: 600, horizonte_dias: 30, fator_troca_recente: 0.5,
  max_trocas: 100, cobertura_min: 1.5, cobertura_max: 10, cx_fechada_share: 0.6, cx_fechada_visitas: 20, rotativo_pico: 3,
  rotativo_reserva: 2, peso_pesado_kg: 15, pen_pesado_alto: 20, pen_modulo_80: 60, pen_montagem: 4, dias_demanda: 90 };

const ap = (id: string, dist: number, vol: number | null = 500000): Apanha =>
  ({ id, barcode: id, zona: 'G', rua: 1, predio: 10, nivel: 1, volume_cm3: vol, tamanho: 'MEIO', dist_m: dist });
const pr = (id: string, apanha: string | null, visitas: number, extra: Partial<Produto> = {}): Produto => ({
  id, sku: id, nome: id, zona: 'G', abc: 'C', apanha_id: apanha, visitas_dia: visitas, unidades_dia: 0, share_cx: 0, pico: 1,
  reserva_un: 0, promo_fator: 1, trocas_90d: 0, bloqueado: false, caixa_cm3: 20000, caixa_kg: 5, unid_cm3: 2000, upc: 10, ...extra });

describe('engine de slotting', () => {
  it('troca o produto que mais sai para a apanha mais perto', () => {
    const r = otimizar([pr('rapido', 'longe', 50), pr('lento', 'perto', 1)], [ap('perto', 5), ap('longe', 80)], P);
    const t = r.propostas.filter((x) => x.tipo === 'TROCA');
    expect(t).toHaveLength(1);
    expect(t[0].produto.id).toBe('rapido');
    expect(t[0].para!.id).toBe('perto');
    expect(t[0].par!.id).toBe('lento');
    expect(r.depois_s_dia).toBeLessThan(r.antes_s_dia);
  });

  it('não troca quando o ganho não paga o tempo da troca', () => {
    const r = otimizar([pr('a', 'longe', 0.05), pr('b', 'perto', 0.04)], [ap('perto', 5), ap('longe', 7)], P);
    expect(r.propostas.filter((x) => x.tipo === 'TROCA')).toHaveLength(0);
  });

  it('produto bloqueado não sai do lugar', () => {
    const r = otimizar([pr('rapido', 'longe', 50, { bloqueado: true }), pr('lento', 'perto', 1)], [ap('perto', 5), ap('longe', 80)], P);
    expect(r.propostas.filter((x) => x.tipo === 'TROCA')).toHaveLength(0);
  });

  it('caixa que não cabe torna o endereço inelegível', () => {
    expect(elegivel(pr('x', null, 1, { caixa_cm3: 900000 }), ap('p', 5, 120000))).toBe(false);
    expect(elegivel(pr('x', null, 1, { caixa_cm3: 90000 }), ap('p', 5, 120000))).toBe(true);
  });

  it('troca recente encarece a próxima', () => {
    const base = otimizar([pr('r', 'longe', 3), pr('l', 'perto', 0)], [ap('perto', 5), ap('longe', 30)], P);
    const mexido = otimizar([pr('r', 'longe', 3, { trocas_90d: 6 }), pr('l', 'perto', 0, { trocas_90d: 6 })], [ap('perto', 5), ap('longe', 30)], P);
    const c = (x: typeof base) => x.propostas.find((t) => t.tipo === 'TROCA')?.custo_s ?? 0;
    expect(c(base)).toBeGreaterThan(0);
    expect(c(mexido) === 0 || c(mexido) > c(base)).toBe(true);
  });

  it('apanha que segura menos de 1,5 dia pede aumento', () => {
    const r = otimizar([pr('x', 'a', 10, { unidades_dia: 200 })], [ap('a', 5, 300000)], P);
    expect(r.propostas.some((x) => x.tipo === 'AUMENTAR')).toBe(true);
  });

  it('pico de demanda abre endereço rotativo', () => {
    const r = otimizar([pr('x', 'a', 10, { pico: 4 })], [ap('a', 5)], P);
    expect(r.propostas.some((x) => x.tipo === 'ROTATIVO')).toBe(true);
  });

  it('custo cresce com a distância', () => {
    const p = pr('x', null, 10);
    expect(custoDia(p, ap('a', 50), P, 500000, 100)).toBeGreaterThan(custoDia(p, ap('b', 5), P, 500000, 100));
  });

  it('distância usa a geometria do leiaute', () => {
    const d = fazDistancia({ rack: { bay_width_m: 1, bay_first_number: 10 },
      plan: { blocks: [{ id: 'R', x: 0, y: 10, w: 10, d: 100, aisles: [1, 2] }], boxes_band: { x: 0, y: 0, w: 10, d: 5 } } });
    expect(d('G', 1, 20)).toBeGreaterThan(d('G', 1, 10));
    expect(d('G', 1, 10)).toBeCloseTo(0 + 2.5 + 5, 5);   // fundo 0 + lateral até o centro dos boxes + frente da rua até os boxes
  });

  // ---------------------------------------------------------- penalidade (conceito da equipe do CD)
  const F: Faixa[] = [
    { escopo: 'APANHA', criterio: 'VISITAS', chave: 'A', x: 5, y: 15, p_ate: 100, p_entre: 50, p_acima: 0 },
    { escopo: 'APANHA', criterio: 'VISITAS', chave: 'C', x: 5, y: 15, p_ate: 0, p_entre: 50, p_acima: 100 },
    { escopo: 'APANHA', criterio: 'PESO', chave: 'ALTO', x: 10, y: 20, p_ate: 0, p_entre: 50, p_acima: 100 },
    { escopo: 'APANHA', criterio: 'PESO', chave: 'BAIXO', x: 10, y: 20, p_ate: 0, p_entre: 0, p_acima: 0 },
    { escopo: 'RUA', criterio: 'VISITAS', chave: '*', x: 30, y: 60, p_ate: 0, p_entre: 25, p_acima: 50 },
  ];
  const PP = { ...P, seg_por_ponto: 3, curva_a_pct: 50, curva_b_pct: 50, nivel_baixo_ate: 1, nivel_meio_ate: 3 };

  it('faixa: até x, entre x e y, mais de y', () => {
    const f = F[0];
    expect(pontos(f, 3)).toBe(100);
    expect(pontos(f, 10)).toBe(50);
    expect(pontos(f, 40)).toBe(0);
  });

  it('curva A no nível alto: produto que sai pouco e é pesado leva penalidade alta', () => {
    const a: Apanha = { ...ap('a', 5), nivel: 5, curva: 'A' };
    expect(penalidade(pr('x', null, 2, { caixa_kg: 25 }), a, faixas(F), PP, 500000)).toBe(200);
    expect(penalidade(pr('x', null, 30, { caixa_kg: 4 }), a, faixas(F), PP, 500000)).toBe(0);
  });

  it('produto pesado desce do nível alto mesmo ficando um pouco mais longe', () => {
    const alto: Apanha = { ...ap('alto', 10), nivel: 5 }, baixo: Apanha = { ...ap('baixo', 12), nivel: 1 };
    const r = otimizar([pr('pesado', 'alto', 8, { caixa_kg: 25 })], [alto, baixo], PP, faixas(F));
    const t = r.propostas.find((x) => x.tipo === 'TROCA');
    expect(t?.para?.id).toBe('baixo');
    expect(r.pen_depois).toBeLessThan(r.pen_antes);
  });

  it('não entope a rua: a penalidade de rua congestionada segura a troca', () => {
    const r1 = { ...ap('r1', 40), rua: 1 }, r2 = { ...ap('r2', 38), rua: 2 }, cheia = { ...ap('cheia', 30), rua: 2 };
    const sem = otimizar([pr('x', 'r1', 25), pr('y', 'cheia', 50)], [r1, r2, cheia], { ...PP, horizonte_dias: 1, t_troca: 1 }, faixas([]));
    const com = otimizar([pr('x', 'r1', 25), pr('y', 'cheia', 50)], [r1, r2, cheia], { ...PP, horizonte_dias: 1, t_troca: 1, seg_por_ponto: 100 }, faixas(F.slice(4)));
    expect(sem.propostas.some((t) => t.tipo === 'TROCA' && t.produto.id === 'x')).toBe(true);
    expect(com.propostas.some((t) => t.tipo === 'TROCA' && t.produto.id === 'x')).toBe(false);
  });
});
