// test/ia-site-ask-ida.test.mjs: the Ask IDA chat bubble on the Intelligent Analytics site (Brandon,
// 15 Nov 2026: "for the Intelligent Analytics I completely forgot we need Ask IDA chat on there too"),
// scripts/dev/ia-site/askIda.mjs on top of lib/askIda/askIdaWidget.js. Pure: no database, no browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { iaAskIdaBody, ASK_IDA_DEV_API, ASK_IDA_TOP, ASK_IDA_CTA } from '../scripts/dev/ia-site/askIda.mjs';
import { BOOK, buildSite } from '../scripts/dev/ia-site/design.mjs';
import { askIdaEmbed, bubbleCode, squeeze, MAX_BODY_CODE } from '../lib/askIda/askIdaWidget.js';
import { injectTracking, normalizeTracking } from '../lib/sitePublish/transforms.js';

const has = (snippet) => bubbleCode().includes(squeeze(snippet));
const configOf = (code) => JSON.parse(code.match(/\}\)\((\{.*\})\);<\/script>$/)[1]);

test('the IA site carries the same Ask IDA bubble as getida.ai, inside the body code box, on every page', () => {
  const code = iaAskIdaBody();
  assert.ok(code.length <= MAX_BODY_CODE, `${code.length} characters`);
  assert.equal(normalizeTracking({ bodyHtml: code }).bodyHtml, code, 'the publish accepts it');
  // The very same bubble code (IDA AI look, bottom right), less the one line of getida.ai's Aqua ring (IA's effects are the quiet set).
  const ring = /'@media \(prefers-reduced-motion:no-preference\)\{\.bub::before[^']*@keyframes rg[^']*',/;
  assert.ok(ring.test(bubbleCode()), 'the ring line is in the shared code');
  assert.ok(code.includes(bubbleCode().replace(ring, '')), 'the very same bubble code, less the ring line');
  new vm.Script(code.replace(/^<script>/, '').replace(/<\/script>$/, ''));
  const page = injectTracking('<!doctype html><html><head></head><body><main>Home</main></body></html>', normalizeTracking({ bodyHtml: code }));
  assert.ok(page.indexOf('Ask IDA') > page.indexOf('<main>') && page.indexOf('Ask IDA') < page.lastIndexOf('</body>'));
});

test('it answers from the same LUMEN demo API (dev by default), as this site: its key and its greeting, nothing else', () => {
  const c = configOf(iaAskIdaBody());
  assert.equal(ASK_IDA_DEV_API, 'http://localhost:4011/api/v1/ida-demo');
  assert.equal(c.api, ASK_IDA_DEV_API);
  assert.deepEqual(Object.keys(c).sort(), ['api', 'cta', 'greeting', 'site', 'top', 'voice']);
  assert.doesNotMatch(iaAskIdaBody(ASK_IDA_DEV_API), /animation:rg|@keyframes rg/, 'no Aqua ring on the IA site (its effects are the quiet set)');
  assert.equal(c.site, 'intelligentanalyticsdm.com', 'LUMEN answers for this site (services/ida/demo/sites.js)');
  assert.equal(c.greeting, "Hi, I'm IDA. Ask me about Intelligent Analytics' services or booking a discovery call.");
  assert.equal(c.voice, false, 'Talk to IDA stays off');
  assert.equal(configOf(iaAskIdaBody('https://demo-api.getida.ai/api/v1/ida-demo')).api, 'https://demo-api.getida.ai/api/v1/ida-demo');
});

