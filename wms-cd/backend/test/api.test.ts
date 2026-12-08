import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildApp } from '../src/app.js';
import { pool } from '../src/lib/db.js';
import { plannerTick, createReplenishments } from '../src/workers/planner.js';

const app = buildApp();
const tokens: Record<string, string> = {};

async function login(badge: string, pin: string) {
  const r = await app.inject({ method: 'POST', url: '/api/v1/rf/auth/badge-login', payload: { badge, pin, deviceId: 'teste' } });
  expect(r.statusCode).toBe(200);
  return r.json().token as string;
}

function call(who: string, method: 'GET' | 'POST', url: string, payload?: unknown, key: string | null = randomUUID()) {
  const headers: Record<string, string> = { authorization: `Bearer ${tokens[who]}` };
  if (key) headers['idempotency-key'] = key;
  return app.inject({ method, url: `/api/v1${url}`, payload: payload as any, headers });
}

async function drift(): Promise<number> {
  const sql = readFileSync(new URL('../../db/tests/10_ledger_drift.sql', import.meta.url), 'utf8')
    .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/;\s*$/, '');
  const r = await pool.query(`SELECT COUNT(*)::int AS n FROM (${sql}) d`);
  return r.rows[0].n;
}

async function importLoad(number: string, box: number, lines: { sku: string; qty: number }[][]) {
  const r = await call('coord', 'POST', '/integrations/import/loads', {
    source: 'TESTE', key: `imp-${number}`,
    loads: [{ number, route: `ROTA ${number}`, box, vehicle: 'TRUCK', departureInMinutes: 120,
      orders: lines.map((ls, i) => ({ ref: `${number}-P${i + 1}`, customerCode: `C${i}`, customerName: `CLIENTE ${i}`, deliverySeq: i + 1, lines: ls })) }],
  }, null);
  expect(r.statusCode).toBe(200);
  return (await pool.query('SELECT id FROM shipment_loads WHERE load_number = $1', [number])).rows[0].id as string;
}

/** Roda a operação de chão até a carga ficar STAGED (pickers, empilhadeira e conferente via API). */
async function workUntilStaged(loadId: string, opts: { shortFirst?: boolean } = {}) {
  let shorted = false;
  for (let round = 0; round < 60; round++) {
    const st = (await pool.query('SELECT status FROM shipment_loads WHERE id = $1', [loadId])).rows[0].status;
    if (['STAGED', 'LOADING', 'DISPATCHED'].includes(st)) return;
    await plannerTick();
    for (const [who, type] of [['forklift', 'REPLENISH'], ['picker', 'PICK'], ['picker2', 'PICK'], ['packer', 'PACK']] as const) {
      for (let k = 0; k < 40; k++) {
        const c = await call(who, 'POST', '/rf/tasks/claim', { type });
        expect(c.statusCode).toBe(200);
        const t = c.json().task;
        if (!t) break;
        if (type === 'PICK' && opts.shortFirst && !shorted && Number(t.qty_expected) > 1) {
          const s = await call(who, 'POST', `/rf/tasks/${t.id}/short-pick`, { qtyFound: Number(t.qty_expected) - 1, checkDigit: t.source_check });
          expect(s.statusCode).toBe(200);
          shorted = true;
          continue;
        }
        const r = await call(who, 'POST', `/rf/tasks/${t.id}/confirm`, { checkDigit: t.source_check });
        expect(r.statusCode, r.body).toBe(200);
      }
    }
  }
  throw new Error('carga não chegou a STAGED');
}

