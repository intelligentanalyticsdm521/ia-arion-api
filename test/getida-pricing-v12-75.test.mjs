// getida.ai and pricing v12.75 (Brandon, 18 Nov 2026; knowledge-base projects/PRICING_V12_75_2026-11-18.md).
//
//   - OLIVER and STELLA Business: $279.99 a month, $3,023.89 a year (12 x 0.90, half-up).
//   - The OLIVER fee row states the ALL-IN rate per card payment (Stripe's 2.9% + 30c inside, no caps), as
//     oliver-api lib/iaFee.js allInFee builds it: Free 3.25% + 45c, Standard 2.99% + 40c, Pro 2.9% + 40c,
//     Business 2.9% + 30c, Stripe's own rate with no IDA fee (the Business card's "no IDA fee" line is true again).
//   - D-GETIDA-BANK-PAYMENTS-CLAIM: the code takes card payments only, so the site says card.
//   - D-GETIDA-STELLA-FREE-IMPORT-WORDS: STELLA Free imports CSV, OFX/QFX and PDF.
// When oliver-api is beside this repo (pv-oliver, ic-oliver, int-oliver), the fee row is compared with its iaFee.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSite, PRICE_BOOK, PRODUCTS, compareHtml } from '../scripts/dev/getida-site/design.mjs';
import { PRODUCT_PAGES } from '../scripts/dev/getida-site/product-pages.mjs';
import { getPlan, getCatalog } from '../lib/pricing.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMG = { mark: { src: 'data:image/webp;base64,MARK', alt: 'IDA AI' }, hero: { src: 'data:image/webp;base64,HERO' }, icon: { src: 'data:image/webp;base64,ICON' }, cta: { src: 'data:image/webp;base64,CTA', alt: 'IDA AI' } };
const OLIVER = PRODUCTS.find((p) => p.k === 'OLIVER');
const STELLA = PRODUCTS.find((p) => p.k === 'STELLA');
const rows = (p) => p.t.flatMap(([, list]) => list);
const RATES = ['3.25% + 45¢', '2.99% + 40¢', '2.9% + 40¢', '2.9% + 30¢, Stripe\'s own rate, no IDA fee'];

test('Business is $279.99 a month and $3,023.89 a year for OLIVER and STELLA', () => {
  assert.deepEqual(PRICE_BOOK.OLIVER.business, [279.99, 3023.89]);
  assert.deepEqual(PRICE_BOOK.STELLA.business, [279.99, 3023.89]);
  assert.equal(Math.round(279.99 * 12 * 0.9 * 100) / 100, 3023.89);
  assert.deepEqual(PRICE_BOOK.ARION.business, [199.99, 2159.89], 'ARION is not part of v12.75');
  for (const k of ['oliver', 'stella']) {
    assert.equal(getPlan(k, 'business').monthly_usd, 279.99, `${k} sign-up fallback`);
    assert.equal(getPlan(k, 'business').annual_usd, 3023.89, `${k} sign-up fallback, yearly`);
  }
  const html = JSON.stringify(buildSite(IMG));
  assert.match(html, /\$279\.99/);
  assert.match(html, /\$3,023\.89|\$251\.99/, 'the yearly price (or its price a month) is on the page');
});

test('the OLIVER fee row is the all-in rate per card payment, no caps; Business pays no IDA fee', () => {
  const fee = rows(OLIVER).find((r) => r[0] === 'Card payment rate, in all');
  assert.ok(fee, 'the fee row');
  assert.deepEqual(fee.slice(2), RATES);
  assert.match(fee[1], /Stripe's processing included\. No cap\./);
  assert.ok(OLIVER.f[3].includes('Card payments at Stripe\'s own rate, no IDA fee'), 'the Business card line');
  const words = JSON.stringify(OLIVER);
  assert.doesNotMatch(words, /0\.75%|max \$4|max \$3|0\.5% \+|\b15c\b|No IDA payment fee|on top of Stripe/, 'no old rate, cap or "on top" words');
  assert.match(OLIVER.n[0], /all-in: Stripe's own 2\.9% \+ 30¢ is inside, and there is no cap\. Business pays Stripe's own rate, with no IDA fee\./);
  assert.match(compareHtml(OLIVER, true), /3\.25% \+ 45¢/, 'the compare table shows it');
});

test('the fee row agrees with oliver-api lib/iaFee.js (when oliver-api is beside this repo)', async (t) => {
  const lib = ['pv-oliver', 'ic-oliver', 'int-oliver'].map((d) => path.resolve(ROOT, '..', d, 'lib', 'iaFee.js')).find((p) => fs.existsSync(p) && fs.readFileSync(p, 'utf8').includes('export function allInFee'));
  if (!lib) { t.skip('no oliver-api with allInFee beside this repo'); return; }
  const { allInFee } = await import(pathToFileURL(lib).href);
  const fee = rows(OLIVER).find((r) => r[0] === 'Card payment rate, in all');
  ['lite', 'standard', 'pro', 'business'].forEach((plan, i) => {
    assert.ok(fee[2 + i].startsWith(allInFee(plan).label.replace(' per card payment', '')), `${plan}: ${fee[2 + i]} vs ${allInFee(plan).label}`);
  });
  assert.equal(allInFee('business').stripeOnly, true);
});

test('card payments only, everywhere the site and the sign-up fallback name payments (D-GETIDA-BANK-PAYMENTS-CLAIM)', () => {
  const all = JSON.stringify([PRODUCTS, PRODUCT_PAGES ?? null, buildSite(IMG, { productPages: true }), getCatalog('oliver')]);
  assert.doesNotMatch(all, /card and bank/i);
  assert.ok(OLIVER.f[0].includes('Invoices with card payments'));
  assert.ok(rows(OLIVER).some((r) => r[0] === 'Invoices with card payment links'));
});

test('STELLA Free imports CSV, OFX/QFX and PDF (D-GETIDA-STELLA-FREE-IMPORT-WORDS)', () => {
  assert.ok(STELLA.f[0].includes('Bank statements in by CSV, OFX/QFX or PDF'));
  assert.ok(rows(STELLA).some((r) => r[0] === 'Import bank statements (CSV, OFX/QFX or PDF)'));
  const pages = JSON.stringify(buildSite(IMG, { productPages: true }));
  assert.doesNotMatch(pages, /CSV or PDF/);
});

test('the changed words: no em dash, never tenant or credits', () => {
  const changed = [JSON.stringify(rows(OLIVER).find((r) => r[0] === 'Card payment rate, in all')), OLIVER.n[0], OLIVER.f[3].join(' '), STELLA.f[0].join(' ')];
  for (const s of changed) assert.doesNotMatch(s, /—|\btenant|\bcredits\b/i, s);
});
