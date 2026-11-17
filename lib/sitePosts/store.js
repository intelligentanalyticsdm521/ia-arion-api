// lib/sitePosts/store.js — a website's posts on the platform (SCOPE_ARION_REDESIGN
// step 5, piece 5; migration 094). Pure checks first (checkLanding, checkPost,
// checkTerm, landingLimit, isLive), then the SQL. The routes are routes/arion/sitePosts.js.
//
// The model is IA Posts' own: a landing page is where posts live (blog,
// newsletter, portfolio) at its own address; every post belongs to one;
// categories and tags are the site's. A post is a draft or published; only a
// published post whose date has come is compiled into the website.

import sql from 'mssql';
import { cleanPostHtml, excerptOf, slugify, RESERVED_SLUGS } from './html.js';

export const KINDS = ['blog', 'newsletter', 'portfolio'];
export const STATUSES = ['draft', 'published'];

/**
 * How many landing pages (blog pages) each ARION plan has. The plugin's
 * limits were Lite 0, Standard 1, Pro 3, Business 5; Brandon, 12 Nov 2026
 * (approving the blog page flow): "Every plan gets 1 blog page", so Lite has
 * one and + New post works on every plan. Enterprise no cap. An unknown plan
 * is not capped (the standing fail-open rule).
 */
export const LANDING_LIMITS = Object.freeze({ lite: 1, standard: 1, pro: 3, business: 5, enterprise: null });
export function landingLimit(tier) {
  const k = String(tier || '').toLowerCase();
  return k in LANDING_LIMITS ? LANDING_LIMITS[k] : null;
}

const fail = (code, message, status = 400) => Object.assign(new Error(message), { code, status });
const clip = (s, n) => (s == null ? null : String(s).trim().slice(0, n) || null);

/** The most a blog page's look may weigh (the JSON). */
export const LOOK_MAX_BYTES = 64 * 1024;
const LOOK_KEY = /^[a-z0-9_]{1,64}(@(tablet|phone))?$/;

/**
 * A blog page's look (migration 140; Brandon, 11 Nov 2026: "pick your blog
 * theme style and it automatically creates the landing page style"): the
 * Website Studio Posts widget's own settings, kept on the landing page so the
 * pages made for it (page 2, a category's page, each post's page) wear the
 * same skin. { options: { post_skin: "archive", ... }, content?: { ... } }.
 * Options are plain values (text, number, yes/no) under the widget's own keys;
 * content holds what the widget keeps there (the heading band's picture).
 * Null when the owner has not set one (as every landing page before this).
 */
export function checkLook(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw fail('BAD_LOOK', "Send the blog page's look as { options }.");
  const options = {};
  for (const [k, v] of Object.entries(raw.options && typeof raw.options === 'object' && !Array.isArray(raw.options) ? raw.options : {})) {
    if (!LOOK_KEY.test(k)) throw fail('BAD_LOOK', `The look has a setting this page does not know (${String(k).slice(0, 40)}).`);
    if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) options[k] = typeof v === 'string' ? v.slice(0, 2000) : v;
    else throw fail('BAD_LOOK', `The look's ${k} must be words, a number or yes/no.`);
  }
  const out = { options };
  if (raw.content && typeof raw.content === 'object' && !Array.isArray(raw.content)) out.content = raw.content;
  const json = JSON.stringify(out);
  if (Buffer.byteLength(json, 'utf8') > LOOK_MAX_BYTES) throw fail('LOOK_TOO_BIG', "This blog page's look is too big to keep.", 413);
  return out;
}

/** A landing page's fields, checked. `look` is kept only when it was sent (absent: leave the saved look as it is). */
export function checkLanding(raw = {}) {
  const name = clip(raw.name, 200);
  if (!name) throw fail('NAME_REQUIRED', 'Give the landing page a name.');
  const slug = slugify(raw.slug || name);
  if (!slug) throw fail('BAD_ADDRESS', 'The address needs at least one letter or number.');
  if (RESERVED_SLUGS.has(slug)) throw fail('RESERVED_ADDRESS', `/${slug}/ is kept for the website itself. Choose another address.`);
  const kind = KINDS.includes(raw.kind) ? raw.kind : 'blog';
  const out = { name, slug, kind, intro: clip(raw.intro, 2000) };
  if (Object.prototype.hasOwnProperty.call(raw, 'look')) out.look = checkLook(raw.look);
  return out;
}

