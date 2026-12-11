/**
 * Pricing — IADM multi-product plan catalog and price math.
 * --------------------------------------------------------------------------
 * Source of truth for SELF-SERVE signup plan COPY and the fallback amounts.
 * Annual = monthly × 12 × 0.90 (10% off), rounded half-up to the cent.
 *
 * Stripe price IDs are NEVER hardcoded and NEVER read from env vars. Live
 * prices are resolved by PRODUCT NAME among ACTIVE recurring Stripe Prices
 * (see "STRIPE-RESOLVED PRICING" below) — exactly how oliver-api
 * lib/signupPricing.js does it, so both APIs sell the same price.
 *
 * 2026-08-22 (Phase B1): the STRIPE_PRICE_<PRODUCT>_<PLAN>_<CYCLE> env-var
 * resolver (resolveStripePrice / getStripePriceId / getPlan().stripe_price_*)
 * was DELETED together with routes/onboarding/checkout.js POST
 * /create-session — no such env var exists on any App Service, so the path
 * could only 503. Customer checkout is oliver-api /signup/checkout-cart.
 *
 * Product-aware (added 2026-05-18 for unified signup). BACKWARD COMPATIBLE:
 * every legacy single-arg ARION call still works unchanged.
 */

import { getStripeClient } from './stripe.js';

export const ANNUAL_DISCOUNT = 0.10;

export const PRODUCTS = ['arion', 'oliver', 'spark', 'stella'];
const DEFAULT_PRODUCT = 'arion';

// ── ARION (base tiers = website / hosting / analytics / GBP) ───────────────
// Plan keys MUST match the Stripe product names so oliver-api's
// /signup/checkout-cart `buildArionLineItems` regex (matches "arion <plan>")
// resolves correctly. Prices + copy re-set by Brandon 2026-08-21
// (overnight-report/PRICING_REWORK_DECISIONS_2026-08-21.md §ARION).
//
// SEO is an ADD-ON ladder (starter/essentials/growth/authority) sold
// separately on the SignupPage SEO selector — NO keyword / ranking / audit /
// AI-search / Market Monitor copy belongs in a base plan. Site limits are
// keyed to these base tiers (routes/arion/sites.js TIER_SITE_LIMITS).
// Form → SPARK / Form → OLIVER flows are platform rules (owning both
// products), not tier bullets. IA Insights Health/Trends/Reports scale with
// the data each tier connects; Intelligence is Pro+ on every platform.
// 10 Nov 2026 (SCOPE_ARION_CATALOG_2026-11-10 with both amendments, approved: "I think this works"):
// Free / Standard $49.99 / Pro $99.99 / Business $199.99 (plan key `lite` is Free). Websites 1/1/1/3
// (another website $29.99 / $24.99 / $19.99 a month by plan since 15 Nov 2026, Add a website), 5 pages on Free, storage 1/10/50/200 GB, mailboxes 1/1/3/10 (Free with the
// custom domain add-on), Google profile and reviews from Standard, social 1 network and 10 posts a month
// on Free. The numbers are platform-api's catalog (lib/arionCatalog.json, exported there);
// test/arion-plans-catalog.test.js pins this copy against it. Existing businesses keep the price they
// pay (Stripe bills each subscription on its own Price). Items not built yet say "(coming soon)".
// 8 Dec 2026 (Brandon's ARION Free decisions, platform-api 216): F1 "Keep locked, fix the line": the Free
// plan no longer says "Google Business Profile: connect and view" (Google Business Profile is Standard and
// up). F2 "Lock them; Creative Studio from Pro": Social Hub, Canvas Studio (Design Studio) and Media Studio
// (Media Library) are Pro and up, so Free loses "1 social network, 10 posts a month" and "Design Studio",
// Standard keeps brand voice, and Pro names Creative Studio with every network it posts to. F3: IA Insights
// Overview, Trends and Reports are Standard and up (no Free line said them).
const ARION_PLANS = [
  { key: 'lite',     name: 'Free',     description: 'Free. Your website on a free IDA address, with a small "Built with IDA" badge.',
    monthly_usd: 0,      features: ['Free: no monthly fee', '1 website on a free IDA address with a small "Built with IDA" badge', 'Up to 5 pages in Website Studio', 'Forms that send your leads to SPARK', 'Hosting, SSL, basic backups and site health', '1 GB storage', 'Your own domain, no badge and a mailbox: custom domain add-on ($9.99 a month)', 'IDA Shop add-on available', 'AI: pay as you go'] },
  { key: 'standard', name: 'Standard', description: 'Your own domain, Google and Bing, your Google Business Profile and your reviews.',
    monthly_usd: 49.99,  features: ['1 website on your own domain, unlimited pages', 'Full backups, firewall, vulnerability scans and speed', 'Google Analytics, Search Console and Bing', 'Google Business Profile: locations, posts, services and performance', 'Your reviews in one place', 'Brand voice', '1 business mailbox (coming soon)', '10 GB storage', 'IDA Shop add-on available'] },
  { key: 'pro',      name: 'Pro',      description: 'Staging, deeper analytics, Creative Studio with every social network, and your IDA Shop.',
    monthly_usd: 99.99,  features: ['Everything in Standard', 'Staging', 'Change your site by asking ARGUS (AI usage)', 'Audience, content and conversion analytics, Insights Intelligence', 'Bing Places and Apple listings', 'Creative Studio: Social Hub, Canvas Studio and Media Studio', 'Facebook, Instagram and LinkedIn (TikTok, YouTube, comments and messages coming soon), scheduled 90 days ahead, 90 days of analytics', 'Image Studio and background remover', 'IDA Shop included', '3 business mailboxes (coming soon)', '50 GB storage', 'ARION agent add-on ($10 a month), Free AI usage plan included'] },
  { key: 'business', name: 'Business', description: 'Up to 3 websites, every location and your whole team on social.',
    monthly_usd: 199.99, features: ['Everything in Pro', '3 websites included (+$19.99 a month each extra)', 'Analytics reports', 'Multiple locations', 'Several accounts per network, unlimited scheduling, approvals and CSV export', 'ARION agent included, Lite AI usage plan included', '10 business mailboxes (coming soon)', '200 GB storage'] },
];

