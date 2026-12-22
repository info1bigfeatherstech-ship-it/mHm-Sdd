const mongoose = require('mongoose');
const User = require('../models/User');
const Wishlist = require('../models/Wishlist');
const CustomerOutreachLog = require('../models/CustomerOutreachLog');
const { sendBulkCartReminderEmails } = require('./cartReminderEmail.service');
const { sendBulkCartReminderPushes } = require('./cartReminderPush.service');
const { sendBulkWishlistReminderEmails } = require('./wishlistReminderEmail.service');
const { sendBulkWishlistReminderPushes } = require('./wishlistReminderPush.service');
const { findCartForStorefront } = require('./cartStorefront.service');
const { normalizeCustomerStorefront } = require('../utils/customerStorefrontScope');
const { buildStorefrontUrl } = require('../utils/storefrontFrontendUrl');
const { getAppName } = require('../utils/appName');

const CHANNELS = new Set(['email', 'push', 'whatsapp']);
const CONTEXTS = new Set(['cart', 'wishlist']);

const REASON_MESSAGES = {
  NO_VALID_EMAIL: 'This customer has no valid email address.',
  EMPTY_CART: 'This customer has no items in cart.',
  EMPTY_WISHLIST: 'This customer has no items in wishlist.',
  NO_SUBSCRIPTION: 'This customer has not enabled web push notifications.',
  ALREADY_SENT_TODAY: 'A reminder was already sent today.',
  USER_NOT_IN_SCOPE_OR_NOT_FOUND: 'Customer was not found.',
  NO_PHONE: 'This customer has no phone number for WhatsApp.',
  SEND_FAILED: 'The message could not be sent.',
  EMAIL_NOT_CONFIGURED: 'Marketing email is not configured on the server.',
  PUSH_NOT_CONFIGURED: 'Web push is not configured on the server.',
};

function humanizeReason(reason, fallback) {
  const key = String(reason || '').trim();
  if (REASON_MESSAGES[key]) return REASON_MESSAGES[key];
  if (key) return key;
  return fallback;
}

