// lib/seoExtras/contentGap.js - SEO > Site Audit > Competitor content gap (the
// replacement read-through, 10 Oct 2026, extra 8): "Two competitors have a page
// for 'gutter guards'; you sell them and have no page." FREE: the competitors'
// own sitemaps (read by our crawler's SSRF-safe fetch) and our own crawl of the
// business's site (arion.seo_audit_page). A gap counts ONLY when the business
// sells it (lib/seoExtras/services.js).
//
// Growth and Authority (the read-through's tier), at most once a week per site
// (CONTENT_GAP_FLOOR_DAYS, in code): a run is claimed on its day first.

import sql from 'mssql';
import { safeFetch } from '../audit/safeFetch.js';
import { bareHost } from '../seoAi/mentions.js';
import { servicesOf } from './services.js';
import { fallbackRead } from '../seoPageFallback.js';

export const CONTENT_GAP_RUNGS = Object.freeze(['growth', 'authority']);
export const CONTENT_GAP_FLOOR_DAYS = 7;
/** Competitors read per run, page addresses kept per competitor, child sitemaps followed. */
export const LIMITS = Object.freeze({ competitors: 5, urlsPerCompetitor: 500, childSitemaps: 4 });

const STOP = new Set(['and', 'or', 'the', 'a', 'an', 'of', 'for', 'to', 'in', 'on', 'at', 'with', 'by', 'from', 'our', 'your', 'my', 'we', 'us',
  'services', 'service', 'page', 'pages', 'home', 'index', 'html', 'php', 'aspx', 'www', 'com', 'near', 'me', 'best', 'local', 'company', 'pro', 'professional']);

/** One word -> its stem (plurals and -ing dropped). Pure. */
export function stem(w) {
  let s = String(w || '').toLowerCase();
  if (s.length > 4 && s.endsWith('ies')) s = `${s.slice(0, -3)}y`;
  else if (s.length > 4 && /(ches|shes|xes|sses)$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  if (s.length > 6 && s.endsWith('ing')) s = s.slice(0, -3);
  return s;
}

/** The meaningful stems of a text or an address. Pure. */
export function stemsOf(text) {
  return [...new Set(String(text || '').toLowerCase()
    .replace(/https?:\/\/[^/]+/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w))
    .map(stem))];
}

/** Does a page (its address and title) cover a service? All the service's stems, at most three, must be there. Pure. */
export function covers(pageStems, serviceStems) {
  const need = serviceStems.slice(0, 3);
  if (!need.length) return false;
  const have = pageStems instanceof Set ? pageStems : new Set(pageStems);
  return need.every((s) => have.has(s));
}

/** <loc> values in a sitemap. Pure. */
export function locsOf(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) out.push(m[1].replace(/&amp;/g, '&'));
  return out;
}

/**
 * A competitor's page addresses from its sitemap (sitemap.xml, sitemap_index.xml,
 * or the Sitemap: lines in robots.txt; one level of child sitemaps). Never throws.
 */
export async function competitorUrls(domain, { fetchImpl = safeFetch, env = process.env } = {}) {
  const host = bareHost(domain);
  if (!host) return [];
  const get = async (url) => {
    try {
      const res = await fetchImpl(url, { env, timeoutMs: 8000, maxBytes: 3 * 1024 * 1024 });
      return res && res.status < 400 ? (Buffer.isBuffer(res.body) ? res.body.toString('utf8') : String(res.body || '')) : null;
    } catch { return null; }
  };
  let starts = [];
  const robots = await get(`https://${host}/robots.txt`);
  if (robots) starts = [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]).slice(0, 3);
  if (!starts.length) starts = [`https://${host}/sitemap.xml`, `https://${host}/sitemap_index.xml`];
  const urls = new Set();
  let children = 0;
  for (const s of starts) {
    const xml = await get(s);
    if (!xml) continue;
    const locs = locsOf(xml);
    if (/<sitemapindex/i.test(xml)) {
      for (const child of locs.filter((u) => !/image|video|tag|author/i.test(u))) {
        if (children >= LIMITS.childSitemaps || urls.size >= LIMITS.urlsPerCompetitor) break;
        children += 1;
        for (const u of locsOf(await get(child))) { if (urls.size < LIMITS.urlsPerCompetitor) urls.add(u); }
      }
    } else {
      for (const u of locs) { if (urls.size < LIMITS.urlsPerCompetitor) urls.add(u); }
    }
    if (urls.size) break;
  }
  return [...urls].filter((u) => bareHost(u) === host || bareHost(u).endsWith(`.${host}`));
}

