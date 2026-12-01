import type { FastifyInstance } from 'fastify';
import { requireRole, RBAC } from '../lib/auth.js';
import { idempotent } from '../lib/idem.js';
import { releaseWave } from '../lib/actions.js';

export default async function waveRoutes(app: FastifyInstance) {
  /**
   * Libera a onda da carga: cria a onda, aloca cada linha (FEFO/FIFO, caixa fechada x fracionado)
   * e gera as tarefas de separação. O que não couber na apanha dispara ressuprimento (worker).
   */
  app.post('/loads/:id/release-wave', { preHandler: requireRole(RBAC.releaseWave) }, async (req, reply) =>
    idempotent(req, reply, 'POST /loads/:id/release-wave', async (db) => {
      const { id } = req.params as { id: string };
      return releaseWave(db, id, req.user!.id);
    }));
}
