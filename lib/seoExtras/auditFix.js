// lib/seoExtras/auditFix.js - SEO > Site Audit > Issues: Fix it / Approve /
// How to (the replacement read-through, 10 Oct 2026, extra 5; the 7 Oct
// playbook section 5's three classes).
//
//   A  Fix it   SAFE AND REVERSIBLE, worked out by our own code with no new
//               words: a description over 160 characters is cut at a word
//               (at a sentence end where one fits); a title over 60 that ends
//               in " | Site name" (or " - ", " – ") loses that ending when what
//               is left is 30 to 60 characters. The owner sees the new value
//               before clicking. Applied through the IA plugin (Rank Math's own
//               fields), READ BACK, the cache purged, the value before kept so
//               Undo puts it back.
//   B  Approve  new words are needed (a title or description that is missing,
//               too short, too long without a site-name ending, or the same as
//               another page's): a model proposes them (arion.seo_fix_draft,
//               metered; our own length rules check every proposal), the owner
//               edits or accepts, then it is applied and read back as above.
//   C  How to   everything else: the audit rule's own plain instruction.
//
// Only a WordPress site with the IA plugin connected can be changed from here;
// any other site shows How to.

import sql from 'mssql';
import { fetchPages, fetchPageSeo, writePageSeo } from '../websiteBuilder/pageClient.js';
import { pluginPost } from '../pluginClient.js';
import { hasSiteToken } from '../siteSecretsAtRest.js';
import { askForWords, firstJson } from './words.js';
import { safeFetch } from '../audit/safeFetch.js';
import { decodeEntities } from '../audit/checks.js';

export const LIMITS = Object.freeze({ titleMin: 30, titleMax: 60, descriptionMin: 70, descriptionMax: 160 });

/** issue key -> { cls, field }. Anything not here is How to (C). */
export const FIXES = Object.freeze({
  description_long: Object.freeze({ cls: 'A', field: 'description' }),
  title_long: Object.freeze({ cls: 'A', field: 'title' }),
  title_missing: Object.freeze({ cls: 'B', field: 'title' }),
  title_short: Object.freeze({ cls: 'B', field: 'title' }),
  title_duplicate: Object.freeze({ cls: 'B', field: 'title' }),
  description_missing: Object.freeze({ cls: 'B', field: 'description' }),
  description_short: Object.freeze({ cls: 'B', field: 'description' }),
  description_duplicate: Object.freeze({ cls: 'B', field: 'description' }),
});

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** A description cut to 160 at a sentence end (when one leaves 70+) or a word. Pure; null when nothing to do. */
export function trimDescription(text, max = LIMITS.descriptionMax, min = LIMITS.descriptionMin) {
  const s = clean(text);
  if (s.length <= max) return null;
  const head = s.slice(0, max + 1);
  const sentenceEnd = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '));
  if (sentenceEnd + 1 >= min) return head.slice(0, sentenceEnd + 1).trim();
  const word = head.lastIndexOf(' ');
  const cut = (word >= min ? head.slice(0, word) : s.slice(0, max)).replace(/[\s,;:–—-]+$/, '');
  return cut.length >= min ? cut : null;
}

/** A title without its " | Site name" ending, when that leaves 30 to 60. Pure; null otherwise. */
export function dropTitleEnding(text, min = LIMITS.titleMin, max = LIMITS.titleMax) {
  const s = clean(text);
  if (s.length <= max) return null;
  const m = /^(.*\S)\s+[|\-–—·•]\s+[^|\-–—·•]+$/.exec(s);
  if (!m) return null;
  const left = m[1].trim();
  return left.length >= min && left.length <= max ? left : null;
}

/** Does a value pass our length rules for its field? Pure. */
export function validFor(field, value) {
  const n = clean(value).length;
  if (field === 'title') return n >= LIMITS.titleMin && n <= LIMITS.titleMax;
  if (field === 'description') return n >= LIMITS.descriptionMin && n <= LIMITS.descriptionMax;
  return n > 0;
}

/** The class a finding gets for this site. Pure. */
export function classFor(issueKey, { canWrite }) {
  const f = FIXES[issueKey];
  if (!f || !canWrite) return { cls: 'C', field: null };
  return { cls: f.cls, field: f.field };
}

/** Can this site be changed from here (WordPress with the IA plugin token)? Pure. */
export function canWriteSite(site) {
  return !!(site && (hasSiteToken(site) || site.site_token_hash) && site.domain);
}

