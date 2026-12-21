'use strict';

/**
 * Customer-facing order visibility and unpaid-checkout retry state.
 * Admin/staff responses must not use the hide rule.
 *
 * Unpaid online checkout that never captured money is not a placed order.
 * After it becomes cancelled / payment_failed, customers must not see it as
 * "Cancelled" — they never completed payment. Admin still sees the row.
 */

const paymentHoldExpiryService = require('../services/paymentHoldExpiry.service');

const MONEY_EPS = 0.01;
const CAPTURED_PAYMENT_STATUSES = new Set([
  'paid',
  'partially_paid',
  'refunded',
  'partially_refunded',
]);
const TERMINAL_UNPAID_ORDER_STATUSES = new Set(['cancelled', 'payment_failed']);

function normalizeLower(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function paymentMethodOf(order) {
  return normalizeLower(order?.paymentInfo?.method || order?.paymentMethod);
}

function isCodOrder(order) {
  return paymentMethodOf(order) === 'cod';
}

function amountPaidOf(order) {
  const paid = Number(order?.amountPaidInr);
  return Number.isFinite(paid) ? paid : 0;
}

function isMoneyCaptured(order) {
  if (amountPaidOf(order) > MONEY_EPS) return true;
  return CAPTURED_PAYMENT_STATUSES.has(normalizeLower(order?.paymentStatus));
}

/**
 * Online checkout that never captured any payment and is now terminal.
 * COD cancels and paid-then-cancelled orders are excluded.
 */
function isUnpaidNeverPlacedCheckout(order) {
  if (!order || isCodOrder(order) || isMoneyCaptured(order)) return false;
  const orderStatus = normalizeLower(order.orderStatus);
  return TERMINAL_UNPAID_ORDER_STATUSES.has(orderStatus);
}

function isCustomerVisibleOrder(order) {
  return !isUnpaidNeverPlacedCheckout(order);
}

/** Mongo match for customer lists that paginate. Keep in sync with isUnpaidNeverPlacedCheckout. */
function customerVisibleOrderMongoMatch() {
  return {
    $nor: [
      {
        $and: [
          { 'paymentInfo.method': { $ne: 'cod' } },
          {
            $or: [{ amountPaidInr: { $lte: 0.01 } }, { amountPaidInr: { $exists: false } }, { amountPaidInr: null }]
          },
          { paymentStatus: { $nin: ['paid', 'partially_paid', 'refunded', 'partially_refunded'] } },
          { orderStatus: { $in: ['cancelled', 'payment_failed'] } }
        ]
      }
    ]
  };
}

function isUnpaidOnlineCheckoutOpen(order) {
  if (!order || isCodOrder(order) || isMoneyCaptured(order)) return false;
  if (paymentMethodOf(order) && paymentMethodOf(order) !== 'online') return false;
  if (amountPaidOf(order) > MONEY_EPS) return false;
  const orderStatus = normalizeLower(order.orderStatus);
  const paymentStatus = normalizeLower(order.paymentStatus);
  const statusOpen = orderStatus === 'pending' || orderStatus === 'payment_failed';
  const paymentOpen = paymentStatus === 'pending' || paymentStatus === 'failed' || paymentStatus === 'initiated';
  return statusOpen && paymentOpen;
}

function isPaymentHoldExpired(order, atMs = Date.now()) {
  try {
    return paymentHoldExpiryService.isOrderPaymentHoldExpired(order, atMs) === true;
  } catch (_err) {
    return false;
  }
}

/**
 * @param {object|null|undefined} order
 */
function buildCustomerCheckoutState(order) {
  const paymentPending = isUnpaidOnlineCheckoutOpen(order);
  const paymentWindowExpired = paymentPending && isPaymentHoldExpired(order);
  const canRetryPayment = paymentPending && !paymentWindowExpired;
  return {
    paymentPending,
    canRetryPayment,
    paymentWindowExpired,
    paymentHoldExpiresAt: order?.paymentHoldExpiresAt || null,
    customerStatusLabel: paymentPending
      ? paymentWindowExpired
        ? 'Payment window expired'
        : 'Payment pending'
      : null,
  };
}

function attachCustomerCheckoutState(orderLike) {
  if (!orderLike || typeof orderLike !== 'object') return orderLike;
  orderLike.customerCheckout = buildCustomerCheckoutState(orderLike);
  return orderLike;
}

module.exports = {
  isCodOrder,
  isMoneyCaptured,
  isUnpaidNeverPlacedCheckout,
  isCustomerVisibleOrder,
  customerVisibleOrderMongoMatch,
  isUnpaidOnlineCheckoutOpen,
  isPaymentHoldExpired,
  buildCustomerCheckoutState,
  attachCustomerCheckoutState,
};