// ── OLIVER (canonical base ladder — Enterprise is contact-sales, not here) ──
//
// Brandon 2026-08-21 (PRICING_REWORK_DECISIONS §OLIVER): Lite is sold as
// "OLIVER Invoicing" (plan key stays `lite`) with ZERO jobs. 21 Oct 2026
// (Brandon): the same plan is FREE and sold as "OLIVER Payments"; choosing it
// never opens Checkout (oliver-api lib/oliverPayments.js), and marketing copy
// carries no fee numbers ("Fees apply on payments received"). Standard / Pro /
// Business re-priced. Copy names only what is built — GPS / crew tracking,
// route optimization, offline mobile, QuickBooks / Xero sync and consumer
// financing are NOT built and must not appear. Books + unit economics come
// from STELLA. Stripe is the runtime source of truth for the amount charged —
// this list seeds the catalog fallback + the description/features only.
// 10 Nov 2026 (SCOPE_OLIVER_CATALOG_2026-11-10, approved: "This looks good. Lock it in and get
// it going."): Free / Standard $49.99 / Pro $99.99 / Business $199.99; users 1 / 1 / 5 / 10 with
// $15 each extra (none on Free); storage 1 / 10 / 50 / 200 GB; Booking pages an add-on on Free
// and Standard, included from Pro. The numbers are oliver-api lib/tierFeatures.js (read from the
// feature catalog); test/oliver-plans-catalog.test.js pins them here. Existing businesses keep
// the price they pay (Stripe bills each subscription on its own Price).
// 18 Nov 2026 (Brandon, pricing v12.75 FINAL): Business $279.99 (was $199.99); the Payments card
// says card payment links (the code takes no bank payments yet, D-GETIDA-BANK-PAYMENTS-CLAIM).
const OLIVER_PLANS = [
  { key: 'lite',     name: 'Payments', description: 'Free. Quotes, proposals and invoices, and get paid. Fees apply on payments received. One user, no jobs.',
    monthly_usd: 0,      features: ['Free: no monthly fee', '1 user', 'Invoices with card payment links', 'Deposits, partial payments and automatic reminders', 'Quotes, proposals and e-signature', '25 price book items, 1 document design', '1 GB storage', 'Booking pages add-on available', 'No jobs, portal, or automations'] },
  { key: 'standard', name: 'Standard', description: 'Jobs and a customer portal. You approve each step.',
    monthly_usd: 49.99,  features: ['1 user ($15 each extra user, $4.99 each crew-only member)', 'Unlimited jobs: board, kanban and archive', 'Calendar, assigning and job offers', 'Customer portal on your own domain (rescheduling by request)', 'Recurring invoices (fixed amount)', 'Recurring jobs you approve', '100 price book items, 3 document designs', '10 GB storage', 'Booking pages add-on available'] },
  { key: 'pro',      name: 'Pro',      description: 'Automation and the crew app. It does the steps for you.',
    monthly_usd: 99.99,  features: ['5 users ($15 each extra user, $4.99 each crew-only member)', 'Automations engine and auto-invoice on completion', 'Crew app: schedule, job offers, photos, clock in and out', 'Service plans (recurring jobs and billing)', 'Booking pages included', 'Good/Better/Best options and auto-assign', 'Time tracking, team performance and Insights Intelligence', '500 price book items, 10 document designs', '50 GB storage'] },
  { key: 'business', name: 'Business', description: 'Dispatch, job costing and control for a bigger team.',
    monthly_usd: 279.99, features: ['10 users ($15 each extra user, $4.99 each crew-only member)', 'Dispatch board, territories and routing, response-time targets', 'Build your own automation rules', 'Job costing and profit reports', 'Contractor payouts', 'Roles, permissions, approvals, audit logs and multiple locations', 'OLIVER agent included', 'Unlimited price book items and document designs', '200 GB storage'] },
];

