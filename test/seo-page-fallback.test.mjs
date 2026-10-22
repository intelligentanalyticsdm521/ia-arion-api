// test/seo-page-fallback.test.mjs - the fallback page reader (You.com Contents)
// for the SEO features that read other websites (Brandon, 22 Oct 2026): our
// reader first; the fallback only for a page ours could not read; at most 10
// addresses a request; the month's cap checked before every request; the cost
// row (purpose page_read) before the answer is used; never without the key or
// for a site switched off. A fake Contents API throughout: no live call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readContents, markdownToHtml, contentsUsd, contentsConfig, CONTENTS_ENDPOINT, CONTENTS_MAX_URLS } from '../lib/youContents.js';
import { fallbackRead, wantsFallback } from '../lib/seoPageFallback.js';
import { pageFromContents } from '../lib/seoMentions/pageRead.js';
import { runSeoMentionTick } from '../lib/seoMentions/runner.js';
import { runContentGap, sameSiteLinks } from '../lib/seoExtras/contentGap.js';
import { FEED_PURPOSES } from '../lib/serpFeed.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const SITE = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-10-22T12:00:00Z');
const KEY_ENV = { YOU_CONTENTS_API_KEY: 'test-key' };
const site = (o = {}) => ({ site_id: SITE, tenant_id: TENANT, domain: 'exampleplumbing.com', seo_addon_tier: 'authority', seo_feed_on: 1, seo_feed_month_cap_usd: null, ...o });

/** A fake Contents API: answers every address asked for with markdown, unless told otherwise. */
function contentsApi({ status = 200, md = (u) => `# Page\n\nExample Plumbing fixed our sink. Call (515) 555-0100.\n\n[Example Plumbing](https://exampleplumbing.com/) [Contact](mailto:owner@${new URL(u).hostname})` } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, headers: init.headers, body });
    if (url !== CONTENTS_ENDPOINT) return { ok: false, status: 404, json: async () => ({}) };
    if (status !== 200) return { ok: false, status, json: async () => ({ detail: 'Invalid API key' }) };
    return { ok: true, status: 200, json: async () => body.urls.map((u) => ({ url: u, title: `Title of ${u}`, markdown: md(u) })) };
  };
  return { calls, fetchImpl };
}

test('page_read is a cost purpose (migration 096)', () => {
  assert.ok(FEED_PURPOSES.includes('page_read'));
  assert.equal(contentsUsd(1), 0.001, '$1 per 1,000 pages');
  assert.equal(contentsUsd(10), 0.01);
  assert.equal(contentsConfig({}).ok, false);
});

test('readContents: without the key no call is made', async () => {
  const api = contentsApi();
  const got = await readContents(['https://a.com/'], { tenantId: TENANT, siteId: SITE }, { env: {}, fetchImpl: api.fetchImpl, recordCost: async () => 1 });
  assert.equal(got.ok, false);
  assert.equal(got.code, 'not_configured');
  assert.equal(api.calls.length, 0);
});

test('readContents: one POST with the key, the addresses and markdown; the cost row first; more than 10 refused', async () => {
  const api = contentsApi();
  const order = [];
  const rows = [];
  const got = await readContents(['https://a.com/x', 'https://b.com/y'], { tenantId: TENANT, siteId: SITE }, {
    env: KEY_ENV, fetchImpl: async (u, i) => { order.push('call'); return api.fetchImpl(u, i); },
    recordCost: async (row) => { order.push('cost'); rows.push(row); return 5; },
  });
  assert.equal(got.ok, true);
  assert.deepEqual(order, ['call', 'cost']);
  assert.equal(api.calls[0].headers['X-API-Key'], 'test-key');
  assert.deepEqual(api.calls[0].body.urls, ['https://a.com/x', 'https://b.com/y']);
  assert.deepEqual(api.calls[0].body.formats, ['markdown']);
  assert.deepEqual(rows[0], { tenantId: TENANT, siteId: SITE, provider: 'you.com', endpoint: '/v1/contents', purpose: 'page_read', units: 2, usd: 0.002, requestRef: null });
  assert.equal(got.pages.length, 2);
  assert.equal(got.costId, 5);
  const many = Array.from({ length: CONTENTS_MAX_URLS + 1 }, (_, i) => `https://s${i}.com/`);
  const big = await readContents(many, { tenantId: TENANT, siteId: SITE }, { env: KEY_ENV, fetchImpl: api.fetchImpl, recordCost: async () => 1 });
  assert.equal(big.code, 'bad_request');
  assert.equal(api.calls.length, 1, 'no call for 11 addresses');
});

