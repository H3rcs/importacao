import { Session, sleep } from './api.js';

/** Velocidade do relógio: 2 = tudo acontece no dobro da velocidade. */
export const SPEED = Number(process.env.SIM_SPEED ?? 1);
/** Ritmo: multiplica as durações (3 = ritmo real do CD na Torre). */
const RITMO = Number(process.env.SIM_RITMO ?? 1);
/** Velocidade controlada pela Torre (0 = pausa). Começa com SIM_SPEED e é atualizada por followSpeed(). */
export const clock = { speed: SPEED };
export async function wait(minMs: number, maxMs: number) {
  let left = (minMs + Math.random() * (maxMs - minMs)) * RITMO;   // em "ms de operação"
  while (left > 0) {
    if (clock.speed <= 0) { await sleep(400); continue; }
    const step = Math.min(left / clock.speed, 400);
    await sleep(step); left -= step * clock.speed;
  }
}
/** Lê na Torre a velocidade escolhida pelo coordenador (pausar, 1x, 2x, 4x, 10x). */
export function followSpeed(s: Session) {
  const tick = async () => {
    try { const r = await s.rf('GET', '/torre/simulacao'); if (r.ok) clock.speed = Number(r.body.velocidade); } catch { /* segue */ }
    setTimeout(tick, 2000);
  };
  tick();
}

export type Event = { at: Date; kind: 'info' | 'warn' | 'bad'; text: string };
export const events: Event[] = [];
export function log(kind: Event['kind'], text: string) {
  events.push({ at: new Date(), kind, text });
  if (events.length > 200) events.shift();
}

export const world = {
  running: true,
  /** Falta física que o sistema ainda não sabe: chave "endereço|sku" -> unidades sumidas. */
  phantom: new Map<string, number>(),
  counters: { picks: 0, packs: 0, replenish: 0, shorts: 0, counts: 0, damages: 0, wrongScans: 0, overrides: 0, blockedDispatch: 0, wrongLoad: 0 },
  /** Cargas em que um volume vai "sumir" no carregamento (para mostrar a trava da doca). */
  lostVolumeLoads: new Set<string>(),
  /** Carga em que o motorista atrasa. */
  lateDriverLoads: new Set<string>(),
};

const SHORT_RATE = Number(process.env.SIM_SHORT_RATE ?? 0.025);
const DAMAGE_RATE = Number(process.env.SIM_DAMAGE_RATE ?? 0.01);
const WRONG_SCAN_RATE = Number(process.env.SIM_WRONG_SCAN_RATE ?? 0.03);

/** Separador: pega a próxima tarefa, anda até o endereço, bipa o dígito e confirma. */
export async function picker(s: Session) {
  while (world.running) {
    const c = await s.rf('POST', '/rf/tasks/claim', { type: 'PICK' });
    const t = c.body?.task;
    if (!t) { await wait(1500, 3000); continue; }
    await wait(5000, 11000); // deslocamento + coleta
    if (Math.random() < WRONG_SCAN_RATE) {
      const w = await s.rf('POST', `/rf/tasks/${t.id}/confirm`, { checkDigit: '00' === t.source_check ? '01' : '00' });
      if (w.body?.error?.code === 'WRONG_LOCATION') { world.counters.wrongScans++; log('warn', `${s.name} bipou endereço errado em ${t.source}: tela travada, rebipou`); }
      await wait(1500, 3000);
    }
    const key = `${t.source}|${t.sku}`;
    const missing = world.phantom.get(key) ?? 0;
    if (missing > 0 || Math.random() < SHORT_RATE) {
      const expected = Number(t.qty_expected);
      const gone = missing > 0 ? Math.min(missing, expected) : Math.max(1, Math.ceil(expected * (0.3 + Math.random() * 0.5)));
      const found = Math.max(0, expected - gone);
      if (found < expected) {
        const r = await s.rf('POST', `/rf/tasks/${t.id}/short-pick`, { qtyFound: found, checkDigit: t.source_check });
        if (r.ok) {
          world.counters.shorts++;
          if (missing === 0) world.phantom.set(key, gone); // a falta física passa a existir até a contagem
          log('bad', `RUPTURA ${t.sku} em ${t.source}: achou ${found} de ${expected} (carga ${t.load_number}) → endereço bloqueado`);
          continue;
        }
      }
    }
    const r = await s.rf('POST', `/rf/tasks/${t.id}/confirm`, { checkDigit: t.source_check });
    if (r.ok) world.counters.picks++;
    else log('warn', `${s.name}: ${r.body?.error?.message ?? r.status}`);
    if (Math.random() < DAMAGE_RATE) {
      const d = await s.rf('POST', '/rf/inventory/damage', { location: t.source, sku: t.sku, qty: 1, reason: 'CAIXA_AMASSADA' });
      if (d.ok) { world.counters.damages++; log('warn', `AVARIA: ${s.name} separou 1 ${t.sku} amassado em ${t.source}`); }
    }
  }
}