test('Book a call stands in for Start free, the same address as the header button', () => {
  const c = configOf(iaAskIdaBody());
  assert.deepEqual(c.cta, { label: 'Book a call', href: BOOK });
  assert.equal(ASK_IDA_CTA.href, 'https://book.getida.ai/intelligent-analytics/');
  const header = JSON.stringify(buildSite({ logo: { src: 'data:image/svg+xml;base64,AA==' }, logoWhite: { src: 'data:image/svg+xml;base64,AA==' } }).header);
  assert.match(header, /"label":"Book a call","link":\{"href":"https:\/\/book\.getida\.ai\/intelligent-analytics\/"\}/);
  assert.ok(has('function startFreeBtn(primary) {if (C.cta) return linkBtn(C.cta.label, C.cta.href, primary);'), 'every Start free in the chat becomes the site\'s own step');
  assert.ok(has("if (C.cta) { var cb = el('div', 'allow'); cb.appendChild(startFreeBtn(true)); card.appendChild(cb); }"), 'and it sits under the greeting');
});

test('the open chat never covers the header and its Book a call: the top stays clear, on a phone too', () => {
  assert.equal(configOf(iaAskIdaBody()).top, ASK_IDA_TOP);
  assert.ok(ASK_IDA_TOP >= 72, 'taller than the header (14 + about 40 + 14 px)');
  const code = bubbleCode();
  assert.match(code, /\.w\{position:fixed;right:20px;bottom:20px/, 'closed: bottom right');
  assert.match(code, /\.pop\{width:380px;height:min\(600px,calc\(100vh - 100px - var\(--top,0px\)\)\)/, 'open: its height leaves the top clear');
  assert.match(code, /\.w\.open \.pop\{position:fixed;inset:var\(--top,0px\) 0 0;/, 'a phone: the full screen below the header');
  assert.ok(has("if (C.top) wrap.style.setProperty('--top', C.top + 'px');"));
});

test('settings are checked: a whole number of px, plain words and an https address or a site path', () => {
  const api = ASK_IDA_DEV_API;
  assert.throws(() => askIdaEmbed({ api, top: -1 }), /top/);
  assert.throws(() => askIdaEmbed({ api, top: 12.5 }), /top/);
  assert.throws(() => askIdaEmbed({ api, cta: { label: 'Book', href: 'javascript:alert(1)' } }), /next step/);
  assert.throws(() => askIdaEmbed({ api, cta: { label: '<b>Book</b>', href: '/book/' } }), /next step/);
  assert.throws(() => askIdaEmbed({ api, cta: { label: 'Book', href: 'http://book.example/' } }), /next step/);
  assert.match(askIdaEmbed({ api, cta: { label: 'Book a call', href: '/book-a-call/' } }), /"cta":\{"label":"Book a call","href":"\/book-a-call\/"\}/);
  // getida.ai keeps exactly what it had: no top, no next step (Start free).
  assert.match(askIdaEmbed({ api }), /\}\)\(\{"api":"http:\/\/localhost:4011\/api\/v1\/ida-demo","voice":false\}\);<\/script>$/);
});

test('Start free links on getida.ai carry the visit again: the Portal is app.getida.ai since 13 Nov 2026', () => {
  const code = bubbleCode();
  const host = new RegExp(code.match(/if\(!\/(\^\(uat-\)\?\(portal\|app\)\\\.)\/\.test\(u\.hostname\)/)[1]);
  for (const ok of ['app.getida.ai', 'uat-app.getida.ai', 'portal.getida.ai', 'uat-portal.getida.ai', 'portal.intelligentanalyticsdm.com']) assert.ok(host.test(ok), ok);
  for (const no of ['getida.ai', 'book.getida.ai', 'evil-app.example', 'intelligentanalyticsdm.com']) assert.ok(!host.test(no), no);
  // With no visit, the bubble's own Start free is the page's Portal sign-up (.../pricing), never the site's /pricing/ page.
  assert.ok(has('var own = document.querySelector(\'a[href$="/pricing"]\');'));
});

test('the bubble words on the IA site follow its rules: no em dashes, never tenant, credits or add-on', () => {
  const code = iaAskIdaBody();
  assert.doesNotMatch(code, /—|–/);
  assert.doesNotMatch(code, /\btenant|\bcredits?\b|add-on/i);
});
