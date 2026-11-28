const SESSION_KEY = 'edy_demo_session';
const SESSION_HEADER = 'X-EDY-Demo-Session';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function readOrCreateSession() {
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      const storage = window[name];
      const saved = storage.getItem(SESSION_KEY);
      if (UUID_V4.test(saved)) return saved;

      const session = crypto.randomUUID();
      storage.setItem(SESSION_KEY, session);
      return session;
    } catch {
      // Tenta o armazenamento da aba quando o persistente está bloqueado.
    }
  }
  throw new Error('Permita o armazenamento do site para usar a loja demonstrativa.');
}

async function getDemoSession() {
  return navigator.locks
    ? navigator.locks.request(SESSION_KEY, readOrCreateSession)
    : readOrCreateSession();
}

export class StoreRequestError extends Error {
  constructor(message, status) {
    super(message);
    this.definitive = status >= 400 && status < 500 && status !== 408 && status !== 429;
  }
}

async function requestStore(path = '', { method = 'GET', body } = {}) {
  const session = await getDemoSession().catch(error => {
    throw new StoreRequestError(error.message, 400);
  });
  const headers = { Accept: 'application/json', [SESSION_HEADER]: session };
  if (body) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(`/api/store${path}`, {
      method,
      headers,
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new StoreRequestError('A loja está temporariamente indisponível. Tente novamente.');
  }

  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new StoreRequestError(
      data?.error || 'A loja está temporariamente indisponível. Tente novamente.',
      data ? response.status : undefined,
    );
  }
  return data;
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

export function updateOrderStatus(id, status) {
  return requestStore(`/orders/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status } });
}

export function createProduct(product) {
  return requestStore('/products', { method: 'POST', body: product });
}

export function updateProduct(sku, changes) {
  return requestStore(`/products/${encodeURIComponent(sku)}`, { method: 'PATCH', body: changes });
}
