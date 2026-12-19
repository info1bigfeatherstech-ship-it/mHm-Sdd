const express = require('express');
const { verifyToken } = require('../middlewares/auth.middleware');
const { authorizeRoles } = require('../middlewares/authorize-roles.middleware');
const { requireStrictAdminStorefrontScope } = require('../middlewares/admin-storefront-scope.middleware');
const {
  listSupportTickets,
  updateSupportTicketStatus,
  deleteSupportTicket
} = require('../controllers/support-ticket.controller');

const router = express.Router();

router.use(verifyToken);
router.use(authorizeRoles('admin', 'order_manager', 'marketing_manager'));
router.use(requireStrictAdminStorefrontScope);

router.get('/', listSupportTickets);
router.patch('/:ticketId/status', updateSupportTicketStatus);
router.delete('/:ticketId', deleteSupportTicket);

module.exports = router;
