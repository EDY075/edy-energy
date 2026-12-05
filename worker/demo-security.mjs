import { DurableObject } from 'cloudflare:workers';

export const SESSION_COOKIE = '__Host-edy-demo-session';
export const SESSION_MAX_AGE = 86400;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const WINDOW_MS = 60_000;
const LIMITS = {
  start: { total: 30, perClient: 5 },
  write: { total: 120, perClient: 30 }
};
const COOKIE_VALUE = /^([0-9a-f]{64})\.([0-9a-f]{64})$/;
const encoder = new TextEncoder();

export function randomSecret() {
  return crypto.getRandomValues(new Uint8Array(32)).toHex();
}

export async function hash(value) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))).toHex();
}

export function matchesHash(expected, actual) {
  return crypto.subtle.timingSafeEqual(encoder.encode(expected), encoder.encode(actual));
}

export function sessionCookie(id, token, expiresAt) {
  const maxAge = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  return `${SESSION_COOKIE}=${id}.${token}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`;
}

export function readSession(request, namespace) {
  const cookies = request.headers.get('Cookie')?.split(';') ?? [];
  const values = cookies.map(cookie => cookie.trim()).filter(cookie => cookie.startsWith(`${SESSION_COOKIE}=`));
  if (values.length !== 1) return null;

  const value = values[0].slice(SESSION_COOKIE.length + 1);
  const match = COOKIE_VALUE.exec(value);
  if (!match) return null;

  try {
    return { store: namespace.get(namespace.idFromString(match[1])), token: match[2] };
  } catch {
    return null;
  }
}

export function requestClient(request) {
  return hash(request.headers.get('CF-Connecting-IP') ?? 'unidentified');
}

export class DemoBudget extends DurableObject {
  async take(kind, client) {
    const { storage } = this.ctx;
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const resetAt = now - (now % WINDOW_MS) + WINDOW_MS;
      const current = storage.kv.get('budget');
      const budget = current?.resetAt === resetAt ? current : { resetAt };
      const bucket = budget[kind] ?? { total: 0, clients: {} };
      const used = bucket.clients[client] ?? 0;
      const limit = LIMITS[kind];

      if (bucket.total >= limit.total || used >= limit.perClient) {
        return Math.max(1, Math.ceil((resetAt - now) / 1000));
      }

      if (budget !== current) await storage.setAlarm(resetAt);
      bucket.total += 1;
      bucket.clients[client] = used + 1;
      budget[kind] = bucket;
      storage.kv.put('budget', budget);
      return 0;
    });
  }

  async alarm() {
    const { storage } = this.ctx;
    await this.ctx.blockConcurrencyWhile(async () => {
      const budget = storage.kv.get('budget');
      if (budget?.resetAt > Date.now()) {
        await storage.setAlarm(budget.resetAt);
      } else {
        await storage.deleteAll();
      }
    });
  }
}
