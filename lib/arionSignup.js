// lib/arionSignup.js — is a Stripe checkout an ARION signup, and which ARION
// plan (AI website in minutes, 6 Nov 2026, found before the production walk:
// arion's webhook treated any session without metadata.product as ARION,
// while oliver's cart checkout sets cart_products and no product, so a
// website would have been set up for OLIVER, SPARK and STELLA carts and for
// add-on and usage purchases).
//
// The metadata oliver-api sets (routes/signup.js):
//   cart checkout      ia_signup "1", ia_signup_cart "1", cart_products "oliver,arion,...",
//                      cart_tiers "arion:pro,oliver:lite"
//   single checkout    ia_signup "1", signup_product "arion"
// and the legacy arion metadata: product "arion", plan / arion_plan.
// PURE.

const list = (v) => String(v || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

/** ARION is in this checkout: named as the product, the signup product, or in the cart. Anything else is not ours. */
export function isArionSignup(meta) {
  const m = meta || {};
  if (String(m.product || '').toLowerCase() === 'arion') return true;
  if (String(m.signup_product || '').toLowerCase() === 'arion') return true;
  return list(m.cart_products).includes('arion');
}

/** The ARION plan this checkout bought: arion_plan, else the cart's arion tier, else plan on a single ARION checkout. */
export function arionPlanFromMeta(meta) {
  const m = meta || {};
  if (m.arion_plan) return String(m.arion_plan).toLowerCase();
  for (const pair of list(m.cart_tiers)) {
    const [product, tier] = pair.split(':');
    if (product === 'arion' && tier) return tier;
  }
  if (String(m.signup_product || m.product || '').toLowerCase() === 'arion' && m.plan) return String(m.plan).toLowerCase();
  return null;
}

/** The metadata the ARION path reads, with its plan named (arion_plan) so the site gets the tier that was bought. */
export function arionMeta(meta) {
  const m = { ...(meta || {}) };
  const plan = arionPlanFromMeta(m);
  if (plan) { m.arion_plan = plan; m.plan = plan; }
  m.product = 'arion';
  return m;
}

export default { isArionSignup, arionPlanFromMeta, arionMeta };
