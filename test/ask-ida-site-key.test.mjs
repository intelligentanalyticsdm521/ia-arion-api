// Ask IDA answers for the website it sits on (Brandon, 15 Nov 2026), and draws IDA AI's own mark (Brandon,
// 15 Nov 2026: "Ask IDA doesn't have the correct branding for the IDA node"). The real bubble code
// (lib/askIda/ask-ida.browser.js, as askIdaWidget.js embeds it) runs here against a small fake page and a
// fake demo API: no browser, no network. It checks what the bubble SENDS (the site key on every call) and
// what it DRAWS (the mark picture in the launcher, the header and each answer, the dot when it fails).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { askIdaEmbed, bubbleCode, squeeze, SITES, MAX_BODY_CODE } from '../lib/askIda/askIdaWidget.js';

// The public Ask IDA API getida.ai calls (scripts/getida-site/launch-getida-site.mjs ASK_IDA_DEFAULT).
const ASK_IDA_PUBLIC_API = 'https://demo-api.getida.ai/api/v1/ida-demo';
// A site's own greeting and next step, the bubble's two options (the Intelligent Analytics site used them
// until 16 Nov 2026, when it moved to the business website chat; the options stay part of the bubble).
const GREETING = 'Hi, I am IDA. Ask me about IDA AI.';
const CTA = { label: 'Book a call', href: 'https://book.example.test/ida/' };
const siteEmbed = (api) => askIdaEmbed({ api, site: 'getida.ai', greeting: GREETING, cta: CTA, ring: false });

const API = 'https://demo-api.example.test/api/v1/ida-demo';

/* ── a fake page: just what the bubble touches ────────────────────────── */
class El {
  constructor(tag) { this.tag = tag; this.children = []; this.parent = null; this.attrs = {}; this.listeners = {}; this.className = ''; this.text = ''; this.style = { setProperty() {} }; this.classList = { add() {}, remove() {}, toggle() {} }; }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  attachShadow() { return this; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
  replaceWith(n) { const p = this.parent; p.children[p.children.indexOf(this)] = n; n.parent = p; }
  focus() {}
  get firstChild() { return this.children[0] || null; }
  set textContent(v) { this.text = String(v); this.children = []; }
  get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }
  fire(t, e = {}) { for (const f of this.listeners[t] || []) f({ preventDefault() {}, ...e }); }
  all(pred, out = []) { if (pred(this)) out.push(this); for (const c of this.children) c.all?.(pred, out); return out; }
}
const textNode = (t) => ({ textContent: t, all: () => [] });

function page(embed, answers) {
  const body = new El('body');
  const sent = [];
  const document = { readyState: 'complete', body, createElement: (t) => new El(t), createTextNode: textNode, querySelector: () => null, querySelectorAll: () => [] };
  const fetch = async (url, o = {}) => {
    const b = o.body ? JSON.parse(o.body) : null;
    sent.push({ url, method: o.method || 'GET', body: b });
    const path = url.replace(/^.*\/ida-demo/, '');
    const data = path === '/challenge' ? { challenge: null }
      : path === '/visits' ? { visitId: crypto.randomUUID(), business: null, samples: [], siteSamples: [{ id: 'ia-book', text: 'How do I book a free call?' }], lines: { kept: 'k' }, caps: { questionsPerVisit: 12 } }
      : path === '/ask' ? answers.shift() : {};
    return { status: 200, json: async () => ({ data }) };
  };
  const ctx = vm.createContext({ window: {}, addEventListener() {}, document, fetch, location: { href: 'https://getida.ai/', origin: 'https://getida.ai' }, sessionStorage: { getItem() { throw new Error('off'); }, setItem() { throw new Error('off'); } }, setTimeout, URL, JSON, Promise });
  vm.runInContext(embed.replace(/^<script>/, '').replace(/<\/script>$/, ''), ctx);
  const find = (pred) => body.all(pred);
  return { body, sent, find };
}
const ticks = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