beforeAll(async () => {
  tokens.coord = await login('CRACHA-0100', '9999');
  tokens.picker = await login('CRACHA-0500', '1234');
  tokens.picker2 = await login('CRACHA-0501', '1234');
  tokens.packer = await login('CRACHA-0600', '1234');
  tokens.forklift = await login('CRACHA-0400', '1234');
  tokens.auditor = await login('CRACHA-0200', '1234');
  tokens.jet = await login('CRACHA-0800', '1234');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('autenticação e RBAC', () => {
  it('recusa PIN errado', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/rf/auth/badge-login', payload: { badge: 'CRACHA-0500', pin: '9999' } });
    expect(r.statusCode).toBe(401);
    expect(r.json().error.code).toBe('INVALID_BADGE_PIN');
  });
  it('sem crachá não entra', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/situacao-carga' });
    expect(r.statusCode).toBe(401);
  });
  it('separador não libera lote nem importa carga', async () => {
    const r = await call('picker', 'POST', '/integrations/import/loads', { source: 'X', key: 'y', loads: [] }, null);
    expect(r.statusCode).toBe(403);
  });
  it('separador não pega tarefa de conferência', async () => {
    const r = await call('picker', 'POST', '/rf/tasks/claim', { type: 'PACK' });
    expect(r.statusCode).toBe(403);
  });
});

