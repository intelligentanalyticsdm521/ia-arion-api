// scripts/dev/getida-site/catalog-prices.mjs: the getida.ai Pricing prices, read from the IDA sign-up catalog
// (15 Nov 2026), so the site says what sign-up charges.
//
// The seed (seed-getida-site.mjs) calls readCatalogPrices before it builds the design: every price it finds in the
// catalog replaces the same price in design.mjs PRICE_BOOK, and the site is built from the result. The catalog is the
// one the Portal's sign-up reads (oliver-api GET /signup/catalog, arion-api GET /onboarding/checkout/catalog), which
// answers the Stripe prices sign-up charges. Read only, public, no key: the same calls the sign-up page makes.
//
// What it fills: ARION, OLIVER, STELLA (Standard / Pro / Business, a month and a year), HESTIA (Standard / Pro /
// Premium), SPARK (each volume step with its amounts, Pro and Business on top, the three Leads packages).
// What it leaves: ARGUS (no Stripe price yet), the SEO levels (Authority is $149.99 a month as decided 10 Nov 2026;
// the catalog still answers $199.99, said in the notes), every Free plan ($0, never in Stripe).
// A price the catalog does not answer keeps the book's, and the notes say so; a catalog that cannot be reached
// leaves the whole book as it is.
import { PRICE_BOOK } from './design.mjs';

/** The catalog addresses the Portal's sign-up reads (rv-portal src/lib/signupCheckout.ts, src/lib/onboardingApi.ts). */
export const CATALOG_APIS = {
  oliver: 'https://app-oliver-api-prod-eaffhyhqgrgbcfh0.centralus-01.azurewebsites.net',
  arion: 'https://app-arion-api-prod-e6fuc9gzd8f3hqfe.centralus-01.azurewebsites.net',
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** A catalog row's [a month, a year], or null when it has no usable pair. */
function pairOf(row) {
  if (!row) return null;
  const m = num(row.pricing?.monthly_usd) ?? num(row.monthly_usd);
  const y = num(row.pricing?.annual_usd);
  return m != null && m > 0 && y != null && y > 0 ? [m, y] : null;
}
const unwrap = (j) => (j && typeof j === 'object' && j.data && typeof j.data === 'object' ? j.data : j);
const fmt = (p) => (p ? `${p[0]} / ${p[1]}` : 'none');

/**
 * The book from catalog answers (PURE). `answers` = { spark, oliver, stella, hestia, arion } (each the endpoint's
 * JSON, or null when it was not read). Returns { book, notes }: notes say every price that changed, every price the
 * catalog did not answer, and the SEO prices left as decided.
 */
export function bookFromCatalogs(answers, base = PRICE_BOOK) {
  const book = structuredClone(base);
  const notes = [];
  const take = (where, cur, got, set) => {
    if (!got) { notes.push(`${where}: not in the catalog, kept ${fmt(cur)}`); return; }
    if (got[0] !== cur?.[0] || got[1] !== cur?.[1]) notes.push(`${where}: ${fmt(cur)} -> catalog ${fmt(got)}`);
    set(got);
  };
  const plans = (k, ans, keys) => {
    if (!ans) { notes.push(`${k}: catalog not read, kept the book`); return; }
    const rows = new Map((unwrap(ans).plans ?? []).map((r) => [r.key, r]));
    for (const key of keys) take(`${k} ${key}`, book[k][key], pairOf(rows.get(key)), (v) => { book[k][key] = v; });
  };
  plans('ARION', answers.arion, ['standard', 'pro', 'business']);
  plans('OLIVER', answers.oliver, ['standard', 'pro', 'business']);
  plans('STELLA', answers.stella, ['standard', 'pro', 'business']);
  plans('HESTIA', answers.hestia, ['standard', 'pro', 'premium']);
  if (answers.arion) {
    const seo = unwrap(answers.arion).seoAddons ?? {};
    for (const key of Object.keys(book.SEO)) {
      const got = pairOf(seo[key]);
      if (got && (got[0] !== book.SEO[key][0] || got[1] !== book.SEO[key][1])) notes.push(`SEO ${key}: kept ${fmt(book.SEO[key])} as decided; the catalog answers ${fmt(got)}`);
    }
  }
  if (!answers.spark) notes.push('SPARK: catalog not read, kept the book');
  else {
    const sp = unwrap(answers.spark);
    const vols = new Map((sp.volumes ?? []).map((v) => [v.volume ?? v.key, v]));
    book.SPARK.volumes = book.SPARK.volumes.map((row) => {
      const v = vols.get(row[0]);
      const out = [...row];
      take(`SPARK ${row[0]}`, [row[4], row[5]], pairOf(v), (p) => { out[4] = p[0]; out[5] = p[1]; });
      if (v) for (const [i, f] of [[1, 'emails'], [2, 'contacts'], [3, 'texts']]) {
        if (num(v[f]) != null && v[f] !== row[i]) { notes.push(`SPARK ${row[0]} ${f}: ${row[i]} -> catalog ${v[f]}`); out[i] = v[f]; }
      }
      return out;
    });
    for (const key of ['pro', 'business']) take(`SPARK ${key}`, book.SPARK.tiers[key], pairOf(sp.featureAddons?.[key]), (v) => { book.SPARK.tiers[key] = v; });
    for (const key of ['essentials', 'growth', 'authority']) take(`SPARK Leads ${key}`, book.SPARK.leads[key], pairOf(sp.leads?.[key]), (v) => { book.SPARK.leads[key] = v; });
  }
  return { book, notes };
}

/**
 * Read the catalog and make the book. Never throws: an endpoint that fails is left out (its prices stay the book's).
 * Returns { book, notes, read: [endpoint names read], source: words for the SPARK calculator's "where from" field }.
 */
export async function readCatalogPrices({ oliverApi = CATALOG_APIS.oliver, arionApi = CATALOG_APIS.arion, fetchImpl = fetch, base = PRICE_BOOK, today = new Date() } = {}) {
  const get = async (url) => {
    try {
      const r = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  };
  const o = String(oliverApi).replace(/\/+$/, '');
  const a = String(arionApi).replace(/\/+$/, '');
  const [spark, oliver, stella, hestia, arion] = await Promise.all([
    get(`${o}/signup/catalog?product=spark&billing=monthly`),
    get(`${o}/signup/catalog?product=oliver&billing=monthly`),
    get(`${o}/signup/catalog?product=stella&billing=monthly`),
    get(`${o}/signup/catalog?product=forge_hestia&billing=monthly`),
    get(`${a}/onboarding/checkout/catalog?product=arion`),
  ]);
  const answers = { spark, oliver, stella, hestia, arion };
  const read = Object.entries(answers).filter(([, v]) => v).map(([k]) => k);
  const { book, notes } = bookFromCatalogs(answers, base);
  const day = today.toISOString().slice(0, 10);
  const source = read.length ? `IDA sign-up catalog, read ${day} (${read.join(', ')})` : `Approved prices (the sign-up catalog could not be read on ${day})`;
  return { book, notes, read, source };
}
