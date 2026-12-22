const nodemailer = require('nodemailer');
const mongoose = require('mongoose');
const Wishlist = require('../models/Wishlist');
const User = require('../models/User');
const wishlistReminderTemplate = require('../templates/wishlistReminderEmail.template');
const logger = require('../utils/logger');
const { normalizeCustomerStorefront } = require('../utils/customerStorefrontScope');
const { buildStorefrontUrl } = require('../utils/storefrontFrontendUrl');

const MAX_BULK_RECIPIENTS = 50;
const SEND_DELAY_MS = 400;

let cachedTransporter = null;

function getMarketingEmailUser() {
  return String(process.env.MARKETING_EMAIL_USER || '').trim();
}

function getMarketingEmailPassword() {
  return String(process.env.MARKETING_EMAIL_PASSWORD || '').trim();
}

function getMarketingFromAddress() {
  const { getAppName } = require('../utils/appName');
  const fromName = String(process.env.MARKETING_EMAIL_FROM_NAME || getAppName()).trim();
  const fromEmail = getMarketingEmailUser();
  return `"${fromName}" <${fromEmail}>`;
}

function getTransporter() {
  if (cachedTransporter) return cachedTransporter;
  const user = getMarketingEmailUser();
  const pass = getMarketingEmailPassword();
  if (!user || !pass) {
    const err = new Error(
      'Marketing email is not configured. Set MARKETING_EMAIL_USER and MARKETING_EMAIL_PASSWORD on the server.'
    );
    err.code = 'EMAIL_NOT_CONFIGURED';
    throw err;
  }
  cachedTransporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user, pass },
  });
  return cachedTransporter;
}

function getStorefrontWishlistUrl(storefront = 'ecomm') {
  return buildStorefrontUrl(storefront, '/account/userwishlist');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatInr(amount) {
  const n = Number(amount) || 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n);
}

function getVariantUnitPrice(variant) {
  const price = variant?.price || {};
  const base = Number(price.base || 0);
  const sale = price.sale == null ? null : Number(price.sale);
  const now = Date.now();
  const saleStarted = !variant?.price?.saleStartDate || now >= new Date(variant.price.saleStartDate).getTime();
  const saleNotEnded = !variant?.price?.saleEndDate || now <= new Date(variant.price.saleEndDate).getTime();
  if (sale != null && Number.isFinite(sale) && sale < base && saleStarted && saleNotEnded) {
    return sale;
  }
  return Number.isFinite(base) ? base : 0;
}

function ensureAbsoluteImageUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('//')) return `https:${raw}`;
  const base = String(process.env.MEDIA_CDN_BASE_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '');
  if (!base) return raw;
  return `${base}${raw.startsWith('/') ? '' : '/'}${raw}`;
}

function resolveVariantImageUrl(variant) {
  const firstImg = Array.isArray(variant?.images) ? variant.images[0] : null;
  if (!firstImg) return null;
  let url = null;
  if (typeof firstImg === 'string') url = firstImg.trim() || null;
  else if (typeof firstImg === 'object') {
    url = String(firstImg.url || firstImg.secure_url || '').trim() || null;
  }
  return ensureAbsoluteImageUrl(url);
}

function applyPlaceholders(text, vars) {
  let out = String(text || '');
  Object.entries(vars).forEach(([key, value]) => {
    out = out.split(`{{${key}}}`).join(String(value ?? ''));
  });
  return out;
}

function formatWishlistItemRow(entry) {
  const product = entry?.productId && typeof entry.productId === 'object' ? entry.productId : null;
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const matchedVariant = entry?.variantId
    ? variants.find((variant) => String(variant._id) === String(entry.variantId))
    : null;
  const variant = matchedVariant || variants.find((item) => item?.isActive !== false) || variants[0] || null;

  return {
    productName: product?.title || product?.name || 'Product',
    imageUrl: resolveVariantImageUrl(variant),
    unitPrice: getVariantUnitPrice(variant),
  };
}

function buildWishlistSummary(wishlistDoc) {
  const rows = (wishlistDoc?.products || []).map(formatWishlistItemRow);
  const itemCount = rows.length;
  const totalAmount = rows.reduce((sum, row) => sum + Number(row.unitPrice || 0), 0);
  return { rows, itemCount, totalAmount };
}

function buildWishlistItemsHtml(rows) {
  if (!rows.length) {
    return '<p style="color:#888;font-size:14px;">No items in wishlist.</p>';
  }
  const lines = rows
    .map((row) => {
      const safeName = escapeHtml(row.productName);
      const priceLabel = escapeHtml(formatInr(row.unitPrice));
      const imgUrl = row.imageUrl ? escapeHtml(row.imageUrl) : '';
      const imageCell = imgUrl
        ? `<img src="${imgUrl}" alt="${safeName}" width="64" height="64" style="display:block;width:64px;height:64px;object-fit:cover;border-radius:8px;border:1px solid #eee;" />`
        : `<div style="width:64px;height:64px;border-radius:8px;background:#f3f4f6;border:1px solid #e5e7eb;"></div>`;

      return `<tr>
        <td style="width:72px;padding:0 12px 12px 0;vertical-align:top;">${imageCell}</td>
        <td style="padding:0 0 12px 0;vertical-align:top;">
          <p style="margin:0;font-size:14px;font-weight:600;color:#1f2937;line-height:1.4;">${safeName}</p>
          <p style="margin:6px 0 0;font-size:14px;font-weight:600;color:#7c3aed;">${priceLabel}</p>
        </td>
      </tr>`;
    })
    .join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;">${lines}</table>`;
}