/** The links on a page read by the fallback reader that stay on the competitor's own site. Pure. */
export function sameSiteLinks(page, domain) {
  const host = bareHost(domain);
  const out = new Set();
  const text = String(page?.markdown || page?.html || '');
  for (const m of text.matchAll(/\]\(\s*<?([^)\s>]+)|href="([^"]+)"/g)) {
    let abs;
    try { abs = new URL(m[1] || m[2], `https://${host}/`).href.replace(/#.*$/, ''); } catch { continue; }
    if (!/^https?:/i.test(abs)) continue;
    const h = bareHost(abs);
    if (h === host || h.endsWith(`.${host}`)) out.add(abs);
  }
  return [...out];
}

/** An address's path, or the text itself when it is not an address. Pure. */
function pathOnly(u) {
  try { return new URL(u, 'https://x.invalid').pathname; } catch { return String(u || ''); }
}

/**
 * The gaps. Pure.
 * @param {string[]} services   what the business sells
 * @param {Array<{ url, title }>} ownPages
 * @param {Array<{ domain, urls: string[] }>} competitors
 * @returns {Array<{ topic, topicKey, competitors: Array<{ domain, url }> }>}
 */
export function findGaps(services, ownPages, competitors) {
  const ownStems = (ownPages || []).map((p) => new Set([...stemsOf(p.url), ...stemsOf(p.title)]));
  const out = [];
  for (const svc of services || []) {
    const st = stemsOf(svc);
    if (!st.length) continue;
    if (ownStems.some((s) => covers(s, st))) continue;
    const hits = [];
    for (const c of competitors || []) {
      const url = (c.urls || []).find((u) => covers(new Set(stemsOf(pathOnly(u))), st));
      if (url) hits.push({ domain: c.domain, url });
    }
    if (hits.length) out.push({ topic: svc, topicKey: st.slice(0, 3).sort().join(' '), competitors: hits.slice(0, 5) });
  }
  return out.sort((a, b) => b.competitors.length - a.competitors.length);
}

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));

/** The pages of the business's own site from its latest finished audit. */
async function ownPages(pool, siteId) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).query(`/* contentGap:own */
    SELECT p.url, p.title FROM arion.seo_audit_page p
     WHERE p.site_id = @siteId AND p.kind = N'page' AND p.audit_run_id = (SELECT TOP 1 audit_run_id FROM arion.seo_audit_run WHERE site_id = @siteId AND status = N'finished' ORDER BY finished_at DESC)`);
  return r.recordset || [];
}

/**
 * Run the check for one site. Answers { ok, code?, message, gaps? }.
 * @param {{ site, startedBy: 'schedule'|'by_hand', now?, deps? }} args
 */