/** Empilhadeira: movimento vertical (desce do pulmão para a tag no chão / sobe a sobra de volta).
 *  No layout de demonstração faz o ressuprimento antigo (pulmão direto para a apanha). */
export async function forklift(s: Session) {
  let k = 0;
  while (world.running) {
    let t: any = null;
    // alterna: sobe sobra (libera o corredor) e desce palete; cai no REPLENISH antigo se não houver
    for (const type of (k++ % 2 ? ['VERT_UP', 'VERT_DOWN', 'REPLENISH'] : ['VERT_DOWN', 'VERT_UP', 'REPLENISH'])) {
      const c = await s.rf('POST', '/rf/tasks/claim', { type });
      t = c.body?.task; if (t) break;
    }
    if (!t) { await wait(2000, 4000); continue; }
    if (t.task_type === 'VERT_DOWN' || t.task_type === 'VERT_UP') {
      await wait(8000, 13000);
      const r = await s.rf('POST', `/rf/tasks/${t.id}/confirm`, { checkDigit: t.source_check });
      if (r.ok) { world.counters.replenish++; log('info', t.task_type === 'VERT_DOWN'
        ? `Mov. vertical: ${s.name} desceu ${t.lpn_code} (${t.sku}) de ${t.source} para o chão`
        : `Mov. vertical: ${s.name} subiu a sobra ${t.lpn_code} de volta para ${t.dest}`); }
      else log('warn', `${s.name}: ${r.body?.error?.message ?? r.status}`);
      continue;
    }
    await wait(9000, 16000);
    const r = await s.rf('POST', `/rf/tasks/${t.id}/confirm`, { checkDigit: t.source_check });
    if (r.ok) { world.counters.replenish++; log('info', `Ressuprimento: ${t.lpn_code} (${t.sku}) desceu de ${t.source} para ${t.dest}`); }
    else log('warn', `${s.name}: ${r.body?.error?.message ?? r.status}`);
  }
}

/** Conferente: confere o item no checkout do depósito dele (Miudeza e Nobre têm checkout). */
export async function packer(s: Session, zone: string | null) {
  while (world.running) {
    const c = await s.rf('POST', '/rf/tasks/claim', { type: 'PACK', zone });
    const t = c.body?.task;
    if (!t) { await wait(1500, 3000); continue; }
    await wait(2500, 6000);
    const r = await s.rf('POST', `/rf/tasks/${t.id}/confirm`, {});
    if (r.ok) world.counters.packs++;
  }
}

/** Auditor: contagem cega dos endereços bloqueados por ruptura. */
export async function auditor(s: Session) {
  while (world.running) {
    const c = await s.rf('POST', '/rf/counts/claim', {});
    const k = c.body?.count;
    if (!k) { await wait(3000, 6000); continue; }
    await wait(6000, 12000);
    // mundo físico: o que existe = o que o sistema tem - o que sumiu
    const loc = await s.get(`/inventory/location/${encodeURIComponent(k.location)}`);
    const sys = (loc.body?.quants ?? []).filter((q: any) => q.sku === k.sku && q.status === 'AVAILABLE' && !q.lpn_code)
      .reduce((a: number, q: any) => a + Number(q.qty_on_hand), 0);
    const key = `${k.location}|${k.sku}`;
    const counted = Math.max(0, sys - (world.phantom.get(key) ?? 0));
    const r = await s.rf('POST', `/rf/counts/${k.id}/submit`, { countedQty: counted });
    if (r.ok) {
      world.counters.counts++;
      world.phantom.delete(key);
      log(r.body.status === 'APPROVED' ? 'info' : 'warn',
        `Contagem ${k.location} ${k.sku}: ${counted} un. (dif. ${r.body.variance}) → ${r.body.status === 'APPROVED' ? 'endereço liberado' : 'aguarda alçada do coordenador'}`);
    }
  }
}

