// test/getida-llms-txt.test.mjs: getida.ai/llms.txt (SCOPE_GETIDA_PRODUCT_PAGES_2026-11-15, question 5 = A), written by
// scripts/getida-site/write-getida-llms.mjs from the same page data as the product pages, and put in the dev publish
// folder by the dev seed. Pure: no network, no host, no real folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { llmsText, writeToFolder, FILE, DEV_FOLDER } from '../scripts/getida-site/write-getida-llms.mjs';
import { buildSite } from '../scripts/dev/getida-site/design.mjs';
import { PRODUCT_PAGES } from '../scripts/dev/getida-site/product-pages.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMG = { mark: { src: 'data:x', alt: 'IDA AI' }, hero: { src: 'data:x' }, icon: { src: 'data:x' }, cta: { src: 'data:x' } };

const ON = buildSite(IMG, { productPages: true });
const OFF = buildSite(IMG, { productPages: false });

test('llms.txt: the llmstxt.org shape (H1, summary, H2 link lists) with every product page and its own words', () => {
  const t = llmsText(ON);
  assert.match(t, /^# IDA AI\n\n> IDA AI is one place to run a small business/);
  const h2 = t.split('\n').filter((l) => l.startsWith('## '));
  assert.deepEqual(h2, ['## Products', '## IDA AI', '## Pricing', '## Optional']);
  const site = ON;
  for (const p of PRODUCT_PAGES) {
    const pg = site.pages.find((x) => x.id === `product-${p.key}`);
    assert.ok(t.includes(`- [${p.k}](https://getida.ai/products/${p.key}/): ${p.kicker}. ${pg.meta.description}`), `${p.k}: its page and its description`);
  }
  for (const l of t.split('\n').filter((x) => x.startsWith('- '))) assert.match(l, /^- \[[^\]]+\]\(https:\/\/getida\.ai\/[^)]*\): \S/, l);
  assert.ok(t.endsWith('\n'));
});

test('llms.txt: no price (prices live on Pricing only), brand words, and the same text from the same pages', () => {
  const t = llmsText(ON);
  assert.doesNotMatch(t, /\$|\ba month\b|\/mo\b/);
  assert.doesNotMatch(t, /—|\btenants?\b|\bcredits?\b|free call/i);
  assert.doesNotMatch(t, /IT Solutions/);
  assert.match(t, /IDA Ultra \(coming soon\)/);
  assert.equal(llmsText(buildSite(IMG, { productPages: true })), t, 'from the built design, the same file');
});

test('llms.txt with the product pages switched off: no product page lines, no /products/<name>/ link; the rest stays', () => {
  const t = llmsText(OFF);
  assert.doesNotMatch(t, /\/products\/[a-z]+\//);
  assert.doesNotMatch(t, /^## Products$/m);
  assert.deepEqual(t.split(String.fromCharCode(10)).filter((l) => l.startsWith('## ')), ['## IDA AI', '## Pricing', '## Optional']);
  assert.match(t, /- \[All products\]\(https:\/\/getida\.ai\/products\/\)/);
});

test('writeToFolder: writes llms.txt at the site root only when it changed', () => {
  const disk = new Map();
  const io = { read: (p) => disk.get(p) ?? null, write: (p, x) => disk.set(p, x) };
  const a = writeToFolder('/dev/site', 'hello\n', io);
  assert.equal(a.written, true);
  assert.equal(a.path, path.join('/dev/site', FILE));
  assert.equal(writeToFolder('/dev/site', 'hello\n', io).written, false);
  assert.equal(writeToFolder('/dev/site', 'changed\n', io).written, true);
  assert.equal(FILE, 'llms.txt');
});

test('the dev seed writes it into the getida.ai dev publish folder after the videos; no production path runs without --confirm getida.ai', () => {
  const seed = fs.readFileSync(path.join(ROOT, 'scripts/dev/getida-site/seed-getida-site.mjs'), 'utf8');
  assert.match(seed, /const FOLDER = 'getida-ai';/);
  assert.equal(DEV_FOLDER, 'getida-ai');
  assert.match(seed, /writeLlms\(path\.join\(folderRoot\(\), FOLDER\), llmsText\(design\)\)/);
  assert.ok(seed.indexOf('writeLlms(') > seed.indexOf('copyToFolder(plan'), 'after the videos');
  const script = fs.readFileSync(path.join(ROOT, 'scripts/getida-site/write-getida-llms.mjs'), 'utf8');
  assert.match(script, /targetFor\(host, \{ confirm: flag\('confirm', null\) \}\)/, 'the public site needs --confirm getida.ai, as the videos');
  assert.match(script, /NODE_ENV is production/);
});
