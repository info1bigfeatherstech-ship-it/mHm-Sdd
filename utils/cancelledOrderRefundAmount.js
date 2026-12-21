'use strict';

/**
 * Remaining captured amount to refund when a pending order is cancelled.
 * Uses money actually collected, not the current bill total.
 * After an OOS item edit the bill can drop while captured payment stays the same
 * until Ship Now settlement. Cancel in that window must refund what the customer paid.
 */

const MONEY_EPS = 0.01;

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

function paymentStatusOf(order) {
  return String(order?.paymentStatus || '')
    .trim()
    .toLowerCase();
}

/**
 * @param {object} order
 * @returns {number}
 */
function getCancelledOrderRefundAmount(order) {
  const paymentStatus = paymentStatusOf(order);
  const amountPaidInr = roundMoney2(Math.max(0, Number(order?.amountPaidInr) || 0));
  const alreadyRefundedInr = sumRefundHistoryInr(order);
  const billTotalInr = roundMoney2(Math.max(0, Number(order?.totalAmount) || 0));

  // amountPaidInr is the remaining captured amount after successful refunds.
  if (amountPaidInr > MONEY_EPS) {
    return amountPaidInr;
  }

  if (paymentStatus !== 'paid' && paymentStatus !== 'partially_paid') {
    return 0;
  }

  // Legacy paid rows may have amountPaidInr unset. Prefer the captured snapshot
  // saved when an OOS edit deferred settlement.
  if (paymentStatus === 'paid') {
    const paidAtEdit = roundMoney2(
      Math.max(0, Number(order?.paymentInfo?.oosShippingSettlement?.amountPaidAtEdit) || 0)
    );
    if (paidAtEdit > MONEY_EPS) {
      return roundMoney2(Math.max(0, paidAtEdit - alreadyRefundedInr));
    }
    return billTotalInr;
  }

  return 0;
}

function orderHasCapturedPaymentForCancel(order) {
  const paymentStatus = paymentStatusOf(order);
  const amountPaidInr = roundMoney2(Math.max(0, Number(order?.amountPaidInr) || 0));
  return (
    amountPaidInr > MONEY_EPS ||
    paymentStatus === 'paid' ||
    paymentStatus === 'partially_paid'
  );
}

module.exports = {
  getCancelledOrderRefundAmount,
  orderHasCapturedPaymentForCancel,
  sumRefundHistoryInr,
  roundMoney2,
};
