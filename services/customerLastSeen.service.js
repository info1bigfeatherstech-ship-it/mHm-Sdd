const User = require('../models/User');

const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;
const CUSTOMER_USER_TYPES = new Set(['user', 'wholesaler']);
const STAFF_ROLES = new Set([
  'admin',
  'product_manager',
  'order_manager',
  'marketing_manager',
  'inventory_manager',
  'packing_viewer'
]);

function isCustomerAccount(user) {
  if (!user) return false;
  const userType = String(user.userType || 'user').toLowerCase();
  const role = String(user.role || userType || 'user').toLowerCase();
  if (!CUSTOMER_USER_TYPES.has(userType)) return false;
  if (STAFF_ROLES.has(role)) return false;
  return role === 'user' || role === 'wholesaler' || role === '';
}

function shouldRecordStorefrontLastSeen(req) {
  const portal = String(req?.headers?.['x-auth-portal'] || '').toLowerCase();
  if (portal.startsWith('admin')) return false;

  const url = String(req?.originalUrl || req?.url || '').toLowerCase();
  if (url.startsWith('/api/admin') || url.includes('/api/admin/')) return false;
  return true;
}

function writeLastSeen(userId, { force = false } = {}) {
  if (!userId) return;

  const now = new Date();
  const filter = force
    ? { _id: userId }
    : {
        _id: userId,
        $or: [
          { lastSeenAt: { $exists: false } },
          { lastSeenAt: null },
          { lastSeenAt: { $lt: new Date(now.getTime() - LAST_SEEN_THROTTLE_MS) } }
        ]
      };

  User.updateOne(filter, { $set: { lastSeenAt: now } }, { timestamps: false }).catch(() => {
    // Last-seen is observational. Auth and storefront requests must continue.
  });
}

/**
 * Record logged-in storefront activity. Never throws to the request path.
 * Writes at most once per throttle window per customer.
 */
function touchCustomerLastSeen(userId) {
  writeLastSeen(userId, { force: false });
}

/**
 * Record an explicit customer login/register as website activity.
 * Never throws to the auth path.
 */
function recordCustomerLastSeenNow(user) {
  if (!isCustomerAccount(user) || !user?._id) return;
  writeLastSeen(user._id, { force: true });
}

module.exports = {
  LAST_SEEN_THROTTLE_MS,
  isCustomerAccount,
  shouldRecordStorefrontLastSeen,
  touchCustomerLastSeen,
  recordCustomerLastSeenNow
};
