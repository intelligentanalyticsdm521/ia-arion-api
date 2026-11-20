// lib/contentPlan/takeDays.js - an owner's Take publish day gets a social post that
// promotes the piece (IA's Social Playbook v4, Brandon 20 Nov 2026: "whenever a
// brandon's take piece is posted then the social media post for that day would
// do that"). D-IDA-RULES-NOT-IN-PLAYBOOK (code half): the social planner never read
// the blog plan, so the Playbook's rule could not be followed.
//
// Two ways the rule is kept, both from the blog plan's own rows:
//   - Social plans a month: it reads the blog plan's Take rows for that month, tells the
//     model about them, and code adds a post on any Take day the model left without one.
//   - Blog plans a month after Social already has one: the missing posts are ADDED to
//     the Social plan as 'proposed' rows (planner.js addTakePosts).
// Nothing is invented: a row carries the piece's own title, keyword and, once it is live,
// its address. Everything here is PURE except the callers' reads.

import { localParts, localToUtc } from '../businessTimeZone.js';
import { timeKey } from './setupRead.js';

/** A plan row's label names an owner's Take ("Brandon's Take"), not the Take-day post about it. PURE. */
export function isTakeRow(item) {
  const label = String(item?.label || '');
  return /'s take\b/i.test(label.replace(/’/g, "'")) && !isTakeDayPost(item);
}

/** A Social row that promotes a Take ("Brandon's Take day"). PURE. */
export function isTakeDayPost(item) {
  return /\btake[- ]?day\b/i.test(String(item?.label || ''));
}

const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The blog plan's Take rows (not removed), as { id, date, at, title, keyword, url, label }. PURE. */
export function takesOf(blogItems, tz) {
  return (Array.isArray(blogItems) ? blogItems : [])
    .filter((i) => i && i.status !== 'removed' && i.planned_at && isTakeRow(i))
    .map((i) => ({
      id: i.id || i.item_id || null,
      at: new Date(i.planned_at).toISOString(),
      date: localParts(i.planned_at, tz).date,
      title: i.topic, keyword: i.keyword,
      url: i.published_url || null,
      slug: i.website?.slug || null,
      label: i.label,
    }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** Does this Social row already promote that Take (a Take-day post that day, or one that names the piece)? PURE. */
export function promotes(socialItem, take, tz) {
  if (!socialItem || socialItem.status === 'removed' || !socialItem.planned_at) return false;
  if (localParts(socialItem.planned_at, tz).date !== take.date) return false;
  if (isTakeDayPost(socialItem)) return true;
  const hay = ` ${norm(`${socialItem.topic} ${socialItem.keyword} ${socialItem.brief}`)} `;
  return (take.keyword && hay.includes(` ${norm(take.keyword)} `)) || (take.title && hay.includes(` ${norm(take.title)} `));
}

/** Lines for the planning prompt: each Take day, so the model plans the post. PURE. */
export function takeDayLines(takes) {
  if (!takes.length) return [];
  return [
    "THE BLOG PLAN'S OWNER'S TAKE PIECES THIS MONTH (the playbook says a post goes out on the day each is published, promoting it. Plan one post on each of these dates, labelled as the playbook's Take-day post, topic = the piece, keyword = its keyword, and never write the owner's words for them):",
    ...takes.map((t) => `- ${t.date} - "${t.title}" - keyword "${t.keyword}"${t.url ? ` - live at ${t.url}` : ''}`),
    '',
  ];
}

/**
 * The Social rows still missing for these Takes. PURE.
 * @param {object} a { takes, socialItems (rows already planned or just checked), tz, settings, connected, now, label? }
 * @returns {{ items: object[], dropped: string[] }}
 */
export function missingTakePosts({ takes, socialItems, tz, settings = {}, connected = null, now = Date.now(), channelsList, minLeadMs = 30 * 60 * 1000 }) {
  const items = [];
  const dropped = [];
  const defaultTime = (Array.isArray(settings.post_times) && timeKey(settings.post_times[0]))
    || timeKey(settings.post_time) || timeKey(settings.run_time) || '10:00';
  const wanted = (Array.isArray(settings.channels) ? settings.channels : []).map((c) => String(c).toLowerCase()).filter((c) => channelsList.includes(c));
  const live = Array.isArray(connected) ? wanted.filter((c) => connected.includes(c)) : wanted;
  for (const take of takes) {
    if ([...socialItems, ...items].some((s) => promotes(s, take, tz))) continue;
    let at = localToUtc(tz, take.date, defaultTime);
    // After the piece itself goes out, the same day.
    if (!at || Date.parse(at) <= Date.parse(take.at)) {
      const later = new Date(Date.parse(take.at) + 60 * 60 * 1000).toISOString();
      at = localParts(later, tz).date === take.date ? later : take.at;
    }
    if (Date.parse(at) < now + minLeadMs) { dropped.push(`A post for the Take on ${take.date} was not added: that moment has already passed.`); continue; }
    if (!live.length) { dropped.push(`A post for the Take on ${take.date} was not added: no social account is connected for it (Social Studio > Connect).`); continue; }
    const owner = String(take.label || '').replace(/\s*take\b.*$/i, '').trim() || 'The owner';
    items.push({
      planned_at: at, content_type: 'social_post',
      label: `${String(take.label || "Take").trim()} day`,
      topic: `Promote "${take.title}"`.slice(0, 300),
      keyword: take.keyword,
      brief: [
        `${owner}'s Take "${take.title}" is published on the website today. Promote it: say why it is worth reading, in the playbook's voice, and point to it.`,
        take.url ? `Link: ${take.url}` : (take.slug ? `Link: the piece's page on the website (slug ${take.slug}) once it is live; never a link that is not real.` : 'Link: the piece\'s own page once it is live; never invent a link.'),
        'Promote the piece only; never put words in the owner\'s mouth that the piece does not say.',
      ].join(' ').slice(0, 4000),
      owner_input: false, channels: live, website: null,
    });
  }
  return { items, dropped };
}

export default { isTakeRow, isTakeDayPost, takesOf, promotes, takeDayLines, missingTakePosts };