// ── SPARK (Phase-1 self-serve: base 5k-email tier + feature add-on) ─────────
// Brandon 2026-08-21: Standard = 5k base ($19.99). Pro = base + Pro add-on
// ($19.99 + $49.99 = $69.98). Business = base + Business add-on
// ($19.99 + $99.99 = $119.98). monthly_usd is the bundle TOTAL for display;
// checkout charges two Stripe lines (volume + feature add-on) resolved by
// product name in buildSignupLineItems — nothing derives the add-on amount
// from these totals. Volume is adjustable in Settings post-signup (do not put
// the full volume slider in signup). Form → CRM auto-flow is a platform rule
// (any tenant owning ARION + SPARK); the hosted form builder is what every
// Standard tenant gets regardless.
// 10 Nov 2026 (SCOPE_SPARK_CATALOG_2026-11-10, approved): Free / Standard $49.99 / Pro $99.99 /
// Business $199.99, each with included contacts, emails and texts; past them is metered ($2 per
// 1,000 contacts a month, $1 per 1,000 emails, any plan; coming soon until Stripe has the prices).
// The numbers are platform-api's catalog (LUMEN lib/sparkAllowance.js meters them);
// test/arion-plans-catalog.test.js pins this copy. monthly_usd is the DISPLAY price: checkout still
// charges the Stripe products that exist today (the volume base + the Pro / Business add-on, resolved
// by name in buildSignupLineItems) until Brandon creates the new prices; existing businesses keep the
// price they pay.
const SPARK_PLANS = [
  { key: 'lite',     name: 'Free',     description: 'Free. Your contacts, forms and email campaigns.',
    monthly_usd: 0,      features: ['Free: no monthly fee', '500 contacts and 1,000 emails a month', 'Contacts, lists and import', 'Forms and QR codes', 'Email campaigns and templates', 'Sent from a shared IDA sender with a "Sent with IDA" line', 'Own sending domain with a mailbox: $9.99 a month add-on', 'Newsletter Studio: $9.99 a month add-on'] },
  { key: 'standard', name: 'Standard', description: 'Your CRM, your own sending domain and Newsletter Studio.',
    monthly_usd: 49.99,  features: ['2,500 contacts and 10,000 emails a month', 'Companies, custom fields, lifecycle and merge', 'Lead sources and visitor tracking', 'Deliverability and 1 sending domain', 'Newsletter Studio', 'Reviews hub', 'Texting add-on available', 'More contacts $2 per 1,000 a month, more emails $1 per 1,000 (coming soon)'] },
  { key: 'pro',      name: 'Pro',      description: 'Texting, journeys, sales and referrals.',
    monthly_usd: 99.99,  features: ['Everything in Standard', '10,000 contacts, 50,000 emails and 500 texts a month', 'Segments, auto-tag and routing', 'Landing pages, Email Studio and A/B tests', 'Full journey builder, workflows, tasks and webhooks', 'Sales pipeline (5), deals, forecast, proposals and call list', 'Referral program and audiences for ads', 'SPARK agent add-on ($10 a month), Free AI usage plan included'] },
  { key: 'business', name: 'Business', description: 'Scoring, approvals, every pipeline and NPS.',
    monthly_usd: 199.99, features: ['Everything in Pro', '25,000 contacts, 150,000 emails and 1,500 texts a month', 'Contact 360, health score and scoring rules', 'Approvals, anomaly alerts and re-score steps', 'Unlimited pipelines, rep forecast, win and loss reasons, manager approvals, AI deal assistant, auto-assign and attribution', 'NPS surveys', 'SPARK agent included, Lite AI usage plan included'] },
];

