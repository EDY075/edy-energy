import { DurableObject } from 'cloudflare:workers';
import { getLinePriceCents, MAX_CART_LINES, MAX_ORDER_UNITS, MAX_PACK, PRODUCTS } from '../assets/store-catalog.mjs';

const SESSION_HEADER = 'X-EDY-Demo-Session';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ORDER_PATH = /^\/api\/store\/orders\/(EDY-\d{4})$/;
const SKU = /^(?:[a-z]+|extra-[1-9]\d?)$/;
const PRODUCT_PATH = /^\/api\/store\/products\/([^/]+)$/;
const PRODUCT_STATUSES = new Set(['available', 'coming-soon']);
const MAX_BODY_BYTES = 8192;
const MAX_DEMO_ORDERS = 100;
const MAX_EXTRA_PRODUCTS = 40;
const MAX_STOCK_ENTRY = 999;
const MAX_STOCK_TOTAL = 999999;
const MAX_CATALOG_RETRIES = 100;
const INITIAL_PRODUCTS = Object.fromEntries(PRODUCTS.map(product => [
  product.sku, { ...product, status: 'available', builtIn: true }
]));
const INITIAL_INVENTORY = Object.fromEntries(PRODUCTS.map(({ sku, initialStock }) => [sku, initialStock]));
const TRANSITIONS = {
  paid: ['preparing', 'cancelled'],
  preparing: ['shipped', 'cancelled'],
  shipped: [],
  cancelled: []
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: blob: https:; font-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; connect-src 'self' https:; worker-src 'self' blob:",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
};

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function json(body, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers }
  });
}

function error(status, message) {
  return { status, body: { error: message } };
}

function getProducts(kv) {
  return { ...INITIAL_PRODUCTS, ...kv.get('catalog') };
}

function getInventory(kv) {
  return { ...INITIAL_INVENTORY, ...kv.get('inventory') };
}

function matchProductName(name) {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function catalogRequestKey(body) {
  const key = body?.idempotencyKey;
  if (key === undefined) return { requestKey: null };
  if (typeof key !== 'string' || !UUID.test(key)) return error(400, 'Identificador da atualização inválido.');
  return { requestKey: key.toLowerCase() };
}

function parseProduct(body) {
  const { quantity, status, color } = body ?? {};
  const name = typeof body?.name === 'string' ? body.name.normalize('NFC').trim().replace(/ +/g, ' ') : '';
  if (name.length < 2 || name.length > 40 || /[\p{Cc}\p{Cf}]/u.test(name)) {
    return error(400, 'Informe um nome com 2 a 40 caracteres.');
  }
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) {
    return error(400, 'Informe uma cor no formato hexadecimal de seis dígitos.');
  }
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_STOCK_ENTRY) {
    return error(400, `Informe um estoque inicial de 0 a ${MAX_STOCK_ENTRY} latas.`);
  }
  if (!PRODUCT_STATUSES.has(status)) return error(400, 'Disponibilidade inválida.');
  return { name, quantity, productStatus: status, color: color.toLowerCase() };
}

