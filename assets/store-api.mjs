const SESSION_KEY = 'edy_demo_session';
const MIGRATION_KEY = 'edy_demo_session_upgrade';
const STORAGE_TYPES = ['localStorage', 'sessionStorage'];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STORE_UNAVAILABLE = 'A loja está temporariamente indisponível. Tente novamente.';

let sessionGeneration = 0;
let sessionRenewal;

function readLegacyMigration() {
  for (const name of STORAGE_TYPES) {
    try {
      const storage = window[name];
      const legacy = storage.getItem(SESSION_KEY)?.toLowerCase();
      if (!legacy || !UUID_V4.test(legacy)) continue;

      const [savedLegacy, savedNonce] = storage.getItem(MIGRATION_KEY)?.split('.') ?? [];
      const nonce = savedLegacy === legacy && UUID_V4.test(savedNonce) ? savedNonce : crypto.randomUUID();
      if (nonce !== savedNonce) storage.setItem(MIGRATION_KEY, `${legacy}.${nonce}`);
      return { legacy, nonce };
    } catch {
      // A sessão nova funciona com cookies, mesmo sem acesso ao armazenamento.
    }
  }
  return {};
}

function clearLegacyMigration() {
  for (const name of STORAGE_TYPES) {
    try {
      window[name].removeItem(SESSION_KEY);
      window[name].removeItem(MIGRATION_KEY);
    } catch {
      // O navegador pode restringir o acesso ao armazenamento.
    }
  }
}

class StoreRequestError extends Error {
  constructor(message, status) {
    super(message);
    this.definitive = status >= 400 && status < 500 && status !== 408 && status !== 429;
  }
}

async function sendStoreRequest(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  try {
    return await fetch(`/api/store${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body,
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new StoreRequestError(STORE_UNAVAILABLE);
  }
}

async function readStoreResponse(response) {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new StoreRequestError(data?.error || STORE_UNAVAILABLE, data ? response.status : undefined);
  }
  return data;
}

async function renewDemoSession() {
  const response = await sendStoreRequest('/session', { method: 'POST', body: JSON.stringify(readLegacyMigration()) });
  await readStoreResponse(response);
  clearLegacyMigration();
  sessionGeneration += 1;
}

function ensureDemoSession() {
  if (!sessionRenewal) {
    const renewal = navigator.locks
      ? navigator.locks.request(SESSION_KEY, renewDemoSession)
      : renewDemoSession();
    sessionRenewal = renewal.finally(() => { sessionRenewal = undefined; });
  }
  return sessionRenewal;
}

async function requestStore(path = '', { method, body } = {}) {
  const options = { method, body: JSON.stringify(body) };
  const generation = sessionGeneration;
  let response = await sendStoreRequest(path, options);
  if (response.status === 401) {
    if (generation === sessionGeneration) await ensureDemoSession();
    response = await sendStoreRequest(path, options);
  }
  return readStoreResponse(response);
}

export function getStore() {
  return requestStore();
}

export async function createOrder(items, idempotencyKey) {
  const result = await requestStore('/orders', { method: 'POST', body: { items, idempotencyKey } });
  const { order } = result;
  if (!order || !/^EDY-\d{4}$/.test(order.id) || !Number.isInteger(order.totalCents) || !Number.isInteger(order.unitCount)) {
    throw new StoreRequestError('Não foi possível verificar a confirmação do pedido. Tente novamente.');
  }
  return result;
}

export function updateOrderStatus(id, status, generation) {
  return requestStore(`/orders/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status, generation } });
}

export function createProduct(product) {
  return requestStore('/products', { method: 'POST', body: product });
}

export function updateProduct(sku, changes) {
  return requestStore(`/products/${encodeURIComponent(sku)}`, { method: 'PATCH', body: changes });
}
