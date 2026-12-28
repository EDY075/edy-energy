import { MAX_PACK, PRODUCTS } from './store-catalog.mjs';

const CART_KEY = 'edy_cart_items';
const PRODUCT_SKUS = new Map(PRODUCTS.map(({ name, sku }) => [name, sku]));
const KNOWN_SKUS = new Set(PRODUCT_SKUS.values());
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function normalizeItem(item) {
  if (!item || typeof item !== 'object') return null;
  const unitName = typeof item.title === 'string' && item.title.startsWith('Lata ')
    ? item.title.slice(5)
    : null;
  const kind = item.kind ?? (unitName ? 'unit' : 'pack');
  const skus = item.skus ?? (unitName
    ? [PRODUCT_SKUS.get(unitName)]
    : typeof item.sub === 'string' ? item.sub.split(' + ').map(name => PRODUCT_SKUS.get(name)) : []);

  if (kind !== 'unit' && kind !== 'pack') return null;
  const limit = kind === 'unit' ? 1 : MAX_PACK;
  if (!Array.isArray(skus) || skus.length < 1 || skus.length > limit) return null;
  if (skus.some(sku => !KNOWN_SKUS.has(sku) &&
      !(kind === 'unit' && typeof sku === 'string' && /^extra-[1-9]\d?$/.test(sku)))) return null;
  return { kind, skus };
}

function parseCart(raw) {
  if (!raw) return { items: [], pending: null };
  let saved;
  try { saved = JSON.parse(raw); } catch { return { items: [], pending: null }; }
  const lines = Array.isArray(saved) ? saved : saved?.items;
  if (!Array.isArray(lines)) return { items: [], pending: null };

  const items = lines.map(normalizeItem).filter(Boolean);
  const pending = saved.pending;
  const validPending = pending && UUID_V4.test(pending.key) &&
    Number.isInteger(pending.lineCount) && pending.lineCount > 0 &&
    pending.lineCount <= items.length && items.length === lines.length;
  return { items, pending: validPending ? pending : null };
}

function getStorage() {
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      const storage = window[name];
      const current = storage.getItem(CART_KEY);
      storage.setItem(CART_KEY, current ?? '');
      return storage;
    } catch {
      // O carrinho pode permanecer disponível somente nesta página.
    }
  }
  return null;
}

export function createCart(onChange) {
  let storage = getStorage();
  let cart = parseCart(storage?.getItem(CART_KEY));

  window.addEventListener('storage', event => {
    if (event.storageArea !== storage || (event.key !== CART_KEY && event.key !== null)) return;
    cart = parseCart(storage.getItem(CART_KEY));
    onChange(cart);
  });

  function update(change, { persistent = false, strictWrite = false } = {}) {
    const run = () => {
      if (storage) cart = parseCart(storage.getItem(CART_KEY));
      const next = { ...cart, items: [...cart.items] };
      const result = change(next);
      try {
        if (persistent && !storage) throw new Error();
        storage?.setItem(CART_KEY, JSON.stringify(next));
      } catch {
        if (persistent) throw new Error('Libere espaço no armazenamento do site para confirmar o pedido.');
        if (strictWrite) throw new Error('Não foi possível salvar o carrinho.');
        storage = null;
      }
      cart = next;
      onChange(cart);
      return result;
    };

    return navigator.locks ? navigator.locks.request(CART_KEY, run) : Promise.resolve(run());
  }

  return { get state() { return cart; }, update };
}
