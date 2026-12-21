/**
 * Cancel refund amount + customer payment display checks.
 * Run: node scripts/verify-cancelled-order-refund-and-customer-payment.js
 */
const assert = require('assert');
const {
  getCancelledOrderRefundAmount,
  orderHasCapturedPaymentForCancel,
} = require('../utils/cancelledOrderRefundAmount');
const {
  buildCustomerOrderPaymentDisplay,
  isProductReturnInfo,
} = require('../utils/customerOrderPaymentDisplay');

function run() {
  const fullPaid = {
    orderStatus: 'pending',
    paymentStatus: 'paid',
    totalAmount: 1915.72,
    amountPaidInr: 1915.72,
    balanceDueInr: 0,
    paymentInfo: { method: 'online', splitMode: 'full' },
  };
  assert.strictEqual(getCancelledOrderRefundAmount(fullPaid), 1915.72);

  const fullPaidAfterOos = {
    ...fullPaid,
    totalAmount: 800,
    amountPaidInr: 1915.72,
    paymentInfo: {
      method: 'online',
      splitMode: 'full',
      oosShippingSettlement: { pending: true, amountPaidAtEdit: 1915.72 },
    },
  };
  assert.strictEqual(getCancelledOrderRefundAmount(fullPaidAfterOos), 1915.72);

  const partial = {
    orderStatus: 'pending',
    paymentStatus: 'partially_paid',
    totalAmount: 1915.72,
    amountPaidInr: 95.79,
    balanceDueInr: 1819.93,
    paymentInfo: {
      method: 'online',
      splitMode: 'advance',
      balanceCollectionMethod: 'cod',
    },
  };
  assert.strictEqual(getCancelledOrderRefundAmount(partial), 95.79);

  const partialCoveredAfterOos = {
    orderStatus: 'pending',
    paymentStatus: 'paid',
    totalAmount: 80,
    amountPaidInr: 95.79,
    balanceDueInr: 0,
    paymentInfo: {
      method: 'online',
      splitMode: 'advance',
      balanceCollectionMethod: 'cod',
      oosShippingSettlement: { pending: true, amountPaidAtEdit: 95.79 },
    },
  };
  assert.strictEqual(getCancelledOrderRefundAmount(partialCoveredAfterOos), 95.79);
  assert.strictEqual(orderHasCapturedPaymentForCancel(partialCoveredAfterOos), true);

  const legacyPaid = {
    paymentStatus: 'paid',
    totalAmount: 500,
    amountPaidInr: 0,
    paymentInfo: { method: 'online' },
  };
  assert.strictEqual(getCancelledOrderRefundAmount(legacyPaid), 500);

  const unpaid = {
    paymentStatus: 'pending',
    totalAmount: 500,
    amountPaidInr: 0,
    paymentInfo: { method: 'online' },
  };
  assert.strictEqual(getCancelledOrderRefundAmount(unpaid), 0);

  const partialDisplay = buildCustomerOrderPaymentDisplay(partial);
  assert.strictEqual(partialDisplay.statusLabel, 'Partially paid');
  assert.strictEqual(partialDisplay.amountPaidInr, 95.79);
  assert.strictEqual(partialDisplay.balanceDueInr, 1819.93);
  assert.strictEqual(partialDisplay.dueLabel, 'Pay on delivery');
  assert.strictEqual(partialDisplay.modeLabel, 'Advance + COD');

  const paidDisplay = buildCustomerOrderPaymentDisplay(fullPaid);
  assert.strictEqual(paidDisplay.statusLabel, 'Fully paid');
  assert.strictEqual(paidDisplay.amountPaidInr, 1915.72);
  assert.strictEqual(paidDisplay.showDue, false);

  const pendingOosRefundDisplay = buildCustomerOrderPaymentDisplay(fullPaidAfterOos);
  assert.strictEqual(pendingOosRefundDisplay.refundStatus, 'pending_settlement');
  assert.strictEqual(pendingOosRefundDisplay.refundAmountInr, 1115.72);

  const cancelledRefunded = {
    orderStatus: 'cancelled',
    paymentStatus: 'refunded',
    totalAmount: 800,
    amountPaidInr: 0,
    balanceDueInr: 0,
    refundHistory: [{ refundId: 'rfnd_1', amountInr: 1915.72 }],
    returnInfo: {
      refundContext: 'cancellation',
      status: 'refunded',
      refundAmount: 1915.72,
      refundId: 'rfnd_1',
    },
    paymentInfo: { method: 'online', splitMode: 'full' },
  };
  const cancelledDisplay = buildCustomerOrderPaymentDisplay(cancelledRefunded);
  assert.strictEqual(cancelledDisplay.statusLabel, 'Refunded');
  assert.strictEqual(cancelledDisplay.amountPaidInr, 1915.72);
  assert.strictEqual(cancelledDisplay.refundStatus, 'processed');
  assert.strictEqual(cancelledDisplay.refundAmountInr, 1915.72);
  assert.strictEqual(cancelledDisplay.razorpayRefundId, 'rfnd_1');
  assert.strictEqual(cancelledDisplay.showDue, false);
  assert.strictEqual(isProductReturnInfo(cancelledRefunded.returnInfo), false);

  const productReturn = {
    refundContext: 'product_return',
    status: 'requested',
  };
  assert.strictEqual(isProductReturnInfo(productReturn), true);

  console.log('verify-cancelled-order-refund-and-customer-payment: ok');
}

run();