test('the bubble sends its site key with every POST to the demo API (visits and ask here; events and speak use the same post()), and draws the site\'s greeting', async () => {
  const p = page(siteEmbed(API), [{ answer: 'Every plan starts free.', node: 'ida', links: [{ label: 'Book a call', href: CTA.href }], questionsLeft: 11 }]);
  const [bub] = p.find((e) => e.className === 'bub');
  bub.fire('click');
  await ticks();
  const [input] = p.find((e) => e.tag === 'input');
  input.value = 'How much is a website?';
  p.find((e) => e.tag === 'form')[0].fire('submit');
  await ticks();
  const posts = p.sent.filter((s) => s.method === 'POST');
  assert.deepEqual(posts.map((s) => s.url.replace(API, '')), ['/visits', '/ask']);
  for (const s of posts) assert.equal(s.body.site, 'getida.ai', s.url);
  assert.equal(posts[1].body.question, 'How much is a website?');
  const words = p.body.textContent;
  assert.ok(words.includes(GREETING), 'the site\'s own greeting');
  assert.ok(!words.includes('Ask me what IDA costs'), 'not getida.ai\'s greeting');
  assert.ok(words.includes('How do I book a free call?'), 'the site\'s own question chips');
  assert.equal(input.placeholder, 'Ask IDA a question');
  // The answer's next step (the site's Book a call) is drawn as a link.
  const book = p.find((e) => e.tag === 'a' && e.href === CTA.href);
  assert.ok(book.length >= 2, 'Book a call under the greeting and under the answer');
  // Under the box: Powered by IDA AI, never a countdown (Brandon 15 Nov 2026: not friendly).
  assert.ok(words.includes('Powered by IDA AI'));
  assert.doesNotMatch(words, /questions? left|used up|all for this visit/i, 'no countdown line');
});

test('with no site (the plain embed), the calls carry no site key and the greeting is unchanged', async () => {
  const p = page(askIdaEmbed({ api: API }), [{ answer: 'x', node: 'ida' }]);
  p.find((e) => e.className === 'bub')[0].fire('click');
  await ticks();
  const posts = p.sent.filter((s) => s.method === 'POST');
  assert.equal(posts[0].body.site, undefined);
  assert.ok(p.body.textContent.includes("Hi, I'm IDA. Ask me what IDA costs, what each product does"));
});

test('the getida.ai embeds send getida.ai: the dev seed, the paste-in script and the launch script', () => {
  for (const f of ['scripts/dev/getida-site/seed-getida-site.mjs', 'scripts/dev/getida-site/ask-ida-embed.mjs', 'scripts/getida-site/launch-getida-site.mjs']) {
    const src = fs.readFileSync(f, 'utf8');
    const calls = [...src.matchAll(/askIdaEmbed\(\{[^\n]*\}\)/g)].map((m) => m[0]);
    assert.ok(calls.length >= 1, f);
    for (const c of calls) assert.match(c, /site: 'getida\.ai'/, `${f}: ${c}`);
  }
  assert.match(askIdaEmbed({ api: API, site: 'getida.ai' }), /"site":"getida\.ai"\}\);<\/script>$/);
});

test('the site key and greeting are checked: only the allowlist, plain words', () => {
  assert.deepEqual(SITES, ['getida.ai']);
  assert.throws(() => askIdaEmbed({ api: API, site: 'intelligentanalyticsdm.com' }), /site/, 'IA runs the business website chat since 16 Nov 2026');
  assert.throws(() => askIdaEmbed({ api: API, site: 'evil.example' }), /site/);
  assert.throws(() => askIdaEmbed({ api: API, greeting: '<img src=x onerror=alert(1)>' }), /greeting/);
  assert.throws(() => askIdaEmbed({ api: API, greeting: 'x'.repeat(141) }), /greeting/);
});

/* ── IDA AI's mark ────────────────────────────────────────────────────── */

test('IDA AI\'s mark is a picture from the demo API in the launcher (26 px), the header (28 px) and each answer row (20 px)', async () => {
  const p = page(siteEmbed(API), [{ answer: 'x', node: 'ida' }]);
  const marks = () => p.find((e) => e.tag === 'img' && e.className === 'mk');
  const launcher = p.find((e) => e.className === 'bub')[0].children.find((c) => c.tag === 'img');
  const header = p.find((e) => e.className === 'ph')[0].children.find((c) => c.tag === 'img');
  assert.deepEqual([launcher.src, launcher.width, launcher.height, launcher.alt], [`${API}/mark.svg`, 26, 26, '']);
  assert.deepEqual([header.src, header.width, header.alt], [`${API}/mark.svg`, 28, '']);
  p.find((e) => e.className === 'bub')[0].fire('click');
  await ticks();
  const row = p.find((e) => e.className === 'ida')[0].children[0];
  assert.deepEqual([row.tag, row.src, row.width], ['img', `${API}/mark.svg`, 20]);
  assert.ok(marks().length >= 3);
  assert.equal(p.find((e) => /\borb\b/.test(e.className)).length, 0, 'no gradient dot while the mark loads');
});

