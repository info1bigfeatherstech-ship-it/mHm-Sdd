'use strict';

/**
 * Admin Payment details card — display mapping only.
 * Does not mutate orders, capture, refund, or fulfilment state.
 *
 * Unpaid cancelled / payment_failed orders often persist amountPaidInr=0 and
 * balanceDueInr=0. Due=0 is not proof that money was collected.
 */

const MONEY_EPS = 0.01;
const REASON_MAX_LEN = 240;

const CAPTURED_PAYMENT_STATUSES = new Set([
  'paid',
  'partially_paid',
  'refunded',
  'partially_refunded',
]);

const TERMINAL_UNPAID_ORDER_STATUSES = new Set(['cancelled', 'payment_failed']);
const DEAD_GATEWAY_STATUSES = new Set(['abandoned', 'expired', 'failed']);

const CANCELLATION_REASON_COPY = Object.freeze({
  checkout_gateway_dismissed: 'Customer closed Razorpay checkout before payment',
  payment_timeout: 'Payment window expired before the customer paid',
  admin_cancelled: 'Admin cancelled this order before payment was collected',
  admin_cancelled_same_day: 'Admin cancelled this same-day order before payment was collected',
  admin_amended_empty: 'Order cancelled after admin removed all items, before payment was collected',
  user_cancelled: 'Customer cancelled this order before payment was collected',
});

