import { buildApp } from './app.js';
import { pool } from './lib/db.js';
import { plannerTick } from './workers/planner.js';
import { outboxTick, sealTick } from './workers/outbox.js';
import { torreTick } from './workers/torre.js';

const port = Number(process.env.PORT ?? 3000);
const app = buildApp({ logger: process.env.LOG !== '0' });

function every(ms: number, name: string, fn: () => Promise<unknown>) {
  let busy = false;
  const t = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await fn(); } catch (e) { app.log.error({ err: e }, `worker ${name} falhou`); } finally { busy = false; }
  }, ms);
  t.unref();
  return t;
}

if (process.env.WORKERS !== '0') {
  every(Number(process.env.PLANNER_MS ?? 1500), 'planner', plannerTick);
  every(Number(process.env.OUTBOX_MS ?? 1000), 'outbox', outboxTick);
  every(10000, 'audit-sealer', sealTick);
  every(Number(process.env.TORRE_MS ?? 2000), 'torre', torreTick);
}

const shutdown = async () => { await app.close(); await pool.end(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port, host: '0.0.0.0' });