test('if the mark does not load, the old gradient dot is drawn in its place, so the bubble never breaks', () => {
  const p = page(siteEmbed(API), []);
  const bub = p.find((e) => e.className === 'bub')[0];
  const img = bub.children.find((c) => c.tag === 'img');
  img.onerror();
  assert.equal(bub.children[0].tag, 'span');
  assert.equal(bub.children[0].className, 'orb');
  const head = p.find((e) => e.className === 'ph')[0];
  head.children.find((c) => c.tag === 'img').onerror();
  assert.equal(head.children[0].className, 'orb s');
});

// sha256 of lib/askIda/ida-mark-icon.svg (line endings as LF). LUMEN serves a byte-identical copy at
// /api/v1/ida-demo/mark.svg (src/services/ida/demo/ida-mark.svg) and pins the same hash in
// test/ida-demo-sites.test.mjs: a new mark changes both, or one test fails.
const MARK_SHA256 = '15f36782cc990b36bbc4dd987abbdd9c042562a1447f9bb74107ac7096c1ac3c';

test('the mark LUMEN serves is the approved small icon (scripts/getida-site/ida-orb-v2.mjs), the nodes mark, not the flat lockup', () => {
  const svg = fs.readFileSync('lib/askIda/ida-mark-icon.svg', 'utf8').replace(/\r\n/g, '\n');
  assert.equal(crypto.createHash('sha256').update(svg).digest('hex'), MARK_SHA256);
  assert.match(svg, /viewBox="0 0 32 32"/);
  assert.equal(svg.length, 4682, 'too big for the code box: it is served, not inlined');
  assert.ok(!bubbleCode().includes('i-core'), 'the icon is not inlined');
});

/* ── the code box and the minifier ────────────────────────────────────── */

test('the getida.ai embed fits the 20,000-character box with room to spare', () => {
  const ida = askIdaEmbed({ api: ASK_IDA_PUBLIC_API, site: 'getida.ai', presence: '/presence/' });
  assert.ok(ida.length <= MAX_BODY_CODE - 500, `getida.ai ${ida.length}`);
});

test('squeeze: spaces next to punctuation go, outside strings only; string literals (screen words, CSS, addresses) are untouched', () => {
  assert.equal(squeeze("if (a === b) { x = f(1, 2); }"), 'if(a===b){x=f(1,2);}');
  assert.equal(squeeze("var s = 'a = b, ( c )' + \"d { e }\";"), "var s='a = b, ( c )' + \"d { e }\";");
  assert.equal(squeeze("a + +b - -c"), 'a + +b - -c', 'never joins + + or - -');
  assert.equal(squeeze("x = 'it\\'s = ok';"), "x='it\\'s = ok';");
  assert.equal(squeeze("a\nb = 1"), 'a\nb=1', 'line breaks stay (automatic semicolons)');
  const raw = fs.readFileSync('lib/askIda/ask-ida.browser.js', 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('//')).join('\n');
  const lits = (t) => [...t.matchAll(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g)].map((m) => m[0]);
  assert.deepEqual(lits(bubbleCode()), lits(raw), 'every string literal of the bubble is in the embed exactly as written');
  new vm.Script(`(function (C) {${bubbleCode()}})`);
});

test('the IA site carries no Ask IDA bubble any more (Ask your business Phase 2, 16 Nov 2026): its setup and its dev seed write no code before </body>; getida.ai keeps the public API', () => {
  const setup = fs.readFileSync('scripts/ia-site-cutover/setup-ia-site-prod.mjs', 'utf8');
  assert.doesNotMatch(setup, /askIda|iaAskIdaBody|demo-api\.getida\.ai/);
  assert.match(setup, /const BODY = '';/);
  assert.match(setup, /bodyHtml: BODY \}/);
  const seed = fs.readFileSync('scripts/dev/ia-site/seed-ia-site.mjs', 'utf8');
  assert.doesNotMatch(seed, /askIda|iaAskIdaBody/);
  assert.match(seed, /const BODY_HTML = '';/);
  assert.equal(fs.existsSync('scripts/dev/ia-site/askIda.mjs'), false, 'replace means delete');
  const launch = fs.readFileSync('scripts/getida-site/launch-getida-site.mjs', 'utf8');
  assert.equal(launch.match(/export const ASK_IDA_DEFAULT = '([^']+)'/)[1], ASK_IDA_PUBLIC_API);
});
