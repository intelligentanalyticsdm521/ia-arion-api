// lib/contentAgent/publisher.js
//
// Task 7 — the WordPress scheduling hand-off.
//
// AC8 IS THE WHOLE CONTRACT HERE: "No draft is scheduled to WordPress without an
// explicit Brandon approval action in v0.1." So this module refuses to publish
// anything whose review_status is not 'approved' or 'edited', and it re-checks
// that in the UPDATE's WHERE clause rather than trusting the row it read a
// moment earlier.
//
// AC3: what publishes is body_markdown_final — the approved, possibly edited
// text — never body_markdown, which is retained only as the agent's original.
// Getting this backwards would publish the draft Brandon rejected the wording of.
//
// F5: "WordPress publish fails post-approval -> content stuck 'approved, not
// scheduled' -> alert Brandon, manual publish fallback." So a failed publish
// leaves review_status alone and published_at NULL, and returns an alert. It
// must never mark the row published-ish on a best-effort basis; a row that
// claims to be live when it is not is worse than one that is visibly stuck.
//
// ENDPOINT NOTE, corrected 2026-09-09 (D-82). The note that stood here said
// the plugin "exposes /publish-newsletter". It does not, and never has, in any
// version — so every approved article this module tried to schedule failed at
// the transport and was reported as an F5 alert. The failure mode was working
// perfectly; the publish underneath it was posting into a void.
//
// It now composes the post through the SAME path the Portal's own "New post"
// uses (create a draft post -> write the body and publish -> summary and
// category), which is the only write path to WordPress there is.

import sql from 'mssql';
import { composePostFromHtml, markdownToHtml } from '../websiteBuilder/postComposer.js';
import { guardBeforePublish } from '../team/guardrails.js';
import { briefFor as seamBriefFor } from '../teamSeam.js';

export const PUBLISHABLE_STATUSES = ['approved', 'edited'];

/**
 * NOT THE LIVE SERVICE, NOT A LOCAL SITE: NO PUBLISH. A dev database can hold
 * a real website's address and credentials (a dev business with a hosted
 * WordPress), and a dev tick on an Automatic job would put a post on it with
 * no click. So on a machine that is not the live service (no
 * WEBSITE_SITE_NAME; every App Service sets it, so production never takes
 * this path) a post goes only to a site on this machine (localhost,
 * 127.0.0.1, [::1], *.localhost, *.test). Anything else is refused with a
 * sentence and the row stays approved-not-published. The same rule as
 * lib/gbpFake.js for Google review replies.
 */
export const NOT_LIVE_PUBLISH_WORDS = 'Posts go on a website only from the live service, so nothing was published from this machine. It is still approved.';

const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\]|::1|[a-z0-9.-]+\.localhost|[a-z0-9.-]+\.test)$/i;

/** The host part of a site's address ('localhost:8084' -> 'localhost'). */
function hostOf(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  try { return new URL(/^[a-z]+:\/\//i.test(s) ? s : `http://${s}`).hostname; } catch { return ''; }
}

/** May this machine publish to this site? The live service: yes. Elsewhere: local sites only. */
export function mayPublishTo(site, env = process.env) {
  if (env.WEBSITE_SITE_NAME) return true;
  const hosts = [hostOf(site?.domain), hostOf(site?.wp_admin_url)].filter(Boolean);
  return hosts.length > 0 && hosts.every((h) => LOCAL_HOST_RE.test(h));
}

export class PublishRefused extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'PublishRefused';
    this.code = code;
  }
}

/**
 * The tenant's ARION-managed site. Tenant-scoped.
 *
 * `site_token_raw` and `wp_app_password_ref` are in the SELECT because they
 * are how the plugin client gets in. They were not, so even a working
 * transport would have been refused for having no credential at all.
 */
export async function pickPrimarySite(pool, tenantId, explicitSiteId = null) {
  const cols = 'site_id, tenant_id, domain, wp_admin_url, site_token_raw, wp_app_password_ref';
  const req = pool.request().input('tenantId', sql.UniqueIdentifier, tenantId);
  if (explicitSiteId) {
    req.input('siteId', sql.UniqueIdentifier, explicitSiteId);
    const r = await req.query(`SELECT TOP 1 ${cols} FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId`);
    return r.recordset[0] || null;
  }
  const r = await req.query(`SELECT TOP 1 ${cols} FROM arion.site WHERE tenant_id = @tenantId ORDER BY created_at ASC`);
  return r.recordset[0] || null;
}

/**
 * Load a unit for publication, refusing anything not explicitly approved.
 * @throws {PublishRefused}
 */
export async function loadPublishable(pool, tenantId, outputId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, outputId)
    .query(`
      SELECT output_id, site_id, content_type, title, body_markdown,
             body_markdown_final, meta_description, url_slug, review_status,
             approved_at, published_at
        FROM arion.content_agent_output
       WHERE tenant_id = @tenantId AND output_id = @id`);

  const row = r.recordset[0];
  if (!row) throw new PublishRefused('No such content unit for this business', 'not_found');

  // AC8 — the gate.
  if (!PUBLISHABLE_STATUSES.includes(row.review_status)) {
    throw new PublishRefused(
      `Refusing to publish: review_status is '${row.review_status}'. Only ${PUBLISHABLE_STATUSES.join(' or ')} may be scheduled.`,
      'not_approved',
    );
  }
  if (!row.approved_at) {
    // Belt to the status braces: an approved row with no approval timestamp
    // means something wrote the status directly, bypassing the review endpoint.
    throw new PublishRefused('Refusing to publish: no approval timestamp on this row', 'no_approval_timestamp');
  }
  if (row.published_at) {
    throw new PublishRefused('Already published', 'already_published');
  }
  return row;
}

