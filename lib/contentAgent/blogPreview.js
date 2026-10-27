// lib/contentAgent/blogPreview.js - a blog draft previewed on the business's
// own WordPress website (27 Oct 2026, SCOPE_DRAFT_PREVIEW_AND_BUILDER_EDIT
// section 4).
//
//   POST /arion/content-plan/output/:outputId/preview   (routes/arion/contentPlan.js)
//
// We can't redraw a WordPress theme ourselves, so the draft goes to the
// website: the plugin keeps it as ONE draft post (POST /posts/preview-draft,
// IA plugin 2.0.7) and answers a signed link that opens with the real theme
// and no WordPress login. Needs you shows that page at four widths.
//
// THE PREVIEW IS THE PUBLISH PATH. The article HTML is the one the publisher
// sends (the owner's post-editor edit, else the markdown converted by
// postComposer.markdownToHtml) and the Elementor sections are built by the
// same htmlToPostSections the publisher writes with. The draft post's id is
// kept on the draft (wp_draft_post_id, migration 103) so every change reuses
// it, and on approval the publisher publishes THAT post (publisher.js).
//
// Categories and tags are matched to the website's own (siteTerms.js); the
// plugin never creates one from here.
//
// WHEN THE WEBSITE CAN'T: an older plugin (the route is missing), a website
// that is not a connected WordPress site, or one that does not answer: the
// answer is ok:false with a code, the article HTML for a close preview drawn
// in the Portal, and one plain sentence. Never throws for an expected case.

import crypto from 'node:crypto';
import sql from 'mssql';
import { draftPreviewReady, chatDraftReady, articleHtmlOf } from './chatDraft.js';
import { planSchemaReady } from '../contentPlan/store.js';
import { pickPrimarySite as defaultPickSite, mayPublishTo, plannedWebsite } from './publisher.js';
import { siteTermsFor, matchTerms } from '../contentPlan/siteTerms.js';
import { previewDraftPost as defaultPreviewDraftPost } from '../websiteBuilder/pageClient.js';
import { htmlToPostSections } from '../websiteBuilder/postComposer.js';
import { imagePath } from '../contentPlan/imageLink.js';
import { postTitleOf } from './drafting.js';

export const PREVIEW_WORDS = Object.freeze({
  notFound: "That draft isn't one of your blog posts.",
  published: "It's already on your website.",
  empty: 'There is nothing to preview yet. Write the post first.',
  plugin_update_needed: "Your site's plugin needs an update before the preview can use your site's own look. This is a close preview.",
  not_wordpress: "Your website isn't one we can show drafts on, so this is a close preview.",
  not_ready: "Previews on your website aren't switched on for your account yet. This is a close preview.",
  not_live: 'Previews on your website come only from the live service. This is a close preview.',
  site_unreachable: "Your website didn't answer just now, so this is a close preview. Try again in a minute.",
  preview_failed: "Your website couldn't build the preview just now, so this is a close preview. Try again in a minute.",
});

/** The address the website fetches the picture from: signed, absolute, versioned by the stored picture. */
export function previewImageUrl(outputId, featuredImageUri, env = process.env) {
  if (!featuredImageUri) return null;
  const url = imagePath(outputId, true, env);
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const v = crypto.createHash('sha1').update(String(featuredImageUri)).digest('hex').slice(0, 12);
  return `${url}?v=${v}`;
}

/**
 * Why the website could not build the preview, as one of the codes. PURE.
 * A WordPress 404 for an unknown route (rest_no_route) is an older plugin;
 * a 404 with no WordPress answer, or a site with no address or connection,
 * is not a WordPress site we can show drafts on.
 */
export function failureCode(out) {
  if (!out || out.ok) return null;
  if (out.status === 404) {
    const code = out.data && typeof out.data === 'object' ? String(out.data.code || '') : '';
    return code === 'rest_no_route' ? 'plugin_update_needed' : 'not_wordpress';
  }
  if (!out.status && (out.error === 'no_domain_for_site' || out.error === 'site_not_connected')) return 'not_wordpress';
  if (out.error === 'unreachable' || out.error === 'timeout') return 'site_unreachable';
  return 'preview_failed';
}

/**
 * Build (or rebuild) the preview of one blog draft.
 * @returns {Promise<
 *   { ok: true, url, expires_at, post_id, terms_missing?: string[], image_note?: string }
 * | { ok: false, code, html, words }
 * | { ok: false, status, error, message }>}   (the last: nothing to preview at all)
 */
