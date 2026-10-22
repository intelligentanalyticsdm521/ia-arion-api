// lib/sitePosts/wxr.js — a website's posts as WordPress's own import file
// (WXR 1.2, what Tools > Import > WordPress reads; piece 7: "Export to
// WordPress"). Pure.
//
//   every post not in the trash (drafts stay drafts), with its body, summary,
//   date, address, author, categories and tags; its landing page becomes a
//   category too, so the posts keep their grouping;
//   its pictures as attachments with their full address on the live website,
//   so the importer's "Download and import file attachments" brings them over;
//   the search title, description and focus search as Rank Math's fields.

const cdata = (s) => `<![CDATA[${String(s ?? '').replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pad = (n) => String(n).padStart(2, '0');
/** "2026-10-22 14:05:00" in UTC (WordPress's post_date_gmt). */
const wpDate = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;

/** A site path made absolute on the live website (pictures the importer downloads). */
const absolute = (origin, src) => (/^https?:\/\//i.test(src) ? src : `${origin}${src.startsWith('/') ? '' : '/'}${src}`);

/**
 * @param {{ origin: string, name: string, landings: object[], posts: object[], terms: object[], now?: Date }} a
 *   posts: lib/sitePosts/store.js readAll(withBody) posts (trash included; left out here)
 * @returns {string} the WXR file
 */
export function toWxr({ origin, name, landings, posts, terms, now = new Date() }) {
  const o = String(origin || '').replace(/\/+$/, '');
  const landingBy = new Map(landings.map((l) => [String(l.landingId).toLowerCase(), l]));
  const termBy = new Map(terms.map((t) => [String(t.termId).toLowerCase(), t]));
  const live = posts.filter((p) => !p.trashed);
  let nextId = 1;
  const ids = new Map();
  const idFor = (key) => { if (!ids.has(key)) ids.set(key, nextId++); return ids.get(key); };

  const cats = [
    ...landings.map((l) => ({ slug: l.slug, name: l.name })),
    ...terms.filter((t) => t.kind === 'category' && !landings.some((l) => l.slug === t.slug)).map((t) => ({ slug: t.slug, name: t.name })),
  ];
  const tags = terms.filter((t) => t.kind === 'tag');

  const items = [];
  for (const p of live) {
    const id = idFor(`post:${p.postId}`);
    const l = landingBy.get(String(p.landingId).toLowerCase());
    const mine = (p.termIds || []).map((x) => termBy.get(String(x).toLowerCase())).filter(Boolean);
    const date = p.publishedAt ? new Date(p.publishedAt) : now;
    const body = String(p.bodyHtml || '').replace(/(<img[^>]*\bsrc=")(\/[^"]*)"/g, (m, a, src) => `${a}${esc(absolute(o, src))}"`);
    const pictures = [...new Set([...(p.image?.src ? [p.image.src] : []), ...[...String(p.bodyHtml || '').matchAll(/<img[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1])])];
    const meta = [];
    if (p.image?.src) meta.push(['_thumbnail_id', String(idFor(`att:${p.postId}:${p.image.src}`))]);
    if (p.seoTitle) meta.push(['rank_math_title', p.seoTitle]);
    if (p.seoDescription) meta.push(['rank_math_description', p.seoDescription]);
    if (p.focusKeyword) meta.push(['rank_math_focus_keyword', p.focusKeyword]);
    if (p.noindex) meta.push(['rank_math_robots', 'a:1:{i:0;s:7:"noindex";}']);
    items.push([
      '<item>',
      `<title>${cdata(p.title)}</title>`,
      `<link>${esc(l ? `${o}/${l.slug}/${p.slug}/` : `${o}/`)}</link>`,
      `<pubDate>${esc(date.toUTCString())}</pubDate>`,
      `<dc:creator>${cdata(p.authorName || 'admin')}</dc:creator>`,
      `<guid isPermaLink="false">${esc(`${o}/?p=${id}`)}</guid>`,
      '<description></description>',
      `<content:encoded>${cdata(body)}</content:encoded>`,
      `<excerpt:encoded>${cdata(p.excerpt || '')}</excerpt:encoded>`,
      `<wp:post_id>${id}</wp:post_id>`,
      `<wp:post_date>${cdata(wpDate(date))}</wp:post_date>`,
      `<wp:post_date_gmt>${cdata(wpDate(date))}</wp:post_date_gmt>`,
      '<wp:comment_status><![CDATA[closed]]></wp:comment_status>',
      '<wp:ping_status><![CDATA[closed]]></wp:ping_status>',
      `<wp:post_name>${cdata(p.slug)}</wp:post_name>`,
      `<wp:status>${cdata(p.status === 'published' ? (p.publishedAt && new Date(p.publishedAt) > now ? 'future' : 'publish') : 'draft')}</wp:status>`,
      '<wp:post_parent>0</wp:post_parent>',
      '<wp:menu_order>0</wp:menu_order>',
      '<wp:post_type><![CDATA[post]]></wp:post_type>',
      '<wp:post_password><![CDATA[]]></wp:post_password>',
      '<wp:is_sticky>0</wp:is_sticky>',
      ...(l ? [`<category domain="category" nicename="${esc(l.slug)}">${cdata(l.name)}</category>`] : []),
      ...mine.filter((t) => t.kind === 'category' && (!l || t.slug !== l.slug)).map((t) => `<category domain="category" nicename="${esc(t.slug)}">${cdata(t.name)}</category>`),
      ...mine.filter((t) => t.kind === 'tag').map((t) => `<category domain="post_tag" nicename="${esc(t.slug)}">${cdata(t.name)}</category>`),
      ...meta.map(([k, v]) => `<wp:postmeta><wp:meta_key>${cdata(k)}</wp:meta_key><wp:meta_value>${cdata(v)}</wp:meta_value></wp:postmeta>`),
      '</item>',
    ].join('\n'));
    for (const src of pictures) {
      const aid = idFor(`att:${p.postId}:${src}`);
      const url = absolute(o, src);
      const file = url.split('?')[0].split('/').pop() || `picture-${aid}`;
      items.push([
        '<item>',
        `<title>${cdata(file)}</title>`,
        `<link>${esc(url)}</link>`,
        `<pubDate>${esc(date.toUTCString())}</pubDate>`,
        `<dc:creator>${cdata(p.authorName || 'admin')}</dc:creator>`,
        `<guid isPermaLink="false">${esc(url)}</guid>`,
        '<description></description>',
        '<content:encoded><![CDATA[]]></content:encoded>',
        '<excerpt:encoded><![CDATA[]]></excerpt:encoded>',
        `<wp:post_id>${aid}</wp:post_id>`,
        `<wp:post_date>${cdata(wpDate(date))}</wp:post_date>`,
        `<wp:post_date_gmt>${cdata(wpDate(date))}</wp:post_date_gmt>`,
        `<wp:post_name>${cdata(file.replace(/\.[a-z0-9]+$/i, ''))}</wp:post_name>`,
        '<wp:status><![CDATA[inherit]]></wp:status>',
        `<wp:post_parent>${id}</wp:post_parent>`,
        '<wp:menu_order>0</wp:menu_order>',
        '<wp:post_type><![CDATA[attachment]]></wp:post_type>',
        `<wp:attachment_url>${cdata(url)}</wp:attachment_url>`,
        '</item>',
      ].join('\n'));
    }
  }

  return [
    '<?xml version="1.0" encoding="UTF-8" ?>',
    '<!-- Exported from ARION. Import with WordPress: Tools > Import > WordPress, and tick "Download and import file attachments". -->',
    '<rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wfw="http://wellformedweb.org/CommentAPI/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/">',
    '<channel>',
    `<title>${cdata(name || 'Website')}</title>`,
    `<link>${esc(o)}</link>`,
    '<description></description>',
    `<pubDate>${esc(now.toUTCString())}</pubDate>`,
    '<language>en-US</language>',
    '<wp:wxr_version>1.2</wp:wxr_version>',
    `<wp:base_site_url>${esc(o)}</wp:base_site_url>`,
    `<wp:base_blog_url>${esc(o)}</wp:base_blog_url>`,
    ...cats.map((c, i) => `<wp:category><wp:term_id>${i + 1}</wp:term_id><wp:category_nicename>${cdata(c.slug)}</wp:category_nicename><wp:category_parent><![CDATA[]]></wp:category_parent><wp:cat_name>${cdata(c.name)}</wp:cat_name></wp:category>`),
    ...tags.map((t, i) => `<wp:tag><wp:term_id>${cats.length + i + 1}</wp:term_id><wp:tag_slug>${cdata(t.slug)}</wp:tag_slug><wp:tag_name>${cdata(t.name)}</wp:tag_name></wp:tag>`),
    ...items,
    '</channel>',
    '</rss>',
    '',
  ].join('\n');
}

export default { toWxr };
