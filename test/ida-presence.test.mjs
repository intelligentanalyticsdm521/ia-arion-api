// test/ida-presence.test.mjs: IDA Presence (talk to IDA, full page) and the private getida.ai preview
// for Brandon's demo (by 22 Nov 2026). lib/askIda/presencePage.js, presence.browser.js, the bubble's
// "Talk to IDA" link (askIdaWidget presence option) and scripts/getida-site/preview-getida-site.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { presencePage, presenceCode, orbSvg, checkApi } from '../lib/askIda/presencePage.js';
import { askIdaEmbed } from '../lib/askIda/askIdaWidget.js';
import { problems, previewFiles, privacyChecks, findSubdomain, readArgs, PRESENCE_PATH, DEFAULTS } from '../scripts/getida-site/preview-getida-site.mjs';

const UAT = 'https://demo-api.getida.ai/api/v1/ida-demo';
const visibleText = (html) => html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<svg[\s\S]*?<\/svg>/gi, '').replace(/<[^>]+>/g, ' ');

test('the Presence page is the approved prototype: Talk to IDA, the demo business box, the orb with all seven nodes, the caption, the mic, the legal line', () => {
  const html = presencePage({ api: UAT });
  for (const id of ['core', 'arion', 'spark', 'oliver', 'stella', 'forge', 'argus']) assert.match(orbSvg(), new RegExp(`<g id="${id}" class="node"`), id);
  assert.match(html, /<h1 id="h">Talk to IDA\.<\/h1>/);
  assert.match(html, /IDA Presence &middot; Live demo/);
  assert.match(html, /id="bizName"/);
  assert.match(html, /id="capTxt"/);
  assert.match(html, /id="mic"[^>]*aria-label="Tap to talk to IDA"/);
  assert.match(html, /Voices you hear are AI-generated\. The demo cannot send, post or charge anything\./);
  assert.match(html, /This is a demo business\.<\/b> Want IDA on yours\?/);
});

test('the Presence page is noindex by default, talks only to the address given, and its code cannot break out of its script', () => {
  const html = presencePage({ api: UAT });
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.ok(html.includes(`"api":"${UAT}"`));
  assert.doesNotMatch(presenceCode(), /<\/script/i);
  assert.equal((html.match(/<\/script>/g) || []).length, 1);
  assert.doesNotThrow(() => new Function('C', presenceCode()));
  assert.throws(() => checkApi('http://demo-api.getida.ai/api/v1/ida-demo'), /https/);
  assert.throws(() => checkApi('https://demo-api.getida.ai/api/v1/other'), /ida-demo/);
  assert.throws(() => presencePage({ api: UAT, portal: 'http://x.example' }), /Portal/);
  assert.equal(checkApi('http://localhost:4111/api/v1/ida-demo/'), 'http://localhost:4111/api/v1/ida-demo');
});

test('on-screen words: no em dashes, never "tenant", "credits" or "JARVIS", American spelling', () => {
  const html = presencePage({ api: UAT });
  const shown = visibleText(html) + ' ' + presenceCode().match(/'[^'\n]*'/g).join(' ');
  assert.doesNotMatch(shown, /—/);
  assert.doesNotMatch(shown, /\btenants?\b|\bcredits?\b|jarvis/i);
  assert.doesNotMatch(shown, /\b(colour|behaviour|organis|recognis)/i);
});