// ── STELLA (bookkeeping + unit economics — Phase B3, 2026-08-22) ────────────
// Brandon 2026-08-21 (PRICING_REWORK_DECISIONS §STELLA): Standard $49.99 /
// Pro $99.99 / Business $199.99, annual ×12×0.9. No Lite. Copy from the
// [18 Nov 2026, Brandon, pricing v12.75 FINAL: Business $279.99, annual $3,023.89.]
// packages guide §4 + FEATURE_TIER_MATRIX_FULL §9.
//
// AT LAUNCH EVERY STELLA TIER GETS EVERYTHING LIVE TODAY (ledger, Plaid bank
// feeds, paid OLIVER invoices → ledger, unit economics, monthly close,
// reporting) — requireStellaAccess gates ownership only; there is no tier
// check inside STELLA yet. The Pro / Business bullets are the blueprint §13
// splits (Custom Reporting / the Document Library → Pro; multi-entity +
// bookkeeper seat → Business — Brandon 2026-08-23) and MUST say "(rolling out)"
// until those gates exist. 22 Oct 2026 (Brandon): the Database Manager and the
// SQL editor are retired (customers never change platform data except through
// the products' own screens); the Document Library moved to STELLA Accounting,
// Pro and up, and raw data leaves as an Excel or CSV export of any report.
// Stripe product names: 'STELLA - <Tier>' (STELLA_PRODUCT_NAME below).
const STELLA_PLANS = [
  { key: 'standard', name: 'Standard', description: 'Books that live next to your jobs — ledger, bank feeds, invoices in, per-job margins out.',
    monthly_usd: 49.99,  features: ['Ledger — overview, inbox, transactions, vendors + customers (W-9 / 1099), chart of accounts', 'Plaid bank + card feeds', 'Paid OLIVER invoices flow into the ledger automatically', 'Unit economics — per-job + per-customer margins', 'Monthly close + period lock', 'Reports — P&L, Cash Flow, AR Aging, Sales Tax, 1099 candidates', 'IA Insights reports'] },
  { key: 'pro',      name: 'Pro',      description: 'Standard plus custom reporting, the Document Library and deeper reconciliation. Pro features rolling out.',
    monthly_usd: 99.99,  features: ['Everything in Standard', 'More bank connections + auto-categorization (rolling out)', 'Full reconciliation + weighted allocation methods (rolling out)', 'Custom Reporting — report builder, dashboards, scheduled reports, any report exported to Excel or CSV (rolling out)', 'Document Library — receipts, contracts, W-9s and licenses kept with the books (rolling out)'] },
  { key: 'business', name: 'Business', description: 'Pro plus multi-entity books and a bookkeeper seat. Business features rolling out.',
    monthly_usd: 279.99, features: ['Everything in Pro', 'Multi-entity books (rolling out)', 'Bookkeeper role + period-close lockdown (rolling out)', 'Daily refresh + webhooks (rolling out)'] },
];