/** The look as the database keeps it (null, or the JSON). */
function lookJson(look) {
  return look ? JSON.stringify(look) : null;
}
function lookOf(json) {
  if (!json) return null;
  try { const v = JSON.parse(json); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

/** A post's fields, checked and cleaned. `now` is a published post's date when none is given. */
export function checkPost(raw = {}, { now = new Date() } = {}) {
  const title = clip(raw.title, 300);
  if (!title) throw fail('TITLE_REQUIRED', 'Give the post a title.');
  if (!raw.landingId) throw fail('LANDING_REQUIRED', 'Choose the landing page this post lives on.');
  const slug = slugify(raw.slug || title, 160);
  if (!slug) throw fail('BAD_ADDRESS', 'The address needs at least one letter or number.');
  const status = STATUSES.includes(raw.status) ? raw.status : 'draft';
  let publishedAt = raw.publishedAt ? new Date(raw.publishedAt) : null;
  if (publishedAt && Number.isNaN(publishedAt.getTime())) throw fail('BAD_DATE', 'That date could not be read.');
  if (status === 'published' && !publishedAt) publishedAt = now;
  let image = null;
  if (raw.image && typeof raw.image === 'object' && raw.image.src) {
    const src = String(raw.image.src);
    if (!/^(https?:\/\/|\/)[^\s"'<>]*$/i.test(src) || src.startsWith('//')) throw fail('BAD_IMAGE', 'That picture address cannot be used.');
    image = {
      src,
      alt: clip(raw.image.alt, 300) || '',
      ...(Number(raw.image.width) > 0 ? { width: Math.round(Number(raw.image.width)) } : {}),
      ...(Number(raw.image.height) > 0 ? { height: Math.round(Number(raw.image.height)) } : {}),
      ...(raw.image.assetId ? { assetId: String(raw.image.assetId).slice(0, 100) } : {}),
    };
  }
  const names = (v) => [...new Set((Array.isArray(v) ? v : []).map((x) => clip(x, 120)).filter(Boolean))].slice(0, 50);
  return {
    landingId: String(raw.landingId),
    title,
    slug,
    status,
    publishedAt,
    excerpt: clip(raw.excerpt, 1000),
    bodyHtml: cleanPostHtml(raw.bodyHtml || ''),
    image,
    authorName: clip(raw.authorName, 200),
    seoTitle: clip(raw.seoTitle, 300),
    seoDescription: clip(raw.seoDescription, 500),
    focusKeyword: clip(raw.focusKeyword, 200),
    noindex: raw.noindex === true,
    categories: names(raw.categories),
    tags: names(raw.tags),
  };
}

/** The most a post's Studio body may weigh (the JSON). */
export const DESIGN_MAX_BYTES = 2 * 1024 * 1024;
const PART_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/**
 * A post's body built in Website Studio (6 Nov 2026, Brandon: "posts use the
 * same flow"), checked: { sections: [...], parts?: { header?, footer? } }.
 * The sections are the Portal Design Builder's (src/design/schema.ts); they
 * are kept as they are and compiled by the Portal at publish, like the pages.
 * `parts` is the post's own header and footer: a part id or "none".
 */
export function checkPostDesign(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail('BAD_DESIGN', 'Send the post body as { sections }.');
  if (!Array.isArray(raw.sections)) throw fail('BAD_DESIGN', 'The post body needs a list of sections.');
  for (const s of raw.sections) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !Array.isArray(s.columns)) throw fail('BAD_DESIGN', 'Each section of the post body needs an id and its columns.');
  }
  const out = { sections: raw.sections };
  if (raw.parts && typeof raw.parts === 'object') {
    const parts = {};
    for (const k of ['header', 'footer']) {
      const v = raw.parts[k];
      if (v === undefined || v === null || v === '') continue;
      if (typeof v !== 'string' || !(v === 'none' || PART_ID.test(v))) throw fail('BAD_DESIGN', `The post's ${k} must be one of the website's ${k}s, or none.`);
      parts[k] = v;
    }
    if (parts.header || parts.footer) out.parts = parts;
  }
  const json = JSON.stringify(out);
  if (Buffer.byteLength(json, 'utf8') > DESIGN_MAX_BYTES) throw fail('DESIGN_TOO_BIG', 'This post body is too big to keep. Take some pictures or sections out.', 413);
  return { design: out, json };
}

/** A category or tag, checked. */
export function checkTerm(raw = {}) {
  const kind = raw.kind === 'tag' ? 'tag' : raw.kind === 'category' ? 'category' : null;
  if (!kind) throw fail('BAD_KIND', 'A category or a tag.');
  const name = clip(raw.name, 120);
  if (!name) throw fail('NAME_REQUIRED', 'Give it a name.');
  const slug = slugify(raw.slug || name);
  if (!slug) throw fail('BAD_ADDRESS', 'The name needs at least one letter or number.');
  return { kind, name, slug, description: clip(raw.description, 1000) };
}

/** Is a post on the website now? Published, not in the trash, and its date has come. */
export function isLive(post, now = new Date()) {
  return post.status === 'published' && !post.trashed_at && (!post.published_at || new Date(post.published_at) <= now);
}

/* ── SQL ─────────────────────────────────────────────────────────────────── */

const U = sql.UniqueIdentifier;
const low = (v) => String(v).toLowerCase();
const dupe = (e) => !!e && (e.number === 2627 || e.number === 2601);

function postView(r, termIds) {
  let image = null;
  try { image = r.image_json ? JSON.parse(r.image_json) : null; } catch { image = null; }
  // The body built in Website Studio (migration 111): the whole of it, or (in a list) only its own header and footer.
  let design = null;
  try {
    if (r.design_json) design = JSON.parse(r.design_json);
    else if (r.design_parts) design = { sections: [], parts: JSON.parse(r.design_parts), partsOnly: true };
  } catch { design = null; }
  return {
    postId: r.post_id,
    landingId: r.landing_id,
    title: r.title,
    slug: r.slug,
    excerpt: r.excerpt,
    bodyHtml: r.body_html,
    image,
    status: r.status,
    publishedAt: r.published_at,
    authorName: r.author_name,
    seoTitle: r.seo_title,
    seoDescription: r.seo_description,
    focusKeyword: r.focus_keyword,
    noindex: !!r.noindex,
    source: r.source,
    // The WordPress post id an import brought it over from (a newsletter issue's wp_post_id; Newsletter from a post, 17 Nov 2026).
    sourceRef: r.source_ref ?? null,
    trashed: !!r.trashed_at,
    trashedAt: r.trashed_at,
    updatedAt: r.updated_at,
    updatedBy: r.updated_by,
    termIds: termIds.get(low(r.post_id)) || [],
    design,
  };
}

/** Everything the Posts page shows: landing pages, posts (trash included, flagged), categories and tags with counts. */
export async function readAll(pool, siteId, { withBody = false } = {}) {
  const body = withBody ? 'body_html, design_json' : "CAST(N'' AS NVARCHAR(1)) AS body_html, JSON_QUERY(design_json, '$.parts') AS design_parts";
  const [l, p, t, pt] = await Promise.all([
    pool.request().input('siteId', U, siteId)
      .query('SELECT landing_id, name, slug, kind, intro, look_json, created_at, updated_at FROM arion.site_post_landing WHERE site_id = @siteId ORDER BY created_at'),
    pool.request().input('siteId', U, siteId)
      .query(`SELECT post_id, landing_id, title, slug, excerpt, ${body}, image_json, status, published_at, author_name, seo_title, seo_description,
                     focus_keyword, noindex, source, source_ref, updated_at, updated_by, trashed_at
              FROM arion.site_post WHERE site_id = @siteId ORDER BY COALESCE(published_at, created_at) DESC`),
    pool.request().input('siteId', U, siteId)
      .query('SELECT term_id, kind, name, slug, description FROM arion.site_term WHERE site_id = @siteId ORDER BY kind, name'),
    pool.request().input('siteId', U, siteId)
      .query('SELECT pt.post_id, pt.term_id FROM arion.site_post_term pt JOIN arion.site_post p ON p.post_id = pt.post_id WHERE p.site_id = @siteId'),
  ]);
  const termIds = new Map();
  const counts = new Map();
  const trashed = new Set(p.recordset.filter((r) => r.trashed_at).map((r) => low(r.post_id)));
  for (const r of pt.recordset) {
    const k = low(r.post_id);
    if (!termIds.has(k)) termIds.set(k, []);
    termIds.get(k).push(r.term_id);
    if (!trashed.has(k)) counts.set(low(r.term_id), (counts.get(low(r.term_id)) || 0) + 1);
  }
  const posts = p.recordset.map((r) => postView(r, termIds));
  const perLanding = new Map();
  for (const x of posts) if (!x.trashed) perLanding.set(low(x.landingId), (perLanding.get(low(x.landingId)) || 0) + 1);
  return {
    landings: l.recordset.map((r) => ({ landingId: r.landing_id, name: r.name, slug: r.slug, kind: r.kind, intro: r.intro, look: lookOf(r.look_json), posts: perLanding.get(low(r.landing_id)) || 0 })),
    posts,
    terms: t.recordset.map((r) => ({ termId: r.term_id, kind: r.kind, name: r.name, slug: r.slug, description: r.description, posts: counts.get(low(r.term_id)) || 0 })),
  };
}

export async function getPost(pool, siteId, postId) {
  const r = await pool.request().input('siteId', U, siteId).input('postId', U, postId)
    .query('SELECT * FROM arion.site_post WHERE site_id = @siteId AND post_id = @postId');
  if (!r.recordset[0]) return null;
  const t = await pool.request().input('postId', U, postId).query('SELECT term_id FROM arion.site_post_term WHERE post_id = @postId');
  return postView(r.recordset[0], new Map([[low(postId), t.recordset.map((x) => x.term_id)]]));
}

async function landingOf(pool, siteId, landingId) {
  const r = await pool.request().input('siteId', U, siteId).input('landingId', U, landingId)
    .query('SELECT landing_id, slug FROM arion.site_post_landing WHERE site_id = @siteId AND landing_id = @landingId');
  return r.recordset[0] || null;
}

export async function countLandings(pool, siteId) {
  const c = await pool.request().input('siteId', U, siteId).query('SELECT COUNT(*) AS n FROM arion.site_post_landing WHERE site_id = @siteId');
  return c.recordset[0].n;
}

/** A refusal when the plan's landing pages are all in use, else null. */
export function landingLimitRefusal(count, limit) {
  if (limit == null || count < limit) return null;
  return fail('LANDING_LIMIT', limit === 0
    ? 'Landing pages come with ARION Standard and up.'
    : `Your plan has ${limit} landing page${limit === 1 ? '' : 's'}, and ${limit === 1 ? 'it is' : 'they are all'} in use.`, 403);
}

export async function createLanding(pool, siteId, input, { by = null, limit = null } = {}) {
  const refusal = landingLimitRefusal(await countLandings(pool, siteId), limit);
  if (refusal) throw refusal;
  try {
    const r = await pool.request().input('siteId', U, siteId).input('name', sql.NVarChar(200), input.name).input('slug', sql.NVarChar(120), input.slug)
      .input('kind', sql.NVarChar(20), input.kind).input('intro', sql.NVarChar(2000), input.intro).input('by', sql.NVarChar(200), by)
      .input('look', sql.NVarChar(sql.MAX), lookJson(input.look))
      .query('INSERT INTO arion.site_post_landing (site_id, name, slug, kind, intro, look_json, created_by) OUTPUT inserted.landing_id VALUES (@siteId, @name, @slug, @kind, @intro, @look, @by)');
    return r.recordset[0].landing_id;
  } catch (e) {
    if (dupe(e)) throw fail('ADDRESS_TAKEN', `Another landing page already uses /${input.slug}/.`, 409);
    throw e;
  }
}

export async function updateLanding(pool, siteId, landingId, input) {
  try {
    const r = await pool.request().input('siteId', U, siteId).input('landingId', U, landingId).input('name', sql.NVarChar(200), input.name)
      .input('slug', sql.NVarChar(120), input.slug).input('kind', sql.NVarChar(20), input.kind).input('intro', sql.NVarChar(2000), input.intro)
      .input('look', sql.NVarChar(sql.MAX), lookJson(input.look))
      // A change that does not send a look keeps the saved one (the Edit pop-up sends none).
      .query(`UPDATE arion.site_post_landing SET name = @name, slug = @slug, kind = @kind, intro = @intro,
              ${'look' in input ? 'look_json = @look, ' : ''}updated_at = SYSDATETIMEOFFSET() WHERE site_id = @siteId AND landing_id = @landingId`);
    return r.rowsAffected[0] === 1;
  } catch (e) {
    if (dupe(e)) throw fail('ADDRESS_TAKEN', `Another landing page already uses /${input.slug}/.`, 409);
    throw e;
  }
}

/** A landing page goes only when no post (in the trash or not) lives on it. */
export async function deleteLanding(pool, siteId, landingId) {
  const c = await pool.request().input('siteId', U, siteId).input('landingId', U, landingId)
    .query('SELECT COUNT(*) AS n FROM arion.site_post WHERE site_id = @siteId AND landing_id = @landingId');
  if (c.recordset[0].n > 0) throw fail('LANDING_HAS_POSTS', "Move this landing page's posts to another one first (the ones in the trash too).", 409);
  const r = await pool.request().input('siteId', U, siteId).input('landingId', U, landingId)
    .query('DELETE FROM arion.site_post_landing WHERE site_id = @siteId AND landing_id = @landingId');
  return r.rowsAffected[0] === 1;
}

/** Categories and tags by name, made when new. Returns their ids. */
async function termsByName(tx, siteId, kind, names) {
  const ids = [];
  for (const name of names) {
    const slug = slugify(name);
    if (!slug) continue;
    const r = await new sql.Request(tx).input('siteId', U, siteId).input('kind', sql.NVarChar(10), kind)
      .input('name', sql.NVarChar(120), name).input('slug', sql.NVarChar(120), slug)
      // The term of that name first (a WordPress import keeps WordPress's own address for it:
      // "How-To & Resources" at how-to-resources), else the one at the name's address.
      .query(`DECLARE @id UNIQUEIDENTIFIER = (SELECT TOP 1 term_id FROM arion.site_term WHERE site_id = @siteId AND kind = @kind AND (name = @name OR slug = @slug)
                                              ORDER BY CASE WHEN name = @name THEN 0 ELSE 1 END);
              IF @id IS NULL BEGIN SET @id = NEWID(); INSERT INTO arion.site_term (term_id, site_id, kind, name, slug) VALUES (@id, @siteId, @kind, @name, @slug); END
              SELECT @id AS term_id;`);
    ids.push(r.recordset[0].term_id);
  }
  return ids;
}

/** Create (no postId) or change a post, with its categories and tags, in one transaction. */
export async function savePost(pool, siteId, post, { postId = null, by = null, source = 'platform', sourceRef = null } = {}) {
  const landing = await landingOf(pool, siteId, post.landingId);
  if (!landing) throw fail('LANDING_NOT_FOUND', 'That landing page is not on this website.');
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const q = new sql.Request(tx).input('siteId', U, siteId).input('landingId', U, post.landingId)
      .input('title', sql.NVarChar(300), post.title).input('slug', sql.NVarChar(160), post.slug)
      .input('excerpt', sql.NVarChar(1000), post.excerpt).input('body', sql.NVarChar(sql.MAX), post.bodyHtml)
      .input('image', sql.NVarChar(4000), post.image ? JSON.stringify(post.image) : null)
      .input('status', sql.NVarChar(12), post.status).input('publishedAt', sql.DateTimeOffset, post.publishedAt)
      .input('author', sql.NVarChar(200), post.authorName).input('seoTitle', sql.NVarChar(300), post.seoTitle)
      .input('seoDesc', sql.NVarChar(500), post.seoDescription).input('focus', sql.NVarChar(200), post.focusKeyword)
      .input('noindex', sql.Bit, post.noindex ? 1 : 0).input('by', sql.NVarChar(200), by);
    let id = postId;
    if (id) {
      const r = await q.input('postId', U, id).query(`UPDATE arion.site_post SET landing_id = @landingId, title = @title, slug = @slug, excerpt = @excerpt,
            body_html = @body, image_json = @image, status = @status, published_at = @publishedAt, author_name = @author, seo_title = @seoTitle,
            seo_description = @seoDesc, focus_keyword = @focus, noindex = @noindex, updated_at = SYSDATETIMEOFFSET(), updated_by = @by
          WHERE site_id = @siteId AND post_id = @postId`);
      if (r.rowsAffected[0] !== 1) throw fail('NOT_FOUND', 'Post not found', 404);
    } else {
      const r = await q.input('source', sql.NVarChar(20), source).input('sourceRef', sql.NVarChar(100), sourceRef)
        .query(`INSERT INTO arion.site_post (site_id, landing_id, title, slug, excerpt, body_html, image_json, status, published_at, author_name,
                  seo_title, seo_description, focus_keyword, noindex, source, source_ref, created_by, updated_by)
                OUTPUT inserted.post_id
                VALUES (@siteId, @landingId, @title, @slug, @excerpt, @body, @image, @status, @publishedAt, @author,
                  @seoTitle, @seoDesc, @focus, @noindex, @source, @sourceRef, @by, @by)`);
      id = r.recordset[0].post_id;
    }
    const termIds = [...await termsByName(tx, siteId, 'category', post.categories), ...await termsByName(tx, siteId, 'tag', post.tags)];
    await new sql.Request(tx).input('postId', U, id).query('DELETE FROM arion.site_post_term WHERE post_id = @postId');
    for (const t of new Set(termIds.map(low))) {
      await new sql.Request(tx).input('postId', U, id).input('termId', U, t).query('INSERT INTO arion.site_post_term (post_id, term_id) VALUES (@postId, @termId)');
    }
    await tx.commit();
    return id;
  } catch (e) {
    try { await tx.rollback(); } catch { /* already rolled back */ }
    if (dupe(e)) throw fail('ADDRESS_TAKEN', `Another post on /${landing.slug}/ already uses the address ${post.slug}.`, 409);
    throw e;
  }
}

/**
 * Publish a post as it is (Newsletter from a post, 17 Nov 2026: the slot's website time): published,
 * dated `now` unless it already has a date; nothing else changes. False when the post is not on this site.
 */
export async function publishPost(pool, siteId, postId, now = new Date(), by = null) {
  const r = await pool.request().input('siteId', U, siteId).input('postId', U, postId)
    .input('now', sql.DateTimeOffset, now).input('by', sql.NVarChar(200), by)
    .query(`UPDATE arion.site_post SET status = N'published', published_at = COALESCE(published_at, @now), updated_at = SYSDATETIMEOFFSET(), updated_by = @by
            WHERE site_id = @siteId AND post_id = @postId AND trashed_at IS NULL`);
  return r.rowsAffected[0] === 1;
}

/** Keep a post's Studio body (checkPostDesign's json); false when the post is not on this site. */
export async function savePostDesign(pool, siteId, postId, json, by = null) {
  const r = await pool.request().input('siteId', U, siteId).input('postId', U, postId)
    .input('design', sql.NVarChar(sql.MAX), json).input('by', sql.NVarChar(200), by)
    .query(`UPDATE arion.site_post SET design_json = @design, updated_at = SYSDATETIMEOFFSET(), updated_by = @by
            OUTPUT inserted.updated_at
            WHERE site_id = @siteId AND post_id = @postId`);
  return r.recordset[0] ? { updatedAt: r.recordset[0].updated_at } : null;
}

/** Into the trash (off the website at the next publish) or back out. Never deleted for good here. */
export async function setTrashed(pool, siteId, postId, trashed, by = null) {
  try {
    const r = await pool.request().input('siteId', U, siteId).input('postId', U, postId).input('by', sql.NVarChar(200), by)
      .query(`UPDATE arion.site_post SET trashed_at = ${trashed ? 'SYSDATETIMEOFFSET()' : 'NULL'}, updated_at = SYSDATETIMEOFFSET(), updated_by = @by
              WHERE site_id = @siteId AND post_id = @postId`);
    return r.rowsAffected[0] === 1;
  } catch (e) {
    if (dupe(e)) throw fail('ADDRESS_TAKEN', "Another post now uses this post's address. Change one of the addresses first.", 409);
    throw e;
  }
}

/**
 * A post's categories or tags as a list of names, checked like checkPost's: trimmed, 120 characters,
 * no repeats (any case), at most 50. null: that kind was not sent (it stays as it is). PURE.
 * (D-ASK-IDA-POST-CATEGORY-MISROUTE, 17 Nov 2026: IDA Advanced changes a post's categories and tags.)
 */
export function checkTermNames(v) {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v)) throw fail('BAD_NAMES', 'Send the names as a list.');
  const out = [];
  for (const x of v) {
    const n = clip(x, 120);
    if (n && !out.some((y) => y.toLowerCase() === n.toLowerCase())) out.push(n);
  }
  return out.slice(0, 50);
}

