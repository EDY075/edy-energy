import { DurableObject } from 'cloudflare:workers';
import { getLinePriceCents, MAX_CART_LINES, MAX_ORDER_UNITS, MAX_PACK, PRODUCTS } from '../assets/store-catalog.mjs';

const SESSION_HEADER = 'X-EDY-Demo-Session';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ORDER_PATH = /^\/api\/store\/orders\/(EDY-\d{4})$/;
const MAX_BODY_BYTES = 8192;
const MAX_DEMO_ORDERS = 100;
const PRODUCTS_BY_SKU = new Map(PRODUCTS.map(product => [product.sku, product]));
const INITIAL_INVENTORY = Object.fromEntries(PRODUCTS.map(({ sku, initialStock }) => [sku, initialStock]));
const TRANSITIONS = {
  paid: ['preparing', 'cancelled'],
  preparing: ['shipped', 'cancelled'],
  shipped: [],
  cancelled: []
};

function json(body, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }
  });
}

function error(status, message) {
  return { status, body: { error: message } };
}

async function readJson(request) {
  const contentType = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') return error(415, 'Envie os dados no formato JSON.');
  if (!request.body) return error(400, 'Informe os dados da solicitação.');

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let length = 0;
  let body = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY_BYTES) return error(413, 'A solicitação excede o limite de tamanho.');
      body += decoder.decode(value, { stream: true });
    }
    return { body: JSON.parse(body + decoder.decode()) };
  } catch {
    return error(400, 'Os dados da solicitação são inválidos.');
  } finally {
    if (length > MAX_BODY_BYTES) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function parseOrder(body) {
  const { idempotencyKey, items } = body ?? {};
  if (typeof idempotencyKey !== 'string' || !UUID.test(idempotencyKey)) {
    return error(400, 'O identificador do checkout é inválido.');
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_CART_LINES) {
    return error(400, 'O carrinho está vazio ou excede o limite de itens.');
  }

  let unitCount = 0;
  const lines = [];
  for (const item of items) {
    const { kind, skus } = item ?? {};
    const maxUnits = kind === 'unit' ? 1 : MAX_PACK;
    if ((kind !== 'unit' && kind !== 'pack') || !Array.isArray(skus) ||
        skus.length === 0 || skus.length > maxUnits || !skus.every(sku => PRODUCTS_BY_SKU.has(sku))) {
      return error(400, 'O carrinho contém um item inválido.');
    }
    unitCount += skus.length;
    lines.push({ kind, skus });
  }
  if (unitCount > MAX_ORDER_UNITS) {
    return error(400, `Cada pedido aceita até ${MAX_ORDER_UNITS} latas.`);
  }
  return { idempotencyKey: idempotencyKey.toLowerCase(), lines, unitCount };
}

export class DemoStore extends DurableObject {
  snapshot() {
    const { kv } = this.ctx.storage;
    const available = kv.get('inventory') ?? INITIAL_INVENTORY;
    const orders = Array.from(kv.list({ prefix: 'order:', reverse: true }), ([, order]) => order);
    const inventory = PRODUCTS.map(({ sku, initialStock }) => ({
      sku, initialStock, available: available[sku] ?? initialStock
    }));
    return { orders, inventory };
  }

  createOrder({ idempotencyKey, lines, unitCount }) {
    const storage = this.ctx.storage;
    const { kv } = storage;
    return storage.transactionSync(() => {
      const retryKey = `checkout:${idempotencyKey}`;
      const previousId = kv.get(retryKey);
      if (previousId) {
        const order = kv.get(`order:${previousId}`);
        const previousLines = order.items.map(({ kind, skus }) => ({ kind, skus }));
        if (JSON.stringify(previousLines) !== JSON.stringify(lines)) {
          return error(409, 'Este checkout já foi usado para outro carrinho.');
        }
        return { status: 200, body: { order } };
      }

      const sequence = (kv.get('sequence') ?? 0) + 1;
      if (sequence > MAX_DEMO_ORDERS) return error(409, 'A sessão atingiu o limite de pedidos da demonstração.');

      const inventory = { ...INITIAL_INVENTORY, ...kv.get('inventory') };
      for (const { skus } of lines) {
        for (const sku of skus) {
          if (inventory[sku] <= 0) {
            return error(409, `Estoque insuficiente para ${PRODUCTS_BY_SKU.get(sku).name}.`);
          }
          inventory[sku] -= 1;
        }
      }

      const items = lines.map(({ kind, skus }) => ({
        kind, skus, totalCents: getLinePriceCents(kind, skus.length)
      }));
      const order = {
        id: `EDY-${String(sequence).padStart(4, '0')}`,
        createdAt: new Date().toISOString(),
        status: 'paid',
        items,
        totalCents: items.reduce((total, item) => total + item.totalCents, 0),
        unitCount
      };

      kv.put('sequence', sequence);
      kv.put('inventory', inventory);
      kv.put(`order:${order.id}`, order);
      kv.put(retryKey, order.id);
      return { status: 201, body: { order } };
    });
  }

  updateOrder(id, status) {
    const storage = this.ctx.storage;
    const { kv } = storage;
    return storage.transactionSync(() => {
      const key = `order:${id}`;
      const order = kv.get(key);
      if (!order) return error(404, 'Pedido não encontrado nesta sessão.');
      if (order.status === status) return { status: 200, body: { order } };
      if (!TRANSITIONS[order.status].includes(status)) return error(409, 'O pedido não pode avançar para esse status.');

      if (status === 'cancelled') {
        const inventory = { ...INITIAL_INVENTORY, ...kv.get('inventory') };
        for (const { skus } of order.items) {
          for (const sku of skus) inventory[sku] += 1;
        }
        kv.put('inventory', inventory);
      }
      order.status = status;
      kv.put(key, order);
      return { status: 200, body: { order } };
    });
  }
}

export default {
  async fetch(request, env) {
    const { origin, pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const orderId = pathname.match(ORDER_PATH)?.[1];
    const routes = { '/api/store': 'GET', '/api/store/orders': 'POST' };
    const method = orderId ? 'PATCH' : routes[pathname];
    if (!method) return json({ error: 'Rota não encontrada.' }, 404);
    if (request.method !== method) return json({ error: 'Método não permitido.' }, 405, { Allow: method });

    const session = request.headers.get(SESSION_HEADER);
    if (!session || !UUID.test(session)) return json({ error: 'Sessão de demonstração inválida.' }, 400);

    const requestOrigin = request.headers.get('Origin');
    if (method !== 'GET' && requestOrigin !== null && requestOrigin !== origin) {
      return json({ error: 'Origem da solicitação inválida.' }, 403);
    }

    try {
      const store = env.DEMO_STORE.getByName(session.toLowerCase());
      if (method === 'GET') return json(await store.snapshot());

      const payload = await readJson(request);
      if (payload.status) return json(payload.body, payload.status);

      if (method === 'POST') {
        const checkout = parseOrder(payload.body);
        if (checkout.status) return json(checkout.body, checkout.status);
        const result = await store.createOrder(checkout);
        return json(result.body, result.status);
      }

      const status = payload.body?.status;
      if (typeof status !== 'string' || !Object.hasOwn(TRANSITIONS, status)) {
        return json({ error: 'Status de pedido inválido.' }, 400);
      }
      const result = await store.updateOrder(orderId, status);
      return json(result.body, result.status);
    } catch {
      return json({ error: 'A loja está indisponível. Tente de novo em instantes.' }, 503);
    }
  }
};