test('readContents: a cost row that cannot be written means the pages are not used', async () => {
  const api = contentsApi();
  const got = await readContents(['https://a.com/'], { tenantId: TENANT, siteId: SITE }, { env: KEY_ENV, fetchImpl: api.fetchImpl, recordCost: async () => { throw new Error('db down'); } });
  assert.equal(got.ok, false);
  assert.equal(got.code, 'cost_not_recorded');
  assert.equal(got.pages, undefined);
});

test('readContents: a refused key is said plainly and costs nothing', async () => {
  const api = contentsApi({ status: 403 });
  const rows = [];
  const got = await readContents(['https://a.com/'], { tenantId: TENANT, siteId: SITE }, { env: KEY_ENV, fetchImpl: api.fetchImpl, recordCost: async (r) => { rows.push(r); return 1; } });
  assert.equal(got.code, 'refused');
  assert.match(got.message, /Invalid API key/);
  assert.equal(rows.length, 0);
});

test('wantsFallback: blocked, too slow or JavaScript-only yes; a page that is gone or a full page no', () => {
  assert.equal(wantsFallback({ ok: false, status: 403 }), true);
  assert.equal(wantsFallback({ ok: false, status: 429 }), true);
  assert.equal(wantsFallback({ ok: false, reason: 'no answer in time' }), true);
  assert.equal(wantsFallback({ ok: false, status: 404 }), false);
  assert.equal(wantsFallback({ ok: false, status: 410 }), false);
  assert.equal(wantsFallback({ ok: true, textChars: 40 }), true, 'a page with almost no words is JavaScript-only');
  assert.equal(wantsFallback({ ok: true, textChars: 5000 }), false);
});

