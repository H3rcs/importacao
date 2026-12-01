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
  }, { prefix: '/api/v1' });

  return app;
}
