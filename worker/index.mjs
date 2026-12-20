import { DurableObject } from 'cloudflare:workers';
import { getLinePriceCents, MAX_CART_LINES, MAX_ORDER_UNITS, MAX_PACK, PRODUCTS } from '../assets/store-catalog.mjs';
import { hash, matchesHash, randomSecret, readSession, requestClient, sessionCookie, SESSION_MAX_AGE, UUID } from './demo-security.mjs';

export { DemoBudget } from './demo-security.mjs';

const SESSION_PATH = '/api/store/session';
const MIGRATION_RETRY_MS = 120_000;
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

function sessionRequired() {
  return error(401, 'Inicie uma sessão de demonstração.');
}

function rateLimited(retryAfter) {
  return {
    ...error(429, 'Muitas solicitações. Aguarde antes de tentar novamente.'),
    headers: { 'Retry-After': String(retryAfter) }
  };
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
  async startSession(nonce = null) {
    const { storage } = this.ctx;
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const previous = storage.kv.get('session');
      if (previous) {
        const recovery = previous.recovery;
        if (!nonce || !recovery || recovery.until <= now || !matchesHash(recovery.nonceHash, await hash(nonce))) {
          return null;
        }
        return { token: await hash(`${nonce}.${recovery.seed}`), expiresAt: previous.expiresAt };
      }

      // A legacy credential can claim only an existing store, once.
      if (nonce && storage.kv.get('sequence') === undefined && storage.kv.get('catalog') === undefined) {
        return null;
      }

      const seed = randomSecret();
      const token = nonce ? await hash(`${nonce}.${seed}`) : seed;
      const expiresAt = now + SESSION_MAX_AGE * 1000;
      const session = { tokenHash: await hash(token), expiresAt, generation: crypto.randomUUID() };
      if (nonce) {
        session.recovery = { seed, nonceHash: await hash(nonce), until: now + MIGRATION_RETRY_MS };
      }
      await storage.setAlarm(expiresAt);
      storage.kv.put('session', session);
      return { token, expiresAt };
    });
  }

  async alarm() {
    const { storage } = this.ctx;
    await this.ctx.blockConcurrencyWhile(async () => {
      const session = storage.kv.get('session');
      if (session?.expiresAt > Date.now()) {
        await storage.setAlarm(session.expiresAt);
      } else {
        await storage.deleteAll();
      }
    });
  }

  #authorized(tokenHash) {
    const session = this.ctx.storage.kv.get('session');
    return session?.expiresAt > Date.now() && matchesHash(session.tokenHash, tokenHash);
  }

  async hasSession(token) {
    return this.#authorized(await hash(token));
  }

  async execute(token, operation, input, client, generation) {
    const tokenHash = await hash(token);
    if (!this.#authorized(tokenHash)) return sessionRequired();
    if (operation === 'snapshot') return { status: 200, body: this.#snapshot() };
    if (operation !== 'createOrder' && (!generation || generation !== this.ctx.storage.kv.get('session').generation)) {
      return error(409, 'A sessão do painel mudou. Atualize pedidos e estoque antes de repetir a ação.');
    }

    const retryAfter = await this.env.DEMO_BUDGET.getByName('store').take('write', client);
    if (retryAfter) return rateLimited(retryAfter);
    if (!this.#authorized(tokenHash)) return sessionRequired();

    switch (operation) {
      case 'createOrder': return this.#createOrder(input);
      case 'createProduct': return this.#createProduct(input);
      case 'updateProduct': return this.#updateProduct(input.sku, input.changes);
      case 'updateOrder': return this.#updateOrder(input.id, input.status);
      default: throw new Error('Operação interna desconhecida.');
    }
  }

  #snapshot() {
    const { kv } = this.ctx.storage;
    const available = getInventory(kv);
    const orders = Array.from(kv.list({ prefix: 'order:', reverse: true }), ([, order]) => order);
    const inventory = Object.values(getProducts(kv)).map(product => ({
      ...product, available: available[product.sku]
    }));
    return { orders, inventory, generation: kv.get('session').generation };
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

  #createProduct({ name, color, quantity, productStatus, requestKey }) {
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

  #updateProduct(sku, { quantity, productStatus, requestKey }) {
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

  #createOrder({ idempotencyKey, lines, unitCount }) {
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

  #updateOrder(id, status) {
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

async function startSession(request, env, existing) {
  const payload = await readJson(request);
  if (payload.status) return json(payload.body, payload.status);
  if (existing && await existing.store.hasSession(existing.token)) return json({});

  const { legacy, nonce } = payload.body ?? {};
  const migrating = legacy !== undefined || nonce !== undefined;
  if (migrating && (typeof legacy !== 'string' || !UUID.test(legacy) ||
    typeof nonce !== 'string' || !UUID.test(nonce))) {
    return json({ error: 'Identificador de migração inválido.' }, 400);
  }

  const client = await requestClient(request);
  const retryAfter = await env.DEMO_BUDGET.getByName('store').take('start', client);
  if (retryAfter) {
    const result = rateLimited(retryAfter);
    return json(result.body, result.status, result.headers);
  }

  if (migrating) {
    const legacyId = env.DEMO_STORE.idFromName(legacy.toLowerCase());
    const migrated = await env.DEMO_STORE.get(legacyId).startSession(nonce.toLowerCase());
    if (migrated) {
      return json({}, 200, { 'Set-Cookie': sessionCookie(legacyId, migrated.token, migrated.expiresAt) });
    }
  }

  const id = env.DEMO_STORE.newUniqueId();
  const session = await env.DEMO_STORE.get(id).startSession();
  return json({}, 200, { 'Set-Cookie': sessionCookie(id, session.token, session.expiresAt) });
}

export default {
  async fetch(request, env) {
    const { origin, pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/')) return withSecurityHeaders(await env.ASSETS.fetch(request));

    const orderId = pathname.match(ORDER_PATH)?.[1];
    const productSku = pathname.match(PRODUCT_PATH)?.[1];
    const routes = { '/api/store': 'GET', [SESSION_PATH]: 'POST', '/api/store/orders': 'POST', '/api/store/products': 'POST' };
    const method = orderId || productSku ? 'PATCH' : routes[pathname];
    if (!method) return json({ error: 'Rota não encontrada.' }, 404);
    if (request.method !== method) return json({ error: 'Método não permitido.' }, 405, { Allow: method });

    if (method !== 'GET' && request.headers.get('Origin') !== origin) {
      return json({ error: 'Origem da solicitação inválida.' }, 403);
    }

    try {
      const session = readSession(request, env.DEMO_STORE);
      if (pathname === SESSION_PATH) return await startSession(request, env, session);
      if (!session) {
        const result = sessionRequired();
        return json(result.body, result.status);
      }

      const run = async (operation, input, generation) => {
        const client = method === 'GET' ? null : await requestClient(request);
        const result = await session.store.execute(session.token, operation, input, client, generation);
        return json(result.body, result.status, result.headers);
      };
      if (method === 'GET') return await run('snapshot');

      const payload = await readJson(request);
      if (payload.status) return json(payload.body, payload.status);
      const generation = payload.body?.generation;

      if (pathname === '/api/store/orders') {
        const checkout = parseOrder(payload.body);
        if (checkout.status) return json(checkout.body, checkout.status);
        return await run('createOrder', checkout);
      }

      if (pathname === '/api/store/products') {
        const product = parseProduct(payload.body);
        if (product.status) return json(product.body, product.status);
        const requestKey = catalogRequestKey(payload.body);
        if (requestKey.status) return json(requestKey.body, requestKey.status);
        return await run('createProduct', { ...product, ...requestKey }, generation);
      }

      if (productSku) {
        if (!SKU.test(productSku)) return json({ error: 'Código de sabor inválido.' }, 400);
        const product = parseProductUpdate(payload.body);
        if (product.status) return json(product.body, product.status);
        const requestKey = catalogRequestKey(payload.body);
        if (requestKey.status) return json(requestKey.body, requestKey.status);
        return await run('updateProduct', { sku: productSku, changes: { ...product, ...requestKey } }, generation);
      }

      const status = payload.body?.status;
      if (typeof status !== 'string' || !Object.hasOwn(TRANSITIONS, status)) {
        return json({ error: 'Status de pedido inválido.' }, 400);
      }
      return await run('updateOrder', { id: orderId, status }, generation);
    } catch {
      return json({ error: 'A loja está indisponível. Tente de novo em instantes.' }, 503);
    }
  }
};
