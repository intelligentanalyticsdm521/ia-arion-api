// lib/seoMentions/classify.js - one page read -> the lists it belongs on (the
// mention finder's five lists, the read-through section 3.1). Pure.
//
//   named_not_linked  the page names the business and has no link to its site
//   wrong_place       the page links to the business, but the link lands on a
//                     page that is gone (4xx/5xx or unreachable), on an old
//                     web address, or is sent to the home page from a page
//                     that no longer exists
//   wrong_details     the page links to the business but prints another phone
//                     number and not the business's own
//   mention_gap       the page names two or more of the tracked competitors
//                     and not the business
//   ai_source_skip    an AI answer cites the page for the business's prompts
//                     and the page does not name the business
// Each row's detail is one plain sentence a business owner reads.

import { phoneWords } from './pageRead.js';

/**
 * @param {object} page    readPage's answer (ok: true)
 * @param {object} ctx     { scope: 'own'|'gap'|'ai', targets: Map<href, checkTarget answer>, phone, aiNote }
 * @returns {Array<{ kind, detail, linkTarget? }>}
 */
export function classifyPage(page, ctx = {}) {
  const out = [];
  if (!page || page.ok === false) return out;
  const named = !!page.namesUs;
  const links = Array.isArray(page.links) ? page.links : [];
  if (ctx.scope === 'gap') {
    if (!named && (page.competitorsNamed || []).length >= 2) {
      out.push({ kind: 'mention_gap', detail: `Names ${listWords(page.competitorsNamed)}, but not you. Pages like this are the easiest to get onto.` });
    }
    return out;
  }
  if (ctx.scope === 'ai' && !named) {
    out.push({ kind: 'ai_source_skip', detail: `${ctx.aiNote || 'An AI answer cites this page'}, and it does not name you.` });
    return out;
  }
  if (named && links.length === 0) {
    out.push({ kind: 'named_not_linked', detail: 'Names your business but does not link to your website.' });
  }
  let linkOk = false;
  for (const l of links) {
    const t = ctx.targets?.get(l.href) || null;
    if (l.oldDomain) { out.push({ kind: 'wrong_place', detail: 'Links to your old web address.', linkTarget: l.href }); continue; }
    if (t && (t.status === null || t.status >= 400)) {
      out.push({ kind: 'wrong_place', detail: t.status ? `Links to a page on your site that answers ${t.status} (gone).` : 'Links to a page on your site that could not be reached.', linkTarget: l.href });
      continue;
    }
    if (t && t.toHome) { out.push({ kind: 'wrong_place', detail: 'Links to a page that no longer exists and is sent to your home page.', linkTarget: l.href }); continue; }
    linkOk = true;
  }
  if (linkOk && page.hasOwnPhone === false && (page.otherPhones || []).length > 0) {
    out.push({ kind: 'wrong_details', detail: `Links to you but prints ${phoneWords(page.otherPhones[0])}${ctx.phone ? `; your number is ${phoneWords(ctx.phone)}` : ''}. Search engines compare these details.` });
  }
  // One row per kind for a page: the first reason wins.
  const seen = new Set();
  return out.filter((r) => (seen.has(r.kind) ? false : (seen.add(r.kind), true)));
}

/** ["A", "B", "C"] -> "A, B and C". Pure. */
export function listWords(names) {
  const n = (names || []).filter(Boolean).map(String);
  if (n.length <= 1) return n[0] || '';
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

export default { classifyPage, listWords };
