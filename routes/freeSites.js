// routes/freeSites.js — ARION Free on idasites.com: the doors (PLAN_IDA_WORK 7.8
// and 5.5). The screens are in the Portal, built to the mockup Brandon approved on
// 16 Nov 2026 (knowledge-base\walks\MOCKUP_FREE_SITES_2026-11-10.html): the free
// sign-up (pages/signup/FreeWebsiteSignup.tsx), Report this site
// (pages/public/ReportSitePage.tsx) and Founder > Free websites
// (pages/admin/FreeWebsitesPage.tsx). Both public forms carry the hidden field
// (lib/freeSites/signup.js TRAP_FIELD) next to the robot check.
//
// PUBLIC (open CORS, mounted before the Portal's CORS rule; every call from a
// visitor or a free website):
//   POST /public/free-sites/visit/:siteId    a free website's visit ping -> 204
//   GET  /public/free-sites/challenge         an ALTCHA challenge (report and sign-up forms)
//   POST /public/free-sites/report            { site, reason, details?, email?, altcha, company_website } -> 202
//                                             "Report this site": robot check, the hidden field, 5 an
//                                             hour from one place, one a day per site from one place;
//                                             IDA is told; a PERSON decides (no automatic take down).
// SIGN-UP (the Portal's CORS):
//   POST /onboarding/free-site               { email, businessName?, label?, altcha, company_website, signup_brand? }
//                                             -> { sessionId, next } (lib/freeSites/signup.js); next names
//                                             product=arion, because oliver-api never hears of this session
//                                             (its free_ ids are its own) and the Portal asked it first
//   GET  /onboarding/free-site/address?label= is this free address allowed and free
// IDA STAFF (middleware/requireFounder.js):
//   GET  /admin/free-sites/review            Founder > Free websites: one row per website to look at
//   POST /admin/free-sites/sites/:siteId/looks-fine    { note? }   -> a flagged site leaves the list
//   GET  /admin/free-sites/reports?status=open|actioned|dismissed
//   GET  /admin/free-sites/sites/:siteIdOrLabel        the site, its state and its audit trail
//   POST /admin/free-sites/sites/:siteId/take-down     { reason }  -> held, reports closed (actioned)
//   POST /admin/free-sites/sites/:siteId/put-back      { note }    -> its last real release back up
//   POST /admin/free-sites/reports/:reportId/dismiss   { note }    -> looked at, nothing wrong
//   GET  /admin/free-sites/bad-hosts | POST { host, reason }       the scan's list of bad hosts
// INTERNAL (x-arion-ingest-key, the arion-func timer):
//   POST /internal/free-sites/tick           { dryRun? } quiet sites rest, returning businesses wake
// OWNER ACTIVITY (middleware on /arion): somebody signed in to the business used
// ARION: the site's owner_seen_at, and a resting site wakes.

import express, { Router } from 'express';
import sql from 'mssql';
import { requireFounder } from '../middleware/requireFounder.js';
import { requireIngestKey } from './internal/seoAiTick.js';
import { issueChallenge, checkSolution, dbOnceStore } from '../lib/formRobotCheck.js';
import { checkRate, getClientIp } from '../lib/rateLimiter.js';
import * as FS from '../lib/freeSites/store.js';
import * as Life from '../lib/freeSites/lifecycle.js';
import { freeSignup, sourceHash, trapFilled, TRAP_FIELD } from '../lib/freeSites/signup.js';
import { labelIssue, freeSitesDomain } from '../lib/freeSites/rules.js';
import { signupBrandFor } from '../lib/brand.js';
import { queueNotification } from '../lib/notifyQueue.js';
import { houseAgencyTenantId } from '../lib/agency.js';
import { isLocalDatabase } from '../lib/websiteBuilder/aiDevStub.js';
import { actorEmail } from '../lib/actorOf.js';

