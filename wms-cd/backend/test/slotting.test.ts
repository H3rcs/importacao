import { describe, it, expect } from 'vitest';
import { otimizar, elegivel, custoDia, fazDistancia, type Apanha, type Produto } from '../src/lib/slotting.js';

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
});