/** Carregador: encosta o veículo, bipa os volumes em ordem LIFO e despacha. */
export async function loader(s: Session, coordBadge: { badge: string; pin: string }, claimed: Set<string>) {
  while (world.running) {
    const sit = await s.get('/situacao-carga');
    const ready = (sit.body?.cargas ?? []).filter((c: any) => ['STAGED', 'LOADING'].includes(c.status) && !claimed.has(c.id));
    const L = ready[0];
    if (!L) { await wait(2000, 4000); continue; }
    claimed.add(L.id);
    try {
      if (world.lateDriverLoads.has(L.carga)) { log('warn', `Carga ${L.carga}: motorista atrasado, box ${L.box} parado`); await wait(25000, 35000); }
      await s.rf('POST', `/rf/loads/${L.id}/vehicle-arrived`, {});
      log('info', `Carga ${L.carga}: ${L.veiculo} encostou no box ${L.box}`);
      const vols = (await s.get(`/loads/${L.id}/volumes`)).body ?? [];
      const lose = world.lostVolumeLoads.has(L.carga) && vols.length > 1 ? vols[vols.length - 1].label : null;
      if (Math.random() < 0.25) {
        // bipe de volume de outra carga (erro clássico na doca)
        const other = (sit.body?.cargas ?? []).find((c: any) => c.id !== L.id && c.volumes > 0);
        if (other) {
          const ov = (await s.get(`/loads/${other.id}/volumes`)).body?.[0];
          if (ov) {
            const w = await s.rf('POST', `/rf/loads/${L.id}/scan-volume`, { label: ov.label });
            if (w.body?.error?.code === 'WRONG_LOAD') { world.counters.wrongLoad++; log('bad', `Doca ${L.box}: bipou volume da carga ${other.carga} na carga ${L.carga} → TRAVADO`); }
          }
        }
      }
      for (const v of vols) {
        if (v.carregado || v.label === lose) continue;
        await wait(1200, 2500);
        await s.rf('POST', `/rf/loads/${L.id}/scan-volume`, { label: v.label });
      }
      await wait(1500, 3000);
      let d = await s.rf('POST', `/rf/loads/${L.id}/dispatch`, {});
      if (!d.ok && d.body?.error?.code === 'DISPATCH_BLOCKED') {
        world.counters.blockedDispatch++;
        log('bad', `Carga ${L.carga}: ${d.body.error.message}`);
        await wait(6000, 10000);
        d = await s.rf('POST', `/rf/loads/${L.id}/dispatch`, {
          override: { ...coordBadge, reason: 'Volume avariado retido; cliente autorizou entrega parcial' } });
        if (d.ok) { world.counters.overrides++; log('warn', `Carga ${L.carga}: liberada pelo coordenador com motivo (auditoria)`); }
      }
      if (d.ok) log('info', `Carga ${L.carga} DESPACHADA (box ${L.box}, ${d.body.loaded}/${d.body.total} volumes)`);
      else { claimed.delete(L.id); log('warn', `Carga ${L.carga}: ${d.body?.error?.message ?? d.status}`); }
    } catch (e: any) {
      claimed.delete(L.id);
      log('warn', `Doca: ${e.message}`);
    }
  }
}

/**
 * Coordenação robô.
 *  - modo "turno" (padrão): faz o papel do coordenador humano: libera lotes em ordem de partida e aprova
 *    as decisões que a torre propõe (corte, ressuprimento, ajuste de contagem), como faria no painel;
 *  - modo "torre" (SIM_COORD=manual): não decide nada. Quem decide é você na Torre de Controle
 *    (ou o próprio sistema, nas ações que estiverem em automático).
 */