export const freeSiteDeps = {
  getPool: async () => (await import('../db/servicesPool.js')).getServicesPool(),
  store: FS,
  life: Life,
  signup: (pool, input, opts) => freeSignup(pool, input, opts),
  issueChallenge: (a) => issueChallenge(a),
  checkRobot: (a) => checkSolution(a),
  onceStore: (pool) => dbOnceStore(pool, 'arion'),
  notify: (a) => queueNotification(a),
  env: () => process.env,
  /** Run without holding the request (a test awaits it). */
  background: (fn) => setImmediate(() => { fn().catch((e) => console.error('[freeSites] background', e?.message || e)); }),
};

const err = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Who did it, for the site's history ("kept with your name"). requireAuth puts the signed-in person on req.auth;
// req.user is only set by dev sign-in, so reading only req.user wrote 'IDA staff' for every take down,
// put back, dismiss, Looks fine and bad host (found clicking Founder > Free websites, 16 Nov 2026). Same order as
// routes/arion/siteDesign.js who().
export const who = (req) => req.auth?.email || req.auth?.preferred_username
  || (Array.isArray(req.auth?.emails) ? req.auth.emails[0] : null)
  || req.user?.email || req.user?.preferred_username || req.user?.name || req.auth?.name || req.auth?.oid || req.user?.oid || 'IDA staff';

export const REPORT_REASONS = Object.freeze(['phishing', 'scam', 'malware', 'spam', 'impersonation', 'illegal', 'adult', 'hate', 'other']);

/** "Acme.IDASites.com", "https://acme.idasites.com/x", "acme" -> "acme" (or null). Pure. */
export function labelFromSite(input, domain) {
  let s = String(input || '').trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
  const suffix = `.${domain}`;
  if (s.endsWith(suffix)) s = s.slice(0, -suffix.length);
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s) ? s : null;
}

const robotOk = (state, env) => state === 'ok' || (state === 'skipped' && String(env.NODE_ENV || '').toLowerCase() !== 'production' && isLocalDatabase(env));

/* ── PUBLIC ──────────────────────────────────────────────────────────────── */

const visitSeen = new Map(); // siteId -> last write (ms); one write per site every 10 minutes per process
export function _resetVisitSeen() { visitSeen.clear(); }

