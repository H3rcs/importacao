import type { FastifyInstance } from 'fastify';
import { withTx, one } from '../lib/db.js';
import { bad } from '../lib/errors.js';
import { canonical, sha256 } from '../lib/ids.js';
import { requireRole, RBAC } from '../lib/auth.js';
import { audit } from '../lib/ops.js';

const VEHICLES = ['CARRETA', 'TRUCK', 'TOCO', 'MEDIO', 'VUC', 'LEVE', 'OUTRO'];

interface ImportLine { sku: string; qty: number }
interface ImportOrder { ref: string; customerCode: string; customerName: string; deliverySeq?: number; lines: ImportLine[] }
interface ImportLoad {
  number: string; route: string; box: number; vehicle?: string; h24?: boolean; store?: boolean;
  departureInMinutes?: number; orders: ImportOrder[];
}

/**
 * Importador idempotente (Inbox). A mesma remessa (source + key) nunca entra duas vezes;
 * a mesma chave com conteúdo diferente é recusada.
 */
export default async function importRoutes(app: FastifyInstance) {
  app.post('/integrations/import/loads', { preHandler: requireRole(RBAC.importLoads) }, async (req, reply) => {
    const body = (req.body ?? {}) as { source?: string; key?: string; loads?: ImportLoad[] };
    if (!body.source || !body.key || !Array.isArray(body.loads) || !body.loads.length) {
      throw bad('IMPORT_INVALID', 'Envie source, key e ao menos uma carga.');
    }
    const hash = sha256(canonical(body.loads));
    return withTx(async (db) => {
      const ins = await one(db,
        `INSERT INTO integration_inbox (external_source, external_event_key, payload_hash, payload)
         VALUES ($1, $2, $3, $4) ON CONFLICT (external_source, external_event_key) DO NOTHING RETURNING id`,
        [body.source, body.key, hash, JSON.stringify(body)]);
      if (!ins) {
        const prev = await one(db, 'SELECT payload_hash FROM integration_inbox WHERE external_source = $1 AND external_event_key = $2',
          [body.source, body.key]);
        if (prev.payload_hash !== hash) throw bad('IMPORT_KEY_REUSED', 'Esta remessa já foi importada com outro conteúdo.');
        reply.header('Idempotent-Replay', 'true');
        return { imported: 0, replay: true };
      }
      const wh = req.user!.warehouseId;
      const skus = await db.query('SELECT id, sku FROM products');
      const prodBySku = new Map(skus.rows.map((r: any) => [r.sku, r.id]));
      let loads = 0, orders = 0, lines = 0;
      for (const L of body.loads!) {
        const vehicle = (L.vehicle ?? 'TRUCK').toUpperCase();
        if (!VEHICLES.includes(vehicle)) throw bad('IMPORT_VEHICLE', `Veículo inválido na carga ${L.number}: ${L.vehicle}`);
        const dock = await one(db, `SELECT id FROM locations WHERE warehouse_id = $1 AND usage = 'SHIPPING_DOCK'
                                     AND NULLIF(regexp_replace(barcode, '\\D', '', 'g'), '')::int = $2`, [wh, L.box]);
        if (!dock) throw bad('IMPORT_BOX', `Box ${L.box} não existe (carga ${L.number}).`);
        const ld = await one(db,
          `INSERT INTO shipment_loads (warehouse_id, load_number, route_code, dock_location_id, vehicle_type, is_24h,
                                       is_store_load, planned_departure_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7, NOW() + make_interval(mins => $8)) RETURNING id`,
          [wh, L.number, L.route, dock.id, vehicle, !!L.h24, !!L.store, Math.round(L.departureInMinutes ?? 240)]);
        loads++;
        for (const O of L.orders) {
          const od = await one(db,
            `INSERT INTO outbound_orders (warehouse_id, load_id, external_order_ref, customer_code, customer_name, delivery_sequence, priority)
             VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
            [wh, ld.id, O.ref, O.customerCode, O.customerName, O.deliverySeq ?? 1, L.h24 ? 1 : 5]);
          orders++;
          for (const ln of O.lines) {
            const pid = prodBySku.get(ln.sku);
            if (!pid || !(ln.qty > 0)) throw bad('IMPORT_LINE', `Linha inválida no pedido ${O.ref}: ${ln.sku} x ${ln.qty}`);
            await db.query('INSERT INTO outbound_order_lines (order_id, product_id, qty_ordered) VALUES ($1,$2,$3)', [od.id, pid, ln.qty]);
            lines++;
          }
        }
      }
      await db.query('UPDATE integration_inbox SET processed_at = NOW() WHERE id = $1', [ins.id]);
      await audit(db, 'IMPORT', req.user!.id, 'LOADS_IMPORTED', req.user!.id, { source: body.source, key: body.key, loads, orders, lines });
      return { imported: loads, orders, lines };
    });
  });
}
