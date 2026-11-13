// The AI website never writes em dashes (series video 13 Nov 2026: Golden Hour's new
// home page read "Pooler, and Richmond Hill<em dash>in studio or wherever you're most
// comfortable"). Only the interview prompt said "no em dashes" (interview.js); the page
// writer (callEmitter) did not, and nothing cleaned what came back.
//
// Now every writing call carries NO_EM_DASH_RULE and callEmitter cleans the block before
// it is validated, so a model that ignores the rule still leaves none on the page.
//
// Mutation checks (13 Nov 2026): validating aiRes.data as it came (no blockWithoutEmDashes)
// turns "a model that writes em dashes anyway" red; dropping the rule from the prompt
// (either branch) turns "every writing call is told" red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEmitter } from '../lib/websiteBuilder/emitterRegistry.js';
import { callEmitter, siteRulesText, withoutEmDash, blockWithoutEmDashes, NO_EM_DASH_RULE } from '../lib/websiteBuilder/callEmitter.js';

const EM = '—';
const T = '11111111-1111-4111-8111-111111111111';
const BRAND = { business_name: 'Golden Hour Photography', industry: 'photography', tier: 'pro' };

test('a dash between words becomes a comma; one at the start or end of a line goes', () => {
  assert.equal(withoutEmDash(`Pooler, and Richmond Hill${EM}in studio or wherever you're most comfortable.`), "Pooler, and Richmond Hill, in studio or wherever you're most comfortable.");
  assert.equal(withoutEmDash(`Portraits ${EM} beautifully and simply ${EM} for every family`), 'Portraits, beautifully and simply, for every family');
  assert.equal(withoutEmDash(`${EM} Savannah's portrait studio`), "Savannah's portrait studio");
  assert.equal(withoutEmDash(`Book a session ${EM}`), 'Book a session');
  assert.equal(withoutEmDash(`Weddings ${EM}.`), 'Weddings.');
  assert.equal(withoutEmDash('No dashes here, 8–5 weekdays.'), 'No dashes here, 8–5 weekdays.', 'an en dash in a range stays');
  assert.equal(withoutEmDash(42), 42);
});

test('every string in a block is cleaned; keys, numbers and booleans are untouched', () => {
  const out = blockWithoutEmDashes({ heading: `Hello${EM}there`, items: [{ title: `A ${EM} B`, n: 3, on: true }], href: '/contact/' });
  assert.deepEqual(out, { heading: 'Hello, there', items: [{ title: 'A, B', n: 3, on: true }], href: '/contact/' });
  assert.ok(!JSON.stringify(out).includes(EM));
});

test('every writing call is told: the site rules carry the line, and a call without site rules gets it too', async () => {
  assert.match(siteRulesText({ business_name: 'Golden Hour Photography' }), /Never use an em dash/);
  const seen = [];
  const e = getEmitter('about');
  const callModel = async ({ user }) => { seen.push(user); return { ok: true, data: e.example, inputTokens: 1, outputTokens: 1, latencyMs: 1, model: 'stub' }; };
  const opts = { skipLibrary: true, skipElementor: true, skipCapGuard: true, callModel };
  await callEmitter({ kind: 'about', brand: BRAND, sectionContext: { site_rules: { business_name: 'Golden Hour Photography' } }, tenantId: T, pool: null, opts });
  await callEmitter({ kind: 'about', brand: BRAND, sectionContext: {}, tenantId: T, pool: null, opts });
  assert.equal(seen.length, 2);
  for (const u of seen) assert.ok(u.includes(NO_EM_DASH_RULE), 'the rule is in the prompt');
});

test('a model that writes em dashes anyway leaves none on the page', async () => {
  for (const kind of ['hero', 'about', 'services', 'faq', 'cta']) {
    const e = getEmitter(kind);
    // The emitter's own example with an em dash pushed into every string.
    const dashed = JSON.parse(JSON.stringify(e.example, (k, v) => (typeof v === 'string' && /\s/.test(v) ? v.replace(' ', ` ${EM} `) : v)));
    assert.ok(JSON.stringify(dashed).includes(EM), `${kind}: the stand-in model writes em dashes`);
    const r = await callEmitter({
      kind, brand: BRAND, sectionContext: {}, tenantId: T, pool: null,
      opts: { skipLibrary: true, skipElementor: true, skipCapGuard: true, callModel: async () => ({ ok: true, data: dashed, inputTokens: 1, outputTokens: 1, latencyMs: 1, model: 'stub' }) },
    });
    assert.equal(r.ok, true, `${kind}: ${r.error?.message || ''}`);
    assert.ok(!JSON.stringify(r.block).includes(EM), `${kind}: no em dash in the written block`);
  }
});
