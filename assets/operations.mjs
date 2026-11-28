import { PRODUCTS } from './store-catalog.mjs';
import { getStore, updateOrderStatus } from './store-api.mjs';

const locale = 'pt-BR';
const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'BRL' });
const number = new Intl.NumberFormat(locale);
const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' });
const products = new Map(PRODUCTS.map(({ sku, name }) => [sku, name]));
const orderStates = {
  paid: 'Pago',
  preparing: 'Em preparo',
  shipped: 'Enviado',
  cancelled: 'Cancelado',
};
const nextActions = {
  paid: [['preparing', 'Iniciar preparo'], ['cancelled', 'Cancelar pedido']],
  preparing: [['shipped', 'Marcar como enviado'], ['cancelled', 'Cancelar pedido']],
};

const ordersElement = document.getElementById('orders');
const inventoryElement = document.getElementById('inventory');
const ordersLoading = document.getElementById('orders-loading');
const inventoryLoading = document.getElementById('inventory-loading');
const ordersEmpty = document.getElementById('orders-empty');
const orderTemplate = document.getElementById('order-template');
const stockTemplate = document.getElementById('stock-template');
const refreshButton = document.getElementById('refresh');
const retryButton = document.getElementById('retry');
const feedback = document.getElementById('feedback');
const feedbackCopy = document.getElementById('feedback-copy');
const announcement = document.getElementById('announcement');

const requestedOrder = new URLSearchParams(window.location.search).get('pedido');
let canOpenRequested = Boolean(requestedOrder);
let snapshotSignature = '';
let busy = false;

function setBusy(active) {
  busy = active;
  refreshButton.disabled = active;
  retryButton.disabled = active;
  ordersElement.querySelectorAll('button').forEach(button => {
    button.disabled = active;
  });
}

function showError(error, fallback) {
  feedbackCopy.textContent = error instanceof Error && error.message ? error.message : fallback;
  feedback.hidden = false;
}

function setMetric(id, value) {
  document.getElementById(id).textContent = value;
}

function renderMetrics({ orders, inventory }) {
  const activeOrders = orders.filter(order => order.status === 'paid' || order.status === 'preparing');
  const revenue = orders.reduce((total, order) =>
    total + (order.status === 'cancelled' ? 0 : order.totalCents), 0);
  const available = inventory.reduce((total, stock) => total + stock.available, 0);

  setMetric('metric-orders', number.format(orders.length));
  setMetric('metric-active', number.format(activeOrders.length));
  setMetric('metric-revenue', money.format(revenue / 100));
  setMetric('metric-stock', number.format(available));
}

function createStockRow(stock) {
  const item = stockTemplate.content.firstElementChild.cloneNode(true);
  item.dataset.sku = stock.sku;
  item.querySelector('img').src = `./assets/can-${stock.sku}.webp`;
  item.querySelector('[data-stock-name]').textContent = products.get(stock.sku);
  item.querySelector('[data-stock-units]').textContent = number.format(stock.available);
  item.querySelector('[data-stock-initial]').textContent = ` / ${number.format(stock.initialStock)}`;
  const fill = stock.initialStock > 0 ? Math.min(100, 100 * stock.available / stock.initialStock) : 0;
  item.querySelector('.stock-bar span').style.width = `${fill}%`;
  return item;
}

function createLineItem(line) {
  const item = document.createElement('li');
  const detail = document.createElement('div');
  const label = document.createElement('strong');
  const price = document.createElement('span');
  const labels = line.skus.map(sku => products.get(sku));

  if (line.kind === 'pack') {
    const composition = document.createElement('small');
    label.textContent = `Pack de ${line.skus.length} ${line.skus.length === 1 ? 'lata' : 'latas'}`;
    composition.textContent = labels.join(' · ');
    detail.append(label, composition);
  } else {
    label.textContent = `Lata ${labels[0]}`;
    detail.append(label);
  }

  price.textContent = money.format(line.totalCents / 100);
  item.append(detail, price);
  return item;
}

function createOrder(order, openIds) {
  const card = orderTemplate.content.firstElementChild.cloneNode(true);
  card.dataset.order = order.id;
  card.open = openIds.has(order.id);
  card.classList.toggle('order-highlight', order.id === requestedOrder);
  card.querySelector('[data-order-id]').textContent = `#${order.id}`;

  const time = card.querySelector('[data-order-date]');
  time.dateTime = order.createdAt;
  time.textContent = date.format(new Date(order.createdAt));
  const status = card.querySelector('[data-order-status]');
  status.dataset.status = order.status;
  status.textContent = orderStates[order.status];
  card.querySelector('[data-order-total]').textContent = money.format(order.totalCents / 100);
  card.querySelector('[data-order-items]').replaceChildren(...order.items.map(createLineItem));

  const actions = card.querySelector('[data-order-actions]');
  for (const [state, label] of nextActions[order.status] ?? []) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.className = state === 'cancelled' ? 'button button-cancel' : 'button button-primary';
    button.disabled = busy;
    button.addEventListener('click', () => changeStatus(order.id, state, button));
    actions.append(button);
  }
  actions.hidden = actions.childElementCount === 0;
  return card;
}

function findOrder(id) {
  return [...ordersElement.children].find(order => order.dataset.order === id);
}

function renderStore(snapshot) {
  const signature = JSON.stringify(snapshot);
  if (signature === snapshotSignature) return;

  const openIds = new Set([...ordersElement.querySelectorAll('[open]')].map(card => card.dataset.order));
  const focusedOrder = document.activeElement.closest('[data-order]')?.dataset.order;
  if (canOpenRequested && snapshot.orders.some(order => order.id === requestedOrder)) {
    openIds.add(requestedOrder);
    canOpenRequested = false;
  }

  const orders = [...snapshot.orders].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

  ordersElement.replaceChildren(...orders.map(order => createOrder(order, openIds)));
  inventoryElement.replaceChildren(...snapshot.inventory.map(createStockRow));
  ordersEmpty.hidden = orders.length > 0;
  renderMetrics(snapshot);
  snapshotSignature = signature;
  if (focusedOrder) findOrder(focusedOrder)?.querySelector('summary').focus({ preventScroll: true });
}

async function loadStore() {
  const snapshot = await getStore();
  renderStore(snapshot);
  feedback.hidden = true;
}

async function refreshStore({ notify = false } = {}) {
  if (busy) return;
  setBusy(true);
  try {
    await loadStore();
    if (notify) announcement.textContent = 'Pedidos e estoque atualizados.';
  } catch (error) {
    showError(error, 'Não foi possível consultar a operação.');
  } finally {
    setBusy(false);
    ordersLoading.hidden = true;
    inventoryLoading.hidden = true;
  }
}

async function changeStatus(id, state, trigger) {
  if (busy) return;
  const restoreFocus = document.activeElement === trigger;
  setBusy(true);
  feedback.hidden = true;
  try {
    await updateOrderStatus(id, state);
    announcement.textContent = `Pedido #${id} atualizado para ${orderStates[state].toLowerCase()}.`;
    await loadStore();
  } catch (error) {
    showError(error, 'Não foi possível atualizar o pedido.');
  } finally {
    setBusy(false);
    if (restoreFocus && document.activeElement === document.body) {
      findOrder(id)?.querySelector('summary').focus({ preventScroll: true });
    }
  }
}

refreshButton.addEventListener('click', () => refreshStore({ notify: true }));
retryButton.addEventListener('click', () => refreshStore({ notify: true }));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshStore();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) refreshStore();
});
refreshStore();
