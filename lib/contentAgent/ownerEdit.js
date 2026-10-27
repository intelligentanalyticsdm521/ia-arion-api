// lib/contentAgent/ownerEdit.js - the owner changes a draft's words without
// approving it (27 Oct 2026, SCOPE_DRAFT_PREVIEW_AND_BUILDER_EDIT section 1.4).
//
//   PATCH /arion/content-agent/output/:id
//   { title?, body_markdown?, body_html?, meta_description?, captions? }
//
// "Edit" opens the builder the piece belongs to (the post editor for a blog
// post, Social Studio for a social post); saving there writes HERE, so Needs
// you shows the same draft with the owner's words and Approve stays where it
// is. The edit is saved, not approved: the checks and the guardrails run on
// the final words when it is approved (lib/contentAgent/decisions.js).
//
// WHERE EACH EDIT GOES:
//   title, meta_description  -> the row's own columns
//   body_markdown            -> body_markdown_final (the agent's draft stays in
//                               body_markdown, the learning loop's "before")
//   body_html (blog post)    -> body_html (migration 103); when set it is what
//                               previews and what publishes. A body_markdown
//                               edit without body_html clears it, so the newer
//                               words are the ones that show.
//   captions (social post)   -> captions_json (migration 103), the caption per
//                               channel; {} or null clears them.
//
// Only a draft still waiting (pending or escalated, not approved, not out,
// not handed to the social scheduler) is changed; the UPDATE says so in its
// WHERE clause and must move exactly one row. Every refusal is a sentence.

import sql from 'mssql';
import { bodyToSave, isSocialType } from './drafting.js';
import { draftPreviewReady, cleanCaptions } from './chatDraft.js';
import { cleanArticleHtml } from '../websiteBuilder/postComposer.js';

export const OWNER_EDIT_WORDS = Object.freeze({
  notFound: "That draft isn't waiting for you any more.",
  decided: (why) => `That draft is ${why}, so it can't be changed here.`,
  nothing: 'Nothing was sent to change.',
  empty: (f) => `The ${f} can't be empty.`,
  tooLong: (f, n) => `Keep the ${f} under ${n.toLocaleString('en-US')} characters.`,
  notBlog: 'Only a blog post is edited in the post editor.',
  notSocial: 'Only a social post has a caption for each channel.',
  badCaptions: 'Send the captions as one line of words for each of Facebook, Instagram and LinkedIn.',
  notReady: "Saving this kind of change isn't switched on for your account yet. Nothing was changed.",
  moved: 'That draft changed somewhere else just now, so nothing was changed. Look again.',
});

const DECIDED = Object.freeze({ approved: 'already approved', edited: 'already approved', rejected: 'one you said no to' });

export const EDIT_LIMITS = Object.freeze({ title: 500, meta_description: 500, body_markdown: 100_000, body_html: 2_000_000 });

const FIELD_WORDS = Object.freeze({ title: 'title', meta_description: 'search description', body_markdown: 'post', body_html: 'post' });

/**
 * The fields an edit may change, checked for one kind of draft. PURE.
 * @returns {{ fields: object } | { error: string }}
 */
export function readOwnerEdit(body, contentType) {
  const b = body && typeof body === 'object' ? body : {};
  const social = isSocialType(contentType);
  const fields = {};
  for (const name of ['title', 'meta_description', 'body_markdown']) {
    if (b[name] === undefined) continue;
    const v = b[name] == null ? '' : String(b[name]).trim();
    if (!v && name !== 'meta_description') return { error: OWNER_EDIT_WORDS.empty(FIELD_WORDS[name]) };
    if (v.length > EDIT_LIMITS[name]) return { error: OWNER_EDIT_WORDS.tooLong(FIELD_WORDS[name], EDIT_LIMITS[name]) };
    fields[name] = name === 'body_markdown' ? bodyToSave(contentType, v) : v;
  }
  if (b.body_html !== undefined) {
    if (contentType !== 'blog_post') return { error: OWNER_EDIT_WORDS.notBlog };
    const raw = b.body_html == null ? '' : String(b.body_html);
    if (raw.length > EDIT_LIMITS.body_html) return { error: OWNER_EDIT_WORDS.tooLong('post', EDIT_LIMITS.body_html) };
    const clean = cleanArticleHtml(raw);
    if (!clean) return { error: OWNER_EDIT_WORDS.empty('post') };
    fields.body_html = clean;
  }
  if (b.captions !== undefined) {
    if (!social) return { error: OWNER_EDIT_WORDS.notSocial };
    if (b.captions !== null && (typeof b.captions !== 'object' || Array.isArray(b.captions))) return { error: OWNER_EDIT_WORDS.badCaptions };
    if (b.captions && Object.values(b.captions).some((v) => v != null && typeof v !== 'string')) return { error: OWNER_EDIT_WORDS.badCaptions };
    fields.captions = cleanCaptions(b.captions); // null = cleared
  }
  if (!Object.keys(fields).length) return { error: OWNER_EDIT_WORDS.nothing };
  return { fields };
}

