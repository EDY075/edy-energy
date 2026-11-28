export const UNIT_PRICE_CENTS = 1190;
export const MAX_PACK = 6;
export const MAX_CART_LINES = 60;
export const MAX_ORDER_UNITS = 60;

export const PRODUCTS = [
  { sku: 'manga', name: 'Manga Loco', initialStock: 24, color: '#13b0c4' },
  { sku: 'original', name: 'Original Nitro', initialStock: 36, color: '#56c41d' },
  { sku: 'ultra', name: 'Zero Ultra', initialStock: 18, color: '#d5dde6' },
  { sku: 'rosa', name: 'Ultra Rosa', initialStock: 21, color: '#e32b7c' },
  { sku: 'punch', name: 'Pacific Punch', initialStock: 16, color: '#df2c23' },
  { sku: 'violeta', name: 'Ultra Violeta', initialStock: 12, color: '#7626d4' },
];

export function getPackPriceCents(count) {
  const discountCents = count >= 6 ? 200 : count >= 3 ? 193 : 0;
  return count * UNIT_PRICE_CENTS - 100 * Math.round(count * discountCents / 100);
}

export function getLinePriceCents(kind, count) {
  return kind === 'unit' ? UNIT_PRICE_CENTS : getPackPriceCents(count);
}