function normalizeLower(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function isFiniteNumber(value) {
  return value != null && value !== '' && Number.isFinite(Number(value));
}

function pickNonEmptyString(...values) {
  for (const value of values) {
    const text = String(value == null ? '' : value).trim();
    if (text) return text;
  }
  return null;
}

function sanitizeReasonText(value) {
  const text = String(value == null ? '' : value)
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  if (text.length <= REASON_MAX_LEN) return text;
  return `${text.slice(0, REASON_MAX_LEN - 1)}…`;
}

function humanizeCode(value) {
  const raw = String(value || '')
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!raw) return null;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function toIsoOrNull(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function sessionsOf(order) {
  return Array.isArray(order?.paymentInfo?.sessions) ? order.paymentInfo.sessions : [];
}

function firstSessionValue(order, key) {
  for (const session of sessionsOf(order)) {
    const value = pickNonEmptyString(session?.[key]);
    if (value) return value;
  }
  return null;
}

function capturedSession(order) {
  return (
    sessionsOf(order).find((session) => {
      const status = normalizeLower(session?.status);
      return (
        (status === 'paid' || status === 'success' || status === 'captured') &&
        pickNonEmptyString(session?.razorpayPaymentId)
      );
    }) || null
  );
}

function failedSession(order) {
  return (
    sessionsOf(order).find((session) => {
      const status = normalizeLower(session?.status);
      return status === 'failed' || status === 'abandoned' || status === 'expired';
    }) || null
  );
}

function resolveBillTotal(order) {
  if (isFiniteNumber(order?.totalAmount)) return roundMoney(order.totalAmount);
  return 0;
}

function sumRefundHistoryInr(order) {
  return roundMoney(
    (order?.refundHistory || []).reduce((sum, row) => sum + (Number(row?.amountInr) || 0), 0)
  );
}

function resolveRefundInfo(order) {
  const history = Array.isArray(order?.refundHistory) ? order.refundHistory : [];
  const historyRefundedInr = sumRefundHistoryInr(order);
  const returnInfo = order?.returnInfo || {};
  const returnStatus = normalizeLower(returnInfo.status);
  const returnAmount = roundMoney(Math.max(0, Number(returnInfo.refundAmount) || 0));
  const refundId = pickNonEmptyString(
    returnInfo.refundId,
    history.length ? history[history.length - 1]?.refundId : null
  );

  let refundedInr = historyRefundedInr;
  if (refundedInr <= MONEY_EPS && returnStatus === 'refunded' && returnAmount > MONEY_EPS) {
    refundedInr = returnAmount;
  }

  let refundStatus = 'none';
  let refundStatusLabel = null;
  let refundAmountInr = refundedInr;

  if (returnStatus === 'refund_failed') {
    refundStatus = 'failed';
    refundStatusLabel = 'Failed';
    refundAmountInr = returnAmount > MONEY_EPS ? returnAmount : refundedInr;
  } else if (returnStatus === 'refund_pending') {
    refundStatus = 'pending';
    refundStatusLabel = 'Pending';
    refundAmountInr = returnAmount > MONEY_EPS ? returnAmount : refundedInr;
  } else if (returnStatus === 'refund_unavailable') {
    refundStatus = 'unavailable';
    refundStatusLabel = 'Unavailable';
    refundAmountInr = returnAmount > MONEY_EPS ? returnAmount : refundedInr;
  } else if (
    refundedInr > MONEY_EPS ||
    returnStatus === 'refunded' ||
    normalizeLower(order?.paymentStatus) === 'refunded'
  ) {
    refundStatus = 'processed';
    refundStatusLabel = 'Processed';
    refundAmountInr =
      refundedInr > MONEY_EPS
        ? refundedInr
        : returnAmount > MONEY_EPS
          ? returnAmount
          : roundMoney(Math.max(0, Number(order?.amountPaidInr) || Number(order?.totalAmount) || 0));
  }

  return {
    refundedInr,
    refundAmountInr,
    refundStatus,
    refundStatusLabel,
    razorpayRefundId: refundId,
  };
}

function resolveRemainingPaid(order, billTotal) {
  if (isFiniteNumber(order?.amountPaidInr)) return Math.max(0, roundMoney(order.amountPaidInr));
  if (isFiniteNumber(order?.paymentInfo?.amountPaidInr)) {
    return Math.max(0, roundMoney(order.paymentInfo.amountPaidInr));
  }
  const paymentStatus = normalizeLower(order?.paymentStatus);
  if (paymentStatus === 'paid') return billTotal;
  return 0;
}

function resolveAmountPaid(order, billTotal) {
  const remainingPaidInr = resolveRemainingPaid(order, billTotal);
  const refund = resolveRefundInfo(order);
  const paymentStatus = normalizeLower(order?.paymentStatus);

  if (remainingPaidInr > MONEY_EPS) {
    if (
      refund.refundedInr > MONEY_EPS &&
      paymentStatus !== 'refunded' &&
      remainingPaidInr + MONEY_EPS < refund.refundedInr
    ) {
      return roundMoney(remainingPaidInr + refund.refundedInr);
    }
    if (refund.refundedInr > MONEY_EPS && paymentStatus === 'partially_refunded') {
      return roundMoney(remainingPaidInr + refund.refundedInr);
    }
    return remainingPaidInr;
  }

  if (refund.refundedInr > MONEY_EPS) return refund.refundedInr;
  if (paymentStatus === 'paid' || paymentStatus === 'refunded') return billTotal;
  return 0;
}

function resolveStoredDue(order) {
  if (!isFiniteNumber(order?.balanceDueInr)) return null;
  return Math.max(0, roundMoney(order.balanceDueInr));
}

function isMoneyCaptured(order, amountPaid) {
  if (amountPaid > MONEY_EPS) return true;
  return CAPTURED_PAYMENT_STATUSES.has(normalizeLower(order?.paymentStatus));
}

function isUnpaidTerminal(order, moneyCaptured) {
  if (moneyCaptured) return false;
  const orderStatus = normalizeLower(order?.orderStatus);
  const paymentStatus = normalizeLower(order?.paymentStatus);
  return (
    TERMINAL_UNPAID_ORDER_STATUSES.has(orderStatus) ||
    paymentStatus === 'failed' ||
    DEAD_GATEWAY_STATUSES.has(normalizeLower(order?.paymentInfo?.status))
  );
}

function resolveOpenDue(order, billTotal, amountPaid, storedDue) {
  const remainder = Math.max(0, roundMoney(billTotal - amountPaid));
  if (storedDue != null && storedDue > MONEY_EPS) return storedDue;
  return remainder;
}

function paymentStatusLabel(paymentStatus) {
  const status = normalizeLower(paymentStatus);
  if (status === 'paid' || status === 'confirmed' || status === 'captured') return 'Paid';
  if (status === 'partially_paid' || status === 'advance_paid') return 'Partially Paid';
  if (status === 'pending' || status === 'unpaid' || status === 'initiated') return 'Pending';
  if (status === 'failed') return 'Failed';
  if (status === 'refunded') return 'Refunded';
  if (status === 'partially_refunded') return 'Partially Refunded';
  if (!status) return '—';
  return humanizeCode(status) || '—';
}

function mapCancellationReason(reason) {
  const key = normalizeLower(reason);
  if (!key) return null;
  if (CANCELLATION_REASON_COPY[key]) return CANCELLATION_REASON_COPY[key];
  return sanitizeReasonText(humanizeCode(reason));
}

function mapGatewayDeadReason(gatewayStatus) {
  const status = normalizeLower(gatewayStatus);
  if (status === 'abandoned') return CANCELLATION_REASON_COPY.checkout_gateway_dismissed;
  if (status === 'expired') return CANCELLATION_REASON_COPY.payment_timeout;
  if (status === 'failed') return 'Online payment failed';
  return null;
}

/**
 * @param {object} order
 * @param {{ unpaidTerminal: boolean }} ctx
 * @returns {string|null}
 */
function resolveNotCollectedReason(order, ctx) {
  const paymentInfo = order?.paymentInfo || {};
  const lastFailure = sanitizeReasonText(paymentInfo.lastFailureReason);
  const cancelCopy = mapCancellationReason(paymentInfo.cancellationReason);
  const gatewayCopy = mapGatewayDeadReason(paymentInfo.status);
  const sessionFailure = sanitizeReasonText(failedSession(order)?.failureReason);

  if (ctx.unpaidTerminal) {
    if (cancelCopy) return cancelCopy;
    if (lastFailure) return lastFailure;
    if (sessionFailure) return sessionFailure;
    if (gatewayCopy) return gatewayCopy;
    if (normalizeLower(order?.orderStatus) === 'payment_failed' || normalizeLower(order?.paymentStatus) === 'failed') {
      return 'Online payment was not completed';
    }
    if (normalizeLower(order?.orderStatus) === 'cancelled') {
      return 'Order cancelled before payment was collected';
    }
    return 'Payment was not collected';
  }

  if (lastFailure) return `Last payment attempt failed: ${lastFailure}`;
  if (sessionFailure) return `Last payment attempt failed: ${sessionFailure}`;
  return null;
}

function resolveRazorpayOrderId(order) {
  const paymentInfo = order?.paymentInfo || {};
  return pickNonEmptyString(
    paymentInfo.razorpayOrderId,
    firstSessionValue(order, 'razorpayOrderId'),
    paymentInfo.lastFailedRazorpayOrderId,
    order?.gatewayReferences?.razorpayOrderId,
    order?.razorpayOrderId
  );
}

function resolveRazorpayPaymentId(order, moneyCaptured) {
  const paymentInfo = order?.paymentInfo || {};
  const captured = capturedSession(order);
  if (moneyCaptured) {
    return pickNonEmptyString(
      paymentInfo.razorpayPaymentId,
      captured?.razorpayPaymentId,
      firstSessionValue(order, 'razorpayPaymentId'),
      order?.gatewayReferences?.razorpayPaymentId,
      order?.razorpayPaymentId
    );
  }
  return pickNonEmptyString(
    paymentInfo.lastFailedRazorpayPaymentId,
    failedSession(order)?.razorpayPaymentId,
    paymentInfo.razorpayPaymentId
  );
}

function resolvePaidAt(order, moneyCaptured) {
  if (!moneyCaptured) return null;
  const paymentInfo = order?.paymentInfo || {};
  const captured = capturedSession(order);
  return (
    toIsoOrNull(paymentInfo.paidAt) ||
    toIsoOrNull(captured?.paidAt) ||
    toIsoOrNull(order?.paidAt) ||
    toIsoOrNull(firstSessionValue(order, 'paidAt'))
  );
}

function resolveGatewaySession(order, moneyCaptured) {
  const paymentStatus = normalizeLower(order?.paymentStatus);
  const gatewayStatus = normalizeLower(
    order?.paymentInfo?.status || failedSession(order)?.status || sessionsOf(order)[0]?.status
  );

  if (moneyCaptured || paymentStatus === 'paid' || paymentStatus === 'partially_paid') {
    if (gatewayStatus === 'authorized') {
      return { label: 'Authorized', tone: 'pending' };
    }
    return { label: 'Success', tone: 'success' };
  }

  if (gatewayStatus === 'abandoned') return { label: 'Abandoned (checkout closed)', tone: 'failed' };
  if (gatewayStatus === 'expired') return { label: 'Expired', tone: 'failed' };
  if (gatewayStatus === 'failed' || paymentStatus === 'failed') return { label: 'Failed', tone: 'failed' };
  if (gatewayStatus === 'authorized') return { label: 'Authorized', tone: 'pending' };
  if (
    gatewayStatus === 'created' ||
    gatewayStatus === 'pending' ||
    gatewayStatus === 'initiated' ||
    paymentStatus === 'pending' ||
    paymentStatus === 'initiated' ||
    !gatewayStatus
  ) {
    return { label: 'Awaiting payment', tone: 'pending' };
  }
  return { label: humanizeCode(gatewayStatus) || '—', tone: 'neutral' };
}

/**
 * @param {object|null|undefined} order
 * @returns {object}
 */
function buildAdminOrderPaymentDisplay(order) {
  const safeOrder = order && typeof order === 'object' ? order : {};
  const billTotalInr = resolveBillTotal(safeOrder);
  const remainingPaidInr = resolveRemainingPaid(safeOrder, billTotalInr);
  const refund = resolveRefundInfo(safeOrder);
  const amountPaidInr = resolveAmountPaid(safeOrder, billTotalInr);
  const storedDue = resolveStoredDue(safeOrder);
  const moneyCaptured = isMoneyCaptured(safeOrder, amountPaidInr) || refund.refundedInr > MONEY_EPS;
  const unpaidTerminal = isUnpaidTerminal(safeOrder, moneyCaptured);
  const paymentStatus = normalizeLower(safeOrder.paymentStatus);

  let collectionKind = 'due';
  let collectionLabel = 'Balance due';
  let collectionDueInr = 0;

  if (unpaidTerminal) {
    collectionKind = 'not_collected';
    collectionLabel = 'Not collected';
    collectionDueInr = 0;
  } else if (
    refund.refundStatus === 'processed' &&
    (paymentStatus === 'refunded' || remainingPaidInr <= MONEY_EPS)
  ) {
    collectionKind = 'settled';
    collectionLabel = 'Refunded';
    collectionDueInr = 0;
  } else if (refund.refundStatus === 'processed' && paymentStatus === 'partially_refunded') {
    collectionKind = 'settled';
    collectionLabel = 'Partially refunded';
    collectionDueInr = 0;
  } else if (refund.refundStatus === 'pending' || refund.refundStatus === 'failed' || refund.refundStatus === 'unavailable') {
    collectionKind = 'settled';
    collectionLabel = 'Refund';
    collectionDueInr = 0;
  } else if (moneyCaptured) {
    const due = storedDue != null ? storedDue : Math.max(0, roundMoney(billTotalInr - remainingPaidInr));
    if (due > MONEY_EPS) {
      collectionKind = 'due';
      collectionLabel = 'Balance due';
      collectionDueInr = due;
    } else {
      collectionKind = 'settled';
      collectionLabel = 'All clear';
      collectionDueInr = 0;
    }
  } else {
    const due = resolveOpenDue(safeOrder, billTotalInr, amountPaidInr, storedDue);
    if (due > MONEY_EPS) {
      collectionKind = 'due';
      collectionLabel = 'Balance due';
      collectionDueInr = due;
    } else if (billTotalInr <= MONEY_EPS) {
      collectionKind = 'settled';
      collectionLabel = 'All clear';
      collectionDueInr = 0;
    } else {
      collectionKind = 'due';
      collectionLabel = 'Balance due';
      collectionDueInr = billTotalInr;
    }
  }

  const notCollectedReason = resolveNotCollectedReason(safeOrder, { unpaidTerminal });
  const razorpayOrderId = resolveRazorpayOrderId(safeOrder);
  const razorpayPaymentId = resolveRazorpayPaymentId(safeOrder, moneyCaptured);
  const paidAt = resolvePaidAt(safeOrder, moneyCaptured);
  const gateway = resolveGatewaySession(safeOrder, moneyCaptured);

  let paidAtState = 'unpaid';
  if (moneyCaptured && paidAt) paidAtState = 'paid';
  else if (moneyCaptured) paidAtState = 'paid_missing_timestamp';

  return {
    paymentStatusLabel: paymentStatusLabel(safeOrder.paymentStatus),
    amountPaidInr,
    remainingPaidInr,
    refundedInr: refund.refundAmountInr,
    refundStatus: refund.refundStatus,
    refundStatusLabel: refund.refundStatusLabel,
    razorpayRefundId: refund.razorpayRefundId,
    razorpayRefundIdDisplay: refund.razorpayRefundId || (refund.refundStatus === 'none' ? '—' : 'Not available'),
    billTotalInr,
    moneyCaptured,
    collectionKind,
    collectionLabel,
    collectionDueInr,
    showNotCollectedReason: Boolean(notCollectedReason),
    notCollectedReason,
    paidAt,
    paidAtState,
    razorpayOrderId,
    razorpayPaymentId,
    razorpayOrderIdDisplay: razorpayOrderId || 'Not created',
    razorpayPaymentIdDisplay: razorpayPaymentId || 'Not captured',
    gatewaySessionLabel: gateway.label,
    gatewaySessionTone: gateway.tone,
    paymentStatus,
  };
}

/**
 * Never throw into admin detail responses.
 * @param {object|null|undefined} order
 * @returns {object|null}
 */
function safeBuildAdminOrderPaymentDisplay(order) {
  try {
    return buildAdminOrderPaymentDisplay(order);
  } catch (_err) {
    return null;
  }
}

module.exports = {
  MONEY_EPS,
  CANCELLATION_REASON_COPY,
  buildAdminOrderPaymentDisplay,
  safeBuildAdminOrderPaymentDisplay,
};
