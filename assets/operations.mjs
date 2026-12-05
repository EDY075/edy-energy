import { PRODUCTS } from './store-catalog.mjs';
import { createProduct, getStore, updateOrderStatus, updateProduct } from './store-api.mjs';

const locale = 'pt-BR';
const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'BRL' });
const number = new Intl.NumberFormat(locale);
const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' });
const baseProducts = new Map(PRODUCTS.map(product => [product.sku, product]));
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
const productDialog = document.getElementById('product-dialog');
const productForm = document.getElementById('product-form');
const productDialogTitle = document.getElementById('product-dialog-title');
const productSku = document.getElementById('product-sku');
const productName = document.getElementById('product-name');
const productNameField = document.getElementById('product-name-field');
const productColor = document.getElementById('product-color');
const productColorField = document.getElementById('product-color-field');
const productQuantity = document.getElementById('product-quantity');
const productQuantityLabel = document.getElementById('product-quantity-label');
const productStatus = document.getElementById('product-status');
const productCancel = document.getElementById('product-cancel');
const productSubmit = document.getElementById('product-submit');
const productError = document.getElementById('product-error');
const productAdd = document.getElementById('product-add');

const requestedOrder = new URLSearchParams(window.location.search).get('pedido');
let canOpenRequested = Boolean(requestedOrder);
let snapshotSignature = '';
let currentSnapshot;
let busy = false;
let savingProduct = false;
let dialogFocusSku = '';
let dialogGeneration;
let pendingProductRequest;