const CATALOGS = { arion: ARION_PLANS, oliver: OLIVER_PLANS, spark: SPARK_PLANS, stella: STELLA_PLANS };

// Legacy calls pass a plan key as the first arg; new calls pass a product.
// Detect: if the first arg is a known product, it's product-scoped.
function splitArgs(a, b) {
  if (typeof a === 'string' && PRODUCTS.includes(a.toLowerCase())) {
    return { product: a.toLowerCase(), key: b };
  }
  return { product: DEFAULT_PRODUCT, key: a };
}

export function annualPrice(monthly) {
  return Math.round(monthly * 12 * (1 - ANNUAL_DISCOUNT) * 100) / 100;
}

/**
 * getPlan(key)                 — legacy, ARION
 * getPlan(product, key)        — product-aware
 * Copy + fallback amounts only — no Stripe price IDs (see header).
 */
export function getPlan(a, b) {
  const { product, key } = splitArgs(a, b);
  const list = CATALOGS[product] || [];
  const plan = list.find((p) => p.key === String(key).toLowerCase());
  if (!plan) return null;
  const annual = annualPrice(plan.monthly_usd);
  return {
    ...plan,
    product,
    annual_usd: annual,
    annual_per_month_usd: Math.round((annual / 12) * 100) / 100,
  };
}

/**
 * getCatalog()         — legacy, ARION
 * getCatalog(product)  — product-aware
 */
export function getCatalog(product) {
  const p = (typeof product === 'string' && PRODUCTS.includes(product.toLowerCase()))
    ? product.toLowerCase() : DEFAULT_PRODUCT;
  return (CATALOGS[p] || []).map((plan) => {
    const annual = annualPrice(plan.monthly_usd);
    return {
      key: plan.key,
      product: p,
      name: plan.name,
      description: plan.description,
      features: plan.features,
      pricing: {
        monthly_usd: plan.monthly_usd,
        annual_usd: annual,
        annual_per_month_usd: Math.round((annual / 12) * 100) / 100,
        annual_savings_usd: Math.round((plan.monthly_usd * 12 - annual) * 100) / 100,
      },
    };
  });
}

/** Products that have NO self-serve signup (route to /contact instead). */
export function isSelfServeProduct(product) {
  return PRODUCTS.includes(String(product || '').toLowerCase());
}

// Kept for any legacy import.
export const PLANS = ARION_PLANS;

/* ===========================================================================
 * STRIPE-RESOLVED PRICING (OLIVER / SPARK / STELLA self-serve signup)
 * ---------------------------------------------------------------------------
 * Stripe is the source of truth. Prices are resolved by the exact product
 * NAME convention created in the OLIVER catalog, cached, paged over every
 * ACTIVE recurring price. ARION's live catalog comes from oliver-api
 * /signup/catalog (routes/onboarding/checkout.js GET /catalog proxies it).
 *
 * Interval guard: a price only fills the 'monthly' slot if recurring.interval
 * === 'month' and the 'annual' slot only if === 'year'. A mis-created annual
 * price (interval=month with the yearly amount) therefore CANNOT be charged
 * as annual — that cycle is simply unavailable until the price is fixed.
 * =========================================================================*/

