/**
 * IA Plugin HTTP client.
 *
 * ARION → Plugin authentication model:
 *   The plugin accepts either `X-Arion-Site-Token: <raw-token>` OR a
 *   WordPress application password via `Authorization: Basic` (for the
 *   `check_token_or_admin` endpoints). Incoming calls are checked against
 *   site_token_hash; for outgoing calls the token and the app password are
 *   stored sealed (lib/siteSecretsAtRest.js) and opened here.
 *
 * All calls are best-effort with timeouts + optional response caching.
 */

import { devPluginFixture, devFixturesActive } from './devPluginFixtures.js';
import { siteToken, wpBasicAuth, SiteSecretUnreadable } from './siteSecretsAtRest.js';

const REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_NAMESPACE = '/wp-json/intelligent-analytics/v1';

/**
 * Build the Authorization headers for outbound plugin calls.
 *
 * Auth priority:
 *   1. site_token_raw + X-Arion-Site-Token header (primary — zero-config,
 *      set on every redeem/rotate)
 *   2. wp_app_password_ref + Basic auth (legacy fallback — works only if
 *      an IA staffer manually created an app password in WP admin)
 *
 * We send BOTH when available so the plugin's check_token_or_admin
 * permission callback passes on either path.
 *
 * @param {object} site arion.site row — may have site_token_raw and/or wp_app_password_ref
 * @returns {{ headers: Record<string,string>, ok: boolean, reason?: string }}
 */
export function buildPluginAuth(site) {
  const headers = {
    // Our sites run LiteSpeed, which caches /wp-json responses. Without
    // this the portal can show a number the site stopped reporting days
    // ago and give no sign anything is stale.
    'Cache-Control': 'no-cache, no-store, max-age=0',
    Pragma: 'no-cache',
  };

  // Both are stored sealed (lib/siteSecretsAtRest.js); a sealed value this
  // server cannot open is never sent, and the call is refused as unauthenticated.
  let token = null;
  let basic = null;
  try {
    token = siteToken(site);
    basic = wpBasicAuth(site);
  } catch (e) {
    if (e instanceof SiteSecretUnreadable) {
      console.warn(`[pluginClient] site ${site?.site_id || '?'}: ${e.message}`);
      return { headers: {}, ok: false, reason: 'site_secret_unreadable' };
    }
    throw e;
  }
  if (token) headers['X-Arion-Site-Token'] = token;
  if (basic) headers['Authorization'] = basic;

  // Test for AUTH specifically, not for "any header at all" — headers now
  // always carries the no-cache pair, so a key count would report every
  // credential-less site as authenticated.
  const hasAuth = Boolean(headers['X-Arion-Site-Token'] || headers['Authorization']);
  if (!hasAuth) {
    return { headers: {}, ok: false, reason: 'no_auth_available' };
  }
  return { headers, ok: true };
}

/** Resolve the domain to call — prefer `domain`, fall back to wp_admin_url host. */
export function resolveSiteHost(site) {
  if (site?.domain) return String(site.domain).replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (site?.wp_admin_url) {
    try {
      return new URL(site.wp_admin_url).host;
    } catch { /* ignore */ }
  }
  return null;
}

/**
 * A loopback host, and only a loopback host, is reached over plain http.
 *
 * The dev stack's WordPress container answers on http://localhost:8080 — there
 * is no certificate and there never will be. Everything else stays https.
 * Gated on the PRESENCE of a loopback marker rather than the absence of a
 * production one, because an absence-based guard fails open
 * (memory: reference_absence_based_guards_fail_open) — a typo'd client domain
 * must never silently downgrade to cleartext.
 */
const LOOPBACK_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\]|host\.docker\.internal)(:\d+)?$/i;

export function isLoopbackHost(host) {
  return LOOPBACK_HOST_RE.test(String(host || '').trim());
}

/** `https://example.com` — or `http://localhost:8080` for the dev container. */
export function resolveSiteBaseUrl(site) {
  const host = resolveSiteHost(site);
  if (!host) return null;
  return `${isLoopbackHost(host) ? 'http' : 'https'}://${host}`;
}