describe('Idempotency-Key', () => {
  it('exige a chave nas rotas do coletor', async () => {
    const r = await call('picker', 'POST', '/rf/tasks/claim', { type: 'PICK' }, null);
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('bipe duplicado (Wi-Fi caiu) não duplica movimento; chave reusada com outro conteúdo é recusada', async () => {
    const q = (await pool.query(
      `SELECT l.barcode, p.sku FROM stock_quants q JOIN locations l ON l.id = q.location_id JOIN products p ON p.id = q.product_id
        WHERE l.usage = 'PICKING' AND q.status = 'AVAILABLE' AND q.qty_on_hand - q.qty_reserved >= 5 LIMIT 1`)).rows[0];
    const key = randomUUID();
    const before = (await pool.query(`SELECT COUNT(*)::int AS n FROM stock_moves WHERE move_kind = 'STATUS_CHANGE'`)).rows[0].n;
    const a = await call('picker', 'POST', '/rf/inventory/damage', { location: q.barcode, sku: q.sku, qty: 2 }, key);
    const b = await call('picker', 'POST', '/rf/inventory/damage', { location: q.barcode, sku: q.sku, qty: 2 }, key);
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(b.headers['idempotent-replay']).toBe('true');
    expect(b.json()).toEqual(a.json());
    const after = (await pool.query(`SELECT COUNT(*)::int AS n FROM stock_moves WHERE move_kind = 'STATUS_CHANGE'`)).rows[0].n;
    expect(after - before).toBe(1);
    const c = await call('picker', 'POST', '/rf/inventory/damage', { location: q.barcode, sku: q.sku, qty: 3 }, key);
    expect(c.statusCode).toBe(422);
    expect(c.json().error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('20 bipes simultâneos de claim nunca entregam a mesma tarefa a dois aparelhos', async () => {
    const loadId = await importLoad('T-CONC', 2, [[{ sku: 'SKU-1005', qty: 2 }, { sku: 'SKU-1009', qty: 3 }, { sku: 'SKU-1014', qty: 2 }]]);
    expect((await call('coord', 'POST', `/loads/${loadId}/release-wave`)).statusCode).toBe(200);
    const res = await Promise.all(Array.from({ length: 20 }, (_, i) => call(i % 2 ? 'picker' : 'picker2', 'POST', '/rf/tasks/claim', { type: 'PICK' })));
    const ids = res.map((r) => r.json().task?.id).filter(Boolean);
    const owners = new Map<string, Set<string>>();
    res.forEach((r, i) => { const id = r.json().task?.id; if (id) (owners.get(id) ?? owners.set(id, new Set()).get(id)!).add(i % 2 ? 'picker' : 'picker2'); });
    for (const s of owners.values()) expect(s.size).toBe(1);
    expect(ids.length).toBeGreaterThan(0);
    await workUntilStaged(loadId);
  });
});

describe('fluxo completo da carga com travas', () => {
  let loadId: string;

  it('importa a carga uma vez só (inbox idempotente)', async () => {
    loadId = await importLoad('T-0001', 3, [
      [{ sku: 'SKU-1001', qty: 3 }, { sku: 'SKU-1002', qty: 4 }],
      [{ sku: 'SKU-1003', qty: 2 }, { sku: 'SKU-1006', qty: 5 }, { sku: 'SKU-1015', qty: 2 }],
    ]);
    const again = await call('coord', 'POST', '/integrations/import/loads', {
      source: 'TESTE', key: 'imp-T-0001',
      loads: [{ number: 'T-0001', route: 'ROTA T-0001', box: 3, vehicle: 'TRUCK', departureInMinutes: 120,
        orders: [{ ref: 'T-0001-P1', customerCode: 'C0', customerName: 'CLIENTE 0', deliverySeq: 1, lines: [{ sku: 'SKU-1001', qty: 3 }, { sku: 'SKU-1002', qty: 4 }] },
                 { ref: 'T-0001-P2', customerCode: 'C1', customerName: 'CLIENTE 1', deliverySeq: 2, lines: [{ sku: 'SKU-1003', qty: 2 }, { sku: 'SKU-1006', qty: 5 }, { sku: 'SKU-1015', qty: 2 }] }] }],
    }, null);
    expect(again.json().replay).toBe(true);
  });

  it('libera o lote uma vez; a segunda é recusada pela máquina de estados', async () => {
    const r = await call('coord', 'POST', `/loads/${loadId}/release-wave`);
    expect(r.statusCode).toBe(200);
    expect(r.json().pickTasks).toBeGreaterThan(0);
    const r2 = await call('coord', 'POST', `/loads/${loadId}/release-wave`);
    expect(r2.statusCode).toBe(409);
  });

  it('endereço errado trava a tela (BLOCKING_ERROR) sem mexer no estoque', async () => {
    const c = await call('picker', 'POST', '/rf/tasks/claim', { type: 'PICK' });
    const t = c.json().task;
    const before = (await pool.query('SELECT COUNT(*)::int AS n FROM stock_moves')).rows[0].n;
    const r = await call('picker', 'POST', `/rf/tasks/${t.id}/confirm`, { checkDigit: 'XX' });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('WRONG_LOCATION');
    expect(r.json().error.severity).toBe('BLOCKING_ERROR');
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM stock_moves')).rows[0].n).toBe(before);
    const ok = await call('picker', 'POST', `/rf/tasks/${t.id}/confirm`, { checkDigit: t.source_check });
    expect(ok.statusCode).toBe(200);
  });

  it('carregar antes da conferência terminar é recusado', async () => {
    await call('packer', 'POST', `/rf/loads/${loadId}/vehicle-arrived`);
    const r = await call('packer', 'POST', `/rf/loads/${loadId}/scan-volume`, { label: 'VOL-INEXISTENTE' });
    expect(r.statusCode).toBe(404);
  });

  it('separa (com 1 ruptura), conta, confere e prepara os volumes', async () => {
    await workUntilStaged(loadId, { shortFirst: true });
    const blocked = (await pool.query(`SELECT COUNT(*)::int AS n FROM locations WHERE usage IN ('PICKING','FLOW_RACK') AND NOT is_pickable`)).rows[0].n;
    expect(blocked).toBeGreaterThan(0);
    const cc = await call('auditor', 'POST', '/rf/counts/claim', {});
    const count = cc.json().count;
    expect(count).toBeTruthy();
    expect(count.system_qty).toBeUndefined(); // contagem cega
    const sys = (await pool.query(
      `SELECT COALESCE(SUM(q.qty_on_hand),0) AS q FROM stock_quants q JOIN locations l ON l.id = q.location_id JOIN products p ON p.id = q.product_id
        WHERE l.barcode = $1 AND p.sku = $2 AND q.status = 'AVAILABLE' AND q.lpn_id IS NULL`, [count.location, count.sku])).rows[0].q;
    const s = await call('auditor', 'POST', `/rf/counts/${count.id}/submit`, { countedQty: Math.max(0, Number(sys) - 1) });
    expect(s.statusCode).toBe(200);
    expect(s.json().status).toBe('APPROVED');
    expect(await drift()).toBe(0);
  });

  it('volume de outra carga trava; fora da sequência LIFO só avisa', async () => {
    const other = (await pool.query(`SELECT x.lpn_code FROM outbound_packages pk JOIN lpns x ON x.id = pk.lpn_id WHERE pk.load_id <> $1 LIMIT 1`, [loadId])).rows[0];
    if (other) {
      const w = await call('packer', 'POST', `/rf/loads/${loadId}/scan-volume`, { label: other.lpn_code });
      expect(w.statusCode).toBe(409);
      expect(w.json().error.code).toBe('WRONG_LOAD');
    }
    const vols = (await pool.query(
      `SELECT x.lpn_code, o.delivery_sequence FROM outbound_packages pk JOIN lpns x ON x.id = pk.lpn_id JOIN outbound_orders o ON o.id = pk.order_id
        WHERE pk.load_id = $1 ORDER BY o.delivery_sequence ASC`, [loadId])).rows;
    const first = await call('packer', 'POST', `/rf/loads/${loadId}/scan-volume`, { label: vols[0].lpn_code });
    expect(first.statusCode).toBe(200);
    if (vols.some((v: any) => v.delivery_sequence > vols[0].delivery_sequence)) expect(first.json().severity).toBe('WARNING');
  });

  it('caminhão não sai com volume faltando; só o coordenador libera, com motivo', async () => {
    const blocked = await call('packer', 'POST', `/rf/loads/${loadId}/dispatch`, {});
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe('DISPATCH_BLOCKED');
    const pickerOverride = await call('packer', 'POST', `/rf/loads/${loadId}/dispatch`, { override: { badge: 'CRACHA-0500', pin: '1234', reason: 'teste de alçada' } });
    expect(pickerOverride.statusCode).toBe(403);
    const ok = await call('packer', 'POST', `/rf/loads/${loadId}/dispatch`, { override: { badge: 'CRACHA-0100', pin: '9999', reason: 'cliente autorizou entrega parcial' } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().override).toBe(true);
    const a = (await pool.query(`SELECT actor_id, approved_by FROM audit_logs WHERE action = 'DISPATCH_OVERRIDE' AND entity_id = $1`, [loadId])).rows[0];
    expect(a.approved_by).toBeTruthy();
    expect(a.approved_by).not.toBe(a.actor_id);
    expect(await drift()).toBe(0);
  });

  it('carga completa despacha sem override; Situação de Carga mostra tudo concluído', async () => {
    const id = await importLoad('T-0002', 4, [[{ sku: 'SKU-1004', qty: 2 }], [{ sku: 'SKU-1008', qty: 3 }]]);
    expect((await call('coord', 'POST', `/loads/${id}/release-wave`)).statusCode).toBe(200);
    await workUntilStaged(id);
    await call('packer', 'POST', `/rf/loads/${id}/vehicle-arrived`);
    const vols = (await pool.query(
      `SELECT x.lpn_code FROM outbound_packages pk JOIN lpns x ON x.id = pk.lpn_id JOIN outbound_orders o ON o.id = pk.order_id
        WHERE pk.load_id = $1 ORDER BY o.delivery_sequence DESC`, [id])).rows;
    for (const v of vols) expect((await call('packer', 'POST', `/rf/loads/${id}/scan-volume`, { label: v.lpn_code })).json().severity).toBe('INFO');
    const d = await call('packer', 'POST', `/rf/loads/${id}/dispatch`, {});
    expect(d.statusCode, d.body).toBe(200);
    const sit = await call('coord', 'GET', '/situacao-carga', undefined, null);
    const row = sit.json().cargas.find((c: any) => c.carga === 'T-0002');
    expect(row.status).toBe('DISPATCHED');
    expect(row.etapa).toBe('CARREGADA');
    expect(row.estado).toBe('pronta');
    for (const [sep, conf] of Object.values(row.s) as [string, string][]) {
      expect(['X', '-']).toContain(sep);
      expect(['X', '-']).toContain(conf);
    }
    expect(await drift()).toBe(0);
  });

  it('ruptura com ZERO achado não deixa a conferência pendurada (11/12)', async () => {
    const id = await importLoad('T-ZERO', 4, [[{ sku: 'SKU-1006', qty: 2 }, { sku: 'SKU-1009', qty: 3 }]]);
    expect((await call('coord', 'POST', `/loads/${id}/release-wave`)).statusCode).toBe(200);
    const c = await call('picker', 'POST', '/rf/tasks/claim', { type: 'PICK' });
    const t = c.json().task;
    expect((await call('picker', 'POST', `/rf/tasks/${t.id}/short-pick`, { qtyFound: 0, checkDigit: t.source_check })).statusCode).toBe(200);
    await workUntilStaged(id);
    const row = (await call('coord', 'GET', '/situacao-carga', undefined, null)).json().cargas.find((x: any) => x.carga === 'T-ZERO');
    expect(row.estado).toBe('pronta');
    for (const [, conf] of Object.values(row.s) as [string, string][]) expect(['X', '-']).toContain(conf);
    // a contagem aberta pela ruptura não pode ficar bloqueando o resto dos testes
    const cc = (await call('auditor', 'POST', '/rf/counts/claim', {})).json().count;
    if (cc) await call('auditor', 'POST', `/rf/counts/${cc.id}/submit`, { countedQty: 0 });
  });

  it('toda tarefa de separação cai num depósito da Situação de Carga', async () => {
    const r = await pool.query(`SELECT DISTINCT zone FROM warehouse_tasks WHERE task_type = 'PICK'
      AND zone NOT IN ('GRANDEZA','MIUDEZA','BLOCADO','PESAVEIS','NOBRE','NOBRE_GRANDEZA')`);
    expect(r.rows).toEqual([]);
  });

  it('saldo com validade abaixo do mínimo de saída não trava a carga: vira corte', async () => {
    // todo o estoque do SKU vence antes do mínimo exigido: a apanha "tem saldo", mas a alocação recusa
    await pool.query(`UPDATE products SET min_shelf_life_outbound_days = 30 WHERE sku = 'SKU-1015'`);
    await pool.query(`UPDATE lots SET expiration_date = CURRENT_DATE + 5
                       WHERE product_id = (SELECT id FROM products WHERE sku = 'SKU-1015')`);
    const id = await importLoad('T-VALID', 3, [[{ sku: 'SKU-1015', qty: 2 }, { sku: 'SKU-1001', qty: 1 }]]);
    expect((await call('coord', 'POST', `/loads/${id}/release-wave`)).statusCode).toBe(200);
    // corte pede aprovação (autonomia padrão): o sistema propõe e a carga espera a coordenação
    await plannerTick();
    const est = (await call('coord', 'GET', '/torre/estado', undefined, null)).json();
    const d = est.decisoes.pendentes.find((x: any) => x.acao === 'CUT_LINE' && x.titulo.includes('SKU-1015'));
    expect(d).toBeTruthy();
    const ap = await call('coord', 'POST', `/torre/decisoes/${d.id}/aprovar`, {});
    expect(ap.statusCode).toBe(200);
    expect(ap.json().resultado.cortados).toBe(1);
    await workUntilStaged(id);
    const line = (await pool.query(`SELECT ol.qty_shorted FROM outbound_order_lines ol JOIN outbound_orders o ON o.id = ol.order_id
      JOIN products p ON p.id = ol.product_id WHERE o.load_id = $1 AND p.sku = 'SKU-1015'`, [id])).rows[0];
    expect(Number(line.qty_shorted)).toBe(2);
    expect(await drift()).toBe(0);
  });

  it('torre: liberar lote pede aprovação; em automático o sistema libera sozinho e registra', async () => {
    const { torreTick } = await import('../src/workers/torre.js');
    const id = await importLoad('T-TORRE', 1, [[{ sku: 'SKU-1001', qty: 1 }]]);
    await torreTick();
    let est = (await call('coord', 'GET', '/torre/estado', undefined, null)).json();
    expect(est.decisoes.pendentes.some((x: any) => x.acao === 'RELEASE_WAVE' && x.load_id === id)).toBe(true);
    // separador não pode mudar a autonomia
    expect((await call('picker', 'POST', '/torre/autonomia/RELEASE_WAVE', { modo: 'AUTO' })).statusCode).toBe(403);
    expect((await call('coord', 'POST', '/torre/autonomia/RELEASE_WAVE', { modo: 'AUTO' })).statusCode).toBe(200);
    await torreTick();
    const st = (await pool.query('SELECT status FROM shipment_loads WHERE id = $1', [id])).rows[0].status;
    expect(st).toBe('WAVED');
    est = (await call('coord', 'GET', '/torre/estado', undefined, null)).json();
    expect(est.decisoes.pendentes.some((x: any) => x.load_id === id)).toBe(false);
    expect(est.decisoes.recentes.some((x: any) => x.status === 'AUTO' && x.titulo.includes('T-TORRE'))).toBe(true);
    await call('coord', 'POST', '/torre/autonomia/RELEASE_WAVE', { modo: 'APPROVAL' });
    // priorizar e passar tarefa para outro separador
    expect((await call('coord', 'POST', `/torre/cargas/${id}/prioridade`, { prioridade: 1 })).json().prioridade).toBe(1);
    const t = (await pool.query(`SELECT id, priority FROM warehouse_tasks WHERE load_id = $1 AND task_type = 'PICK'`, [id])).rows[0];
    expect(t.priority).toBe(1);
    const other = (await pool.query(`SELECT id FROM users WHERE badge_code = 'CRACHA-0501'`)).rows[0].id;
    expect((await call('coord', 'POST', `/torre/tarefas/${t.id}/atribuir`, { operadorId: other })).statusCode).toBe(200);
    const t2 = (await pool.query('SELECT status, assigned_operator_id FROM warehouse_tasks WHERE id = $1', [t.id])).rows[0];
    expect(t2).toMatchObject({ status: 'ASSIGNED', assigned_operator_id: other });
    await workUntilStaged(id);
    expect(await drift()).toBe(0);
  });

  it('torre: busca, ficha do produto, camadas e ações no endereço', async () => {
    const b = (await call('coord', 'GET', '/torre/busca?q=SKU-1001', undefined, null)).json();
    expect(b.produtos[0].sku).toBe('SKU-1001');
    const pid = b.produtos[0].id;
    const ficha = (await call('coord', 'GET', `/torre/produto/${pid}`, undefined, null)).json();
    expect(ficha.produto.sku).toBe('SKU-1001');
    expect(ficha.faces.length).toBeGreaterThan(0);
    const face = ficha.faces[0].barcode;
    const end = (await call('coord', 'GET', `/torre/busca?q=${encodeURIComponent(face)}`, undefined, null)).json();
    expect(end.enderecos.some((e: any) => e.barcode === face)).toBe(true);
    for (const t of ['abc', 'validade', 'bloqueio', 'apanha']) expect((await call('coord', 'GET', `/torre/camada?tipo=${t}`, undefined, null)).statusCode).toBe(200);
    // separador não pede contagem nem bloqueia endereço
    expect((await call('picker', 'POST', `/torre/enderecos/${encodeURIComponent(face)}/contagem`, {})).statusCode).toBe(403);
    expect((await call('coord', 'POST', `/torre/enderecos/${encodeURIComponent(face)}/contagem`, {})).statusCode).toBe(200);
    expect((await call('coord', 'POST', `/torre/enderecos/${encodeURIComponent(face)}/contagem`, {})).statusCode).toBe(409);
    const cam = (await call('coord', 'GET', '/torre/camada?tipo=bloqueio', undefined, null)).json();
    expect(cam.valores.some(([bc, v]: any) => bc === face && v === 'CONT')).toBe(true);
    expect((await call('coord', 'POST', `/torre/enderecos/${encodeURIComponent(face)}/bloqueio`, { bloquear: true })).statusCode).toBe(200);
    expect((await pool.query('SELECT is_pickable, is_putaway_allowed FROM locations WHERE barcode = $1', [face])).rows[0]).toEqual({ is_pickable: false, is_putaway_allowed: false });
    expect((await call('coord', 'POST', `/torre/enderecos/${encodeURIComponent(face)}/bloqueio`, { bloquear: false })).statusCode).toBe(200);
    expect((await pool.query('SELECT is_pickable FROM locations WHERE barcode = $1', [face])).rows[0].is_pickable).toBe(true);
    await pool.query(`UPDATE cycle_count_tasks SET status = 'REJECTED' WHERE trigger_source = 'AD_HOC'`);
  });

  it('painéis da torre: ocupação, alertas de estoque (vencido/quarentena/parado) e proposta de slotting', async () => {
    const pn = (await call('coord', 'GET', '/torre/paineis', undefined, null)).json();
    expect(pn.ocupacao.posicoes).toBeGreaterThan(0);
    expect(pn.ocupacao.ocupadas + pn.ocupacao.livres).toBe(pn.ocupacao.posicoes);
    for (const t of ['vencido', 'vence7', 'quarentena', 'avaria', 'parado']) expect(pn.alertas[t].n).toBe(pn.alertas[t].itens.length <= 400 ? pn.alertas[t].itens.length : pn.alertas[t].n);
    // vencido e quarentena ficam fora da reposição (só AVAILABLE desce do pulmão)
    const bloq = await pool.query(`SELECT COUNT(*)::int AS n FROM stock_quants WHERE status IN ('EXPIRED','QC_HOLD') AND qty_reserved > 0`);
    expect(bloq.rows[0].n).toBe(0);
    expect(pn.alertas.avaria.n).toBeGreaterThan(0);
    const sl = (await call('coord', 'GET', '/torre/slotting', undefined, null)).json();
    expect(sl.resumo.horas_dia_depois).toBeLessThanOrEqual(sl.resumo.horas_dia_antes);
    const trocas = sl.etapas.flatMap((e: any) => e.trocas);
    expect(trocas.every((t: any) => t.ganho > 0 && t.ganho * 30 > t.custo)).toBe(true);
    // aprovar e executar uma troca: o estoque muda de apanha pelo Kardex e a regra de apanha acompanha
    if (trocas.length) {
      const t = trocas[0];
      expect((await call('coord', 'POST', `/torre/slotting/propostas/${t.id}/aprovar`, {}, null)).statusCode).toBe(200);
      const ex = (await call('coord', 'POST', '/torre/slotting/executar', {}, null)).json();
      expect(ex.feitas + ex.puladas).toBe(1);
      if (ex.feitas) {
        const r = await pool.query(`SELECT l.barcode FROM sku_location_rules r JOIN locations l ON l.id = r.location_id JOIN products p ON p.id = r.product_id WHERE p.sku = $1 AND l.usage = 'PICKING'`, [t.sku]);
        expect(r.rows.map((x: any) => x.barcode)).toContain(t.para);
      }
    }
  });

  it('reposição real: empilhadeira desce, jet repõe, sobra volta e a empilhadeira sobe no mesmo endereço', async () => {
    // palete lacrado no pulmão + tag no chão do mesmo prédio
    const p = (await pool.query(
      `SELECT q.product_id, q.lpn_id, q.location_id, q.qty_on_hand, l.aisle, l.bay, l.zone, l.warehouse_id
         FROM stock_quants q JOIN locations l ON l.id = q.location_id JOIN lpns x ON x.id = q.lpn_id
        WHERE l.usage = 'BULK_STORAGE' AND x.status = 'SEALED' AND q.qty_on_hand > 2 AND q.qty_reserved = 0 AND q.status = 'AVAILABLE'
          AND EXISTS (SELECT 1 FROM sku_location_rules r WHERE r.product_id = q.product_id)
          AND NOT EXISTS (SELECT 1 FROM warehouse_tasks t WHERE t.lpn_id = q.lpn_id AND t.status IN ('PENDING','ASSIGNED','IN_PROGRESS'))
        LIMIT 1`)).rows[0];
    expect(p).toBeTruthy();
    // tag no chão de todo prédio de pulmão onde há palete do produto (o planejador escolhe o palete por FEFO)
    await pool.query(`INSERT INTO locations (warehouse_id, barcode, usage, zone, aisle, bay, level, position, check_digit)
                      SELECT DISTINCT l.warehouse_id, 'TAG-' || l.aisle || '-' || l.bay, 'TRANSIT'::location_usage, l.zone, l.aisle, l.bay, '00', '00', '77'
                        FROM stock_quants q JOIN locations l ON l.id = q.location_id
                       WHERE q.product_id = $1 AND l.usage = 'BULK_STORAGE'
                      ON CONFLICT (barcode) DO NOTHING`, [p.product_id]);
    await pool.query(`UPDATE warehouse_tasks SET status = 'CANCELLED' WHERE product_id = $1 AND status IN ('PENDING','ASSIGNED')`, [p.product_id]);
    const face = (await pool.query('SELECT location_id FROM sku_location_rules WHERE product_id = $1', [p.product_id])).rows[0].location_id;
    const faceQty = async () => Number((await pool.query('SELECT COALESCE(SUM(qty_on_hand),0) AS q FROM stock_quants WHERE location_id = $1 AND product_id = $2', [face, p.product_id])).rows[0].q);
    const before = await faceQty();
    const r = await createReplenishments(p.product_id, 1, 1, 1);
    expect(r.count).toBe(1);
    const vd = (await pool.query(`SELECT t.lpn_id, t.source_location_id, (SELECT SUM(qty_on_hand) FROM stock_quants q WHERE q.lpn_id = t.lpn_id) AS q
                                    FROM warehouse_tasks t WHERE t.product_id = $1 AND t.task_type = 'VERT_DOWN' AND t.status = 'PENDING'`, [p.product_id])).rows[0];
    expect(vd).toBeTruthy();
    const run = async (who: string, type: string) => {
      const c = (await call(who, 'POST', '/rf/tasks/claim', { type })).json();
      expect(c.task?.task_type).toBe(type);
      const ok = await call(who, 'POST', `/rf/tasks/${c.task.id}/confirm`, { checkDigit: c.task.source_check });
      expect(ok.statusCode).toBe(200);
      return ok.json();
    };
    // o separador não faz movimento horizontal
    expect((await call('picker', 'POST', '/rf/tasks/claim', { type: 'HORIZ' })).statusCode).toBe(403);
    await run('forklift', 'VERT_DOWN');
    const h = await run('jet', 'HORIZ');
    expect(h.reposto).toBe(1);
    expect(h.sobra).toBe(true);
    expect(await faceQty()).toBe(before + 1);
    await run('forklift', 'VERT_UP');
    // a sobra voltou para o MESMO endereço de pulmão, com 1 unidade a menos
    const back = (await pool.query('SELECT location_id, SUM(qty_on_hand) AS q FROM stock_quants WHERE lpn_id = $1 AND qty_on_hand > 0 GROUP BY 1', [vd.lpn_id])).rows;
    expect(back.length).toBe(1);
    expect(back[0].location_id).toBe(vd.source_location_id);
    expect(Number(back[0].q)).toBe(Number(vd.q) - 1);
    expect(await drift()).toBe(0);
  });

  it('separação por mapa: o separador recebe o mapa inteiro (CARGA.DEPÓSITO.PALETE) e segue o caminho', async () => {
    const id = await importLoad('T-MAPA', 5, [[{ sku: 'SKU-1001', qty: 1 }, { sku: 'SKU-1002', qty: 1 }, { sku: 'SKU-1003', qty: 1 }]]);
    const rel = await call('coord', 'POST', `/loads/${id}/release-wave`);
    expect(rel.statusCode).toBe(200);
    await plannerTick();
    const ts = (await pool.query(`SELECT mapa FROM warehouse_tasks WHERE load_id = $1 AND task_type = 'PICK'`, [id])).rows;
    expect(ts.length).toBeGreaterThan(0);
    expect(ts.every((t: any) => /^T-MAPA\.\d\d\.\d+$/.test(t.mapa))).toBe(true);
    const c = (await call('picker2', 'POST', '/rf/tasks/claim', { type: 'PICK' })).json();
    const mapa = c.task.mapa;
    const doMapa = (await pool.query(`SELECT status, assigned_operator_id FROM warehouse_tasks WHERE mapa = $1`, [mapa])).rows;
    expect(doMapa.every((t: any) => t.status === 'ASSIGNED' && t.assigned_operator_id === doMapa[0].assigned_operator_id)).toBe(true);
    await workUntilStaged(id);
    expect(await drift()).toBe(0);
  });

  it('o banco recusa salto de estado mesmo vindo de fora da API', async () => {
    const id = await importLoad('T-0003', 2, [[{ sku: 'SKU-1001', qty: 1 }]]);
    await expect(pool.query(`UPDATE shipment_loads SET status = 'DISPATCHED' WHERE id = $1`, [id])).rejects.toThrow(/FSM_VIOLATION/);
  });
});
