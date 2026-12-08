/**
 * Cenário fictício de um turno, no formato da Situação de Carga:
 * cargas com rota, veículo, box (1–2 e 3 reservados às lojas) e 24 h; pedidos por cliente.
 */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ROTAS = [
  'RECONCAVO', 'SERTAO', 'CHAPADA', 'LITORAL NORTE', 'SALVADOR CENTRO', 'SALVADOR ORLA', 'SUL', 'EXTREMO SUL',
  'OESTE', 'PIEMONTE', 'PARAGUACU', 'BACIA DO JACUIPE', 'SISAL', 'PORTAL DO SERTAO', 'VALE DO SAO FRANCISCO',
  'MEDIO SUDOESTE', 'BAIXO SUL', 'SUDOESTE', 'IRECE', 'NORDESTE II',
];
const CLIENTES = [
  'MERCADINHO BOA ESPERANCA', 'SUPERMERCADO SAO JORGE', 'ATACADINHO DO CENTRO', 'MERCEARIA DOIS IRMAOS',
  'SUPERMERCADO NOVA ERA', 'MINIMERCADO PRIMAVERA', 'EMPORIO SANTA RITA', 'MERCADO POPULAR VITORIA',
  'COMERCIAL SERRANA', 'MERCADINHO DA PRACA', 'SUPERMERCADO BOM JESUS', 'MERCEARIA SAO JOSE',
  'ARMAZEM DO POVO', 'MERCADINHO ESTRELA', 'SUPER LAR', 'MERCADO CENTRAL DO BAIRRO', 'MINIBOX FAMILIA',
  'MERCADINHO PONTO CERTO', 'CASA DO ATACADO', 'MERCEARIA RECANTO',
];
// sku, unidades por caixa, peso relativo da demanda (curva ABC). Substituído pelo catálogo da API quando disponível.
let SKUS: [string, number, number][] = [
  ['SKU-1001', 6, 5], ['SKU-1002', 10, 5], ['SKU-1003', 10, 5], ['SKU-1004', 20, 5], ['SKU-1005', 20, 5],
  ['SKU-1006', 20, 3], ['SKU-1007', 10, 3], ['SKU-1008', 24, 3], ['SKU-1009', 50, 3], ['SKU-1010', 20, 3],
  ['SKU-1011', 24, 2], ['SKU-1012', 4, 2], ['SKU-1013', 12, 2], ['SKU-1014', 20, 2], ['SKU-1015', 72, 2],
];
const ABC_WEIGHT: Record<string, number> = { A: 5, B: 3, C: 2 };
export function useCatalog(products: { sku: string; caixa: number; abc: string | null; deposito: string | null }[]) {
  const usable = products.filter((p) => p.deposito);
  if (usable.length) SKUS = usable.map((p) => [p.sku, Math.max(1, Math.round(Number(p.caixa))), ABC_WEIGHT[p.abc ?? 'C'] ?? 2]);
}
const VEICULOS: [string, number][] = [['CARRETA', 2], ['TRUCK', 5], ['TOCO', 4], ['MEDIO', 3], ['VUC', 2], ['LEVE', 1]];

function pick<T>(r: () => number, arr: T[]): T { return arr[Math.floor(r() * arr.length)]; }
function weighted<T>(r: () => number, arr: [T, number][]): T {
  const total = arr.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [v, w] of arr) { if ((x -= w) < 0) return v; }
  return arr[arr.length - 1][0];
}

export interface ScenarioOpts { seed: number; loads: number; shiftMinutes: number; firstNumber: number }

export function buildScenario(o: ScenarioOpts) {
  const r = rng(o.seed);
  const boxes = Array.from({ length: 35 }, (_, i) => i + 4); // 4..38 (1–3 são das lojas)
  const loads: any[] = [];
  for (let i = 0; i < o.loads; i++) {
    const store = i === 0; // uma carga de loja no box 1, como no CD
    const number = String(o.firstNumber + i);
    const box = store ? 1 : boxes[i % boxes.length];
    const nOrders = store ? 1 : 3 + Math.floor(r() * 4);
    const orders = [];
    for (let k = 0; k < nOrders; k++) {
      const nLines = 3 + Math.floor(r() * 5);
      const used = new Set<string>();
      const lines = [];
      while (lines.length < nLines) {
        const [sku, upc] = weighted(r, SKUS.map((s) => [s, s[2]] as [typeof s, number]));
        if (used.has(sku)) continue;
        used.add(sku);
        // caixas fechadas + às vezes fracionado
        const cases = 1 + Math.floor(r() * 3);
        const frac = upc > 1 && r() < 0.35 ? 1 + Math.floor(r() * (upc - 1)) : 0;
        lines.push({ sku, qty: cases * upc + frac });
      }
      const cli = store ? 'LOJA FEIRA DE SANTANA' : pick(r, CLIENTES);
      orders.push({ ref: `${number}-${String(k + 1).padStart(2, '0')}`, customerCode: `CLI-${10000 + Math.floor(r() * 900)}`,
                    customerName: cli, deliverySeq: k + 1, lines });
    }
    loads.push({
      number, route: store ? 'LOJA FEIRA DE SANTANA' : `ROTA ${100 + i} - ${pick(r, ROTAS)}`, box,
      vehicle: store ? 'LEVE' : weighted(r, VEICULOS), h24: !store && r() < 0.2, store,
      // partidas espalhadas pelo turno; cargas de 24 h saem primeiro
      departureInMinutes: Math.round(o.shiftMinutes * (0.35 + 0.65 * (i / Math.max(1, o.loads - 1)))),
      orders,
    });
  }
  return loads;
}