function buildWishlistItemsText(rows) {
  if (!rows.length) return 'No items in wishlist.';
  return rows.map((row) => `• ${row.productName} — ${formatInr(row.unitPrice)}`).join('\n');
}

function buildEmailContent({ customerName, wishlistSummary, storefront }) {
  const { getAppName } = require('../utils/appName');
  const appName = getAppName();
  const { rows, itemCount, totalAmount } = wishlistSummary;
  const itemLabel = itemCount === 1 ? 'item' : 'items';
  const wishlistUrl = getStorefrontWishlistUrl(storefront);
  const wishlistItemsHtml = buildWishlistItemsHtml(rows);
  const displayName = customerName || 'there';

  const greetingText = applyPlaceholders(wishlistReminderTemplate.greeting, { name: displayName });
  const vars = {
    name: displayName,
    appName,
    greeting: applyPlaceholders(wishlistReminderTemplate.greeting, { name: escapeHtml(displayName) }),
    intro: applyPlaceholders(wishlistReminderTemplate.intro, { appName }),
    itemCount: String(itemCount),
    itemLabel,
    wishlistTotal: formatInr(totalAmount),
    itemsSectionTitle: applyPlaceholders(wishlistReminderTemplate.itemsSectionTitle, {
      itemCount: String(itemCount),
      itemLabel,
      wishlistTotal: formatInr(totalAmount),
    }),
    wishlistItemsHtml,
    wishlistUrl,
    ctaLabel: wishlistReminderTemplate.ctaLabel,
    footer: wishlistReminderTemplate.footer,
  };

  const html = applyPlaceholders(wishlistReminderTemplate.htmlLayout, vars);
  const introText = applyPlaceholders(wishlistReminderTemplate.intro, { appName });
  const text = [
    greetingText,
    '',
    introText,
    '',
    vars.itemsSectionTitle,
    buildWishlistItemsText(rows),
    '',
    `${wishlistReminderTemplate.ctaLabel}: ${wishlistUrl}`,
    '',
    wishlistReminderTemplate.footer,
  ].join('\n');

  return {
    subject: applyPlaceholders(wishlistReminderTemplate.subject, { appName }),
    html,
    text,
  };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendBulkWishlistReminderEmails({ userIds, scopeQuery = {}, storefront = 'ecomm' }) {
  const sf = normalizeCustomerStorefront(storefront);
  const rawIds = Array.isArray(userIds) ? userIds : [];
  const uniqueIds = [...new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))];

  if (!uniqueIds.length) {
    const err = new Error('At least one userId is required');
    err.code = 'USER_IDS_REQUIRED';
    throw err;
  }
  if (uniqueIds.length > MAX_BULK_RECIPIENTS) {
    const err = new Error(`Maximum ${MAX_BULK_RECIPIENTS} users per bulk send`);
    err.code = 'BULK_LIMIT_EXCEEDED';
    throw err;
  }

  const objectIds = uniqueIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
  if (!objectIds.length) {
    const err = new Error('No valid user IDs provided');
    err.code = 'INVALID_USER_IDS';
    throw err;
  }

  const users = await User.find({
    _id: { $in: objectIds },
    ...scopeQuery,
  })
    .select('name email')
    .lean();

  const transporter = getTransporter();
  const from = getMarketingFromAddress();

  const results = {
    sent: 0,
    skipped: 0,
    failed: 0,
    details: [],
    storefront: sf,
  };

  const foundIds = new Set(users.map((u) => String(u._id)));

  for (let i = 0; i < users.length; i += 1) {
    const user = users[i];
    const userId = String(user._id);
    const email = String(user.email || '').trim().toLowerCase();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      results.skipped += 1;
      results.details.push({ userId, status: 'skipped', reason: 'NO_VALID_EMAIL' });
      continue;
    }

    const wishlistDoc = await Wishlist.findOne({ userId: user._id })
      .populate('products.productId', 'name title slug variants')
      .lean();
    const wishlistSummary = buildWishlistSummary(wishlistDoc);

    if (!wishlistSummary.itemCount) {
      results.skipped += 1;
      results.details.push({ userId, email, status: 'skipped', reason: 'EMPTY_WISHLIST' });
      continue;
    }

    try {
      const content = buildEmailContent({
        customerName: user.name,
        wishlistSummary,
        storefront: sf,
      });

      await transporter.sendMail({
        from,
        to: email,
        subject: content.subject,
        text: content.text,
        html: content.html,
      });

      results.sent += 1;
      results.details.push({ userId, email, status: 'sent' });
    } catch (err) {
      logger.error('[wishlistReminderEmail] send failed', {
        userId,
        email,
        message: err?.message || String(err),
      });
      results.failed += 1;
      results.details.push({
        userId,
        email,
        status: 'failed',
        reason: err?.message || 'SEND_FAILED',
      });
    }

    if (i < users.length - 1) {
      await delay(SEND_DELAY_MS);
    }
  }

  uniqueIds.forEach((id) => {
    if (!foundIds.has(id)) {
      results.skipped += 1;
      results.details.push({ userId: id, status: 'skipped', reason: 'USER_NOT_IN_SCOPE_OR_NOT_FOUND' });
    }
  });

  return results;
}

module.exports = {
  sendBulkWishlistReminderEmails,
  MAX_BULK_RECIPIENTS,
};
