// lib/seoLinks/diff.js - which websites started or stopped linking since the
// last check (scope section 3, Backlinks: "diffs ours"). These new and lost
// referring domains are ours and feed Market Monitor's Backlink Watch. Pure.
//
// HONEST WHEN A LIST IS CUT SHORT. A check reads at most 1,000 referring
// domains (the data feed's largest page) and Bing's links only for the pages it
// lists, so a list may not hold every linking website:
//   - first check of a domain from a source: nothing is called new or lost
//     (new and lost are null: there is nothing to compare with);
//   - NEW: a website in this list and not in the last one, counted when the
//     last list was whole, or when the feed says the website first linked
//     after the last check's day; otherwise new is null;
//   - LOST: a website in the last list and not in this one, counted only when
//     THIS list is whole (a website missing from a cut list may only have
//     fallen below the cut); otherwise lost is null.

/** "WWW.Example.com." -> "example.com"; "" for nothing. */
export function bareDomain(value) {
  let s = String(value || '').trim().toLowerCase();
  if (!s) return '';
  s = s.replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].split('@').pop().split(':')[0];
  return s.replace(/^www\./, '').replace(/\.$/, '');
}

/**
 * @param {{ domains: Array<{domain, links?, firstSeen?}>, complete: boolean, checkedFor?: string } | null} prev
 * @param {{ domains: Array<{domain, links?, firstSeen?}>, complete: boolean }} cur
 * @returns {{ newDomains: Array|null, lostDomains: Array|null, newCount: number|null, lostCount: number|null }}
 */
export function diffReferringDomains(prev, cur) {
  const curList = dedupe(cur?.domains);
  if (!prev) return { newDomains: null, lostDomains: null, newCount: null, lostCount: null };
  const prevList = dedupe(prev.domains);
  const prevSet = new Set(prevList.map((d) => d.domain));
  const curSet = new Set(curList.map((d) => d.domain));
  const prevDay = String(prev.checkedFor || '').slice(0, 10);

  let newDomains = null;
  const candidates = curList.filter((d) => !prevSet.has(d.domain));
  if (prev.complete) newDomains = candidates;
  else if (prevDay && candidates.every((d) => d.firstSeen)) newDomains = candidates.filter((d) => String(d.firstSeen).slice(0, 10) > prevDay);

  const lostDomains = cur?.complete ? prevList.filter((d) => !curSet.has(d.domain)).map(({ domain, links }) => ({ domain, links: links ?? null })) : null;
  return {
    newDomains,
    lostDomains,
    newCount: newDomains ? newDomains.length : null,
    lostCount: lostDomains ? lostDomains.length : null,
  };
}

function dedupe(list) {
  const out = new Map();
  for (const x of Array.isArray(list) ? list : []) {
    const domain = bareDomain(x?.domain);
    if (!domain) continue;
    const links = Number.isFinite(Number(x.links)) ? Number(x.links) : null;
    const was = out.get(domain);
    if (was) { if (links != null) was.links = (was.links || 0) + links; continue; }
    out.set(domain, { domain, links, firstSeen: x.firstSeen ? String(x.firstSeen).slice(0, 10) : null });
  }
  return [...out.values()];
}

export default { bareDomain, diffReferringDomains };