export async function runContentGap(pool, { site, startedBy = 'schedule', now = new Date(), deps = {} }) {
  const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
  if (!CONTENT_GAP_RUNGS.includes(rung)) return { ok: false, code: 'needs_growth', message: 'The competitor content gap comes with the Growth and Authority SEO plans.' };
  const today = ymd(now);
  const last = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id)
    .query(`SELECT MAX(checked_for) AS d FROM arion.seo_content_gap_run WHERE site_id = @siteId`);
  const lastDay = ymd(last.recordset?.[0]?.d);
  if (lastDay && (Date.parse(today) - Date.parse(lastDay)) / 86400000 < CONTENT_GAP_FLOOR_DAYS) {
    return { ok: false, code: 'not_due', message: `Checked on ${lastDay}; the next check can run a week after that.` };
  }
  let runId;
  try {
    const c = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, site.tenant_id).input('siteId', sql.UniqueIdentifier, site.site_id)
      .input('day', sql.Date, today).input('by', sql.NVarChar(10), startedBy)
      .query(`INSERT INTO arion.seo_content_gap_run (tenant_id, site_id, checked_for, started_by) OUTPUT INSERTED.gap_run_id VALUES (@tenantId, @siteId, @day, @by)`);
    runId = c.recordset?.[0]?.gap_run_id;
  } catch (err) {
    if (err?.number === 2601 || err?.number === 2627) return { ok: false, code: 'not_due', message: 'Already checked today.' };
    throw err;
  }
  const finish = async (fields) => {
    await pool.request().input('id', sql.BigInt, runId)
      .input('state', sql.NVarChar(10), fields.state || 'done')
      .input('cr', sql.Int, fields.competitorsRead ?? null).input('cp', sql.Int, fields.competitorPages ?? null)
      .input('op', sql.Int, fields.ownPages ?? null).input('gf', sql.Int, fields.gapsFound ?? null)
      .input('note', sql.NVarChar(1000), fields.note ? String(fields.note).slice(0, 1000) : null)
      .query(`UPDATE arion.seo_content_gap_run SET state = @state, competitors_read = @cr, competitor_pages = @cp, own_pages = @op, gaps_found = @gf, note_plain = @note, finished_at = SYSDATETIMEOFFSET() WHERE gap_run_id = @id`);
  };
  try {
    const services = await (deps.servicesOf || servicesOf)(pool, { tenantId: site.tenant_id, siteId: site.site_id });
    if (!services.length) {
      await finish({ state: 'done', gapsFound: 0, note: 'No services are recorded for this business, so nothing can be compared.' });
      return { ok: true, gaps: [], message: 'No services are recorded for this business yet. Add them to the Business Profile, then check again.' };
    }
    const own = await (deps.ownPages || ownPages)(pool, site.site_id);
    const comps = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id)
      .query(`SELECT TOP (${LIMITS.competitors}) domain FROM arion.seo_competitor WHERE site_id = @siteId AND status = N'active' ORDER BY created_at`);
    const read = [];
    for (const c of comps.recordset || []) {
      const urls = await (deps.competitorUrls || competitorUrls)(c.domain, deps);
      read.push({ domain: bareHost(c.domain), urls });
    }
    // A competitor whose sitemap our reader could not read: its home page
    // through the paid fallback reader, and the site's own links on it
    // (Brandon, 22 Oct 2026; only for a site switched on, inside the cap).
    const unread = read.filter((c) => !c.urls.length && c.domain);
    let fallback = null;
    if (unread.length) {
      const homes = unread.map((c) => `https://${c.domain}/`);
      fallback = await (deps.fallbackRead || fallbackRead)(pool, site, homes, deps);
      for (const c of unread) {
        const got = fallback.pages.get(`https://${c.domain}/`);
        if (got) c.urls = sameSiteLinks(got, c.domain).slice(0, LIMITS.urlsPerCompetitor);
      }
    }
    const gaps = findGaps(services, own, read);
    for (const g of gaps) {
      await pool.request()
        .input('tenantId', sql.UniqueIdentifier, site.tenant_id).input('siteId', sql.UniqueIdentifier, site.site_id)
        .input('topic', sql.NVarChar(200), g.topic.slice(0, 200)).input('key', sql.NVarChar(200), g.topicKey.slice(0, 200))
        .input('svc', sql.NVarChar(200), g.topic.slice(0, 200)).input('comps', sql.NVarChar(2000), JSON.stringify(g.competitors).slice(0, 2000))
        .query(`MERGE arion.seo_content_gap WITH (HOLDLOCK) AS t
                USING (SELECT @siteId AS site_id, @key AS topic_key) AS s ON t.site_id = s.site_id AND t.topic_key = s.topic_key
                WHEN MATCHED THEN UPDATE SET topic = @topic, service_match = @svc, competitors_json = @comps, last_seen_at = SYSDATETIMEOFFSET(),
                     status = CASE WHEN t.status = N'covered' THEN N'open' ELSE t.status END
                WHEN NOT MATCHED THEN INSERT (tenant_id, site_id, topic, topic_key, service_match, competitors_json)
                     VALUES (@tenantId, @siteId, @topic, @key, @svc, @comps);`);
    }
    // A topic no longer a gap (the business has a page now) is marked covered.
    const keys = gaps.map((g) => g.topicKey);
    await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).input('keys', sql.NVarChar(sql.MAX), JSON.stringify(keys))
      .query(`UPDATE arion.seo_content_gap SET status = N'covered', status_changed_at = SYSDATETIMEOFFSET(), status_changed_by = N'Found a page on the next check'
               WHERE site_id = @siteId AND status IN (N'open', N'planned') AND topic_key NOT IN (SELECT value FROM OPENJSON(@keys))`);
    const competitorPages = read.reduce((s, c) => s + c.urls.length, 0);
    const fbNote = fallback && fallback.counts.sent ? ` ${fallback.counts.sent} competitor home page${fallback.counts.sent === 1 ? '' : 's'} read by the fallback reader (${fallback.counts.read} answered).` : '';
    const note = !read.length ? 'No competitors are tracked yet.' : competitorPages === 0 ? `No competitor sitemap could be read.${fbNote}` : !own.length ? 'Your own pages are read from the site audit, and no finished audit was found; every service a competitor has a page for is listed.' : null;
    await finish({ competitorsRead: read.length, competitorPages, ownPages: own.length, gapsFound: gaps.length, note });
    return { ok: true, gaps, message: note || `${gaps.length} topic${gaps.length === 1 ? '' : 's'} found.` };
  } catch (err) {
    await finish({ state: 'failed', note: err.message }).catch(() => {});
    throw err;
  }
}