/** A page's address without scheme, host or trailing slash; the query kept ("/?page_id=38" is not the home page). Pure. */
export const pathKey = (u) => {
  try { const x = new URL(u); return `${x.pathname.replace(/\/+$/, '').toLowerCase() || '/'}${x.search}`; } catch { return null; }
};

/** The WordPress page id for an audited address, from the plugin's page list. */
export async function pageIdFor(site, url, deps = {}) {
  const res = await (deps.fetchPages || fetchPages)(site);
  if (!res.ok) return { ok: false, message: res.message || 'Your website could not be asked for its pages.' };
  const want = pathKey(url);
  const pages = Array.isArray(res.data?.pages) ? res.data.pages : [];
  const hit = pages.find((p) => p.permalink && pathKey(p.permalink) === want);
  return hit ? { ok: true, pageId: Number(hit.page_id), title: hit.title } : { ok: false, message: 'This address is not a page or post the website lists, so it cannot be changed from here.' };
}

/**
 * What the button would do, before it is clicked.
 * Answers { cls, field, pageId, before, after, wordedBy, message? }.
 */
export async function previewFix(pool, { site, issueKey, url, userId = null, deps = {} }) {
  const { cls, field } = classFor(issueKey, { canWrite: canWriteSite(site) });
  if (cls === 'C') return { cls, field: null };
  const page = await pageIdFor(site, url, deps);
  if (!page.ok) return { cls: 'C', field: null, message: page.message };
  const cur = await (deps.fetchPageSeo || fetchPageSeo)(site, page.pageId);
  if (!cur.ok) return { cls: 'C', field: null, message: cur.message || 'The page\'s search settings could not be read.' };
  const before = clean(cur.data?.seo?.[field] ?? '');
  if (cls === 'A') {
    const after = field === 'description' ? trimDescription(before) : dropTitleEnding(before);
    if (after && validFor(field, after)) return { cls: 'A', field, pageId: page.pageId, before, after, wordedBy: 'rules' };
  }
  // B: a model proposes words; our own rules check them; the owner decides.
  const words = await askForWords({
    pool, tenantId: site.tenant_id, userId, actionType: 'arion.seo_fix_draft', callImpl: deps.callImpl || null,
    meta: { issueKey, url },
    prompt: {
      system: `You write the search ${field} for one web page of a small local business. ${field === 'title' ? `30 to 60 characters: what the page offers and where.` : `70 to 160 characters: what the page offers, for whom, and a reason to click.`} Plain words, no hype, no ALL CAPS, no emoji. Use only the facts given. Answer ONLY with JSON: {"value": "..."}.`,
      user: JSON.stringify({ page: { address: url, title: page.title, currentTitle: clean(cur.data?.seo?.title), currentDescription: clean(cur.data?.seo?.description) }, problem: issueKey }),
      maxTokens: 200,
    },
  });
  const j = words.ok ? firstJson(words.text) : null;
  const proposed = j && typeof j.value === 'string' ? clean(j.value) : '';
  return {
    cls: 'B', field, pageId: page.pageId, before,
    after: validFor(field, proposed) ? proposed : '',
    wordedBy: validFor(field, proposed) ? 'model' : null,
    message: validFor(field, proposed) ? null : 'Write it in your own words below; it is checked for length before it is saved.',
  };
}

async function writeAndReadBack(site, pageId, field, value, deps) {
  const w = await (deps.writePageSeo || writePageSeo)(site, pageId, { [field]: value });
  if (!w.ok) return { ok: false, message: w.message || 'Your website did not take the change.' };
  const back = await (deps.fetchPageSeo || fetchPageSeo)(site, pageId);
  const now = clean(back.ok ? back.data?.seo?.[field] : '');
  const same = back.ok && now === clean(value);
  await (deps.pluginPost || pluginPost)(site, '/purge-cache', {}).catch(() => null);
  return same ? { ok: true } : { ok: false, readBackFailed: true, message: 'The website answered, but reading the page back did not show the new value.' };
}

/**
 * Does the live page, fetched logged out like a search engine, show the value?
 * (The playbook's last step: the plugin can hold a value a page never prints:
 * a cached page, or an SEO plugin that is not writing its tags.) Never throws:
 * true, false, or null when the page could not be read.
 */
