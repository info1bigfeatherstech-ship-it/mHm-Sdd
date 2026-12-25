'use strict';

const Order = require('../models/Order');
const { buildCustomerCheckoutState } = require('./customerOrderVisibility');

/**
 * Latest unpaid online checkout that can still be paid.
 * Used to resume Razorpay after dismiss instead of creating a second order.
 */
async function findRetryableUnpaidOnlineCheckout(userId, { quoteId } = {}) {
  if (!userId) return null;

  const query = {
    userId,
    'paymentInfo.method': 'online',
    orderStatus: { $in: ['pending', 'payment_failed'] },
    $or: [{ amountPaidInr: { $lte: 0.01 } }, { amountPaidInr: { $exists: false } }, { amountPaidInr: null }],
  };
  if (quoteId) {
    query['paymentInfo.quoteId'] = String(quoteId);
  }

  const orders = await Order.find(query).sort({ createdAt: -1 }).limit(12);
  for (const order of orders) {
    const checkout = buildCustomerCheckoutState(order);
    if (checkout.canRetryPayment) {
      return order;
    }
  }
  return null;
}

function pendingOnlineCheckoutPayload(order) {
  if (!order?.orderId) return null;
  return {
    orderId: String(order.orderId),
    paymentHoldExpiresAt: order.paymentHoldExpiresAt || null,
  };
}

module.exports = {
  findRetryableUnpaidOnlineCheckout,
  pendingOnlineCheckoutPayload,
};
