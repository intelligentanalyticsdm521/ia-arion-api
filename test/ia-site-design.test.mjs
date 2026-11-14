// test/ia-site-design.test.mjs: the new Intelligent Analytics website design
// (scripts/dev/ia-site, the migration pilot, built 13 Nov 2026 from Brandon's
// approved copy and mockup). Pure: no database, no logo files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSite, NAV, TRACKS, SERVICES } from '../scripts/dev/ia-site/design.mjs';
import { REDIRECTS } from '../scripts/dev/ia-site/redirects.mjs';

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
    // Posts keep their current addresses (copy 4.11); they come over with the post import.
    if (['/when-to-build-vs-buy-decision-framework/', '/scope-software-project/', '/plan-software-integration/'].includes(p)) return;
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
  assert.doesNotMatch(json, /[Ss]ign up|Start free/);
});

test('the redirect map: the two Rank Math redirects, no chains, no loops', () => {
  const by = new Map(REDIRECTS.map((r) => [r.from, r.to]));
  assert.equal(by.get('/book-a-call'), 'https://book.intelligentanalyticsdm.com');
  assert.equal(by.get('/sharethelove'), '/spreadthelove/');
  for (const r of REDIRECTS) {
    assert.ok(!by.has(r.to), `no chain from ${r.from}`);
    assert.notEqual(r.from, r.to);
    if (r.to.startsWith('/') && r.to !== '/spreadthelove/') assert.ok(PATHS.has(r.to), `${r.from} lands on a page of the site (${r.to})`);
  }
});
