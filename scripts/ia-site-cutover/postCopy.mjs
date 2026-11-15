// scripts/ia-site-cutover/postCopy.mjs: the IA site's copy rules applied to its imported WordPress posts.
// Brandon 15 Nov 2026: "remove the term free call and state discovery call instead" and no email on the
// site. Five newsletter issues (003 to 007) closed with "The first conversation is free." and four linked
// info@intelligentanalyticsdm.com. Pure function, tested in test/ia-post-copy.test.mjs; applied by
// fix-ia-post-copy.mjs (dev, and production after the posts import, with Brandon's go).

export const BOOK_URL = 'https://book.getida.ai/intelligent-analytics/';
const BOOK_LINK = `<a href="${BOOK_URL}">Book a discovery call &rarr;</a>`;

/** The body with the IA copy rules applied, and how many changes were made. */
export function fixPostCopy(html) {
  let n = 0;
  const swap = (re, to) => { html = html.replace(re, (...m) => { n++; return typeof to === 'function' ? to(...m) : to; }); };
  // A mail link to an IA address becomes the booking link (whatever its words were).
  swap(/<a\s[^>]*href="mailto:[^"]*@intelligentanalyticsdm\.com"[^>]*>[\s\S]*?<\/a>/gi, BOOK_LINK);
  // "The first conversation is free." -> "It starts with a discovery call."
  swap(/The first (conversation|call|consultation) is free\./gi, 'It starts with a discovery call.');
  // Any other "free call / free consultation" wording.
  swap(/\bfree (discovery |strategy |first )?(call|consultation)\b/gi, 'discovery call');
  // A signature line "info@... · 515-200-2100": the address goes, the phone stays.
  swap(/[a-z0-9._%+-]+@intelligentanalyticsdm\.com\s*(?:·|&middot;|\|)\s*/gi, '');
  swap(/\s*(?:·|&middot;|\|)\s*[a-z0-9._%+-]+@intelligentanalyticsdm\.com/gi, '');
  // A bare IA address left in the words is not rewritten (no good words for it): counted for a hand edit.
  const left = (html.match(/[a-z0-9._%+-]+@intelligentanalyticsdm\.com/gi) || []).length;
  return { html, changes: n, left };
}
