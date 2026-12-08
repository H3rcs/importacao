import Fastify from 'fastify';
import { ApiError, fromPg } from './lib/errors.js';
import authRoutes from './routes/auth.js';
import importRoutes from './routes/imports.js';
import waveRoutes from './routes/waves.js';
import taskRoutes from './routes/tasks.js';
import countRoutes from './routes/counts.js';
import loadingRoutes from './routes/loading.js';
import inventoryRoutes from './routes/inventory.js';
import situacaoRoutes from './routes/situacao.js';
import torreRoutes from './routes/torre.js';
import torreMapaRoutes from './routes/torre_mapa.js';
import torrePaineisRoutes from './routes/torre_paineis.js';
import slottingRoutes from './routes/slotting.js';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function buildApp(opts: { logger?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 5 * 1024 * 1024 });

  app.setErrorHandler((err, req, reply) => {
    const e = err instanceof ApiError ? err : fromPg(err);
    if (e) {
      return reply.code(e.status).send({ error: { code: e.code, message: e.message, severity: e.severity, details: e.details ?? null } });
    }
    const status = (err as any).statusCode && (err as any).statusCode < 500 ? (err as any).statusCode : 500;
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({
      error: { code: status >= 500 ? 'INTERNAL' : 'BAD_REQUEST', message: status >= 500 ? 'Erro interno. Avise a TI.' : (err as Error).message, severity: 'BLOCKING_ERROR' },
    });
  });

  app.register(async (api) => {
    await api.register(authRoutes);
    await api.register(importRoutes);
    await api.register(waveRoutes);
    await api.register(taskRoutes);
    await api.register(countRoutes);
    await api.register(loadingRoutes);
    await api.register(inventoryRoutes);
    await api.register(situacaoRoutes);
    await api.register(torreRoutes);
    await api.register(torreMapaRoutes);
    await api.register(torrePaineisRoutes);
    await api.register(slottingRoutes);
  }, { prefix: '/api/v1' });

  // Torre de controle (painel 3D no navegador): arquivos estáticos de web-control-tower/
  const WEB = fileURLToPath(new URL('../../web-control-tower/', import.meta.url));
  const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', glb: 'model/gltf-binary' };
  const serve = (name: string, reply: any) => {
    if (!/^[\w.-]+(\/[\w.-]+)*$/.test(name) || name.includes('..') || !existsSync(WEB + name)) return reply.code(404).send('não encontrado');
    return reply.type(TYPES[name.split('.').pop() ?? ''] ?? 'application/octet-stream').header('cache-control', name.endsWith('.glb') ? 'max-age=3600' : 'no-store').send(readFileSync(WEB + name));
  };
  app.get('/', async (_req, reply) => reply.redirect('/torre/'));
  app.get('/torre', async (_req, reply) => reply.redirect('/torre/'));
  app.get('/torre/', async (_req, reply) => serve('index.html', reply));
  app.get('/torre/*', async (req, reply) => serve((req.params as { '*': string })['*'], reply));

  return app;
}
