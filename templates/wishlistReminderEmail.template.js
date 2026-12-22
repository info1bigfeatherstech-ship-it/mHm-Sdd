/**
 * Wishlist reminder email copy — edit this file to change messaging for all future sends.
 *
 * Placeholders:
 *   {{name}}               Customer display name
 *   {{itemCount}}          Number of wishlist items
 *   {{itemLabel}}          "item" or "items"
 *   {{wishlistTotal}}      Formatted wishlist value (INR)
 *   {{wishlistItemsHtml}}  HTML list of wishlist products
 *   {{wishlistUrl}}        Link to storefront wishlist page
 *   {{appName}}            Brand name from APP_NAME env
 */

module.exports = {
  subject: 'Your wishlist is waiting at {{appName}}',

  greeting: 'Hi {{name}},',

  intro:
    'You saved great picks on your {{appName}} wishlist. These items are still waiting for you — come back and grab them before they sell out!',

  itemsSectionTitle: 'Your wishlist ({{itemCount}} {{itemLabel}} · {{wishlistTotal}})',

  ctaLabel: 'View wishlist',

  footer:
    'If you already bought these items, you can ignore this email. Need help? Contact our support team.',

  htmlLayout: `
<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #eee;border-radius:10px;">
  <h2 style="margin:0 0 12px 0;color:#1a1a1a;font-size:20px;">{{appName}}</h2>
  <p style="color:#444;line-height:1.6;margin:0 0 12px 0;">{{greeting}}</p>
  <p style="color:#555;line-height:1.6;margin:0 0 20px 0;">{{intro}}</p>
  <p style="font-weight:600;color:#333;margin:0 0 8px 0;">{{itemsSectionTitle}}</p>
  <div style="margin:0 0 20px 0;">{{wishlistItemsHtml}}</div>
  <p style="margin:24px 0;">
    <a href="{{wishlistUrl}}" style="display:inline-block;background:#7c3aed;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;">{{ctaLabel}}</a>
  </p>
  <p style="color:#888;font-size:13px;line-height:1.5;margin:24px 0 0 0;">{{footer}}</p>
</div>
`.trim(),
};