/**
 * Schedule an approved unit to WordPress.
 *
 * @returns {Promise<{ok, wordpressPostId?, postUrl?, alert?}>}
 *          ok:false carries an F5 alert and leaves the row untouched.
 */
export async function publishApproved({
  pool, tenantId, outputId, siteId = null,
  status = 'future', publishAt = null, category = 'Blog',
  compose = composePostFromHtml, env = process.env,
  // The guardrail library runs again right before the post leaves (it ran at
  // the approval too): a role publishing by itself (inAdvance) needs the Brief.
  inAdvance = false, guard = guardBeforePublish, briefFor = seamBriefFor,
}) {
  const row = await loadPublishable(pool, tenantId, outputId);

  const guarded = await guard({
    tenantId,
    content: { title: row.title || '', meta: row.meta_description || '', body: row.body_markdown_final ?? row.body_markdown ?? '' },
    extra: { audience: 'public' }, requireBrief: !!inAdvance, briefFor,
  });
  if (!guarded.ok) throw new PublishRefused(guarded.words, guarded.reason === 'brief_unreadable' ? 'brief_unreadable' : 'guardrail');

  const site = await pickPrimarySite(pool, tenantId, siteId || row.site_id);
  if (!site) {
    return {
      ok: false,
      alert: {
        failure_mode: 'F5',
        code: 'no_arion_site',
        message: 'Approved content could not be scheduled: no ARION-managed WordPress site for this business. Content remains approved and unscheduled.',
      },
    };
  }

  if (!mayPublishTo(site, env)) {
    return { ok: false, alert: { failure_mode: 'F5', code: 'not_live', message: NOT_LIVE_PUBLISH_WORDS } };
  }

  // A DATE IN THE FUTURE IS REFUSED, NOT QUIETLY PUBLISHED NOW.
  //
  // The old transport took an `edition_date` and posted it to a route that did
  // not exist, so scheduling has never worked either. The path that does work
  // publishes a post live or leaves it a draft — WordPress's own future-dating
  // is not something the plugin routes express. Turning "put this out on
  // Friday" into "put this out now" would be a worse answer than saying so.
  const when = publishAt ? new Date(publishAt) : null;
  if (when && !Number.isNaN(when.getTime()) && when.getTime() > Date.now() + 60_000) {
    return {
      ok: false,
      alert: {
        failure_mode: 'F5',
        code: 'scheduling_not_supported',
        message: 'Approved content could not be scheduled: publishing to a future date is not something this can do yet. Publish it now, or set the date on the website. It remains approved and unscheduled.',
      },
    };
  }

  // AC3 — the approved text, not the original draft. It is markdown on the
  // row and HTML on a web page; the one conversion lives in the composer.
  const content = row.body_markdown_final ?? row.body_markdown;

  let r;
  try {
    r = await compose({
      site,
      title: row.title,
      contentHtml: markdownToHtml(content),
      excerpt: row.meta_description || null,
      categories: [category],
    });
  } catch (err) {
    return {
      ok: false,
      alert: {
        failure_mode: 'F5',
        code: 'plugin_exception',
        message: `Approved content could not be scheduled (${String(err?.message || err).slice(0, 200)}). It remains approved and unscheduled — publish manually or retry.`,
      },
    };
  }

  if (!r?.ok) {
    return {
      ok: false,
      alert: {
        failure_mode: 'F5',
        code: 'plugin_call_failed',
        step: r?.step ?? null,
        // A refused body can still leave a draft on the site. Naming it is the
        // difference between "retry" and "go and tidy up first".
        draftPostId: r?.postId ?? null,
        message: `Approved content could not be scheduled (${r?.message || 'the website refused it'}). It remains approved and unscheduled — publish manually or retry.`,
      },
    };
  }

  const wpPostId = r.postId ?? null;

  // Only NOW is the row marked published. The WHERE clause re-asserts the
  // approval gate so a status change between load and write cannot slip past.
  await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, outputId)
    .input('wp', sql.BigInt, wpPostId)
    .query(`
      UPDATE arion.content_agent_output
         SET published_at = SYSDATETIMEOFFSET(), wordpress_post_id = @wp
       WHERE tenant_id = @tenantId AND output_id = @id
         AND review_status IN ('approved','edited')
         AND approved_at IS NOT NULL
         AND published_at IS NULL`);

  return {
    ok: true,
    wordpressPostId: wpPostId,
    postUrl: r.postUrl ?? null,
    siteId: site.site_id,
    ...(r.warning ? { warning: r.warning } : {}),
  };
}

export default { PUBLISHABLE_STATUSES, NOT_LIVE_PUBLISH_WORDS, PublishRefused, mayPublishTo, pickPrimarySite, loadPublishable, publishApproved };
