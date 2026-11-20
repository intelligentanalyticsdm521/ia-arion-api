// test/site-internal-traffic.test.mjs - D-INSIGHTS-INTERNAL-TRAFFIC (20 Nov 2026): our own visits are not the
// website's visits. The analytics snippet the publish adds runs a check in the visitor's browser; staging gets none.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as T from '../lib/sitePublish/transforms.js';

const PAGE = '<!doctype html><html><head><title>x</title></head><body>Hi</body></html>';
const TRACK = { ga4: 'G-ABC1234', metaPixel: '1234567890', headHtml: '', bodyHtml: '' };

/** Run every inline script the page got, in a fake browser. Returns what loaded. */
function visit({ host = 'example.com', search = '', webdriver = false, store = {} } = {}) {
  const html = T.injectTracking(PAGE, TRACK, {});
  const loaded = [];
  const calls = [];
  const win = {
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    dataLayer: undefined,
  };
  const ctx = vm.createContext({
    window: win, location: { hostname: host, search }, navigator: { webdriver },
    document: { createElement: () => ({}), head: { appendChild: (el) => loaded.push(el.src) }, getElementsByTagName: () => [{ parentNode: { insertBefore: (el) => loaded.push(el.src) } }] },
    Date, console,
  });
  ctx.window = Object.assign(ctx, win); // window.x and bare x are the same object
  for (const m of html.matchAll(/<script>(.*?)<\/script>/gs)) vm.runInContext(m[1], ctx);
  return { loaded, win: ctx, store, calls };
}

test('a normal visit on the live website is counted (Google Analytics + pixel load)', () => {
  const v = visit({ host: 'intelligentanalyticsdm.com' });
  assert.ok(v.loaded.some((s) => /googletagmanager\.com\/gtag\/js\?id=G-ABC1234/.test(s)), 'gtag loaded');
  assert.ok(v.loaded.some((s) => /fbevents\.js/.test(s)), 'pixel loaded');
});

test('nothing loads on a dev preview, a staging host, or a browser driven by automation', () => {
  for (const host of ['intelligentanalyticsdm-com.localhost', 'localhost', '127.0.0.1', 'staging.intelligentanalyticsdm.com', 'site.test', '[::1]']) {
    assert.deepEqual(visit({ host }).loaded, [], host);
  }
  assert.deepEqual(visit({ host: 'intelligentanalyticsdm.com', webdriver: true }).loaded, [], 'navigator.webdriver');
  assert.ok(visit({ host: 'mystaging.com' }).loaded.length > 0, 'a real host that merely contains "staging" still counts');
});

test('Exclude this browser: ?ia_exclude=1 sets the first-party key and stops counting; ?ia_exclude=0 turns it back on', () => {
  const store = {};
  const on = visit({ host: 'intelligentanalyticsdm.com', search: '?ia_exclude=1', store });
  assert.equal(store.ia_exclude, '1');
  assert.deepEqual(on.loaded, []);
  assert.deepEqual(visit({ host: 'intelligentanalyticsdm.com', store }).loaded, [], 'the next visit, no flag in the address');
  const off = visit({ host: 'intelligentanalyticsdm.com', search: '?utm=a&ia_exclude=0', store });
  assert.equal(store.ia_exclude, undefined);
  assert.ok(off.loaded.length > 0);
});

test('a staging publish carries no analytics at all; production keeps exactly one tag', () => {
  assert.equal(T.injectTracking(PAGE, TRACK, { env: 'staging' }), PAGE);
  const prod = T.transformPages(new Map([['index.html', Buffer.from(PAGE)]]), { tracking: TRACK, env: 'production' }).get('index.html').toString();
  assert.equal((prod.match(/G-ABC1234/g) || []).length, 2);
  const stg = T.transformPages(new Map([['index.html', Buffer.from(PAGE)]]), { tracking: TRACK, env: 'staging' }).get('index.html').toString();
  assert.ok(!/G-ABC1234|fbq/.test(stg));
});

test('the owner\'s own head and body code still goes in on staging (only counting is skipped)', () => {
  const t = { ...TRACK, headHtml: '<meta name="x" content="1">' };
  assert.match(T.injectTracking(PAGE, t, { env: 'staging' }), /<meta name="x"/);
});