export async function coordinator(s: Session, maxActive: number, mine: () => Set<string>, manual: boolean) {
  while (world.running) {
    if (manual) { await wait(5000, 5000); continue; }
    const loads = ((await s.get('/loads')).body ?? []).filter((l: any) => mine().has(l.load_number));
    const active = loads.filter((l: any) => ['WAVED', 'PICKING', 'PACKING'].includes(l.status)).length;
    const planned = loads.filter((l: any) => l.status === 'PLANNED')
      .sort((a: any, b: any) => Number(b.is_24h) - Number(a.is_24h) || +new Date(a.planned_departure_at) - +new Date(b.planned_departure_at));
    let slots = maxActive - active;
    for (const l of planned) {
      if (slots <= 0) break;
      const r = await s.rf('POST', `/loads/${l.id}/release-wave`, {});
      if (r.ok) {
        slots--;
        log('info', `Lote liberado: carga ${l.load_number} (${r.body.pickTasks} tarefas${r.body.waitingReplenishmentQty > 0 ? ', aguardando ressuprimento' : ''})`);
      }
    }
    // contagens acima da alçada: o coordenador confere e aprova
    const pend = (await s.get('/cycle-counts/pending-approval')).body ?? [];
    for (const c of pend) {
      const r = await s.rf('POST', `/cycle-counts/${c.id}/approve`, {});
      if (r.ok) log('info', `Coordenação aprovou ajuste de contagem em ${c.location} (${c.sku})`);
    }
    // propostas da torre (corte sem estoque, ressuprimento): no turno simulado o coordenador aprova
    const est = (await s.get('/torre/estado')).body;
    for (const d of est?.decisoes?.pendentes ?? []) {
      if (!['CUT_LINE', 'REPLENISH'].includes(d.acao)) continue;
      const r = await s.rf('POST', `/torre/decisoes/${d.id}/aprovar`, {});
      if (r.ok) log(d.acao === 'CUT_LINE' ? 'bad' : 'info', `Coordenação aprovou: ${d.titulo}`);
    }
    await wait(4000, 6000);
  }
}


/** Jet: movimento horizontal — leva o palete do chão até a apanha e repõe (a sobra volta para a tag);
 *  no Nobre leva até o ponto de entrada do andar e busca a sobra de volta. O jetão leva 2 paletes. */
export async function jet(s: Session, jetao = false) {
  while (world.running) {
    const tasks: any[] = [];
    for (const type of ['HORIZ_RET', 'HORIZ']) {
      const c = await s.rf('POST', '/rf/tasks/claim', { type });
      if (c.body?.task) { tasks.push(c.body.task); break; }
    }
    if (jetao && tasks[0]?.task_type === 'HORIZ') {
      const c2 = await s.rf('POST', '/rf/tasks/claim', { type: 'HORIZ', extra: true });
      if (c2.body?.task && c2.body.task.id !== tasks[0].id) tasks.push(c2.body.task);
    }
    if (!tasks.length) { await wait(1500, 3000); continue; }
    for (const t of tasks) {
      await wait(6000, 11000);
      const r = await s.rf('POST', `/rf/tasks/${t.id}/confirm`, { checkDigit: t.source_check });
      if (r.ok) log('info', t.task_type === 'HORIZ_RET' ? `Mov. horizontal: ${s.name} trouxe a sobra ${t.lpn_code} de ${t.source} para a tag`
        : `Mov. horizontal: ${s.name} levou ${t.lpn_code} (${t.sku}) até ${t.dest}${r.body?.sobra ? ' · sobra voltou para a tag' : ''}`);
      else log('warn', `${s.name}: ${r.body?.error?.message ?? r.status}`);
    }
  }
}

/** Repositor manual do flowrack: pega o palete no ponto de entrada do andar e abastece o canal. */
export async function repositor(s: Session) {
  while (world.running) {
    const c = await s.rf('POST', '/rf/tasks/claim', { type: 'REPOS_FLOW' });
    const t = c.body?.task;
    if (!t) { await wait(1500, 3000); continue; }
    await wait(7000, 12000);
    const r = await s.rf('POST', `/rf/tasks/${t.id}/confirm`, { checkDigit: t.source_check });
    if (r.ok) log('info', `Flowrack: ${s.name} abasteceu ${t.dest} com ${t.qty_expected} un. de ${t.sku}`);
    else log('warn', `${s.name}: ${r.body?.error?.message ?? r.status}`);
  }
}

/** Auxiliares e arrumadores: trabalham no caminhão que o cantador está carregando (o coletor fica ligado). */
export async function presente(s: Session) {
  while (world.running) {
    await s.get('/situacao-carga').catch(() => null);
    await sleep(30000);
  }
}