function parseProductUpdate(body) {
  const { quantity, status } = body ?? {};
  if (quantity === undefined && status === undefined) return error(400, 'Informe a reposição ou disponibilidade.');
  if (quantity !== undefined && (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_STOCK_ENTRY)) {
    return error(400, `A reposição aceita de 1 a ${MAX_STOCK_ENTRY} latas.`);
  }
  if (status !== undefined && !PRODUCT_STATUSES.has(status)) return error(400, 'Disponibilidade inválida.');
  return { quantity: quantity ?? 0, productStatus: status };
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
        skus.length === 0 || skus.length > maxUnits || !skus.every(sku => typeof sku === 'string' && SKU.test(sku))) {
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
    const available = getInventory(kv);
    const orders = Array.from(kv.list({ prefix: 'order:', reverse: true }), ([, order]) => order);
    const inventory = Object.values(getProducts(kv)).map(product => ({
      ...product, available: available[product.sku]
    }));
    return { orders, inventory };
  }

  #mutateCatalog(requestKey, signature, mutate) {
    const storage = this.ctx.storage;
    const { kv } = storage;
    return storage.transactionSync(() => {
      if (!requestKey) return mutate(kv);
      const requests = kv.get('catalog-requests') ?? [];
      const previous = requests.find(request => request.key === requestKey);
      if (previous) {
        if (previous.signature !== signature) return error(409, 'Esta solicitação já foi usada em outra atualização.');
        return previous.result;
      }

      const result = mutate(kv);
      if (result.status < 400) {
        requests.push({ key: requestKey, signature, result });
        kv.put('catalog-requests', requests.slice(-MAX_CATALOG_RETRIES));
      }
      return result;
    });
  }

  createProduct({ name, color, quantity, productStatus, requestKey }) {
    const signature = JSON.stringify(['create', name, color, quantity, productStatus]);
    return this.#mutateCatalog(requestKey, signature, kv => {
      const products = Object.values(getProducts(kv));
      const sequence = products.length - PRODUCTS.length + 1;
      if (sequence > MAX_EXTRA_PRODUCTS) return error(409, 'A sessão atingiu o limite de novos sabores.');
      if (products.some(product => matchProductName(product.name) === matchProductName(name))) {
        return error(409, 'Já existe um sabor com esse nome.');
      }

      const sku = `extra-${sequence}`;
      const product = { sku, name, color, status: productStatus, initialStock: quantity, builtIn: false };
      kv.put('catalog', { ...kv.get('catalog'), [sku]: product });
      kv.put('inventory', { ...getInventory(kv), [sku]: quantity });
      return { status: 201, body: { product: { ...product, available: quantity } } };
    });
  }

  updateProduct(sku, { quantity, productStatus, requestKey }) {
    const signature = JSON.stringify(['update', sku, quantity, productStatus]);
    return this.#mutateCatalog(requestKey, signature, kv => {
      const products = getProducts(kv);
      if (!Object.hasOwn(products, sku)) return error(404, 'Sabor não encontrado nesta sessão.');
      const current = products[sku];
      const initialStock = current.initialStock + quantity;
      if (initialStock > MAX_STOCK_TOTAL) return error(409, 'O estoque total abastecido atingiu o limite da sessão.');
      const product = { ...current, initialStock, status: productStatus ?? current.status };
      const inventory = getInventory(kv);
      const available = inventory[sku] + quantity;

      kv.put('catalog', { ...kv.get('catalog'), [sku]: product });
      if (quantity) kv.put('inventory', { ...inventory, [sku]: available });
      return { status: 200, body: { product: { ...product, available } } };
    });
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

      const inventory = getInventory(kv);
      const products = getProducts(kv);
      for (const { kind, skus } of lines) {
        for (const sku of skus) {
          const product = Object.hasOwn(products, sku) ? products[sku] : null;
          if (!product || (kind === 'pack' && !product.builtIn)) {
            return error(400, 'O carrinho contém um item inválido.');
          }
          if (product.status === 'coming-soon') {
            return error(409, `${product.name} ainda não está disponível.`);
          }
          if (inventory[sku] <= 0) {
            return error(409, `Estoque insuficiente para ${product.name}.`);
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
        const inventory = getInventory(kv);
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
    if (!pathname.startsWith('/api/')) return withSecurityHeaders(await env.ASSETS.fetch(request));

    const orderId = pathname.match(ORDER_PATH)?.[1];
    const productSku = pathname.match(PRODUCT_PATH)?.[1];
    const routes = { '/api/store': 'GET', '/api/store/orders': 'POST', '/api/store/products': 'POST' };
    const method = orderId || productSku ? 'PATCH' : routes[pathname];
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

      if (pathname === '/api/store/orders') {
        const checkout = parseOrder(payload.body);
        if (checkout.status) return json(checkout.body, checkout.status);
        const result = await store.createOrder(checkout);
        return json(result.body, result.status);
      }

      if (pathname === '/api/store/products') {
        const product = parseProduct(payload.body);
        if (product.status) return json(product.body, product.status);
        const requestKey = catalogRequestKey(payload.body);
        if (requestKey.status) return json(requestKey.body, requestKey.status);
        const result = await store.createProduct({ ...product, ...requestKey });
        return json(result.body, result.status);
      }

      if (productSku) {
        if (!SKU.test(productSku)) return json({ error: 'Código de sabor inválido.' }, 400);
        const product = parseProductUpdate(payload.body);
        if (product.status) return json(product.body, product.status);
        const requestKey = catalogRequestKey(payload.body);
        if (requestKey.status) return json(requestKey.body, requestKey.status);
        const result = await store.updateProduct(productSku, { ...product, ...requestKey });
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
