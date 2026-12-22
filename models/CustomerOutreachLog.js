const mongoose = require('mongoose');

const customerOutreachLogSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    storefront: {
      type: String,
      default: 'ecomm',
      index: true,
    },
    context: {
      type: String,
      enum: ['cart', 'wishlist'],
      required: true,
    },
    channel: {
      type: String,
      enum: ['email', 'push', 'whatsapp'],
      required: true,
    },
    status: {
      type: String,
      enum: ['sent', 'skipped', 'failed', 'opened'],
      required: true,
    },
    reason: {
      type: String,
      default: null,
    },
    message: {
      type: String,
      default: null,
    },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

customerOutreachLogSchema.index({
  userId: 1,
  storefront: 1,
  context: 1,
  channel: 1,
  createdAt: -1,
});

module.exports = mongoose.model('CustomerOutreachLog', customerOutreachLogSchema);