/**
 * Change ONLY a post's categories and/or tags (a kind left null stays as it is), in one transaction;
 * the categories and tags are made when new, as savePost does. Pinned to the site.
 * → { title, before: { categories, tags }, after: { categories, tags } } | null (the post is not on this site).
 */
export async function setPostTerms(pool, siteId, postId, { categories = null, tags = null } = {}, by = null) {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const p = await new sql.Request(tx).input('siteId', U, siteId).input('postId', U, postId)
      .query('SELECT post_id, title FROM arion.site_post WITH (UPDLOCK) WHERE site_id = @siteId AND post_id = @postId');
    if (!p.recordset[0]) { await tx.rollback(); return null; }
    const now = await new sql.Request(tx).input('postId', U, postId)
      .query(`SELECT t.term_id, t.kind, t.name FROM arion.site_post_term pt JOIN arion.site_term t ON t.term_id = pt.term_id
              WHERE pt.post_id = @postId ORDER BY t.name`);
    const names = (kind) => now.recordset.filter((r) => r.kind === kind).map((r) => r.name);
    const before = { categories: names('category'), tags: names('tag') };
    for (const [kind, list] of [['category', categories], ['tag', tags]]) {
      if (list === null) continue;
      const ids = await termsByName(tx, siteId, kind, list);
      await new sql.Request(tx).input('postId', U, postId).input('kind', sql.NVarChar(10), kind)
        .query(`DELETE pt FROM arion.site_post_term pt JOIN arion.site_term t ON t.term_id = pt.term_id
                WHERE pt.post_id = @postId AND t.kind = @kind`);
      for (const t of new Set(ids.map(low))) {
        await new sql.Request(tx).input('postId', U, postId).input('termId', U, t).query('INSERT INTO arion.site_post_term (post_id, term_id) VALUES (@postId, @termId)');
      }
    }
    await new sql.Request(tx).input('siteId', U, siteId).input('postId', U, postId).input('by', sql.NVarChar(200), by)
      .query('UPDATE arion.site_post SET updated_at = SYSDATETIMEOFFSET(), updated_by = @by WHERE site_id = @siteId AND post_id = @postId');
    await tx.commit();
    return { title: p.recordset[0].title, before, after: { categories: categories ?? before.categories, tags: tags ?? before.tags } };
  } catch (e) {
    try { await tx.rollback(); } catch { /* already rolled back */ }
    throw e;
  }
}

