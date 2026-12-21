/**
 * Sanity checks for admin confirm/cancel eligibility and same-day binding.
 * Run: node scripts/verify-admin-order-action-eligibility.js
 */
const assert = require('assert');
const { isSameDayOrder } = require('../sameDayDelivery/utils/sameDayDeliveryMode');
const {
  canAdminConfirmCourierOrder,
  canAdminCancelCourierOrder,
  canAdminEditCourierOrderBeforeConfirm,
  isTerminalUnpaidOrderStatus,
  isShipmentBlockedOrderStatus,
  httpStatusForAdminApprovalResult
} = require('../utils/adminOrderActionEligibility');
const { evaluateSameDayShipPayment } = require('../sameDayDelivery/utils/sameDayShipPaymentGate');

function run() {
  const pendingPaidOnline = {
    orderStatus: 'pending',
    paymentStatus: 'paid',
    amountPaidInr: 332.72,
    totalAmount: 332.72,
    fulfillmentMode: null,
    paymentInfo: { method: 'online' },
    sameDay: { pincode: null }
  };
  assert.strictEqual(canAdminConfirmCourierOrder(pendingPaidOnline), true);
  assert.strictEqual(canAdminCancelCourierOrder(pendingPaidOnline), true);
  assert.strictEqual(canAdminEditCourierOrderBeforeConfirm(pendingPaidOnline), true);

  const pendingCod = {
    orderStatus: 'pending',
    paymentStatus: 'pending',
    amountPaidInr: 0,
    totalAmount: 500,
    paymentInfo: { method: 'cod' }
  };
  assert.strictEqual(canAdminConfirmCourierOrder(pendingCod), true);

  const pendingUnpaidOnline = {
    orderStatus: 'pending',
    paymentStatus: 'pending',
    amountPaidInr: 0,
    totalAmount: 500,
    paymentInfo: { method: 'online' }
  };
  assert.strictEqual(canAdminConfirmCourierOrder(pendingUnpaidOnline), false);
  assert.strictEqual(canAdminCancelCourierOrder(pendingUnpaidOnline), true);

  const cancelledFailed = {
    orderStatus: 'cancelled',
    paymentStatus: 'failed',
    amountPaidInr: 0,
    totalAmount: 332.72,
    fulfillmentMode: null,
    paymentInfo: { method: 'online', cancellationReason: 'payment_timeout' },
    sameDay: { pincode: null, shippedAt: null }
  };
  assert.strictEqual(canAdminConfirmCourierOrder(cancelledFailed), false);
  assert.strictEqual(canAdminCancelCourierOrder(cancelledFailed), false);
  assert.strictEqual(canAdminEditCourierOrderBeforeConfirm(cancelledFailed), false);
  assert.strictEqual(isTerminalUnpaidOrderStatus('cancelled'), true);
  assert.strictEqual(isShipmentBlockedOrderStatus('cancelled'), true);

  const paymentFailed = {
    orderStatus: 'payment_failed',
    paymentStatus: 'failed',
    amountPaidInr: 0,
    totalAmount: 199,
    paymentInfo: { method: 'online' }
  };
  assert.strictEqual(canAdminConfirmCourierOrder(paymentFailed), false);
  assert.strictEqual(isShipmentBlockedOrderStatus('payment_failed'), true);

  const emptySameDayObjectCourier = {
    fulfillmentMode: null,
    deliveryMode: 'same_day',
    enquiryType: 'same_day',
    sameDay: { pincode: null }
  };
  assert.strictEqual(isSameDayOrder(emptySameDayObjectCourier), false);
  assert.strictEqual(isSameDayOrder({ fulfillmentMode: 'same_day' }), true);

  const pendingSameDayPaid = {
    orderStatus: 'pending',
    paymentStatus: 'paid',
    amountPaidInr: 990,
    totalAmount: 990,
    fulfillmentMode: 'same_day',
    paymentInfo: { method: 'online' }
  };
  assert.strictEqual(canAdminConfirmCourierOrder(pendingSameDayPaid), false);
  assert.strictEqual(canAdminCancelCourierOrder(pendingSameDayPaid), false);

  assert.strictEqual(
    evaluateSameDayShipPayment({
      paymentStatus: 'partially_paid',
      totalAmount: 990,
      amountPaidInr: 200,
      items: [{ quantity: 1 }]
    }).ok,
    false
  );
  assert.strictEqual(
    evaluateSameDayShipPayment({
      paymentStatus: 'paid',
      totalAmount: 990,
      amountPaidInr: 990,
      items: [{ quantity: 1 }]
    }).ok,
    true
  );

  assert.strictEqual(httpStatusForAdminApprovalResult({ success: true }), 200);
  assert.strictEqual(
    httpStatusForAdminApprovalResult({ success: false, code: 'ORDER_STATUS_NOT_ELIGIBLE' }),
    409
  );
  assert.strictEqual(
    httpStatusForAdminApprovalResult({ success: false, code: 'PAYMENT_NOT_SUCCESSFUL' }),
    403
  );
  assert.strictEqual(
    httpStatusForAdminApprovalResult({ success: false, code: 'SAME_DAY_NO_COURIER_ACCEPT' }),
    400
  );

  console.log('verify-admin-order-action-eligibility: ok');
}

run();
