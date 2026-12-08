import type { FastifyInstance } from 'fastify';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pool, one, all } from '../lib/db.js';
import { requireRole, RBAC } from '../lib/auth.js';
import { bad, notFound } from '../lib/errors.js';
import { fazDistancia, otimizar, faixas, type Apanha, type Produto, type Params, type Faixa } from '../lib/slotting.js';

/**
 * Slotting autônomo (engine em lib/slotting.ts).
 *  GET  /torre/slotting                       -> última rodada (roda uma se não houver)
 *  POST /torre/slotting/rodar                 -> nova rodada com os dados de agora
 *  POST /torre/slotting/propostas/:id/:acao   -> aprovar | adiar | bloquear (bloquear tira o produto das próximas rodadas)
 *  GET  /torre/slotting/parametros            -> parâmetros da engine
 *  POST /torre/slotting/parametros            -> { chave: valor, ... }
 *  GET  /torre/slotting/penalidades           -> faixas de penalidade (endereço e rua)
 *  POST /torre/slotting/penalidades           -> [{ escopo, criterio, chave, x, y, p_ate, p_entre, p_acima }, ...]
 *
 * Fonte da demanda, em ordem: ERP (slot_demanda) > linhas de pedido do WMS > estimativa pela curva ABC cadastrada.
 */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const LAYOUT = process.env.LAYOUT ?? 'cd-fsa';
const MIN_LINHAS_WMS = 1000;                                   // abaixo disso o histórico do WMS é pouco para decidir
const ESTIMATIVA_ABC: Record<string, number> = { A: 20, B: 6, C: 1.5 };   // visitas/dia por curva (só sem histórico)
const ETAPA = 25;

/** Registro na auditoria (mesma tabela das outras ações da Torre). */
const registrar = (id: string | null, acao: string, user: string, dados: Record<string, unknown>) =>
  pool.query(`INSERT INTO audit_logs (entity_type, entity_id, action, actor_id, payload) VALUES ('SLOTTING', $1, $2, $3, $4)`,
    [id ?? '00000000-0000-0000-0000-000000000000', acao, user, JSON.stringify(dados)]);

function layout() {
  const f = `${ROOT}db/layout/${LAYOUT}.layout.json`;
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf-8')) : null;
}

async function params(): Promise<Params> {
  const rows = await all(pool, 'SELECT chave, valor FROM slot_param');
  return Object.fromEntries(rows.map((r: any) => [r.chave, Number(r.valor)]));
}

async function lerFaixas(): Promise<Faixa[]> {
  return (await all(pool, `SELECT escopo, criterio, chave, x::float AS x, y::float AS y, p_ate::float AS p_ate, p_entre::float AS p_entre,
                                  p_acima::float AS p_acima, rotulo FROM slot_faixa
                            ORDER BY escopo, array_position(ARRAY['VISITAS','PESO','REPOSICAO']::varchar[], criterio),
                                     array_position(ARRAY['A','B','C','BAIXO','MEIO','ALTO','*']::varchar[], chave)`)) as Faixa[];
}

