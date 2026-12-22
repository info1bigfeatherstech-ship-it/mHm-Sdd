// controllers/admin-analytics.controller.js
const User = require('../models/User');
const Cart = require('../models/cart');
const Wishlist = require('../models/Wishlist');
const Product = require('../models/Product');
const Order = require('../models/Order');
const mongoose = require('mongoose');
const {
  sendBulkCartReminderEmails,
  MAX_BULK_RECIPIENTS
} = require('../services/cartReminderEmail.service');
const {
  sendBulkCartReminderPushes,
  MAX_BULK_RECIPIENTS: MAX_BULK_PUSH_RECIPIENTS
} = require('../services/cartReminderPush.service');
const {
  sendBulkWishlistReminderPushes,
  MAX_BULK_RECIPIENTS: MAX_BULK_WISHLIST_PUSH_RECIPIENTS
} = require('../services/wishlistReminderPush.service');
const {
  sendCustomerOutreach,
  getLatestOutreachStatus,
} = require('../services/customerOutreach.service');
const leadsPushSettingsService = require('../services/leadsPushSettings.service');
const engagementAnalyticsService = require('../services/engagementAnalytics.service');

const scopedUserQueryFromReq = (req) => req.adminScope?.userMatch || { userType: 'user' };
const scopeLabelFromReq = (req) => req.adminScope?.storefront || 'ecomm';

function mergeAnd(base, extra) {
  if (!extra || !Object.keys(extra).length) return base;
  if (!base || !Object.keys(base).length) return extra;
  return { $and: [base, extra] };
}

const {
  mergeCustomerStorefrontFilter,
  resolveCustomerStorefrontFromReq
} = require('../utils/customerStorefrontScope');
const { findCartForStorefront } = require('../services/cartStorefront.service');

async function fetchScopedUserIds(req) {
  const scopedUsers = await User.find(scopedUserQueryFromReq(req)).select('_id').lean();
  return scopedUsers.map((u) => u._id);
}

function scopedCartQueryFromReq(req, extra = {}) {
  const storefront = resolveCustomerStorefrontFromReq(req);
  return mergeCustomerStorefrontFilter(extra, storefront);
}

const ADMIN_CART_PRODUCT_SELECT = 'name title slug variants image thumbnail imageUrl images';
const ADMIN_CART_POPULATE = [
  { path: 'userId', select: 'name email phone role' },
  {
    path: 'items.productId',
    select: ADMIN_CART_PRODUCT_SELECT
  }
];

function getItemUnitPrice(priceSnapshot) {
  if (!priceSnapshot) return 0;
  return priceSnapshot.sale ?? priceSnapshot.base ?? 0;
}

function resolveAdminImageUrl(images) {
  const list = Array.isArray(images) ? [...images] : [];
  list.sort((a, b) => Number(a?.order || 0) - Number(b?.order || 0));
  for (const img of list) {
    if (!img) continue;
    if (typeof img === 'string') {
      const url = img.trim();
      if (url) return url;
      continue;
    }
    if (typeof img === 'object') {
      const url = String(img.url || img.secure_url || img.src || '').trim();
      if (url) return url;
    }
  }
  return null;
}

function resolveAdminProductImage(product, variant) {
  const matched = resolveAdminImageUrl(variant?.images);
  if (matched) return matched;
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  for (const item of variants) {
    const url = resolveAdminImageUrl(item?.images);
    if (url) return url;
  }
  const productImages = resolveAdminImageUrl(product?.images);
  if (productImages) return productImages;
  for (const value of [product?.image, product?.thumbnail, product?.imageUrl, product?.cardImage]) {
    if (!value) continue;
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'object') {
      const url = String(value.url || value.secure_url || '').trim();
      if (url) return url;
    }
  }
  return null;
}

const ADMIN_WISHLIST_POPULATE = [
  { path: 'userId', select: 'name email phone role' },
  { path: 'products.productId', select: 'name title slug variants image thumbnail imageUrl images' },
];

function formatAdminWishlistRecord(wishlist, extra = {}) {
  const formatted = formatAdminWishlist(wishlist);
  return {
    _id: wishlist?._id || formatted._id,
    user: wishlist?.userId || null,
    products: formatted.items.map((item) => ({
      productId: item.productId,
      productName: item.productName,
      variantId: item.variantId,
      addedAt: item.addedAt,
      price: item.unitPrice,
      imageUrl: item.imageUrl,
    })),
    items: formatted.items,
    itemCount: formatted.itemCount,
    totalValue: formatted.totalValue,
    createdAt: formatted.createdAt,
    updatedAt: formatted.updatedAt,
    ...extra,
  };
}

// Keep projection simple. Nested refreshTokens.token uses select:false, and
// excluding the parent path in Mongo can throw a path-collision error.
const ADMIN_USER_SAFE_SELECT = '-password';