/** Why a draft can't be changed, or null when it can. PURE over the row. */
export function editRefusal(row) {
  if (!row) return { status: 404, code: 'NOT_FOUND', message: OWNER_EDIT_WORDS.notFound };
  if (row.published_at) return { status: 409, code: 'DECIDED', message: OWNER_EDIT_WORDS.decided('already out') };
  if (row.approved_at || DECIDED[row.review_status]) {
    return { status: 409, code: 'DECIDED', message: OWNER_EDIT_WORDS.decided(DECIDED[row.review_status] || 'already approved') };
  }
  if (row.review_status !== 'pending' && row.review_status !== 'escalated') return { status: 404, code: 'NOT_FOUND', message: OWNER_EDIT_WORDS.notFound };
  if (row.scheduled_social_post_id && !String(row.scheduled_social_post_id).startsWith('claim:')) {
    return { status: 409, code: 'DECIDED', message: OWNER_EDIT_WORDS.decided('already in Social Studio') };
  }
  return null;
}

/**
 * Save the owner's edit on one waiting draft.
 * @returns {Promise<{ ok: true, output_id, changed: string[] } | { ok: false, status, code, message }>}
 */
export async function saveOwnerEdit(pool, { tenantId, outputId, body }) {
  const say = (r) => ({ ok: false, ...r });
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('o', sql.UniqueIdentifier, outputId)
    .query(`SELECT output_id, content_type, review_status, approved_at, published_at, scheduled_social_post_id
              FROM arion.content_agent_output WHERE tenant_id = @t AND output_id = @o`);
  const row = r.recordset?.[0] || null;
  const refused = editRefusal(row);
  if (refused) return say(refused);

  const read = readOwnerEdit(body, row.content_type);
  if (read.error) return say({ status: 400, code: 'BAD_REQUEST', message: read.error });
  const f = read.fields;
  const needsPreview = 'body_html' in f || 'captions' in f;
  const preview = await draftPreviewReady(pool);
  if (needsPreview && !preview) return say({ status: 503, code: 'NOT_READY', message: OWNER_EDIT_WORDS.notReady });

  const sets = [];
  const req = pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('o', sql.UniqueIdentifier, outputId);
  if ('title' in f) { sets.push('title = @title'); req.input('title', sql.NVarChar(500), f.title); }
  if ('meta_description' in f) { sets.push('meta_description = @meta'); req.input('meta', sql.NVarChar(500), f.meta_description || null); }
  if ('body_markdown' in f) {
    sets.push('body_markdown_final = @body');
    req.input('body', sql.NVarChar(sql.MAX), f.body_markdown);
    // Newer words in markdown: an older edit in the post editor would hide them.
    if (!('body_html' in f) && preview && row.content_type === 'blog_post') sets.push('body_html = NULL');
  }
  if ('body_html' in f) { sets.push('body_html = @html'); req.input('html', sql.NVarChar(sql.MAX), f.body_html); }
  if ('captions' in f) { sets.push('captions_json = @cap'); req.input('cap', sql.NVarChar(sql.MAX), f.captions ? JSON.stringify(f.captions) : null); }

  const upd = await req.query(`
    UPDATE arion.content_agent_output SET ${sets.join(', ')}
     WHERE tenant_id = @t AND output_id = @o
       AND review_status IN ('pending','escalated') AND approved_at IS NULL AND published_at IS NULL
       AND (scheduled_social_post_id IS NULL OR scheduled_social_post_id LIKE 'claim:%');
    SELECT @@ROWCOUNT AS affected;`);
  if (Number(upd.recordset?.[0]?.affected) !== 1) return say({ status: 409, code: 'MOVED', message: OWNER_EDIT_WORDS.moved });
  return { ok: true, output_id: String(outputId).toLowerCase(), changed: Object.keys(f) };
}

export default { OWNER_EDIT_WORDS, EDIT_LIMITS, readOwnerEdit, editRefusal, saveOwnerEdit };
