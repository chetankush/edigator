// The one place for prices and the checkout link. The website and the editor's Upgrade buttons read it;
// the plan limits themselves live in PLANS (apps/mcp-api/src/accounts.ts).
export const SITE = {
  priceMonthly: 19, // Pro, USD per month
  // TODO(seller): create the Pro product in Lemon Squeezy and paste its checkout link here
  // (e.g. "https://yourstore.lemonsqueezy.com/buy/<variant-id>"). Empty: Upgrade buttons go to /pricing,
  // which says checkout opens soon. Set the store's webhook as described in DEPLOY.md.
  checkoutMonthly: "",
  supportEmail: "", // TODO(seller)
};

/** The checkout link for a signed-in user: carries their id and email so the payment webhook can upgrade the right account. */
export function checkoutUrl(user) {
  if (!SITE.checkoutMonthly || !user) return null;
  const u = new URL(SITE.checkoutMonthly);
  u.searchParams.set("checkout[custom][user_id]", user.id);
  u.searchParams.set("checkout[email]", user.email);
  return u.href;
}
