// 9 Dec 2026 - Codex agent-output r11, ARION side.
//  2. The writer said the business wraps tree trunks, installs shrub guards, pulls old mulch and measures depth, and that its mulch
//     "blocks weeds through summer", for a lawn business whose services list none of it (Summit Lawn & Landscape). The on_brand
//     rule only knows services the owner HID; a service nobody listed is on no list, and no_invented_proof only knew "we moved
//     customers to ..." and named institutions. inventedPractice holds a sentence in the business's own voice ("we", "our crew")
//     that names work a person does or a service its details do not give; the writer rewrites it as general advice, or drops it.
// Pure + fake model only (no database, no network).
import test from 'node:test';
import assert from 'node:assert/strict';

import { checkContext, inventedPractice, CHECKS } from '../lib/jobChecks.js';
import { fixDraft, findProblems } from '../lib/contentAgent/publicWords.js';
import { buildUserTurn, buildSystemPrefix } from '../lib/contentAgent/drafting.js';

const field = (value) => ({ set: true, value });
const brief = {
  fields: {
    services: field([{ name: 'Mulch Installation' }, { name: 'Weekly Mowing' }, { name: 'Spring Cleanup' }, { name: 'Irrigation Tune-Up' }, { name: 'Snow plowing' }]),
    servicesSummary: field('Lawn care, landscaping and seasonal clean-ups'),
    description: field('A family lawn care and landscaping crew serving Bismarck and the towns around it: mowing, spring and fall cleanups, mulch, irrigation and snow.'),
    offersAllowed: field([{ words: 'Free spring yard check' }]),
  },
};
const ctx = checkContext(brief);

// The actual sentences from Codex's report (r11).
const TREES = 'We wrap the trunks of young maples for our clients and install guards on shrubs that are vulnerable to this kind of stress.';
const MULCH = 'We pull old mulch, check the soil underneath, and lay a fresh layer at the right depth so it holds color and blocks weeds through summer.';
const MEASURE = 'We measure the depth rather than guess.';
const AERATION = 'Our fall aeration special helps loosen compacted soil so water, air and nutrients can reach the roots.';

test('2. the sentences Codex found are each held as claims the business never gave, and are fixable', () => {
  for (const s of [TREES, MULCH, MEASURE, AERATION]) {
    const hit = CHECKS.no_invented_proof(s, ctx);
    assert.ok(hit, s);
    assert.equal(hit.fixable, true, s);
  }
});

test('2. what the business does list, and plain advice with no "we", is never held', () => {
  for (const s of ['We mow every week and clean up in spring.', 'We install mulch for homeowners in Bismarck.', 'We handle irrigation tune-ups and snow plowing.',
    'Call us today to book your tune-up.', 'Mulch two to three inches deep and it will block most weeds through summer.', 'A good rule is to wrap young maple trunks before the first hard freeze.']) {
    assert.equal(CHECKS.no_invented_proof(s, ctx), null, s);
  }
});

test('2. a business that lists tree care may say it does tree care; with no details read at all nothing is judged', () => {
  const trees = checkContext({ fields: { ...brief.fields, services: field([{ name: 'Tree and shrub care' }, { name: 'Mulch Installation' }]), description: field('We wrap trunks, install guards and pull old mulch.') } });
  assert.equal(inventedPractice(TREES, trees), null);
  assert.equal(inventedPractice(TREES, {}), null, 'a caller that cannot read the details judges nothing');
});

test('2. the writer rewrites each flagged sentence into general advice (one pass), or the sentence goes; nothing is left to hold', async () => {
  const draft = { title: 'Getting Your Lawn Ready for Winter', meta_description: 'What to do before the freeze.', body_markdown: `## Around the lawn\n\n${TREES}\n\nSnow cover gives rodents a tunnel to young trees.\n\n${MULCH} ${MEASURE}` };
  const opts = { contentType: 'blog_post', brief, checkNames: ['no_invented_proof'], checkCtx: ctx, escalationCtx: {} };
  const found = findProblems(draft, opts);
  assert.ok(found.some((p) => /wrap the trunks/.test(p.sentence)));
  assert.ok(found.some((p) => /pull old mulch/.test(p.sentence)));
  assert.ok(found.some((p) => /measure the depth/.test(p.sentence)));
  assert.ok(found.every((p) => p.fixable));
  const told = [];
  const out = await fixDraft(draft, { ...opts, callModel: async ({ userTurn }) => {
    told.push(userTurn);
    return JSON.stringify({ items: [...userTurn.matchAll(/SENTENCE (\d+)\nPROBLEM: ([^\n]*)\nTEXT: ([^\n]*)/g)].map((m) => ({ id: Number(m[1]), text: /measure/.test(m[3]) ? '' : 'A good rule is to guard young trunks against frost cracks.' })) });
  } });
  assert.equal(out.remaining.length, 0, JSON.stringify(out.remaining));
  assert.doesNotMatch(out.draft.body_markdown, /We wrap|We pull|We measure/);
  assert.match(told[0], /makes no claim about what the business did or does/);
});

test('2. the writer is told, in the system rules and in the facts it is given, to claim only the listed services', () => {
  const sys = buildSystemPrefix({ contentType: 'blog_post' });
  const prefix = Array.isArray(sys) ? sys.map((p) => p.text || p).join('\n') : String(sys);
  assert.match(prefix, /ONLY the services listed under WHAT THE\s+BUSINESS SELLS/);
  const turn = buildUserTurn({ topic: { keyword: 'mulch' }, brief: { whatWeSell: ['Mulch Installation'], approvedOffers: [], approvedProof: [] } });
  assert.match(turn, /WHAT THE BUSINESS DOES: only the services above/);
});
