'use strict';

/**
 * Customer-facing order status only.
 * Internal fulfillment values stay in DB/admin. Storefront APIs must emit
 * these public labels and nothing more specific.
 */

const CUSTOMER_ORDER_STATUS = Object.freeze({
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  IN_TRANSIT: 'In Transit',
  OUT_FOR_DELIVERY: 'Out for Delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
});

const PUBLIC_STATUS_SET = new Set(Object.values(CUSTOMER_ORDER_STATUS));

function normalizeStatusKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

/**
 * Map any internal or already-public status onto one customer label.
 * @param {unknown} rawStatus
 * @returns {string}
 */
function mapCustomerOrderStatus(rawStatus) {
  const key = normalizeStatusKey(rawStatus);

  if (!key) return CUSTOMER_ORDER_STATUS.PENDING;
  if (PUBLIC_STATUS_SET.has(String(rawStatus || '').trim())) {
    return String(rawStatus).trim();
  }

  if (key === 'cancelled' || key === 'canceled' || key === 'rto') {
    return CUSTOMER_ORDER_STATUS.CANCELLED;
  }
  if (key === 'delivered' || key === 'return requested' || key.includes('return')) {
    return CUSTOMER_ORDER_STATUS.DELIVERED;
  }
  if (key === 'out for delivery' || key === 'ofd') {
    return CUSTOMER_ORDER_STATUS.OUT_FOR_DELIVERY;
  }
  if (
    key === 'shipped' ||
    key === 'in transit' ||
    key === 'pickup exception' ||
    key.includes('transit')
  ) {
    return CUSTOMER_ORDER_STATUS.IN_TRANSIT;
  }
  if (key === 'confirmed' || key === 'processing') {
    return CUSTOMER_ORDER_STATUS.CONFIRMED;
  }
  if (key === 'pending' || key === 'payment failed' || key === 'payment pending') {
    return CUSTOMER_ORDER_STATUS.PENDING;
  }

  return CUSTOMER_ORDER_STATUS.PENDING;
}

function customerStatusStep(publicStatus) {
  switch (publicStatus) {
    case CUSTOMER_ORDER_STATUS.CONFIRMED:
      return 2;
    case CUSTOMER_ORDER_STATUS.IN_TRANSIT:
      return 3;
    case CUSTOMER_ORDER_STATUS.OUT_FOR_DELIVERY:
      return 4;
    case CUSTOMER_ORDER_STATUS.DELIVERED:
      return 5;
    case CUSTOMER_ORDER_STATUS.CANCELLED:
      return 0;
    default:
      return 1;
  }
}

function buildCustomerPublicTimeline(rawStatus) {
  const publicStatus = mapCustomerOrderStatus(rawStatus);
  if (publicStatus === CUSTOMER_ORDER_STATUS.CANCELLED) {
    return [
      { status: CUSTOMER_ORDER_STATUS.PENDING, completed: true },
      { status: CUSTOMER_ORDER_STATUS.CANCELLED, completed: true },
    ];
  }

  const steps = [
    CUSTOMER_ORDER_STATUS.PENDING,
    CUSTOMER_ORDER_STATUS.CONFIRMED,
    CUSTOMER_ORDER_STATUS.IN_TRANSIT,
    CUSTOMER_ORDER_STATUS.OUT_FOR_DELIVERY,
    CUSTOMER_ORDER_STATUS.DELIVERED,
  ];
  const currentStep = customerStatusStep(publicStatus);
  return steps.map((status, index) => ({
    status,
    completed: index + 1 <= currentStep,
  }));
}

function stripCustomerEtaFields(target) {
  if (!target || typeof target !== 'object') return;
  delete target.estimatedDelivery;
  delete target.estimatedDays;
  delete target.etaLabel;
  delete target.currentLocation;
}

function sanitizeCustomerShipmentInfo(shipmentInfo) {
  if (!shipmentInfo || typeof shipmentInfo !== 'object') return undefined;
  return {
    trackingNumber: shipmentInfo.trackingNumber || shipmentInfo.awbCode || null,
    awbCode: shipmentInfo.awbCode || shipmentInfo.trackingNumber || null,
    courier: shipmentInfo.courier || null,
  };
}

function sanitizeCustomerReturnInfo(returnInfo) {
  if (!returnInfo || typeof returnInfo !== 'object') return returnInfo;
  const next = { ...returnInfo };
  delete next.reverseProviderStatus;
  delete next.reverseEvents;
  delete next.reverseLastSyncAt;
  delete next.reverseLastError;
  return next;
}

/**
 * Mutates a customer order payload so internal statuses and ETA never leave the API.
 * Call only after customerCheckout / payment display have been attached from the real DB status.
 * @param {object|null|undefined} order
 */
function sanitizeCustomerOrderForApi(order) {
  if (!order || typeof order !== 'object') return order;

  const publicStatus = mapCustomerOrderStatus(order.orderStatus || order.status);
  order.orderStatus = publicStatus;
  order.status = publicStatus;
  stripCustomerEtaFields(order);

  if (order.shipmentInfo) {
    order.shipmentInfo = sanitizeCustomerShipmentInfo(order.shipmentInfo);
  }

  delete order.shipmentOps;
  delete order.inventoryHold;
  delete order.shippingWeightSnapshot;
  delete order.shippingProvider;

  if (order.shippingSnapshot && typeof order.shippingSnapshot === 'object') {
    const shippingSnapshot = { ...order.shippingSnapshot };
    stripCustomerEtaFields(shippingSnapshot);
    delete shippingSnapshot.provider;
    order.shippingSnapshot = shippingSnapshot;
  }

  if (order.shipping && typeof order.shipping === 'object') {
    const shipping = { ...order.shipping };
    stripCustomerEtaFields(shipping);
    order.shipping = shipping;
  }

  if (order.returnInfo) {
    order.returnInfo = sanitizeCustomerReturnInfo(order.returnInfo);
  }

  return order;
}

/**
 * Customer tracking payload: public status + public timeline only.
 * @param {object} tracking
 * @param {unknown} rawOrderStatus
 */
function sanitizeCustomerTrackingForApi(tracking, rawOrderStatus) {
  const publicStatus = mapCustomerOrderStatus(rawOrderStatus || tracking?.currentStatus);
  return {
    orderId: tracking?.orderId || null,
    currentStatus: publicStatus,
    trackingNumber: tracking?.trackingNumber || null,
    courier: tracking?.courier || null,
    timeline: buildCustomerPublicTimeline(publicStatus),
  };
}

module.exports = {
  CUSTOMER_ORDER_STATUS,
  mapCustomerOrderStatus,
  customerStatusStep,
  buildCustomerPublicTimeline,
  sanitizeCustomerOrderForApi,
  sanitizeCustomerTrackingForApi,
};
