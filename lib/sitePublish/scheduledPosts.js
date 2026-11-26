// lib/sitePublish/scheduledPosts.js - a Website Studio site publishes itself when a post's date comes
// (D-NEWSLETTER-STUDIO-POST-WAITS-FOR-PUBLISH + D-SCHEDULED-POSTS-WORDPRESS-ONLY, 20 Nov 2026).
//
// Brandon, 20 Nov 2026 (verbatim, the acceptance test): "the flow should be I write the newsletter, I hit
// approve the newsletter studio picks up the first available non-sent approved newsletter during it's
// scheduled time and then the posts also get scheduled. ... So we need to be able to do exactly what I'm
// doing, write all my blog posts for the month of december and then schedule them to be published."
//
// WHY. A Website Studio site (arion.site.publish_mode 'static') is compiled HTML on a CDN and only changed
// when someone pressed Publish now in the Portal. So a newsletter issue the scheduler saved published at its
// website time (LUMEN newsletterSchedule -> /internal/newsletter-post -> lib/sitePosts/newsletterPost.js)
// and a planned blog post at its date (lib/contentPlan/studioPosts.js) never reached the live site. The
// Studio migration dropped what WordPress did by itself (a Gate D miss, register 20 Nov).
//
// EVERY MINUTE (startScheduledPostsPublisher, in this process; POST /internal/site-posts/scheduled-tick rings
// the same pass), for each site with Scheduled posts ON (arion.site.scheduled_publish, default ON since 22 Nov (migration 181); the owner's line is Website > Overview;
// scripts/site-scheduled-publish.mjs is IA's override) and publish_mode 'static':
//   DUE      a post is live (published, not in the trash, its date <= now) and its date is after the last
//            live production publish started (less a 2 minute margin: a Publish now that read the posts a
//            moment before a post's time still counts it as due). An edit to a post already live is not due
//            (it waits for Publish now, as today); a backdated post is not due.
//   CLAIM    once per moment: arion.site_scheduled_publish (site, due_key = the newest due post and its date).
//            A failed claim is tried again 15 minutes later, at most 4 times; a claim left 'publishing' for
//            15 minutes is taken again.
//   PUBLISH  the Portal's own compiler on the server (serverCompile.js: the pages AS LAST PUBLISHED from the
//            release's snapshot, the posts as they are now) -> publisher.publishSite (the same door as
//            POST /arion/sites/:id/publish), note "Scheduled post", by "ARION (scheduled post)". The release
//            keeps the snapshot it was made from, so the next one makes the same pages.
//   LEFT OUT a widget the compiler does not know draws nothing on the page. The Portal's Publish now says so
//            ("Published with a problem", the page and the widget); this job does the same: the publish goes
//            ahead and the claim is 'live', but its error column keeps the sentences, the owner is told ONCE
//            through the same alert gate (code scheduled_site_publish_widget_left_out) and the log line carries
//            the rule name. serverCompile.js finds them with the Portal's own functions from the bundle.
//   FAILURE  the live site stays as it was (the publisher never switches a failed release live); the claim
//            keeps the reason; Publish history shows a failed upload; the owner is told ONCE per moment through
//            the one alert gate (lib/contentAgent/alerts.js).
//   AFTER    ARION's own posts that went live (source 'content_agent', lib/contentPlan/studioPosts.js) are
//            marked published on their draft and plan row (covered by a live release that started after
//            their date, whoever pressed it).
//
// Kill switch: SCHEDULED_SITE_PUBLISH_DISABLED=true (the per-site switch is the normal control).

import sql from 'mssql';
import * as S from './store.js';
import { publishSite as defaultPublishSite, PublishError } from './publisher.js';
import { compileForSchedule as defaultCompile, CompileRefused } from './serverCompile.js';
import { notifyTenantAlerts as defaultNotify } from '../contentAgent/alerts.js';

const U = sql.UniqueIdentifier;
export const NOTE = 'Scheduled post';
export const BY = 'ARION (scheduled post)';
export const MARGIN_MINUTES = 2;
export const RETRY_MINUTES = 15;
export const MAX_ATTEMPTS = 4;
export const STALE_MINUTES = 15;

