export const UNIT_PRICE_CENTS = 1190;
export const MAX_PACK = 6;
export const MAX_CART_LINES = 60;
export const MAX_ORDER_UNITS = 60;

export const PRODUCTS = [
  { sku: 'manga', name: 'Manga Loco', initialStock: 24 },
  { sku: 'original', name: 'Original Nitro', initialStock: 36 },
  { sku: 'ultra', name: 'Zero Ultra', initialStock: 18 },
  { sku: 'rosa', name: 'Ultra Rosa', initialStock: 21 },
  { sku: 'punch', name: 'Pacific Punch', initialStock: 16 },
  { sku: 'violeta', name: 'Ultra Violeta', initialStock: 12 },
];

export function getPackPriceCents(count) {
  const discountCents = count >= 6 ? 200 : count >= 3 ? 193 : 0;
  return count * UNIT_PRICE_CENTS - 100 * Math.round(count * discountCents / 100);
}

export function getLinePriceCents(kind, count) {
  return kind === 'unit' ? UNIT_PRICE_CENTS : getPackPriceCents(count);
}
