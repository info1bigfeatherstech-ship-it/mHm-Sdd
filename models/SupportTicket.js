const mongoose = require('mongoose');

const STATUS_ENUM = ['Open', 'In Progress', 'Resolved'];

const supportTicketSchema = new mongoose.Schema(
  {
    ticketId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true
    },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phone: { type: String, required: true, trim: true, maxlength: 15, index: true },
    email: { type: String, trim: true, lowercase: true, default: '', maxlength: 254 },
    orderNumber: { type: String, trim: true, default: '', maxlength: 64 },
    category: { type: String, required: true, trim: true, maxlength: 120 },
    message: { type: String, required: true, trim: true, maxlength: 4000 },
    status: {
      type: String,
      enum: STATUS_ENUM,
      default: 'Open',
      index: true
    },
    storefront: {
      type: String,
      enum: ['ecomm', 'wholesale'],
      default: 'ecomm',
      index: true
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  { timestamps: true }
);

supportTicketSchema.index({ createdAt: -1 });

module.exports = mongoose.model('SupportTicket', supportTicketSchema);
module.exports.STATUS_ENUM = STATUS_ENUM;
