/**
 * Sanity checks for admin Payment details display mapping.
 * Run: node scripts/verify-admin-order-payment-display.js
 */
const assert = require('assert');
const { buildAdminOrderPaymentDisplay } = require('../utils/adminOrderPaymentDisplay');

function run() {
  const dismissedUnpaid = {
    _id: '6b2648c18c315786bbe39d91',
    orderId: 'MHM-ECOMM-007298',
    orderStatus: 'cancelled',
    paymentStatus: 'failed',
    paymentMethod: 'advance',
    totalAmount: 1396.24,
    amountPaidInr: 0,
    balanceDueInr: 0,
    createdAt: '2026-12-19T09:05:05.176Z',
    updatedAt: '2026-12-19T09:06:10.000Z',
    paymentInfo: {
      method: 'advance',
      status: 'abandoned',
      cancellationReason: 'checkout_gateway_dismissed',
      razorpayOrderId: 'order_UDqj8Upewc0SPr',
      sessions: [{ razorpayOrderId: 'order_UDqj8Upewc0SPr', status: 'created' }],
    },
  };
  const dismissed = buildAdminOrderPaymentDisplay(dismissedUnpaid);
  assert.strictEqual(dismissed.collectionKind, 'not_collected');
  assert.strictEqual(dismissed.collectionLabel, 'Not collected');
  assert.strictEqual(dismissed.moneyCaptured, false);
  assert.strictEqual(dismissed.amountPaidInr, 0);
  assert.strictEqual(
    dismissed.notCollectedReason,
    'Customer closed Razorpay checkout before payment'
  );
  assert.strictEqual(dismissed.paidAt, null);
  assert.strictEqual(dismissed.paidAtState, 'unpaid');
  assert.strictEqual(dismissed.razorpayOrderId, 'order_UDqj8Upewc0SPr');
  assert.strictEqual(dismissed.razorpayPaymentId, null);
  assert.strictEqual(dismissed.razorpayPaymentIdDisplay, 'Not captured');
  assert.strictEqual(dismissed.gatewaySessionLabel, 'Abandoned (checkout closed)');
  assert.notStrictEqual(dismissed.razorpayPaymentIdDisplay, 'pay_315786bbe39d91');
  assert.notStrictEqual(dismissed.collectionLabel, 'All clear');

  const timeoutUnpaid = buildAdminOrderPaymentDisplay({
    orderStatus: 'cancelled',
    paymentStatus: 'failed',
    totalAmount: 500,
    amountPaidInr: 0,
    balanceDueInr: 0,
    paymentInfo: { method: 'online', status: 'expired', cancellationReason: 'payment_timeout' },
  });
  assert.strictEqual(timeoutUnpaid.collectionKind, 'not_collected');
  assert.strictEqual(timeoutUnpaid.notCollectedReason, 'Payment window expired before the customer paid');
  assert.strictEqual(timeoutUnpaid.gatewaySessionLabel, 'Expired');

  const gatewayFailed = buildAdminOrderPaymentDisplay({
    orderStatus: 'payment_failed',
    paymentStatus: 'failed',
    totalAmount: 220,
    amountPaidInr: 0,
    balanceDueInr: 0,
    paymentInfo: {
      method: 'online',
      status: 'failed',
      lastFailureReason: 'Payment declined by bank',
      lastFailureCode: 'BAD_REQUEST_ERROR',
      lastFailedRazorpayPaymentId: 'pay_realFailedAttempt1',
      razorpayOrderId: 'order_realOrder1',
    },
  });
  assert.strictEqual(gatewayFailed.collectionKind, 'not_collected');
  assert.strictEqual(gatewayFailed.notCollectedReason, 'Payment declined by bank');
  assert.strictEqual(gatewayFailed.razorpayPaymentId, 'pay_realFailedAttempt1');
  assert.strictEqual(gatewayFailed.gatewaySessionLabel, 'Failed');

  const paidSettled = buildAdminOrderPaymentDisplay({
    orderStatus: 'pending',
    paymentStatus: 'paid',
    totalAmount: 332.72,
    amountPaidInr: 332.72,
    balanceDueInr: 0,
    paymentInfo: {
      method: 'online',
      status: 'success',
      razorpayOrderId: 'order_paid123',
      razorpayPaymentId: 'pay_paid123',
      paidAt: '2026-12-20T10:00:00.000Z',
    },
  });
  assert.strictEqual(paidSettled.collectionKind, 'settled');
  assert.strictEqual(paidSettled.collectionLabel, 'All clear');
  assert.strictEqual(paidSettled.moneyCaptured, true);
  assert.strictEqual(paidSettled.showNotCollectedReason, false);
  assert.strictEqual(paidSettled.paidAt, '2026-12-20T10:00:00.000Z');
  assert.strictEqual(paidSettled.razorpayPaymentId, 'pay_paid123');
  assert.strictEqual(paidSettled.gatewaySessionLabel, 'Success');
  assert.strictEqual(paidSettled.paymentStatusLabel, 'Paid');

  const paidMustNotUseCreatedAt = buildAdminOrderPaymentDisplay({
    orderStatus: 'confirmed',
    paymentStatus: 'paid',
    totalAmount: 100,
    amountPaidInr: 100,
    balanceDueInr: 0,
    createdAt: '2026-12-19T09:05:05.176Z',
    paymentInfo: { method: 'online', status: 'success', razorpayPaymentId: 'pay_x' },
  });
  assert.strictEqual(paidMustNotUseCreatedAt.paidAt, null);
  assert.strictEqual(paidMustNotUseCreatedAt.paidAtState, 'paid_missing_timestamp');

  const partialAdvance = buildAdminOrderPaymentDisplay({
    orderStatus: 'pending',
    paymentStatus: 'partially_paid',
    totalAmount: 1000,
    amountPaidInr: 50,
    balanceDueInr: 950,
    paymentInfo: {
      method: 'advance',
      status: 'success',
      razorpayOrderId: 'order_adv',
      razorpayPaymentId: 'pay_adv',
      paidAt: '2026-12-20T11:00:00.000Z',
    },
  });
  assert.strictEqual(partialAdvance.collectionKind, 'due');
  assert.strictEqual(partialAdvance.collectionLabel, 'Balance due');
  assert.strictEqual(partialAdvance.collectionDueInr, 950);
  assert.strictEqual(partialAdvance.paymentStatusLabel, 'Partially Paid');

  const pendingCod = buildAdminOrderPaymentDisplay({
    orderStatus: 'pending',
    paymentStatus: 'pending',
    totalAmount: 500,
    amountPaidInr: 0,
    balanceDueInr: 500,
    paymentInfo: { method: 'cod' },
  });
  assert.strictEqual(pendingCod.collectionKind, 'due');
  assert.strictEqual(pendingCod.collectionDueInr, 500);
  assert.strictEqual(pendingCod.showNotCollectedReason, false);
  assert.strictEqual(pendingCod.paidAtState, 'unpaid');
  assert.strictEqual(pendingCod.gatewaySessionLabel, 'Awaiting payment');

  const pendingOnlineUnpaid = buildAdminOrderPaymentDisplay({
    orderStatus: 'pending',
    paymentStatus: 'pending',
    totalAmount: 448.88,
    amountPaidInr: 0,
    balanceDueInr: 448.88,
    paymentInfo: { method: 'online', status: 'created', razorpayOrderId: 'order_open' },
  });
  assert.strictEqual(pendingOnlineUnpaid.collectionKind, 'due');
  assert.strictEqual(pendingOnlineUnpaid.collectionDueInr, 448.88);
  assert.strictEqual(pendingOnlineUnpaid.razorpayOrderIdDisplay, 'order_open');
  assert.strictEqual(pendingOnlineUnpaid.razorpayPaymentIdDisplay, 'Not captured');

  const pendingRetryableFailure = buildAdminOrderPaymentDisplay({
    orderStatus: 'pending',
    paymentStatus: 'pending',
    totalAmount: 200,
    amountPaidInr: 0,
    balanceDueInr: 200,
    paymentInfo: {
      method: 'online',
      status: 'created',
      lastFailureReason: 'Card expired',
    },
  });
  assert.strictEqual(pendingRetryableFailure.collectionKind, 'due');
  assert.strictEqual(pendingRetryableFailure.notCollectedReason, 'Last payment attempt failed: Card expired');

  const pendingDueWronglyZero = buildAdminOrderPaymentDisplay({
    orderStatus: 'pending',
    paymentStatus: 'pending',
    totalAmount: 300,
    amountPaidInr: 0,
    balanceDueInr: 0,
    paymentInfo: { method: 'online', status: 'created' },
  });
  assert.strictEqual(pendingDueWronglyZero.collectionKind, 'due');
  assert.strictEqual(pendingDueWronglyZero.collectionDueInr, 300);

  const refundedPaid = buildAdminOrderPaymentDisplay({
    orderStatus: 'cancelled',
    paymentStatus: 'refunded',
    totalAmount: 800,
    amountPaidInr: 800,
    balanceDueInr: 0,
    paymentInfo: {
      method: 'online',
      status: 'success',
      razorpayPaymentId: 'pay_refunded',
      paidAt: '2026-12-18T08:00:00.000Z',
      cancellationReason: 'admin_cancelled',
    },
  });
  assert.strictEqual(refundedPaid.collectionKind, 'settled');
  assert.strictEqual(refundedPaid.collectionLabel, 'Refunded');
  assert.strictEqual(refundedPaid.amountPaidInr, 800);
  assert.strictEqual(refundedPaid.refundedInr, 800);
  assert.strictEqual(refundedPaid.refundStatus, 'processed');
  assert.strictEqual(refundedPaid.showNotCollectedReason, false);
  assert.strictEqual(refundedPaid.moneyCaptured, true);

  const refundedAfterPaidZeroed = buildAdminOrderPaymentDisplay({
    orderStatus: 'cancelled',
    paymentStatus: 'refunded',
    totalAmount: 1371.24,
    amountPaidInr: 0,
    balanceDueInr: 0,
    refundHistory: [{ refundId: 'rfnd_test_1', amountInr: 1371.24, status: 'processed' }],
    returnInfo: {
      refundContext: 'cancellation',
      status: 'refunded',
      refundAmount: 1371.24,
      refundId: 'rfnd_test_1',
    },
    paymentInfo: {
      method: 'online',
      status: 'success',
      razorpayPaymentId: 'pay_refunded_zero',
      paidAt: '2026-12-21T07:07:00.000Z',
    },
  });
  assert.strictEqual(refundedAfterPaidZeroed.amountPaidInr, 1371.24);
  assert.strictEqual(refundedAfterPaidZeroed.refundedInr, 1371.24);
  assert.strictEqual(refundedAfterPaidZeroed.refundStatusLabel, 'Processed');
  assert.strictEqual(refundedAfterPaidZeroed.razorpayRefundIdDisplay, 'rfnd_test_1');
  assert.strictEqual(refundedAfterPaidZeroed.collectionLabel, 'Refunded');

  const cancelledPaid = buildAdminOrderPaymentDisplay({
    orderStatus: 'cancelled',
    paymentStatus: 'paid',
    totalAmount: 800,
    amountPaidInr: 800,
    balanceDueInr: 0,
    paymentInfo: {
      method: 'online',
      status: 'success',
      razorpayPaymentId: 'pay_was_paid',
      paidAt: '2026-12-18T08:00:00.000Z',
      cancellationReason: 'admin_cancelled',
    },
  });
  assert.strictEqual(cancelledPaid.collectionKind, 'settled');
  assert.strictEqual(cancelledPaid.showNotCollectedReason, false);

  const cancelledCodUnpaid = buildAdminOrderPaymentDisplay({
    orderStatus: 'cancelled',
    paymentStatus: 'pending',
    totalAmount: 500,
    amountPaidInr: 0,
    balanceDueInr: 500,
    paymentInfo: { method: 'cod', cancellationReason: 'admin_cancelled' },
  });
  assert.strictEqual(cancelledCodUnpaid.collectionKind, 'not_collected');
  assert.strictEqual(
    cancelledCodUnpaid.notCollectedReason,
    'Admin cancelled this order before payment was collected'
  );

  const emptyOrder = buildAdminOrderPaymentDisplay(null);
  assert.strictEqual(emptyOrder.collectionKind, 'settled');
  assert.strictEqual(emptyOrder.razorpayOrderIdDisplay, 'Not created');
  assert.strictEqual(emptyOrder.razorpayPaymentIdDisplay, 'Not captured');

  console.log('verify-admin-order-payment-display: ok');
}

run();
