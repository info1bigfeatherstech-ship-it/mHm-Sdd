/**
 * Admin order dashboard & list — {@link ../controllers/admin-orders.controller.js}
 */
const express = require('express');
const router = express.Router();
const { verifyToken } = require('../middlewares/auth.middleware');
const { authorizeRoles } = require('../middlewares/authorize-roles.middleware');
const { requireStrictAdminStorefrontScope } = require('../middlewares/admin-storefront-scope.middleware');
const adminOrdersController = require('../controllers/admin-orders.controller');

router.use(verifyToken);
router.use(requireStrictAdminStorefrontScope);

const orderReaders = authorizeRoles('admin', 'order_manager', 'packing_viewer');
const orderManagers = authorizeRoles('admin', 'order_manager');

router.get('/summary', orderReaders, adminOrdersController.getDashboardSummary);
router.get('/report', orderManagers, adminOrdersController.exportOrdersReport);
router.post('/auto-sync-statuses', orderManagers, adminOrdersController.autoSyncOrderStatuses);
router.get('/', orderReaders, adminOrdersController.getOrdersList);
/** Full detail — must stay after /summary and /report so those paths are never treated as orderId. */
router.get('/:orderId', orderReaders, adminOrdersController.getOrderDetail);

module.exports = router;