export async function previewBlogDraft({ pool, tenantId, outputId, deps = {} }) {
  const env = deps.env || process.env;
  const refuse = (status, error, message) => ({ ok: false, status, error, message });

  const preview = await (deps.draftPreviewReady || draftPreviewReady)(pool);
  const planned = await (deps.planSchemaReady || planSchemaReady)(pool);
  const extras = await (deps.chatDraftReady || chatDraftReady)(pool);
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('o', sql.UniqueIdentifier, outputId)
    .query(`SELECT o.output_id, o.site_id, o.content_type, o.title, o.body_markdown, o.body_markdown_final,
                   o.meta_description, o.url_slug, o.published_at${extras ? ', o.website_json' : ''}${preview ? ', o.body_html, o.wp_draft_post_id' : ''}${planned ? `,
                   o.plan_item_id, o.featured_image_uri, o.featured_image_alt, i.website_json AS plan_website_json` : ''}
              FROM arion.content_agent_output o${planned ? `
              LEFT JOIN arion.content_plan_item i ON i.tenant_id = o.tenant_id AND i.item_id = o.plan_item_id` : ''}
             WHERE o.tenant_id = @t AND o.output_id = @o`);
  const row = r.recordset?.[0];
  if (!row || row.content_type !== 'blog_post') return refuse(404, 'not_found', PREVIEW_WORDS.notFound);
  if (row.published_at) return refuse(409, 'published', PREVIEW_WORDS.published);

  const html = articleHtmlOf(row);
  if (!String(html || '').trim()) return refuse(400, 'empty', PREVIEW_WORDS.empty);
  const close = (code) => ({ ok: false, code, html, words: PREVIEW_WORDS[code] });

  // Without migration 103 the draft post's id could not be kept, so every
  // preview would leave another draft on the website.
  if (!preview) return close('not_ready');

  const site = await (deps.pickPrimarySite || defaultPickSite)(pool, tenantId, row.site_id || null);
  if (!site) return close('not_wordpress');
  if (!mayPublishTo(site, env)) return close('not_live');

  // The website's own categories and tags: the plan row's settings first, else the draft's.
  const web = plannedWebsite({ website_json: row.plan_website_json || row.website_json || null, url_slug: row.url_slug });
  let categories = [];
  let tags = [];
  if (web.categories.length || web.tags.length) {
    const terms = await (deps.siteTerms || siteTermsFor)(site);
    if (terms) {
      categories = matchTerms(web.categories, terms.categories).names;
      tags = matchTerms(web.tags, terms.tags).names;
    }
  }

  let sections;
  try { sections = htmlToPostSections(html); } catch { sections = undefined; }

  const image = previewImageUrl(row.output_id, row.featured_image_uri, env);
  const out = await (deps.previewDraftPost || defaultPreviewDraftPost)(site, {
    ...(row.wp_draft_post_id ? { post_id: Number(row.wp_draft_post_id) } : {}),
    title: postTitleOf(row.title),
    content_html: html,
    excerpt: row.meta_description || '',
    ...(image ? { featured_image_url: image, featured_image_alt: row.featured_image_alt || row.title || '' } : {}),
    categories,
    tags,
    ...(sections ? { sections } : {}),
  });

  if (!out?.ok) {
    const code = failureCode(out);
    console.warn(`[blog-preview] ${outputId}: rule=preview_${code} status=${out?.status ?? ''} detail=${out?.error || ''}`);
    return close(code);
  }
  const data = out.data || {};
  const postId = Number(data.post_id) || null;
  if (!postId || !data.preview_url) {
    console.warn(`[blog-preview] ${outputId}: rule=preview_no_link`);
    return close('preview_failed');
  }

  // Kept so every change reuses this post and the publisher publishes it.
  if (Number(row.wp_draft_post_id) !== postId) {
    await pool.request()
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('o', sql.UniqueIdentifier, outputId)
      .input('wp', sql.BigInt, postId)
      .query(`UPDATE arion.content_agent_output SET wp_draft_post_id = @wp
               WHERE tenant_id = @t AND output_id = @o AND published_at IS NULL`);
  }

  const missing = Array.isArray(data.terms_missing) ? data.terms_missing.filter(Boolean) : [];
  return {
    ok: true,
    url: String(data.preview_url),
    expires_at: data.expires_at || null,
    post_id: postId,
    ...(missing.length ? { terms_missing: missing } : {}),
    ...(data.image_note ? { image_note: String(data.image_note) } : {}),
  };
}

export default { PREVIEW_WORDS, previewBlogDraft, previewImageUrl, failureCode };
