// lib/askIda/askIdaWidget.js: the Ask IDA bubble as a site-wide part of a Website Studio
// site. Pure.
//
// Website Studio places code on every page of a site through Settings > Tracking & scripts > "code
// before </body>" (lib/sitePublish/transforms.js injectTracking, at publish). askIdaEmbed() makes
// that code: one <script> with the bubble (ask-ida.browser.js) and its settings. It fits the
// 20,000-character limit of that box (checked here, and in test/ask-ida-widget.test.mjs). It lives outside
// lib/websiteBuilder on purpose: it is IDA's own marketing part, drawn in IDA's and the products'
// colors (OLIVER's yellow included), and the builder's guard keeps IA colors off CLIENT pages
// (test/brand-kit-client.test.js). A client site never gets it: only IDA's and Intelligent Analytics'
// own marketing sites carry it (getida.ai, and intelligentanalyticsdm.com since 15 Nov 2026).
//
// The bubble (Brandon's approved Ask IDA State A, 10 Nov 2026): bottom right, IDA Basic, answers
// questions about the website and the software and about the made-up demo business, from LUMEN's
// public demo API (/api/v1/ida-demo, branch feat/voice-demo). 5 sample questions a visit, then
// Brandon's limit line and the hand-off to demo walkthroughs. Every Start free link on the page
// carries the visit id (?demo=), so a sign-up and a sale trace back to Ask IDA.
//
// Settings:
//   api    the demo API base, e.g. https://<lumen host>/api/v1/ida-demo (http only for a local address)
//   voice  false (default). true shows the Text / Talk switch and the mic. Talk to IDA is NOT
//          shipped until Brandon says switch (decided 11 Nov 2026): keep it false.
//   presence  null (default), or the IDA Presence page on this site ("/presence/", lib/askIda/presencePage.js):
//          the panel's header gets "Talk to IDA", which opens it (the private preview, 13 Nov 2026).
//   top    0 (default), or the px the open chat keeps clear at the top of the screen, so it never covers
//          the site's header and its button (on a phone the open chat fills the screen below it).
//   cta    null (default: Start free), or { label, href }: the site's own next step in place of every
//          Start free in the chat, and under the greeting. The Intelligent Analytics site's is Book a call
//          (Brandon 15 Nov 2026: "we need Ask IDA chat on there too"); that site never says Start free.
//   site   null (default: the demo as it was), or the website's key, one of SITES below: sent with every
//          call, so LUMEN answers for that site from its own pages, booking link and phone (LUMEN
//          services/ida/demo/sites.js, the same allowlist; an unknown key there is the plain demo).
//   greeting  null (default: "Ask me what IDA costs..."), or the site's own first line, plain words.
//
// What it answers from: with no site, IDA AI and the made-up demo business. With site
// 'intelligentanalyticsdm.com': Intelligent Analytics' own pages, never a price, Book a call or the phone,
// and no demo business. With 'getida.ai': getida.ai's pages (its v4 prices included) and the demo business.
//
// IDA's mark (the approved IDA AI nodes icon, ida-mark-icon.svg) is drawn from the demo API (GET
// <api>/mark.svg) in the launcher (26 px), the panel header (28 px) and each answer (20 px); the icon is
// 4,682 characters, too big for this box. If it does not load, the old gradient dot stands in.
//
// The code is made small three safe ways: comment lines and indentation out; a line that ends in ';', '{'
// or ',' is joined to the next (no automatic semicolon can fall after those); and spaces next to brackets,
// '=', ',' and the like are dropped outside string literals (squeeze). Screen words are never touched.

import fs from 'node:fs';

export const MAX_BODY_CODE = 20_000;   // lib/sitePublish/transforms.js MAX_CUSTOM
/** The websites LUMEN answers for (LUMEN services/ida/demo/sites.js). */
export const SITES = Object.freeze(['intelligentanalyticsdm.com', 'getida.ai']);
let source = null;

// Punctuation a space next to it can go from (never + - / *: "a + +b" must not become "a++b").
const TIGHT = new Set('(){}[];,=:?<>&|!'.split(''));

/**
 * Spaces next to TIGHT punctuation out, outside string literals (copied as they are, so no screen word,
 * CSS value or address changes). Safe for this file: its regex literals hold no space and no quote, and
 * line breaks stay where they are. PURE.
 */
