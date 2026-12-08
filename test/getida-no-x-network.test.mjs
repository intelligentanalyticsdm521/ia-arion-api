// 16 Nov 2026 (Brandon, plan limits mockup approval): X was dropped, so no getida.ai line sells it.
// MUTATION (made, red, restored): put "X, " back in front of LinkedIn on the ARION Pro pricing row -> red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const files = ['../scripts/dev/getida-site/design.mjs', '../scripts/dev/getida-site/product-pages.mjs'];

test('no getida.ai line names X as a social network', () => {
  for (const f of files) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\bX, LinkedIn|Adds X\b|then X\b/, f);
  }
});

test('ARION Pro still names LinkedIn, TikTok and YouTube', () => {
  const src = readFileSync(new URL(files[0], import.meta.url), 'utf8');
  // 8 Dec 2026 (Brandon's ARION Free decisions, F2): social is Creative Studio's Social Hub, ARION Pro and up,
  // so Pro names every network it posts to (Free and Standard have none).
  assert.match(src, /'Facebook, Instagram, LinkedIn, TikTok, YouTube'/);
  assert.match(src, /'Facebook, Instagram, LinkedIn, TikTok and YouTube'/);
});
