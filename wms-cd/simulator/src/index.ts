import { writeFileSync } from 'node:fs';
import { Session, stats, sleep } from './api.js';
import { buildScenario, useCatalog } from './scenario.js';
import { SPEED, followSpeed, presente, events, log, world, picker, forklift, packer, auditor, loader, coordinator, jet, repositor } from './agents.js';

/**
 * SIMULADOR DE TURNO — operadores virtuais trabalhando pela API real.
 * Nada aqui mexe no banco direto: cada bipe passa por crachá+PIN, RBAC,
 * Idempotency-Key, travas de estado e o motor de estoque.
 *
 *   SIM_LOADS=24 SIM_SPEED=1 SIM_SHIFT_MIN=12 pnpm sim
 */
const LOADS = Number(process.env.SIM_LOADS ?? 24);
const SHIFT_MIN = Number(process.env.SIM_SHIFT_MIN ?? 12);
const SEED = Number(process.env.SIM_SEED ?? Date.now() % 100000);
const MAX_ACTIVE = Number(process.env.SIM_MAX_ACTIVE ?? 7);
const MAX_MINUTES = Number(process.env.SIM_MAX_MIN ?? 40);
const QUIET = process.env.SIM_QUIET === '1';
/** Modo torre: roda sem parar (o ERP manda mais cargas quando o turno esvazia) e quem decide é a Torre de Controle. */
const CONTINUOUS = process.env.SIM_CONTINUOUS === '1';
const MANUAL = process.env.SIM_COORD === 'manual';

const TEAM = {
  coord: ['CRACHA-0100', '9999'],
  pickers: ['0500', '0501', '0502', '0503', '0504', '0505', '0506', '0507', '0508', '0509', '0510', '0511', '0512', '0513', '0514', '0515', '0516', '0517'].map((n) => [`CRACHA-${n}`, '1234']),
  forklifts: ['0400', '0401', '0402'].map((n) => [`CRACHA-${n}`, '1234']),
  jets: ['0800', '0801', '0802'].map((n) => [`CRACHA-${n}`, '1234']),
  repositores: ['0900', '0901'].map((n) => [`CRACHA-${n}`, '1234']),
  packers: [['CRACHA-0600', 'MIUDEZA'], ['CRACHA-0601', 'NOBRE'], ['CRACHA-0602', null], ['CRACHA-0603', null]] as [string, string | null][],
  // equipe de carregamento: o cantador comanda a carga (bipa os volumes na porta do caminhão);
  // auxiliares e arrumadores trabalham junto com ele no mesmo caminhão
  loaders: ['0703'].map((n) => [`CRACHA-${n}`, '1234']),
  equipeCarga: ['0700', '0701', '0702', '0704', '0705'].map((n) => [`CRACHA-${n}`, '1234']),
  auditor: ['CRACHA-0200', '1234'],
};

const pad = (s: unknown, n: number) => String(s ?? '').slice(0, n).padEnd(n);
const lpad = (s: unknown, n: number) => String(s ?? '').slice(0, n).padStart(n);
const C = { r: '\x1b[31m', g: '\x1b[32m', y: '\x1b[33m', b: '\x1b[34m', dim: '\x1b[2m', bold: '\x1b[1m', x: '\x1b[0m' };
const DEP = ['GRANDEZA', 'MIUDEZA', 'BLOCADO', 'PESAVEIS', 'NOBRE', 'NOBRE_GRANDEZA'];
const DEP_SHORT = ['GRAND', 'MIUD', 'BLOC', 'PESAV', 'NOBRE', 'N.GRD'];

function cell(v: string) {
  if (v === 'X') return `${C.g}${lpad('X', 5)}${C.x}`;
  if (v === '-') return `${C.dim}${lpad('-', 5)}${C.x}`;
  return lpad(v, 5);
}