export function createFreeSitesPublicRouter() {
  const router = Router();
  router.use((req, res, next) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    // x-dev-tenant / x-dev-founder: the dev Portal's sign-in stand-in (Portal src/lib/devAuth.ts) adds them
    // to every localhost call, so without them the browser's preflight failed and the free sign-up and
    // Report this site could not be clicked on the dev stack. These routes never read them.
    res.set('Access-Control-Allow-Headers', 'Content-Type, x-dev-tenant, x-dev-founder');
    if (req.method === 'OPTIONS') return res.status(204).end();
    return next();
  });
  router.use(express.text({ type: ['text/plain'], limit: '8kb' }));
  router.use(express.json({ limit: '16kb' }));

  router.post('/visit/:siteId', async (req, res) => {
    res.status(204).end();
    const { siteId } = req.params;
    if (!GUID.test(siteId)) return;
    const now = Date.now();
    const last = visitSeen.get(siteId.toLowerCase()) || 0;
    if (now - last < 10 * 60 * 1000) return;
    visitSeen.set(siteId.toLowerCase(), now);
    if (visitSeen.size > 100_000) visitSeen.clear();
    try {
      const pool = await freeSiteDeps.getPool();
      await freeSiteDeps.store.stampVisit(pool, siteId);
    } catch (e) { console.warn('[public/free-sites/visit]', e.message); }
  });

  router.get('/challenge', async (req, res) => {
    try {
      const scope = req.query.scope === 'signup' ? 'free-site-signup' : 'free-site-report';
      const ch = await freeSiteDeps.issueChallenge({ scope });
      res.set('Cache-Control', 'no-store');
      if (!ch) return res.sendStatus(204);
      res.json(ch);
    } catch (e) {
      console.error('[public/free-sites/challenge]', e);
      err(res, 500, 'CHALLENGE_FAILED', 'The check could not start. Try again.');
    }
  });

  router.post('/report', async (req, res) => {
    const env = freeSiteDeps.env();
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch { body = {}; } }
    body = body && typeof body === 'object' ? body : {};
    const ip = getClientIp(req);
    const rate = checkRate({ key: `free-report:${ip}`, windowSec: 3600, maxHits: 5 });
    if (!rate.ok) { res.set('Retry-After', String(rate.retryAfter)); return err(res, 429, 'RATE_LIMITED', 'Too many reports from here. Please try again later.'); }
    // The hidden field: a robot filled it. Thanked like anybody (it learns nothing), never stored, nobody told.
    if (trapFilled(body[TRAP_FIELD])) return res.status(202).json({ data: { received: true } });
    const domain = freeSitesDomain(env);
    const label = labelFromSite(body.site, domain);
    if (!label) return err(res, 400, 'VALIDATION_ERROR', `Enter the website's address (it ends in .${domain}).`);
    const reason = String(body.reason || '').toLowerCase();
    if (!REPORT_REASONS.includes(reason)) return err(res, 400, 'VALIDATION_ERROR', 'Pick what is wrong with the website.');
    const details = String(body.details || '').trim().slice(0, 2000) || null;
    const email = String(body.email || '').trim().toLowerCase().slice(0, 320) || null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err(res, 400, 'VALIDATION_ERROR', 'That email address does not look right. Leave it empty if you prefer.');
    try {
      const pool = await freeSiteDeps.getPool();
      const robot = await freeSiteDeps.checkRobot({ raw: body.altcha || null, expected: true, env, once: freeSiteDeps.onceStore(pool) });
      if (!robotOk(robot.state, env)) return err(res, 400, 'ROBOT_CHECK_FAILED', 'We could not confirm you are a person. Reload the page and try again.');
      const hash = sourceHash(ip, env);
      // The same person reporting the same site again the same day is one report: thanked, not stored twice.
      if (await freeSiteDeps.store.recentReportsFrom(pool, { label, reporterHash: hash }) > 0) return res.status(202).json({ data: { received: true } });
      const site = await freeSiteDeps.store.findFreeSiteByLabel(pool, label);
      const reportId = await freeSiteDeps.store.insertReport(pool, { siteId: site?.site_id || null, label, reason, details, email, reporterHash: hash });
      if (site) {
        await freeSiteDeps.store.recordEvent(pool, { siteId: site.site_id, tenantId: site.tenant_id, kind: 'reported', reason, by: 'a visitor', detail: { reportId, details: details ? details.slice(0, 300) : null } }).catch(() => {});
      }
      freeSiteDeps.background(() => tellIda(pool, { label, reason, details, siteId: site?.site_id || null, env }));
      res.status(202).json({ data: { received: true } });
    } catch (e) {
      console.error('[public/free-sites/report]', e);
      err(res, 500, 'INTERNAL_ERROR', 'The report could not be sent. Try again in a minute.');
    }
  });

  return router;
}

/** IDA hears about a report at once (the platform outbox, once per site a day). */
async function tellIda(pool, { label, reason, details, siteId, env }) {
  const to = String(env.FREE_SITE_REPORTS_EMAIL || env.SPAM_MONITOR_IA_EMAIL || env.SITE_REQUEST_NOTIFY_EMAIL || '').trim();
  if (!to) { console.warn('[freeSites] a site was reported and no address is set to tell (FREE_SITE_REPORTS_EMAIL)'); return; }
  const domain = freeSitesDomain(env);
  const day = new Date().toISOString().slice(0, 10);
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  await freeSiteDeps.notify({
    pool, tenantId: houseAgencyTenantId(env), to, categoryKey: 'owner_alerts', ruleKey: 'free_site_reported',
    subject: `A free website was reported: ${label}.${domain} (${reason})`,
    bodyHtml: `<p>Somebody reported <strong>${esc(label)}.${esc(domain)}</strong> for <strong>${esc(reason)}</strong>.</p>${details ? `<p>${esc(details)}</p>` : ''}<p>${siteId ? 'Open the free websites review list to take it down or dismiss the report.' : 'No free website has that address.'}</p>`,
    bodyText: `Somebody reported ${label}.${domain} for ${reason}.${details ? `\n\n${details}` : ''}`,
    sourceProduct: 'arion', sourceEntityType: 'free_site_report', sourceEntityId: siteId, dedupeKey: `free-site-report:${label}:${day}`,
  });
}