export async function liveShows(url, field, value, { fetchImpl = safeFetch } = {}) {
  try {
    const sep = String(url).includes('?') ? '&' : '?';
    const res = await fetchImpl(`${url}${sep}ia_check=${Date.now()}`, { htmlOnly: true, timeoutMs: 8000 });
    if (!res || res.status >= 400) return null;
    const html = Buffer.isBuffer(res.body) ? res.body.toString('utf8') : String(res.body || '');
    const want = clean(value).toLowerCase();
    if (field === 'title') {
      const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
      return !!m && clean(decodeEntities(m[1])).toLowerCase().includes(want);
    }
    const tags = html.match(/<meta[^>]+>/gi) || [];
    return tags.some((t) => /name=["']description["']/i.test(t) && clean(decodeEntities((/content=["']([^"']*)["']/i.exec(t) || [])[1] || '')).toLowerCase() === want);
  } catch { return null; }
}

/**
 * Apply a Fix it (A) or an approved (B) change; record it with the value before.
 * Answers { ok, fixId, message }.
 */
export async function applyFix(pool, { site, issueKey, url, field, value, by, userId, deps = {} }) {
  const f = FIXES[issueKey];
  if (!f || f.field !== field || !canWriteSite(site)) return { ok: false, code: 'not_fixable', message: 'This finding cannot be changed from here; follow How to.' };
  const v = clean(value);
  if (!validFor(field, v)) {
    return { ok: false, code: 'not_valid', message: field === 'title' ? 'A search title needs 30 to 60 characters.' : 'A description needs 70 to 160 characters.' };
  }
  const page = await pageIdFor(site, url, deps);
  if (!page.ok) return { ok: false, code: 'no_page', message: page.message };
  const cur = await (deps.fetchPageSeo || fetchPageSeo)(site, page.pageId);
  if (!cur.ok) return { ok: false, code: 'not_read', message: cur.message || 'The page\'s search settings could not be read.' };
  const before = clean(cur.data?.seo?.[field] ?? '');
  // Class A is only what our own rule produces from the value on the page now.
  if (f.cls === 'A') {
    const expected = field === 'description' ? trimDescription(before) : dropTitleEnding(before);
    if (expected !== v) return { ok: false, code: 'changed', message: 'The page changed since this was worked out. Reload and try again.' };
  }
  const done = await writeAndReadBack(site, page.pageId, field, v, deps);
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, site.tenant_id).input('siteId', sql.UniqueIdentifier, site.site_id)
    .input('issue', sql.NVarChar(80), issueKey).input('url', sql.NVarChar(1000), String(url).slice(0, 1000))
    .input('pageId', sql.Int, page.pageId).input('field', sql.NVarChar(20), field)
    .input('before', sql.NVarChar(2000), before.slice(0, 2000)).input('after', sql.NVarChar(2000), v.slice(0, 2000))
    .input('cls', sql.Char(1), f.cls).input('state', sql.NVarChar(10), done.ok ? 'applied' : 'failed')
    .input('rb', sql.Bit, done.ok ? 1 : 0).input('err', sql.NVarChar(1000), done.ok ? null : String(done.message).slice(0, 1000))
    .input('by', sql.NVarChar(400), String(by || '').slice(0, 400) || null).input('uid', sql.UniqueIdentifier, userId || null)
    .query(`INSERT INTO arion.seo_fix (tenant_id, site_id, issue_key, url, wp_page_id, field, value_before, value_after, fix_class, state, read_back_ok, error_plain, decided_at, decided_by, decided_by_user_id)
            OUTPUT INSERTED.seo_fix_id
            VALUES (@tenantId, @siteId, @issue, @url, @pageId, @field, @before, @after, @cls, @state, @rb, @err, SYSDATETIMEOFFSET(), @by, @uid)`);
  const fixId = Number(r.recordset?.[0]?.seo_fix_id);
  if (!done.ok) return { ok: false, fixId, code: 'not_applied', message: done.message };
  const live = await (deps.liveShows || liveShows)(url, field, v);
  const tail = live === true ? ' The live page shows it.'
    : live === false ? ' The live page does not show it yet: the page may still be cached, or the SEO plugin on the website is not printing it. Ask us to check the website.'
      : '';
  return { ok: true, fixId, liveShows: live, message: `Changed on your website and read back.${tail} Undo puts the old value back.` };
}

/** Put the value before back. */
export async function undoFix(pool, { site, fixId, by, deps = {} }) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).input('id', sql.BigInt, fixId)
    .query(`SELECT seo_fix_id, wp_page_id, field, value_before, state FROM arion.seo_fix WHERE site_id = @siteId AND seo_fix_id = @id`);
  const f = r.recordset?.[0];
  if (!f) return { ok: false, code: 'not_found', message: 'That change was not found.' };
  if (f.state !== 'applied') return { ok: false, code: 'not_applied', message: 'Only a change that was applied can be undone.' };
  const done = await writeAndReadBack(site, f.wp_page_id, f.field, f.value_before || '', deps);
  if (!done.ok) return { ok: false, code: 'not_undone', message: done.message };
  await pool.request().input('id', sql.BigInt, fixId).input('by', sql.NVarChar(400), String(by || '').slice(0, 400) || null)
    .query(`UPDATE arion.seo_fix SET state = N'undone', undone_at = SYSDATETIMEOFFSET(), decided_by = COALESCE(decided_by, @by) WHERE seo_fix_id = @id`);
  return { ok: true, message: 'The old value is back on your website.' };
}