function render(sit: any, started: number) {
  const el = Math.round((Date.now() - started) / 1000);
  const out: string[] = [];
  out.push(`${C.bold}WMS · SIMULAÇÃO DE TURNO${C.x}  ${C.dim}(ambiente de demonstração – dados fictícios)${C.x}   ⏱ ${Math.floor(el / 60)}m${String(el % 60).padStart(2, '0')}s  ×${SPEED}`);
  const r = sit.resumo ?? {}, e = sit.excecoes ?? {};
  out.push(`Cargas ${r.cargas}  · prontas ${C.g}${r.prontas}${C.x}  · andamento ${r.andamento}  · não iniciadas ${r.nao_iniciadas}  · despachadas ${C.b}${r.despachadas}${C.x}  · atrasadas ${r.atrasadas ? C.r : ''}${r.atrasadas}${C.x}`);
  out.push(`Exceções: rupturas ${e.rupturas}  · contagens abertas ${e.contagens_abertas}  · na alçada ${e.contagens_alcada}  · ressuprimentos ${e.ressuprimentos}  · DLQ ERP ${e.dlq}`);
  out.push('');
  out.push(`${C.dim}${pad('CARGA', 8)} ${pad('ROTA', 24)} ${pad('VEÍC.', 7)} ${lpad('BOX', 3)} ${DEP_SHORT.map((d) => lpad(d, 11)).join('')}  ${lpad('%', 6)} ${pad('ESTADO', 11)} ${pad('GARGALO', 9)} ${pad('ETAPA', 10)} VOL${C.x}`);
  out.push(`${C.dim}${' '.repeat(46)}${DEP_SHORT.map(() => '   sep  conf').join('').slice(0, 66)}${C.x}`);
  for (const c of (sit.cargas ?? []).slice(0, 26)) {
    const est = c.estado === 'pronta' ? `${C.g}pronta${C.x}     ` : c.estado === 'andamento' ? `${C.y}andamento${C.x}  ` : pad(c.estado === 'naoIniciada' ? 'não inic.' : c.estado, 11);
    const deps = DEP.map((d) => { const v = c.s?.[d] ?? ['-', '-']; return ` ${cell(v[0])}${cell(v[1])}`; }).join('');
    const late = c.atrasada ? `${C.r}!${C.x}` : ' ';
    out.push(`${pad(c.carga, 8)} ${pad(c.nome, 24)} ${pad(c.veiculo, 7)} ${lpad(c.box, 3)}${deps}  ${lpad(c.pct, 6)} ${est} ${pad(c.gargalo ?? '', 9)} ${pad(c.etapa, 10)} ${c.volumes_carregados}/${c.volumes}${late}`);
  }
  out.push('');
  const k = world.counters;
  out.push(`Bipes: ${stats.requests} · separações ${k.picks} · conferências ${k.packs} · ressuprimentos ${k.replenish} · rupturas ${k.shorts} · contagens ${k.counts} · avarias ${k.damages}`);
  out.push(`Travas: endereço errado ${k.wrongScans} · volume de outra carga ${k.wrongLoad} · despacho bloqueado ${k.blockedDispatch} · liberado pelo coordenador ${k.overrides} · Wi-Fi caiu ${stats.wifiDrops} (reenvios sem duplicar: ${stats.replays})`);
  out.push('');
  for (const ev of events.slice(-9)) {
    const col = ev.kind === 'bad' ? C.r : ev.kind === 'warn' ? C.y : C.dim;
    out.push(`${col}${ev.at.toLocaleTimeString('pt-BR')} ${ev.text}${C.x}`);
  }
  process.stdout.write('\x1b[2J\x1b[H' + out.join('\n') + '\n');
}

