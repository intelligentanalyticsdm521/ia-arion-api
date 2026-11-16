// lib/sitePublish/searchNotice.js: after Publish now goes live, tell the search engines (Website Studio search
// build B5, MOCKUP_IA_SEO_PAGE_2026-11-15 + PLAN_IA_SITE_SEO_AI_SEARCH_2026-11-15, approved by Brandon 15 Nov 2026).
//
//   Google    the site's /sitemap.xml submitted to its Search Console property (the Sitemaps API PUT,
//             lib/sitemapGenerator.js submitToGoogle; the property from googleServices.resolveGscProperty).
//             A sign-in without write access says "reconnect", the same words as routes/arion.js submit-url.
//   Bing      the sitemap submitted when Bing Webmaster is connected for the site; the answer's body is read,
//             so an error Bing returns with HTTP 200 is a failure, never "sent".
//   IndexNow  the addresses whose pages changed in this publish (the manifest's diff) sent to
//             api.indexnow.org and logged in arion.indexnow_submission. The publish hosts /<key>.txt itself
//             (keyFor, then publisher.js adds the file), so no WordPress plugin is needed; a site with no key
//             gets one.
//
// Only a live publish on a static host (never staging, a WordPress site or a free website), only for a public
// https address. Each engine is tried on its own; a failure is reported as a failure and never fails the publish.
// The Portal shows `line` under Publish now (SitePublishBar.tsx).

import crypto from 'node:crypto';
import sql from 'mssql';

const PRIVATE_HOST = /(^localhost$|\.localhost$|\.test$|\.local$|^127\.|^10\.|^192\.168\.|^\[?::1\]?$)/i;

/** The site's public https origin ("https://example.org"), or null for a private or plain-http address. PURE. */
export function publicOrigin(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol !== 'https:' || PRIVATE_HOST.test(u.hostname)) return null;
    return `https://${u.host}`;
  } catch { return null; }
}

/** A key IndexNow accepts: 8 to 128 letters, digits and dashes. PURE. */
export const isIndexNowKey = (k) => typeof k === 'string' && /^[A-Za-z0-9-]{8,128}$/.test(k);

/**
 * The addresses of the pages this publish changed or added (html pages only, never a page that tells search
 * engines to stay away, never the 404 page), from the two manifests. PURE.
 * @param {object|null} previous  the last live publish's manifest
 * @param {object} manifest       this publish's
 * @param {Map<string, Buffer>} files
 */
export function changedAddresses(previous, manifest, origin, files) {
  const prev = previous || {};
  const out = [];
  for (const [path, f] of Object.entries(manifest || {})) {
    if (!/(^|\/)index\.html$/.test(path) || path === '404/index.html') continue;
    if (prev[path] && prev[path].sha === f.sha) continue;
    const html = files?.get(path)?.toString('utf8') || '';
    if (/<meta name="robots" content="[^"]*noindex/i.test(html)) continue;
    const dir = path.replace(/index\.html$/, '');
    out.push(`${origin}/${dir}`);
  }
  return out.slice(0, 10000);
}

/* ── The real calls (tests bring their own) ──────────────────────────────── */

async function googleTokenFor(site) {
  const [{ siteSearchToken }, { getAccessToken }] = await Promise.all([import('../gbpTokenAtRest.js'), import('../googleBusiness.js')]);
  const refresh = siteSearchToken(site);
  if (!refresh) return null;
  const t = await getAccessToken(refresh).catch(() => null);
  return t?.access_token || null;
}

async function bingSubmit(apiKey, siteUrl, sitemapUrl, fetchImpl = fetch) {
  const params = new URLSearchParams({ siteUrl, feedpath: sitemapUrl, apikey: apiKey });
  const res = await fetchImpl(`https://ssl.bing.com/webmaster/api.svc/json/SubmitSitemap?${params}`, { method: 'GET', signal: AbortSignal.timeout(15000) });
  const text = await res.text().catch(() => '');
  if (!res.ok) return { submitted: false, error: `HTTP ${res.status}` };
  try {
    const body = JSON.parse(text);
    if (body && body.ErrorCode) return { submitted: false, error: body.Message || `error code ${body.ErrorCode}` };
  } catch { if (text.trim().startsWith('<')) return { submitted: false, error: 'Bing answered with an error page' }; }
  return { submitted: true };
}

export const defaults = {
  googleToken: googleTokenFor,
  resolveProperty: async (token, domain, preferred) => (await import('../googleServices.js')).resolveGscProperty(token, domain, preferred),
  submitToGoogle: async (token, property, sitemapUrl) => (await import('../sitemapGenerator.js')).submitToGoogle(token, property, sitemapUrl),
  submitToBing: (key, siteUrl, sitemapUrl) => bingSubmit(key, siteUrl, sitemapUrl),
  fetchImpl: (...a) => fetch(...a),
  async saveKey(pool, site, key) {
    await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).input('key', sql.NVarChar(64), key)
      .query('UPDATE arion.site SET indexnow_key = @key, indexnow_generated_at = SYSUTCDATETIME(), indexnow_verified_at = NULL WHERE site_id = @siteId AND indexnow_key IS NULL');
  },
  async markVerified(pool, site) {
    await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id)
      .query('UPDATE arion.site SET indexnow_verified_at = SYSUTCDATETIME() WHERE site_id = @siteId AND indexnow_verified_at IS NULL');
  },
  async logIndexNow(pool, site, urls, status, code, body) {
    for (const url of urls.slice(0, 200)) {
      await pool.request()
        .input('tenantId', sql.UniqueIdentifier, site.tenant_id).input('siteId', sql.UniqueIdentifier, site.site_id)
        .input('url', sql.NVarChar(500), String(url).slice(0, 500)).input('status', sql.NVarChar(20), status)
        .input('code', sql.Int, code ?? null).input('body', sql.NVarChar(1000), body ? String(body).slice(0, 1000) : null)
        .query(`INSERT INTO arion.indexnow_submission (tenant_id, site_id, submitted_url, status, response_code, response_body)
                VALUES (@tenantId, @siteId, @url, @status, @code, @body)`);
    }
  },
  newKey: () => crypto.randomUUID().replace(/-/g, ''),
};

