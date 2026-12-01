import { randomUUID } from 'node:crypto';

export const API = process.env.API_URL ?? 'http://localhost:3000/api/v1';

export interface ApiResult<T = any> { ok: boolean; status: number; body: T; replay: boolean }

export const stats = { requests: 0, replays: 0, wifiDrops: 0, blocking: 0, warnings: 0 };

/** Fração dos bipes em que o "Wi-Fi cai" e o coletor reenvia o MESMO bipe (mesma chave). */
const WIFI_DROP = Number(process.env.SIM_WIFI_DROP ?? 0.03);

export class Session {
  token = '';
  constructor(public badge: string, public pin: string, public name = badge, public role = '') {}

  async login() {
    const r = await raw('POST', '/rf/auth/badge-login', { badge: this.badge, pin: this.pin, deviceId: `SIM-${this.badge}` });
    if (!r.ok) throw new Error(`login ${this.badge}: ${JSON.stringify(r.body)}`);
    this.token = r.body.token;
    this.name = r.body.user.name;
    this.role = r.body.user.role;
    return this;
  }

  /** Chamada do coletor: Idempotency-Key gerada no aparelho; reenvio usa a MESMA chave. */
  async rf<T = any>(method: 'POST' | 'GET', path: string, body?: unknown): Promise<ApiResult<T>> {
    const key = randomUUID();
    const r = await raw<T>(method, path, body, this.token, key);
    if (method === 'POST' && Math.random() < WIFI_DROP) {
      // a resposta "se perdeu" no Wi-Fi: o coletor reenvia o mesmo bipe
      stats.wifiDrops++;
      const again = await raw<T>(method, path, body, this.token, key);
      if (again.replay) stats.replays++;
      return again;
    }
    return r;
  }

  get<T = any>(path: string) { return raw<T>('GET', path, undefined, this.token); }
}

async function raw<T = any>(method: string, path: string, body?: unknown, token?: string, key?: string): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  if (key) headers['idempotency-key'] = key;
  for (let attempt = 0; ; attempt++) {
    try {
      stats.requests++;
      const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await res.text();
      const json = text ? JSON.parse(text) : null;
      const sev = json?.error?.severity ?? json?.severity;
      if (sev === 'BLOCKING_ERROR') stats.blocking++;
      if (sev === 'WARNING') stats.warnings++;
      // 503 = conflito momentâneo: o coletor tenta de novo com a MESMA chave
      if (res.status === 503 && attempt < 3) { await sleep(150 * (attempt + 1)); continue; }
      return { ok: res.ok, status: res.status, body: json, replay: res.headers.get('idempotent-replay') === 'true' };
    } catch (e) {
      if (attempt >= 4) throw e;
      await sleep(300 * (attempt + 1)); // rede caiu: reenvia com a mesma chave
    }
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
