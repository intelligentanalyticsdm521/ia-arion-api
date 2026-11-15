// The Ask IDA bubble as a Website Studio site-wide part (lib/askIda/askIdaWidget.js):
// it fits the "code before </body>" box, parses, calls only the demo API it is given, keeps Talk to
// IDA hidden unless switched on, carries the visit into every Start free link, and its screen
// words follow the rules (no em dashes, never tenant or credits, IDA without dots).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { askIdaEmbed, bubbleCode, squeeze, MAX_BODY_CODE } from '../lib/askIda/askIdaWidget.js';
import { injectTracking, normalizeTracking } from '../lib/sitePublish/transforms.js';

const API = 'https://lumen.example.test/api/v1/ida-demo';
/** The embed holds this code (written readable here; the embed is squeezed the same way). */
const has = (snippet) => bubbleCode().includes(squeeze(snippet));
const DASHES = new RegExp('[' + String.fromCharCode(0x2014) + String.fromCharCode(0x2013) + ']');

test('the embed fits the Tracking & scripts body box, parses as one script, and has no closing script or body tag inside', () => {
  const code = askIdaEmbed({ api: API });
  assert.ok(code.length <= MAX_BODY_CODE, `${code.length} characters`);
  assert.equal(normalizeTracking({ bodyHtml: code }).bodyHtml, code, 'the publish accepts it');
  assert.match(code, /^<script>/);
  assert.match(code, /<\/script>$/);
  assert.equal(code.match(/<\/script/gi).length, 1);
  assert.doesNotMatch(code, /<\/body/i);
  new vm.Script(code.replace(/^<script>/, '').replace(/<\/script>$/, ''));
});

test('the publish puts the bubble on a page, before the end of the body', () => {
  const page = '<!doctype html><html><head></head><body><main>Pricing</main></body></html>';
  const out = injectTracking(page, normalizeTracking({ bodyHtml: askIdaEmbed({ api: API }) }));
  assert.ok(out.indexOf('Ask IDA') > out.indexOf('<main>'));
  assert.ok(out.indexOf('Ask IDA') < out.lastIndexOf('</body>'));
});

test('settings: an https demo API (http only for a local address), ending in /ida-demo; Talk to IDA is off unless switched on', () => {
  assert.throws(() => askIdaEmbed({ api: 'http://lumen.example.test/api/v1/ida-demo' }), /https/);
  assert.throws(() => askIdaEmbed({ api: 'https://lumen.example.test/api/v1/other' }), /ida-demo/);
  assert.throws(() => askIdaEmbed({}), /https/);
  assert.match(askIdaEmbed({ api: 'http://localhost:4111/api/v1/ida-demo/' }), /"api":"http:\/\/localhost:4111\/api\/v1\/ida-demo","voice":false/);
  assert.match(askIdaEmbed({ api: API }), /"voice":false/);
  assert.match(askIdaEmbed({ api: API, voice: true }), /"voice":true/);
  assert.match(askIdaEmbed({ api: API, voice: 'yes' }), /"voice":false/, 'only a real true switches Talk on');
  assert.ok(has("if (C.voice) {segT = el('button', '', 'Text')"), 'the Text / Talk switch is drawn only when voice is on');
  assert.ok(has("S.mode = C.voice && m === 'talk' ? 'talk' : 'text';"), 'MUTATION guard: a stored talk mode cannot turn the mic on when voice is off');
});

test('the bubble calls only the demo API: challenge, visits, ask, events, speak, and its mark picture', () => {
  const code = bubbleCode();
  const calls = new Set([...code.matchAll(/(?:post\('|API \+ ')(\/[a-z]+)/g)].map((m) => m[1]));
  assert.deepEqual([...calls].sort(), ['/ask', '/challenge', '/events', '/mark', '/speak', '/visits']);
  assert.doesNotMatch(code, /fetch\('http/);
});

test('attribution: Start free links on the page carry ?demo=<visit>, and clicks send start_free_clicked; demo cards send demo_opened', () => {
  const code = bubbleCode();
  assert.ok(has("u.searchParams.set('demo', S.visit.visitId)"));
  assert.match(code, /event\('start_free_clicked'\)/);
  assert.ok(has("event('demo_opened', d.id)"));
});

test('the look is State A: bottom right, Midnight pill with the orb, Ultraviolet question bubbles, the whole screen on a phone', () => {
  const code = bubbleCode();
  assert.match(code, /\.w\{position:fixed;right:20px;bottom:20px/);
  assert.match(code, /\.bub\{[^}]*background:#0F1630/);
  assert.match(code, /\.me\{[^}]*background:#8B3DFF;color:#fff;border-radius:14px 14px 4px 14px/);
  assert.match(code, /\.ai\{[^}]*border-radius:14px 14px 14px 4px/);
  // The whole screen on a phone, below the top a site keeps clear (top, 0 unless set: the IA site's header, 15 Nov 2026).
  assert.match(code, /@media \(max-width:560px\)\{[^']*\.w\.open \.pop\{position:fixed;inset:var\(--top,0px\) 0 0/);
  assert.match(code, /'\.pop\{width:380px;height:min\(600px,calc\(100vh - 100px - var\(--top,0px\)\)\)/);
});

test('screen words: no em or en dashes, never tenant or credits, IDA without dots', () => {
  const code = bubbleCode();
  const words = [...code.matchAll(/'([^'\n]{3,})'/g)].map((m) => m[1]).concat([...code.matchAll(/"([^"\n]{3,})"/g)].map((m) => m[1]));
  for (const w of words) {
    assert.doesNotMatch(w, DASHES, w);
    assert.doesNotMatch(w, /\btenant|\bcredits?\b|I\.D\.A\./i, w);
  }
  assert.match(code, /'Ask IDA'/);
});

test('a visitor never sees a raw browser error such as "Failed to fetch" (clicked on the IA dev site, 15 Nov 2026)', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../lib/askIda/ask-ida.browser.js', import.meta.url), 'utf8');
  assert.match(src, /function said\(e\) \{ return e && e\.shown \? e\.message : 'IDA could not connect just now\. Please try again in a moment\.'; \}/);
  assert.doesNotMatch(src, /answer: \(e && e\.message\)/, 'no error message drawn as it is');
});

test('the bubble steps aside while the site\'s full-screen phone menu is open (it covered Book a call, 15 Nov 2026)', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../lib/askIda/ask-ida.browser.js', import.meta.url), 'utf8');
  assert.match(src, /'body:has\(\.ds-nav\.ds-open\) #ida-ask\{display:none\}'/);
});