function toIsoOrNull(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeWhatsAppPath(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 10) return `91${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
}

function summarizeNames(names, limit = 4) {
  const clean = (names || []).map((name) => String(name || '').trim()).filter(Boolean);
  if (!clean.length) return '';
  if (clean.length <= limit) return clean.join(', ');
  return `${clean.slice(0, limit).join(', ')} and ${clean.length - limit} more`;
}

function formatOutreachEntry(log) {
  if (!log) return null;
  return {
    channel: log.channel,
    status: log.status,
    reason: log.reason || null,
    message: log.message || null,
    at: toIsoOrNull(log.createdAt),
  };
}

async function getLatestOutreachStatus({ userId, storefront = 'ecomm', context }) {
  if (!userId || !mongoose.Types.ObjectId.isValid(String(userId))) {
    return { email: null, push: null, whatsapp: null };
  }

  const sf = normalizeCustomerStorefront(storefront);
  const logs = await CustomerOutreachLog.find({
    userId,
    storefront: sf,
    context,
  })
    .sort({ createdAt: -1 })
    .limit(30)
    .lean();

  const latest = { email: null, push: null, whatsapp: null };
  for (const log of logs) {
    if (!latest[log.channel]) {
      latest[log.channel] = formatOutreachEntry(log);
    }
  }
  return latest;
}

async function recordOutreach({
  userId,
  storefront,
  context,
  channel,
  status,
  reason = null,
  message = null,
  actorId = null,
}) {
  const doc = await CustomerOutreachLog.create({
    userId,
    storefront: normalizeCustomerStorefront(storefront),
    context,
    channel,
    status,
    reason,
    message,
    actorId: actorId && mongoose.Types.ObjectId.isValid(String(actorId)) ? actorId : null,
  });
  return formatOutreachEntry(doc);
}

function pickBulkDetail(results, userId) {
  const details = Array.isArray(results?.details) ? results.details : [];
  return details.find((row) => String(row.userId) === String(userId)) || details[0] || null;
}

async function loadCartProductNames(userId, storefront) {
  const cart = await findCartForStorefront(userId, storefront)
    .populate({ path: 'items.productId', select: 'name title' })
    .lean();
  const items = Array.isArray(cart?.items) ? cart.items : [];
  return items.map((item) => item?.productId?.name || item?.productId?.title || 'Product');
}

async function loadWishlistProductNames(userId) {
  const wishlist = await Wishlist.findOne({ userId })
    .populate('products.productId', 'name title')
    .lean();
  const products = Array.isArray(wishlist?.products) ? wishlist.products : [];
  return products.map((entry) => entry?.productId?.name || entry?.productId?.title || 'Product');
}

function buildWhatsAppMessage({ context, customerName, productNames, storefront }) {
  const appName = getAppName();
  const name = customerName || 'there';
  const listed = summarizeNames(productNames);
  if (context === 'wishlist') {
    const url = buildStorefrontUrl(storefront, '/account/userwishlist');
    return [
      `Hi ${name}, your ${appName} wishlist still has items waiting for you.`,
      listed ? `Saved items: ${listed}.` : null,
      `Open your wishlist: ${url}`,
    ]
      .filter(Boolean)
      .join(' ');
  }
  const url = buildStorefrontUrl(storefront, '/account/usercart');
  return [
    `Hi ${name}, you left items in your ${appName} cart.`,
    listed ? `Cart items: ${listed}.` : null,
    `Complete your order here: ${url}`,
  ]
    .filter(Boolean)
    .join(' ');
}

async function sendCustomerOutreach({
  userId,
  context,
  channel,
  scopeQuery = {},
  storefront = 'ecomm',
  actorId = null,
}) {
  const sf = normalizeCustomerStorefront(storefront);
  const cleanContext = String(context || '').trim().toLowerCase();
  const cleanChannel = String(channel || '').trim().toLowerCase();

  if (!CONTEXTS.has(cleanContext)) {
    const err = new Error('context must be cart or wishlist');
    err.code = 'INVALID_CONTEXT';
    throw err;
  }
  if (!CHANNELS.has(cleanChannel)) {
    const err = new Error('channel must be email, push, or whatsapp');
    err.code = 'INVALID_CHANNEL';
    throw err;
  }
  if (!userId || !mongoose.Types.ObjectId.isValid(String(userId))) {
    const err = new Error('Valid userId is required');
    err.code = 'INVALID_USER_IDS';
    throw err;
  }

  const user = await User.findOne({ _id: userId, ...scopeQuery })
    .select('name email phone')
    .lean();

  if (!user) {
    const statusEntry = await recordOutreach({
      userId,
      storefront: sf,
      context: cleanContext,
      channel: cleanChannel,
      status: 'skipped',
      reason: 'USER_NOT_IN_SCOPE_OR_NOT_FOUND',
      message: humanizeReason('USER_NOT_IN_SCOPE_OR_NOT_FOUND'),
      actorId,
    }).catch(() => ({
      channel: cleanChannel,
      status: 'skipped',
      reason: 'USER_NOT_IN_SCOPE_OR_NOT_FOUND',
      message: humanizeReason('USER_NOT_IN_SCOPE_OR_NOT_FOUND'),
      at: new Date().toISOString(),
    }));
    return {
      ...statusEntry,
      whatsappUrl: null,
    };
  }

  if (cleanChannel === 'whatsapp') {
    const waPath = normalizeWhatsAppPath(user.phone);
    if (!waPath) {
      const statusEntry = await recordOutreach({
        userId: user._id,
        storefront: sf,
        context: cleanContext,
        channel: 'whatsapp',
        status: 'skipped',
        reason: 'NO_PHONE',
        message: humanizeReason('NO_PHONE'),
        actorId,
      });
      return { ...statusEntry, whatsappUrl: null };
    }

    const productNames =
      cleanContext === 'wishlist'
        ? await loadWishlistProductNames(user._id)
        : await loadCartProductNames(user._id, sf);

    if (!productNames.length) {
      const reason = cleanContext === 'wishlist' ? 'EMPTY_WISHLIST' : 'EMPTY_CART';
      const statusEntry = await recordOutreach({
        userId: user._id,
        storefront: sf,
        context: cleanContext,
        channel: 'whatsapp',
        status: 'skipped',
        reason,
        message: humanizeReason(reason),
        actorId,
      });
      return { ...statusEntry, whatsappUrl: null };
    }

    const text = buildWhatsAppMessage({
      context: cleanContext,
      customerName: user.name,
      productNames,
      storefront: sf,
    });
    const whatsappUrl = `https://wa.me/${waPath}?text=${encodeURIComponent(text)}`;
    const statusEntry = await recordOutreach({
      userId: user._id,
      storefront: sf,
      context: cleanContext,
      channel: 'whatsapp',
      status: 'opened',
      reason: null,
      message: 'WhatsApp chat opened with a ready message for this customer.',
      actorId,
    });
    return { ...statusEntry, whatsappUrl };
  }

  try {
    let results;
    if (cleanContext === 'cart' && cleanChannel === 'email') {
      results = await sendBulkCartReminderEmails({
        userIds: [String(user._id)],
        scopeQuery,
        storefront: sf,
      });
    } else if (cleanContext === 'cart' && cleanChannel === 'push') {
      results = await sendBulkCartReminderPushes({
        userIds: [String(user._id)],
        scopeQuery,
        storefront: sf,
      });
    } else if (cleanContext === 'wishlist' && cleanChannel === 'email') {
      results = await sendBulkWishlistReminderEmails({
        userIds: [String(user._id)],
        scopeQuery,
        storefront: sf,
      });
    } else {
      results = await sendBulkWishlistReminderPushes({
        userIds: [String(user._id)],
        scopeQuery,
        storefront: sf,
      });
    }

    const detail = pickBulkDetail(results, user._id) || {
      status: 'failed',
      reason: 'SEND_FAILED',
    };
    const status = detail.status === 'sent' ? 'sent' : detail.status === 'skipped' ? 'skipped' : 'failed';
    const reason = detail.reason || (status === 'failed' ? 'SEND_FAILED' : null);
    const successMessage =
      cleanChannel === 'email'
        ? `Email sent to ${user.email || 'this customer'}.`
        : 'Web push notification sent to this customer.';
    const message =
      status === 'sent'
        ? successMessage
        : humanizeReason(
            reason,
            status === 'skipped' ? 'This message was not sent.' : 'The message could not be sent.'
          );

    const statusEntry = await recordOutreach({
      userId: user._id,
      storefront: sf,
      context: cleanContext,
      channel: cleanChannel,
      status,
      reason,
      message,
      actorId,
    });
    return { ...statusEntry, whatsappUrl: null };
  } catch (err) {
    const reason = err.code || err.message || 'SEND_FAILED';
    const statusEntry = await recordOutreach({
      userId: user._id,
      storefront: sf,
      context: cleanContext,
      channel: cleanChannel,
      status: 'failed',
      reason,
      message: humanizeReason(err.code, err.message || humanizeReason('SEND_FAILED')),
      actorId,
    });
    const wrapped = new Error(statusEntry.message || err.message);
    wrapped.code = err.code || 'OUTREACH_FAILED';
    wrapped.outreach = statusEntry;
    throw wrapped;
  }
}

module.exports = {
  sendCustomerOutreach,
  getLatestOutreachStatus,
  humanizeReason,
};
