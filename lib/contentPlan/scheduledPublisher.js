// lib/contentPlan/scheduledPublisher.js — the timed publisher for planned blog
// posts (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING 3.2). arion-func's
// contentPlanPublisher timer rings POST /internal/content-plan/tick every 15
// minutes; each ring:
//
//   1. puts every planned blog post whose moment has come on the website:
//      approved (or edited) by the owner, not published, planned_at <= now.
//      The SAME door as "Put it on your website" (lib/contentAgent/publisher.js
//      publishApproved, which itself refuses a planned post before its moment),
//      with the row's website settings: categories and tags by name, its
//      address, the summary, Rank Math's title, description and focus keyword,
//      and the featured image (uploaded with its alt text).
//   2. writes plan rows a restart left behind (lib/contentPlan/writer.js).
//
// A WEBSITE STUDIO SITE (publish_mode 'static', 20 Nov 2026): never WordPress. publishApproved writes the
// post onto the site's blog page dated its moment (lib/contentPlan/studioPosts.js) and answers `pending`:
// the row is NOT marked published here; the site publishes itself at that moment (Scheduled posts on,
// lib/sitePublish/scheduledPosts.js) and the draft and row are marked published when a live publish carries
// the post. Each ring also writes the next 62 days of approved planned posts AHEAD as scheduled Studio posts
// (syncPlannedStudioPosts), so Website > Posts shows the month scheduled.
//
// NEVER EARLY: a row whose planned_at is ahead is not even read (store.js
// dueBlogPosts), and the publisher refuses it again if it were.
// NEVER "PUBLISHED" WHEN IT IS NOT: a failure leaves the draft approved and
// unpublished with the reason on the plan row; it is tried again an hour later
// and the owner is told once (the first failure), through the one alert gate.

import { publishApproved as defaultPublish, PublishRefused } from '../contentAgent/publisher.js';
import { notifyTenantAlerts as defaultNotify } from '../contentAgent/alerts.js';
import { isContentAgentDisabled } from '../contentAgent/config.js';
import { dueBlogPosts, markPublished, markPublishFailed, planSchemaReady } from './store.js';
import sql from 'mssql';
import { resumeWaiting as defaultResume } from './writer.js';
import { syncPlannedStudioPosts as defaultSyncStudio } from './studioPosts.js';

export const PUBLISH_TICK_WORDS = Object.freeze({
  failed: "A planned blog post couldn't be put on your website at its time. It is still approved, and ARION will try again within the hour.",
});

/**
 * One ring.
 * @returns {Promise<{ due, published, failed, drafted, notes: string[], more: false }>}
 */
export async function runPlanTick(pool, { now = new Date(), env = process.env, log = () => {}, deps = {} } = {}) {
  const publish = deps.publish || defaultPublish;
  const notify = deps.notify || defaultNotify;
  const resume = deps.resume || defaultResume;
  const syncStudio = deps.syncStudio || defaultSyncStudio;
  const summary = { due: 0, published: 0, failed: 0, drafted: 0, onStudio: 0, aheadWritten: 0, notes: [], more: false };

  if (isContentAgentDisabled(env)) { summary.notes.push('ARION is switched off (CONTENT_AGENT_DISABLED).'); return summary; }
  if (!(await planSchemaReady(pool))) { summary.notes.push('The content plan tables are not on this database yet.'); return summary; }

  const due = await (deps.dueBlogPosts || dueBlogPosts)(pool, { now });
  summary.due = due.length;
  for (const row of due) {
    // Belt and braces: never a row whose moment is still ahead.
    if (new Date(row.planned_at).getTime() > now.getTime()) continue;
    const tenantId = String(row.tenant_id);
    const itemId = String(row.item_id);
    const firstFailure = !row.error;
    try {
      const out = await publish({ pool, tenantId, outputId: String(row.output_id), status: 'publish' });
      if (out?.ok && out.pending) {
        // On a Website Studio site's blog page; published on the row only when a live publish carries it.
        if (row.error) await clearError(pool, { tenantId, itemId });
        summary.onStudio += 1;
        log(`planned post ${itemId} for ${tenantId} is on the Website Studio site's blog page (post ${out.sitePostId}); it goes live with the site's next publish`);
        continue;
      }
      if (out?.ok) {
        await markPublished(pool, {
          tenantId, itemId, wordpressPostId: out.wordpressPostId ?? null, url: out.postUrl ?? null,
          warning: Array.isArray(out.warnings) && out.warnings.length ? out.warnings.join(' ') : (out.warning || null),
        });
        summary.published += 1;
        log(`published planned post ${itemId} for ${tenantId} as WordPress post ${out.wordpressPostId}`);
        continue;
      }
      const words = out?.alert?.message || PUBLISH_TICK_WORDS.failed;
      await markPublishFailed(pool, { tenantId, itemId, words });
      summary.failed += 1;
      log(`planned post ${itemId} for ${tenantId} was not published: ${out?.alert?.code || 'failed'}`);
      if (firstFailure) {
        await notify({ tenantId, alerts: [{ ...(out?.alert || {}), failure_mode: 'F5', code: out?.alert?.code || 'planned_publish_failed', message: words }], log })
          .catch((e) => log(`alert for ${itemId} not sent: ${e.message}`));
      }
    } catch (err) {
      if (err instanceof PublishRefused && err.code === 'not_yet') continue;
      const words = err instanceof PublishRefused ? err.message : PUBLISH_TICK_WORDS.failed;
      console.warn(`[content-plan] planned post ${itemId}: rule=planned_publish_failed detail=${err?.name}: ${err?.message}`);
      await markPublishFailed(pool, { tenantId, itemId, words }).catch(() => {});
      summary.failed += 1;
    }
  }

  // Website Studio sites: the next 62 days of approved planned posts written ahead as scheduled posts.
  try {
    const ahead = await syncStudio(pool, { now, log });
    summary.aheadWritten = ahead.written || 0;
    if (ahead.notes?.length) summary.notes.push(...ahead.notes);
  } catch (err) {
    summary.notes.push(`Writing planned posts onto Website Studio sites failed: ${err.message}`);
  }

  try {
    const written = await resume(pool, { limit: 2 });
    summary.drafted = written.filter((w) => w.outcome === 'drafted').length;
  } catch (err) {
    summary.notes.push(`Writing waiting plan rows failed: ${err.message}`);
  }
  return summary;
}

/** A row's earlier failure words, cleared once its post is on the Website Studio site. */
async function clearError(pool, { tenantId, itemId }) {
  await pool.request().input('t', sql.UniqueIdentifier, tenantId).input('id', sql.UniqueIdentifier, itemId)
    .query('UPDATE arion.content_plan_item SET error = NULL, updated_at = SYSDATETIMEOFFSET() WHERE tenant_id = @t AND item_id = @id AND published_at IS NULL');
}

export default { PUBLISH_TICK_WORDS, runPlanTick };