export const WORDS = Object.freeze({
  leftOut: (lines) => `Published with a problem. A scheduled post went live, but part of your website was left out. ${(lines || []).join(' ')} Open Website Studio (Digital Presence > Website > Pages), fix it and press Publish now.`.replace(/\s+/g, ' ').trim(),
  failed: (why) => `A scheduled post could not be put on your website at its time, so your website is as it was. ${why || ''} ARION tries again in 15 minutes (up to 4 times). Publish now (Digital Presence > Website > Pages) puts it live at once.`.replace(/\s+/g, ' ').trim(),
});

let ready = null;
/** Migration 180 is in (the switch column and the claim table). Read once per process; false keeps everything off. */
export async function scheduledReady(pool) {
  if (ready === true) return true;
  try {
    const r = await pool.request().query(`SELECT CASE WHEN COL_LENGTH('arion.site', 'scheduled_publish') IS NOT NULL
      AND OBJECT_ID('arion.site_scheduled_publish', 'U') IS NOT NULL THEN 1 ELSE 0 END AS ok`);
    ready = r.recordset?.[0]?.ok === 1;
  } catch { ready = false; }
  return ready;
}
export function _resetScheduledReady() { ready = null; }

/**
 * The sites with a post due now: { site (the arion.site row), due: [{ post_id, published_at }] }.
 * One query for every switched-on Website Studio site.
 */
export async function dueSites(pool, { now = new Date() } = {}) {
  const r = await pool.request().input('now', sql.DateTimeOffset, now).input('margin', sql.Int, MARGIN_MINUTES)
    .query(`SELECT s.site_id, p.post_id, p.published_at
              FROM arion.site s
              JOIN arion.site_post p ON p.site_id = s.site_id
             OUTER APPLY (SELECT TOP 1 r.started_at FROM arion.site_publish_release r
                           WHERE r.site_id = s.site_id AND r.env = N'production' AND r.status IN (N'live', N'replaced')
                           ORDER BY r.version DESC) lr
             WHERE s.scheduled_publish = 1 AND s.publish_mode = N'static'
               AND p.status = N'published' AND p.trashed_at IS NULL AND p.published_at IS NOT NULL AND p.published_at <= @now
               AND lr.started_at IS NOT NULL AND p.published_at > DATEADD(MINUTE, -@margin, lr.started_at)
             ORDER BY s.site_id, p.published_at DESC`);
  const bySite = new Map();
  for (const row of r.recordset || []) {
    const k = String(row.site_id).toUpperCase();
    if (!bySite.has(k)) bySite.set(k, []);
    bySite.get(k).push({ post_id: String(row.post_id).toUpperCase(), published_at: new Date(row.published_at).toISOString() });
  }
  const out = [];
  for (const [siteId, due] of bySite) {
    const s = await pool.request().input('id', U, siteId).query('SELECT TOP 1 * FROM arion.site WHERE site_id = @id');
    if (s.recordset?.[0]) out.push({ site: s.recordset[0], due });
  }
  return out;
}

/** The moment a site's due posts make: the newest one and its date. PURE. */
export function dueKey(due) {
  const newest = [...due].sort((a, b) => (a.published_at < b.published_at ? 1 : a.published_at > b.published_at ? -1 : (a.post_id < b.post_id ? 1 : -1)))[0];
  return `${newest.post_id}@${newest.published_at}`.slice(0, 200);
}

/**
 * Claim one moment for one site. Returns the claim { claim_id, attempts, alerted } or null (already done,
 * running, or waiting for its retry).
 */
