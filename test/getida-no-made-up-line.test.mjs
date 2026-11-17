// test/getida-no-made-up-line.test.mjs: getida.ai never says its demo business is made up (D-GETIDA-MADE-UP-LINE).
//
// Brandon, 17 Nov 2026: "We don't need to include lines about this isn't a real company... people should know
// demos aren't real data." Until then Home's Watch IDA work band and the ARION, SPARK, OLIVER, STELLA and ARGUS
// product pages' Watch it work band said "Every business in them is made up for the demo.", and the Ask IDA
// bubble greeted with "try me on <name>, a made-up business." (How-to lost its line in release v7.)
//
// What is NOT such a line and stays: "Bold, and never made up." (the Trust pillar: IDA's answers are not made up),
// and the legal pages' rules about fake reviews.
//
// Mutation check (17 Nov 2026): the old lead put back on Home, or on the product pages, turns the first test
// red (the page named); "a made-up business" put back in ask-ida.browser.js turns the second red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildSite } from '../scripts/dev/getida-site/design.mjs';
import { askIdaEmbed } from '../lib/askIda/askIdaWidget.js';

const IMG = { mark: { src: 'data:image/svg+xml,x', alt: 'IDA' }, hero: { src: 'data:image/png,y' }, icon: { src: 'data:image/png,z' } };
const NOT_REAL = /made[- ]up|fictional|not a real (?:company|business)|isn(?:'|’|&rsquo;|&#39;)t a real|imaginary|make[- ]believe/i;
const ALLOWED = /Bold, and never made up\./g;

for (const productPages of [true, false]) {
  test(`no page of getida.ai says the demo business is made up (product pages ${productPages ? 'on' : 'off'})`, () => {
    const site = buildSite(IMG, { productPages });
    assert.ok(site.pages.length >= 8, 'the whole site is built');
    const said = [];
    for (const part of [...site.pages, { id: 'header', sections: [site.header] }, { id: 'footer', sections: [site.footer] }]) {
      const words = JSON.stringify(part).replace(/data:[^"]+/g, '').replace(ALLOWED, '');
      const hit = words.match(NOT_REAL);
      if (hit) said.push(`${part.id}: ${hit[0]}`);
    }
    assert.deepEqual(said, []);
    // The bands are still there, with their plain leads.
    const home = JSON.stringify(site.pages.find((p) => p.id === 'home'));
    assert.match(home, /Short videos, one series per job\./);
    assert.doesNotMatch(home, /one series per job\. Every business/);
    if (productPages) {
      const ids = site.pages.map((p) => p.id).filter((id) => /arion|spark|oliver|stella|argus/.test(id));
      assert.ok(ids.length >= 5, `the five product pages with a series are built (${ids.join(' ')})`);
      for (const id of ids) {
        const page = JSON.stringify(site.pages.find((p) => p.id === id));
        assert.match(page, /Watch it work/, id);
        assert.doesNotMatch(page, /in them is made up/, id);
      }
    }
  });
}

test('the Ask IDA bubble never calls the demo business made up, on any site', () => {
  const src = fs.readFileSync(new URL('../lib/askIda/ask-ida.browser.js', import.meta.url), 'utf8');
  const shown = src.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  assert.doesNotMatch(shown, NOT_REAL, 'ask-ida.browser.js (comments aside)');
  assert.match(shown, /or try me on ' \+ name \+ ', the demo business\.'/, 'the greeting still offers the demo business by name');
  for (const site of ['getida.ai', null]) {
    const code = askIdaEmbed({ api: 'https://demo-api.getida.ai/api/v1/ida-demo', site });
    assert.ok(code.length > 2000, 'the embed is built');
    assert.doesNotMatch(code, NOT_REAL, `the code a site carries (${site || 'no site'})`);
    assert.match(code, /the demo business\./);
  }
});
