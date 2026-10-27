// lib/contentPlan/siteTerms.js - a planned post's categories and tags, matched
// to the ones the website already has (26 Oct 2026).
//
// The plugin files a post under categories and tags BY NAME and makes any name
// it cannot find. An owner's document names them its own way ("194 SEO and
// Digital Presence", "201 arion", "seo-intelligence-series") while the website
// calls them "SEO & Digital Presence", "ARION", "SEO Intelligence Series", so
// sending the document's words would have filled IA's site with look-alike
// duplicates. Each planned term is matched to an existing one: by the id
// written in front, by its address (slug), or by its name ignoring case,
// punctuation and "&" vs "and". The website's own name is what is sent. A term
// that matches nothing is LEFT OFF and named in the warning; nothing is ever
// created from a plan.
//
// The site's terms come from its public WordPress listing (no token), cached
// an hour per site. A listing that cannot be read means no categories or tags
// are sent (the post still goes out, with the reason in the warning).

const CACHE_MS = 60 * 60 * 1000;
const cache = new Map();

const ENTITIES = { '&amp;': '&', '&#038;': '&', '&quot;': '"', '&#039;': "'", '&#8217;': "'", '&apos;': "'", '&lt;': '<', '&gt;': '>' };
/** The name as a person reads it (WordPress answers "SEO &amp; Digital Presence"). PURE. */
export function decodeName(s) {
  return String(s || '').replace(/&(amp|#038|quot|#039|#8217|apos|lt|gt);/g, (m) => ENTITIES[m] || m).trim();
}

/** A name or slug reduced for comparing: case, punctuation and "&"/"and" ignored. PURE. */
export function normTerm(s) {
  return decodeName(s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '');
}

/** The id an owner wrote in front of a term ("194 SEO ..."), and the words after it. PURE. */
export function splitId(raw) {
  const s = String(raw || '').trim();
  const m = /^#?(\d{1,6})\s*[-:.)]?\s+(.+)$/.exec(s);
  return m ? { id: Number(m[1]), words: m[2].trim() } : { id: null, words: s };
}

/**
 * Match planned terms to the site's own. PURE.
 * @param {string[]} raws   as the plan holds them
 * @param {{id:number,name:string,slug:string}[]} terms  the site's
 * @returns {{ names: string[], missing: string[] }} the site's names, and the ones left off
 */
export function matchTerms(raws, terms) {
  const names = [];
  const missing = [];
  const list = Array.isArray(terms) ? terms : [];
  for (const raw of Array.isArray(raws) ? raws : []) {
    const { id, words } = splitId(raw);
    if (!words) continue;
    const n = normTerm(words);
    const hit = (id != null && list.find((t) => Number(t.id) === id))
      || list.find((t) => normTerm(t.slug) === n)
      || list.find((t) => normTerm(t.name) === n);
    if (hit) {
      const name = decodeName(hit.name);
      if (!names.includes(name)) names.push(name);
    } else {
      missing.push(String(raw).trim());
    }
  }
  return { names, missing };
}

async function listAll(base, kind, fetchImpl) {
  const out = [];
  for (let page = 1; page <= 10; page += 1) {
    const res = await fetchImpl(`${base}/wp-json/wp/v2/${kind}?per_page=100&page=${page}&_fields=id,name,slug`, {
      headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 400 && page > 1) break; // past the last page
    if (!res.ok) throw new Error(`${kind} listing answered ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows)) throw new Error(`${kind} listing was not a list`);
    out.push(...rows.map((r) => ({ id: Number(r.id), name: String(r.name || ''), slug: String(r.slug || '') })));
    if (rows.length < 100) break;
  }
  return out;
}

/**
 * The website's categories and tags, or null when they cannot be read.
 * @param {{ domain?: string }} site  an arion.site row
 */
export async function siteTermsFor(site, { fetchImpl = fetch, now = Date.now() } = {}) {
  const domain = String(site?.domain || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!domain) return null;
  const hit = cache.get(domain);
  if (hit && now - hit.at < CACHE_MS) return hit.terms;
  try {
    const base = `https://${domain}`;
    const terms = { categories: await listAll(base, 'categories', fetchImpl), tags: await listAll(base, 'tags', fetchImpl) };
    cache.set(domain, { at: now, terms });
    return terms;
  } catch (err) {
    console.warn(`[siteTerms] ${domain}: could not read the website's categories and tags: ${err.message}`);
    return null;
  }
}

export function _clearSiteTermsCache() { cache.clear(); }

export default { decodeName, normTerm, splitId, matchTerms, siteTermsFor };
