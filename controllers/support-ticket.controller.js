const crypto = require('crypto');
const SupportTicket = require('../models/SupportTicket');
const logger = require('../utils/logger');

function sendError(res, status, code, message) {
  return res.status(status).json({ success: false, code, message });
}

function makeTicketId() {
  return `MHM-TK-${crypto.randomInt(10000, 100000)}`;
}

function serializeTicket(doc) {
  return {
    id: String(doc._id),
    ticketId: doc.ticketId,
    name: doc.name,
    phone: doc.phone,
    email: doc.email || '',
    orderNumber: doc.orderNumber || '',
    category: doc.category,
    message: doc.message,
    status: doc.status,
    submittedAt: doc.createdAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
  };
}

exports.createSupportTicket = async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const phone = String(req.body.phone || '').replace(/\D/g, '').slice(-10);
    const email = String(req.body.email || '').trim().toLowerCase();
    const orderNumber = String(req.body.orderNumber || '').trim();
    const category = String(req.body.category || '').trim();
    const message = String(req.body.message || '').trim();

    if (name.length < 2) {
      return sendError(res, 400, 'NAME_REQUIRED', 'Name is required');
    }
    if (!/^[6-9]\d{9}$/.test(phone)) {
      return sendError(res, 400, 'INVALID_PHONE', 'Valid 10-digit mobile number is required');
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendError(res, 400, 'INVALID_EMAIL', 'Valid email is required');
    }
    if (!category) {
      return sendError(res, 400, 'CATEGORY_REQUIRED', 'Category is required');
    }
    if (message.length < 8) {
      return sendError(res, 400, 'MESSAGE_REQUIRED', 'Please describe your issue in a bit more detail');
    }

    let ticket = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        ticket = await SupportTicket.create({
          ticketId: makeTicketId(),
          name,
          phone,
          email,
          orderNumber,
          category,
          message,
          storefront: req.storefront === 'wholesale' ? 'wholesale' : 'ecomm',
          userId: req.userId || null
        });
        break;
      } catch (err) {
        if (err?.code !== 11000) throw err;
      }
    }

    if (!ticket) {
      return sendError(res, 500, 'TICKET_CREATE_FAILED', 'Could not create support ticket');
    }

    return res.status(201).json({
      success: true,
      message: 'Support ticket submitted successfully',
      ticket: serializeTicket(ticket)
    });
  } catch (error) {
    logger.error('[support-ticket] create failed', { message: error.message, stack: error.stack });
    return sendError(res, 500, 'TICKET_CREATE_FAILED', 'Could not submit support ticket');
  }
};

exports.listSupportTickets = async (req, res) => {
  try {
    const status = String(req.query.status || '').trim();
    const search = String(req.query.search || '').trim();
    const filter = {};
    if (status && status !== 'all') filter.status = status;
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { ticketId: new RegExp(escaped, 'i') },
        { name: new RegExp(escaped, 'i') },
        { phone: new RegExp(escaped, 'i') },
        { email: new RegExp(escaped, 'i') },
        { orderNumber: new RegExp(escaped, 'i') }
      ];
    }

    const tickets = await SupportTicket.find(filter).sort({ createdAt: -1 }).limit(500).lean();
    return res.json({
      success: true,
      tickets: tickets.map(serializeTicket)
    });
  } catch (error) {
    logger.error('[support-ticket] list failed', { message: error.message, stack: error.stack });
    return sendError(res, 500, 'TICKET_LIST_FAILED', 'Could not load support tickets');
  }
};

exports.updateSupportTicketStatus = async (req, res) => {
  try {
    const status = String(req.body.status || '').trim();
    if (!SupportTicket.STATUS_ENUM.includes(status)) {
      return sendError(res, 400, 'INVALID_STATUS', 'Invalid ticket status');
    }
    const ticket = await SupportTicket.findOneAndUpdate(
      { ticketId: req.params.ticketId },
      { status },
      { new: true }
    );
    if (!ticket) {
      return sendError(res, 404, 'TICKET_NOT_FOUND', 'Support ticket not found');
    }
    return res.json({ success: true, ticket: serializeTicket(ticket) });
  } catch (error) {
    logger.error('[support-ticket] update failed', { message: error.message, stack: error.stack });
    return sendError(res, 500, 'TICKET_UPDATE_FAILED', 'Could not update support ticket');
  }
};

exports.deleteSupportTicket = async (req, res) => {
  try {
    const ticket = await SupportTicket.findOneAndDelete({ ticketId: req.params.ticketId });
    if (!ticket) {
      return sendError(res, 404, 'TICKET_NOT_FOUND', 'Support ticket not found');
    }
    return res.json({ success: true, message: 'Support ticket deleted' });
  } catch (error) {
    logger.error('[support-ticket] delete failed', { message: error.message, stack: error.stack });
    return sendError(res, 500, 'TICKET_DELETE_FAILED', 'Could not delete support ticket');
  }
};