async function main() {
  const coord = await new Session(TEAM.coord[0], TEAM.coord[1]).login();
  if (process.env.SIM_CONTINUOUS) followSpeed(coord);   // modo torre: a velocidade vem da Torre
  const catalog = await coord.get('/products');
  if (catalog.ok) useCatalog(catalog.body);
  const first = 7000000 + (SEED % 900) * 100;
  const scenario = buildScenario({ seed: SEED, loads: LOADS, shiftMinutes: SHIFT_MIN, firstNumber: first });
  // exceções programadas para a apresentação
  world.lostVolumeLoads.add(scenario[Math.min(5, scenario.length - 1)].number);
  world.lateDriverLoads.add(scenario[Math.min(9, scenario.length - 1)].number);

  const imp = await coord.rf('POST', '/integrations/import/loads', { source: 'SIMULADOR', key: `turno-${SEED}`, loads: scenario });
  if (!imp.ok) throw new Error(`importação: ${JSON.stringify(imp.body)}`);
  log('info', `Importadas ${imp.body.imported} cargas, ${imp.body.orders} pedidos, ${imp.body.lines} itens (cenário ${SEED})`);
  const ourLoads = new Set(scenario.map((l) => l.number));
  let batch = 0, nextNumber = first + LOADS, lastBatch = Date.now();
  /** Modo contínuo: o "ERP" manda um novo lote de cargas quando sobram poucas por despachar. */
  async function moreLoads() {
    batch++;
    const more = buildScenario({ seed: SEED + batch * 7919, loads: Math.max(6, Math.round(LOADS / 2)), shiftMinutes: SHIFT_MIN, firstNumber: nextNumber })
      .map((l, i) => ({ ...l, box: l.store ? l.box : 4 + ((batch * 7 + i) % 23) }));
    nextNumber += more.length;
    const r = await coord.rf('POST', '/integrations/import/loads', { source: 'SIMULADOR', key: `turno-${SEED}-lote-${batch}`, loads: more });
    if (r.ok) { more.forEach((l) => ourLoads.add(l.number)); log('info', `ERP mandou mais ${r.body.imported} cargas (lote ${batch})`); }
  }

  const login = (b: string[]) => new Session(b[0], b[1]).login();
  const pickers = await Promise.all(TEAM.pickers.map(login));
  const forklifts = await Promise.all(TEAM.forklifts.map(login));
  // jets e repositores só existem no banco novo (layout real); no antigo o login falha e eles ficam de fora
  const jets = (await Promise.all(TEAM.jets.map((b) => login(b).catch(() => null)))).filter(Boolean) as any[];
  const repositores = (await Promise.all(TEAM.repositores.map((b) => login(b).catch(() => null)))).filter(Boolean) as any[];
  const packers = await Promise.all(TEAM.packers.map(([b]) => new Session(b, '1234').login()));
  // banco antigo (sem o cantador): os carregadores de antes fazem o papel
  let loaders = (await Promise.all(TEAM.loaders.map((b) => login(b).catch(() => null)))).filter(Boolean) as any[];
  if (!loaders.length) loaders = await Promise.all(['0700', '0701', '0702'].map((n) => login([`CRACHA-${n}`, '1234'])));
  const equipeCarga = (await Promise.all(TEAM.equipeCarga.map((b) => login(b).catch(() => null)))).filter(Boolean) as any[];
  const aud = await login(TEAM.auditor);

  const claimed = new Set<string>();
  const jobs = [
    coordinator(coord, MAX_ACTIVE, () => ourLoads, MANUAL),
    ...pickers.map((s) => picker(s)),
    ...forklifts.map((s) => forklift(s)),
    ...jets.map((s, i) => jet(s, i === 2)),
    ...repositores.map((s) => repositor(s)),
    ...packers.map((s, i) => packer(s, TEAM.packers[i][1])),
    ...loaders.map((s) => loader(s, { badge: TEAM.coord[0], pin: TEAM.coord[1] }, claimed)),
    auditor(aud),
    ...equipeCarga.map((s) => presente(s)),
  ].map((p) => p.catch((e) => log('bad', `agente parou: ${e.message}`)));

  const started = Date.now();
  let last: any = {};
  while (CONTINUOUS || Date.now() - started < MAX_MINUTES * 60000) {
    const sit = (await coord.get('/situacao-carga')).body;
    sit.cargas = (sit.cargas ?? []).filter((c: any) => ourLoads.has(c.carga));
    last = sit;
    if (!QUIET) render(sit, started);
    const open = sit.cargas.filter((c: any) => c.status !== 'DISPATCHED').length;
    if (CONTINUOUS) { if (sit.cargas.length > 0 && open <= 4 && Date.now() - lastBatch > 60000) { lastBatch = Date.now(); await moreLoads(); } }
    else if (sit.cargas.length > 0 && open === 0) break;
    await sleep(2000);
  }
  world.running = false;
  await Promise.race([Promise.all(jobs), sleep(15000)]);

  const report = {
    cenario: SEED, velocidade: SPEED, duracao_s: Math.round((Date.now() - started) / 1000),
    cargas: last.cargas?.length, despachadas: last.cargas?.filter((c: any) => c.status === 'DISPATCHED').length,
    contadores: world.counters, rede: stats, excecoes: last.excecoes,
    cargas_detalhe: last.cargas?.map((c: any) => ({ carga: c.carga, box: c.box, veiculo: c.veiculo, status: c.status, estado: c.estado, volumes: `${c.volumes_carregados}/${c.volumes}`, s: c.s })),
  };
  const file = process.env.SIM_REPORT ?? `/tmp/wms-sim-${SEED}.json`;
  writeFileSync(file, JSON.stringify(report, null, 2));
  if (!QUIET) render(last, started);
  console.log(`\nTurno encerrado: ${report.despachadas}/${report.cargas} cargas despachadas em ${report.duracao_s}s. Relatório: ${file}`);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