function toIsoOrNull(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function resolveCustomerLastActive(user) {
  return toIsoOrNull(user?.lastSeenAt) || null;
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

function sanitizeAdminUser(user) {
  if (!user || typeof user !== 'object') return user;
  const safe = { ...user };
  delete safe.password;
  delete safe.refreshTokens;
  delete safe.refreshToken;
  delete safe.emailVerificationOTP;
  delete safe.emailVerificationOTPExpires;
  delete safe.phoneVerificationOTP;
  delete safe.phoneVerificationOTPExpires;
  delete safe.passwordResetOTP;
  delete safe.passwordResetOTPExpires;
  delete safe.contactChangeField;
  delete safe.contactChangeValue;
  delete safe.contactChangeOTP;
  delete safe.contactChangeOTPExpires;
  delete safe.contactChangeOTPAttempts;
  return safe;
}

function formatAdminWishlist(wishlist) {
  const products = Array.isArray(wishlist?.products) ? wishlist.products : [];
  const items = products.map((entry) => {
    const product = entry?.productId && typeof entry.productId === 'object' ? entry.productId : null;
    const variants = Array.isArray(product?.variants) ? product.variants : [];
    const matchedVariant = entry?.variantId
      ? variants.find((variant) => String(variant._id) === String(entry.variantId))
      : null;
    const variant = matchedVariant || variants.find((item) => item?.isActive !== false) || variants[0] || null;
    const unitPrice = getVariantUnitPrice(variant);
    const imageUrl = resolveAdminProductImage(product, variant);

    return {
      productId: product?._id || entry?.productId || null,
      productName: product?.title || product?.name || 'Unavailable product',
      productSlug: product?.slug || null,
      variantId: entry?.variantId || variant?._id || null,
      sku: variant?.sku || null,
      productCode: variant?.productCode || null,
      unitPrice,
      imageUrl,
      addedAt: toIsoOrNull(entry?.addedAt),
      available: Boolean(product)
    };
  });

  const totalValue = items.reduce((sum, item) => sum + Number(item.unitPrice || 0), 0);

  return {
    _id: wishlist?._id || null,
    itemCount: items.length,
    totalValue,
    updatedAt: toIsoOrNull(wishlist?.updatedAt),
    createdAt: toIsoOrNull(wishlist?.createdAt),
    items
  };
}

function summarizeCartValue(cart) {
  if (!cart) return 0;
  if (typeof cart.totalAmount === 'number' && Number.isFinite(cart.totalAmount) && cart.totalAmount > 0) {
    return cart.totalAmount;
  }
  const items = Array.isArray(cart.items) ? cart.items : [];
  return items.reduce((sum, item) => {
    const unit = getItemUnitPrice(item.priceSnapshot);
    return sum + unit * Number(item.quantity || 1);
  }, 0);
}

function formatAdminCartItem(item) {
  const product = item.productId && typeof item.productId === 'object' ? item.productId : null;
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const variant = variants.find((v) => String(v._id) === String(item.variantId))
    || variants.find((v) => v?.isActive !== false)
    || variants[0]
    || null;

  const unitPrice = getItemUnitPrice(item.priceSnapshot);
  const quantity = item.quantity || 1;

  return {
    productId: product?._id,
    productName: product?.name || product?.title || 'Unknown Product',
    productSlug: product?.slug,
    variantId: item.variantId,
    sku: variant?.sku || null,
    productCode: variant?.productCode ?? null,
    quantity,
    unitPrice,
    lineTotal: unitPrice * quantity,
    priceSnapshot: item.priceSnapshot,
    variantAttributes: item.variantAttributesSnapshot?.length
      ? item.variantAttributesSnapshot
      : variant?.attributes || [],
    imageUrl: resolveAdminProductImage(product, variant),
    addedAt: item.createdAt
  };
}

function formatAdminCart(cart, extra = {}) {
  const items = (cart.items || []).map(formatAdminCartItem);

  return {
    _id: cart._id,
    user: cart.userId,
    items,
    totalAmount: cart.totalAmount ?? 0,
    itemCount: items.length,
    createdAt: cart.createdAt,
    updatedAt: cart.updatedAt,
    ...extra
  };
}

// =============================================
// 1. GET ALL USERS (READ ONLY)
// =============================================
const getAllUsers = async (req, res) => {
  try {
    let { page = 1, limit = 20, search = '', role = '', engagement = 'all' } = req.query;

    page = Math.max(1, Number(page));
    limit = Math.min(100, Math.max(1, Number(limit)));
    const skip = (page - 1) * limit;

    const engagementFilter =
      engagementAnalyticsService.normalizeEngagementFilter(engagement);

    // Build query (always scoped by admin storefront)
    let query = scopedUserQueryFromReq(req);

    if (search) {
      const searchRx = { $regex: String(search).slice(0, 120), $options: 'i' };
      query = mergeAnd(query, {
        $or: [{ name: searchRx }, { email: searchRx }, { phone: searchRx }],
      });
    }

    if (role && ['user', 'wholesaler', 'admin'].includes(role)) {
      query = mergeAnd(query, { role });
    }

    let pushUserIds = [];
    if (
      engagementFilter === 'push_on' ||
      engagementFilter === 'push_off' ||
      engagementFilter === 'push_and_pwa'
    ) {
      try {
        pushUserIds = await engagementAnalyticsService.getActivePushUserIds(
          scopedUserQueryFromReq(req)
        );
      } catch (pushErr) {
        console.error('getAllUsers push filter lookup failed', pushErr?.message);
        return res.status(500).json({
          success: false,
          message: 'Could not apply notification filter',
        });
      }
    }

    query = engagementAnalyticsService.applyEngagementFilterToUserQuery(
      query,
      engagementFilter,
      pushUserIds
    );

    const [users, total] = await Promise.all([
      User.find(query)
        .select(ADMIN_USER_SAFE_SELECT)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(query),
    ]);

    let pushMetaByUserId = new Map();
    try {
      pushMetaByUserId = await engagementAnalyticsService.getPushMetaForUserIds(
        users.map((u) => u._id)
      );
    } catch (metaErr) {
      console.warn('getAllUsers push meta enrich failed', metaErr?.message);
      pushMetaByUserId = new Map();
    }

    const userIds = users.map((u) => u._id);
    const storefront = resolveCustomerStorefrontFromReq(req);
    let cartByUserId = new Map();
    let wishlistByUserId = new Map();
    try {
      const [carts, wishlists] = await Promise.all([
        userIds.length
          ? Cart.find(mergeCustomerStorefrontFilter({ userId: { $in: userIds } }, storefront))
              .select('userId items totalAmount updatedAt')
              .lean()
          : [],
        userIds.length
          ? Wishlist.find({ userId: { $in: userIds } }).select('userId products').lean()
          : [],
      ]);

      for (const cart of carts) {
        const key = String(cart.userId);
        const existing = cartByUserId.get(key);
        if (!existing || (cart.items?.length || 0) > (existing.items?.length || 0)) {
          cartByUserId.set(key, cart);
        }
      }
      wishlistByUserId = new Map(wishlists.map((wishlist) => [String(wishlist.userId), wishlist]));
    } catch (statsErr) {
      console.warn('getAllUsers cart/wishlist enrich failed', statsErr?.message);
    }

    const usersWithStats = users.map((user) => {
      const key = String(user._id);
      const cart = cartByUserId.get(key);
      const wishlist = wishlistByUserId.get(key);
      const cartItemsCount = Array.isArray(cart?.items)
        ? cart.items.reduce((sum, item) => sum + Number(item.quantity || 1), 0)
        : 0;
      const cartValue = summarizeCartValue(cart);
      const wishlistCount = Array.isArray(wishlist?.products) ? wishlist.products.length : 0;
      const safeUser = sanitizeAdminUser(user);
      const lastActive = resolveCustomerLastActive(safeUser);

      return engagementAnalyticsService.attachEngagementFields(
        {
          ...safeUser,
          cartItemsCount,
          cartValue,
          wishlistCount,
          lastSeenAt: lastActive,
          lastActive,
        },
        pushMetaByUserId
      );
    });

    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      engagementFilter,
      data: usersWithStats,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit) || 1),
      },
    });
  } catch (error) {
    console.error('Get all users error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching users',
      error: error.message,
    });
  }
};