/**
 * Generic GET to a plugin endpoint with timeout + error normalization.
 * Returns { ok, status, data, pluginStatus, errorText } — never throws.
 *
 * @param {object} site
 * @param {string} path e.g. '/security/wordfence'
 * @param {object} opts { timeoutMs?, query? }
 */
export async function pluginGet(site, path, opts = {}) {
  const host = resolveSiteHost(site);
  if (!host) return { ok: false, status: 0, data: null, pluginStatus: 'unreachable', errorText: 'No domain configured for site' };

  // Dev fixture seam — BEFORE the auth check, because the fixture sites have no
  // token and would be rejected here before ever reaching a fetch. Those sites
  // are *.example.com and do not resolve, so without this every plugin-backed
  // page renders "IA Plugin not available" and nothing on them — including
  // their reports — can be reviewed. Gated on the PRESENCE of two dev markers
  // (see devPluginFixtures.js); inert in production.
  if (devFixturesActive(host)) {
    const fixture = devPluginFixture(host, path);
    if (fixture) return { ok: true, status: 200, data: fixture, pluginStatus: 'connected', errors: [] };
  }

  const auth = buildPluginAuth(site);
  if (!auth.ok) {
    return { ok: false, status: 0, data: null, pluginStatus: 'token_invalid', errorText: `WP app password missing (${auth.reason})` };
  }

  // Always append a cache-buster: these plugin reads (security status, scan
  // findings, plugin inventory) must be fresh. LiteSpeed on the client sites
  // otherwise serves a stale cached REST response (caused the frozen security
  // numbers). The extra query param + no-cache header force a fresh hit.
  const q = new URLSearchParams(opts.query || {});
  q.set('_ia_cb', Date.now().toString());
  const url = `${resolveSiteBaseUrl(site)}${DEFAULT_NAMESPACE}${path}?${q.toString()}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs || REQUEST_TIMEOUT_MS);
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
        ...auth.headers,
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    const body = await res.text();
    let data = null;
    try { data = body ? JSON.parse(body) : null; } catch { /* ignore */ }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data,
        pluginStatus: res.status === 401 || res.status === 403 ? 'token_invalid' : 'error',
        errorText: (data?.message || body || '').slice(0, 500),
      };
    }

    return {
      ok: true,
      status: res.status,
      data: data?.data ?? data,
      pluginStatus: data?.plugin_status || 'connected',
      errors: data?.errors || [],
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      pluginStatus: err.name === 'AbortError' ? 'timeout' : 'unreachable',
      errorText: err.message,
    };
  }
}

/**
 * Generic POST — used for update actions (updates/plugin, updates/theme,
 * updates/core, purge-cache, etc.).
 */
export async function pluginPost(site, path, body = {}, opts = {}) {
  const host = resolveSiteHost(site);
  if (!host) return { ok: false, status: 0, data: null, pluginStatus: 'unreachable', errorText: 'No domain configured for site' };

  const auth = buildPluginAuth(site);
  if (!auth.ok) {
    return { ok: false, status: 0, data: null, pluginStatus: 'token_invalid', errorText: `WP app password missing (${auth.reason})` };
  }

  const url = `${resolveSiteBaseUrl(site)}${DEFAULT_NAMESPACE}${path}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs || 45_000); // longer for updates
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...auth.headers,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timer);

    const text = await res.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* ignore */ }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: parsed,
        pluginStatus: res.status === 401 || res.status === 403 ? 'token_invalid' : 'error',
        errorText: (parsed?.message || parsed?.error || text || '').slice(0, 500),
      };
    }

    return {
      ok: true,
      status: res.status,
      data: parsed?.data ?? parsed,
      pluginStatus: parsed?.plugin_status || 'connected',
      errors: parsed?.errors || [],
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      pluginStatus: err.name === 'AbortError' ? 'timeout' : 'unreachable',
      errorText: err.message,
    };
  }
}