// Exact Stripe product names (must match the catalog-created products).
// OLIVER Lite was sold as "OLIVER Invoicing" from 2026-08-21 and is the free
// "OLIVER Payments" plan from 21 Oct 2026 (plan key stays `lite`). It has no
// price; these names remain only so an old paid Lite subscription still reads
// as lite.
const OLIVER_PRODUCT_NAME = {
  lite: ['OLIVER - Payments', 'OLIVER - Invoicing', 'OLIVER – Invoicing', 'OLIVER - Lite'],
  standard: 'OLIVER - Standard',
  pro: 'OLIVER - Pro', business: 'OLIVER - Business',
};
// STELLA — Stripe products verified 2026-08-22: "STELLA - Standard"
// $49.99/$539.89, "STELLA - Pro" $99.99/$1,079.89 (annual interval=year
// fixed in the cutover), "STELLA - Business" $199.99/$2,159.89 (to be $279.99/$3,023.89 from
// pricing v12.75, 18 Nov 2026: Brandon creates the new Prices and archives these).
export const STELLA_PRODUCT_NAME = {
  standard: 'STELLA - Standard',
  pro: 'STELLA - Pro',
  business: 'STELLA - Business',
};
export const SPARK_VOLUMES = ['5k','10k','15k','25k','50k','100k','150k','250k','350k','500k']; // 350k: Stripe product created 2026-08-22 (Brandon)
const sparkVolumeName = (v) => `SPARK - Standard ${v}`;
const SPARK_FEATURE_ADDON_NAME = { pro: 'SPARK - Pro', business: 'SPARK - Business' };
const SPARK_LEADS_PKG_NAME = {
  essentials: 'SPARK Leads - Essentials 50',
  growth:     'SPARK Leads - Growth',
  authority:  'SPARK Leads - Authority',
};
const SPARK_LEADS_ADDON_NAME = {
  essentials: 'SPARK Leads - Essentials - Leads Add Ons',
  growth:     'SPARK Leads - Growth - Leads Add-On',
  authority:  'SPARK Leads - Authority - Leads Add-on',
};
// Leads each package INCLUDES, and the per-unit increment of the add-on.
export const SPARK_LEADS_INCLUDED   = { essentials: 50,  growth: 100, authority: 150 };
export const SPARK_LEADS_INCREMENT  = { essentials: 5,   growth: 10,  authority: 10  };

let _priceIndex = null;        // { [productName]: { month:{id,amount}, year:{id,amount} } }
let _priceIndexAt = 0;
const PRICE_TTL_MS = 5 * 60 * 1000;

/**
 * Seed the price index without a Stripe call. Tests use it to exercise the
 * name → price resolution with a fake index (no live Stripe); passing null
 * clears the cache so the next call re-lists.
 */
export function primePriceIndex(idx) {
  _priceIndex = idx || null;
  _priceIndexAt = idx ? Date.now() : 0;
}

async function priceIndex() {
  if (_priceIndex && (Date.now() - _priceIndexAt) < PRICE_TTL_MS) return _priceIndex;
  const stripe = getStripeClient();
  if (!stripe) throw new Error('Stripe not configured');
  const idx = {};
  let starting_after;
  do {
    const pg = await stripe.prices.list({
      limit: 100, active: true, ...(starting_after ? { starting_after } : {}),
      expand: ['data.product'],
    });
    for (const p of pg.data) {
      if (!p.recurring) continue;
      const name = (p.product && p.product.name) || '';
      if (!name) continue;
      const slot = p.recurring.interval === 'year' ? 'year'
                 : p.recurring.interval === 'month' ? 'month' : null;
      if (!slot) continue;
      idx[name] = idx[name] || {};
      // First write wins per slot; ignore duplicates.
      if (!idx[name][slot]) idx[name][slot] = { id: p.id, amount: p.unit_amount / 100 };
    }
    starting_after = pg.has_more ? pg.data[pg.data.length - 1].id : null;
  } while (starting_after);
  _priceIndex = idx; _priceIndexAt = Date.now();
  return idx;
}