/**
 * The site's IndexNow key, made and saved when it has none. null when it cannot be saved (then no key file goes
 * out, and IndexNow says it is not set up).
 */
export async function keyFor(pool, site, deps = defaults) {
  if (isIndexNowKey(site.indexnow_key)) return site.indexnow_key;
  const key = (deps.newKey || defaults.newKey)();
  await (deps.saveKey || defaults.saveKey)(pool, site, key);
  site.indexnow_key = key;
  return key;
}

const short = (e) => String(e || '').replace(/^HTTP \d+:\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 140);

/** One plain line for the Publish bar. PURE. */
export function noticeLine({ google, bing, indexNow }) {
  const g = {
    sent: 'Sent to Google.',
    not_connected: 'Google Search Console is not connected (connect it in Search).',
    read_only: 'Not sent to Google: reconnect Google Search Console in Search so it can take your sitemap.',
    failed: `Not sent to Google: ${google.note || 'Search Console refused it'}.`,
  }[google.status];
  const b = {
    sent: 'Sent to Bing.',
    not_connected: 'Bing is not connected (connect it in Search).',
    failed: `Not sent to Bing: ${bing.note || 'Bing refused it'}.`,
  }[bing.status];
  const n = indexNow.count === 1 ? '1 changed page' : `${indexNow.count} changed pages`;
  const i = {
    sent: `${n} sent to IndexNow.`,
    none_changed: 'No changed pages to send to IndexNow.',
    no_key: 'IndexNow is not set up for this website.',
    failed: `${n} not sent to IndexNow: ${indexNow.note || 'it refused them'}.`,
  }[indexNow.status];
  return [g, b, i].filter(Boolean).join(' ');
}

/**
 * Tell Google, Bing and IndexNow about this live publish. Never throws.
 * @returns {Promise<{ google, bing, indexNow, line } | null>}  null when this publish is not one to send
 */
export async function noticeSearchEngines({ pool, site, env, target, origin: rawOrigin, manifest, previous, files, key = null, runEnv = process.env }, deps = defaults) {
  const d = { ...defaults, ...deps };
  const origin = publicOrigin(rawOrigin);
  if (env !== 'production' || !origin || !(target?.kind === 'sftp' || target?.kind === 'folder')) return null;
  const sitemapUrl = `${origin}/sitemap.xml`;
  const host = new URL(origin).host;

  const google = await (async () => {
    try {
      const token = await d.googleToken(site);
      if (!token) return { status: 'not_connected' };
      const property = await d.resolveProperty(token, host, site.gsc_site_url || null);
      const r = await d.submitToGoogle(token, property, sitemapUrl);
      if (r?.submitted) return { status: 'sent', property };
      if (/insufficient authentication scopes|insufficient permission/i.test(String(r?.error || ''))) return { status: 'read_only' };
      return { status: 'failed', note: /not part of this property|do not own this site/i.test(String(r?.error || '')) ? `the sitemap is not inside the Search Console property (${property})` : short(r?.error) };
    } catch (e) { return { status: 'failed', note: short(e.message) }; }
  })();

  const bing = await (async () => {
    const apiKey = site.bing_api_key || runEnv.BING_WMT_API_KEY || null;
    if (!site.bing_connected || !apiKey) return { status: 'not_connected' };
    try {
      const r = await d.submitToBing(apiKey, site.bing_site_url || `${origin}/`, sitemapUrl);
      return r?.submitted ? { status: 'sent' } : { status: 'failed', note: short(r?.error) };
    } catch (e) { return { status: 'failed', note: short(e.message) }; }
  })();

  const indexNow = await (async () => {
    if (!isIndexNowKey(key)) return { status: 'no_key', count: 0 };
    const urls = changedAddresses(previous, manifest, origin, files);
    if (!urls.length) return { status: 'none_changed', count: 0 };
    try {
      const res = await d.fetchImpl('https://api.indexnow.org/indexnow', {
        method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host, key, keyLocation: `${origin}/${key}.txt`, urlList: urls }),
        signal: AbortSignal.timeout(15000),
      });
      const text = await res.text().catch(() => '');
      const ok = res.status === 200 || res.status === 202;
      try { await d.logIndexNow(pool, site, urls, ok ? 'accepted' : 'rejected', res.status, text); } catch { /* the log is a record, never a failure */ }
      return ok ? { status: 'sent', count: urls.length } : { status: 'failed', count: urls.length, note: short(text) || `HTTP ${res.status}` };
    } catch (e) {
      try { await d.logIndexNow(pool, site, urls, 'error', null, e.message); } catch { /* as above */ }
      return { status: 'failed', count: urls.length, note: short(e.message) };
    }
  })();
  // The key file went out with this publish: the website hosts it now.
  if (isIndexNowKey(key) && !site.indexnow_verified_at) { try { await d.markVerified(pool, site); } catch { /* shown next time */ } }

  return { google, bing, indexNow, line: noticeLine({ google, bing, indexNow }) };
}

export default { publicOrigin, isIndexNowKey, changedAddresses, keyFor, noticeLine, noticeSearchEngines, defaults };