async function carregar(P: Params) {
  const dist = fazDistancia(layout());
  const aps: Apanha[] = (await all(pool,
    `SELECT id, barcode, zone AS zona, aisle, bay, level, max_volume_cm3, pick_size FROM locations
      WHERE usage = 'PICKING' AND is_pickable AND active AND aisle ~ '^[0-9]+$' AND zone IS NOT NULL`)).map((r: any) => {
    const rua = Number(r.aisle), predio = Number(String(r.bay).replace(/\D/g, '')) || null;
    return { id: r.id, barcode: r.barcode, zona: r.zona, rua, predio, nivel: Number(r.level) || 1,
             volume_cm3: r.max_volume_cm3 ? Number(r.max_volume_cm3) : null, tamanho: r.pick_size, dist_m: dist(r.zona, rua, predio) };
  });

  const base: any[] = await all(pool,
    `SELECT p.id, p.sku, p.description AS nome, COALESCE(p.abc_class, 'C') AS abc, r.location_id, l.zone AS zona,
            cx.base_qty AS upc, cx.length_mm::bigint * cx.width_mm * cx.height_mm / 1000 AS caixa_cm3, cx.gross_weight_g
       FROM sku_location_rules r JOIN products p ON p.id = r.product_id JOIN locations l ON l.id = r.location_id
       LEFT JOIN LATERAL (SELECT * FROM product_packaging k WHERE k.product_id = p.id ORDER BY k.base_qty DESC LIMIT 1) cx ON TRUE
      WHERE l.usage = 'PICKING' AND l.aisle ~ '^[0-9]+$'`);

  // demanda: ERP > WMS > estimativa
  const dias = P.dias_demanda || 90;
  let fonte = 'ERP';
  let dem: any[] = await all(pool,
    `SELECT product_id, SUM(linhas)::float AS linhas, SUM(unidades)::float AS unidades, SUM(linhas_cx)::float AS linhas_cx,
            COUNT(DISTINCT dia)::int AS dias_com_venda,
            SUM(linhas) FILTER (WHERE dia > CURRENT_DATE - 7)::float AS linhas_7d
       FROM slot_demanda WHERE fonte = 'ERP' AND dia > CURRENT_DATE - $1::int GROUP BY product_id`, [dias]);
  let periodo = dias;
  if (dem.length) {   // divide pelos dias que o histórico cobre de fato (um arquivo de 60 dias não vira média de 90)
    const cob = await one(pool, `SELECT COUNT(DISTINCT dia)::int AS d FROM slot_demanda WHERE fonte = 'ERP' AND dia > CURRENT_DATE - $1::int`, [dias]);
    periodo = Math.max(1, Math.min(dias, cob?.d ?? dias));
  }
  if (!dem.length) {
    fonte = 'WMS';
    const span = await one(pool, `SELECT GREATEST(1, CEIL(EXTRACT(EPOCH FROM NOW() - MIN(o.created_at)) / 86400))::int AS d, COUNT(*)::int AS n
                                    FROM outbound_order_lines ol JOIN outbound_orders o ON o.id = ol.order_id
                                   WHERE o.created_at > NOW() - make_interval(days => $1::int)`, [dias]);
    if ((span?.n ?? 0) >= MIN_LINHAS_WMS) {
      periodo = Math.min(dias, span.d);
      dem = await all(pool,
        `SELECT ol.product_id, COUNT(*)::float AS linhas, SUM(ol.qty_ordered)::float AS unidades,
                COUNT(*) FILTER (WHERE cx.base_qty > 1 AND ol.qty_ordered >= cx.base_qty AND MOD(ol.qty_ordered, cx.base_qty) = 0)::float AS linhas_cx,
                COUNT(*) FILTER (WHERE o.created_at > NOW() - INTERVAL '7 days')::float AS linhas_7d
           FROM outbound_order_lines ol JOIN outbound_orders o ON o.id = ol.order_id
           LEFT JOIN LATERAL (SELECT base_qty FROM product_packaging k WHERE k.product_id = ol.product_id ORDER BY k.base_qty DESC LIMIT 1) cx ON TRUE
          WHERE o.created_at > NOW() - make_interval(days => $1::int) GROUP BY ol.product_id`, [dias]);
    } else { fonte = 'ESTIMATIVA'; dem = []; }
  }
  const demPor = new Map(dem.map((d) => [d.product_id, d]));
  const reserva = new Map((await all(pool,
    `SELECT ol.product_id, SUM(ol.qty_ordered - ol.qty_shipped)::float AS un FROM outbound_order_lines ol
       JOIN outbound_orders o ON o.id = ol.order_id WHERE o.status NOT IN ('SHIPPED','CANCELLED') GROUP BY ol.product_id`)).map((r: any) => [r.product_id, r.un]));
  const promo = new Map((await all(pool,
    `SELECT product_id, MAX(fator)::float AS f FROM slot_promocao WHERE CURRENT_DATE BETWEEN inicio - 3 AND fim GROUP BY product_id`)).map((r: any) => [r.product_id, r.f]));
  const trocas = new Map((await all(pool,
    `SELECT product_id, COUNT(*)::int AS n FROM slot_proposta WHERE tipo = 'TROCA' AND status = 'FEITA'
        AND decidido_em > NOW() - INTERVAL '90 days' GROUP BY product_id`)).map((r: any) => [r.product_id, r.n]));
  const bloq = new Set((await all(pool, 'SELECT product_id FROM slot_bloqueio')).map((r: any) => r.product_id));

  const prods: Produto[] = base.map((b) => {
    const d = demPor.get(b.id), upc = Number(b.upc) || 1;
    const pf = promo.get(b.id) ?? 1;
    let visitas: number, unidades: number, share = 0, pico = 1;
    if (fonte === 'ESTIMATIVA') { visitas = ESTIMATIVA_ABC[b.abc] ?? 1; unidades = 0; }   // sem histórico não há volume: tamanho de apanha fica de fora
    else {
      visitas = (d?.linhas ?? 0) / periodo; unidades = (d?.unidades ?? 0) / periodo;
      share = d?.linhas ? (d.linhas_cx ?? 0) / d.linhas : 0;
      pico = visitas > 0 && d?.linhas_7d != null ? (d.linhas_7d / 7) / visitas : 1;
    }
    const caixa = b.caixa_cm3 ? Number(b.caixa_cm3) : null;
    return { id: b.id, sku: b.sku, nome: b.nome, zona: b.zona, abc: b.abc, apanha_id: b.location_id,
             visitas_dia: visitas * pf, unidades_dia: unidades * pf, share_cx: share, pico,
             reserva_un: reserva.get(b.id) ?? 0, promo_fator: pf, trocas_90d: trocas.get(b.id) ?? 0, bloqueado: bloq.has(b.id),
             caixa_cm3: caixa, caixa_kg: b.gross_weight_g ? Number(b.gross_weight_g) / 1000 : null,
             unid_cm3: caixa ? caixa / upc : null, upc };
  });
  return { aps, prods, fonte, periodo };
}

