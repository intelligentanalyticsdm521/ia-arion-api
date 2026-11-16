// test/terms-update-1116.test.mjs: the 16 Nov 2026 terms update (Brandon: "get our terms updated to fix our
// legality issues and then the other changes for our training"; knowledge-base
// applications-and-legal/TERMS_UPDATE_2026-11-16.md). Pins each new promise on both brands and both sites,
// the anchor the Portal's Help improve IDA setting links to, and the subprocessor list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGAL_BRANDS, UPDATED, BRAND_CHECK_SENTENCE, HELP_IMPROVE_ANCHOR, HELP_IMPROVE_PATH, SUBPROCESSORS,
  termsSections, privacySections, legalWords, legalChunks, legalHtml,
} from '../scripts/dev/getida-site/legal.mjs';
import { buildSite } from '../scripts/dev/getida-site/design.mjs';
import { buildSite as buildIaSite } from '../scripts/dev/ia-site/design.mjs';

const IMG = { mark: { src: '/m.png' }, hero: { src: '/h.png' }, icon: { src: '/i.png' }, cta: { src: '/c.png' } };
const sec = (sections, id) => sections.find((s) => s.id === id);
const words = (s) => [s.h, ...(s.ps || []), ...(s.items || [])].join('\n');

test('dated 16 Nov 2026, and IDA AI LLC is the company on getida.ai', () => {
  assert.equal(UPDATED, 'November 16, 2026');
  assert.match(termsSections(LEGAL_BRANDS.ida)[1].ps[0], /"we" is IDA AI LLC/);
  assert.match(legalHtml(termsSections(LEGAL_BRANDS.ida)), /^<p><em>Last updated November 16, 2026\.<\/em><\/p>/);
});

