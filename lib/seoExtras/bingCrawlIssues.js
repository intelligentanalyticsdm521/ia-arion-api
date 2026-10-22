// lib/seoExtras/bingCrawlIssues.js - SEO > Site Audit > Indexing > "Bing crawl
// issues" (the replacement read-through, 10 Oct 2026, extra 12): a free list of
// the addresses Bing could not fetch, with the reason, from Bing Webmaster's
// GetCrawlIssues (lib/bingWebmaster.js) for a site connected to Bing. Pure
// shaping here; the route reads it live (nothing stored, nothing bought).

/**
 * Bing's CrawlIssues flags (Bing Webmaster API, "CrawlIssues" enumeration):
 * one address can carry several.
 */
export const ISSUE_FLAGS = Object.freeze([
  { bit: 1, key: 'moved_301', words: 'Moved for good (301)', fix: 'Fine if it was meant; point your own links at the new address.' },
  { bit: 2, key: 'moved_302', words: 'Moved for now (302)', fix: 'If the move is for good, make it a permanent (301) redirect.' },
  { bit: 4, key: 'code_4xx', words: 'Not found or refused (4xx)', fix: 'Bring the page back, or redirect its address to the page that replaced it.' },
  { bit: 8, key: 'code_5xx', words: 'Server error (5xx)', fix: 'Ask your host to look at the error; Bing drops pages that keep failing.' },
  { bit: 16, key: 'blocked_robots', words: 'Blocked by robots.txt', fix: 'If the page should be found, remove the robots.txt rule that blocks it.' },
  { bit: 32, key: 'malware', words: 'Bing found harmful code', fix: 'Have the website checked and cleaned now, then ask Bing to check again.' },
  { bit: 64, key: 'important_blocked', words: 'An important page is blocked by robots.txt', fix: 'Remove the robots.txt rule that blocks it.' },
  { bit: 128, key: 'dns', words: 'Bing could not find the website (DNS)', fix: 'Check the domain\'s DNS records with your host.' },
  { bit: 256, key: 'timeout', words: 'The page took too long to answer', fix: 'Find out why the page is slow to answer and fix it.' },
]);

/** Bing's answer -> rows in plain words, worst first. Pure. */
export function shapeCrawlIssues(raw) {
  const list = Array.isArray(raw?.d) ? raw.d : Array.isArray(raw) ? raw : [];
  const rank = (keys) => (keys.includes('malware') ? 0 : keys.includes('code_5xx') || keys.includes('dns') ? 1 : keys.includes('code_4xx') || keys.includes('important_blocked') ? 2 : 3);
  return list
    .map((x) => {
      const flags = Number(x?.Issues) || 0;
      const hits = ISSUE_FLAGS.filter((f) => (flags & f.bit) !== 0);
      const keys = hits.map((h) => h.key);
      return {
        url: String(x?.Url || ''),
        httpCode: Number.isFinite(Number(x?.HttpCode)) && Number(x.HttpCode) > 0 ? Number(x.HttpCode) : null,
        linksIn: Number.isFinite(Number(x?.InLinks)) ? Number(x.InLinks) : null,
        reasons: hits.map((h) => h.words),
        whatToDo: hits[0]?.fix || 'Open the address to see what Bing sees.',
        keys,
        _rank: rank(keys),
      };
    })
    .filter((x) => x.url)
    .sort((a, b) => a._rank - b._rank || (b.linksIn || 0) - (a.linksIn || 0))
    .map(({ _rank, ...x }) => x);
}

export default { ISSUE_FLAGS, shapeCrawlIssues };
