'use strict';

/**
 * Store-level revenue is admin-only.
 * Other staff roles may still see per-order amounts needed for fulfillment.
 */
function canViewAdminRevenue(req) {
  const role = String(req?.userRole || req?.user?.role || '')
    .trim()
    .toLowerCase();
  return role === 'admin';
}

function omitRevenueFromTotals(totals, req) {
  const next = { ...(totals || {}) };
  if (!canViewAdminRevenue(req)) {
    delete next.totalRevenueInr;
  }
  return next;
}

module.exports = {
  canViewAdminRevenue,
  omitRevenueFromTotals,
};
