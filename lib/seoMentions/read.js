// lib/seoMentions/read.js - what SEO > Links & Mentions shows of the mention
// finder (GET /arion/seo/mentions), and the "ask for the link" email (POST
// /arion/seo/mentions/:id/ask). Nothing here buys a search or sends anything.

import sql from 'mssql';
import { feedConfig } from '../serpFeed.js';
import { intervalDays, nextDay } from './plan.js';
import { askForWords, firstJson } from '../seoExtras/words.js';
import { getBusinessIdentity } from '../businessIdentityClient.js';

export const LISTS = Object.freeze([
  { kind: 'ai_source_skip', title: 'AI sources that skip you', why: 'Pages ChatGPT, Gemini or Google\'s AI cite for your searches that do not name you. These shape what the AI says, so they come first.' },
  { kind: 'named_not_linked', title: 'Named, not linked', why: 'Pages that name your business but do not link to your website.' },
  { kind: 'wrong_place', title: 'Linked to the wrong place', why: 'Links to a page that is gone, to an old web address, or that now lands on your home page.' },
  { kind: 'wrong_details', title: 'Linked, wrong details', why: 'Pages that link to you but print another phone number. Google compares these details across the web.' },
  { kind: 'mention_gap', title: 'Mention gap', why: 'Pages that name two or more of your competitors but not you: lists, sponsors, local news.' },
]);
const STATUS_WORDS = { open: 'To do', asked: 'Asked', fixed: 'Fixed', dismissed: 'Not for us' };

const parse = (s, f = null) => { try { return s ? JSON.parse(s) : f; } catch { return f; } };
const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));

export async function readSiteMentions(pool, { site, now = new Date(), env = process.env }) {
  const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).query(`/* seoMentions:read */
    SELECT mention_id, kind, url, domain, title, snippet, detail_plain, link_target, contact_email, contact_url, names_json,
           found_via, status, first_seen_at, last_seen_at, asked_at, status_changed_by
      FROM arion.seo_mention WHERE site_id = @siteId
     ORDER BY CASE status WHEN N'open' THEN 0 WHEN N'asked' THEN 1 WHEN N'fixed' THEN 2 ELSE 3 END, last_seen_at DESC`);
  const rows = (r.recordset || []).map((m) => ({
    id: Number(m.mention_id), kind: m.kind, url: m.url, domain: m.domain, title: m.title, snippet: m.snippet,
    detail: m.detail_plain, linkTarget: m.link_target, contactEmail: m.contact_email, contactUrl: m.contact_url,
    names: parse(m.names_json), foundVia: m.found_via, status: m.status, statusWords: STATUS_WORDS[m.status] || m.status,
    firstSeen: ymd(m.first_seen_at), lastSeen: ymd(m.last_seen_at), askedOn: ymd(m.asked_at), changedBy: m.status_changed_by || null,
  }));
  const c = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).query(`/* seoMentions:checks */
    SELECT scope, last_day = MAX(CASE WHEN state = N'done' THEN checked_for END), last_any = MAX(checked_for) FROM arion.seo_mention_check WHERE site_id = @siteId GROUP BY scope`);
  const last = new Map((c.recordset || []).map((x) => [x.scope, { done: ymd(x.last_day), any: ymd(x.last_any) }]));
  const scope = (s) => {
    const days = intervalDays(rung, s);
    return { cadence: days == null ? null : days <= 7 ? 'weekly' : 'monthly', lastRun: last.get(s)?.done || null, nextRun: days == null ? null : nextDay(last.get(s)?.any || null, days, now) };
  };
  return {
    rung,
    switchedOn: site.seo_feed_on === true || Number(site.seo_feed_on) === 1,
    feedReady: feedConfig(env).ok,
    runs: { own: scope('own'), gap: scope('gap'), ai: scope('ai') },
    lists: LISTS.map((l) => {
      const items = rows.filter((x) => x.kind === l.kind);
      return { ...l, open: items.filter((x) => x.status === 'open').length, items };
    }),
  };
}