const slotFor = (cycle) => (cycle === 'annual' ? 'year' : 'month');

async function priceByName(productName, cycle) {
  const idx = await priceIndex();
  // A single name, or an ordered list of candidate names (first hit wins).
  for (const name of [].concat(productName)) {
    const entry = idx[name];
    if (entry && entry[slotFor(cycle)]) return entry[slotFor(cycle)];
  }
  return null; // null if no candidate has that interval (guard)
}

// One base-plan-per-line catalog (OLIVER, STELLA): the live Stripe amount for
// the requested cycle (monthly as the fallback) with the plan copy from here.
async function basePlanCatalog(product, plansByKey, productNames, cycle) {
  const out = [];
  for (const [key, pl] of Object.entries(plansByKey)) {
    // OLIVER Payments (lite) is free since 21 Oct 2026: listed at $0 and never
    // priced from Stripe (the old $19.99 Invoicing price still exists there).
    if (product === 'oliver' && key === 'lite') {
      out.push({ key, product, name: pl.name, description: pl.description, features: pl.features, free: true,
        pricing: { monthly_usd: 0, annual_usd: 0, annual_per_month_usd: 0, annual_savings_usd: null } });
      continue;
    }
    const pr = await priceByName(productNames[key], cycle)
            || await priceByName(productNames[key], 'monthly');
    if (!pr) continue;
    out.push({ key, product, name: pl.name, description: pl.description,
      features: pl.features, pricing: { monthly_usd: pr.amount, annual_usd: null, annual_per_month_usd: null, annual_savings_usd: null } });
  }
  return out;
}

/** Live signup catalog for the picker (real Stripe amounts). */
export async function getStripeCatalog(product, cycle = 'monthly') {
  const p = String(product || '').toLowerCase();
  if (p === 'oliver') return basePlanCatalog('oliver', OLIVER_PLANS_BYKEY, OLIVER_PRODUCT_NAME, cycle);
  if (p === 'stella') return basePlanCatalog('stella', STELLA_PLANS_BYKEY, STELLA_PRODUCT_NAME, cycle);
  if (p === 'spark') {
    const volumes = [];
    for (const v of SPARK_VOLUMES) {
      const pr = await priceByName(sparkVolumeName(v), cycle) || await priceByName(sparkVolumeName(v), 'monthly');
      if (pr) volumes.push({ key: `standard_${v}`, volume: v, name: `Standard ${v}`, pricing: { monthly_usd: pr.amount } });
    }
    const addons = {};
    for (const k of Object.keys(SPARK_FEATURE_ADDON_NAME)) {
      const pr = await priceByName(SPARK_FEATURE_ADDON_NAME[k], cycle) || await priceByName(SPARK_FEATURE_ADDON_NAME[k], 'monthly');
      if (pr) addons[k] = { name: `SPARK ${k[0].toUpperCase()}${k.slice(1)}`, monthly_usd: pr.amount };
    }
    const leads = {};
    for (const k of Object.keys(SPARK_LEADS_PKG_NAME)) {
      const pr = await priceByName(SPARK_LEADS_PKG_NAME[k], cycle) || await priceByName(SPARK_LEADS_PKG_NAME[k], 'monthly');
      const ad = await priceByName(SPARK_LEADS_ADDON_NAME[k], cycle) || await priceByName(SPARK_LEADS_ADDON_NAME[k], 'monthly');
      if (pr) leads[k] = {
        name: `Leads ${k[0].toUpperCase()}${k.slice(1)}`, monthly_usd: pr.amount,
        included: SPARK_LEADS_INCLUDED[k], increment: SPARK_LEADS_INCREMENT[k],
        addon_unit_usd: ad ? ad.amount : null,
      };
    }
    return { product: 'spark', volumes, featureAddons: addons, leads };
  }
  return [];
}