/* ── SIGN-UP ─────────────────────────────────────────────────────────────── */

export function createFreeSiteSignupRouter() {
  const router = Router();

  router.get('/address', async (req, res) => {
    const env = freeSiteDeps.env();
    const label = String(req.query.label || '').trim().toLowerCase();
    const issue = labelIssue(label);
    if (issue) return res.json({ data: { label, available: false, problem: issue.reason } });
    try {
      const pool = await freeSiteDeps.getPool();
      const taken = !!(await freeSiteDeps.store.findFreeSiteByLabel(pool, label));
      res.json({ data: { label, address: `${label}.${freeSitesDomain(env)}`, available: !taken, problem: taken ? 'Another website has that address. Try another.' : null } });
    } catch (e) {
      console.error('[onboarding/free-site/address]', e);
      err(res, 500, 'INTERNAL_ERROR', 'Something went wrong on our side. Try again in a minute.');
    }
  });

  router.post('/', async (req, res) => {
    const env = freeSiteDeps.env();
    const ip = getClientIp(req);
    const rate = checkRate({ key: `free-signup:${ip}`, windowSec: 3600, maxHits: 10 });
    if (!rate.ok) { res.set('Retry-After', String(rate.retryAfter)); return err(res, 429, 'RATE_LIMITED', 'Too many sign-ups from here. Please try again later.'); }
    const brand = signupBrandFor(req.body?.signup_brand, req, env);
    if (!brand.ok) return err(res, 400, 'VALIDATION_ERROR', 'That sign-up address is not one we know. Reload the page and try again.');
    try {
      const pool = await freeSiteDeps.getPool();
      const out = await freeSiteDeps.signup(pool, {
        email: req.body?.email, businessName: req.body?.businessName, label: req.body?.label, altcha: req.body?.altcha, trap: req.body?.[TRAP_FIELD], signupBrand: brand.key, ip,
      }, { env });
      if (!out.ok) return err(res, out.status, out.code, out.message);
      res.status(201).json({ data: { sessionId: out.sessionId, label: out.label, next: `/pricing/onboarding?session_id=${encodeURIComponent(out.sessionId)}&product=arion`, verifyEmail: true } });
    } catch (e) {
      console.error('[onboarding/free-site]', e);
      err(res, 500, 'INTERNAL_ERROR', 'Something went wrong on our side. Try again in a minute.');
    }
  });

  return router;
}

/* ── IDA STAFF ───────────────────────────────────────────────────────────── */

function siteView(s) {
  return {
    siteId: s.site_id, tenantId: s.tenant_id, label: s.free_address || null, freeSite: !!s.free_site, state: s.free_state || 'active',
    stateSince: s.free_state_at || null, lastVisitAt: s.last_visit_at || null, ownerSeenAt: s.owner_seen_at || null, tier: s.arion_tier || 'lite',
  };
}

/**
 * One row of Founder > Free websites, or null when nothing is left to look at. Pure.
 *   why     the words in the Why column (mockup screen 4)
 *   action  what the row's buttons are: report (Take down, Dismiss), flagged (Take down,
 *           Looks fine), held (See the page), resting (none), taken_down (Put back)
 */