/** Our own words for the ask, used when no model is asked or it cannot answer. Pure. */
export function plainAsk(m, biz) {
  const name = biz.name || 'our business';
  const site = biz.website || '';
  const where = m.title ? `"${m.title}"` : 'your page';
  const greet = 'Hello,';
  let ask;
  if (m.kind === 'wrong_place') ask = `Thank you for linking to ${name} on ${where}. The link goes to an address that no longer works. Could you change it to ${site}?`;
  else if (m.kind === 'wrong_details') ask = `Thank you for listing ${name} on ${where}. The phone number shown is out of date${biz.phone ? `; ours is ${biz.phone}` : ''}. Could you update it?`;
  else if (m.kind === 'mention_gap') ask = `I saw ${where}, which lists local businesses like ours. ${name} would be glad to be included${site ? ` (${site})` : ''}. What would you need from us?`;
  else if (m.kind === 'ai_source_skip') ask = `I read ${where}. ${name} serves the same customers${site ? ` (${site})` : ''}, and we would be glad to be included. What would you need from us?`;
  else ask = `Thank you for mentioning ${name} on ${where}. Would you add a link to our website, ${site}, so your readers can find us?`;
  return {
    subject: m.kind === 'mention_gap' || m.kind === 'ai_source_skip' ? `Including ${name} on your page` : `A quick request about ${name} on your page`,
    body: `${greet}\n\n${ask}\n\nThank you,\n${name}${biz.phone ? `\n${biz.phone}` : ''}`,
  };
}

/**
 * The email asking for the link. Answers { to, contactUrl, subject, body, mailto, wordedBy }.
 * The model writes it when the business's AI usage allows; otherwise our own words.
 */
export async function draftAsk(pool, { site, mentionId, userId = null, callImpl = null, identity = getBusinessIdentity }) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).input('id', sql.BigInt, mentionId).query(`
    SELECT mention_id, kind, url, title, detail_plain, link_target, contact_email, contact_url FROM arion.seo_mention WHERE site_id = @siteId AND mention_id = @id`);
  const m = r.recordset?.[0];
  if (!m) return null;
  const id = await identity(site.tenant_id);
  // The website this list is about (a business can have several), else its main one.
  const biz = { name: id && !id.neutral ? id.display_name : null, phone: id?.phone || null, website: site.domain ? `https://${site.domain}` : (id?.website_url || null) };
  const mention = { kind: m.kind, url: m.url, title: m.title, detail: m.detail_plain, linkTarget: m.link_target };
  let draft = plainAsk(mention, biz);
  let wordedBy = 'rules';
  const words = await askForWords({
    pool, tenantId: site.tenant_id, userId, actionType: 'arion.seo_link_ask', callImpl,
    meta: { mentionId: Number(m.mention_id), kind: m.kind },
    prompt: {
      system: 'You write one short, polite email from a small local business owner to the person who runs a web page. Plain words, no flattery, no marketing, under 110 words. Use only the facts given; never invent a name, a price or a relationship. Answer ONLY with JSON: {"subject": "...", "body": "..."}.',
      user: JSON.stringify({ business: biz, page: { url: m.url, title: m.title }, whatIsWrong: m.detail_plain, theirLinkGoesTo: m.link_target, ask: m.kind }),
      maxTokens: 500,
    },
  });
  const j = words.ok ? firstJson(words.text) : null;
  if (j && typeof j.subject === 'string' && typeof j.body === 'string' && j.body.trim().length > 20) {
    draft = { subject: j.subject.trim().slice(0, 200), body: j.body.trim().slice(0, 2000) };
    wordedBy = 'model';
  }
  const to = m.contact_email || '';
  const mailto = `mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`;
  return { to: to || null, contactUrl: m.contact_url || null, ...draft, mailto, wordedBy };
}

/** Change a row's status by the owner's hand. */
export async function setMentionStatus(pool, { site, mentionId, status, by }) {
  if (!['open', 'asked', 'fixed', 'dismissed'].includes(status)) return false;
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, site.site_id).input('id', sql.BigInt, mentionId)
    .input('status', sql.NVarChar(10), status).input('by', sql.NVarChar(400), String(by || '').slice(0, 400) || null)
    .query(`UPDATE arion.seo_mention SET status = @status, status_changed_at = SYSDATETIMEOFFSET(), status_changed_by = @by,
                   asked_at = CASE WHEN @status = N'asked' THEN SYSDATETIMEOFFSET() ELSE asked_at END
             WHERE site_id = @siteId AND mention_id = @id`);
  return (r.rowsAffected?.[0] || 0) > 0;
}

export default { LISTS, readSiteMentions, plainAsk, draftAsk, setMentionStatus };
