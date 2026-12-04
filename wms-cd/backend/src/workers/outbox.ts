import { appendFile } from 'node:fs/promises';
import { pool, withTx, all } from '../lib/db.js';

/**
 * Worker do Transactional Outbox (17_api_and_outbox_worker.md §2).
 * Pega eventos com SKIP LOCKED (vários workers não pegam o mesmo), publica no ERP
 * e, se falhar, reagenda com backoff exponencial; depois de MAX_ATTEMPTS vai para a DLQ.
 *
 * Nesta fase o "ERP" é simulado: grava numa linha JSON e falha de propósito em
 * ERP_FAIL_RATE dos envios, para mostrar o retry e a DLQ funcionando.
 */
const MAX_ATTEMPTS = Number(process.env.OUTBOX_MAX_ATTEMPTS ?? 6);
const FAIL_RATE = Number(process.env.ERP_FAIL_RATE ?? 0.05);
const SINK = process.env.ERP_SINK_FILE ?? '/tmp/wms-erp-sink.jsonl';

async function publishToErp(ev: any) {
  if (Math.random() < FAIL_RATE) throw new Error('ERP indisponível (simulado): HTTP 503');
  await appendFile(SINK, JSON.stringify({ id: ev.id, type: ev.event_type, aggregate: ev.aggregate_id, payload: ev.payload }) + '\n');
}

export async function outboxTick(batch = 25): Promise<{ published: number; failed: number; dead: number }> {
  const stats = { published: 0, failed: 0, dead: 0 };
  await withTx(async (db) => {
    const evs = await all(db,
      `SELECT * FROM integration_outbox
        WHERE published = FALSE AND status = 'PENDING' AND next_retry_at <= NOW()
        ORDER BY next_retry_at, id LIMIT $1 FOR UPDATE SKIP LOCKED`, [batch]);
    for (const ev of evs) {
      try {
        await publishToErp(ev);
        await db.query(`UPDATE integration_outbox SET published = TRUE, status = 'PUBLISHED', published_at = NOW(), attempts = attempts + 1 WHERE id = $1`, [ev.id]);
        stats.published++;
      } catch (e: any) {
        const attempts = ev.attempts + 1;
        if (attempts >= MAX_ATTEMPTS) {
          await db.query(`UPDATE integration_outbox SET status = 'DEAD_LETTER', attempts = $2, last_error = $3 WHERE id = $1`, [ev.id, attempts, String(e.message)]);
          stats.dead++;
        } else {
          const delay = Math.min(300, 2 ** attempts); // 2, 4, 8, 16, 32 s ... teto 5 min
          await db.query(
            `UPDATE integration_outbox SET attempts = $2, last_error = $3, next_retry_at = NOW() + make_interval(secs => $4) WHERE id = $1`,
            [ev.id, attempts, String(e.message), delay]);
          stats.failed++;
        }
      }
    }
  });
  return stats;
}

export async function sealTick() {
  const r = await pool.query('SELECT fn_seal_audit_batch(5000) AS n');
  return Number(r.rows[0].n);
}
