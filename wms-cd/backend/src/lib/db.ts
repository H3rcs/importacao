import pg from 'pg';

// NUMERIC chega como string; quantidades do WMS cabem com folga em Number (até 10^10 com 4 casas).
pg.types.setTypeParser(1700, (v) => Number(v));

export type Db = pg.PoolClient;

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://wms:wms_dev_password@localhost:5432/wms_core',
  max: Number(process.env.DB_POOL_MAX ?? 30),
});

/** Executa fn numa transação; COMMIT no sucesso, ROLLBACK em qualquer erro. */
export async function withTx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function one<T = any>(db: Db | pg.Pool, sql: string, params: unknown[] = []): Promise<T | undefined> {
  const r = await db.query(sql, params);
  return r.rows[0] as T | undefined;
}

export async function all<T = any>(db: Db | pg.Pool, sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await db.query(sql, params);
  return r.rows as T[];
}