function setBusy(active) {
  busy = active;
  refreshButton.disabled = active;
  retryButton.disabled = active;
  productAdd.disabled = active || !currentSnapshot;
  ordersElement.querySelectorAll('button').forEach(button => {
    button.disabled = active;
  });
  inventoryElement.querySelectorAll('[data-stock-edit]').forEach(button => {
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

function cardInk(color) {
  const linear = offset => {
    const value = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
  return 1.05 / (luminance + 0.05) >= 4.5 ? '#fff' : '#000';
}

function createStockRow(product) {
  const item = stockTemplate.content.firstElementChild.cloneNode(true);
  item.dataset.sku = product.sku;
  item.style.setProperty('--flavor', product.color);
  item.style.setProperty('--stock-ink', cardInk(product.color));
  const picture = item.querySelector('img');
  if (product.builtIn) picture.src = `./assets/can-${product.sku}.webp`;
  else picture.hidden = true;
  item.querySelector('[data-new-product]').hidden = product.builtIn;
  item.querySelector('[data-stock-name]').textContent = product.name;
  item.querySelector('[data-stock-units]').textContent = number.format(product.available);
  item.querySelector('[data-stock-initial]').textContent = ` / ${number.format(product.initialStock)}`;

  const indicator = item.querySelector('[data-stock-status]');
  const comingSoon = product.status === 'coming-soon';
  indicator.hidden = !comingSoon && product.available > 0;
  indicator.textContent = comingSoon ? 'Em breve' : 'Sem estoque';

  const manage = item.querySelector('[data-stock-edit]');
  manage.disabled = busy;
  manage.setAttribute('aria-label', `Gerenciar ${product.name}`);
  manage.addEventListener('click', () => openProductDialog(product));
  return item;
}

function createLineItem(line, products) {
  const item = document.createElement('li');
  const detail = document.createElement('div');
  const label = document.createElement('strong');
  const price = document.createElement('span');
  const labels = line.skus.map(sku => products.get(sku)?.name ?? sku);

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

function createOrder(order, openIds, products) {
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
  card.querySelector('[data-order-items]').replaceChildren(...order.items.map(line => createLineItem(line, products)));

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

function findManageButton(sku) {
  return [...inventoryElement.children].find(item => item.dataset.sku === sku)?.querySelector('[data-stock-edit]');
}

function normalizeInventory(inventory) {
  return inventory.map(product => ({
    name: baseProducts.get(product.sku)?.name ?? product.sku,
    color: baseProducts.get(product.sku)?.color ?? '#56c41d',
    status: 'available',
    builtIn: baseProducts.has(product.sku),
    ...product,
  }));
}

function renderStore(snapshot) {
  const signature = JSON.stringify(snapshot);
  if (signature === snapshotSignature) return;

  const inventory = normalizeInventory(snapshot.inventory);
  currentSnapshot = { ...snapshot, inventory };
  const products = new Map([...baseProducts, ...inventory.map(product => [product.sku, product])]);
  const openIds = new Set([...ordersElement.querySelectorAll('[open]')].map(card => card.dataset.order));
  const focusedOrder = document.activeElement.closest('[data-order]')?.dataset.order;
  if (canOpenRequested && snapshot.orders.some(order => order.id === requestedOrder)) {
    openIds.add(requestedOrder);
    canOpenRequested = false;
  }

  const orders = [...snapshot.orders].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

  ordersElement.replaceChildren(...orders.map(order => createOrder(order, openIds, products)));
  inventoryElement.replaceChildren(...inventory.map(createStockRow));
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
    await updateOrderStatus(id, state, currentSnapshot.generation);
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

function setProductSaving(active) {
  savingProduct = active;
  productForm.setAttribute('aria-busy', String(active));
  const editing = Boolean(productSku.value);
  productName.disabled = active || editing;
  productColor.disabled = active || editing;
  for (const input of [productQuantity, productStatus, productCancel, productSubmit]) {
    input.disabled = active;
  }
  productSubmit.textContent = active ? 'Salvando…' : editing ? 'Salvar alterações' : 'Cadastrar sabor';
}

function openProductDialog(product) {
  if (busy || !currentSnapshot) return;
  const editing = Boolean(product);
  dialogGeneration = currentSnapshot.generation;
  dialogFocusSku = product?.sku ?? '';
  productForm.reset();
  productSku.value = dialogFocusSku;
  productName.value = product?.name ?? '';
  productColor.value = product?.color ?? '#56c41d';
  productQuantity.value = '0';
  productStatus.value = product?.status ?? 'available';
  productNameField.hidden = editing;
  productColorField.hidden = editing;
  productDialogTitle.textContent = editing ? `Gerenciar ${product.name}` : 'Cadastrar sabor';
  productQuantityLabel.textContent = editing ? 'Latas para adicionar' : 'Quantidade inicial';
  productError.hidden = true;
  setProductSaving(false);
  productDialog.showModal();
  (editing ? productQuantity : productName).focus();
}

async function saveProduct(event) {
  event.preventDefault();
  if (busy || savingProduct) return;
  const sku = productSku.value;
  const quantity = Number(productQuantity.value);
  const status = productStatus.value;
  const name = productName.value.trim();
  const color = productColor.value;
  setBusy(true);
  setProductSaving(true);
  productError.hidden = true;

  let saved;
  try {
    const payload = sku ? { ...(quantity ? { quantity } : {}), status } : { name, color, quantity, status };
    const signature = JSON.stringify([dialogGeneration, sku, payload]);
    if (pendingProductRequest?.signature !== signature) {
      pendingProductRequest = { signature, key: crypto.randomUUID() };
    }
    const request = { ...payload, generation: dialogGeneration, idempotencyKey: pendingProductRequest.key };
    const { product } = sku ? await updateProduct(sku, request) : await createProduct(request);
    if (!product?.sku) throw new Error('Não foi possível confirmar as alterações. Tente novamente.');
    pendingProductRequest = undefined;
    saved = product;
    const inventory = currentSnapshot.inventory.filter(entry => entry.sku !== saved.sku);
    const index = currentSnapshot.inventory.findIndex(entry => entry.sku === saved.sku);
    inventory.splice(index < 0 ? inventory.length : index, 0, saved);
    renderStore({ ...currentSnapshot, inventory });
    announcement.textContent = sku ? `${saved.name} atualizado.` : `${saved.name} cadastrado.`;
    dialogFocusSku = saved.sku;
  } catch (error) {
    productError.textContent = error instanceof Error && error.message ? error.message : 'Não foi possível salvar o sabor.';
    productError.hidden = false;
  } finally {
    if (saved) {
      try {
        await loadStore();
      } catch {
        feedbackCopy.textContent = 'O sabor foi salvo. Atualize o painel para buscar os dados mais recentes.';
        feedback.hidden = false;
      }
    }
    setProductSaving(false);
    setBusy(false);
  }

  if (saved) productDialog.close();
}

productAdd.addEventListener('click', () => openProductDialog());
productCancel.addEventListener('click', () => productDialog.close());
productForm.addEventListener('submit', saveProduct);
productDialog.addEventListener('cancel', event => {
  if (savingProduct) event.preventDefault();
});
productDialog.addEventListener('close', () => {
  (findManageButton(dialogFocusSku) ?? productAdd).focus({ preventScroll: true });
});
refreshButton.addEventListener('click', () => refreshStore({ notify: true }));
retryButton.addEventListener('click', () => refreshStore({ notify: true }));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !productDialog.open) refreshStore();
});
window.addEventListener('pageshow', event => {
  if (event.persisted && !productDialog.open) refreshStore();
});
refreshStore();