test('markdown pages are analyzed like ours: the name, the link to us, the phone, the contact address', () => {
  const html = markdownToHtml('Hi <b>\n\n[Example Plumbing](https://exampleplumbing.com/services) and ![logo](https://x.com/l.png)\n\n[Write](mailto:me@list.com)', 'T');
  assert.match(html, /<a href="https:\/\/exampleplumbing\.com\/services">Example Plumbing<\/a>/);
  assert.match(html, /&lt;b&gt;/, 'markdown text is escaped');
  assert.doesNotMatch(html, /x\.com\/l\.png"/, 'a picture is not a link');
  const page = pageFromContents({ url: 'https://list.com/best', title: 'Best', markdown: 'Example Plumbing, (515) 555-0100.\n\n[site](https://www.exampleplumbing.com/)\n\n[Write](mailto:me@list.com)' },
    { brandName: 'Example Plumbing', domain: 'exampleplumbing.com', phone: '(515) 555-0100', competitors: [] });
  assert.equal(page.ok, true);
  assert.equal(page.via, 'fallback');
  assert.equal(page.namesUs, true);
  assert.equal(page.links.length, 1);
  assert.equal(page.hasOwnPhone, true);
  assert.equal(page.contactEmail, 'me@list.com');
});

test('fallbackRead: never for a site switched off or without the key; 10 a request; stops at the cap', async () => {
  const urls = Array.from({ length: 23 }, (_, i) => `https://p${i}.com/`);
  const off = contentsApi();
  const r0 = await fallbackRead({}, site({ seo_feed_on: 0 }), urls, { env: KEY_ENV, fetchImpl: off.fetchImpl, recordCost: async () => 1, monthCostUsd: async () => 0 });
  assert.equal(off.calls.length, 0);
  assert.equal(r0.counts.switchedOff, 23);
  const r1 = await fallbackRead({}, site(), urls, { env: {}, fetchImpl: off.fetchImpl, recordCost: async () => 1, monthCostUsd: async () => 0 });
  assert.equal(off.calls.length, 0);
  assert.equal(r1.counts.notConfigured, 23);

  const api = contentsApi();
  const rows = [];
  let month = 0;
  const r = await fallbackRead({}, site(), urls, { env: KEY_ENV, now: () => NOW, fetchImpl: api.fetchImpl, recordCost: async (row) => { rows.push(row); month += row.usd; return rows.length; }, monthCostUsd: async () => month });
  assert.deepEqual(api.calls.map((c) => c.body.urls.length), [10, 10, 3]);
  assert.deepEqual(rows.map((x) => x.units), [10, 10, 3]);
  assert.equal(r.counts.sent, 23);
  assert.equal(r.counts.read, 23);
  assert.equal(r.counts.usd, 0.023);
  assert.equal(r.pages.size, 23);

  const capped = contentsApi();
  const rc = await fallbackRead({}, site({ seo_feed_month_cap_usd: 0.015 }), urls, { env: KEY_ENV, now: () => NOW, fetchImpl: capped.fetchImpl, recordCost: async () => 1, monthCostUsd: async () => 0.006 });
  assert.equal(capped.calls.length, 0, '$0.006 spent + $0.010 would pass a $0.015 cap: nothing bought');
  assert.equal(rc.counts.skippedCap, 23);
  assert.match(rc.notes[0], /cap of \$0\.02|cap of \$0\.01/);
});

/** A pool that answers the month's bill. */
function costDb(monthUsd = 0) {
  const pool = { db: { monthUsd }, request() { const q = { input() { return q; }, async query(t) {
    if (/FROM arion\.seo_feed_cost/.test(t)) return { recordset: [{ usd: pool.db.monthUsd }] };
    return { recordset: [] };
  } }; return q; } };
  return pool;
}
function mentionStore(cited) {
  const s = { rows: [], finished: [], history: [], claims: [] };
  let n = 1;
  return Object.assign(s, {
    async installed() { return { switch: true, mention: true, history: true }; },
    async mentionSites() { return [site()]; },
    async lastDays() { return new Map([['own', '2026-10-21'], ['gap', '2026-10-21']]); },
    async claimCheck(_p, a) { s.claims.push(a); return n++; },
    async dropCheck() {}, async finishCheck(_p, id, f) { s.finished.push({ id, ...f }); },
    async upsertMention(_p, r) { s.rows.push(r); }, async markLinkedNow() {},
    async competitors() { return []; }, async locationPhone() { return '5155550100'; },
    async aiCitedPages() { return cited; }, async writeHistory(_p, _h, h) { s.history.push(h); },
  });
}
const allow = async () => ({ features: { arion_seo_mention_finder: { allowed: true, addon: 'seo', addon_min_tier: 'authority' } } });

test('mention runner: our reader first; only the pages it could not read go to the fallback, which files them and is counted', async () => {
  const api = contentsApi({ md: () => 'The best plumbers: Rival Co and Other Co. Nothing about anyone else. '.repeat(5) });
  const store = mentionStore([
    { url: 'https://blocked.com/top', title: 'Top', times: 2, engines: ['chatgpt'], prompts: ['best plumber'] },
    { url: 'https://jsonly.com/list', title: 'List', times: 1, engines: ['gemini'], prompts: ['best plumber'] },
    { url: 'https://fine.com/a', title: 'A', times: 1, engines: ['gemini'], prompts: ['best plumber'] },
    { url: 'https://gone.com/a', title: 'G', times: 1, engines: ['gemini'], prompts: ['best plumber'] },
  ]);
  const ours = [];
  const costs = [];
  const s = await runSeoMentionTick(costDb(), {
    env: KEY_ENV, now: () => NOW, store, getEntitlements: allow, log: () => {}, fetchImpl: api.fetchImpl,
    recordCost: async (row) => { costs.push(row); return costs.length; },
    identity: async () => ({ display_name: 'Example Plumbing', phone: '(515) 555-0100', neutral: false }),
    readPage: async (url) => {
      ours.push(url);
      if (/blocked/.test(url)) return { ok: false, status: 403, reason: 'the page answered 403' };
      if (/gone/.test(url)) return { ok: false, status: 404, reason: 'the page answered 404' };
      if (/jsonly/.test(url)) return { ok: true, finalUrl: url, textChars: 12, namesUs: false, links: [], competitorsNamed: [], otherPhones: [] };
      return { ok: true, finalUrl: url, textChars: 4000, namesUs: false, links: [], competitorsNamed: [], otherPhones: [] };
    },
    checkTarget: async () => ({ status: 200 }),
  });
  assert.equal(ours.length, 4, 'our reader read every page first');
  assert.equal(api.calls.length, 1, 'one fallback request');
  assert.deepEqual(api.calls[0].body.urls, ['https://blocked.com/top', 'https://jsonly.com/list'], 'only the blocked and the JavaScript-only page; never the page that is gone or the one we read');
  assert.equal(s.ownReaderFailed, 2);
  assert.equal(s.fallbackSent, 2);
  assert.equal(s.fallbackRead, 2);
  assert.deepEqual(costs.map((c) => [c.purpose, c.units, c.usd]), [['page_read', 2, 0.002]]);
  assert.equal(s.usd, 0.002);
  const filed = store.rows.filter((r) => r.kind === 'ai_source_skip').map((r) => r.url).sort();
  assert.deepEqual(filed, ['https://blocked.com/top', 'https://fine.com/a', 'https://jsonly.com/list']);
});

test('mention runner: without the key the fallback is never called and the pages ours could not read are skipped', async () => {
  const api = contentsApi();
  const store = mentionStore([{ url: 'https://blocked.com/top', title: 'Top', times: 2, engines: ['chatgpt'], prompts: ['best plumber'] }]);
  const s = await runSeoMentionTick(costDb(), {
    env: {}, now: () => NOW, store, getEntitlements: allow, log: () => {}, fetchImpl: api.fetchImpl, recordCost: async () => 1,
    identity: async () => ({ display_name: 'Example Plumbing', neutral: false }),
    readPage: async () => ({ ok: false, status: 403 }), checkTarget: async () => ({ status: 200 }),
  });
  assert.equal(api.calls.length, 0);
  assert.equal(s.ownReaderFailed, 1);
  assert.equal(s.fallbackSent, 0);
  assert.equal(store.rows.length, 0);
});

test('content gap: a competitor whose sitemap ours could not read is read from its home page by the fallback; its own links count', async () => {
  const links = sameSiteLinks({ markdown: '[Gutter guards](https://rival.com/gutter-guards) [Blog](/blog/x) [Elsewhere](https://other.com/a)' }, 'rival.com');
  assert.deepEqual(links, ['https://rival.com/gutter-guards', 'https://rival.com/blog/x']);

  const queries = [];
  const pool = { request() { const q = { input() { return q; }, async query(t) {
    queries.push(t);
    if (/MAX\(checked_for\)/.test(t)) return { recordset: [{ d: null }] };
    if (/INSERT INTO arion\.seo_content_gap_run/.test(t)) return { recordset: [{ gap_run_id: 1 }] };
    if (/FROM arion\.seo_competitor/.test(t)) return { recordset: [{ domain: 'rival.com' }, { domain: 'open.com' }] };
    return { recordset: [] };
  } }; return q; } };
  const sent = [];
  const r = await runContentGap(pool, {
    site: site({ seo_addon_tier: 'growth' }), now: NOW,
    deps: {
      servicesOf: async () => ['gutter guards'],
      ownPages: async () => [{ url: 'https://exampleplumbing.com/', title: 'Home' }],
      competitorUrls: async (d) => (d === 'open.com' ? ['https://open.com/gutter-guards'] : []),
      fallbackRead: async (_p, _s, urls) => { sent.push(...urls); return { pages: new Map([['https://rival.com/', { url: 'https://rival.com/', markdown: '[Gutter guards](https://rival.com/gutter-guards)' }]]), counts: { sent: 1, read: 1, usd: 0.001 }, notes: [] }; },
    },
  });
  assert.deepEqual(sent, ['https://rival.com/'], 'only the competitor whose sitemap could not be read');
  assert.equal(r.ok, true);
  assert.deepEqual(r.gaps[0].competitors.map((c) => c.domain).sort(), ['open.com', 'rival.com']);
});