/**
 * Export all customer/wholesaler users to Excel (Leads → Customers).
 * Excludes admin/staff accounts and secrets (password, tokens, OTPs).
 * GET /api/admin/analytics/users/export
 */
const exportUsersExcel = async (req, res) => {
  try {
    const XLSX = require('xlsx');

    const users = await User.find(
      mergeAnd(scopedUserQueryFromReq(req), {
        role: {
          $nin: ['admin', 'product_manager', 'order_manager', 'marketing_manager', 'inventory_manager', 'packing_viewer']
        }
      })
    )
      .select(
        'name email phone userType role status isEmailVerified isPhoneVerified registrationMethod isProfileComplete lastLoginMethod createdAt updatedAt'
      )
      .sort({ createdAt: -1 })
      .lean();

    if (!users.length) {
      return res.status(200).json({
        success: true,
        message: 'No customers found to export.'
      });
    }

    const HEADERS = [
      'Name',
      'Email',
      'Phone',
      'User Type',
      'Role',
      'Status',
      'Email Verified',
      'Phone Verified',
      'Registration Method',
      'Profile Complete',
      'Last Login Method',
      'Created At',
      'Updated At'
    ];

    const toYesNo = (v) => (v ? 'Yes' : 'No');
    const toIso = (v) => {
      if (!v) return '';
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? '' : d.toISOString();
    };

    const dataRows = users.map((u) => [
      u.name || '',
      u.email || '',
      u.phone || '',
      u.userType || '',
      u.role || '',
      u.status || '',
      toYesNo(u.isEmailVerified),
      toYesNo(u.isPhoneVerified),
      u.registrationMethod || '',
      toYesNo(u.isProfileComplete),
      u.lastLoginMethod || '',
      toIso(u.createdAt),
      toIso(u.updatedAt)
    ]);

    const wb = XLSX.utils.book_new();
    const sheetData = [HEADERS, ...dataRows];
    const ws = XLSX.utils.aoa_to_sheet(sheetData);

    const colWidths = HEADERS.map((h, ci) => {
      let max = h.length;
      for (let ri = 1; ri < Math.min(sheetData.length, 200); ri++) {
        const val = sheetData[ri][ci];
        if (val != null) max = Math.max(max, String(val).length);
      }
      return { wch: Math.min(max + 2, 48) };
    });
    ws['!cols'] = colWidths;
    ws['!freeze'] = { xSplit: 0, ySplit: 1, topLeftCell: 'A2', activePane: 'bottomLeft' };

    XLSX.utils.book_append_sheet(wb, ws, 'Customers');

    const xlsxBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });
    const today = new Date().toISOString().slice(0, 10);
    const filename = `customers_export_${today}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', xlsxBuffer.length);
    return res.send(xlsxBuffer);
  } catch (error) {
    console.error('Export users error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error exporting customers',
      error: error.message
    });
  }
};

// =============================================
// 2. GET USER DETAILS BY ID (READ ONLY)
// =============================================
const getUserById = async (req, res) => {
  try {
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid user ID'
      });
    }

    const user = await User.findOne(mergeAnd({ _id: userId }, scopedUserQueryFromReq(req)))
      .select(ADMIN_USER_SAFE_SELECT)
      .lean();

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    const storefront = resolveCustomerStorefrontFromReq(req);
    const [userCart, wishlist, orderStats, recentOrders] = await Promise.all([
      findCartForStorefront(user._id, storefront)
        .populate(ADMIN_CART_POPULATE)
        .lean(),
      Wishlist.findOne({ userId: user._id })
        .populate('products.productId', 'name title slug variants')
        .lean(),
      Order.aggregate([
        { $match: mergeCustomerStorefrontFilter({ userId: user._id }, storefront) },
        {
          $group: {
            _id: null,
            orderCount: { $sum: 1 },
            lastOrderAt: { $max: '$createdAt' }
          }
        }
      ]),
      Order.find(mergeCustomerStorefrontFilter({ userId: user._id }, storefront))
        .select('orderId orderStatus paymentStatus totalAmount createdAt')
        .sort({ createdAt: -1 })
        .limit(5)
        .lean()
    ]);

    const safeUser = sanitizeAdminUser(user);
    const formattedCart = userCart
      ? formatAdminCart(userCart)
      : { items: [], totalAmount: 0, itemCount: 0 };
    if (!formattedCart.totalAmount) {
      formattedCart.totalAmount = summarizeCartValue(userCart);
    }
    formattedCart.itemCount = Array.isArray(formattedCart.items)
      ? formattedCart.items.reduce((sum, item) => sum + Number(item.quantity || 1), 0)
      : 0;
    formattedCart.updatedAt = toIsoOrNull(formattedCart.updatedAt);
    formattedCart.createdAt = toIsoOrNull(formattedCart.createdAt);
    const formattedWishlist = formatAdminWishlist(wishlist);
    const stats = orderStats[0] || {};

    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      data: {
        user: {
          ...safeUser,
          createdAt: toIsoOrNull(safeUser.createdAt),
          updatedAt: toIsoOrNull(safeUser.updatedAt),
          lastSeenAt: resolveCustomerLastActive(safeUser),
          lastActive: resolveCustomerLastActive(safeUser)
        },
        cart: {
          ...formattedCart,
          createdAt: toIsoOrNull(formattedCart.createdAt),
          updatedAt: toIsoOrNull(formattedCart.updatedAt)
        },
        wishlist: formattedWishlist,
        orders: {
          orderCount: Number(stats.orderCount || 0),
          lastOrderAt: toIsoOrNull(stats.lastOrderAt),
          recent: (recentOrders || []).map((order) => ({
            orderId: order.orderId,
            orderStatus: order.orderStatus,
            paymentStatus: order.paymentStatus,
            totalAmount: Number(order.totalAmount || 0),
            createdAt: toIsoOrNull(order.createdAt)
          }))
        }
      }
    });

  } catch (error) {
    console.error('Get user by ID error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching user details',
      error: error.message
    });
  }
};


// =============================================
// 3. GET ALL CARTS WITH ANALYTICS
// =============================================
const getAllcarts = async (req, res) => {
  try {
    let { page = 1, limit = 20, sortBy = 'createdAt', order = 'desc' } = req.query;

    page = Math.max(1, Number(page));
    limit = Math.min(100, Math.max(1, Number(limit)));
    const skip = (page - 1) * limit;

    const sortOrder = order === 'asc' ? 1 : -1;
    const sort = { [sortBy]: sortOrder };

    const scopedUserIds = await fetchScopedUserIds(req);
    if (!scopedUserIds.length) {
      return res.status(200).json({
        success: true,
        scope: scopeLabelFromReq(req),
        data: [],
        pagination: { total: 0, page, limit, totalPages: 0 }
      });
    }

    const scopeQuery = scopedCartQueryFromReq(req, { userId: { $in: scopedUserIds } });

    const [carts, total] = await Promise.all([
      Cart.find(scopeQuery)
        .populate(ADMIN_CART_POPULATE)
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
      Cart.countDocuments(scopeQuery)
    ]);

    const formattedcarts = carts.map((cart) => formatAdminCart(cart));

    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      data: formattedcarts,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit)
      }
    });

  } catch (error) {
    console.error('Get all carts error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching carts',
      error: error.message
    });
  }
};

// =============================================
// 4. GET ABANDONED CARTS (Not purchased, older than X hours)
// =============================================
const getAbandonedcarts = async (req, res) => {
  try {
    let { page = 1, limit = 20, hours = 24 } = req.query;

    page = Math.max(1, Number(page));
    limit = Math.min(100, Math.max(1, Number(limit)));
    hours = Math.max(1, Number(hours));
    const skip = (page - 1) * limit;

    const cutoffDate = new Date();
    cutoffDate.setHours(cutoffDate.getHours() - hours);

    const scopedUserIds = await fetchScopedUserIds(req);
    if (!scopedUserIds.length) {
      return res.status(200).json({
        success: true,
        scope: scopeLabelFromReq(req),
        data: [],
        pagination: {
          total: 0,
          page,
          limit,
          totalPages: 0,
          criteria: `Abandoned for > ${hours} hours`
        }
      });
    }

    const scopeQuery = scopedCartQueryFromReq(req, { userId: { $in: scopedUserIds } });

    // Find carts older than cutoff date with items
    const carts = await Cart.find({
      ...scopeQuery,
      updatedAt: { $lt: cutoffDate },
      'items.0': { $exists: true } // Has at least one item
    })
      .populate(ADMIN_CART_POPULATE)
      .sort({ updatedAt: 1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const total = await Cart.countDocuments({
      ...scopeQuery,
      updatedAt: { $lt: cutoffDate },
      'items.0': { $exists: true }
    });

    const formattedcarts = carts.map((cart) =>
      formatAdminCart(cart, {
        abandonedSince: cart.updatedAt,
        hoursSinceUpdate: Math.floor(
          (Date.now() - new Date(cart.updatedAt)) / (1000 * 60 * 60)
        )
      })
    );

    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      data: formattedcarts,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        criteria: `Abandoned for > ${hours} hours`
      }
    });

  } catch (error) {
    console.error('Get abandoned carts error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching abandoned carts',
      error: error.message
    });
  }
};

// =============================================
// 5. GET CARTS WITH HIGH VALUE (Above threshold)
// =============================================
const getHighValuecarts = async (req, res) => {
  try {
    let { page = 1, limit = 20, minAmount = 5000 } = req.query;

    page = Math.max(1, Number(page));
    limit = Math.min(100, Math.max(1, Number(limit)));
    minAmount = Math.max(0, Number(minAmount));
    const skip = (page - 1) * limit;

    const scopedUserIds = await fetchScopedUserIds(req);
    if (!scopedUserIds.length) {
      return res.status(200).json({
        success: true,
        scope: scopeLabelFromReq(req),
        data: [],
        pagination: {
          total: 0,
          page,
          limit,
          totalPages: 0,
          criteria: `cart value ≥ ₹${minAmount}`
        }
      });
    }

    const scopeQuery = scopedCartQueryFromReq(req, { userId: { $in: scopedUserIds } });

    const carts = await Cart.find({
      ...scopeQuery,
      totalAmount: { $gte: minAmount },
      'items.0': { $exists: true }
    })
      .populate(ADMIN_CART_POPULATE)
      .sort({ totalAmount: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const total = await Cart.countDocuments({
      ...scopeQuery,
      totalAmount: { $gte: minAmount },
      'items.0': { $exists: true }
    });

    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      data: carts.map((cart) => formatAdminCart(cart)),
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        criteria: `cart value ≥ ₹${minAmount}`
      }
    });

  } catch (error) {
    console.error('Get high value carts error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching high value carts',
      error: error.message
    });
  }
};

// =============================================
// 5b. GET SINGLE CART BY ID (READ ONLY)
// =============================================
const getCartById = async (req, res) => {
  try {
    const { cartId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(cartId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid cart ID'
      });
    }

    const scopedUserIds = await fetchScopedUserIds(req);
    if (!scopedUserIds.length) {
      return res.status(404).json({
        success: false,
        message: 'Cart not found'
      });
    }

    const cart = await Cart.findOne(
      scopedCartQueryFromReq(req, {
        _id: cartId,
        userId: { $in: scopedUserIds }
      })
    )
      .populate(ADMIN_CART_POPULATE)
      .lean();

    if (!cart) {
      return res.status(404).json({
        success: false,
        message: 'Cart not found'
      });
    }

    const formatted = formatAdminCart(cart);
    const outreach = formatted.user?._id
      ? await getLatestOutreachStatus({
          userId: formatted.user._id,
          storefront: resolveCustomerStorefrontFromReq(req),
          context: 'cart',
        })
      : { email: null, push: null, whatsapp: null };

    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      data: { ...formatted, outreach }
    });
  } catch (error) {
    console.error('Get cart by ID error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching cart details',
      error: error.message
    });
  }
};

// =============================================
// 6. GET ALL WISHLISTS
// =============================================
const getAllWishlists = async (req, res) => {
  try {
    let { page = 1, limit = 20, sortBy = 'createdAt', order = 'desc' } = req.query;

    page = Math.max(1, Number(page));
    limit = Math.min(100, Math.max(1, Number(limit)));
    const skip = (page - 1) * limit;

    const sortOrder = order === 'asc' ? 1 : -1;
    const sort = { [sortBy]: sortOrder };

    const scopedUserIds = await fetchScopedUserIds(req);
    if (!scopedUserIds.length) {
      return res.status(200).json({
        success: true,
        scope: scopeLabelFromReq(req),
        data: [],
        pagination: { total: 0, page, limit, totalPages: 0 }
      });
    }
    const scopeQuery = { userId: { $in: scopedUserIds } };

    const [wishlists, total] = await Promise.all([
      Wishlist.find(scopeQuery)
        .populate(ADMIN_WISHLIST_POPULATE)
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
      Wishlist.countDocuments(scopeQuery)
    ]);

    const formattedWishlists = wishlists.map((wishlist) => formatAdminWishlistRecord(wishlist));

    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      data: formattedWishlists,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit)
      }
    });

  } catch (error) {
    console.error('Get all wishlists error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching wishlists',
      error: error.message
    });
  }
};

// =============================================
// 7. GET STALE WISHLISTS (Items added X days ago, not purchased)
// =============================================
const getStaleWishlists = async (req, res) => {
  try {
    let { page = 1, limit = 20, days = 7 } = req.query;

    page = Math.max(1, Number(page));
    limit = Math.min(100, Math.max(1, Number(limit)));
    days = Math.max(1, Number(days));
    const skip = (page - 1) * limit;

    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - days);

    const scopedUserIds = await fetchScopedUserIds(req);
    if (!scopedUserIds.length) {
      return res.status(200).json({
        success: true,
        scope: scopeLabelFromReq(req),
        data: [],
        pagination: {
          total: 0,
          page,
          limit,
          totalPages: 0,
          criteria: `Items added > ${days} days ago`
        }
      });
    }
    const scopeQuery = { userId: { $in: scopedUserIds } };

    // Find wishlists with products added before cutoff date
    const wishlists = await Wishlist.find({
      ...scopeQuery,
      'products.addedAt': { $lt: cutoffDate },
      'products.0': { $exists: true }
    })
      .populate(ADMIN_WISHLIST_POPULATE)
      .sort({ 'products.addedAt': 1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const total = await Wishlist.countDocuments({
      ...scopeQuery,
      'products.addedAt': { $lt: cutoffDate },
      'products.0': { $exists: true }
    });

    const formattedWishlists = wishlists.map((wishlist) => {
      const products = Array.isArray(wishlist.products) ? wishlist.products : [];
      const oldestProduct = products.reduce(
        (oldest, p) => (p.addedAt < oldest.addedAt ? p : oldest),
        products[0]
      );
      const daysSinceOldestItem = oldestProduct?.addedAt
        ? Math.floor((Date.now() - new Date(oldestProduct.addedAt)) / (1000 * 60 * 60 * 24))
        : days;

      return formatAdminWishlistRecord(wishlist, {
        oldestItemAddedAt: oldestProduct?.addedAt || null,
        daysSinceOldestItem,
        products: formatAdminWishlist(wishlist).items.map((item) => ({
          productId: item.productId,
          productName: item.productName,
          variantId: item.variantId,
          addedAt: item.addedAt,
          price: item.unitPrice,
          imageUrl: item.imageUrl,
          daysSinceAdded: item.addedAt
            ? Math.floor((Date.now() - new Date(item.addedAt)) / (1000 * 60 * 60 * 24))
            : null,
        })),
      });
    });

    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      data: formattedWishlists,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        criteria: `Items added > ${days} days ago`
      }
    });

  } catch (error) {
    console.error('Get stale wishlists error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching stale wishlists',
      error: error.message
    });
  }
};

// =============================================
// 7b. GET SINGLE WISHLIST BY ID (READ ONLY)
// =============================================
const getWishlistById = async (req, res) => {
  try {
    const { wishlistId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(wishlistId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid wishlist ID'
      });
    }

    const scopedUserIds = await fetchScopedUserIds(req);
    if (!scopedUserIds.length) {
      return res.status(404).json({
        success: false,
        message: 'Wishlist not found'
      });
    }

    const wishlist = await Wishlist.findOne({
      _id: wishlistId,
      userId: { $in: scopedUserIds }
    })
      .populate(ADMIN_WISHLIST_POPULATE)
      .lean();

    if (!wishlist) {
      return res.status(404).json({
        success: false,
        message: 'Wishlist not found'
      });
    }

    const formatted = formatAdminWishlistRecord(wishlist);
    const outreach = formatted.user?._id
      ? await getLatestOutreachStatus({
          userId: formatted.user._id,
          storefront: resolveCustomerStorefrontFromReq(req),
          context: 'wishlist',
        })
      : { email: null, push: null, whatsapp: null };

    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      data: { ...formatted, outreach }
    });
  } catch (error) {
    console.error('Get wishlist by ID error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching wishlist details',
      error: error.message
    });
  }
};

// =============================================
// 8. GET WISHLISTS WITH MOST POPULAR PRODUCTS
// =============================================
const getPopularWishlistProducts = async (req, res) => {
  try {
    let { limit = 20 } = req.query;
    limit = Math.min(50, Math.max(1, Number(limit)));

    const scopedUserIds = await fetchScopedUserIds(req);
    if (!scopedUserIds.length) {
      return res.status(200).json({
        success: true,
        scope: scopeLabelFromReq(req),
        data: [],
        totalProducts: 0
      });
    }

    const wishlists = await Wishlist.find({
      userId: { $in: scopedUserIds },
      'products.0': { $exists: true }
    })
      .populate('products.productId', 'name slug price images')
      .lean();

    // Count product popularity
    const productCount = {};
    
    for (const wishlist of wishlists) {
      for (const product of wishlist.products) {
        const productId = product.productId?._id?.toString();
        if (productId) {
          productCount[productId] = (productCount[productId] || 0) + 1;
        }
      }
    }

    // Sort and format
    const popularProducts = Object.entries(productCount)
      .map(([productId, count]) => {
        const product = wishlists.find(w => 
          w.products.some(p => p.productId?._id?.toString() === productId)
        )?.products.find(p => p.productId?._id?.toString() === productId)?.productId;
        
        return {
          productId,
          productName: product?.name,
          wishlistCount: count,
          price: product?.price?.sale || product?.price?.base
        };
      })
      .sort((a, b) => b.wishlistCount - a.wishlistCount)
      .slice(0, limit);

    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      data: popularProducts,
      totalProducts: Object.keys(productCount).length
    });

  } catch (error) {
    console.error('Get popular wishlist products error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching popular products',
      error: error.message
    });
  }
};

// =============================================
// 9. DASHBOARD SUMMARY (Admin Dashboard)
// =============================================
const getDashboardSummary = async (req, res) => {
  try {
    const scopedUserQuery = scopedUserQueryFromReq(req);
    const scopedUserIds = await fetchScopedUserIds(req);
    const hasScopedUsers = scopedUserIds.length > 0;

    // Get counts
    const [
      totalUsers,
      totalWholesalers,
      totalcarts,
      totalWishlists,
      abandonedcarts24h,
      staleWishlists7d
    ] = await Promise.all([
      User.countDocuments(scopedUserQuery),
      User.countDocuments(mergeAnd(scopedUserQuery, { role: 'wholesaler' })),
      hasScopedUsers ? Cart.countDocuments({ userId: { $in: scopedUserIds }, 'items.0': { $exists: true } }) : 0,
      hasScopedUsers ? Wishlist.countDocuments({ userId: { $in: scopedUserIds }, 'products.0': { $exists: true } }) : 0,
      
      // Abandoned carts (>24 hours)
      hasScopedUsers ? Cart.countDocuments({
        userId: { $in: scopedUserIds },
        updatedAt: { $lt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        'items.0': { $exists: true }
      }) : 0,
      
      // Stale wishlists (>7 days)
      hasScopedUsers ? Wishlist.countDocuments({
        userId: { $in: scopedUserIds },
        'products.addedAt': { $lt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
        'products.0': { $exists: true }
      }) : 0
    ]);

    // Get total cart value
    const cartAggregation = hasScopedUsers ? await Cart.aggregate([
      { $match: { userId: { $in: scopedUserIds }, 'items.0': { $exists: true } } },
      { $group: { _id: null, totalValue: { $sum: '$totalAmount' } } }
    ]) : [];
    const totalcartValue = cartAggregation[0]?.totalValue || 0;

    // Get average cart value
    const avgcartValue = totalcarts > 0 ? totalcartValue / totalcarts : 0;

    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      data: {
        users: {
          total: totalUsers,
          wholesalers: totalWholesalers,
          regular: totalUsers - totalWholesalers
        },
        carts: {
          total: totalcarts,
          totalValue: totalcartValue,
          averageValue: avgcartValue,
          abandoned24h: abandonedcarts24h
        },
        wishlists: {
          total: totalWishlists,
          stale7d: staleWishlists7d
        },
        timestamp: new Date()
      }
    });

  } catch (error) {
    console.error('Get dashboard summary error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching dashboard summary',
      error: error.message
    });
  }
};

// =============================================
// LEADS PUSH SETTINGS (auto daily toggle)
// =============================================
const getLeadsPushSettings = async (req, res) => {
  try {
    const storefront = scopeLabelFromReq(req);
    const data = await leadsPushSettingsService.getAdminSettings(storefront);
    return res.status(200).json({
      success: true,
      scope: storefront,
      data,
    });
  } catch (error) {
    console.error('Get leads push settings error:', error);
    return res.status(500).json({
      success: false,
      message: 'Could not load push notification settings',
    });
  }
};

const updateLeadsPushSettings = async (req, res) => {
  try {
    const body = req.body || {};
    const hasAnyFlag =
      body.autoPushEnabled !== undefined ||
      body.newProductsAutoPushEnabled !== undefined ||
      body.wishlistAutoPushEnabled !== undefined;

    if (!hasAnyFlag) {
      return res.status(400).json({
        success: false,
        code: 'PUSH_SETTINGS_PATCH_REQUIRED',
        message:
          'Provide at least one of: autoPushEnabled, newProductsAutoPushEnabled, wishlistAutoPushEnabled',
      });
    }

    const storefront = scopeLabelFromReq(req);
    const data = await leadsPushSettingsService.updatePushSettings(
      storefront,
      {
        autoPushEnabled: body.autoPushEnabled,
        newProductsAutoPushEnabled: body.newProductsAutoPushEnabled,
        wishlistAutoPushEnabled: body.wishlistAutoPushEnabled,
      },
      req.user?._id || req.userId || null
    );

    return res.status(200).json({
      success: true,
      scope: storefront,
      message: 'Push notification settings updated',
      data,
    });
  } catch (error) {
    console.error('Update leads push settings error:', error);
    const code = error.code || 'PUSH_SETTINGS_UPDATE_FAILED';
    const status = code === 'PUSH_SETTINGS_PATCH_REQUIRED' ? 400 : 500;
    return res.status(status).json({
      success: false,
      code,
      message: error.message || 'Could not update push notification settings',
    });
  }
};

// =============================================
// BULK CART REMINDER PUSH
// =============================================
const bulkCartReminderPush = async (req, res) => {
  try {
    const userIds = req.body?.userIds;
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({
        success: false,
        code: 'USER_IDS_REQUIRED',
        message: 'userIds array is required'
      });
    }
    if (userIds.length > MAX_BULK_PUSH_RECIPIENTS) {
      return res.status(400).json({
        success: false,
        code: 'BULK_LIMIT_EXCEEDED',
        message: `Maximum ${MAX_BULK_PUSH_RECIPIENTS} users per bulk send`
      });
    }

    const results = await sendBulkCartReminderPushes({
      userIds,
      scopeQuery: scopedUserQueryFromReq(req),
      storefront: resolveCustomerStorefrontFromReq(req)
    });

    return res.status(200).json({
      success: true,
      message: `Cart reminder push processed: ${results.sent} sent, ${results.skipped} skipped, ${results.failed} failed`,
      ...results
    });
  } catch (error) {
    console.error('Bulk cart reminder push error:', error);
    const code = error.code || 'CART_REMINDER_PUSH_FAILED';
    const status =
      code === 'PUSH_NOT_CONFIGURED'
        ? 503
        : ['USER_IDS_REQUIRED', 'BULK_LIMIT_EXCEEDED', 'INVALID_USER_IDS'].includes(code)
          ? 400
          : 500;
    return res.status(status).json({
      success: false,
      code,
      message: error.message || 'Could not send cart reminder push notifications'
    });
  }
};

// =============================================
// BULK WISHLIST REMINDER PUSH
// =============================================
const bulkWishlistReminderPush = async (req, res) => {
  try {
    const userIds = req.body?.userIds;
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({
        success: false,
        code: 'USER_IDS_REQUIRED',
        message: 'userIds array is required'
      });
    }
    if (userIds.length > MAX_BULK_WISHLIST_PUSH_RECIPIENTS) {
      return res.status(400).json({
        success: false,
        code: 'BULK_LIMIT_EXCEEDED',
        message: `Maximum ${MAX_BULK_WISHLIST_PUSH_RECIPIENTS} users per bulk send`
      });
    }

    const results = await sendBulkWishlistReminderPushes({
      userIds,
      scopeQuery: scopedUserQueryFromReq(req),
      storefront: resolveCustomerStorefrontFromReq(req)
    });

    return res.status(200).json({
      success: true,
      message: `Wishlist reminder push processed: ${results.sent} sent, ${results.skipped} skipped, ${results.failed} failed`,
      ...results
    });
  } catch (error) {
    console.error('Bulk wishlist reminder push error:', error);
    const code = error.code || 'WISHLIST_REMINDER_PUSH_FAILED';
    const status =
      code === 'PUSH_NOT_CONFIGURED'
        ? 503
        : ['USER_IDS_REQUIRED', 'BULK_LIMIT_EXCEEDED', 'INVALID_USER_IDS'].includes(code)
          ? 400
          : 500;
    return res.status(status).json({
      success: false,
      code,
      message: error.message || 'Could not send wishlist reminder push notifications'
    });
  }
};

// =============================================
// BULK CART REMINDER EMAIL
// =============================================
const bulkCartReminderEmail = async (req, res) => {
  try {
    const userIds = req.body?.userIds;
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({
        success: false,
        code: 'USER_IDS_REQUIRED',
        message: 'userIds array is required'
      });
    }
    if (userIds.length > MAX_BULK_RECIPIENTS) {
      return res.status(400).json({
        success: false,
        code: 'BULK_LIMIT_EXCEEDED',
        message: `Maximum ${MAX_BULK_RECIPIENTS} users per bulk send`
      });
    }

    const results = await sendBulkCartReminderEmails({
      userIds,
      scopeQuery: scopedUserQueryFromReq(req),
      storefront: resolveCustomerStorefrontFromReq(req)
    });

    return res.status(200).json({
      success: true,
      message: `Cart reminder emails processed: ${results.sent} sent, ${results.skipped} skipped, ${results.failed} failed`,
      ...results
    });
  } catch (error) {
    console.error('Bulk cart reminder email error:', error);
    const code = error.code || 'CART_REMINDER_EMAIL_FAILED';
    const status =
      code === 'EMAIL_NOT_CONFIGURED'
        ? 503
        : ['USER_IDS_REQUIRED', 'BULK_LIMIT_EXCEEDED', 'INVALID_USER_IDS'].includes(code)
          ? 400
          : 500;
    return res.status(status).json({
      success: false,
      code,
      message: error.message || 'Could not send cart reminder emails'
    });
  }
};


const getEngagementSummary = async (req, res) => {
  try {
    const summary = await engagementAnalyticsService.getEngagementSummary(
      scopedUserQueryFromReq(req)
    );
    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      data: summary,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Could not load engagement summary',
    });
  }
};

const getPushSubscribers = async (req, res) => {
  try {
    const result = await engagementAnalyticsService.listPushSubscribers(
      scopedUserQueryFromReq(req),
      req.query
    );
    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      ...result,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Could not load push subscribers',
    });
  }
};

const sendCustomerOutreachAction = async (req, res) => {
  try {
    const { userId } = req.params;
    const context = req.body?.context;
    const channel = req.body?.channel;

    const result = await sendCustomerOutreach({
      userId,
      context,
      channel,
      scopeQuery: scopedUserQueryFromReq(req),
      storefront: resolveCustomerStorefrontFromReq(req),
      actorId: req.user?.id || req.userId || null,
    });

    const ok = result.status === 'sent' || result.status === 'opened';
    return res.status(200).json({
      success: true,
      sent: result.status === 'sent',
      opened: result.status === 'opened',
      message: result.message,
      data: result,
      ok,
    });
  } catch (error) {
    console.error('Customer outreach error:', error);
    const code = error.code || 'OUTREACH_FAILED';
    const status =
      code === 'EMAIL_NOT_CONFIGURED' || code === 'PUSH_NOT_CONFIGURED'
        ? 503
        : ['INVALID_CONTEXT', 'INVALID_CHANNEL', 'INVALID_USER_IDS', 'USER_IDS_REQUIRED'].includes(code)
          ? 400
          : 500;
    return res.status(status).json({
      success: false,
      code,
      message: error.message || 'Could not complete this outreach action',
      data: error.outreach || null,
    });
  }
};

const getPwaInstalls = async (req, res) => {
  try {
    const result = await engagementAnalyticsService.listPwaInstalls(
      scopedUserQueryFromReq(req),
      req.query
    );
    return res.status(200).json({
      success: true,
      scope: scopeLabelFromReq(req),
      ...result,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Could not load PWA installs',
    });
  }
};

module.exports = {
  getAllUsers,
  exportUsersExcel,
  getUserById,
  getLeadsPushSettings,
  updateLeadsPushSettings,
  bulkCartReminderPush,
  bulkWishlistReminderPush,
  bulkCartReminderEmail,
  sendCustomerOutreachAction,
  getAllCarts: getAllcarts,
  getAbandonedCarts: getAbandonedcarts,
  getHighValueCarts: getHighValuecarts,
  getCartById,
  getAllWishlists,
  getStaleWishlists,
  getWishlistById,
  getPopularWishlistProducts,
  getDashboardSummary,
  getEngagementSummary,
  getPushSubscribers,
  getPwaInstalls
};