/** Curva por visitas dentro de cada depósito: A até 80% das visitas acumuladas, B até 95%, C o resto. */
function curvas(prods: Produto[]) {
  const out = new Map<string, string>();
  for (const z of new Set(prods.map((p) => p.zona))) {
    const ps = prods.filter((p) => p.zona === z).sort((a, b) => b.visitas_dia - a.visitas_dia);
    const tot = ps.reduce((s, p) => s + p.visitas_dia, 0) || 1;
    let acc = 0;
    for (const p of ps) { acc += p.visitas_dia; out.set(p.id, acc / tot <= 0.8 ? 'A' : acc / tot <= 0.95 ? 'B' : 'C'); }
  }
  return out;
}

async function rodar() {
  const P = await params();
  const t0 = Date.now();
  const { aps, prods, fonte, periodo } = await carregar(P);
  const F = await lerFaixas();
  const res = otimizar(prods, aps, P, faixas(F));
  const curva = curvas(prods);
  const conta = (t: string) => res.propostas.filter((x) => x.tipo === t).length;
  const resumo = {
    fonte, periodo_dias: periodo, apanhas: aps.length, produtos: prods.length,
    trocas: conta('TROCA'), aumentar: conta('AUMENTAR'), diminuir: conta('DIMINUIR'),
    caixa_fechada: conta('CAIXA_FECHADA'), rotativo: conta('ROTATIVO'),
    horas_dia_antes: +(res.antes_s_dia / 3600).toFixed(1), horas_dia_depois: +(res.depois_s_dia / 3600).toFixed(1),
    reducao_pct: res.antes_s_dia ? Math.round((1000 * (res.antes_s_dia - res.depois_s_dia)) / res.antes_s_dia) / 10 : 0,
    penalidade_antes: Math.round(res.pen_antes), penalidade_depois: Math.round(res.pen_depois),
    penalidade_reducao_pct: res.pen_antes ? Math.round((1000 * (res.pen_antes - res.pen_depois)) / res.pen_antes) / 10 : 0,
    curva: Object.fromEntries(['A', 'B', 'C'].map((k) => [k, [...curva.values()].filter((v) => v === k).length])),
    ms: Date.now() - t0,
  };
  // grava as trocas e, de cada decisão de apanha, só as de maior ganho (o resumo guarda o total)
  const MAX_DECISOES = 200;
  const ord = (t: string) => res.propostas.filter((x) => x.tipo === t).sort((a, b) => b.ganho_s_dia - a.ganho_s_dia);
  const gravar = [...res.propostas.filter((x) => x.tipo === 'TROCA'), ...['AUMENTAR', 'CAIXA_FECHADA', 'ROTATIVO', 'DIMINUIR'].flatMap((t) => ord(t).slice(0, MAX_DECISOES))];
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = (await c.query(`INSERT INTO slot_rodada (fonte, parametros, resumo) VALUES ($1, $2, $3) RETURNING id`,
      [fonte, JSON.stringify({ ...P, faixas: F }), JSON.stringify(resumo)])).rows[0];
    const ps = gravar;
    if (ps.length) await c.query(
      `INSERT INTO slot_proposta (rodada_id, ordem, tipo, product_id, de_location_id, para_location_id, par_product_id, ganho_s_dia, custo_s, payback_dias, motivo)
       SELECT $1, * FROM unnest($2::int[], $3::text[], $4::uuid[], $5::uuid[], $6::uuid[], $7::uuid[], $8::numeric[], $9::numeric[], $10::numeric[], $11::text[])`,
      [r.id, ps.map((_, i) => i + 1), ps.map((x) => x.tipo), ps.map((x) => x.produto.id), ps.map((x) => x.de?.id ?? null),
       ps.map((x) => x.para?.id ?? null), ps.map((x) => x.par?.id ?? null), ps.map((x) => x.ganho_s_dia.toFixed(2)),
       ps.map((x) => x.custo_s.toFixed(2)), ps.map((x) => (x.payback_dias == null ? null : x.payback_dias.toFixed(2))), ps.map((x) => x.motivo)]);
    await c.query('COMMIT');
    return r.id as string;
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

/** Monta a resposta da Torre a partir da rodada gravada (o 3D pinta a curva de cada apanha antes e depois). */
async function resposta(id: string) {
  const r = await one(pool, 'SELECT id, criada_em, fonte, resumo FROM slot_rodada WHERE id = $1', [id]);
  if (!r) throw notFound('Rodada');
  const props: any[] = await all(pool,
    `SELECT sp.id, sp.ordem, sp.tipo, sp.status, sp.motivo, sp.ganho_s_dia::float AS ganho, sp.custo_s::float AS custo, sp.payback_dias::float AS payback,
            p.sku, p.description AS produto, q.sku AS par_sku, q.description AS par_produto,
            ld.barcode AS de, ld.zone AS deposito, lp.barcode AS para, ld.pick_size AS tamanho
       FROM slot_proposta sp JOIN products p ON p.id = sp.product_id LEFT JOIN products q ON q.id = sp.par_product_id
       LEFT JOIN locations ld ON ld.id = sp.de_location_id LEFT JOIN locations lp ON lp.id = sp.para_location_id
      WHERE sp.rodada_id = $1 ORDER BY sp.ordem`, [id]);
  // curva de cada apanha hoje e com as trocas propostas (para o mapa de calor)
  const P = await params();
  const { prods } = await carregar(P);
  const curva = curvas(prods);
  const ap = new Map((await all(pool, `SELECT id, barcode FROM locations WHERE usage = 'PICKING'`)).map((x: any) => [x.id, x.barcode]));
  const bcDe = new Map<string, string>();
  for (const p of prods) if (p.apanha_id && ap.has(p.apanha_id)) bcDe.set(ap.get(p.apanha_id)!, curva.get(p.id) ?? 'C');
  const antes = [...bcDe.entries()];
  const depoisM = new Map(bcDe);
  const porSku = new Map(prods.map((p) => [p.sku, curva.get(p.id) ?? 'C']));
  for (const t of props.filter((x) => x.tipo === 'TROCA' && x.status !== 'BLOQUEADA')) {
    depoisM.set(t.para, porSku.get(t.sku) ?? 'C');
    if (t.par_sku) depoisM.set(t.de, porSku.get(t.par_sku) ?? 'C'); else depoisM.delete(t.de);
  }
  const trocas = props.filter((x) => x.tipo === 'TROCA');
  const etapas: any[] = [];
  for (const dep of [...new Set(trocas.map((t) => t.deposito))]) {
    const ts = trocas.filter((t) => t.deposito === dep);
    for (let i = 0; i < ts.length; i += ETAPA) etapas.push({ deposito: dep, trocas: ts.slice(i, i + ETAPA), ganho_s: ts.slice(i, i + ETAPA).reduce((s, t) => s + t.ganho, 0) });
  }
  etapas.sort((a, b) => b.ganho_s - a.ganho_s).forEach((e, i) => (e.n = i + 1));
  return { rodada: { id: r.id, criada_em: r.criada_em, fonte: r.fonte }, resumo: r.resumo, lote: P.trocas_por_lote ?? 20, horizonte: P.horizonte_dias,
           propostas: props.filter((x) => x.tipo !== 'TROCA'), etapas, antes, depois: [...depoisM.entries()] };
}

export default async function slottingRoutes(app: FastifyInstance) {
  const view = { preHandler: requireRole(RBAC.view) };
  const coord = { preHandler: requireRole(RBAC.approve) };

  app.get('/torre/slotting', view, async () => {
    const r = await one(pool, 'SELECT id FROM slot_rodada ORDER BY criada_em DESC LIMIT 1');
    return resposta(r?.id ?? await rodar());
  });

  app.post('/torre/slotting/rodar', coord, async (req) => {
    const id = await rodar();
    await registrar(id, 'SLOTTING_RUN', req.user!.id, {});
    const out = await resposta(id);
    return { ...out, severity: 'INFO', message: `Nova rodada: ${out.resumo.trocas} trocas propostas` };
  });

  app.post('/torre/slotting/propostas/:id/:acao', coord, async (req) => {
    const { id, acao } = req.params as { id: string; acao: string };
    const st = ({ aprovar: 'APROVADA', adiar: 'ADIADA', bloquear: 'BLOQUEADA' } as Record<string, string>)[acao];
    if (!st) throw bad('ACAO', 'Ação: aprovar, adiar ou bloquear.');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Proposta');
    const p = await one(pool, `UPDATE slot_proposta SET status = $2, decidido_por = $3, decidido_em = NOW() WHERE id = $1
                               RETURNING product_id, tipo`, [id, st, req.user!.id]);
    if (!p) throw notFound('Proposta');
    if (st === 'BLOQUEADA') await pool.query(
      `INSERT INTO slot_bloqueio (product_id, motivo, user_id) VALUES ($1, 'Bloqueado pela Torre', $2) ON CONFLICT (product_id) DO NOTHING`, [p.product_id, req.user!.id]);
    await registrar(id, `SLOTTING_${st}`, req.user!.id, { tipo: p.tipo });
    return { status: st, severity: 'INFO', message: st === 'APROVADA' ? 'Proposta aprovada' : st === 'ADIADA' ? 'Proposta adiada' : 'Produto fora do slotting' };
  });

  /**
   * Executa as trocas aprovadas: o estoque da apanha muda de lugar pelo motor oficial (Kardex), e a regra de apanha
   * do produto passa a apontar para o endereço novo. Troca com tarefa aberta ou saldo reservado fica para depois.
   * (Com os coletores ligados, isto vira tarefa dirigida para a equipe; aqui o sistema faz direto.)
   */
  app.post('/torre/slotting/executar', coord, async (req) => {
    const r = await one(pool, 'SELECT id FROM slot_rodada ORDER BY criada_em DESC LIMIT 1');
    if (!r) throw notFound('Rodada');
    // lote cadenciado: as de maior ganho primeiro, até trocas_por_lote; dentro do lote, na ordem dos endereços
    // (rua, prédio, nível), para a equipe andar o mínimo de uma troca para a outra
    const P = await params();
    const lote = Math.max(1, Math.round(P.trocas_por_lote || 20));
    const aprovadas: any[] = await all(pool,
      `SELECT sp.id, sp.product_id, sp.par_product_id, sp.de_location_id, sp.para_location_id, ld.aisle, ld.bay, ld.level
         FROM slot_proposta sp JOIN locations ld ON ld.id = sp.de_location_id
        WHERE sp.rodada_id = $1 AND sp.tipo = 'TROCA' AND sp.status = 'APROVADA' ORDER BY sp.ganho_s_dia DESC, sp.ordem`, [r.id]);
    const ts = aprovadas.slice(0, lote).sort((a, b) =>
      String(a.aisle).localeCompare(String(b.aisle), 'pt-BR', { numeric: true }) || String(a.bay).localeCompare(String(b.bay), 'pt-BR', { numeric: true })
      || String(a.level).localeCompare(String(b.level), 'pt-BR', { numeric: true }));
    const restam = aprovadas.length - ts.length;
    let feitas = 0; const puladas: string[] = [];
    for (const t of ts) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const prods = [t.product_id, t.par_product_id].filter(Boolean);
        const ocup = await c.query(
          `SELECT 1 FROM warehouse_tasks WHERE product_id = ANY($1) AND status IN ('PENDING','ASSIGNED','IN_PROGRESS') LIMIT 1`, [prods]);
        const res = await c.query(
          `SELECT 1 FROM stock_quants WHERE product_id = ANY($1) AND location_id IN ($2, $3) AND qty_reserved > 0 LIMIT 1`,
          [prods, t.de_location_id, t.para_location_id]);
        if (ocup.rowCount || res.rowCount) { await c.query('ROLLBACK'); puladas.push(t.id); continue; }
        const mover = async (prod: string, de: string, para: string) => {
          const qs = (await c.query(`SELECT lot_id, status, qty_on_hand FROM stock_quants WHERE product_id = $1 AND location_id = $2 AND qty_on_hand > 0`, [prod, de])).rows;
          for (const q of qs) await c.query(
            `SELECT fn_execute_stock_move(gen_random_uuid(), 'INTERNAL_TRANSFER', $1, $2, NULL, $3, $4, $5, $5, $6, $7, 'SLOTTING', $8)`,
            [prod, q.lot_id, de, para, q.status, q.qty_on_hand, `SLOT-${t.id.slice(0, 8)}`, req.user!.id]);
          await c.query('UPDATE sku_location_rules SET location_id = $3 WHERE product_id = $1 AND location_id = $2', [prod, de, para]);
        };
        await mover(t.product_id, t.de_location_id, t.para_location_id);
        if (t.par_product_id) await mover(t.par_product_id, t.para_location_id, t.de_location_id);
        await c.query(`UPDATE slot_proposta SET status = 'FEITA', decidido_em = NOW() WHERE id = $1`, [t.id]);
        await c.query('COMMIT'); feitas++;
      } catch (e) { await c.query('ROLLBACK'); puladas.push(t.id); req.log.warn({ err: e, troca: t.id }, 'troca de slotting não executada'); }
      finally { c.release(); }
    }
    await registrar(r.id, 'SLOTTING_EXECUTE', req.user!.id, { feitas, puladas: puladas.length, restam });
    return { feitas, puladas: puladas.length, restam, severity: puladas.length ? 'WARN' : 'INFO',
             message: `${feitas} trocas feitas` + (puladas.length ? `; ${puladas.length} ficaram para depois (tarefa aberta ou saldo reservado)` : '')
               + (restam ? `; ${restam} aprovadas esperam o próximo lote` : '') };
  });

  app.get('/torre/slotting/penalidades', view, async () => lerFaixas());

  app.post('/torre/slotting/penalidades', coord, async (req) => {
    const lista = (Array.isArray(req.body) ? req.body : []) as Partial<Faixa>[];
    const atuais = new Set((await lerFaixas()).map((f) => `${f.escopo}|${f.criterio}|${f.chave}`));
    let n = 0;
    for (const f of lista) {
      const k = `${f.escopo}|${f.criterio}|${f.chave}`;
      if (!atuais.has(k)) throw bad('FAIXA', `Faixa desconhecida: ${k}`);
      const v = [f.x, f.y, f.p_ate, f.p_entre, f.p_acima].map(Number);
      if (v.some((x) => !Number.isFinite(x) || x < 0)) throw bad('FAIXA', `Valor inválido em ${k}`);
      if (v[0] > v[1]) throw bad('FAIXA', `Em ${k}, o "até" tem de ser menor que o "mais de"`);
      await pool.query(`UPDATE slot_faixa SET x = $4, y = $5, p_ate = $6, p_entre = $7, p_acima = $8
                         WHERE escopo = $1 AND criterio = $2 AND chave = $3`, [f.escopo, f.criterio, f.chave, ...v]);
      n++;
    }
    await registrar(null, 'SLOTTING_PENALIDADES', req.user!.id, { faixas: lista });
    return { atualizados: n, severity: 'INFO', message: 'Penalidades salvas. Rode o slotting de novo para valer.' };
  });

  app.get('/torre/slotting/parametros', view, async () =>
    all(pool, 'SELECT chave, valor::float AS valor, grupo, rotulo, unidade FROM slot_param ORDER BY grupo, chave'));

  app.post('/torre/slotting/parametros', coord, async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const atuais = new Set((await all(pool, 'SELECT chave FROM slot_param')).map((r: any) => r.chave));
    let n = 0;
    for (const [k, v] of Object.entries(body)) {
      if (!atuais.has(k)) throw bad('PARAMETRO', `Parâmetro desconhecido: ${k}`);
      const x = Number(v); if (!Number.isFinite(x) || x < 0) throw bad('PARAMETRO', `Valor inválido para ${k}`);
      await pool.query('UPDATE slot_param SET valor = $2, updated_at = NOW() WHERE chave = $1', [k, x]); n++;
    }
    await registrar(null, 'SLOTTING_PARAMS', req.user!.id, body);
    return { atualizados: n, severity: 'INFO', message: 'Parâmetros salvos. Rode o slotting de novo para valer.' };
  });
}