test('the voice: the IDA voice (audio) drives the orb by its loudness; the browser voice when there is no key; text with captions otherwise; the spoken cap and the hand-off are honored', () => {
  const code = presenceCode();
  assert.match(code, /d\.engine === 'audio'/);
  assert.match(code, /createAnalyser/);
  assert.match(code, /d\.engine === 'browser' && window\.speechSynthesis/);
  assert.match(code, /d\.speechText/);
  assert.match(code, /d\.refused === 'voice_cap'/);
  assert.match(code, /part: part/);
  assert.match(code, /'handoff'/);
  assert.match(code, /showOnly\(/);
  // Nothing plays before a tap: no speaking at load, the mic only on its button.
  assert.doesNotMatch(code.split('function build()')[1], /speak\(|sayPart\(|listen\(\)/);
});

test('the bubble gets "Talk to IDA" only when a Presence page is given, and only as a path on the same site', () => {
  const plain = askIdaEmbed({ api: UAT });
  assert.doesNotMatch(plain, /"presence"/);
  const withP = askIdaEmbed({ api: UAT, presence: '/presence/' });
  assert.match(withP, /"presence":"\/presence\/"/);
  assert.match(withP, /Talk to IDA/);
  assert.throws(() => askIdaEmbed({ api: UAT, presence: 'https://elsewhere.example/' }), /path on this site/);
  assert.throws(() => askIdaEmbed({ api: UAT, presence: '/x"><script>' }), /path on this site/);
  assert.ok(withP.length <= 20_000);
});

test('the preview refuses production and the public address', () => {
  const ok = readArgs([]);
  assert.equal(ok.host, 'preview.getida.ai');
  assert.equal(ok.askIdaApi, UAT);
  assert.deepEqual(problems(ok), []);
  assert.ok(problems({ ...ok, askIdaApi: 'https://app-lumen-api-prod.azurewebsites.net/api/v1/ida-demo' }).length);
  assert.ok(problems({ ...ok, askIdaApi: 'https://lumen-api.intelligentanalyticsdm.com/api/v1/ida-demo' }).length);
  assert.ok(problems({ ...ok, host: 'getida.ai' }).length);
  assert.ok(problems({ ...ok, host: 'www.getida.ai' }).length);
  assert.deepEqual(problems({ ...ok, askIdaApi: 'https://app-lumen-api-uat.azurewebsites.net/api/v1/ida-demo' }), []);
  assert.equal(DEFAULTS.portal, 'https://uat-portal.getida.ai');
});

const page = (title) => Buffer.from(`<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`);
const compiled = () => new Map([
  ['index.html', page('Home')], ['pricing/index.html', page('Pricing')], ['404/index.html', page('Not found')],
  ['sitemap.xml', Buffer.from('<urlset/>')], ['robots.txt', Buffer.from('User-agent: *\nAllow: /\nSitemap: https://preview.getida.ai/sitemap.xml\n')],
  ['assets/p-1.css', Buffer.from('body{}')],
]);

test('the preview is kept out of search engines four ways, with Ask IDA on every page and IDA Presence on its own page', () => {
  const out = previewFiles(compiled(), { headHtml: '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora">', askIdaApi: UAT, portal: 'https://uat-portal.getida.ai' });
  assert.deepEqual(privacyChecks(out), []);
  assert.equal(out.has('sitemap.xml'), false);
  assert.equal(out.get('robots.txt').toString(), 'User-agent: *\nDisallow: /\n');
  assert.match(out.get('.htaccess').toString(), /X-Robots-Tag "noindex, nofollow"/);
  for (const p of ['index.html', 'pricing/index.html', '404.html', PRESENCE_PATH]) {
    const html = out.get(p).toString();
    // (404.html carries the publisher's own noindex too: withNotFoundPage, then forStaging.)
    assert.ok((html.match(/<meta name="robots" content="noindex/g) || []).length >= 1, p);
    if (p !== '404.html') assert.equal((html.match(/<meta name="robots"/g) || []).length, 1, p);
  }
  for (const p of ['index.html', 'pricing/index.html']) {
    const html = out.get(p).toString();
    assert.match(html, /\/\* Ask IDA \*\//, p);
    assert.match(html, /"presence":"\/presence\/"/, p);
    assert.match(html, /family=Sora/, p);
  }
  const presence = out.get(PRESENCE_PATH).toString();
  assert.doesNotMatch(presence, /\/\* Ask IDA \*\//);
  assert.match(presence, /\/\* IDA Presence \*\//);
  assert.match(presence, /"portal":"https:\/\/uat-portal\.getida\.ai"/);
});

test('MUTATION: the privacy checks catch a page without noindex, a sitemap, an open robots.txt and a missing header', () => {
  const good = previewFiles(compiled(), { askIdaApi: UAT, portal: 'https://uat-portal.getida.ai' });
  const m1 = new Map(good); m1.set('about/index.html', page('About'));
  assert.deepEqual(privacyChecks(m1), ['about/index.html has no noindex']);
  const m2 = new Map(good); m2.set('sitemap.xml', Buffer.from('<urlset/>'));
  assert.deepEqual(privacyChecks(m2), ['sitemap.xml is in the files']);
  const m3 = new Map(good); m3.set('robots.txt', Buffer.from('User-agent: *\nAllow: /\n'));
  assert.deepEqual(privacyChecks(m3), ['robots.txt does not disallow everything']);
  const m4 = new Map(good); m4.set('.htaccess', Buffer.from('Options -Indexes\n'));
  assert.deepEqual(privacyChecks(m4), ['.htaccess has no X-Robots-Tag noindex']);
  const m5 = new Map(good); m5.delete(PRESENCE_PATH);
  assert.deepEqual(privacyChecks(m5), ['no IDA Presence page']);
});

test('the subdomain call: a parent that is not a website on the hosting is reported, never guessed', async () => {
  const calls = [];
  const missing = await findSubdomain('preview.getida.ai', 'u1', async (m, p) => { calls.push([m, p]); return { status: 404, json: null, text: '' }; });
  assert.deepEqual(calls, [['GET', '/api/hosting/v1/accounts/u1/websites/getida.ai/subdomains']]);
  assert.equal(missing.parentMissing, true);
  const there = await findSubdomain('preview.getida.ai', 'u1', async () => ({ status: 200, json: [{ domain: 'preview.getida.ai', root_directory: '/home/u1/domains/getida.ai/public_html/preview' }] }));
  assert.equal(there.row.root_directory, '/home/u1/domains/getida.ai/public_html/preview');
  const none = await findSubdomain('preview.getida.ai', 'u1', async () => ({ status: 200, json: [] }));
  assert.equal(none.row, null);
});

test('the design accepts the UAT Portal for the private preview and still refuses any other address', () => {
  const src = fs.readFileSync(new URL('../scripts/dev/getida-site/design.mjs', import.meta.url), 'utf8');
  const re = new RegExp(src.match(/if \(!(\/\^https:.*?\$\/)\.test\(PORTAL\)\)/)[1].slice(1, -1));
  for (const ok of ['https://app.getida.ai', 'https://uat-app.getida.ai', 'https://portal.getida.ai', 'https://uat-portal.getida.ai', 'https://portal.intelligentanalyticsdm.com']) assert.ok(re.test(ok), ok);
  for (const bad of ['https://evil.example', 'http://uat-portal.getida.ai', 'https://uat-portal.getida.ai.evil.example']) assert.ok(!re.test(bad), bad);
});

test("IDA's own marks wear IDA's colors (Ultraviolet / Aqua glow), never a product's: the IDA question tag and the caption label (Brandon, 13 Nov 2026: \"IDA in the panel is FORGE green\")", () => {
  const code = presenceCode();
  const ida = code.match(/ida: \{ svg: 'core', name: 'IDA', color: '(#[0-9A-F]{6})', text: '(#[0-9A-F]{6})'/i);
  assert.ok(ida, 'the IDA node is defined');
  assert.equal(ida[1].toUpperCase(), '#8B3DFF', 'IDA is Ultraviolet');
  const products = [...code.matchAll(/(arion|spark|oliver|stella|forge|argus): \{ svg: '\w+', name: '\w+', color: '(#[0-9A-F]{6})', text: '(#[0-9A-F]{6})'/gi)].flatMap((m) => [m[2].toUpperCase(), m[3].toUpperCase()]);
  assert.equal(products.length, 12);
  assert.ok(!products.includes(ida[1].toUpperCase()) && !products.includes(ida[2].toUpperCase()));
  // The question tags: every tag takes its node's color, IDA's included (no special Aqua for IDA).
  assert.match(code, /tag\.style\.setProperty\('--c', NODES\[node\]\.color\);/);
  assert.doesNotMatch(code, /node === 'ida' \? '#22C3D6'/, 'MUTATION guard: the old Aqua tag for IDA');
  // The caption label says IDA in IDA's purple until someone else speaks.
  const html = presencePage({ api: UAT });
  const capRule = html.match(/\.cap b\{[^}]*\}/)[0];
  assert.match(capRule, /color:#B48CFF/i);
  for (const c of ['#27AE7A', '#3CCB92', '#22C3D6', 'var(--aqua)']) assert.ok(!capRule.includes(c), c);
});

test("the browser voices by gender (Brandon, 13 Nov 2026: \"OLIVER is supposed to be a male voice\"): female IDA, ARION, STELLA; male SPARK, OLIVER, FORGE, ARGUS; each its own slot", () => {
  const code = presenceCode();
  const m = code.match(/var NODE_GENDER = (\{[^}]+\});/);
  assert.ok(m, 'the gender table is in the page code');
  const table = Function(`return ${m[1]};`)();
  for (const n of ['ida', 'arion', 'stella']) assert.equal(table[n][0], 'f', n);
  for (const n of ['spark', 'oliver', 'forge', 'argus']) assert.equal(table[n][0], 'm', n);
  const slots = Object.values(table).map((g) => g.join(':'));
  assert.equal(new Set(slots).size, slots.length, 'no two nodes share a voice slot');
});

test('personalities: IDA Presence asks and speaks with surface "presence" (the approved voices); the Ask IDA bubble never does (plain answers)', () => {
  const code = presenceCode();
  assert.match(code, /var SURFACE = 'presence';/);
  assert.match(code, /post\('\/ask', body\)/);
  assert.match(code, /var body = \{ visitId: v\.visitId, inputMode: o\.voice \? 'voice' : 'typed', surface: SURFACE \};/, 'every question from Presence carries the surface');
  assert.match(code, /post\('\/speak', \{ visitId: visit\.visitId, turnId: turnId, part: part, surface: SURFACE \}\)/, 'the hand-off and the answer are said in the Presence voices');
  // MUTATION guard: the bubble (Ask IDA: question and answer, no personality) sends no surface at all.
  const bubble = fs.readFileSync(new URL('../lib/askIda/ask-ida.browser.js', import.meta.url), 'utf8');
  assert.doesNotMatch(bubble, /surface/);
  assert.doesNotMatch(code, /I did not catch that/, 'IDA says it in her own voice');
  assert.match(code, /Didn't catch that\. Tap the mic and try again, or type it\./);
});
