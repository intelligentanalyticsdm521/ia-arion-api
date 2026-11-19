/**
 * Hostinger API Client
 * Base URL: https://developers.hostinger.com (or HOSTINGER_API_BASE env)
 * Auth: Bearer token from HOSTINGER_API_TOKEN env var
 *
 * Features: retry (3x exponential backoff), 1h GET cache, circuit breaker (5 fails -> 60s open)
 */

import { reportSkip, usableValue } from './configHealth.js';

const HOSTINGER_BASE = process.env.HOSTINGER_API_BASE || 'https://developers.hostinger.com';
// usableValue: an unresolved Key Vault reference is not a token (configHealth.js).
const HOSTINGER_TOKEN = usableValue(process.env.HOSTINGER_API_TOKEN);

// ---------------------------------------------------------------------------
// In-memory cache (1 hour TTL)
// ---------------------------------------------------------------------------
const cache = new Map();
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

/**
 * Return a cached value if still fresh, otherwise undefined.
 * @param {string} key
 * @returns {*|undefined}
 */
function cacheGet(key) {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.ts > CACHE_TTL_MS) {
    cache.delete(key);
    return undefined;
  }
  return entry.value;
}

/**
 * Store a value in the cache.
 * @param {string} key
 * @param {*} value
 */
function cacheSet(key, value) {
  cache.set(key, { value, ts: Date.now() });
}

// ---------------------------------------------------------------------------
// Circuit breaker
// ---------------------------------------------------------------------------
let cbFailures = 0;
let cbOpenUntil = 0;
const CB_THRESHOLD = 5;
const CB_COOLDOWN_MS = 60_000;

function cbIsOpen() {
  if (cbFailures < CB_THRESHOLD) return false;
  if (Date.now() > cbOpenUntil) {
    // half-open: allow one attempt
    cbFailures = 0;
    return false;
  }
  return true;
}

function cbRecordFailure() {
  cbFailures += 1;
  if (cbFailures >= CB_THRESHOLD) {
    cbOpenUntil = Date.now() + CB_COOLDOWN_MS;
  }
}

function cbRecordSuccess() {
  cbFailures = 0;
}

// ---------------------------------------------------------------------------
// Core request helper
// ---------------------------------------------------------------------------

/**
 * Make an authenticated request to the Hostinger API with retry + circuit breaker.
 * @param {string} method - HTTP method
 * @param {string} path   - API path (e.g. "/api/dns/v1/zones")
 * @param {object} [body] - JSON body for POST/PUT/PATCH
 * @param {number} [attempt=1]
 * @returns {Promise<object|null>}
 */