/** Fetch multiple plugin endpoints in parallel — gathers the full site picture. */
export async function pluginFetchAll(site, paths) {
  const results = await Promise.all(paths.map(async (p) => {
    const r = await pluginGet(site, p);
    return [p, r];
  }));
  return Object.fromEntries(results);
}

/** Convenience wrappers for each endpoint. */
export const plugin = {
  health:             (site) => pluginGet(site, '/health'),
  status:             (site) => pluginGet(site, '/status'),
  plugins:            (site) => pluginGet(site, '/plugins'),
  contentStats:       (site) => pluginGet(site, '/content-stats'),
  contentSummary:     (site) => pluginGet(site, '/content/summary'),
  contentSeoAgg:      (site) => pluginGet(site, '/content/seo-aggregate'),
  cacheStatus:        (site) => pluginGet(site, '/cache-status'),
  purgeCache:         (site) => pluginPost(site, '/purge-cache'),
  seoMeta:            (site, postId) => pluginGet(site, `/seo-meta/${encodeURIComponent(postId)}`),

  securityWordfence:  (site) => pluginGet(site, '/security/wordfence'),
  securityCoreHealth: (site) => pluginGet(site, '/security/core-health'),
  securityUsers:      (site) => pluginGet(site, '/security/users'),

  perfLitespeed:      (site) => pluginGet(site, '/performance/litespeed'),
  perfServer:         (site) => pluginGet(site, '/performance/server'),
  perfCron:           (site) => pluginGet(site, '/performance/cron'),
  imageOptimize:      (site) => pluginPost(site, '/performance/image-optimize'),

  // v2.0.7 — analytics endpoints
  securityWordfenceFull: (site) => pluginGet(site, '/security/wordfence-full'),
  securityScanIssues:    (site) => pluginGet(site, '/security/scan-issues'),
  securityWfConfig:      (site, body) => pluginPost(site, '/security/wordfence-config', body),
  // v2.0.10 — LiteSpeed config + one-click apply-defaults
  litespeedConfigGet:    (site) => pluginGet(site, '/litespeed/config'),
  litespeedConfigSet:    (site, body) => pluginPost(site, '/litespeed/config', body),
  applyIADefaults:       (site) => pluginPost(site, '/onboarding/apply-defaults'),
  contentPace:           (site) => pluginGet(site, '/content/publishing-pace'),
  contentAgeDist:        (site) => pluginGet(site, '/content/age-distribution'),
  contentAuthors:        (site) => pluginGet(site, '/content/authors'),
  contentCategories:     (site) => pluginGet(site, '/content/categories'),
  contentWordCountDist:  (site) => pluginGet(site, '/content/word-count-distribution'),
  contentActivityCal:    (site) => pluginGet(site, '/content/activity-calendar'),
  contentSeoDetail:      (site) => pluginGet(site, '/content/seo-detail'),
  pluginsRiskAnalysis:   (site) => pluginGet(site, '/plugins/risk-analysis'),

  theme:              (site) => pluginGet(site, '/theme'),
  formsSummary:       (site) => pluginGet(site, '/forms/summary'),

  updatesAvailable:   (site) => pluginGet(site, '/updates/available'),
  updatePlugin:       (site, pluginFile) => pluginPost(site, '/updates/plugin', { plugin: pluginFile }),
  // IA plugin 2.0.1: the site runs its own update check now instead of waiting for its daily one
  selfUpdate:         (site) => pluginPost(site, '/updates/self'),
  updateTheme:        (site, stylesheet) => pluginPost(site, '/updates/theme', { stylesheet }),
  updateCore:         (site) => pluginPost(site, '/updates/core'),

  autoUpdateConfig:   (site) => pluginGet(site, '/updates/auto-config'),
  setAutoUpdate:      (site, body) => pluginPost(site, '/updates/auto-config', body),

  // F-Onb-D1 — push GA4 measurement_id so the plugin auto-injects gtag
  ga4MeasurementIdSet: (site, body) => pluginPost(site, '/onboarding/ga4-config', body),
};

export default plugin;
