/**
 * Unit tests — wholesale channel rules for admin product updates.
 * Run: node scripts/test-wholesale-channel-update.js
 */
const assert = require('assert');
const { resolveWholesaleChannelForAdminUpdate } = require('../utils/storefrontCatalog');

function testEcommActiveDoesNotPublishWholesale() {
  const result = resolveWholesaleChannelForAdminUpdate({
    currentWholesale: 'draft',
    legacyStatus: 'active',
    requestedWholesale: null,
    hasEligibleVariant: false
  });
  assert.strictEqual(result.reject, false);
  assert.strictEqual(result.wholesale, 'draft');
}

function testEcommActiveKeepsExistingWholesaleWhenEligible() {
  const result = resolveWholesaleChannelForAdminUpdate({
    currentWholesale: 'active',
    legacyStatus: 'active',
    requestedWholesale: null,
    hasEligibleVariant: true
  });
  assert.strictEqual(result.reject, false);
  assert.strictEqual(result.wholesale, 'active');
}

function testEcommActiveDoesNotTurnOnEligibleWholesale() {
  const result = resolveWholesaleChannelForAdminUpdate({
    currentWholesale: 'draft',
    legacyStatus: 'active',
    requestedWholesale: null,
    hasEligibleVariant: true
  });
  assert.strictEqual(result.reject, false);
  assert.strictEqual(result.wholesale, 'draft');
}

function testLegacyDraftClosesWholesale() {
  const result = resolveWholesaleChannelForAdminUpdate({
    currentWholesale: 'active',
    legacyStatus: 'draft',
    requestedWholesale: null,
    hasEligibleVariant: true
  });
  assert.strictEqual(result.reject, false);
  assert.strictEqual(result.wholesale, 'draft');
  assert.strictEqual(result.demoted, true);
}

function testExplicitWholesaleActivateRejectedWithoutPricing() {
  const result = resolveWholesaleChannelForAdminUpdate({
    currentWholesale: 'draft',
    legacyStatus: 'active',
    requestedWholesale: 'active',
    hasEligibleVariant: false
  });
  assert.strictEqual(result.reject, true);
}

function testExplicitWholesaleActivateAllowedWithPricing() {
  const result = resolveWholesaleChannelForAdminUpdate({
    currentWholesale: 'draft',
    legacyStatus: null,
    requestedWholesale: 'active',
    hasEligibleVariant: true
  });
  assert.strictEqual(result.reject, false);
  assert.strictEqual(result.wholesale, 'active');
}

function testInconsistentActiveWholesaleIsDemoted() {
  const result = resolveWholesaleChannelForAdminUpdate({
    currentWholesale: 'active',
    legacyStatus: null,
    requestedWholesale: null,
    hasEligibleVariant: false
  });
  assert.strictEqual(result.reject, false);
  assert.strictEqual(result.wholesale, 'draft');
  assert.strictEqual(result.demoted, true);
}

function run() {
  testEcommActiveDoesNotPublishWholesale();
  testEcommActiveKeepsExistingWholesaleWhenEligible();
  testEcommActiveDoesNotTurnOnEligibleWholesale();
  testLegacyDraftClosesWholesale();
  testExplicitWholesaleActivateRejectedWithoutPricing();
  testExplicitWholesaleActivateAllowedWithPricing();
  testInconsistentActiveWholesaleIsDemoted();
  console.log('test-wholesale-channel-update: all passed');
}

run();
