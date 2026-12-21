'use strict';

/**
 * Admin courier confirm / cancel / pre-confirm edit eligibility.
 * Keep in sync with admin order detail UI and PUT /orders/admin/items/:orderId/status.
 *
 * Confirm: pending + not same-day + payment gate.
 * Cancel / item-address edit: pending + not same-day.
 * Same-day identity is fulfillmentMode === "same_day" only.
 */

const { evaluateOrderPaymentForShiprocketFulfillment } = require('./orderFulfillmentPaymentGate');
const { isSameDayOrder } = require('../sameDayDelivery/utils/sameDayDeliveryMode');

const TERMINAL_UNPAID_ORDER_STATUSES = Object.freeze(['cancelled', 'payment_failed']);
const SHIPMENT_BLOCKED_ORDER_STATUSES = Object.freeze(['cancelled', 'payment_failed', 'rto']);

function normalizeLower(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function isTerminalUnpaidOrderStatus(orderStatus) {
  return TERMINAL_UNPAID_ORDER_STATUSES.includes(normalizeLower(orderStatus));
}

function isShipmentBlockedOrderStatus(orderStatus) {
  return SHIPMENT_BLOCKED_ORDER_STATUSES.includes(normalizeLower(orderStatus));
}

/**
 * @param {object|null|undefined} order
 * @returns {boolean}
 */
function canAdminCancelCourierOrder(order) {
  if (!order || isSameDayOrder(order)) return false;
  return normalizeLower(order.orderStatus) === 'pending';
}

/**
 * @param {object|null|undefined} order
 * @returns {boolean}
 */
function canAdminEditCourierOrderBeforeConfirm(order) {
  return canAdminCancelCourierOrder(order);
}

/**
 * @param {object|null|undefined} order
 * @returns {boolean}
 */
function canAdminConfirmCourierOrder(order) {
  if (!canAdminCancelCourierOrder(order)) return false;
  return evaluateOrderPaymentForShiprocketFulfillment(order).ok === true;
}

/**
 * HTTP status for guarded confirm/cancel results from adminOrderApproval.service.
 * @param {{ success?: boolean, code?: string|null }} result
 * @returns {number}
 */
function httpStatusForAdminApprovalResult(result) {
  if (result?.success) return 200;
  const code = String(result?.code || '');
  if (code === 'ORDER_NOT_FOUND') return 404;
  if (
    code === 'ORDER_ID_REQUIRED' ||
    code === 'SAME_DAY_NO_COURIER_ACCEPT' ||
    code === 'SAME_DAY_USE_SDD_CANCEL'
  ) {
    return 400;
  }
  if (
    code === 'PAYMENT_REQUIRED' ||
    code === 'ADVANCE_OR_FULL_PAYMENT_REQUIRED' ||
    code === 'UNSUPPORTED_PAYMENT_METHOD' ||
    code === 'PAYMENT_NOT_SUCCESSFUL' ||
    code === 'ORDER_REQUIRED' ||
    code === 'SHIPMENT_PAYMENT_BLOCKED'
  ) {
    return 403;
  }
  if (code === 'CONFIRM_INTERNAL_ERROR' || code === 'CANCEL_INTERNAL_ERROR') return 500;
  return 409;
}

module.exports = {
  TERMINAL_UNPAID_ORDER_STATUSES,
  SHIPMENT_BLOCKED_ORDER_STATUSES,
  isTerminalUnpaidOrderStatus,
  isShipmentBlockedOrderStatus,
  canAdminCancelCourierOrder,
  canAdminEditCourierOrderBeforeConfirm,
  canAdminConfirmCourierOrder,
  httpStatusForAdminApprovalResult
};
