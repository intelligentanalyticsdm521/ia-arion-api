// test/terms-update-1116.test.mjs: the 16 Nov 2026 terms update (Brandon: "get our terms updated to fix our
// legality issues and then the other changes for our training"; knowledge-base
// applications-and-legal/TERMS_UPDATE_2026-11-16.md). Pins each new promise on both brands and both sites,
// the anchor the Portal's IDA Learning page links to, and the subprocessor list.
// 16 Nov 2026, CHANGED DECISION (Brandon): IDA Learning, ON by default with an opt-out, ONE switch (it replaced
// the opt-in Help improve IDA). MUTATION CHECKED: the section headed "(optional, off unless you turn it on)"
// went red; the old anchors dropped from the section went red; the automatic warning sentence changed went red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGAL_BRANDS, UPDATED, BRAND_CHECK_SENTENCE, IDA_LEARNING_ANCHOR, IDA_LEARNING_OLD_ANCHORS, IDA_LEARNING_PATH,
  IDA_LEARNING_WORDS, AUTOMATIC_WARNING, SUBPROCESSORS,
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

  test(`${b.key}: (c) IDA Learning: on by default, opt out, Brandon's words, owner or admin only, de-identified, going forward`, () => {
    const t = sec(T, IDA_LEARNING_ANCHOR);
    const s = words(t);
    assert.match(t.h, /IDA Learning \(on unless you turn it off\)/);
    // Brandon, 16 Nov 2026, his words as the basis.
    assert.equal(IDA_LEARNING_WORDS, 'IDA uses a specialized AI model which learns your business and industry standards. Opting out of IDA Learning means IDA cannot use your business to learn and grow.');
    assert.match(s, /uses a specialized AI model which learns your business and industry standards/);
    assert.match(s, /Opting out of IDA Learning means IDA cannot use your business to learn and grow/);
    assert.match(s, /combination of AI models, and IDA herself is learning all the time/);
    assert.match(s, /IDA's own AI never writes any of your content: only the established AI providers IDA works with do/);
    assert.match(s, /owner or admin/);
    assert.match(s, /a consultant or agency working in your account cannot/);
    assert.ok(s.includes(IDA_LEARNING_PATH), 'the path the app shows');
    assert.match(s, /Opt out of IDA Learning/, 'the box at sign-up');
    assert.match(s, /taken out first/);
    assert.match(s, /every training run that starts after you opt out/);
    assert.match(s, /pasted in from somewhere else/);
    assert.match(s, /Never sold/);
    assert.match(s, /told in the app before their data is used/);
    assert.doesNotMatch(s, /Help improve|off unless you turn it on|optional/);
    assert.deepEqual([...t.aliases], ['help-improve-ida', 'how-ida-learns'], 'old links land here');
    assert.deepEqual([...IDA_LEARNING_OLD_ANCHORS], ['help-improve-ida', 'how-ida-learns']);
    const pv = sec(P, IDA_LEARNING_ANCHOR);
    assert.ok(pv, 'the privacy policy says it too');
    assert.match(words(pv), /It is on unless an owner or admin turns it off/);
    // Brandon's sentence, word for word (16 Nov 2026, AI hand-off mockup Q6).
    assert.equal(BRAND_CHECK_SENTENCE, "Your brand check learns from the posts you mark on or off brand, for your business only. It is not IDA's shared AI and nothing crosses to another business.");
    assert.ok(t.items.includes(BRAND_CHECK_SENTENCE), 'under IDA Learning in the Terms');
    assert.ok(pv.ps.includes(BRAND_CHECK_SENTENCE), 'and in the Privacy Policy');
    // No separate opt-in section is left anywhere, on either page.
    assert.doesNotMatch(legalWords([...T, ...P]), /Help improve/);
    assert.equal(T.filter((x) => x.id === 'how-ida-learns' || x.id === 'help-improve-ida').length, 0);
  });

  test(`${b.key}: (c2) the automatic warning, word for word, under AI work and your approval`, () => {
    assert.equal(AUTOMATIC_WARNING, 'IDA AI can make mistakes. We always recommend reviewing before anything is posted or sent.');
    const s = words(sec(T, 'ai-work'));
    assert.ok(s.includes(AUTOMATIC_WARNING));
    assert.match(s, /from Ask me first to automatic/);
    assert.match(s, /keeps a record of who turned it on and when/);
  });

  test(`${b.key}: (d) never trains on outside AI providers' output; every draft labeled with its origin`, () => {
    const s = words(sec(T, 'ai-providers'));
    assert.match(s, /never trains its own models on text those providers wrote/);
    assert.match(s, /neither their words nor their checks are used to train/);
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
    assert.match(s, /cannot turn IDA Learning off or on for you/);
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
  assert.ok(chunks.some((c) => c.id === IDA_LEARNING_ANCHOR && c.aliases.includes('help-improve-ida')));
  assert.equal(chunks[0].id, null, 'the first run starts with the short version');
});

test('getida.ai Terms page: Anchors ida-learning, help-improve-ida and how-ida-learns, and the Last updated line once', () => {
  const site = buildSite(IMG);
  const terms = JSON.stringify(site.pages.find((p) => p.id === 'terms'));
  for (const a of ['ida-learning', 'help-improve-ida', 'how-ida-learns']) assert.match(terms, new RegExp(`"type":"anchor","content":\\{"name":"${a}"\\}`), a);
  assert.equal((terms.match(/Last updated November 16, 2026/g) || []).length, 1);
  assert.match(terms, /IDA Learning \(on unless you turn it off\)/);
  assert.doesNotMatch(terms, /Help improve IDA/);
  const privacy = JSON.stringify(site.pages.find((p) => p.id === 'privacy'));
  assert.match(privacy, /"name":"subprocessors"/);
});

test('Intelligent Analytics site Terms: the same text with the anchor, Intelligent Analytics as "we"', () => {
  const site = buildIaSite({ logo: { src: 'data:image/svg+xml;base64,AA==', alt: 'Intelligent Analytics' }, logoWhite: { src: 'data:image/svg+xml;base64,AA==', alt: 'Intelligent Analytics' } });
  const terms = JSON.stringify(site.pages.find((p) => p.id === 'terms'));
  for (const a of ['ida-learning', 'help-improve-ida', 'how-ida-learns']) assert.match(terms, new RegExp(`"type":"anchor","content":\\{"name":"${a}"\\}`), a);
  assert.match(terms, /IDA AI LLC, the sister company that makes IDA, a non-exclusive/);
  assert.doesNotMatch(terms, /Help improve IDA/);
  assert.match(terms, /Last updated November 16, 2026/);
});