export function squeeze(code) {
  let out = '';
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < code.length && code[j] !== ch) j += code[j] === '\\' ? 2 : 1;
      out += code.slice(i, j + 1);
      i = j;
    } else if (ch === ' ') {
      const prev = out[out.length - 1];
      const next = code[i + 1];
      if (next === ' ' || TIGHT.has(prev) || TIGHT.has(next) || prev === '\n' || next === '\n') continue;
      out += ch;
    } else out += ch;
  }
  return out;
}

/** The bubble's browser code: comment lines and indentation out, lines ending in ; { or , joined to the next, squeezed. */
export function bubbleCode() {
  if (source === null) {
    const raw = fs.readFileSync(new URL('./ask-ida.browser.js', import.meta.url), 'utf8');
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('//'));
    source = squeeze(lines.map((l, i) => (i && !/[;{,]$/.test(lines[i - 1]) ? `\n${l}` : l)).join(''));
  }
  return source;
}

/**
 * The code to put in Settings > Tracking & scripts > code before </body>.
 * @param {{ api: string, voice?: boolean, presence?: string|null, top?: number, cta?: { label: string, href: string }|null, site?: string|null, greeting?: string|null }} o
 * @returns {string}
 */
export function askIdaEmbed({ api, voice = false, presence = null, top = 0, cta = null, site = null, greeting = null, ring = true } = {}) {
  const base = String(api || '').trim().replace(/\/+$/, '');
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(`${base}/`);
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?\//.test(`${base}/`) && !local) throw Object.assign(new Error('The Ask IDA address must start with https://.'), { code: 'BAD_API' });
  if (!/\/ida-demo$/.test(base)) throw Object.assign(new Error('The Ask IDA address ends with /ida-demo.'), { code: 'BAD_API' });
  if (presence != null && !/^\/[A-Za-z0-9/_-]*$/.test(String(presence))) throw Object.assign(new Error('The IDA Presence address is a path on this site, like /presence/.'), { code: 'BAD_PRESENCE' });
  if (!Number.isInteger(top) || top < 0 || top > 400) throw Object.assign(new Error('Ask IDA top is a whole number of px, 0 to 400.'), { code: 'BAD_TOP' });
  if (cta != null && (typeof cta.label !== 'string' || !/^[A-Za-z0-9 ,.'&-]{1,40}$/.test(cta.label) || !/^(https:\/\/[A-Za-z0-9.-]+\/[^\s"<>]*|\/[A-Za-z0-9/_#-]*)$/.test(String(cta.href)))) {
    throw Object.assign(new Error('The Ask IDA next step is { label: plain words, href: an https:// address or a path on this site }.'), { code: 'BAD_CTA' });
  }
  if (site != null && !SITES.includes(site)) throw Object.assign(new Error(`Ask IDA's site is one of ${SITES.join(', ')}.`), { code: 'BAD_SITE' });
  if (greeting != null && (typeof greeting !== 'string' || !/^[A-Za-z0-9 ,.'?!]{1,140}$/.test(greeting))) throw Object.assign(new Error('The Ask IDA greeting is one line of plain words.'), { code: 'BAD_GREETING' });
  const config = JSON.stringify({ api: base, voice: voice === true, ...(presence ? { presence: String(presence) } : {}), ...(top ? { top } : {}), ...(cta ? { cta: { label: cta.label, href: String(cta.href) } } : {}), ...(site ? { site } : {}), ...(greeting ? { greeting } : {}) }).replace(/</g, '\\x3c');
  // ring: false leaves the soft Aqua ring's one line out (getida.ai's bold effect 12; the IA site's approved effects are the quiet set).
  let body = bubbleCode();
  if (ring === false) {
    const less = body.replace(/'@media \(prefers-reduced-motion:no-preference\)\{\.bub::before[^']*@keyframes rg[^']*',/, '');
    if (less === body) throw Object.assign(new Error('The Ask IDA ring line was not found.'), { code: 'BAD_CODE' });
    body = less;
  }
  const code = `<script>/* Ask IDA */(function(C){\n${body}\n})(${config});</script>`;
  if (/<\/script/i.test(bubbleCode()) || /<\/body/i.test(code)) throw Object.assign(new Error('The Ask IDA code cannot hold a closing script or body tag.'), { code: 'BAD_CODE' });
  if (code.length > MAX_BODY_CODE) throw Object.assign(new Error(`The Ask IDA code is ${code.length} characters; the box takes ${MAX_BODY_CODE}.`), { code: 'TOO_LONG' });
  return code;
}

export default { askIdaEmbed, bubbleCode, squeeze, MAX_BODY_CODE, SITES };