/** What the Competitor content gap tab shows. */
export async function readContentGap(pool, { site, now = new Date() }) {
  const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
  const runs = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).query(`
    SELECT TOP 1 checked_for, state, competitors_read, competitor_pages, own_pages, gaps_found, note_plain, finished_at
      FROM arion.seo_content_gap_run WHERE site_id = @siteId ORDER BY checked_for DESC`);
  const run = runs.recordset?.[0] || null;
  const g = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).query(`
    SELECT content_gap_id, topic, service_match, competitors_json, status, first_seen_at, last_seen_at, status_changed_by
      FROM arion.seo_content_gap WHERE site_id = @siteId
     ORDER BY CASE status WHEN N'open' THEN 0 WHEN N'planned' THEN 1 WHEN N'covered' THEN 2 ELSE 3 END, last_seen_at DESC`);
  const lastDay = ymd(run?.checked_for);
  const nextDay = lastDay ? new Date(Date.parse(`${lastDay}T00:00:00Z`) + CONTENT_GAP_FLOOR_DAYS * 86400000).toISOString().slice(0, 10) : ymd(now);
  return {
    included: CONTENT_GAP_RUNGS.includes(rung),
    lastRun: run ? { day: lastDay, state: run.state, competitorsRead: run.competitors_read, competitorPages: run.competitor_pages, ownPages: run.own_pages, gapsFound: run.gaps_found, note: run.note_plain } : null,
    canCheckFrom: nextDay,
    gaps: (g.recordset || []).map((x) => {
      let comps = [];
      try { comps = JSON.parse(x.competitors_json) || []; } catch { comps = []; }
      return { id: Number(x.content_gap_id), topic: x.topic, service: x.service_match, competitors: comps, status: x.status, firstSeen: ymd(x.first_seen_at), lastSeen: ymd(x.last_seen_at), changedBy: x.status_changed_by };
    }),
  };
}

export async function setGapStatus(pool, { site, gapId, status, by }) {
  if (!['open', 'planned', 'dismissed'].includes(status)) return false;
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).input('id', sql.BigInt, gapId)
    .input('status', sql.NVarChar(10), status).input('by', sql.NVarChar(400), String(by || '').slice(0, 400) || null)
    .query(`UPDATE arion.seo_content_gap SET status = @status, status_changed_at = SYSDATETIMEOFFSET(), status_changed_by = @by WHERE site_id = @siteId AND content_gap_id = @id`);
  return (r.rowsAffected?.[0] || 0) > 0;
}

export default { stem, stemsOf, covers, locsOf, competitorUrls, findGaps, runContentGap, readContentGap, setGapStatus, CONTENT_GAP_RUNGS, CONTENT_GAP_FLOOR_DAYS, LIMITS };