export function reviewRow(r) {
  const state = r.free_state || 'active';
  const openReports = Number(r.open_reports || 0);
  const base = {
    siteId: r.site_id, tenantId: r.tenant_id, label: r.free_address || null, state, stateSince: r.free_state_at || null,
    openReports, reportId: r.report_id || null,
  };
  const quote = (t) => (t ? ` "${String(t).slice(0, 200)}"` : '');
  if (state === 'taken_down') {
    return { ...base, kind: 'taken_down', action: 'taken_down', at: r.free_state_at || null, why: `Taken down${r.taken_down_by ? ` by ${r.taken_down_by}` : ''}: ${r.taken_down_reason || 'no reason kept'}` };
  }
  if (openReports > 0) {
    return { ...base, kind: 'reported', action: 'report', at: r.reported_at || null, why: `Reported: ${r.report_reason || 'other'}.${quote(r.report_details)}`.trim() };
  }
  if (r.scan_kind === 'scan_blocked' && Number(r.published_since_scan || 0) === 0 && state !== 'sleeping') {
    return { ...base, kind: 'held', action: 'held', at: r.scan_at || null, state: 'not_published', why: `Held by the scan: ${r.scan_reason || 'a page the scan stopped'}` };
  }
  if (r.scan_kind === 'scan_review' && state === 'active') {
    return { ...base, kind: 'flagged', action: 'flagged', at: r.scan_at || null, why: `Flagged by the scan: ${r.scan_reason || 'a page to look at'}` };
  }
  if (state === 'sleeping') {
    return { ...base, kind: 'resting', action: 'resting', at: r.free_state_at || null, why: 'Resting: no visits and no sign-in for 90 days' };
  }
  return null;
}

