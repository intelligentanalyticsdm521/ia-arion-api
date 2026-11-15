// test/ia-site-design.test.mjs: the new Intelligent Analytics website design
// (scripts/dev/ia-site, the migration pilot, built 13 Nov 2026 from Brandon's
// approved copy and mockup). Pure: no database, no logo files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSite, NAV, TRACKS, SERVICES, BOOK, POSTS_LANDING, LINKED_POSTS, post } from '../scripts/dev/ia-site/design.mjs';
import { REDIRECTS } from '../scripts/dev/ia-site/redirects.mjs';
import { POST_TITLES, SEO_PAGES } from '../scripts/dev/ia-site/seoPages.mjs';

const IMG = { logo: { src: 'data:image/svg+xml;base64,AA==', alt: 'Intelligent Analytics' }, logoWhite: { src: 'data:image/svg+xml;base64,AA==', alt: 'Intelligent Analytics' } };
const site = buildSite(IMG);
const json = JSON.stringify(site);
const pathOf = (p, i) => (i === 0 ? '/' : `/${p.meta.slug}/`);
const PATHS = new Set(site.pages.map(pathOf));

function walk(node, fn) {
  if (Array.isArray(node)) { node.forEach((x) => walk(x, fn)); return; }
  if (!node || typeof node !== 'object') return;
  fn(node);
  for (const v of Object.values(node)) walk(v, fn);
}

test('every page of the site map is built, each with its own address, title and description', () => {
  assert.equal(site.pages.length, 46);
  assert.equal(PATHS.size, site.pages.length, 'no two pages share an address');
  for (const p of ['/', '/services/', '/services/website-design/', '/build-your-business/', '/build-your-business/clarity/', '/how-we-work/', '/pricing/', '/about/', '/non-profit-commitment/', '/insights/', '/articles/', '/how-to/', '/intelligence-brief/', '/contact/', '/privacy-policy/', '/terms-and-conditions/', '/data-deletion/']) assert.ok(PATHS.has(p), p);
  for (const pg of site.pages) {
    assert.ok(pg.meta.title && pg.meta.title.endsWith('Intelligent Analytics') || /Intelligent Analytics/.test(pg.meta.title), `${pg.id} title`);
    assert.ok(pg.meta.description && pg.meta.description.length >= 40, `${pg.id} description`);
  }
  assert.equal(site.pages.find((p) => p.id === 'case-studies').meta.noindex, true, 'case studies stay out of search until one is approved');
});

test('the menu keeps Build Your Business with the tracks in the order Brand, Foundation, Clarity, Engine', () => {
  const byb = NAV.find(([label]) => label === 'Build Your Business');
  assert.deepEqual(byb[2].map(([l]) => l), ['Build Your Brand', 'Build Your Foundation', 'Build Your Clarity', 'Build Your Engine', 'See all four tracks']);
  assert.deepEqual(TRACKS.map((t) => t.short), ['Brand', 'Foundation', 'Clarity', 'Engine']);
  assert.equal(SERVICES.length, 10);
});

