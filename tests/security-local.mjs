import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const base = new URL(process.argv[2] ?? 'http://127.0.0.1:8787');
assert.ok(
  ['http:', 'https:'].includes(base.protocol) &&
  ['127.0.0.1', '[::1]'].includes(base.hostname) &&
  base.href === `${base.origin}/`,
  'Use apenas a origem literal de um servidor Wrangler em loopback.'
);

const SKU = 'manga';
const SESSION_LIMIT = 5;
const WRITE_LIMIT = 30;
const WINDOW_MS = 60_000;
const COOKIE_NAME = '__Host-edy-demo-session';

function request(path = '', { method = 'GET', body, cookie, sameOrigin = true } = {}) {
  const headers = { Accept: 'application/json' };
  if (cookie) headers.Cookie = cookie;
  if (method !== 'GET' && sameOrigin) headers.Origin = base.origin;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  return fetch(new URL(`/api/store${path}`, base), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(5000)
  });
}

async function expectStatus(response, expected) {
  assert.equal(response.status, expected);
  return response.json();
}

function issueSession({ cookie, sameOrigin = true } = {}) {
  return request('/session', { method: 'POST', body: {}, cookie, sameOrigin });
}

async function newSession() {
  const response = await issueSession();
  await expectStatus(response, 200);
  const [cookie, ...attributes] = (response.headers.get('Set-Cookie') ?? '').split(/;\s*/);
  const cookieAttributes = new Set(attributes.map(attribute => attribute.toLowerCase()));
  assert.ok(cookie.startsWith(`${COOKIE_NAME}=`) && cookie.length > COOKIE_NAME.length + 1, 'Cookie de sessão ausente.');
  for (const attribute of ['httponly', 'secure', 'samesite=strict', 'path=/', 'max-age=86400']) {
    assert.ok(cookieAttributes.has(attribute), `Cookie sem o atributo ${attribute}.`);
  }
  assert.ok(!attributes.some(attribute => /^domain=/i.test(attribute)), 'O cookie deve ficar restrito ao host.');
  return cookie;
}

function checkout(cookie, body, sameOrigin = true) {
  return request('/orders', { method: 'POST', cookie, body, sameOrigin });
}

function restock(cookie, generation) {
  return request(`/products/${SKU}`, {
    method: 'PATCH',
    cookie,
    body: { quantity: 1, generation, idempotencyKey: randomUUID() }
  });
}

async function stock(cookie) {
  const { inventory } = await expectStatus(await request('', { cookie }), 200);
  return inventory.find(product => product.sku === SKU).available;
}

async function expectRateLimit(response) {
  await expectStatus(response, 429);
  const retryAfter = Number(response.headers.get('Retry-After'));
  assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60, 'Retry-After inválido.');
}

test('controles de sessão e de gravação da loja local', async t => {
  const cart = {
    idempotencyKey: randomUUID(),
    items: [{ kind: 'unit', skus: [SKU] }]
  };

  await t.test('exige sessão para leitura e escrita e origem para emissão', async () => {
    await expectStatus(await request(), 401);
    await expectStatus(await checkout(undefined, cart), 401);
    await expectStatus(await issueSession({ sameOrigin: false }), 403);
  });

  // Mantenha as verificações de cota na mesma janela de um servidor local com estado novo.
  const remaining = WINDOW_MS - (Date.now() % WINDOW_MS);
  if (remaining < 15_000) await delay(remaining + 250);

  let shopperA;
  let shopperB;
  let generationA;
  let generationB;
  let successfulWrites = 0;

  await t.test('emite cookies seguros e mantém duas sessões independentes', async () => {
    shopperA = await newSession();
    shopperB = await newSession();
    assert.ok(shopperA !== shopperB, 'As duas sessões receberam a mesma credencial.');
    const confirmedSession = await issueSession({ cookie: shopperA });
    await expectStatus(confirmedSession, 200);
    assert.ok(!confirmedSession.headers.has('Set-Cookie'), 'A confirmação da sessão recriou o cookie.');

    const originalStock = await stock(shopperA);
    await expectStatus(await checkout(shopperA, cart, false), 403);

    const created = await expectStatus(await checkout(shopperA, cart), 201);
    successfulWrites++;
    assert.equal(created.order.status, 'paid');
    assert.equal(created.order.unitCount, 1);
    assert.equal(created.order.totalCents, 1190);

    const repeated = await expectStatus(await checkout(shopperA, cart), 200);
    successfulWrites++;
    assert.equal(repeated.order.id, created.order.id);
    assert.equal(await stock(shopperA), originalStock - 1);

    const audienceA = await expectStatus(await request('', { cookie: shopperA }), 200);
    const audienceB = await expectStatus(await request('', { cookie: shopperB }), 200);
    generationA = audienceA.generation;
    generationB = audienceB.generation;
    assert.ok(generationA && generationB && generationA !== generationB);
    assert.equal(audienceA.orders.length, 1);
    assert.equal(audienceB.orders.length, 0);
    assert.equal(await stock(shopperB), originalStock);

    const cancelled = await expectStatus(await request(`/orders/${encodeURIComponent(created.order.id)}`, {
      method: 'PATCH',
      cookie: shopperA,
      body: { status: 'cancelled', generation: generationA }
    }), 200);
    successfulWrites++;
    assert.equal(cancelled.order.status, 'cancelled');
    assert.equal(await stock(shopperA), originalStock);
  });

  await t.test('recusa alterações do painel com uma sessão desatualizada', async () => {
    const initialStock = await stock(shopperA);
    await expectStatus(await restock(shopperA, generationB), 409);
    await expectStatus(await restock(shopperA), 409);
    assert.equal(await stock(shopperA), initialStock);
  });

  await t.test('limita novas sessões e devolve o tempo de espera', async () => {
    assert.ok(shopperA && shopperB, 'As duas sessões iniciais são necessárias.');
    for (let count = 2; count < SESSION_LIMIT; count++) {
      await newSession();
    }
    await expectRateLimit(await issueSession());
  });

  await t.test('limita gravações e preserva estado ao rejeitar uma reposição', async () => {
    assert.equal(successfulWrites, 3, 'A compra, a repetição e o cancelamento precisam ter sido verificados.');
    const initialStock = await stock(shopperA);
    const remainingWrites = WRITE_LIMIT - successfulWrites;
    for (let count = 0; count < remainingWrites; count++) {
      await delay(250);
      await expectStatus(await restock(shopperA, generationA), 200);
    }

    await delay(250);
    await expectRateLimit(await restock(shopperA, generationA));
    assert.equal(await stock(shopperA), initialStock + remainingWrites);
    assert.equal(await stock(shopperB), initialStock);
  });
});
