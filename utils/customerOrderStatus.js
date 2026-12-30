'use strict';

/**
 * Customer-facing order status only.
 * Internal fulfillment values stay in DB/admin. Storefront APIs must emit
 * these public labels and nothing more specific.
 *
 * Standard / courier orders keep the 5-step courier journey.
 * Same-day orders use a separate mapper: last public status is Shipped.
 */

const CUSTOMER_ORDER_STATUS = Object.freeze({
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  IN_TRANSIT: 'In Transit',
  OUT_FOR_DELIVERY: 'Out for Delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
});

const CUSTOMER_SAME_DAY_ORDER_STATUS = Object.freeze({
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  SHIPPED: 'Shipped',
  CANCELLED: 'Cancelled',
});

const PUBLIC_STATUS_SET = new Set(Object.values(CUSTOMER_ORDER_STATUS));
const SAME_DAY_PUBLIC_STATUS_SET = new Set(Object.values(CUSTOMER_SAME_DAY_ORDER_STATUS));

function normalizeStatusKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function isSameDayFulfillmentMode(fulfillmentMode) {
  return String(fulfillmentMode || '')
    .trim()
    .toLowerCase() === 'same_day';
}

/**
 * Map any internal or already-public status onto one customer label.
 * Standard / courier only. Same-day orders must use mapCustomerFacingOrderStatus.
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

/**
 * Same-day customer labels. Courier in-transit / OFD / delivered never appear;
 * shipped is the last successful status.
 * @param {unknown} rawStatus
 * @returns {string}
 */
function mapCustomerSameDayOrderStatus(rawStatus) {
  const original = String(rawStatus || '').trim();
  const key = normalizeStatusKey(rawStatus);

  if (!key) return CUSTOMER_SAME_DAY_ORDER_STATUS.PENDING;
  if (SAME_DAY_PUBLIC_STATUS_SET.has(original)) {
    return original;
  }

  if (key === 'cancelled' || key === 'canceled' || key === 'rto' || key === 'payment failed') {
    return CUSTOMER_SAME_DAY_ORDER_STATUS.CANCELLED;
  }
  if (key === 'confirmed' || key === 'processing') {
    return CUSTOMER_SAME_DAY_ORDER_STATUS.CONFIRMED;
  }
  if (
    key === 'shipped' ||
    key === 'in transit' ||
    key === 'out for delivery' ||
    key === 'ofd' ||
    key === 'delivered' ||
    key === 'pickup exception' ||
    key.includes('transit')
  ) {
    return CUSTOMER_SAME_DAY_ORDER_STATUS.SHIPPED;
  }
  if (key === 'pending' || key === 'payment pending') {
    return CUSTOMER_SAME_DAY_ORDER_STATUS.PENDING;
  }

  return CUSTOMER_SAME_DAY_ORDER_STATUS.PENDING;
}

/**
 * @param {unknown} rawStatus
 * @param {unknown} fulfillmentMode
 * @returns {string}
 */
function mapCustomerFacingOrderStatus(rawStatus, fulfillmentMode) {
  if (isSameDayFulfillmentMode(fulfillmentMode)) {
    return mapCustomerSameDayOrderStatus(rawStatus);
  }
  return mapCustomerOrderStatus(rawStatus);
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

function customerSameDayStatusStep(publicStatus) {
  switch (publicStatus) {
    case CUSTOMER_SAME_DAY_ORDER_STATUS.CONFIRMED:
      return 2;
    case CUSTOMER_SAME_DAY_ORDER_STATUS.SHIPPED:
      return 3;
    case CUSTOMER_SAME_DAY_ORDER_STATUS.CANCELLED:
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

function buildCustomerSameDayPublicTimeline(rawStatus) {
  const publicStatus = mapCustomerSameDayOrderStatus(rawStatus);
  if (publicStatus === CUSTOMER_SAME_DAY_ORDER_STATUS.CANCELLED) {
    return [
      { status: CUSTOMER_SAME_DAY_ORDER_STATUS.PENDING, completed: true },
      { status: CUSTOMER_SAME_DAY_ORDER_STATUS.CANCELLED, completed: true },
    ];
  }

  const steps = [
    CUSTOMER_SAME_DAY_ORDER_STATUS.PENDING,
    CUSTOMER_SAME_DAY_ORDER_STATUS.CONFIRMED,
    CUSTOMER_SAME_DAY_ORDER_STATUS.SHIPPED,
  ];
  const currentStep = customerSameDayStatusStep(publicStatus);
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

  const sameDay = isSameDayFulfillmentMode(order.fulfillmentMode);
  const publicStatus = mapCustomerFacingOrderStatus(
    order.orderStatus || order.status,
    order.fulfillmentMode
  );
  order.orderStatus = publicStatus;
  order.status = publicStatus;
  stripCustomerEtaFields(order);

  if (sameDay) {
    order.shipmentInfo = {
      trackingNumber: null,
      awbCode: null,
      courier: null,
    };
  } else if (order.shipmentInfo) {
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
 * @param {unknown} [fulfillmentMode]
 */
function sanitizeCustomerTrackingForApi(tracking, rawOrderStatus, fulfillmentMode) {
  const sameDay = isSameDayFulfillmentMode(fulfillmentMode);
  const publicStatus = mapCustomerFacingOrderStatus(
    rawOrderStatus || tracking?.currentStatus,
    fulfillmentMode
  );
  return {
    orderId: tracking?.orderId || null,
    currentStatus: publicStatus,
    trackingNumber: sameDay ? null : tracking?.trackingNumber || null,
    courier: sameDay ? null : tracking?.courier || null,
    timeline: sameDay
      ? buildCustomerSameDayPublicTimeline(publicStatus)
      : buildCustomerPublicTimeline(publicStatus),
  };
}

module.exports = {
  CUSTOMER_ORDER_STATUS,
  CUSTOMER_SAME_DAY_ORDER_STATUS,
  isSameDayFulfillmentMode,
  mapCustomerOrderStatus,
  mapCustomerSameDayOrderStatus,
  mapCustomerFacingOrderStatus,
  customerStatusStep,
  customerSameDayStatusStep,
  buildCustomerPublicTimeline,
  buildCustomerSameDayPublicTimeline,
  sanitizeCustomerOrderForApi,
  sanitizeCustomerTrackingForApi,
};