export async function claim(pool, { site, due, now = new Date() }) {
  const key = dueKey(due);
  const ids = JSON.stringify(due.map((d) => d.post_id));
  const r = await pool.request()
    .input('site', U, site.site_id).input('tenant', U, site.tenant_id).input('key', sql.NVarChar(200), key)
    .input('ids', sql.NVarChar(sql.MAX), ids).input('now', sql.DateTimeOffset, now)
    .input('retry', sql.Int, RETRY_MINUTES).input('stale', sql.Int, STALE_MINUTES).input('max', sql.Int, MAX_ATTEMPTS)
    .query(`SET XACT_ABORT ON;
      BEGIN TRAN;
      DECLARE @got TABLE (claim_id UNIQUEIDENTIFIER, attempts INT, alerted BIT);
      UPDATE arion.site_scheduled_publish WITH (UPDLOCK, HOLDLOCK)
         SET status = N'publishing', attempts = attempts + 1, claimed_at = @now, finished_at = NULL, post_ids = @ids
      OUTPUT inserted.claim_id, inserted.attempts, inserted.alerted INTO @got
       WHERE site_id = @site AND due_key = @key
         AND ((status = N'failed' AND attempts < @max AND claimed_at < DATEADD(MINUTE, -@retry, @now))
           OR (status = N'publishing' AND claimed_at < DATEADD(MINUTE, -@stale, @now)));
      IF NOT EXISTS (SELECT 1 FROM @got)
         AND NOT EXISTS (SELECT 1 FROM arion.site_scheduled_publish WITH (UPDLOCK, HOLDLOCK) WHERE site_id = @site AND due_key = @key)
        INSERT INTO arion.site_scheduled_publish (site_id, tenant_id, due_key, post_ids, status, attempts, claimed_at)
        OUTPUT inserted.claim_id, inserted.attempts, inserted.alerted INTO @got
        VALUES (@site, @tenant, @key, @ids, N'publishing', 1, @now);
      COMMIT;
      SELECT claim_id, attempts, alerted FROM @got;`);
  const row = r.recordset?.[0];
  return row ? { claim_id: row.claim_id, attempts: row.attempts, alerted: !!row.alerted, key } : null;
}

export async function finishClaim(pool, { claimId, ok, releaseId = null, version = null, error = null, alerted = null }) {
  await pool.request().input('id', U, claimId).input('status', sql.NVarChar(20), ok ? 'live' : 'failed')
    .input('rel', U, releaseId).input('v', sql.Int, version)
    .input('err', sql.NVarChar(1000), error ? String(error).slice(0, 1000) : null)
    .input('alerted', sql.Bit, alerted == null ? null : (alerted ? 1 : 0))
    .query(`UPDATE arion.site_scheduled_publish SET status = @status, release_id = @rel, version = @v, error = @err,
                   alerted = COALESCE(@alerted, alerted), finished_at = SYSDATETIMEOFFSET()
             WHERE claim_id = @id`);
}

/**
 * One pass. @returns {Promise<{ sites, published, failed, skipped, marked, notes: string[] }>}
 */
