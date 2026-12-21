'use strict';

/**
 * Customer Payment & Billing card mapping.
 * Display only — does not capture, refund, or change order money.
 */

const MONEY_EPS = 0.01;

function normalizeLower(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function roundMoney2(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function sumRefundHistoryInr(order) {
  return roundMoney2(
    (order?.refundHistory || []).reduce((sum, row) => sum + (Number(row?.amountInr) || 0), 0)
  );
}

function isCancellationRefundInfo(returnInfo) {
  return normalizeLower(returnInfo?.refundContext) === 'cancellation';
}

function isProductReturnInfo(returnInfo) {
  if (!returnInfo || typeof returnInfo !== 'object') return false;
  const status = normalizeLower(returnInfo.status);
  if (!status || status === 'closed') return false;
  if (isCancellationRefundInfo(returnInfo)) return false;
  if (normalizeLower(returnInfo.refundContext) === 'product_return') return true;
  const productReturnStatuses = new Set([
    'requested',
    'approved',
    'rejected',
    'approval_failed',
    'received',
    'qc_passed',
    'refunded',
  ]);
  return productReturnStatuses.has(status) || status.includes('transit') || status.includes('pickup');
}

function resolveMode(order) {
  const method = normalizeLower(order?.paymentInfo?.method || order?.paymentMethod);
  const splitMode = normalizeLower(order?.paymentInfo?.splitMode);
  const balanceCollection = normalizeLower(order?.paymentInfo?.balanceCollectionMethod);

  if (method === 'cod') {
    return {
      modeKey: 'cod',
      modeLabel: 'COD',
    };
  }
  if (splitMode === 'advance' && balanceCollection === 'cod') {
    return {
      modeKey: 'advance_cod',
      modeLabel: 'Advance + COD',
    };
  }
  if (splitMode === 'advance') {
    return {
      modeKey: 'advance_online',
      modeLabel: 'Advance + online',
    };
  }
  return {
    modeKey: 'online',
    modeLabel: 'Online',
  };
}

function resolveAmountPaidInr(order, billTotalInr) {
  const stored = Number(order?.amountPaidInr);
  if (Number.isFinite(stored) && stored > MONEY_EPS) {
    return roundMoney2(stored);
  }
  const status = normalizeLower(order?.paymentStatus);
  const refundedInr = sumRefundHistoryInr(order);
  const returnRefunded =
    normalizeLower(order?.returnInfo?.status) === 'refunded'
      ? roundMoney2(Math.max(0, Number(order?.returnInfo?.refundAmount) || 0))
      : 0;
  // After a full refund, amountPaidInr is reduced to 0. Do not treat that as an unpaid legacy bill.
  if (status === 'refunded' || refundedInr > MONEY_EPS || returnRefunded > MONEY_EPS) {
    return 0;
  }
  if (status === 'paid' && billTotalInr > MONEY_EPS) {
    return billTotalInr;
  }
  return 0;
}

function pickRefundId(order) {
  const history = Array.isArray(order?.refundHistory) ? order.refundHistory : [];
  const fromHistory = history.length ? String(history[history.length - 1]?.refundId || '').trim() : '';
  const fromReturn = String(order?.returnInfo?.refundId || '').trim();
  return fromReturn || fromHistory || null;
}

function resolveRefundState(order) {
  const historyRefundedInr = sumRefundHistoryInr(order);
  const returnInfo = order?.returnInfo || {};
  const returnStatus = normalizeLower(returnInfo.status);
  const returnAmount = roundMoney2(Math.max(0, Number(returnInfo.refundAmount) || 0));
  const cancellationRefund = isCancellationRefundInfo(returnInfo);
  const paymentStatus = normalizeLower(order?.paymentStatus);

  let refundedInr = historyRefundedInr;
  if (refundedInr <= MONEY_EPS && returnStatus === 'refunded' && returnAmount > MONEY_EPS) {
    refundedInr = returnAmount;
  }

  let refundStatus = 'none';
  let refundAmountInr = refundedInr;
  let refundLabel = null;
  let refundMessage = null;

  if (cancellationRefund && returnStatus === 'refund_failed') {
    refundStatus = 'failed';
    refundAmountInr = returnAmount > MONEY_EPS ? returnAmount : refundedInr;
    refundLabel = 'Refund failed';
    refundMessage =
      refundAmountInr > MONEY_EPS
        ? `Refund of ₹${refundAmountInr.toFixed(2)} could not be completed. Support will follow up.`
        : 'Refund could not be completed. Support will follow up.';
  } else if (cancellationRefund && (returnStatus === 'refund_pending' || returnStatus === 'refund_unavailable')) {
    refundStatus = returnStatus === 'refund_unavailable' ? 'unavailable' : 'pending';
    refundAmountInr = returnAmount > MONEY_EPS ? returnAmount : refundedInr;
    refundLabel = returnStatus === 'refund_unavailable' ? 'Refund unavailable' : 'Refund pending';
    refundMessage =
      refundAmountInr > MONEY_EPS
        ? `Refund of ₹${refundAmountInr.toFixed(2)} is ${returnStatus === 'refund_unavailable' ? 'not available automatically' : 'being processed'}.`
        : 'Refund is being processed.';
  } else if (
    refundedInr > MONEY_EPS ||
    (returnStatus === 'refunded' && returnAmount > MONEY_EPS) ||
    paymentStatus === 'refunded'
  ) {
    refundStatus = 'processed';
    refundAmountInr =
      refundedInr > MONEY_EPS
        ? refundedInr
        : returnAmount > MONEY_EPS
          ? returnAmount
          : roundMoney2(Math.max(0, Number(order?.amountPaidInr) || Number(order?.totalAmount) || 0));
    refundLabel = 'Refund processed';
    refundMessage = `₹${refundAmountInr.toFixed(2)} has been refunded to the original payment method.`;
  }

  const settlement = order?.paymentInfo?.oosShippingSettlement;
  const amountPaidInr = roundMoney2(Math.max(0, Number(order?.amountPaidInr) || 0));
  const billTotalInr = roundMoney2(Math.max(0, Number(order?.totalAmount) || 0));
  let pendingSettlementRefundInr = 0;
  if (
    settlement?.pending === true &&
    normalizeLower(order?.orderStatus) !== 'cancelled' &&
    amountPaidInr > billTotalInr + MONEY_EPS
  ) {
    pendingSettlementRefundInr = roundMoney2(amountPaidInr - billTotalInr);
    if (refundStatus === 'none') {
      refundStatus = 'pending_settlement';
      refundAmountInr = pendingSettlementRefundInr;
      refundLabel = 'Refund after shipment booking';
      refundMessage = `₹${pendingSettlementRefundInr.toFixed(2)} will be refunded after the shipment is booked.`;
    }
  }

  return {
    refundStatus,
    refundAmountInr,
    refundedInr: refundedInr > MONEY_EPS ? refundedInr : refundStatus === 'processed' ? refundAmountInr : 0,
    refundLabel,
    refundMessage,
    pendingSettlementRefundInr,
    razorpayRefundId: pickRefundId(order),
  };
}

function buildCustomerOrderPaymentDisplay(order) {
  const safeOrder = order && typeof order === 'object' ? order : {};
  const billTotalInr = roundMoney2(Math.max(0, Number(safeOrder.totalAmount) || 0));
  const remainingPaidInr = resolveAmountPaidInr(safeOrder, billTotalInr);
  const refund = resolveRefundState(safeOrder);
  // If a successful refund reduced amountPaidInr, original paid is remaining + refunded.
  // If refund was recorded without reducing amountPaidInr, original paid stays amountPaidInr.
  let amountPaidDisplayInr = remainingPaidInr;
  if (amountPaidDisplayInr <= MONEY_EPS && refund.refundStatus === 'processed' && refund.refundAmountInr > MONEY_EPS) {
    amountPaidDisplayInr = refund.refundAmountInr;
  } else if (refund.refundedInr > MONEY_EPS) {
    if (remainingPaidInr <= MONEY_EPS) {
      amountPaidDisplayInr = refund.refundedInr;
    } else if (
      remainingPaidInr + MONEY_EPS >= refund.refundedInr &&
      (normalizeLower(safeOrder.paymentStatus) === 'refunded' ||
        normalizeLower(safeOrder.orderStatus) === 'cancelled')
    ) {
      amountPaidDisplayInr = remainingPaidInr;
    } else {
      amountPaidDisplayInr = roundMoney2(remainingPaidInr + refund.refundedInr);
    }
  }

  const orderStatus = normalizeLower(safeOrder.orderStatus);
  const paymentStatus = normalizeLower(safeOrder.paymentStatus);
  const cancelled = orderStatus === 'cancelled';
  const mode = resolveMode(safeOrder);

  let balanceDueInr = 0;
  if (!cancelled && paymentStatus !== 'refunded') {
    const storedDue = Number(safeOrder.balanceDueInr);
    if (Number.isFinite(storedDue)) {
      balanceDueInr = roundMoney2(Math.max(0, storedDue));
    } else {
      balanceDueInr = roundMoney2(Math.max(0, billTotalInr - remainingPaidInr));
    }
    if (mode.modeKey === 'cod' && balanceDueInr <= MONEY_EPS && billTotalInr > MONEY_EPS && paymentStatus !== 'paid') {
      balanceDueInr = billTotalInr;
    }
  }

  let statusKey = 'unpaid';
  let statusLabel = 'Payment pending';
  if (paymentStatus === 'refunded' || (cancelled && refund.refundStatus === 'processed' && balanceDueInr <= MONEY_EPS)) {
    statusKey = 'refunded';
    statusLabel = 'Refunded';
  } else if (refund.refundStatus === 'failed') {
    statusKey = 'refund_failed';
    statusLabel = 'Refund failed';
  } else if (refund.refundStatus === 'pending' || refund.refundStatus === 'unavailable') {
    statusKey = 'refund_pending';
    statusLabel = refund.refundLabel || 'Refund pending';
  } else if (paymentStatus === 'partially_refunded' || refund.refundStatus === 'processed') {
    statusKey = 'partially_refunded';
    statusLabel = 'Partially refunded';
  } else if (paymentStatus === 'partially_paid' || (amountPaidDisplayInr > MONEY_EPS && balanceDueInr > MONEY_EPS)) {
    statusKey = 'partially_paid';
    statusLabel = 'Partially paid';
  } else if (paymentStatus === 'paid' || (amountPaidDisplayInr > MONEY_EPS && balanceDueInr <= MONEY_EPS && mode.modeKey !== 'cod')) {
    statusKey = 'paid';
    statusLabel = 'Fully paid';
  } else if (mode.modeKey === 'cod') {
    statusKey = 'cod';
    statusLabel = 'Pay on delivery';
  } else if (paymentStatus === 'failed') {
    statusKey = 'failed';
    statusLabel = 'Payment failed';
  }

  const dueLabel =
    mode.modeKey === 'cod' || mode.modeKey === 'advance_cod'
      ? 'Pay on delivery'
      : 'Balance due';

  const listParts = [];
  if (amountPaidDisplayInr > MONEY_EPS) {
    listParts.push(`Paid ₹${amountPaidDisplayInr.toFixed(2)}`);
  }
  if (balanceDueInr > MONEY_EPS) {
    listParts.push(`${dueLabel} ₹${balanceDueInr.toFixed(2)}`);
  }
  if (refund.refundStatus === 'processed' && refund.refundAmountInr > MONEY_EPS) {
    listParts.push(`Refunded ₹${refund.refundAmountInr.toFixed(2)}`);
  } else if (refund.refundLabel) {
    listParts.push(refund.refundLabel);
  }

  return {
    modeKey: mode.modeKey,
    modeLabel: mode.modeLabel,
    statusKey,
    statusLabel,
    billTotalInr,
    amountPaidInr: amountPaidDisplayInr,
    remainingPaidInr,
    balanceDueInr,
    dueLabel,
    showDue: balanceDueInr > MONEY_EPS,
    refundStatus: refund.refundStatus,
    refundAmountInr: refund.refundAmountInr,
    razorpayRefundId: refund.razorpayRefundId,
    refundLabel: refund.refundLabel,
    refundMessage: refund.refundMessage,
    pendingSettlementRefundInr: refund.pendingSettlementRefundInr,
    listSummary: listParts.join(' · '),
    isProductReturn: isProductReturnInfo(safeOrder.returnInfo),
  };
}

function attachCustomerOrderPaymentDisplay(orderLike) {
  if (!orderLike || typeof orderLike !== 'object') return orderLike;
  orderLike.customerPaymentDisplay = buildCustomerOrderPaymentDisplay(orderLike);
  return orderLike;
}

module.exports = {
  buildCustomerOrderPaymentDisplay,
  attachCustomerOrderPaymentDisplay,
  isProductReturnInfo,
  isCancellationRefundInfo,
};
