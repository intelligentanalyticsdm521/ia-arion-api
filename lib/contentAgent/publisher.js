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
import { composePostFromHtml, articleText } from '../websiteBuilder/postComposer.js';
import { fetchPageSettings } from '../websiteBuilder/pageClient.js';
import { draftPreviewReady, articleHtmlOf } from './chatDraft.js';
import { guardBeforePublish } from '../team/guardrails.js';
import { briefFor as seamBriefFor } from '../teamSeam.js';
import { planSchemaReady } from '../contentPlan/store.js';
import { readAsset as defaultReadAsset } from './assetStore.js';
import { businessTimeZone, whenWords } from '../businessTimeZone.js';
import { siteTermsFor, matchTerms } from '../contentPlan/siteTerms.js';
import { postTitleOf } from './drafting.js';
import { isStudioSite, writeStudioPost as defaultWriteStudioPost } from '../contentPlan/studioPosts.js';

/** What the owner reads when a planned post is asked to go out before its date. */
export const NOT_YET_WORDS = (when) => `This post is planned for ${when || 'a later date'}. It goes on your website then, not before.`;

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
  // publish_mode: a Website Studio site ('static') never takes a post through WordPress (publishApproved).
  const cols = 'site_id, tenant_id, domain, wp_admin_url, site_token_raw, wp_app_password_ref, publish_mode';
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
  // A draft from the month plan carries its plan item: the planned moment and
  // the website settings (migration 100). Read only when the migration is in.
  const planned = await planSchemaReady(pool);
  // The owner's post-editor edit and the preview's draft post (migration 103).
  const preview = await draftPreviewReady(pool);
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, outputId)
    .query(`
      SELECT o.output_id, o.site_id, o.content_type, o.title, o.body_markdown,
             o.body_markdown_final, o.meta_description, o.url_slug, o.review_status,
             o.approved_at, o.published_at${preview ? ', o.body_html, o.wp_draft_post_id' : ''}${planned ? `, o.primary_keyword, o.plan_item_id,
             o.featured_image_uri, o.featured_image_alt, i.planned_at, i.website_json` : ''}
        FROM arion.content_agent_output o${planned ? `
        LEFT JOIN arion.content_plan_item i ON i.tenant_id = o.tenant_id AND i.item_id = o.plan_item_id` : ''}
       WHERE o.tenant_id = @tenantId AND o.output_id = @id`);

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
 * A category or tag NAME. An owner's document often lists the website's terms
 * with their id first ("194 SEO and Digital Presence", "201 arion"); the plugin
 * finds terms by name and makes a missing one, so "201 arion" would become a
 * new tag next to "arion" (26 Oct 2026, IA's first month plan). The id in
 * front comes off. PURE.
 */
export function termName(v) {
  const s = String(v || '').trim();
  const m = /^#?\d{1,6}\s*[-:.)]?\s+(.+)$/.exec(s);
  return (m ? m[1] : s).trim();
}

/** The website settings a planned post carries (website_json), as names. PURE. */
export function plannedWebsite(row) {
  let w = null;
  try { w = row?.website_json ? JSON.parse(row.website_json) : null; } catch { w = null; }
  const list = (v) => (Array.isArray(v) ? v : (v ? [v] : [])).map((x) => String(x || '').trim()).filter(Boolean);
  return {
    categories: list(w?.categories ?? w?.category),
    tags: list(w?.tags),
    slug: String(w?.slug || row?.url_slug || '').trim() || null,
  };
}

/** Is this planned post's moment still ahead? A post with no plan is never "not yet". PURE. */
export function plannedLater(row, now = Date.now()) {
  if (!row?.plan_item_id || !row.planned_at) return false;
  const at = new Date(row.planned_at).getTime();
  return Number.isFinite(at) && at > now;
}

/**
 * Is the preview's draft post still on the website? 'there' | 'gone' |
 * 'unknown' (the website did not answer: the post is used, and a website that
 * cannot answer this cannot take the post either). A post in the bin is gone.
 */
export async function draftPostState(site, postId, { read = fetchPageSettings } = {}) {
  const out = await read(site, postId);
  if (out?.ok) {
    const status = String(out.data?.status || '');
    return status === 'trash' || String(out.data?.type || 'post') !== 'post' ? 'gone' : 'there';
  }
  return out?.status === 404 ? 'gone' : 'unknown';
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
  // Test seams for a planned post: the stored featured image and the clock.
  readImage = defaultReadAsset, now = Date.now, timeZone = businessTimeZone,
  // The website's own categories and tags (lib/contentPlan/siteTerms.js).
  siteTerms = siteTermsFor,
  // The preview's draft post (lib/contentAgent/blogPreview.js): still there?
  draftPost = draftPostState,
  // A Website Studio site's post (lib/contentPlan/studioPosts.js).
  writeStudioPost = defaultWriteStudioPost,
}) {
  const row = await loadPublishable(pool, tenantId, outputId);

  // NEVER EARLY. A post from the month plan goes out at its planned moment
  // (the timed publisher, lib/contentPlan/scheduledPublisher.js) and not a
  // second before, whoever asks.
  if (plannedLater(row, now())) {
    const tz = await timeZone(pool, tenantId).catch(() => null);
    throw new PublishRefused(NOT_YET_WORDS(whenWords(row.planned_at, tz || undefined)), 'not_yet');
  }

  const guarded = await guard({
    tenantId,
    // The words that go out: the owner's post-editor edit when there is one.
    content: { title: row.title || '', meta: row.meta_description || '', body: row.body_html ? articleText(row.body_html) : (row.body_markdown_final ?? row.body_markdown ?? '') },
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

  // A WEBSITE STUDIO SITE NEVER GOES THROUGH WORDPRESS (D-SCHEDULED-POSTS-WORDPRESS-ONLY, 20 Nov 2026): its posts
  // live on the platform, so the approved post becomes a Studio post on its blog page, dated its planned moment
  // (or now), and the site publishes it then (lib/sitePublish/scheduledPosts.js with Scheduled posts on; else at
  // the next Publish now). A leftover wp_admin_url (Intelligent Analytics, moved 16 Nov) changes nothing.
  // `pending`: on the site's posts, not yet on the live website; the draft is marked published when a live
  // publish carries it (studioPosts.markCoveredStudioPosts), never before.
  if (isStudioSite(site)) {
    const tz = await timeZone(pool, tenantId).catch(() => null);
    const w = await writeStudioPost(pool, { tenantId, site: { ...site, publish_mode: 'static' }, row, now: new Date(now()), whenWords: (d) => whenWords(d, tz || undefined) });
    if (!w.ok) return { ok: false, alert: w.alert };
    return {
      ok: true, pending: true, studio: true, wordpressPostId: null, sitePostId: w.sitePostId, postUrl: w.postUrl, siteId: site.site_id,
      publishedAt: w.publishedAt, scheduledPublish: !!w.scheduledPublish,
      warning: [w.words, ...w.warnings].join(' '), warnings: [w.words, ...w.warnings],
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
  // row and HTML on a web page; the one conversion lives in the composer. An
  // edit in the post editor (body_html) is the article itself.
  const contentHtml = articleHtmlOf(row);

  // THE PREVIEW'S POST IS THE POST. When the draft was previewed on the
  // website, that draft post is published (its body, terms, search fields
  // and picture written by the same composer path) instead of a second one
  // being made. A post that is gone from the website falls back to a new one.
  let existingPostId = Number(row.wp_draft_post_id) || null;
  if (existingPostId && (await draftPost(site, existingPostId)) === 'gone') {
    console.warn(`[publisher] ${outputId}: the preview's draft post ${existingPostId} is gone; making a new post`);
    existingPostId = null;
  }

  // A planned post carries its own website settings: categories and tags by
  // name, its address, the search fields and the featured image. An unplanned
  // draft keeps today's behavior (one category).
  const extras = {};
  if (row.plan_item_id) {
    const web = plannedWebsite(row);
    // Matched to the website's OWN categories and tags (lib/contentPlan/siteTerms.js):
    // the plugin makes any name it cannot find, so a plan never sends one the
    // site does not have. Nothing matched or unreadable: none sent, said in the warning.
    const terms = await siteTerms(site);
    if (!terms) {
      extras.categories = [];
      extras.termWords = "its categories and tags were left off: the website's list could not be read";
    } else {
      const cats = matchTerms(web.categories, terms.categories);
      const tags = matchTerms(web.tags, terms.tags);
      extras.categories = cats.names;
      if (tags.names.length) extras.tags = tags.names;
      const missing = [...cats.missing, ...tags.missing];
      if (missing.length) extras.termWords = `left off because your website has no such category or tag: ${missing.join(', ')}`;
    }
    if (web.slug) extras.slug = web.slug;
    extras.seo = { title: row.title, description: row.meta_description || '', focusKeyword: row.primary_keyword || '' };
    if (row.featured_image_uri) {
      try {
        const img = await readImage({ tenantId, path: row.featured_image_uri });
        extras.featuredImage = {
          dataBase64: img.buffer.toString('base64'),
          contentType: img.contentType || 'image/jpeg',
          filename: `${(web.slug || 'post').slice(0, 80)}.jpg`,
          alt: row.featured_image_alt || row.title,
        };
      } catch (err) {
        console.warn(`[publisher] ${outputId}: the featured image could not be read: ${err.message}`);
        extras.imageUnread = true;
      }
    }
  }

  let r;
  try {
    r = await compose({
      site,
      title: postTitleOf(row.title),
      contentHtml,
      ...(existingPostId ? { existingPostId } : {}),
      excerpt: row.meta_description || null,
      categories: row.plan_item_id ? extras.categories : [category],
      ...(extras.tags ? { tags: extras.tags } : {}),
      ...(extras.slug ? { slug: extras.slug } : {}),
      ...(extras.seo ? { seo: extras.seo } : {}),
      ...(extras.featuredImage ? { featuredImage: extras.featuredImage } : {}),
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

  const warnings = [...(Array.isArray(r.warnings) ? r.warnings : (r.warning ? [r.warning] : []))];
  if (extras.imageUnread) warnings.push('The post is live, but its picture could not be found, so it has none.');
  if (extras.termWords) warnings.push(`The post is live, but ${extras.termWords}.`);
  return {
    ok: true,
    wordpressPostId: wpPostId,
    postUrl: r.postUrl ?? null,
    siteId: site.site_id,
    ...(warnings.length ? { warning: warnings[0], warnings } : {}),
    ...(r.landed ? { landed: r.landed } : {}),
  };
}

export default { PUBLISHABLE_STATUSES, NOT_LIVE_PUBLISH_WORDS, NOT_YET_WORDS, PublishRefused, mayPublishTo, pickPrimarySite, loadPublishable, plannedWebsite, plannedLater, draftPostState, publishApproved };
