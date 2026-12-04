import type { FastifyInstance } from 'fastify';
import { pool, withTx } from '../lib/db.js';
import { ApiError, bad } from '../lib/errors.js';
import { newToken, sha256 } from '../lib/ids.js';
import { verifyBadgePin, requireRole, RBAC } from '../lib/auth.js';
import { audit } from '../lib/ops.js';

export default async function authRoutes(app: FastifyInstance) {
  /** Login do coletor: bipe do crachá + PIN. Devolve o token da sessão (vinculada ao aparelho). */
  app.post('/rf/auth/badge-login', async (req) => {
    const { badge, pin, deviceId } = (req.body ?? {}) as Record<string, string>;
    if (!badge || !pin) throw bad('BADGE_PIN_REQUIRED', 'Bipe o crachá e digite o PIN.');
    return withTx(async (db) => {
      const u = await verifyBadgePin(db, badge, pin);
      if (!u) throw new ApiError(401, 'INVALID_BADGE_PIN', 'Crachá ou PIN inválido.');
      const token = newToken();
      const s = await db.query(
        `INSERT INTO rf_sessions (user_id, device_id, token_hash, expires_at)
         VALUES ($1, $2, $3, NOW() + INTERVAL '12 hours') RETURNING id`,
        [u.id, String(deviceId || 'desconhecido').slice(0, 100), sha256(token)]);
      await audit(db, 'USER', u.id, 'RF_LOGIN', u.id, { deviceId: deviceId ?? null, sessionId: s.rows[0].id });
      return { token, user: { id: u.id, name: u.full_name, badge: u.badge_code, role: u.role }, severity: 'INFO' };
    });
  });

  /**
   * Elevação temporária: o coordenador bipa o próprio crachá + PIN na tela do operador.
   * Só confere e devolve quem aprovou; cada ação crítica registra actor_id + approved_by.
   */
  app.post('/rf/auth/supervisor-override', { preHandler: requireRole(RBAC.view) }, async (req) => {
    const { badge, pin } = (req.body ?? {}) as Record<string, string>;
    const s = await verifyBadgePin(pool, badge, pin);
    if (!s || !['COORDINATOR'].includes(s.role)) throw new ApiError(403, 'OVERRIDE_DENIED', 'Só coordenador autoriza esta ação.');
    return { approvedBy: { id: s.id, name: s.full_name }, severity: 'INFO' };
  });

  app.post('/rf/auth/revoke/:sessionId', { preHandler: requireRole(['COORDINATOR', 'ADMIN']) }, async (req) => {
    const { sessionId } = req.params as { sessionId: string };
    await withTx(async (db) => {
      await db.query('UPDATE rf_sessions SET revoked = TRUE WHERE id = $1', [sessionId]);
      await audit(db, 'RF_SESSION', sessionId, 'RF_SESSION_REVOKED', req.user!.id, {});
    });
    return { ok: true };
  });
}
