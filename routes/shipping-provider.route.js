const express = require('express');
const router = express.Router();
const { verifyToken } = require('../middlewares/auth.middleware');
const { authorizeRoles } = require('../middlewares/authorize-roles.middleware');
const { requireAdminStorefrontScope } = require('../middlewares/admin-storefront-scope.middleware');
const shippingProviderSettingsController = require('../controllers/shipping-provider-settings.controller');
const { uploadLabelLogoFile } = require('../middlewares/upload.middleware');

/** Admin + order_manager may read shipping settings used by order fulfillment. Writes stay admin-only. */
const shippingSettingsReaders = [verifyToken, authorizeRoles('admin', 'order_manager')];
const shippingSettingsWriters = [verifyToken, authorizeRoles('admin')];
const storefrontScopedReaders = [...shippingSettingsReaders, requireAdminStorefrontScope];
const storefrontScopedWriters = [...shippingSettingsWriters, requireAdminStorefrontScope];

router.get(
  '/admin/settings',
  ...shippingSettingsReaders,
  shippingProviderSettingsController.getAdminShippingProviderSettings
);

router.put(
  '/admin/settings',
  ...shippingSettingsWriters,
  shippingProviderSettingsController.updateAdminShippingProviderSettings
);

router.get(
  '/admin/shipmozo/warehouses',
  ...shippingSettingsWriters,
  shippingProviderSettingsController.listShipmozoWarehouses
);

router.post(
  '/admin/shipmozo/test',
  ...shippingSettingsWriters,
  shippingProviderSettingsController.testShipmozoConnection
);

router.get(
  '/admin/shipmozo-label-settings',
  ...storefrontScopedReaders,
  shippingProviderSettingsController.getShipmozoLabelSettings
);

router.put(
  '/admin/shipmozo-label-settings',
  ...storefrontScopedWriters,
  shippingProviderSettingsController.updateShipmozoLabelSettings
);

router.post(
  '/admin/shipmozo-label-settings/preview',
  ...storefrontScopedWriters,
  shippingProviderSettingsController.previewShipmozoLabelSettings
);

router.post(
  '/admin/shipmozo-label-settings/logo',
  ...storefrontScopedWriters,
  uploadLabelLogoFile,
  shippingProviderSettingsController.uploadShipmozoLabelLogo
);

router.delete(
  '/admin/shipmozo-label-settings/logo',
  ...storefrontScopedWriters,
  shippingProviderSettingsController.removeShipmozoLabelLogo
);

module.exports = router;
