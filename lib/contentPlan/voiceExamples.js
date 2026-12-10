// lib/contentPlan/voiceExamples.js - the owner's own past pieces of a series, read as VOICE EXAMPLES
// before ARION writes the next one (9 Dec 2026).
//
// Brandon, 9 Dec 2026 (IA, Ask IDA, Brandon's Take): "It isn't reading the old Brandon's Take articles to get
// the feel and voice down and it's just basically doing what it wants." Until now the drafting read only the
// TITLES of the site's posts (ALREADY COVERED), never their words.
//
// For a piece written AS the owner (a plan row whose label names the owner's series, e.g. "Brandon's Take"),
// the business's newest published posts in the website category of that SAME NAME are read (up to 3), their
// words cut to a size, and put in the prompt as voice examples: match their tone, sentence length and reading
// level; never copy their sentences or facts. Generic for every business: the series is the plan row's own
// label and the category is the site's own; nothing here knows any one site.
//
//   Website Studio site (publish_mode 'static'): arion.site_post + arion.site_term (the posts ARE here).
//   WordPress site: the public posts list (lib/contentPlan/sitePosts.js) for the ids in that category, then
//                   /wp-json/wp/v2/posts/:id?_fields=title,content for each (public, no token).
//
// NEVER THROWS: a site that cannot be read gives [] and the piece is written as before.

import sql from 'mssql';
import { pickPrimarySite as defaultPickSite } from '../contentAgent/publisher.js';
import { resolveSiteBaseUrl } from '../pluginClient.js';
import { readSitePosts as defaultReadSitePosts } from './sitePosts.js';
import { seriesOf, voiceExampleLines } from '../contentAgent/voicePrompt.js';

export { seriesOf, voiceExampleLines };

export const VOICE_MAX = 3;
export const VOICE_CHARS = 6000;
const TIMEOUT_MS = 15_000;

const norm = (s) => String(s || '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

/** An article's HTML (or markdown) as plain paragraphs, headings kept as "## " lines. PURE. */
export function articleText(html) {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, t) => `\n\n${'#'.repeat(Math.max(2, Number(n)))} ${t}\n\n`)
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|li|ul|ol|blockquote|section)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#8217;|&#039;|&rsquo;|&#x27;/g, "'")
    .replace(/&#8220;|&#8221;|&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/&#8211;|&ndash;|&#8212;|&mdash;/g, '-')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*(\n\s*)+/g, '\n\n')
    .trim();
}

/** Cut at a paragraph end near `max` characters. PURE. */
function cut(text, max) {
  const t = String(text || '');
  if (t.length <= max) return t;
  const at = t.lastIndexOf('\n\n', max);
  return `${t.slice(0, at > max * 0.6 ? at : max).trim()}\n[...]`;
}

async function studioExamples(pool, siteId, series, max) {
  const r = await pool.request()
    .input('s', sql.UniqueIdentifier, siteId)
    .input('n', sql.NVarChar(200), norm(series))
    .input('max', sql.Int, max)
    .query(`SELECT TOP (@max) p.title, p.body_html, p.published_at
              FROM arion.site_post p
              JOIN arion.site_post_term pt ON pt.post_id = p.post_id
              JOIN arion.site_term t ON t.term_id = pt.term_id AND t.site_id = p.site_id
             WHERE p.site_id = @s AND t.kind = 'category'
               AND LOWER(LTRIM(RTRIM(REPLACE(t.name, NCHAR(8217), '''')))) = @n
               AND p.status = 'published' AND p.trashed_at IS NULL
               AND p.published_at IS NOT NULL AND p.published_at <= SYSUTCDATETIME()
               AND p.body_html IS NOT NULL
             ORDER BY p.published_at DESC`);
  return (r.recordset || []).map((p) => ({ title: String(p.title || '').trim(), date: p.published_at ? new Date(p.published_at).toISOString().slice(0, 10) : null, html: p.body_html }));
}

async function wordpressExamples(pool, tenantId, site, series, max, deps) {
  const listed = await (deps.readSitePosts || defaultReadSitePosts)(pool, tenantId);
  if (!listed?.ok) return [];
  const hits = (listed.posts || []).filter((p) => p.id && p.status === 'publish' && (p.categories || []).some((c) => norm(c) === norm(series))).slice(0, max);
  const base = resolveSiteBaseUrl(site);
  if (!base || !hits.length) return [];
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const out = [];
  for (const p of hits) {
    try {
      const res = await fetchImpl(`${base}/wp-json/wp/v2/posts/${p.id}?_fields=title,content`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res?.ok) continue;
      const body = await res.json();
      const html = body?.content?.rendered;
      if (html) out.push({ title: p.title, date: p.date ? String(p.date).slice(0, 10) : null, html });
    } catch { /* one post that cannot be read is left out */ }
  }
  return out;
}

/**
 * Up to VOICE_MAX of the owner's published posts in the series, newest first: [{ title, date, text }].
 * [] when the piece is not written as the owner, or nothing could be read.
 */
export async function readVoiceExamples(pool, tenantId, label, deps = {}) {
  const series = seriesOf(label);
  if (!series) return [];
  const max = deps.max || VOICE_MAX;
  try {
    const site = await (deps.pickSite || defaultPickSite)(pool, tenantId);
    if (!site) return [];
    const raw = String(site.publish_mode || '').toLowerCase() === 'static'
      ? await studioExamples(pool, site.site_id, series, max)
      : await wordpressExamples(pool, tenantId, site, series, max, deps);
    return raw.map((p) => ({ title: p.title, date: p.date, text: cut(articleText(p.html), VOICE_CHARS) })).filter((p) => p.text.length > 200);
  } catch (err) {
    console.warn(`[voice-examples] ${tenantId} "${series}": could not be read: ${err.message}`);
    return [];
  }
}

export default { VOICE_MAX, VOICE_CHARS, articleText, seriesOf, readVoiceExamples, voiceExampleLines };