export async function createTerm(pool, siteId, term) {
  try {
    const r = await pool.request().input('siteId', U, siteId).input('kind', sql.NVarChar(10), term.kind).input('name', sql.NVarChar(120), term.name)
      .input('slug', sql.NVarChar(120), term.slug).input('description', sql.NVarChar(1000), term.description)
      .query('INSERT INTO arion.site_term (site_id, kind, name, slug, description) OUTPUT inserted.term_id VALUES (@siteId, @kind, @name, @slug, @description)');
    return r.recordset[0].term_id;
  } catch (e) {
    if (dupe(e)) throw fail('NAME_TAKEN', `There is already a ${term.kind} called ${term.name}.`, 409);
    throw e;
  }
}

export async function updateTerm(pool, siteId, termId, term) {
  try {
    const r = await pool.request().input('siteId', U, siteId).input('termId', U, termId).input('name', sql.NVarChar(120), term.name)
      .input('slug', sql.NVarChar(120), term.slug).input('description', sql.NVarChar(1000), term.description)
      .query('UPDATE arion.site_term SET name = @name, slug = @slug, description = @description WHERE site_id = @siteId AND term_id = @termId');
    return r.rowsAffected[0] === 1;
  } catch (e) {
    if (dupe(e)) throw fail('NAME_TAKEN', `There is already one called ${term.name}.`, 409);
    throw e;
  }
}