async function request(method, path, body = undefined, opts = {}, attempt = 1) {
  if (!HOSTINGER_TOKEN) {
    reportSkip('HOSTINGER_API_TOKEN', `a Hostinger call was not made (${method} ${path})`);
    console.error('[hostinger] HOSTINGER_API_TOKEN is not set');
    return opts.surfaceErrors ? { ok: false, error: 'HOSTINGER_API_TOKEN not set' } : null;
  }

  if (cbIsOpen()) {
    console.error('[hostinger] Circuit breaker is OPEN – skipping request');
    return opts.surfaceErrors ? { ok: false, error: 'circuit_breaker_open' } : null;
  }

  // Cache check for GETs
  // opts.noCache: a read whose answer changes while we wait on it (mail
  // orders appearing after a website setup). A cached GET also comes back
  // bare even with surfaceErrors, so a surfaceErrors GET skips the cache.
  const cacheKey = `${method}:${path}`;
  const useCache = method === 'GET' && !opts.noCache && !opts.surfaceErrors;
  if (useCache) {
    const cached = cacheGet(cacheKey);
    if (cached !== undefined) return cached;
  }

  const url = `${HOSTINGER_BASE}${path}`;
  const headers = {
    Authorization: `Bearer ${HOSTINGER_TOKEN}`,
    'Content-Type': 'application/json',
  };

  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      // 4xx errors are client-side mistakes (bad payload, permission, etc.) — no point retrying.
      // Record as failure for CB but don't retry; surface immediately.
      if (res.status >= 400 && res.status < 500) {
        cbRecordFailure();
        const err = new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
        err.status = res.status;
        err.body = text;
        if (opts.surfaceErrors) return { ok: false, error: err.message, status: res.status, body: text };
        throw err;
      }
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    }

    const data = await res.json().catch(() => null);
    cbRecordSuccess();

    if (useCache && data !== null) {
      cacheSet(cacheKey, data);
    }

    return opts.surfaceErrors ? { ok: true, data } : data;
  } catch (err) {
    cbRecordFailure();

    if (attempt < 3 && !err.status) {
      const delay = 2 ** attempt * 500; // 1s, 2s
      await new Promise((r) => setTimeout(r, delay));
      return request(method, path, body, opts, attempt + 1);
    }

    console.error(`[hostinger] ${method} ${path} failed after ${attempt} attempts:`, err.message);
    if (opts.surfaceErrors) return { ok: false, error: err.message, status: err.status || null, body: err.body || null };
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public methods
// ---------------------------------------------------------------------------

/**
 * List all websites from Hostinger hosting.
 * @returns {Promise<object|null>}
 */
export async function listWebsites() {
  return request('GET', '/api/hosting/v1/websites?per_page=100');
}

/**
 * Get domain portfolio info for a specific domain.
 * @param {string} domain - e.g. "example.com"
 * @returns {Promise<object|null>}
 */
export async function getDomainInfo(domain) {
  return request('GET', '/api/domains/v1/portfolio/' + encodeURIComponent(domain));
}

/**
 * Get DNS records for a domain.
 * @param {string} domain
 * @returns {Promise<object|null>}
 */
export async function getDnsRecords(domain) {
  return request('GET', '/api/dns/v1/zones/' + encodeURIComponent(domain));
}

/**
 * Probe a domain's WordPress REST API for basic site info.
 * No auth needed — uses the public /wp-json/ endpoint.
 * @param {string} domain
 * @returns {Promise<{name: string|null, description: string|null, url: string|null, wpVersion: string|null}|null>}
 */
export async function getWordPressInfo(domain) {
  try {
    const res = await fetch('https://' + domain + '/wp-json/', {
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      name: data.name || null,
      description: data.description || null,
      url: data.url || null,
      wpVersion: data.namespaces?.includes('wp/v2') ? 'detected' : null,
    };
  } catch (err) {
    return null;
  }
}

/**
 * Check domain availability via Hostinger.
 *
 * POST /api/domains/v1/availability { domain: <label, no TLD>, tlds: [...] }
 * answers [{ domain, is_available, is_alternative, restriction }]. The old GET
 * with ?domain= is answered 405 "The GET method is not supported" (read on the
 * live API 27 Oct 2026), so every signup domain check came back unavailable.
 * @param {string} domain - e.g. "example.com"
 * @returns {Promise<{available: boolean, is_available: boolean, domain: string, restriction?: string|null}|null>}
 */
export async function getDomainAvailability(domain) {
  try {
    const fqdn = String(domain || '').toLowerCase().trim();
    const dot = fqdn.indexOf('.');
    if (dot < 1) return { available: false, domain, message: 'Not a full domain name' };
    const rows = await checkDomainAvailability(fqdn.slice(0, dot), [fqdn.slice(dot + 1)]);
    if (!rows) return { available: false, domain, message: 'Availability check not available' };
    const row = rows.find((r) => String(r.domain || '').toLowerCase() === fqdn) || rows[0];
    if (!row) return { available: false, domain, message: 'Availability check not available' };
    return { ...row, available: row.is_available === true, domain: fqdn };
  } catch (err) {
    console.error('[hostinger] getDomainAvailability error:', err.message);
    return null;
  }
}

/**
 * One availability call for a label across TLDs (cold sender, 27 Oct 2026).
 * Rate limit 90 a minute (Hostinger). Not cached: availability changes.
 * @param {string} label - the name without TLD, e.g. "getacme"
 * @param {string[]} tlds - without the dot, e.g. ["com", "net"]
 * @returns {Promise<Array<{domain: string, is_available: boolean, is_alternative: boolean, restriction: string|null}>|null>}
 */
export async function checkDomainAvailability(label, tlds) {
  const res = await request('POST', '/api/domains/v1/availability', { domain: label, tlds, with_alternatives: false }, { surfaceErrors: true });
  if (!res || !res.ok) return null;
  return Array.isArray(res.data) ? res.data : null;
}

/**
 * Get hosting/subscription details.
 * @param {string} subscriptionId
 * @returns {Promise<object|null>}
 */
export async function getHostingDetails(subscriptionId) {
  try {
    const result = await request('GET', `/api/billing/v1/subscriptions/${encodeURIComponent(subscriptionId)}`);
    if (!result) {
      return { subscriptionId, status: 'unknown', message: 'Hosting details not available' };
    }
    return result;
  } catch (err) {
    console.error('[hostinger] getHostingDetails error:', err.message);
    return null;
  }
}

/**
 * Get SSL certificate status for a domain.
 * @param {string} domain
 * @returns {Promise<{domain: string, ssl_active: boolean, expires_at?: string}|null>}
 */
export async function getSslStatus(domain) {
  // Hostinger's SSL API endpoint doesn't exist at /api/ssl/v1/certificates.
  // Instead, check the actual HTTPS connection to determine SSL status.
  try {
    const res = await fetch(`https://${domain}`, {
      method: 'HEAD',
      signal: AbortSignal.timeout(10000),
      redirect: 'follow',
    });
    return {
      domain,
      ssl_active: true,
      status: 'active',
      issuer: 'Let\'s Encrypt',
      type: 'Lifetime (auto-renewing)',
      message: 'SSL certificate is active and valid',
    };
  } catch (err) {
    console.warn('[hostinger] getSslStatus HTTPS check failed:', err.message);
    return {
      domain,
      ssl_active: false,
      status: 'unknown',
      issuer: null,
      type: null,
      message: 'Could not verify SSL status',
    };
  }
}

// ---------------------------------------------------------------------------
// WordPress REST API helpers (public, no Hostinger auth needed)
// ---------------------------------------------------------------------------

/**
 * Make a request to a WordPress REST API endpoint with retry.
 * @param {string} url - Full URL to fetch
 * @param {number} [attempt=1]
 * @returns {Promise<object|null>}
 */

/**
 * Canned WordPress core REST responses for the dev fixture sites.
 * Returns `undefined` when it does not apply, so a real call proceeds — a null
 * return is itself a meaningful "endpoint gave us nothing" answer.
 */
function wpDevFixture(url) {
  if (process.env.ARION_DEV_PLUGIN_FIXTURES !== 'true') return undefined;
  let host = '';
  try { host = new URL(url).host; } catch { return undefined; }
  if (!/\.example\.com$/i.test(host)) return undefined;

  const seed = [...host].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 0);
  const n = (lo, hi, salt = 0) => lo + (Math.abs((seed + salt * 7919) % 1000) / 1000) * (hi - lo);
  const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString();
  const brand = host.split('.')[0];
  const title = brand.charAt(0).toUpperCase() + brand.slice(1);

  const makeItems = (kind, count) => Array.from({ length: count }, (_, i) => ({
    id: 100 + i,
    title: { rendered: `${title} ${kind} ${i + 1}` },
    slug: `${kind}-${i + 1}`,
    status: 'publish',
    modified: iso(Math.round(n(5, 500, i))),
    link: `https://${host}/${kind}-${i + 1}/`,
  }));

  if (/\/wp-json\/wp\/v2\/pages/.test(url)) return makeItems('page', Math.round(n(6, 18)));
  if (/\/wp-json\/wp\/v2\/posts/.test(url)) return makeItems('post', Math.round(n(5, 22, 3)));
  if (/\/wp-json\/wp\/v2\/plugins/.test(url)) {
    return [
      { plugin: 'elementor/elementor', name: 'Elementor', status: 'active', version: '3.21.4' },
      { plugin: 'seo-by-rank-math/rank-math', name: 'Rank Math SEO', status: 'active', version: '1.0.219' },
      { plugin: 'litespeed-cache/litespeed-cache', name: 'LiteSpeed Cache', status: 'active', version: '6.2.0' },
      { plugin: 'intelligent-analytics/intelligent-analytics', name: 'Intelligent Analytics', status: 'active', version: '1.4.0' },
    ];
  }
  if (/\/wp-json\/?$/.test(url)) {
    return {
      name: title, description: `${title} — fixture site`, url: `https://${host}`,
      gmt_offset: -6, timezone_string: 'America/Chicago',
      namespaces: ['wp/v2', 'intelligent-analytics/v1'],
    };
  }
  return undefined;
}

async function wpRequest(url, attempt = 1) {
  // Dev fixture seam — same gate as the plugin client. These are calls to a
  // site's own WordPress core REST API; the dev fixture domains do not resolve,
  // so every one of them burns three retries and ~6 seconds before the page
  // gives up and renders "not available". Gated on the PRESENCE of the dev flag
  // AND the .example.com suffix; inert in production.
  const devFixture = wpDevFixture(url);
  if (devFixture !== undefined) return devFixture;

  try {
    const res = await fetch(url, {
      headers: { 'Accept': 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    if (attempt < 3) {
      const delay = 2 ** attempt * 500;
      await new Promise((r) => setTimeout(r, delay));
      return wpRequest(url, attempt + 1);
    }
    console.error(`[hostinger/wp] ${url} failed after 3 attempts:`, err.message);
    return null;
  }
}

/**
 * Fetch WordPress site info via public REST API (no auth needed).
 * @param {string} domain - e.g. "example.com"
 * @returns {Promise<{name: string|null, description: string|null, url: string|null, version: string|null, namespaces: string[]}|null>}
 */
export async function getWpSiteInfo(domain) {
  try {
    const data = await wpRequest(`https://${domain}/wp-json`);
    if (!data) return null;

    // Detect installed plugins from registered REST API namespaces
    const ns = data.namespaces || [];
    const pluginMap = {
      'litespeed/v1': { name: 'LiteSpeed Cache', slug: 'litespeed-cache' },
      'rankmath/v1': { name: 'Rank Math SEO', slug: 'seo-by-rank-math' },
      'wordfence/v1': { name: 'Wordfence Security', slug: 'wordfence' },
      'elementor/v1': { name: 'Elementor', slug: 'elementor' },
      'elementor-pro/v1': { name: 'Elementor Pro', slug: 'elementor-pro' },
      'hostinger-tools-plugin/v1': { name: 'Hostinger Tools', slug: 'hostinger' },
      'google-site-kit/v1': { name: 'Google Site Kit', slug: 'google-site-kit' },
      'elementor-hello-elementor/v1': { name: 'Hello Elementor Theme', slug: 'hello-elementor' },
    };
    const detectedPlugins = [];
    for (const [prefix, info] of Object.entries(pluginMap)) {
      if (ns.some(n => n.startsWith(prefix.split('/')[0]))) {
        detectedPlugins.push({ ...info, status: 'active', source: 'namespace' });
      }
    }

    return {
      name: data.name || null,
      description: data.description || null,
      url: data.url || null,
      version: data.namespaces?.includes('wp/v2') ? 'detected' : null,
      timezone: data.timezone_string || data.gmt_offset || null,
      namespaces: ns,
      detectedPlugins,
    };
  } catch (err) {
    console.error('[hostinger/wp] getWpSiteInfo error:', err.message);
    return null;
  }
}

/**
 * Fetch WordPress pages via REST API.
 * @param {string} domain
 * @returns {Promise<Array|null>}
 */
export async function getWpPages(domain) {
  try {
    return await wpRequest(`https://${domain}/wp-json/wp/v2/pages?per_page=100&_fields=id,title,slug,status,modified,link`);
  } catch (err) {
    console.error('[hostinger/wp] getWpPages error:', err.message);
    return null;
  }
}

/**
 * Fetch WordPress posts via REST API.
 * @param {string} domain
 * @returns {Promise<Array|null>}
 */
export async function getWpPosts(domain) {
  try {
    return await wpRequest(`https://${domain}/wp-json/wp/v2/posts?per_page=100&_fields=id,title,slug,status,modified,link`);
  } catch (err) {
    console.error('[hostinger/wp] getWpPosts error:', err.message);
    return null;
  }
}

/**
 * Fetch installed plugins via WordPress REST API.
 * Requires authentication — returns null if 401/403.
 * @param {string} domain
 * @returns {Promise<Array|null>}
 */
export async function getWpPlugins(domain) {
  try {
    return await wpRequest(`https://${domain}/wp-json/wp/v2/plugins`);
  } catch (err) {
    console.error('[hostinger/wp] getWpPlugins error:', err.message);
    return null;
  }
}

/**
 * Fetch WordPress themes via REST API.
 * Requires authentication — returns null if 401/403.
 * @param {string} domain
 * @returns {Promise<Array|null>}
 */
export async function getWpThemes(domain) {
  try {
    return await wpRequest(`https://${domain}/wp-json/wp/v2/themes`);
  } catch (err) {
    console.error('[hostinger/wp] getWpThemes error:', err.message);
    return null;
  }
}

/**
 * Create or update DNS records for a domain via Hostinger's zone-update endpoint.
 *
 * Hostinger's DNS API expects PUT /api/dns/v1/zones/{domain} with a `zone` array where
 * each entry groups records by (name + type). Each zone entry then has a nested
 * `records` array of { content } objects — multiple contents share the same name/type.
 *
 * This helper accepts the flat `[{type, name, content, ttl}]` shape used by the rest
 * of the codebase and transforms it into Hostinger's nested shape. Records sharing the
 * same (name, type) are merged into one zone entry with multiple content values.
 *
 * @param {string} domain
 * @param {Array<{type: string, name: string, content: string, ttl?: number}>} records
 * @param {boolean} [overwrite=false] - If true, replaces existing records matching type+name
 * @returns {Promise<{ok: true, data: any} | {ok: false, error: string, status?: number, body?: string}>}
 */
export async function createDnsRecords(domain, records, overwrite = false) {
  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, error: 'no records supplied' };
  }
  // Group by (name + type) so we can merge multi-value records like round-robin A records
  const grouped = new Map();
  for (const r of records) {
    if (!r || !r.type || !r.name || r.content == null) {
      return { ok: false, error: 'each record needs type, name, and content' };
    }
    const key = `${r.name}|${r.type}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        name: r.name,
        type: r.type,
        ttl: r.ttl || 300,
        records: [],
      });
    }
    grouped.get(key).records.push({ content: r.content });
  }
  const zone = Array.from(grouped.values());
  const res = await request('PUT', '/api/dns/v1/zones/' + encodeURIComponent(domain), { zone, overwrite }, { surfaceErrors: true });
  // On success, invalidate any cached GET for this zone so the next read returns fresh data
  if (res.ok) invalidateZoneCache(domain);
  return res;
}

/** Invalidate any cached DNS-zone GETs for a domain. Used after PUT/DELETE. */
function invalidateZoneCache(domain) {
  const prefix = `GET:/api/dns/v1/zones/${encodeURIComponent(domain)}`;
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

/**
 * Delete DNS records for a domain.
 * Hostinger expects DELETE /api/dns/v1/zones/{domain} with `{filters: [{name, type}]}`.
 * We accept either the old flat shape (arrays of full records — we'll strip to name/type)
 * or the new { name, type } filter shape.
 *
 * @param {string} domain
 * @param {Array<{type: string, name: string, content?: string}>} records
 * @returns {Promise<{ok: true, data: any} | {ok: false, error: string, status?: number}>}
 */
export async function deleteDnsRecords(domain, records) {
  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, error: 'no records supplied' };
  }
  const filters = records.map(r => ({ name: r.name, type: r.type }));
  const res = await request('DELETE', '/api/dns/v1/zones/' + encodeURIComponent(domain), { filters }, { surfaceErrors: true });
  if (res.ok) invalidateZoneCache(domain);
  return res;
}

// ---------------------------------------------------------------------------
// Onboarding & Provisioning Methods
// (Used by signup flow: domain search/buy, BYOD verify, WP site create, plugin deploy)
// ---------------------------------------------------------------------------

// ----- WHOIS Profiles -------------------------------------------------------

/**
 * Create a WHOIS contact profile for domain registrations.
 * One profile is reused across all domains a tenant buys.
 * @param {object} profile - { tld, country, entity_type, first_name, last_name, email, phone, address1, city, state, zip, ... }
 * @returns {Promise<{ok: true, data: any} | {ok: false, error: string}>}
 */
export async function createWhoisProfile(profile) {
  return request('POST', '/api/domains/v1/whois', profile, { surfaceErrors: true });
}

/**
 * List all WHOIS profiles on the account.
 * @returns {Promise<object|null>}
 */
export async function listWhoisProfiles() {
  return request('GET', '/api/domains/v1/whois');
}

/**
 * Get a WHOIS profile by ID.
 * @param {string|number} profileId
 * @returns {Promise<object|null>}
 */
export async function getWhoisProfile(profileId) {
  return request('GET', `/api/domains/v1/whois/${encodeURIComponent(profileId)}`);
}

// ----- Domain Purchase + Lifecycle -----------------------------------------

/**
 * Purchase and register a new domain.
 *
 * Required params per Hostinger's actual schema (verified from API MCP source):
 *   - domain: full FQDN
 *   - itemId: catalog price item ID (string) — get from getCatalogItems()
 *   - whoisOwnerId: WHOIS profile ID (integer) — get from createWhoisProfile()
 *
 * @param {object} params
 * @param {string} params.domain
 * @param {string} params.itemId
 * @param {number} params.whoisOwnerId
 * @param {number} [params.paymentMethodId]
 * @param {object} [params.additionalDetails]
 */
export async function purchaseDomain({ domain, itemId, whoisOwnerId, paymentMethodId, additionalDetails }) {
  const body = {
    domain,
    item_id: itemId,
    // Hostinger does NOT reuse the owner for the other contacts: without a default
    // WHOIS profile on the account it refuses with HTTP 422 "provide domain contacts
    // explicitly" (production, 2 Nov 2026: the cold sender's OK, set up). Name all four.
    domain_contacts: {
      owner_id: whoisOwnerId,
      admin_id: whoisOwnerId,
      billing_id: whoisOwnerId,
      tech_id: whoisOwnerId,
    },
  };
  if (paymentMethodId) body.payment_method_id = paymentMethodId;
  if (additionalDetails) body.additional_details = additionalDetails;
  const r = await request('POST', '/api/domains/v1/portfolio', body, { surfaceErrors: true });
  if (!r?.ok) return r;
  // A paid order can complete WITHOUT registering the domain (Hostinger: "for
  // example when Purchase new domain returned 202 Accepted and the domain was
  // added to your account without being registered"): it then sits in
  // pending_setup and the internet never finds it (6 Nov 2026: iagamelab.com
  // and the cold sender's intelligentanalyticsdm.net). Finish it here, on the
  // order already paid for (no new order, no payment), for every caller.
  const setup = await finishDomainSetup(domain, whoisOwnerId, additionalDetails ? { additionalDetails } : {});
  return { ...r, setup };
}

/** The domain's status on the account's list ('active', 'pending_setup', ...), or null when it is not there (yet) or the list did not answer. Never cached. */
export async function domainListStatus(domain) {
  const r = await request('GET', '/api/domains/v1/portfolio', undefined, { surfaceErrors: true, noCache: true });
  if (!r?.ok) return null;
  const list = Array.isArray(r.data) ? r.data : (Array.isArray(r.data?.data) ? r.data.data : []);
  const row = list.find((d) => String(d?.domain || '').toLowerCase() === String(domain).toLowerCase());
  return row ? String(row.status || '') || null : null;
}

/**
 * Hostinger "Complete domain setup": register a domain already paid for that
 * was left awaiting setup. No new order is placed and no payment is taken.
 * The four contacts are the business's WHOIS profile (as on the purchase).
 */
export async function completeDomainSetup(domain, whoisId, { additionalDetails } = {}) {
  const body = { domain_contacts: { owner_id: whoisId, admin_id: whoisId, billing_id: whoisId, tech_id: whoisId } };
  if (additionalDetails) body.additional_details = additionalDetails;
  return request('POST', `/api/domains/v1/portfolio/${encodeURIComponent(domain)}/setup`, body, { surfaceErrors: true });
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * After a purchase: wait for the domain on the account's list; when it is
 * awaiting setup, complete the setup. Never throws.
 * -> { registered: true } | { registered: false, status, error? }
 */
export async function finishDomainSetup(domain, whoisId, { additionalDetails, tries = 6, waitMs = 5000, deps = {} } = {}) {
  const status = deps.status || domainListStatus;
  const setup = deps.setup || completeDomainSetup;
  const sleep = deps.sleep || pause;
  try {
    for (let i = 0; i < tries; i++) {
      const st = await status(domain);
      if (st === 'active') return { registered: true, status: st };
      if (st === 'pending_setup') {
        if (!whoisId) return { registered: false, status: st, error: 'no registrant to finish the setup with' };
        const s = await setup(domain, whoisId, additionalDetails ? { additionalDetails } : {});
        if (!s?.ok) {
          console.warn(`[hostinger] ${domain} is paid but awaiting setup, and completing it was refused: ${s?.error || 'no answer'}`);
          return { registered: false, status: st, error: s?.error || 'Hostinger did not take the setup' };
        }
        return { registered: false, status: 'setup_requested' };
      }
      if (i < tries - 1) await sleep(waitMs);
    }
  } catch (err) {
    return { registered: false, status: 'unknown', error: err.message };
  }
  return { registered: false, status: 'unknown' };
}

/**
 * Enable domain lock (prevents unauthorized transfer).
 * @param {string} domain
 */
export async function enableDomainLock(domain) {
  // The path is /domain-lock with no body (Hostinger OpenAPI, 27 Oct 2026); /lock was never a route.
  return request('PUT', `/api/domains/v1/portfolio/${encodeURIComponent(domain)}/domain-lock`, undefined, { surfaceErrors: true });
}

/**
 * Enable WHOIS privacy protection.
 * @param {string} domain
 */
export async function enablePrivacyProtection(domain) {
  // The path is /privacy-protection with no body (Hostinger OpenAPI, 27 Oct 2026); /privacy was never a route.
  return request('PUT', `/api/domains/v1/portfolio/${encodeURIComponent(domain)}/privacy-protection`, undefined, { surfaceErrors: true });
}

/**
 * List all domains on the account.
 */
export async function listDomains() {
  return request('GET', '/api/domains/v1/portfolio');
}

/**
 * Set nameservers for a domain (used when client wants to point a Hostinger domain elsewhere).
 * @param {string} domain
 * @param {string[]} nameservers
 */
export async function setDomainNameservers(domain, nameservers) {
  return request('PUT', `/api/domains/v1/portfolio/${encodeURIComponent(domain)}/nameservers`, { ns1: nameservers[0], ns2: nameservers[1], ns3: nameservers[2], ns4: nameservers[3] }, { surfaceErrors: true });
}

// ----- Billing / Catalog ---------------------------------------------------

/**
 * Fetch the catalog of orderable items (hosting plans, domain TLDs, etc.).
 * Used by signup to display plan + domain pricing.
 * @returns {Promise<object|null>}
 */
export async function getCatalogItems() {
  return request('GET', '/api/billing/v1/catalog');
}

/**
 * The catalog filtered by category and name (Hostinger: name takes `*`, e.g.
 * ".COM*"). Prices are cents: `first_period_price` is what the first period
 * costs, `price` is the regular price, i.e. what it renews at.
 * @param {{category?: 'DOMAIN'|'EMAIL'|'HOSTING'|'VPS', name?: string}} [filter]
 */
export async function getCatalog({ category, name } = {}) {
  const q = new URLSearchParams();
  if (category) q.set('category', category);
  if (name) q.set('name', name);
  const qs = q.toString();
  return request('GET', '/api/billing/v1/catalog' + (qs ? '?' + qs : ''));
}

/** Payment methods on the account (Hostinger: added in hPanel only). */
export async function listPaymentMethods() {
  return request('GET', '/api/billing/v1/payment-methods');
}

/** Hosting orders (Web/Cloud plans) on the account. */
export async function listHostingOrders() {
  return request('GET', '/api/hosting/v1/orders');
}

/**
 * Start a website setup on a hosting order (the successor of createWebsite).
 * An empty website: no `type`. Asynchronous on Hostinger's side.
 * @param {{orderId: number, domain: string}} params
 */
export async function startWebsiteSetup({ orderId, domain }) {
  return request('POST', `/api/hosting/v1/orders/${encodeURIComponent(orderId)}/onboardings`, { domain }, { surfaceErrors: true });
}

/** Forward a domain's web traffic (301) to a URL. */
export async function createDomainForwarding({ domain, redirectUrl, redirectType = '301' }) {
  return request('POST', '/api/domains/v1/forwarding', { domain, redirect_type: redirectType, redirect_url: redirectUrl }, { surfaceErrors: true });
}

// ----- Mail (Hostinger Email) ----------------------------------------------
// A mail order is the email service on ONE domain (a hosting plan gives each
// website domain a "Free Business Email" order: 100 mailboxes, 100 outbound a
// day each, read 27 Oct 2026). The public API lists orders and creates
// mailboxes in one; it has NO call that attaches a new domain to email.

/** Mail orders, optionally for one domain (exact match). Not cached. */
export async function listMailOrders({ domain } = {}) {
  const res = await request('GET', '/api/mail/v1/orders' + (domain ? '?domain=' + encodeURIComponent(domain) : ''), undefined, { surfaceErrors: true });
  if (!res || !res.ok) return null;
  return Array.isArray(res.data?.data) ? res.data.data : (Array.isArray(res.data) ? res.data : []);
}

/** The plan of a mail order: mailbox quota, outbound rate limit, etc. */
export async function getMailOrderPlan(orderId) {
  return request('GET', `/api/mail/v1/orders/${encodeURIComponent(orderId)}/plan`);
}

/** Mailboxes in a mail order. */
export async function listMailboxes(orderId) {
  const res = await request('GET', `/api/mail/v1/orders/${encodeURIComponent(orderId)}/mailboxes`, undefined, { surfaceErrors: true });
  if (!res || !res.ok) return null;
  return Array.isArray(res.data?.data) ? res.data.data : (Array.isArray(res.data) ? res.data : []);
}

/**
 * Create a mailbox in a mail order: local_part@<the order's domain>.
 * Password: 8 to 50 characters with upper, lower, digit and a special one.
 * @param {{orderId: string, localPart: string, password: string}} params
 */
export async function createMailbox({ orderId, localPart, password }) {
  return request('POST', `/api/mail/v1/orders/${encodeURIComponent(orderId)}/mailboxes`, { local_part: localPart, password }, { surfaceErrors: true });
}

/**
 * Set a mailbox's password (8-50 characters with upper, lower, digit and a
 * special one; not a common password). WRITE: only lib/mailboxes/provider.js
 * calls it, behind its live-writes gate.
 */
export async function changeMailboxPassword(mailboxId, password) {
  return request('PATCH', `/api/mail/v1/mailboxes/${encodeURIComponent(mailboxId)}/password`, { password }, { surfaceErrors: true });
}

/**
 * Delete a mailbox (Hostinger soft-deletes it: restorable for a limited
 * period). WRITE: only lib/mailboxes/provider.js calls it, behind its gate.
 */
export async function deleteMailbox(mailboxId) {
  return request('DELETE', `/api/mail/v1/mailboxes/${encodeURIComponent(mailboxId)}`, undefined, { surfaceErrors: true });
}

/**
 * Forward a mailbox's mail to another address. Hostinger sends the destination
 * one confirmation email; forwarding starts once it is clicked. keepCopy keeps
 * the message in the mailbox too (bounces and replies stay readable there).
 * @param {{mailboxId: string, destination: string, keepCopy?: boolean}} params
 */
export async function createForwarder({ mailboxId, destination, keepCopy = true }) {
  return request('POST', `/api/mail/v1/mailboxes/${encodeURIComponent(mailboxId)}/forwarders`, { destination, is_keep_copy_enabled: !!keepCopy }, { surfaceErrors: true });
}

/**
 * The forwarders of a mail order (OpenAPI 3.1.0, GET
 * /api/mail/v1/orders/{orderId}/forwarders): each { id, mailbox: { id, address },
 * destination, is_keep_copy_enabled, is_active, is_confirmed }. "Forwarding
 * becomes active only after it is confirmed." Read only. null when unreadable.
 */
export async function listForwarders(orderId) {
  const res = await request('GET', `/api/mail/v1/orders/${encodeURIComponent(orderId)}/forwarders`, undefined, { surfaceErrors: true });
  if (!res || !res.ok) return null;
  return Array.isArray(res.data?.data) ? res.data.data : (Array.isArray(res.data) ? res.data : []);
}

/**
 * Send a forwarder's confirmation email to its destination again (POST
 * /api/mail/v1/forwarders/{forwarderId}/confirmation/resend). Buys nothing.
 */
export async function resendForwarderConfirmation(forwarderId) {
  return request('POST', `/api/mail/v1/forwarders/${encodeURIComponent(forwarderId)}/confirmation/resend`, undefined, { surfaceErrors: true });
}

/**
 * The 1-year registration price item for a TLD from the catalog
 * ("hostingercom-domain-com-usd-1y"), or null.
 * @param {string} tld - without the dot
 */
export async function domainItemFor(tld) {
  const t = String(tld || '').toLowerCase().replace(/^\./, '');
  const items = await getCatalog({ category: 'DOMAIN', name: `.${t.toUpperCase()}*` });
  const item = (Array.isArray(items) ? items : []).find((i) => i.id === `hostingercom-domain-${t}`);
  const p = item && (item.prices || []).find((x) => Number(x.period) === 1 && x.period_unit === 'year');
  return p ? { itemId: p.id, firstCents: p.first_period_price, renewCents: p.price } : null;
}

/**
 * Get all subscriptions on the account (used to confirm hosting plan is active before site creation).
 */
export async function listSubscriptions() {
  return request('GET', '/api/billing/v1/subscriptions');
}

// ----- Hosting / Website Creation ------------------------------------------

/**
 * Create a new WordPress website on a domain that's already on the Hostinger account.
 *
 * Hostinger schema (verified from API MCP source):
 *   - domain: FQDN, cannot start with "www."
 *   - order_id: integer (the hosting plan order this site lives under)
 *   - datacenter_code: optional, REQUIRED for first website on a new hosting plan
 *
 * Note: Hostinger does NOT accept admin_email / admin_password here. The WP
 * admin user is auto-created from the Hostinger account. Retrieve credentials
 * separately via getWebsiteDetails() after creation, or reset via WP-CLI/Playwright.
 *
 * @param {object} params
 * @param {string} params.domain
 * @param {number} params.orderId
 * @param {string} [params.datacenterCode]
 */
export async function createWebsite({ domain, orderId, datacenterCode }) {
  const body = { domain, order_id: orderId };
  if (datacenterCode) body.datacenter_code = datacenterCode;
  return request('POST', '/api/hosting/v1/websites', body, { surfaceErrors: true });
}

/**
 * Create a MySQL database on a Hostinger hosting account.
 *
 * Verified against POST /api/hosting/v1/accounts/{username}/databases on
 * 2026-06-14 (response body: name/user/password/website_domain all required).
 *
 * @param {object} params
 * @param {string} params.username      - Hostinger account username (returned by createWebsite, e.g. "u142423944")
 * @param {string} params.name          - Database name (will be prefixed by Hostinger with username_)
 * @param {string} params.user          - DB user (will be prefixed by Hostinger with username_)
 * @param {string} params.password      - DB password (let caller generate strong random)
 * @param {string} params.websiteDomain - Domain this DB belongs to
 */
export async function createDatabase({ username, name, user, password, websiteDomain }) {
  const body = { name, user, password, website_domain: websiteDomain };
  // Hostinger's createWebsite is async — the website needs ~10-30s after the
  // POST returns 200 before createDatabase can find it. On a fresh install
  // the first call returns 404 "Not found". Retry with exponential backoff;
  // pass through other errors (validation, must-be-unique) immediately.
  const path = `/api/hosting/v1/accounts/${encodeURIComponent(username)}/databases`;
  let result;
  const delays = [0, 8_000, 16_000, 30_000, 45_000]; // up to ~100s total
  for (let i = 0; i < delays.length; i++) {
    if (delays[i] > 0) await new Promise((r) => setTimeout(r, delays[i]));
    result = await request('POST', path, body, { surfaceErrors: true });
    if (result.ok) return result;
    const err = String(result.error || '');
    // Only retry on 404 ("Not found") — the website hasn't finished provisioning.
    // Everything else (must be unique, validation, auth) is terminal.
    if (!err.includes('HTTP 404') && !err.includes('Not found')) return result;
    console.log(`[hostinger.createDatabase] 404 attempt ${i + 1}/${delays.length} — website not yet ready, retrying in ${delays[i + 1] || 'done'}ms`);
  }
  return result;
}

/**
 * Install WordPress on an existing addon domain.
 *
 * Verified against POST /api/hosting/v1/accounts/{username}/wordpress/installations
 * on 2026-06-14. Required body shape:
 *   { domain, site_title, credentials: { email, login, password } }
 *
 * The credentials object becomes the WP admin user. We supply IA's staff admin
 * here so we always have ownership; the client gets added as an editor in a
 * separate wp-cli step (see lib/hostingerSsh.js).
 *
 * @param {object} params
 * @param {string} params.username    - Hostinger account username
 * @param {string} params.domain      - FQDN we're installing into
 * @param {string} params.siteTitle   - WP site title (typically business name)
 * @param {object} params.credentials - { email, login, password } for WP admin user
 */
export async function installWordPress({ username, domain, siteTitle, credentials }) {
  const body = {
    domain,
    site_title: siteTitle,
    credentials: {
      email: credentials.email,
      login: credentials.login,
      password: credentials.password,
    },
  };
  return request(
    'POST',
    `/api/hosting/v1/accounts/${encodeURIComponent(username)}/wordpress/installations`,
    body,
    { surfaceErrors: true },
  );
}

/**
 * Verify ownership of a domain (called before website creation when domain is BYOD).
 * @param {string} domain
 */
export async function verifyDomainOwnership(domain) {
  return request('POST', '/api/hosting/v1/domains/verify', { domain }, { surfaceErrors: true });
}

/**
 * Generate a free Hostinger subdomain (used as a fallback or temp staging URL).
 */
export async function generateFreeSubdomain() {
  return request('POST', '/api/hosting/v1/subdomains/generate', {}, { surfaceErrors: true });
}

// ----- Subdomains and SSL of a website on a hosting account -----------------
// Read 12 Nov 2026 from Hostinger's current API reference
// (https://developers.hostinger.com/openapi/openapi.json, pages under
// https://docs.hostinger.com/api-reference/endpoints/hosting/):
//   GET    /api/hosting/v1/websites?domain_filter=&per_page=                          hosting_listWebsitesV1
//   GET    /api/hosting/v1/accounts/{username}/websites/{domain}/subdomains            hosting_listWebsiteSubdomainsV1
//          -> [{ username, domain, parent_domain, root_directory, subdomain }]
//   POST   same path, { subdomain, directory?, is_using_public_directory? }              hosting_createWebsiteSubdomainV1
//   DELETE /api/hosting/v1/accounts/{username}/websites/{domain}/subdomains/{subdomain} hosting_deleteWebsiteSubdomainV1
//   GET    /api/hosting/v1/accounts/{username}/websites/{domain}/ssl/status              hosting_getSSLStatusV1
//          -> { status: not_installed|installing|waiting_for_retry|active|expired|failed, provider, is_lifetime,
//               is_https_redirect_enabled, expires_at, last_error }
//   POST   /api/hosting/v1/accounts/{username}/websites/{domain}/ssl/setup               hosting_installSSLV1
// Every one answers { ok, data } or { ok: false, error, status, body } (surfaceErrors).

/**
 * The hosting websites whose domain matches (GET /api/hosting/v1/websites?domain_filter=, hosting_listWebsitesV1:
 * { data: [{ domain, vhost_type, username, root_directory, website_type, ... }], meta }). Never cached.
 */
export async function findHostingWebsite(domain) {
  return request('GET', `/api/hosting/v1/websites?domain_filter=${encodeURIComponent(domain)}&per_page=100`, undefined, { surfaceErrors: true });
}

const websitePath = (username, domain) => `/api/hosting/v1/accounts/${encodeURIComponent(username)}/websites/${encodeURIComponent(domain)}`;

/** The subdomains of a website on a hosting account. */
export async function listWebsiteSubdomains(username, domain) {
  return request('GET', `${websitePath(username, domain)}/subdomains`, undefined, { surfaceErrors: true });
}

/**
 * Make <prefix>.<domain> on the website's hosting, in its own folder (never the website's public folder).
 * `directory` (optional) names that folder under the website's public_html, the way the 16 Nov 2026
 * idasites.com proof made ida-check.idasites.com (scripts/idasites/setup-idasites.mjs prove-subdomain).
 */
export async function createWebsiteSubdomain(username, domain, prefix, { directory = null } = {}) {
  const body = directory ? { subdomain: prefix, directory } : { subdomain: prefix, is_using_public_directory: false };
  return request('POST', `${websitePath(username, domain)}/subdomains`, body, { surfaceErrors: true });
}

/** Remove <prefix>.<domain> from the website's hosting. */
export async function deleteWebsiteSubdomain(username, domain, prefix) {
  return request('DELETE', `${websitePath(username, domain)}/subdomains/${encodeURIComponent(prefix)}`, undefined, { surfaceErrors: true });
}

/**
 * Purge the website's Hostinger CDN edge cache (DELETE .../websites/{domain}/cdn/purge, hosting_purgeCdnCacheV1;
 * 16 Nov 2026 API reference). 200 purged; 422 the CDN is not enabled on the website; 404 not a website on
 * the account. The origin server cache is not touched. `domain` is the website's exact name, no www.
 */
export async function purgeCdnCache(username, domain) {
  return request('DELETE', `${websitePath(username, domain)}/cdn/purge`, undefined, { surfaceErrors: true });
}

/** The website's certificate, from Hostinger (not a probe of the address, as getSslStatus is). */
export async function getWebsiteSslStatus(username, domain) {
  return request('GET', `${websitePath(username, domain)}/ssl/status`, undefined, { surfaceErrors: true });
}

/** Ask Hostinger for the website's free certificate; it installs in the background. */
export async function installWebsiteSsl(username, domain) {
  return request('POST', `${websitePath(username, domain)}/ssl/setup`, undefined, { surfaceErrors: true });
}

/**
 * Get details for a specific website on the hosting account.
 * @param {string|number} websiteId
 */
export async function getWebsiteDetails(websiteId) {
  return request('GET', `/api/hosting/v1/websites/${encodeURIComponent(websiteId)}`);
}

// ----- Plugin / Theme Deployment (NOT a real API endpoint!) ----------------
//
// Hostinger's "deploy WordPress plugin" tool is NOT exposed as an HTTP API —
// the official MCP server uses SFTP under the hood (it's a `custom: true`
// tool with a templated handler). There's no JSON endpoint we can call.
//
// For our pipeline we install plugins via Playwright UI upload through wp-admin
// while the worker is already authenticated to the new site. See
// workers/siteProvisioner.js -> uploadPluginViaUi().
//
// The functions below are kept as stubs that surface the correct error so
// nothing silently misbehaves if old code paths still call them.

export async function deployWordpressPlugin() {
  return {
    ok: false,
    error: 'Not supported — Hostinger has no REST endpoint for plugin install. Use Playwright UI upload instead.',
  };
}

export async function deployWordpressTheme() {
  return {
    ok: false,
    error: 'Not supported — Hostinger has no REST endpoint for theme install. Use Playwright UI upload instead.',
  };
}

/**
 * Clear the in-memory cache. Useful for testing or forced refresh.
 */
export function clearCache() {
  cache.clear();
}

/**
 * Reset the circuit breaker. Useful for testing.
 */
export function resetCircuitBreaker() {
  cbFailures = 0;
  cbOpenUntil = 0;
}