for (const b of Object.values(LEGAL_BRANDS)) {
  const T = termsSections(b);
  const P = privacySections(b);

  test(`${b.key}: (a) the customer promises it has the rights, including text made with other AI tools, and follows their terms`, () => {
    const s = words(sec(T, 'your-content'));
    assert.match(s, /own, or have permission to use, everything/);
    assert.match(s, /made with other AI tools/);
    assert.match(s, /following those tools' terms is up to you/);
  });

  test(`${b.key}: (b) the business owns its content; IDA gets only the permission to run the service`, () => {
    const s = words(sec(T, 'your-data'));
    assert.match(s, /belongs to you/);
    assert.match(s, /permission we need to run the service/);
    assert.match(s, /not ownership/);
  });

  test(`${b.key}: (c) Help improve IDA is separate, off by default, owner or admin only, de-identified, revocable going forward`, () => {
    const s = words(sec(T, HELP_IMPROVE_ANCHOR));
    assert.match(s, /optional, off unless you turn it on/);
    assert.match(s, /separate permission/);
    assert.match(s, /owner or admin/);
    assert.match(s, /cannot turn it on for you/);
    assert.ok(s.includes(HELP_IMPROVE_PATH), 'the path the app shows');
    assert.match(s, /taken out first/);
    assert.match(s, /turn it off at any time/);
    assert.match(s, /every training run that starts after you turn it off/);
    assert.match(s, /pasted in from somewhere else/);
    assert.match(s, /Never sold/);
    assert.ok(sec(P, HELP_IMPROVE_ANCHOR), 'the privacy policy says it too');
    // Brandon's sentence, word for word (16 Nov 2026, AI hand-off mockup Q6).
    assert.equal(BRAND_CHECK_SENTENCE, "Your brand check learns from the posts you mark on or off brand, for your business only. It is not IDA's shared AI and nothing crosses to another business.");
    assert.ok(sec(T, HELP_IMPROVE_ANCHOR).items.includes(BRAND_CHECK_SENTENCE), 'under Help improve IDA in the Terms');
    assert.ok(sec(P, HELP_IMPROVE_ANCHOR).ps.includes(BRAND_CHECK_SENTENCE), 'and in the Privacy Policy');
    assert.match(words(sec(T, 'how-ida-learns')), /does not use the posts, articles, emails or website pages you write/);
  });

  test(`${b.key}: (d) never trains on outside AI providers' output; every draft labeled with its origin`, () => {
    const s = words(sec(T, 'ai-providers'));
    assert.match(s, /never trains its own models on text those providers wrote/);
    assert.match(s, /labels every AI draft with where it came from/);
    assert.match(s, /do not train their models on your data/);
  });

  test(`${b.key}: (e) AI output disclaimer: review first, built not to invent facts, the business is responsible`, () => {
    const s = words(sec(T, 'ai-work'));
    assert.match(s, /not to invent facts about your business/);
    assert.match(s, /do not rely on a fact in AI output without checking it/);
    assert.match(s, /You are responsible for what you publish/);
    assert.match(s, /not legal, tax, medical or financial advice/);
  });

  test(`${b.key}: (f) the subprocessor list names every provider, AI ones included`, () => {
    const s = words(sec(P, 'subprocessors'));
    for (const [who] of SUBPROCESSORS) assert.ok(s.includes(`${who}:`), who);
    for (const who of ['Anthropic', 'OpenAI', 'Stripe', 'Plaid', 'Microsoft Azure', 'Amazon Web Services']) assert.ok(s.includes(who), who);
    assert.match(words(sec(P, 'ai-providers')), /we add it to this list first/);
  });

  test(`${b.key}: (g) consultants and agencies act for the business and cannot grant the training permission`, () => {
    const s = words(sec(T, 'consultants'));
    assert.match(s, /act for your business and on your instructions/);
    assert.match(s, /marked with their agency's name/);
    assert.match(s, /cannot turn on Help improve IDA/);
  });

  test(`${b.key}: the words keep the screen rules`, () => {
    const all = legalWords([...T, ...P]);
    assert.doesNotMatch(all, /[–—]/, 'no em or en dash');
    assert.doesNotMatch(all, /tenant|credits?|free call/i);
    assert.doesNotMatch(all, /\battorney\b|\blawyer\b/i);
  });
}

test('legalChunks starts a run at each section with an id, keeps every section once, in order', () => {
  const T = termsSections(LEGAL_BRANDS.ida);
  const chunks = legalChunks(T);
  assert.deepEqual(chunks.flatMap((c) => c.sections), T);
  assert.ok(chunks.some((c) => c.id === HELP_IMPROVE_ANCHOR));
  assert.equal(chunks[0].id, null, 'the first run starts with the short version');
});

test('getida.ai Terms page: an Anchor named help-improve-ida, and the Last updated line once', () => {
  const site = buildSite(IMG);
  const terms = JSON.stringify(site.pages.find((p) => p.id === 'terms'));
  assert.match(terms, /"type":"anchor","content":\{"name":"help-improve-ida"\}/);
  assert.equal((terms.match(/Last updated November 16, 2026/g) || []).length, 1);
  assert.match(terms, /Help improve IDA \(optional, off unless you turn it on\)/);
  const privacy = JSON.stringify(site.pages.find((p) => p.id === 'privacy'));
  assert.match(privacy, /"name":"subprocessors"/);
});

test('Intelligent Analytics site Terms: the same text with the anchor, Intelligent Analytics as "we"', () => {
  const site = buildIaSite({ logo: { src: 'data:image/svg+xml;base64,AA==', alt: 'Intelligent Analytics' }, logoWhite: { src: 'data:image/svg+xml;base64,AA==', alt: 'Intelligent Analytics' } });
  const terms = JSON.stringify(site.pages.find((p) => p.id === 'terms'));
  assert.match(terms, /"type":"anchor","content":\{"name":"help-improve-ida"\}/);
  assert.match(terms, /IDA AI LLC, the sister company that makes IDA, a non-exclusive/);
  assert.match(terms, /Last updated November 16, 2026/);
});