test('every link inside the site answers: a page of the site, a redirect, a phone, an email or an outside https address', () => {
  const from = new Set(REDIRECTS.map((r) => r.from.replace(/\/?$/, '/')));
  const bad = [];
  const check = (href) => {
    if (!href || /^(https:|tel:|mailto:|#)/.test(href)) return;
    const p = href.split('#')[0];
    // The blog posts come over with Website > Posts > Bring posts over from WordPress, at /insights/<post>/.
    if (LINKED_POSTS.map(post).includes(p) || Object.keys(POST_TITLES).map(post).includes(p)) return;
    if (!PATHS.has(p) && !from.has(p)) bad.push(href);
  };
  walk(site, (n) => {
    if (n.href) check(n.href);
    for (const v of Object.values(n)) if (typeof v === 'string') for (const m of v.matchAll(/href="([^"]+)"/g)) check(m[1]);
  });
  assert.deepEqual([...new Set(bad)], []);
});

test('only Website Studio widgets: no Raw HTML block, no inline script or style', () => {
  const types = new Set();
  walk(site, (n) => { if (n.type && n.content) types.add(n.type); });
  assert.ok(!types.has('html'), 'no Raw HTML');
  assert.doesNotMatch(json, /<script|<style|style=\\"/);
});

test('the copy rules: no em dashes, no IDA product names, no sign-up', () => {
  assert.doesNotMatch(json, /\u2014|&mdash;/);
  assert.doesNotMatch(json, /\b(ARION|SPARK|OLIVER|STELLA|ARGUS|FORGE)\b/);
  // The legal pages are the 13 Nov Terms and Privacy (about the IDA account a client signs up for); every other page never says sign up.
  const LEGAL = new Set(['privacy-policy', 'terms', 'data-deletion']);
  for (const pg of site.pages.filter((x) => !LEGAL.has(x.id))) assert.doesNotMatch(JSON.stringify(pg), /[Ss]ign up|Start free/, pg.id);
  assert.doesNotMatch(json, / seo\b/, 'SEO keeps its capitals (a track page said "website design and seo", clicked 14 Nov)');
});

test('the redirect map: the two Rank Math redirects, no chains, no loops', () => {
  const by = new Map(REDIRECTS.map((r) => [r.from, r.to]));
  assert.equal(by.get('/book-a-call'), 'https://book.getida.ai/intelligent-analytics/');
  // /spreadthelove has no page on the old site either: both go home, temporarily, until Brandon names a target.
  assert.deepEqual(REDIRECTS.filter((r) => /love$/.test(r.from)).map((r) => [r.from, r.to, r.code]), [['/sharethelove', '/', 302], ['/spreadthelove', '/', 302]]);
  for (const r of REDIRECTS) {
    assert.ok(!by.has(r.to), `no chain from ${r.from}`);
    assert.notEqual(r.from, r.to);
    if (r.to.startsWith('/')) assert.ok(PATHS.has(r.to), `${r.from} lands on a page of the site (${r.to})`);
  }
});

/* -- 14 Nov 2026: the gaps against the approved mockup ------------------------- */
const pageById = (id) => site.pages.find((p) => p.id === id);
const widgets = (node) => { const out = []; walk(node, (n) => { if (n.type && n.content) out.push(n); }); return out; };

test('search titles are 60 characters or fewer (Pages flags longer ones)', () => {
  const long = site.pages.filter((p) => p.meta.title.length > 60).map((p) => `${p.id} ${p.meta.title.length}`);
  assert.deepEqual(long, []);
});

test('cards that are links in the mockup are clickable all over: Icon boxes with a Link (service tiles, engagements)', () => {
  const tiles = widgets(pageById('home')).filter((n) => n.type === 'icon-box' && n.content.link);
  assert.equal(tiles.length, 10, 'the ten service tiles');
  for (const t of tiles) assert.ok(PATHS.has(t.content.link.href), t.content.link.href);
  assert.equal(tiles[0].style.base.border.width, 1, 'the card look is on the Icon box itself');
  const engs = widgets(pageById('track-brand')).filter((n) => n.type === 'icon-box' && n.content.link);
  assert.deepEqual(engs.map((n) => n.content.title), ['Website Strategy', 'SEO Strategy', 'Lead Generation Strategy', 'Digital Brand Audit']);
  assert.equal(engs[0].style.parts.icon.hidden, true, 'no icon on an engagement card');
});

test('links: inline links are not underlined (Decoration: None); the footer getida.ai line is', () => {
  const linked = widgets(site).filter((n) => n.type === 'text' && /<a\s/.test(n.content.body));
  assert.ok(linked.length > 5);
  for (const n of linked) assert.equal(n.style.base.textDecoration, 'none', n.content.body.slice(0, 60));
  const ida = widgets(site.footer).find((n) => n.type === 'icon-list' && n.content.items[0].text === 'Visit getida.ai');
  assert.equal(ida.style.parts.text.textDecoration, 'underline');
  for (const n of widgets(site).filter((x) => x.type === 'accordion')) assert.equal(n.style.parts.content.textDecoration, 'none');
});

test('the phone header row shows Book a call (the header button), not Call', () => {
  const nav = widgets(site.header).find((n) => n.type === 'nav-menu');
  assert.equal(nav.options.phoneMenu, 'button');
  const first = widgets(site.header).find((n) => n.type === 'button');
  assert.equal(first.content.label, 'Book a call');
});

test('the call block buttons stack full width on a phone (mockup .btns .btn{flex:1 1 100%})', () => {
  const call = pageById('home').sections.find((s) => s.label === 'Call block');
  const btns = widgets(call).filter((n) => n.type === 'button');
  assert.deepEqual(btns.map((b) => b.style.phone?.widthMode), ['full', 'full']);
});

/* -- 15 Nov 2026: second pass, with Studio keeping Width Inline/Custom in a side-by-side Container ---- */
test('cards in a row are one height: every band of cards lines its columns up as Fill', () => {
  const grids = [];
  for (const pg of site.pages) for (const s of pg.sections) if (s.perRow) grids.push(s);
  assert.ok(grids.length > 10);
  for (const s of grids) assert.equal(s.style.base.alignItems, 'stretch', s.label);
});

test('the phone header logo is 168 px wide (about 22 px tall), as the mockup', () => {
  const logo = widgets(site.header).find((n) => n.type === 'site-logo');
  assert.deepEqual(logo.style.phone, { maxWidth: 168, maxWidthUnit: 'px' });
});

test('breadcrumbs: the links in Blue 2, the slashes and this page muted', () => {
  const hero = pageById('track-clarity').sections[0];
  const row = widgets(hero).find((n) => n.type === 'group');
  const kids = row.children;
  assert.deepEqual(kids.map((k) => k.type), ['icon-list', 'text', 'text']);
  assert.equal(kids[0].content.items[0].link.href, '/build-your-business/');
  assert.equal(kids[0].style.parts.text.color, '#28667C');
  for (const k of kids) assert.equal(k.style.base.widthMode, 'inline');
  assert.equal(kids[2].content.body, '<p>Build Your Clarity</p>');
});

test('the first-call card: real numbers in a 32 px circle beside the words', () => {
  const rows = widgets(pageById('home').sections[0]).filter((n) => n.type === 'group' && n.options.direction === 'row');
  assert.equal(rows.length, 4);
  rows.forEach((r, i) => {
    assert.equal(r.children[0].content.body, `<p><strong>${i + 1}</strong></p>`);
    assert.equal(r.children[0].style.base.width, 32);
    assert.equal(r.children[0].style.base.widthMode, 'custom');
  });
});

test('contact: Book a call full width on a phone; each row a 110 px label beside its value, stacked on a phone', () => {
  const pg = pageById('contact');
  const book = widgets(pg).find((n) => n.type === 'button' && n.content.label === 'Book a call');
  assert.equal(book.style.phone.widthMode, 'full');
  const rows = widgets(pg).filter((n) => n.type === 'group' && n.options['direction@phone'] === 'column');
  assert.deepEqual(rows.map((r) => r.children[0].content.body), ['<p>Phone</p>', '<p>Hours</p>', '<p>Replies</p>', '<p>Where</p>']);
  for (const r of rows) assert.equal(r.children[0].style.base.width, 110);
});

test('eyebrows: letter spacing on the list (the words inherit it), tighter on a phone so the hero line fits at 375 px', () => {
  const eb = widgets(pageById('home').sections[0]).find((n) => n.type === 'icon-list');
  assert.equal(eb.content.items[0].text, 'Business consulting · Urbandale, Iowa');
  assert.equal(eb.style.base.letterSpacing, 1.56);
  assert.equal(eb.style.phone.letterSpacing, 1.3);
  assert.equal(eb.style.parts.text.letterSpacing, undefined, 'a part value would beat the phone one');
});

/* -- 14 Nov 2026: the engagement pages' body text (the live pages, edited to the new voice) ---- */
const ENG = site.pages.filter((p) => p.id.startsWith('eng-'));
/** The words a reader sees on a page between the header and the footer (headings, text, lists, buttons, questions). */
const pageWords = (pg) => {
  const out = [];
  for (const n of widgets(pg.sections)) {
    const c = n.content;
    for (const k of ['text', 'body', 'label', 'title']) if (typeof c[k] === 'string') out.push(c[k]);
    for (const it of c.items || []) for (const k of ['text', 'title', 'body', 'label']) if (typeof it[k] === 'string') out.push(it[k]);
  }
  return out.join(' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ').split(/\s+/).filter(Boolean).length;
};

test('no page is left with a "[Next pass" placeholder (only the Insights pages keep the post-import note)', () => {
  // The four Insights pages say where the posts come from (the WordPress post import, a later step).
  const POST_IMPORT_NOTE = ['insights', 'articles', 'how-to', 'intelligence-brief'];
  const left = site.pages.filter((p) => JSON.stringify(p).includes('[Next pass')).map((p) => p.id);
  assert.deepEqual(left.filter((x) => !POST_IMPORT_NOTE.includes(x)), []);
  assert.equal(ENG.length, 15, 'the fifteen engagement pages');
  for (const pg of ENG) assert.doesNotMatch(JSON.stringify(pg), /\[Next pass|<mark>/, pg.id);
});

test('every engagement page carries its live body text: 500 to 650 words, the live sections, four questions as FAQ', () => {
  for (const full of ENG) {
    // The approved top of the page (the lower half for search engines, "Detail: ..." sections, is tested on its own).
    const pg = { ...full, sections: full.sections.filter((x) => !x.label.startsWith('Detail: ')) };
    const words = pageWords(pg);
    assert.ok(words >= 500 && words <= 650, `${pg.id} has ${words} words`);
    assert.deepEqual(pg.sections.map((s) => s.label), ['Page title', 'What this is', 'What you get', 'Questions', 'Call block'], pg.id);
    const what = widgets(pg.sections[1].columns[0]);
    assert.equal(what.filter((n) => n.type === 'text').length, 4, `${pg.id}: the intro and three paragraphs`);
    const lists = widgets(pg.sections[2]).filter((n) => n.type === 'icon-list' && n.content.items.length > 1);
    assert.deepEqual(lists.map((l) => l.content.items.length), [7, 4], `${pg.id}: seven deliverables, four "right fit" lines`);
    const faq = widgets(pg.sections[3]).find((n) => n.type === 'accordion');
    // The lower SEO questions carry the page's one FAQ for search engines; this upper list is display only.
    assert.equal(faq.options.faq, false, `${pg.id}: upper FAQ not marked (the lower SEO FAQ is)`);
    assert.equal(JSON.stringify(full).split('"faq":true').length - 1, 1, `${pg.id}: exactly one FAQ marked (the lower SEO one)`);
    assert.equal(faq.content.items.length, 4, pg.id);
    assert.ok(faq.content.items.some((it) => it.title === 'What does this engagement cost?'), pg.id);
  }
});

test('engagement pages follow the copy rule: no product names, "a discovery call" (never "free call", Brandon 15 Nov), no hourly or retainer line, nothing negative about us', () => {
  for (const pg of ENG) {
    // The Book a call link lives on IDA's booking host (Brandon 15 Nov 2026); the rule is about the page's words.
    assert.ok(JSON.stringify(pg).includes(BOOK), `${pg.id}: Book a call goes to the booking page`);
    const j = JSON.stringify(pg).split(BOOK).join('BOOK_LINK');
    assert.doesNotMatch(j, /\b(ARION|SPARK|OLIVER|STELLA|ARGUS|FORGE|IDA)\b/, `${pg.id}: product name`);
    assert.doesNotMatch(j, /getida\.ai|IA platform/, pg.id);
    // Brandon 15 Nov 2026: "remove the term free call and state discovery call instead. For instance we don't always give free calls."
    assert.doesNotMatch(j, /free (first )?call/i, `${pg.id}: "a discovery call", never "free call"`);
    assert.doesNotMatch(j, /hourly|retainer/i, pg.id);
    assert.doesNotMatch(j, /SE Ranking|ServiceTitan|Housecall/, `${pg.id}: no tool or competitor names the copy cannot confirm`);
    assert.match(j, /discovery call/i, pg.id);
  }
});

test('Brandon 15 Nov 2026: no call length, no email address, IDA booking host, plain copyright', () => {
  const built = buildSite({ logo: 'l', logoWhite: 'w' });
  const all = JSON.stringify(built);
  assert.doesNotMatch(all, /Call length/);
  // No email anywhere except the Data deletion page, copied word for word from the live site (Brandon's answer).
  for (const pg of built.pages.filter((x) => x.id !== 'data-deletion')) assert.doesNotMatch(JSON.stringify(pg), /mailto:|info@intelligentanalyticsdm\.com/, pg.id);
  assert.doesNotMatch(JSON.stringify([built.header, built.footer]), /mailto:|info@intelligentanalyticsdm\.com/);
  assert.doesNotMatch(all, /book\.intelligentanalyticsdm\.com/);
  assert.equal(BOOK, 'https://book.getida.ai/intelligent-analytics/');
  assert.match(all, /&copy; 2026 Intelligent Analytics</);
  assert.doesNotMatch(all, /legal name/);
});

test('IDA AI is our sister company (Brandon 15 Nov 2026): Home section with its mark, no "founded" wording anywhere', () => {
  const s = buildSite({ ...IMG, idaLogo: { src: 'data:image/svg+xml;base64,AA==', alt: 'IDA AI logo', width: 2048, height: 2048 } });
  const all = JSON.stringify(s);
  assert.doesNotMatch(all, /founded IDA|the platform we founded/);
  const home = s.pages.find((p) => p.id === 'home');
  const sec = home.sections.find((x) => x.label === 'IDA AI, our sister company');
  assert.ok(sec, 'the sister-company section is on Home');
  const j = JSON.stringify(sec);
  assert.match(j, /"alt":"IDA AI logo"/, 'the HD brand logo, not the favicon mark');
  // The logo block and the button keep their own width; only the words grow (wide screens).
  const row = sec.columns[0].widgets[0];
  assert.equal(row.children[0].style.base.widthMode, 'inline');
  assert.equal(row.children[2].style.base.widthMode, 'inline');
  assert.notEqual(row.children[1].style?.base?.widthMode, 'inline');
  // The logo and its name sit side by side (the name block keeps its width, so it never wraps under the logo).
  assert.equal(row.children[0].children[1].style.base.widthMode, 'inline');
  assert.match(j, /Our sister company/);
  // In IDA AI's own brand (approved 15 Nov 2026): Midnight panel, Sora, UV button, no IA orange or Manrope inside it.
  assert.match(j, /"background":"#0F1630"/);
  assert.match(j, /Sora/);
  assert.match(j, /"background":"#8B3DFF"/);
  assert.doesNotMatch(j, /#EF6C33/, 'no IA orange in the IDA AI panel');
  assert.doesNotMatch(j, /"fontFamily":"heading"/, 'no IA heading font in the IDA AI panel');
  assert.match(j, /The tools to run your business, and the tools to grow it\./);
  assert.match(j, /https:\/\/getida\.ai\//);
  assert.ok(!home.sections.some((x) => x.label === 'The software we run on'), 'the old line box is gone from Home');
});

test("Home's IDA AI picture is IDA AI's HD brand logo (the 3x export of the HD logo), never the favicon mark", async () => {
  const { loadImages } = await import('../scripts/dev/ia-site/images.mjs');
  const { readFileSync } = await import('node:fs');
  const hd = readFileSync('C:/Users/brand/OneDrive/Desktop/Claude Code Session Sync/knowledge-base/sales-and-marketing/IDA_brand/IDA_logo_HD_264.webp');
  const img = loadImages().idaLogo;
  assert.match(img.src, /^data:image\/webp;base64,/);
  assert.ok(Buffer.from(img.src.split(',')[1], 'base64').equals(hd), 'the picture is the HD logo export byte for byte');
  assert.ok(img.width >= 3 * 88, 'at least 3x the 88 px it shows at');
});

test('header: Services and Build Your Business open the approved two-panel mega menus (15 Nov 2026)', () => {
  const s = buildSite(IMG);
  const find = (n) => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x); if (r) return r; } return null; } if (n.type === 'nav-menu') return n; for (const k in n) { const r = find(n[k]); if (r) return r; } return null; };
  const menu = find(s.header);
  const svc = menu.content.items.find((i) => i.label === 'Services');
  const byb = menu.content.items.find((i) => i.label === 'Build Your Business');
  assert.equal(svc.opens, 'two');
  assert.deepEqual(svc.groups.map((g) => g.name), ['Digital Presence', 'Digital Marketing', 'Custom Software & AI Solutions', 'Data Engineering, Analytics & Custom Reporting']);
  assert.equal(byb.opens, 'two');
  assert.deepEqual(byb.groups.map((g) => g.name), TRACKS.map((t) => t.name));
  for (const g of [...svc.groups, ...byb.groups]) {
    assert.ok(g.icon && g.icon.svg && g.icon.viewBox, `${g.name}: an icon`);
    for (const l of g.links) { assert.ok(l.label && l.link.href, `${g.name}: link words and address`); assert.ok(l.icon && l.icon.svg, `${l.label}: an icon`); }
  }
  assert.ok(!JSON.stringify(byb).includes('Analytics Audit'), 'Analytics Audit left out (answer sheet)');
});

test("How-to's IDA AI demo series: one Studio card per getida.ai series, linking to getida.ai, no Raw HTML (T16-4 answered)", async () => {
  const { VIDEO_SERIES } = await import('../scripts/dev/getida-site/videos.mjs');
  const { DEMO_SERIES_URL, DEMO_SERIES_LINES } = await import('../scripts/dev/ia-site/design.mjs');
  const pg = pageById('how-to');
  const j = JSON.stringify(pg);
  assert.doesNotMatch(j, /T16-4/, 'the T16-4 question is gone');
  assert.equal(DEMO_SERIES_URL, 'https://getida.ai/how-to/#videos');
  const title = pg.sections.find((s) => s.label === 'IDA AI demo series title');
  const band = pg.sections.find((s) => s.label === 'IDA AI demo series');
  assert.ok(title && band, 'the section and its title band');
  const tw = widgets(title);
  assert.ok(tw.some((n) => n.type === 'heading' && n.content.text === 'IDA AI demo series'));
  assert.ok(tw.some((n) => n.type === 'text' && /lives on the website of IDA AI, our sister company/.test(n.content.body)), 'the sister-company line');
  const cards = widgets(band).filter((n) => n.type === 'icon-box');
  assert.deepEqual(cards.map((c) => c.content.title), VIDEO_SERIES.map((s) => s.title), 'one card per series, in order');
  for (const [i, c] of cards.entries()) {
    assert.equal(c.content.icon, 'play');
    assert.ok(DEMO_SERIES_LINES[VIDEO_SERIES[i].key], `${c.content.title}: its own line on this site`);
    assert.equal(c.content.body, `<p>${DEMO_SERIES_LINES[VIDEO_SERIES[i].key]}</p>`);
    assert.equal(c.content.link.href, 'https://getida.ai/how-to/#videos', c.content.title);
    assert.equal(c.style.parts.title.fontFamily, 'heading', 'Manrope headings');
    assert.equal(c.style.parts.icon.color, '#0C4A60', 'Core Blue, not IDA colors');
  }
  assert.equal(band.perRow, 3);
  assert.equal(band.perRowPhone, 1, 'one column on a phone');
  for (const s of [title, band]) assert.ok(!widgets(s).some((n) => n.type === 'html'), `${s.label}: no Raw HTML`);
  assert.doesNotMatch(JSON.stringify([title, band]), /—|tenant|credits|add-on|#8B3DFF|Sora/i, 'no em dash, banned word or IDA brand color/font');
});

test("Brandon's answers, 15 Nov 2026: no prices or charges, no placeholders, legal pages filled", () => {
  const built = buildSite(IMG);
  const all = JSON.stringify(built);
  assert.doesNotMatch(all, /\[Brandon:|<mark>/, 'no highlighted questions left');
  assert.doesNotMatch(all, /\$\d/, 'no dollar amounts anywhere');
  assert.doesNotMatch(all, /What does it cost\?|What does an automation cost|long contract/, 'no cost questions');
  const by = (id) => JSON.stringify(built.pages.find((p) => p.id === id));
  assert.match(by('terms'), /The short version/);
  assert.match(by('privacy-policy'), /Intelligent Analytics/);
  assert.match(by('data-deletion'), /Data Deletion Request/);
  assert.doesNotMatch(by('data-deletion'), /@intelligentanalyticsdm/, 'Brandon 15 Nov: your account manager, not an email address');
  assert.doesNotMatch(by('contact'), /"type":"form"/, 'no message form on Contact');
  assert.ok(!built.pages.find((p) => p.id === 'home').sections.some((x) => /Work we have done/.test(x.label)), 'Work we have done hidden');
});

test('Home "What we do" names no service count (Brandon 15 Nov: "we have more than ten services")', () => {
  const home = JSON.stringify(buildSite(IMG).pages.find((p) => p.id === "home"));
  assert.doesNotMatch(home, /\b(ten|10|eleven|twelve) services\b/i);
  assert.match(home, /From your website to your reports\. One team\./);
});

test('top menu: About holds Our commitment to nonprofits, How we work, About us (Brandon 15 Nov)', () => {
  const nav = buildSite(IMG).header.flatMap((s) => s.columns).flatMap((c) => c.widgets || []).find((x) => x.type === 'nav-menu');
  const items = nav ? nav.content.items : null;
  assert.ok(items, 'header menu found');
  // Brandon 15 Nov: About holds a small menu: Our commitment to nonprofits | How we work | About us.
  const about = items.find((i) => i.label === 'About');
  assert.deepEqual((about.children || []).map((c) => c.label), ['Our commitment to nonprofits', 'How we work', 'About us']);
  assert.match(JSON.stringify(about.children[0].link), /non-profit-commitment/);
  assert.deepEqual(items.map((i) => i.label), ['Services', 'Build Your Business', 'Pricing', 'About', 'Insights']);
});

test('quiet-confidence effects: IA uses Subtle ambient effects only, never Bold (Brandon 15 Nov)', () => {
  const s = JSON.stringify(buildSite({ ...IMG, idaLogo: { src: 'x', alt: 'IDA AI logo' } }));
  const all = s.match(/"ambient":\{[^}]*\}/g) || [];
  assert.ok(all.length >= 4, 'effects present');
  assert.ok(all.every((a) => a.includes('"strength":"subtle"')), 'Subtle only on the IA site');
  // His pick (15 Nov): Moving light, Ring, Sheen; IDA AI's own panel keeps its glow and drift. Float was not approved.
  assert.ok(all.every((a) => /"name":"(drift|glow|light|ring|sheen)"/.test(a)), `approved kinds only: ${[...new Set(all)].join(' ')}`);
  assert.equal(/"name":"float"/.test(s), false, 'no Float anywhere (not approved)');
});

test('the approved quiet effects (MOCKUP_IA_SUBTLE_EFFECTS_2026-11-15 v4, Brandon: "1,2,4,5,6. I like the button sheen")', () => {
  const home = site.pages[0];
  const [hero] = home.sections;
  const widgets = (sec) => sec.columns.flatMap((c) => c.widgets || []);
  const deep = (list) => list.flatMap((x) => [x, ...deep(x.children || [])]);
  // 1 Moving light: the Home hero, behind the headline, with the mockup's three lights; the call block's orange light.
  assert.deepEqual(hero.style.ambient, { name: 'light', strength: 'subtle' });
  assert.deepEqual(hero.style.base.glows, [
    { color: 'rgba(171,223,241,.85)', x: 22, y: 38, width: 460, height: 320, fade: 68 },
    { color: 'rgba(12,74,96,.22)', x: 40, y: 60, width: 420, height: 300, fade: 70 },
    { color: 'rgba(239,108,51,.32)', x: 52, y: 88, width: 360, height: 260, fade: 70 },
  ]);
  const calls = site.pages.flatMap((p) => p.sections).filter((x) => x.label === 'Call block');
  assert.ok(calls.length >= 10, 'the call block closes the pages');
  for (const c of calls) {
    assert.deepEqual(c.style.ambient, { name: 'light', strength: 'subtle' });
    assert.deepEqual(c.style.base.glows, [{ color: 'rgba(239,108,51,.40)', x: 93, y: 87, width: 320, height: 240, fade: 70 }]);
  }
  // 2 the "Analytics." underline draws in, on the Home hero's headline only.
  const h1 = widgets(hero).find((x) => x.type === 'heading' && x.options.level === 'h1');
  assert.equal(h1.options.hlDraw, true);
  assert.equal(site.pages.flatMap((p) => p.sections).flatMap((x) => deep(widgets(x))).filter((x) => x.options?.hlDraw).length, 1, 'once on the site');
  // 4 Ring on the first-call card's numbers 1 to 4: Action Orange, Start after 0, 1.5, 3, 4.5 s.
  const card = hero.columns[1];
  const rings = deep(card.widgets).filter((x) => x.style?.ambient?.name === 'ring');
  assert.deepEqual(rings.map((x) => [x.content.body, x.style.ambient]), [
    ['<p><strong>1</strong></p>', { name: 'ring', strength: 'subtle', color: '#EF6C33' }],
    ['<p><strong>2</strong></p>', { name: 'ring', strength: 'subtle', delay: 1.5, color: '#EF6C33' }],
    ['<p><strong>3</strong></p>', { name: 'ring', strength: 'subtle', delay: 3, color: '#EF6C33' }],
    ['<p><strong>4</strong></p>', { name: 'ring', strength: 'subtle', delay: 4.5, color: '#EF6C33' }],
  ]);
  // 5 Sheen on every orange (primary) button, and on no other.
  const buttons = site.pages.flatMap((p) => p.sections).concat(site.header, site.footer).flatMap((x) => deep(widgets(x))).filter((x) => x.type === 'button');
  const orange = buttons.filter((b) => b.style?.base?.background === '#EF6C33');
  assert.ok(orange.length >= 10);
  for (const b of buttons) assert.equal(b.style?.ambient?.name === 'sheen', orange.includes(b), `${b.content.label}: sheen only on the orange buttons`);
  // 6 cards lift on hover: service tiles rise 8 px with a deeper shadow and a Core Blue line over .25 s; the first-call card's shadow deepens.
  const tiles = widgets(home.sections.find((x) => x.label === 'What we do'));
  assert.ok(tiles.length >= 5);
  for (const t of tiles) {
    assert.deepEqual(t.style.hover, { border: { width: 1, color: '#0C4A60' }, transform: { y: -8 }, boxShadow: { x: 0, y: 18, blur: 36, spread: 0, color: 'rgba(11,28,36,.14)' } });
    assert.equal(t.style.transition, 250);
  }
  assert.deepEqual(card.style.hover, { boxShadow: { x: 0, y: 26, blur: 60, spread: 0, color: 'rgba(11,28,36,.13)' } });
  assert.equal(card.style.transition, 250);
  assert.equal(card.style.ambient, undefined, 'no Float on the first-call card');
});

test('the quiet effects on EVERY page (Brandon 15 Nov: "not all the Heroes and pages of the subtle quite confidence effects"): hero light, card lift, step rings', async () => {
  const { HERO_GLOWS } = await import('../scripts/dev/ia-site/design.mjs');
  const LIFT = { border: { width: 1, color: '#0C4A60' }, transform: { y: -8 }, boxShadow: { x: 0, y: 18, blur: 36, spread: 0, color: 'rgba(11,28,36,.14)' } };
  const home = site.pages[0];
  // 1 Moving light: every page's hero (its first section), Home's three lights, Subtle.
  for (const pg of site.pages) {
    const hero = pg.sections[0];
    assert.match(hero.label, /^(Hero|Page title)$/, `${pg.id}: the hero is the first section`);
    assert.deepEqual(hero.style.ambient, { name: 'light', strength: 'subtle' }, `${pg.id}: hero Moving light`);
    assert.deepEqual(hero.style.base.glows, home.sections[0].style.base.glows, `${pg.id}: the same three lights as Home`);
  }
  assert.deepEqual(home.sections[0].style.base.glows, HERO_GLOWS.map((g) => ({ ...g })));
  // 6 Card lift: every card (a column in the card look, not a side box) and every whole-card link (Icon box with a Link).
  let cards = 0; let linked = 0;
  const isCard = (c) => c && Array.isArray(c.widgets) && !c.span && c.style?.base?.radius === 14 && c.style.base.border?.color === '#E1DDDB';
  walk(site.pages, (n) => {
    if (isCard(n)) {
      cards++;
      const { boxShadow, ...rest } = n.style.hover || {};
      assert.deepEqual(rest, { border: LIFT.border, transform: LIFT.transform }, 'every card rises 8 px with a Core Blue line');
      // A striped card keeps its stripe under the pointer; every other card gets the deeper shadow.
      assert.deepEqual(boxShadow, n.style.base.boxShadow?.inset ? n.style.base.boxShadow : LIFT.boxShadow);
      assert.equal(n.style.transition, 250);
    }
    if (n.type === 'icon-box' && n.content?.link) { linked++; assert.deepEqual(n.style.hover, LIFT, `${n.content.title}: whole-card link lifts`); assert.equal(n.style.transition, 250); }
  });
  assert.ok(cards >= 80 && linked >= 40, `cards ${cards}, linked cards ${linked}`);
  // 4 Steps glow in turn: every numbered step's number carries an orange Ring, 0, 1.5, 3, 4.5 s.
  const stepDots = [];
  walk(site.pages, (n) => { if (n.type === 'text' && /^<p><strong>\d<\/strong><\/p>$/.test(n.content?.body || '') && n.style?.base?.radius === 999) stepDots.push(n); });
  assert.ok(stepDots.length >= 20);
  for (const d of stepDots) {
    const num = Number(/\d/.exec(d.content.body)[0]);
    assert.equal(d.style.ambient?.name, 'ring', `step ${num}`);
    assert.equal(d.style.ambient.delay ?? 0, ((num - 1) % 4) * 1.5);
    assert.equal(d.style.ambient.color, '#EF6C33');
  }
});

test('header menu: phone Drill-down, full screen, header buttons at the bottom, 14 px between links (Brandon 15 Nov)', () => {
  const nav = buildSite(IMG).header.flatMap((s) => s.columns).flatMap((c) => c.widgets || []).find((x) => x.type === 'nav-menu');
  assert.equal(nav.options.phoneStyle, 'drill');
  assert.equal(nav.options.phoneOpens, 'screen');
  assert.equal(nav.options.phoneButtons, true);
  assert.equal(nav.options.space, 14);
});

test('"Intelligent Analytics." in headings wears the brand colors: Intelligent in Core Blue (white on dark), Analytics in Action Orange (Brandon 15 Nov)', () => {
  const s = buildSite(IMG);
  const all = [...s.header, ...s.footer, ...s.pages.flatMap((p) => p.sections)].flatMap((x) => x.columns || []).flatMap((c) => c.widgets || []);
  const hs = all.filter((w) => w.type === 'heading' && /Intelligent Analytics\./.test(w.content.text));
  assert.ok(hs.length >= 2, 'the hero and the footer line');
  for (const h of hs) {
    assert.equal(h.content.highlight, 'Intelligent Analytics.');
    assert.equal(h.options.hlLook, 'split');
    assert.equal(h.options.hlTo, '#EF6C33');
    assert.ok(['#0C4A60', '#FFFFFF'].includes(h.options.hlFrom), h.options.hlFrom);
  }
});

test('header logo: the small-size cut at 38 px (Brandon chose C, 15 Nov: the A was dotted at 30 px)', async () => {
  const { loadImages } = await import('../scripts/dev/ia-site/images.mjs');
  const img = loadImages();
  const svg = Buffer.from(img.logo.src.split(',')[1], 'base64').toString('utf8');
  assert.match(svg, /M18\.6,19\.429 L22\.6,8/, 'the heavier small-size A');
  assert.match(svg, /M11\.4,8 H16\.4 V40/, 'the heavier I');
  const logo = buildSite(IMG).header.flatMap((s) => s.columns).flatMap((c) => c.widgets || []).find((x) => x.type === 'site-logo');
  assert.equal(logo.options.height, 38);
});

test('no page says "free call" anywhere (Brandon 15 Nov: discovery call; calls are not always free)', () => {
  const j = JSON.stringify(buildSite(IMG));
  assert.doesNotMatch(j, /free (first )?call|Free, and all about/i);
  assert.match(j, /discovery call/i);
});

test('every anchor a link opens exists on its page: the header, footer and every page (link audit 15 Nov: four #groups were missing on /services/)', () => {
  // The id Website Studio gives a section with an anchor (Portal src/design/compile.ts), or a widget's own CSS id.
  const idOf = (a) => String(a).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  const ids = new Map(site.pages.map((pg, i) => {
    const set = new Set();
    for (const s of pg.sections) if (s.anchor) set.add(idOf(s.anchor));
    walk(pg, (n) => { if (n.style?.cssId) set.add(String(n.style.cssId)); });
    return [pathOf(pg, i), set];
  }));
  const missing = new Set();
  const check = (href, here) => {
    const m = /^(\/[^#?]*)?#([^#]+)$/.exec(String(href || ''));
    if (!m) return;
    const to = m[1] || here;
    if (!ids.has(to)) return; // another site's page, or a redirect (the link test covers those)
    if (!ids.get(to).has(m[2])) missing.add(`${to}#${m[2]} (from ${here})`);
  };
  const scan = (node, here) => walk(node, (n) => {
    if (n.href) check(n.href, here);
    for (const v of Object.values(n)) if (typeof v === 'string') for (const x of v.matchAll(/href="([^"]+)"/g)) check(x[1], here);
  });
  site.pages.forEach((pg, i) => scan(pg, pathOf(pg, i)));
  scan(site.header, '/');
  scan(site.footer, '/');
  assert.deepEqual([...missing], []);
  // The four groups the Services mega menu opens are on the hub, in the menu's order.
  const hub = pageById('services');
  assert.deepEqual(hub.sections.filter((s) => s.anchor).map((s) => s.anchor), ['digital-presence', 'digital-marketing', 'custom-software-ai', 'data-analytics-reporting']);
});

test('the services hub lists each group as the mega menu does, and keeps every one of the ten service pages', async () => {
  const { SERVICES_MEGA } = await import('../scripts/dev/ia-site/megaMenus.mjs');
  const hub = pageById('services');
  const titled = (s) => widgets(s).filter((n) => n.type === 'heading' && n.options?.level === 'h3').map((n) => n.content.text);
  const byName = new Map(SERVICES.map((s) => [`/${s.slug}/`, s.name]));
  for (const g of SERVICES_MEGA.groups) {
    const shown = titled(hub.sections.find((s) => s.label === g.name));
    const want = g.links.map((l) => byName.get(l.link.href) || l.label);
    for (const name of want) assert.ok(shown.includes(name), `${g.name}: ${name}`);
  }
  const links = new Set(widgets(hub).filter((n) => n.type === 'button' && n.content.label === 'Learn more').map((n) => n.content.link.href));
  for (const s of SERVICES) assert.ok(links.has(`/${s.slug}/`), `the hub keeps ${s.name}`);
  assert.ok(links.has('/services/custom-software/hestia/'));
});

test('the pages link to the blog posts at their new addresses under the Insights landing page; no link to an old root post address (link audit 15 Nov)', () => {
  assert.equal(POSTS_LANDING, 'insights');
  assert.ok(PATHS.has(`/${POSTS_LANDING}/`), 'the landing page has its own page in the design (kept by the publish)');
  const hrefs = new Set();
  walk(site, (n) => { if (n.href) hrefs.add(n.href); for (const v of Object.values(n)) if (typeof v === 'string') for (const m of v.matchAll(/href="([^"]+)"/g)) hrefs.add(m[1]); });
  for (const slug of LINKED_POSTS) {
    assert.ok(hrefs.has(post(slug)), `${slug} is linked at /insights/${slug}/`);
    assert.ok(!hrefs.has(`/${slug}/`), `${slug} is never linked at its old root address`);
  }
  // Each Posts widget fills from the posts: How-to from its category, the Brief from the tag all seven issues carry.
  const sources = Object.fromEntries(['insights', 'articles', 'how-to', 'intelligence-brief'].map((id) => [id, widgets(pageById(id)).filter((n) => n.type === 'posts').map((n) => n.content.source)]));
  assert.deepEqual(sources, { insights: ['latest'], articles: ['latest'], 'how-to': ['category:how-to-resources'], 'intelligence-brief': ['tag:newsletter-issue'] });
  assert.equal(REDIRECTS.find((r) => r.from === '/blog/')?.to, '/insights/', 'a post links to /blog/ (a 404 on the live site too)');
});

/* -- 15 Nov 2026: the approved SEO and AI search pattern, the redirects, the paging ---------------------------------- */
const SCOPE_OUT = new Set(['privacy-policy', 'terms', 'data-deletion', 'case-studies']);
const lowerOf = (pg) => pg.sections.filter((x) => x.label.startsWith('Detail: '));
const textOf = (node) => { const out = []; walk(node, (n) => { for (const k of ['text', 'body', 'title', 'label']) if (typeof n[k] === 'string') out.push(n[k]); }); return out.join(' '); };

test('Brandon 15 Nov ("the service pages and the extra pages are not SEO design like we stated"): every page but the legal pages and the hidden case studies carries the approved lower half', () => {
  const inScope = site.pages.filter((pg) => !SCOPE_OUT.has(pg.id));
  assert.equal(inScope.length, 42);
  assert.deepEqual([...SEO_PAGES].sort(), inScope.map((pg) => pg.id).sort(), 'every page in scope has its lower-half copy');
  for (const pg of inScope) {
    const lower = lowerOf(pg);
    const labels = lower.map((x) => x.label);
    for (const need of ['Detail: about', 'Detail: where we work', 'Detail: questions', 'Detail: related services and reading']) assert.ok(labels.includes(need), `${pg.id}: ${need}`);
    // The entity sentence: Intelligent Analytics, Urbandale, Iowa, in the section's first lines.
    assert.match(textOf(lower[0]), /Intelligent Analytics[^.]*Urbandale, Iowa/, `${pg.id}: entity sentence`);
    // Where we work: the approved line (question 3), no town list.
    assert.match(textOf(lower.find((x) => x.label === 'Detail: where we work')), /We're in Urbandale, in the Des Moines metro\. We [^.]+ across Iowa, and anywhere in the US on calls and screen shares\./, pg.id);
    // The FAQ marked for search engines (Accordion > Mark these as questions and answers for search engines).
    const faq = widgets(lower.find((x) => x.label === 'Detail: questions')).find((n) => n.type === 'accordion');
    assert.equal(faq?.options.faq, true, `${pg.id}: FAQ marked for search engines`);
    assert.ok(faq.content.items.length >= 3, `${pg.id}: at least three questions`);
    // Related services and reading: services, and the imported posts at /insights/<post>/.
    const rel = lower.find((x) => x.label === 'Detail: related services and reading');
    const hrefs = [];
    walk(rel, (n) => { if (n.href) hrefs.push(n.href); for (const v of Object.values(n)) if (typeof v === 'string') for (const m of v.matchAll(/href="([^"]+)"/g)) hrefs.push(m[1]); });
    assert.ok(hrefs.some((h) => /^\/services\//.test(h)), `${pg.id}: related services`);
    assert.ok(hrefs.filter((h) => h.startsWith('/insights/') && POST_TITLES[h.split('/')[2]]).length >= 2, `${pg.id}: related posts`);
    assert.match(textOf(rel), /Page updated November 2026\./, `${pg.id}: updated date`);
    // The lower half sits under the approved top, before the call block.
    const i = pg.sections.indexOf(lower[0]);
    const call = pg.sections.findIndex((x) => x.label === 'Call block');
    if (call >= 0) assert.equal(call, pg.sections.indexOf(lower.at(-1)) + 1, `${pg.id}: just before the call block`);
    assert.ok(i > 0 && pg.sections.slice(0, i).every((x) => !x.label.startsWith('Detail: ')), `${pg.id}: the top stays first`);
  }
  for (const id of SCOPE_OUT) assert.equal(lowerOf(pageById(id)).length, 0, `${id}: no lower half`);
});

test('the service pages and HESTIA carry all eight sections; the five pages first in the plan mark every FAQ for search engines', () => {
  for (const pg of site.pages.filter((x) => x.id.startsWith('svc-') || x.id === 'hestia')) {
    const labels = lowerOf(pg).map((x) => x.label);
    for (const need of ["Detail: what's included", 'Detail: step by step', "Detail: who it's for"]) assert.ok(labels.includes(need), `${pg.id}: ${need}`);
    // Brandon named, with his role (approved question 5).
    assert.match(textOf(lowerOf(pg)[0]), /Brandon Sheriff<\/strong>, founder of Intelligent Analytics/, pg.id);
  }
  const TOP5 = ['svc-web', 'home', 'svc-link', 'eng-integration-planning', 'svc-chart', 'eng-reporting-design', 'nonprofits', 'hestia'];
  for (const id of TOP5) {
    const faqs = widgets(pageById(id)).filter((n) => n.type === 'accordion');
    assert.ok(faqs.length >= 1 && faqs.filter((a) => a.options.faq === true).length === 1, `${id}: exactly one FAQ marked for search engines`);
  }
  // The website page keeps the approved mockup's copy: twelve long questions, seven steps, six groups.
  const web = lowerOf(pageById('svc-web'));
  assert.equal(widgets(web.find((x) => x.label === 'Detail: questions')).find((n) => n.type === 'accordion').content.items.length, 12);
  assert.equal((textOf(web.find((x) => x.label === 'Detail: step by step')).match(/<li>/g) || []).length, 7);
  assert.equal(web.find((x) => x.label === "Detail: what's included").columns.length, 6);
  // Industries named only (approved question 2), never a client.
  assert.match(textOf(web), /Lawn and snow care.*Dental offices.*Agriculture businesses.*Nonprofits/);
});

test('keyword titles on every page (approved question 7): 60 characters or fewer, descriptions 155 or fewer, each its own', () => {
  const titles = new Set();
  const descs = new Set();
  for (const pg of site.pages) {
    assert.ok(pg.meta.title.length <= 60, `${pg.id} title ${pg.meta.title.length}`);
    assert.ok(pg.meta.description.length <= 155, `${pg.id} description ${pg.meta.description.length}`);
    assert.match(pg.meta.title, /Intelligent Analytics/);
    titles.add(pg.meta.title);
    descs.add(pg.meta.description);
  }
  assert.equal(titles.size, site.pages.length, 'no two pages share a title');
  assert.equal(descs.size, site.pages.length, 'no two pages share a description');
  assert.equal(pageById('svc-web').meta.title, 'Website Design and SEO, Des Moines | Intelligent Analytics');
  assert.equal(pageById('home').meta.title, 'Intelligent Analytics | Des Moines Small Business Consulting');
  assert.equal(pageById('svc-link').meta.title, 'Systems Integration Consulting | Intelligent Analytics');
});

test('the whole site: no prices or charges, no email address, "discovery call" never "free call", no em dash, none of the banned words', () => {
  const built = buildSite(IMG);
  const LEGAL = new Set(['privacy-policy', 'terms', 'data-deletion']);
  const parts = [...built.pages.filter((x) => !LEGAL.has(x.id)), built.header, built.footer];
  for (const part of parts) {
    const j = JSON.stringify(part);
    const id = part.id || 'header/footer';
    assert.doesNotMatch(j, /\$\s?\d|\d+\s?(dollars|USD)\b|per (hour|month)\b|\/mo\b|an hour\b/i, `${id}: no price`);
    assert.doesNotMatch(j, /integration fee|setup fee|hourly rate|discount of/i, `${id}: no charge named`);
    assert.doesNotMatch(j, /mailto:|[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[a-z]{2,}/, `${id}: no email address`);
    assert.doesNotMatch(j, /free (first )?(call|consult)/i, `${id}: discovery call, never free call`);
    assert.doesNotMatch(j, /—|&mdash;/, `${id}: no em dash`);
    assert.doesNotMatch(j, /\b(tenant|credits|add-on)\b/i, `${id}: banned word`);
  }
});

test('redirects: the old addresses Google still shows (404 today) go to their best new page, one hop (Search Console 4 Apr to 30 Oct 2026)', () => {
  const by = new Map(REDIRECTS.map((r) => [r.from, r]));
  const want = {
    '/contact-us/': '/contact/', '/about-us/': '/about/', '/marketing/': '/services/marketing-crm-leads/', '/web-design/': '/services/website-design/',
    '/iadm-consulting/': '/build-your-business/', '/iadm-consulting/build-your-foundation/workflow-design/': '/build-your-business/foundation/workflow-design/',
    '/iadm-consulting/build-your-brand/seo-strategy/': '/build-your-business/brand/seo-strategy/', '/iadm-consulting/build-your-foundation/process-mapping/': '/build-your-business/foundation/process-mapping/',
    '/iadm-consulting/build-your-clarity/': '/build-your-business/clarity/', '/iadm-consulting/build-your-engine/': '/build-your-business/engine/',
    '/consulting/build-your-clarity/': '/build-your-business/clarity/', '/consulting/': '/build-your-business/',
  };
  for (const [from, to] of Object.entries(want)) {
    assert.equal(by.get(from)?.to, to, from);
    assert.equal(by.get(from).code, 301, `${from}: permanent`);
    assert.ok(PATHS.has(to), `${to} is a page`);
    assert.ok(!by.has(to), `${from}: one hop`);
  }
  // Every engagement under both old prefixes, so no page of those trees is left a 404.
  for (const t of TRACKS) for (const [slug] of t.engagements) for (const old of ['iadm-consulting', 'consulting']) assert.equal(by.get(`/${old}/build-your-${t.key}/${slug}/`)?.to, `/build-your-business/${t.key}/${slug}/`);
  assert.equal(new Set(REDIRECTS.map((r) => r.from)).size, REDIRECTS.length, 'no address listed twice');
});

test('Insights paging: the posts look with page numbers on Insights (12 a page, /insights/page/2/ on); Articles and How-to reach every post', async () => {
  const { POSTS_PAGED } = await import('../scripts/dev/ia-site/design.mjs');
  const widget = (id) => widgets(pageById(id)).find((n) => n.type === 'posts');
  const ins = widget('insights');
  assert.equal(ins.options.post_skin, 'signal', 'a look (the legacy cards have no page numbers)');
  assert.equal(ins.options.pagination_type, 'numbers');
  assert.equal(ins.options.posts_per_page, 12, '12 a page, as the publish pages /insights/page/2/ on');
  assert.equal(ins.options.show_featured, false, 'no featured post, so page 1 holds the 12 newest and pages 2 to 8 the rest');
  assert.equal(ins.options.use_site_colors, true);
  for (const k of ['show_author', 'show_tags', 'show_hero', 'filter_bar']) assert.equal(ins.options[k], false, k);
  const art = widget('articles');
  assert.equal(art.options.pagination_type, 'none', 'only the landing page and the category pages have /page/N/ addresses');
  assert.equal(art.options.archive_link, '/insights/page/2/');
  assert.equal(art.options.archive_label, 'Older articles');
  const how = widget('how-to');
  assert.equal(how.content.source, 'category:how-to-resources');
  assert.ok(how.options.posts_per_page >= 15, 'all 15 how-to guides on the page');
  assert.equal(how.options.archive_link, '/category/how-to-resources/');
  assert.deepEqual(Object.keys(POSTS_PAGED).sort(), ['articles', 'how-to', 'insights']);
});

test('every page carries at most ONE FAQ block for search engines (two are a Search Console error; found 15 Nov on 30 pages)', () => {
  const s = buildSite(IMG);
  for (const pg of s.pages) {
    const n = JSON.stringify(pg).split('"faq":true').length - 1;
    assert.ok(n <= 1, `${pg.id}: ${n} FAQ blocks marked for search`);
  }
});