const OLIVER_PLANS_BYKEY = Object.fromEntries(OLIVER_PLANS.map((p) => [p.key, p]));
const STELLA_PLANS_BYKEY = Object.fromEntries(STELLA_PLANS.map((p) => [p.key, p]));

/**
 * Build Stripe Checkout line_items for an OLIVER/SPARK/STELLA signup.
 *  sel = { plan?, volume?, featureAddon?, leads?, leadsSelected? }
 *   - OLIVER: { plan }                              → 1 line
 *   - STELLA: { plan }                              → 1 line (no add-ons)
 *   - SPARK : { volume, featureAddon?, leads?, leadsSelected? }
 *             volume (5k…) base + optional Pro/Business + optional Leads
 *             package + leads add-on qty = ceil((selected-included)/incr)
 * Returns { line_items, resolved } or throws a 503-ish Error if a required
 * price is missing for the requested cycle.
 */
export async function buildSignupLineItems(product, sel, cycle) {
  const p = String(product || '').toLowerCase();
  const need = async (name, label) => {
    const pr = await priceByName(name, cycle);
    if (!pr) {
      const e = new Error(`No ${cycle} Stripe price for "${[].concat(name).join('" / "')}" (${label})`);
      e.code = 'PRICE_UNAVAILABLE';
      throw e;
    }
    return pr;
  };

  if (p === 'oliver' || p === 'stella') {
    const names = p === 'oliver' ? OLIVER_PRODUCT_NAME : STELLA_PRODUCT_NAME;
    const key = String(sel?.plan || '').toLowerCase();
    if (!names[key]) { const e = new Error(`invalid ${p.toUpperCase()} plan`); e.code = 'BAD_PLAN'; throw e; }
    const pr = await need(names[key], `${p.toUpperCase()} base`);
    return { line_items: [{ price: pr.id, quantity: 1 }], resolved: { base: pr.id } };
  }

  if (p === 'spark') {
    const volume = String(sel?.volume || '5k').toLowerCase();
    if (!SPARK_VOLUMES.includes(volume)) { const e = new Error('invalid SPARK volume'); e.code = 'BAD_PLAN'; throw e; }
    const items = [];
    const resolved = {};
    const base = await need(sparkVolumeName(volume), 'SPARK volume');
    items.push({ price: base.id, quantity: 1 }); resolved.base = base.id;

    const fa = sel?.featureAddon ? String(sel.featureAddon).toLowerCase() : null;
    if (fa && SPARK_FEATURE_ADDON_NAME[fa]) {
      const a = await need(SPARK_FEATURE_ADDON_NAME[fa], 'SPARK feature add-on');
      items.push({ price: a.id, quantity: 1 }); resolved.featureAddon = a.id;
    }

    const lk = sel?.leads ? String(sel.leads).toLowerCase() : null;
    if (lk && SPARK_LEADS_PKG_NAME[lk]) {
      const pkg = await need(SPARK_LEADS_PKG_NAME[lk], 'SPARK leads package');
      items.push({ price: pkg.id, quantity: 1 }); resolved.leadsPkg = pkg.id;

      const included = SPARK_LEADS_INCLUDED[lk];
      const incr = SPARK_LEADS_INCREMENT[lk];
      const selected = Math.max(included, Number(sel?.leadsSelected) || included);
      const qty = Math.ceil(Math.max(0, selected - included) / incr);
      if (qty > 0) {
        const ad = await need(SPARK_LEADS_ADDON_NAME[lk], 'SPARK leads add-on');
        items.push({ price: ad.id, quantity: qty }); resolved.leadsAddon = { id: ad.id, qty };
      }
    }
    return { line_items: items, resolved };
  }

  const e = new Error('buildSignupLineItems supports oliver|spark|stella only');
  e.code = 'BAD_PRODUCT';
  throw e;
}