/**
 * The latest finished audit's findings, each with its button: Fix it / Approve
 * (one row per page) for what can be changed here, How to (one row per kind of
 * finding, with the audit rule's own words) for the rest.
 */
export async function listFindings(pool, { site, limit = 200 }) {
  const run = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id)
    .query(`SELECT TOP 1 audit_run_id, finished_at, summary_json FROM arion.seo_audit_run WHERE site_id = @siteId AND status = N'finished' ORDER BY finished_at DESC`);
  const r0 = run.recordset?.[0];
  if (!r0) return { auditDay: null, canWrite: canWriteSite(site), fixable: [], howTo: [] };
  let types = [];
  try { types = (JSON.parse(r0.summary_json || '{}') || {}).issueTypes || []; } catch { types = []; }
  const words = new Map(types.map((t) => [t.key, t]));
  const rows = await pool.request().input('run', sql.BigInt, r0.audit_run_id).input('limit', sql.Int, limit)
    .query(`SELECT TOP (@limit) issue_key, url, severity, detail_plain FROM arion.seo_audit_issue WHERE audit_run_id = @run
             ORDER BY CASE severity WHEN N'error' THEN 0 WHEN N'warning' THEN 1 ELSE 2 END, issue_key, url`);
  const canWrite = canWriteSite(site);
  const applied = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id)
    .query(`SELECT url, field, MAX(seo_fix_id) AS fix_id FROM arion.seo_fix WHERE site_id = @siteId AND state = N'applied' GROUP BY url, field`);
  const done = new Map((applied.recordset || []).map((x) => [`${x.url}|${x.field}`, Number(x.fix_id)]));
  const fixable = [];
  const howTo = new Map();
  for (const x of rows.recordset || []) {
    const c = classFor(x.issue_key, { canWrite });
    const w = words.get(x.issue_key) || {};
    if (c.cls === 'C') {
      const h = howTo.get(x.issue_key) || { issueKey: x.issue_key, name: w.name || x.issue_key.replace(/_/g, ' '), severity: x.severity, fix: w.fix || null, pages: 0, examples: [] };
      h.pages += 1;
      if (h.examples.length < 3) h.examples.push(x.url);
      howTo.set(x.issue_key, h);
    } else {
      fixable.push({ issueKey: x.issue_key, name: w.name || x.issue_key.replace(/_/g, ' '), severity: x.severity, url: x.url, cls: c.cls, field: c.field, fix: w.fix || null, appliedFixId: done.get(`${x.url}|${c.field}`) || null });
    }
  }
  return { auditDay: r0.finished_at, canWrite, fixable, howTo: [...howTo.values()] };
}

/** The changes made from Site Audit, newest first. */
export async function listFixes(pool, { site, limit = 50 }) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).input('limit', sql.Int, limit)
    .query(`SELECT TOP (@limit) seo_fix_id, issue_key, url, field, value_before, value_after, fix_class, state, read_back_ok, error_plain, decided_at, decided_by, undone_at
              FROM arion.seo_fix WHERE site_id = @siteId ORDER BY proposed_at DESC`);
  return (r.recordset || []).map((x) => ({
    id: Number(x.seo_fix_id), issueKey: x.issue_key, url: x.url, field: x.field, before: x.value_before, after: x.value_after,
    cls: x.fix_class, state: x.state, readBack: x.read_back_ok === true || Number(x.read_back_ok) === 1, error: x.error_plain,
    decidedAt: x.decided_at, decidedBy: x.decided_by, undoneAt: x.undone_at,
  }));
}

export default { liveShows, LIMITS, FIXES, trimDescription, dropTitleEnding, validFor, classFor, canWriteSite, pageIdFor, previewFix, applyFix, undoFix, listFixes, listFindings };
