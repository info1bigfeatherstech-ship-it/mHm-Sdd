/**
 * Customer visibility + retry window for unpaid online checkout.
 * Run: node scripts/verify-customer-order-visibility.js
 */
const assert = require('assert');
const {
  isCustomerVisibleOrder,
  isUnpaidNeverPlacedCheckout,
  buildCustomerCheckoutState,
} = require('../utils/customerOrderVisibility');

function futureHold() {
  return new Date(Date.now() + 20 * 60 * 1000);
}

function pastHold() {
  return new Date(Date.now() - 60 * 1000);
}

function run() {
  const pendingUnpaid = {
    orderStatus: 'pending',
    paymentStatus: 'pending',
    amountPaidInr: 0,
    paymentHoldExpiresAt: futureHold(),
    paymentInfo: { method: 'online', status: 'created' },
  };
  assert.strictEqual(isCustomerVisibleOrder(pendingUnpaid), true);
  assert.strictEqual(buildCustomerCheckoutState(pendingUnpaid).canRetryPayment, true);
  assert.strictEqual(buildCustomerCheckoutState(pendingUnpaid).paymentPending, true);

  const pendingExpired = {
    ...pendingUnpaid,
    paymentHoldExpiresAt: pastHold(),
  };
  assert.strictEqual(isCustomerVisibleOrder(pendingExpired), true);
  assert.strictEqual(buildCustomerCheckoutState(pendingExpired).canRetryPayment, false);
  assert.strictEqual(buildCustomerCheckoutState(pendingExpired).paymentWindowExpired, true);

  const dismissedUnpaid = {
    orderStatus: 'cancelled',
    paymentStatus: 'failed',
    amountPaidInr: 0,
    paymentInfo: {
      method: 'online',
      status: 'abandoned',
      cancellationReason: 'checkout_gateway_dismissed',
    },
  };
  assert.strictEqual(isUnpaidNeverPlacedCheckout(dismissedUnpaid), true);
  assert.strictEqual(isCustomerVisibleOrder(dismissedUnpaid), false);

  const timeoutUnpaid = {
    orderStatus: 'cancelled',
    paymentStatus: 'failed',
    amountPaidInr: 0,
    paymentInfo: { method: 'online', status: 'expired', cancellationReason: 'payment_timeout' },
  };
  assert.strictEqual(isCustomerVisibleOrder(timeoutUnpaid), false);

  const paymentFailedUnpaid = {
    orderStatus: 'payment_failed',
    paymentStatus: 'failed',
    amountPaidInr: 0,
    paymentInfo: { method: 'online' },
  };
  assert.strictEqual(isCustomerVisibleOrder(paymentFailedUnpaid), false);

  const paidPending = {
    orderStatus: 'pending',
    paymentStatus: 'paid',
    amountPaidInr: 193.72,
    paymentInfo: { method: 'online', status: 'success' },
  };
  assert.strictEqual(isCustomerVisibleOrder(paidPending), true);
  assert.strictEqual(buildCustomerCheckoutState(paidPending).paymentPending, false);
  assert.strictEqual(buildCustomerCheckoutState(paidPending).canRetryPayment, false);

  const partialAdvance = {
    orderStatus: 'pending',
    paymentStatus: 'partially_paid',
    amountPaidInr: 50,
    paymentInfo: { method: 'online', splitMode: 'advance' },
  };
  assert.strictEqual(isCustomerVisibleOrder(partialAdvance), true);
  assert.strictEqual(buildCustomerCheckoutState(partialAdvance).canRetryPayment, false);

  const cancelledAfterPay = {
    orderStatus: 'cancelled',
    paymentStatus: 'paid',
    amountPaidInr: 800,
    paymentInfo: { method: 'online', cancellationReason: 'admin_cancelled' },
  };
  assert.strictEqual(isCustomerVisibleOrder(cancelledAfterPay), true);

  const pendingCod = {
    orderStatus: 'pending',
    paymentStatus: 'pending',
    amountPaidInr: 0,
    paymentInfo: { method: 'cod' },
  };
  assert.strictEqual(isCustomerVisibleOrder(pendingCod), true);
  assert.strictEqual(buildCustomerCheckoutState(pendingCod).paymentPending, false);

  const cancelledCod = {
    orderStatus: 'cancelled',
    paymentStatus: 'pending',
    amountPaidInr: 0,
    paymentInfo: { method: 'cod', cancellationReason: 'admin_cancelled' },
  };
  assert.strictEqual(isCustomerVisibleOrder(cancelledCod), true);

  const refunded = {
    orderStatus: 'cancelled',
    paymentStatus: 'refunded',
    amountPaidInr: 400,
    paymentInfo: { method: 'online' },
  };
  assert.strictEqual(isCustomerVisibleOrder(refunded), true);

  console.log('verify-customer-order-visibility: ok');
}

run();