export function createFreeSitesAdminRouter() {
  const router = Router();
  router.use('/free-sites', requireFounder);

  router.get('/free-sites/reports', async (req, res) => {
    const status = ['open', 'actioned', 'dismissed'].includes(req.query.status) ? req.query.status : 'open';
    try {
      const pool = await freeSiteDeps.getPool();
      const rows = await freeSiteDeps.store.listReports(pool, { status, limit: Number(req.query.limit) || 100 });
      res.json({ data: rows.map((r) => ({
        reportId: r.report_id, siteId: r.site_id, label: r.label, reason: r.reason, details: r.details, reporterEmail: r.reporter_email,
        status: r.status, handledBy: r.handled_by, handledAt: r.handled_at, note: r.handled_note, createdAt: r.created_at,
        siteState: r.free_state || null, openForSite: Number(r.open_for_site || 0),
      })) });
    } catch (e) { console.error('[admin/free-sites/reports]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
  });

  // Founder > Free websites (MOCKUP_FREE_SITES screen 4): one row per website a person should look at.
  router.get('/free-sites/review', async (req, res) => {
    try {
      const pool = await freeSiteDeps.getPool();
      const rows = await freeSiteDeps.store.reviewList(pool, { limit: Number(req.query.limit) || 200 });
      res.json({ data: { domain: freeSitesDomain(freeSiteDeps.env()), rows: rows.map(reviewRow).filter(Boolean) } });
    } catch (e) { console.error('[admin/free-sites/review]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
  });

  // Looks fine: IDA staff looked at a website the scan flagged; it leaves the list until the scan flags it again.
  router.post('/free-sites/sites/:siteId/looks-fine', express.json(), async (req, res) => {
    if (!GUID.test(req.params.siteId)) return err(res, 400, 'VALIDATION_ERROR', 'siteId is not an id');
    const note = String(req.body?.note || '').trim().slice(0, 1000) || 'Looked at: nothing wrong.';
    try {
      const pool = await freeSiteDeps.getPool();
      const site = await freeSiteDeps.store.getSite(pool, req.params.siteId);
      if (!site || !site.free_site) return err(res, 404, 'NOT_FOUND', 'No free website with that id.');
      await freeSiteDeps.store.recordEvent(pool, { siteId: site.site_id, tenantId: site.tenant_id, kind: 'review_cleared', reason: note, by: who(req) });
      res.json({ data: { cleared: true } });
    } catch (e) { console.error('[admin/free-sites/looks-fine]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
  });

  const loadSite = async (pool, key) => (GUID.test(key) ? freeSiteDeps.store.getSite(pool, key) : freeSiteDeps.store.findFreeSiteByLabel(pool, key));

  router.get('/free-sites/sites/:key', async (req, res) => {
    try {
      const pool = await freeSiteDeps.getPool();
      const site = await loadSite(pool, String(req.params.key).toLowerCase());
      if (!site) return err(res, 404, 'NOT_FOUND', 'No website with that id or address.');
      const events = await freeSiteDeps.store.listEvents(pool, site.site_id, 100);
      res.json({ data: { site: siteView(site), events: events.map((e) => ({ id: String(e.event_id), kind: e.kind, reason: e.reason, by: e.by_who, at: e.created_at })) } });
    } catch (e) { console.error('[admin/free-sites/site]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
  });

  router.post('/free-sites/sites/:siteId/take-down', express.json(), async (req, res) => {
    if (!GUID.test(req.params.siteId)) return err(res, 400, 'VALIDATION_ERROR', 'siteId is not an id');
    const reason = String(req.body?.reason || '').trim().slice(0, 1000);
    if (reason.length < 3) return err(res, 400, 'VALIDATION_ERROR', 'Say why the website is taken down.');
    try {
      const pool = await freeSiteDeps.getPool();
      const site = await freeSiteDeps.store.getSite(pool, req.params.siteId);
      if (!site || !site.free_site) return err(res, 404, 'NOT_FOUND', 'No free website with that id.');
      const out = await freeSiteDeps.life.takeDown(pool, site, { by: who(req), reason });
      if (!out.ok) return err(res, 409, 'NOT_DONE', out.reason);
      res.json({ data: out });
    } catch (e) { console.error('[admin/free-sites/take-down]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
  });

  router.post('/free-sites/sites/:siteId/put-back', express.json(), async (req, res) => {
    if (!GUID.test(req.params.siteId)) return err(res, 400, 'VALIDATION_ERROR', 'siteId is not an id');
    const note = String(req.body?.note || '').trim().slice(0, 1000);
    if (note.length < 3) return err(res, 400, 'VALIDATION_ERROR', 'Say why the website is put back.');
    try {
      const pool = await freeSiteDeps.getPool();
      const site = await freeSiteDeps.store.getSite(pool, req.params.siteId);
      if (!site || !site.free_site) return err(res, 404, 'NOT_FOUND', 'No free website with that id.');
      const out = await freeSiteDeps.life.restore(pool, site, { by: who(req), note });
      if (!out.ok) return err(res, 409, 'NOT_DONE', out.reason);
      res.json({ data: out });
    } catch (e) { console.error('[admin/free-sites/put-back]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
  });

  router.post('/free-sites/reports/:reportId/dismiss', express.json(), async (req, res) => {
    if (!GUID.test(req.params.reportId)) return err(res, 400, 'VALIDATION_ERROR', 'reportId is not an id');
    try {
      const pool = await freeSiteDeps.getPool();
      const r = await pool.request().input('id', sql.UniqueIdentifier, req.params.reportId)
        .query('SELECT TOP 1 report_id, site_id, label FROM arion.free_site_report WHERE report_id = @id');
      const rep = r.recordset[0];
      if (!rep) return err(res, 404, 'NOT_FOUND', 'No such report.');
      const note = String(req.body?.note || '').trim().slice(0, 1000) || 'Looked at: nothing wrong.';
      const closed = await freeSiteDeps.store.closeReports(pool, { siteId: rep.site_id, label: rep.label, status: 'dismissed', by: who(req), note });
      if (rep.site_id) await freeSiteDeps.store.recordEvent(pool, { siteId: rep.site_id, kind: 'report_closed', reason: note, by: who(req), detail: { closed } });
      res.json({ data: { closed } });
    } catch (e) { console.error('[admin/free-sites/dismiss]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
  });

  router.get('/free-sites/bad-hosts', async (req, res) => {
    try {
      const pool = await freeSiteDeps.getPool();
      res.json({ data: await freeSiteDeps.store.listBadHosts(pool) });
    } catch (e) { console.error('[admin/free-sites/bad-hosts]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
  });

  router.post('/free-sites/bad-hosts', express.json(), async (req, res) => {
    const host = String(req.body?.host || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#:].*$/, '');
    if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return err(res, 400, 'VALIDATION_ERROR', 'Enter a host name, like bad-example.com.');
    try {
      const pool = await freeSiteDeps.getPool();
      await freeSiteDeps.store.addBadHost(pool, { host, reason: String(req.body?.reason || '').slice(0, 400) || null, by: who(req) });
      res.status(201).json({ data: { host } });
    } catch (e) { console.error('[admin/free-sites/bad-hosts POST]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
  });

  return router;
}

/* ── INTERNAL ────────────────────────────────────────────────────────────── */

export function createFreeSitesInternalRouter() {
  const router = Router();
  router.post('/tick', requireIngestKey, async (req, res) => {
    const env = freeSiteDeps.env();
    if (env.FREE_SITES_SLEEP_DISABLED === 'true') return res.json({ data: { skipped: true, reason: 'FREE_SITES_SLEEP_DISABLED' }, summary: { notes: ['The free websites check is switched off.'], more: false } });
    try {
      const pool = await freeSiteDeps.getPool();
      const out = await freeSiteDeps.life.tick(pool, { dryRun: req.body?.dryRun === true });
      // summary: what arion-func's ringTick reads (src/shared/ringTick.js).
      res.json({ data: out, summary: { slept: out.slept.length, woke: out.woke.length, warned: (out.warned || []).length, failed: out.failed.length, dryRun: out.dryRun, more: false } });
    } catch (e) {
      console.error('[internal/free-sites/tick]', e);
      err(res, 500, 'INTERNAL_ERROR', 'The free websites check did not run.');
    }
  });
  return router;
}

/* ── OWNER ACTIVITY ──────────────────────────────────────────────────────── */

const ownerSeen = new Map(); // tenantId -> last stamp (ms), one write per business every 10 minutes per process
export function _resetOwnerSeen() { ownerSeen.clear(); }

/**
 * Somebody signed in to the business used ARION (never IDA's read-only view-as):
 * stamp it, and wake a resting free website. Never holds or fails the request.
 */
export function freeSiteOwnerSeen() {
  return (req, res, next) => {
    next();
    const tenantId = req.tenant?.tenantId;
    if (!tenantId || req.viewAsReadOnly) return;
    const key = String(tenantId).toLowerCase();
    const now = Date.now();
    if (now - (ownerSeen.get(key) || 0) < 10 * 60 * 1000) return;
    ownerSeen.set(key, now);
    if (ownerSeen.size > 50_000) ownerSeen.clear();
    freeSiteDeps.background(async () => {
      const pool = await freeSiteDeps.getPool();
      const sleeping = await freeSiteDeps.store.stampOwnerSeen(pool, tenantId);
      for (const siteId of sleeping) {
        const site = await freeSiteDeps.store.getSite(pool, siteId);
        if (site && site.free_state === 'sleeping') await freeSiteDeps.life.wake(pool, site, { by: actorEmail(req) || 'owner', reason: 'the business used ARION' });
      }
    });
  };
}

export default { createFreeSitesPublicRouter, createFreeSiteSignupRouter, createFreeSitesAdminRouter, createFreeSitesInternalRouter, freeSiteOwnerSeen, labelFromSite, reviewRow };