/** A category or tag goes; its posts stay, without it. */
export async function deleteTerm(pool, siteId, termId) {
  const r = await pool.request().input('siteId', U, siteId).input('termId', U, termId)
    .query('DELETE FROM arion.site_term WHERE site_id = @siteId AND term_id = @termId');
  return r.rowsAffected[0] === 1;
}

/** Shape what the website shows from readAll's answer (pure): live posts with their categories and tags. */
export function publishView(all, now = new Date()) {
  const terms = new Map(all.terms.map((t) => [low(t.termId), t]));
  const posts = all.posts
    .filter((p) => isLive({ status: p.status, trashed_at: p.trashedAt, published_at: p.publishedAt }, now))
    .map((p) => {
      const mine = p.termIds.map((id) => terms.get(low(id))).filter(Boolean);
      const { termIds: _t, trashed: _x, trashedAt: _y, updatedBy: _u, ...rest } = p;
      return {
        ...rest,
        excerpt: p.excerpt || excerptOf(p.bodyHtml),
        categories: mine.filter((t) => t.kind === 'category').map((t) => ({ name: t.name, slug: t.slug })),
        tags: mine.filter((t) => t.kind === 'tag').map((t) => ({ name: t.name, slug: t.slug })),
      };
    });
  const used = new Set(posts.flatMap((p) => [...p.categories, ...p.tags].map((t) => `${t.slug}`)));
  return {
    landings: all.landings.map(({ posts: _n, ...l }) => l),
    posts,
    terms: all.terms.filter((t) => used.has(t.slug)).map(({ posts: _n, termId: _i, ...t }) => t),
  };
}

/** What the website shows, read from the database. */
export async function forPublish(pool, siteId, now = new Date()) {
  return publishView(await readAll(pool, siteId, { withBody: true }), now);
}

export default {
  KINDS, STATUSES, LANDING_LIMITS, landingLimit, landingLimitRefusal, checkLanding, checkLook, LOOK_MAX_BYTES, checkPost, checkTerm, isLive, publishView,
  readAll, getPost, countLandings, createLanding, updateLanding, deleteLanding, savePost, publishPost, setTrashed, createTerm, updateTerm, deleteTerm, forPublish,
  checkPostDesign, savePostDesign, DESIGN_MAX_BYTES, checkTermNames, setPostTerms,
};