export async function runScheduledPosts(pool, { now = new Date(), env = process.env, log = () => {}, deps = {} } = {}) {
  const summary = { sites: 0, published: 0, failed: 0, skipped: 0, marked: 0, notes: [] };
  if (String(env.SCHEDULED_SITE_PUBLISH_DISABLED || '').toLowerCase() === 'true') { summary.notes.push('Scheduled site publishing is switched off (SCHEDULED_SITE_PUBLISH_DISABLED).'); return summary; }
  if (!(await (deps.ready || scheduledReady)(pool))) { summary.notes.push('Migration 180 is not on this database yet.'); return summary; }
  const compile = deps.compile || defaultCompile;
  const publishSite = deps.publishSite || defaultPublishSite;
  const notify = deps.notify || defaultNotify;
  const store = deps.store || S;

  const sites = await (deps.dueSites || dueSites)(pool, { now });
  summary.sites = sites.length;
  for (const { site, due } of sites) {
    const c = await (deps.claim || claim)(pool, { site, due, now });
    if (!c) { summary.skipped += 1; continue; }
    const sid = String(site.site_id);
    try {
      const built = await compile({ pool, site, now, env });
      let snapshotSha = null;
      try { snapshotSha = await store.saveSnapshot(pool, built.snapshotJson); } catch (e) { log(`${sid}: snapshot not kept: ${e.message}`); }
      const out = await publishSite({ pool, site, env: 'production', files: built.files, note: NOTE, by: BY, snapshotSha }, deps.publishOptions ? deps.publishOptions(site) : {});
      // A widget the compiler left empty: the publish stands, and the claim, the owner and the log all say so.
      const left = Array.isArray(built.warnings) ? built.warnings : [];
      const problem = left.length ? WORDS.leftOut(left) : null;
      let problemAlert = null;
      if (problem) {
        console.warn(`[scheduled-posts] ${sid}: rule=scheduled_site_publish_widget_left_out count=${left.length} detail=${left.join(' ').slice(0, 300)}`);
        summary.notes.push(problem);
        if (!c.alerted) {
          const sent = await notify({ tenantId: String(site.tenant_id), alerts: [{ failure_mode: 'F5', code: 'scheduled_site_publish_widget_left_out', message: problem }], log })
            .catch((e) => { log(`${sid}: alert not sent: ${e.message}`); return null; });
          problemAlert = !!sent;
        }
      }
      await (deps.finishClaim || finishClaim)(pool, { claimId: c.claim_id, ok: true, releaseId: out.releaseId, version: out.version, ...(problem ? { error: problem } : {}), ...(problemAlert === null ? {} : { alerted: problemAlert }) });
      summary.published += 1;
      log(`${sid}: version ${out.version} live (${due.length} post${due.length === 1 ? '' : 's'} due; pages from the ${built.from}; ${out.uploaded} sent)`);
    } catch (err) {
      const busy = err instanceof PublishError && err.code === 'BUSY';
      const why = err instanceof CompileRefused || err instanceof PublishError ? err.message : `The website could not be published (${String(err?.message || err).slice(0, 200)}).`;
      console.warn(`[scheduled-posts] ${sid}: rule=scheduled_site_publish_failed code=${err?.code || 'error'} detail=${err?.message}`);
      // A publish already running (someone pressed Publish now): not a failure, tried again next minute.
      if (busy) {
        await (deps.finishClaim || finishClaim)(pool, { claimId: c.claim_id, ok: false, error: why }).catch(() => {});
        await pool.request().input('id', U, c.claim_id).query("UPDATE arion.site_scheduled_publish SET attempts = attempts - 1, claimed_at = DATEADD(MINUTE, -20, claimed_at) WHERE claim_id = @id").catch(() => {});
        summary.skipped += 1;
        continue;
      }
      let alerted = null;
      if (!c.alerted) {
        const sent = await notify({ tenantId: String(site.tenant_id), alerts: [{ failure_mode: 'F5', code: 'scheduled_site_publish_failed', message: WORDS.failed(why) }], log })
          .catch((e) => { log(`${sid}: alert not sent: ${e.message}`); return null; });
        alerted = !!sent;
      }
      await (deps.finishClaim || finishClaim)(pool, { claimId: c.claim_id, ok: false, error: why, alerted }).catch(() => {});
      summary.failed += 1;
    }
  }

  // ARION's own posts that are now on the live site: their draft and plan row say published.
  try {
    const mark = deps.markCovered || (await import('../contentPlan/studioPosts.js')).markCoveredStudioPosts;
    summary.marked = (await mark(pool, { now, log })) || 0;
  } catch (e) { summary.notes.push(`Marking ARION's posts published failed: ${e.message}`); }
  return summary;
}

/**
 * Every minute in this process (index.js). Claims make a second instance harmless. Returns { stop, tick }.
 */
export function startScheduledPostsPublisher({ env = process.env, everyMs = 60_000, firstMs = 30_000, getPool = null, log = console } = {}) {
  if (String(env.SCHEDULED_SITE_PUBLISH_DISABLED || '').toLowerCase() === 'true') { log.warn?.('[scheduled-posts] off: SCHEDULED_SITE_PUBLISH_DISABLED is set'); return null; }
  let running = false;
  const tick = async () => {
    if (running) return null;
    running = true;
    try {
      const pool = getPool ? await getPool() : await (await import('../../db/servicesPool.js')).getServicesPool();
      const s = await runScheduledPosts(pool, { env, log: (m) => log.log?.(`[scheduled-posts] ${m}`) });
      if (s.published || s.failed || s.marked) log.log?.(`[scheduled-posts] pass: ${s.sites} site(s) due, ${s.published} published, ${s.failed} failed, ${s.marked} marked`);
      return s;
    } catch (err) {
      log.error?.(`[scheduled-posts] pass failed: ${err.message}`);
      return null;
    } finally {
      running = false;
    }
  };
  const first = setTimeout(tick, firstMs);
  const every = setInterval(tick, everyMs);
  first.unref?.();
  every.unref?.();
  return { stop: () => { clearTimeout(first); clearInterval(every); }, tick };
}

export default { NOTE, BY, WORDS, MARGIN_MINUTES, RETRY_MINUTES, MAX_ATTEMPTS, scheduledReady, dueSites, dueKey, claim, finishClaim, runScheduledPosts, startScheduledPostsPublisher };
