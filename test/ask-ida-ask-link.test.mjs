// test/ask-ida-ask-link.test.mjs: "Ask IDA about ARION" on a getida.ai product page (SCOPE_GETIDA_PRODUCT_PAGES_2026-11-15,
// question 3 = A): a link to #ask=<the question> opens the Ask IDA bubble with that question asked, from that page.
// The real bubble code (lib/askIda/ask-ida.browser.js, as askIdaWidget.js embeds it) runs against a small fake page
// and a fake demo API: no browser, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { askIdaEmbed, MAX_BODY_CODE } from '../lib/askIda/askIdaWidget.js';
import { PRODUCT_PAGES, askHref } from '../scripts/dev/getida-site/product-pages.mjs';

const API = 'https://demo-api.example.test/api/v1/ida-demo';

class El {
  constructor(tag) { this.tag = tag; this.children = []; this.parent = null; this.attrs = {}; this.listeners = {}; this.className = ''; this.text = ''; this.hidden = false; this.style = { setProperty() {} }; this.classList = { add() {}, remove() {}, toggle() {} }; }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  attachShadow() { return this; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
  replaceWith(n) { const p = this.parent; p.children[p.children.indexOf(this)] = n; n.parent = p; }
  focus() {}
  set textContent(v) { this.text = String(v); this.children = []; }
  get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }
  all(pred, out = []) { if (pred(this)) out.push(this); for (const c of this.children) c.all?.(pred, out); return out; }
}
const textNode = (t) => ({ textContent: t, all: () => [] });
const ticks = async (n = 16) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

function page(embed) {
  const body = new El('body');
  const sent = [];
  const win = {};
  const document = { readyState: 'complete', body, createElement: (t) => new El(t), createTextNode: textNode, querySelector: () => null, querySelectorAll: () => [] };
  const fetch = async (url, o = {}) => {
    const b = o.body ? JSON.parse(o.body) : null;
    sent.push({ path: url.replace(/^.*\/ida-demo/, ''), body: b });
    const path = url.replace(/^.*\/ida-demo/, '');
    const data = path === '/challenge' ? { challenge: null }
      : path === '/visits' ? { visitId: crypto.randomUUID(), business: null, samples: [], siteSamples: [], lines: {}, caps: { questionsPerVisit: 12 } }
      : path === '/ask' ? { answer: `About ${b.question}`, node: 'arion' } : {};
    return { status: 200, json: async () => ({ data }) };
  };
  const ctx = vm.createContext({
    window: {}, addEventListener: (t, f) => { (win[t] ||= []).push(f); }, document, fetch,
    location: { href: 'https://getida.ai/products/arion/', origin: 'https://getida.ai' },
    sessionStorage: { getItem() { throw new Error('off'); }, setItem() { throw new Error('off'); } }, setTimeout, URL, JSON, Promise, decodeURIComponent,
  });
  vm.runInContext(embed.replace(/^<script>/, '').replace(/<\/script>$/, ''), ctx);
  /** A click on an element of the page: the window's listeners get it (it bubbles up). */
  const click = (target) => { let stopped = false; for (const f of win.click || []) f({ target, preventDefault() { stopped = true; } }); return stopped; };
  return { body, sent, click, find: (pred) => body.all(pred) };
}
/** A page link: `closest(selector)` answers as a browser would for an <a href="..."> (its hash is the part after #). */
const linkTo = (href) => {
  const a = { href, hash: href.slice(href.indexOf('#')) };
  return { closest: (sel) => (/^\[href\^="#ask="\]$/.test(sel) && href.startsWith('#ask=') ? a : null) };
};

for (const p of PRODUCT_PAGES) {
  test(`${p.k}: "Ask IDA about ${p.k}" opens the bubble and asks "${p.ask}"`, async () => {
    const pg = page(askIdaEmbed({ api: API, site: 'getida.ai' }));
    const pop = pg.find((e) => e.attrs.role === 'dialog')[0];
    assert.equal(pop.hidden, true, 'closed before the click');
    assert.equal(pg.click(linkTo(askHref(p))), true, 'the page does not jump to #ask=');
    await ticks();
    assert.equal(pop.hidden, false, 'the chat is open');
    const asks = pg.sent.filter((x) => x.path === '/ask');
    assert.equal(asks.length, 1);
    assert.equal(asks[0].body.question, p.ask);
    assert.equal(asks[0].body.site, 'getida.ai', 'answered from getida.ai\'s own pages');
    const mine = pg.find((e) => e.className === 'me').map((e) => e.textContent);
    assert.deepEqual(mine, [p.ask], 'the question shows in the chat once (the open\'s redraw did not wipe it)');
    assert.ok(pg.find((e) => /\bai\b/.test(e.className) && e.textContent.includes(`About ${p.ask}`)).length, 'the answer is drawn');
  });
}

test('other links are left alone: Home\'s #ask-ida band, a page link, Start free', async () => {
  const pg = page(askIdaEmbed({ api: API, site: 'getida.ai' }));
  for (const href of ['#ask-ida', '/products/arion/', 'https://app.getida.ai/pricing']) assert.equal(pg.click(linkTo(href)), false, href);
  await ticks();
  assert.equal(pg.sent.filter((x) => x.path === '/ask').length, 0);
});

test('the getida.ai embeds still fit the code box with the 500-character room (the live API, the preview\'s Presence too)', () => {
  for (const o of [{ site: 'getida.ai' }, { site: 'getida.ai', presence: '/presence/' }]) {
    const code = askIdaEmbed({ api: 'https://demo-api.getida.ai/api/v1/ida-demo', ...o });
    assert.ok(code.length <= MAX_BODY_CODE - 500, `${JSON.stringify(o)}: ${code.length}`);
  }
});
