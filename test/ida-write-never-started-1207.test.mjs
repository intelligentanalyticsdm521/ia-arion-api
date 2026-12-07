// D-IDA-WRITE-NEVER-STARTED (7 Dec 2026, production, Intelligent Analytics).
//
// Brandon in Ask IDA: "I need the actual written articles here. You write the first draft, then give me the 5-10
// questions then I provide answers and notes and you re-write it including the ending brandon's take section".
// IDA's write on his two December Take rows was held by unpickedTakes (Take topics offered 20 Nov, never picked) and
// nothing started. These checks use December's real rows and offered topics (read on production, SELECT only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeContentPlanRouter } from '../routes/arion/contentPlan.js';
import { matchOption, takeTopicsForAskedWrite, TAKE_WORDS } from '../lib/contentPlan/takeTopics.js';
import { cleanQuestions, QUESTION_LIMITS } from '../lib/contentPlan/ownerQuestions.js';
import { buildUserTurn } from '../lib/contentAgent/drafting.js';

const T = '8c9527b9-8999-4b31-a306-f3d4ccc39fbd';
const QUANTUM = 'b48a5a36-6895-4713-a8e4-ab354657eff6';
const FATIGUE = 'a3d090d6-37dd-476b-8483-c64687842590';
const OPTIONS = [
  { title: "Quantum Error Correction's Recent Breakthroughs, One Year Later", keyword: 'quantum error correction breakthroughs', angle: 'Follows up on the June 2026 original installment.' },
  { title: 'Why Decision Fatigue Might Be a Myth', keyword: 'decision fatigue research', angle: 'Recent psychology research questions ego depletion.' },
  { title: 'What Sleep Science Says About the Four-Day Workweek Debate', keyword: 'sleep science and productivity', angle: 'Ties to November.' },
  { title: 'Urban Heat Islands and Why Cities Feel Hotter Than They Should', keyword: 'urban heat islands', angle: 'Curiosity-driven science.' },
  { title: "Can AI Actually Be Creative, or Just Remix What It's Seen", keyword: 'ai and creativity research', angle: 'Timely.' },
];
const row = (id, at, topic, keyword) => ({
  item_id: id.toUpperCase(), status: 'proposed', role_key: 'arion.blog', label: "Brandon's Take", plan_month: '2026-12', planned_at: at,
  topic, keyword, brief: 'Part 1 research with real citations, then 5-8 questions to Brandon, then Part 2 first-person.', owner_input: true,
});
const ROWS = () => [
  row(QUANTUM, '2026-12-16T15:00:00.000Z', 'Quantum Computing series installment (continuing from the June 26, 2026 original)', 'quantum computing 2026 update'),
  row(FATIGUE, '2026-12-21T15:00:00.000Z', "Candidate topic pending Brandon's pick from 3-5 options (e.g. decision fatigue research, sleep science, urban heat islands, AI and creativity, the economics of attention) — placeholder pick: decision fatigue research", 'decision fatigue research'),
];

function router(deps = {}) {
  const r = makeContentPlanRouter({ getPool: async () => ({}), briefFor: async () => ({ ok: true, brief: {} }), deps: { planSchemaReady: async () => true, timeZoneFor: async () => 'America/Chicago', ...deps } });
  return async (method, path, { body = {} } = {}) => {
    const layer = r.stack.find((l) => l.route?.path === path && l.route.methods[method]);
    const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
    await layer.route.stack[0].handle({ params: {}, body, query: {}, tenant: { tenantId: T } }, res);
    return res;
  };
}

test('each Take row means the offered topic it names: Quantum -> the quantum one, the placeholder -> decision fatigue (named first)', () => {
  const [q, f] = ROWS();
  assert.equal(matchOption(q, OPTIONS), 0);
  assert.equal(matchOption(f, OPTIONS), 1);
  assert.equal(matchOption(f, OPTIONS, new Set([1])), 3, 'decision fatigue used: urban heat islands shares the most words');
  assert.equal(matchOption({ topic: 'Topic TBD', keyword: '' }, OPTIONS, new Set([0])), 1, 'no shared word: the first not used');
  assert.equal(matchOption({ topic: 'x' }, OPTIONS, new Set([0, 1, 2, 3, 4])), -1);
});

test('the owner asked in words: both held Take rows take their offered topics, the month counts as picked, Social is never read or changed', async () => {
  const rows = ROWS();
  const updates = []; const lists = []; let picked = null;
  const store = new Map(rows.map((r) => [r.item_id.toLowerCase(), { ...r }]));
  const out = await takeTopicsForAskedWrite({}, {
    tenantId: T, rows,
    deps: {
      read: async () => ({ options: OPTIONS, picked: null }),
      list: async (_p, a) => { lists.push(a.roleKey); return [...store.values()]; },
      updateItem: async (_p, a) => { updates.push(a); Object.assign(store.get(a.itemId), a.fields); return a.expectedStatus === 'proposed'; },
      savePicked: async (_p, a) => { picked = a.picked; },
    },
  });
  assert.deepEqual(out, { filled: [QUANTUM, FATIGUE], held: [] });
  assert.deepEqual(updates.map((u) => u.fields.topic), [OPTIONS[0].title, OPTIONS[1].title]);
  assert.ok(updates.every((u) => u.fields.owner_input === true && /owner asked for it to be written in Ask IDA/.test(u.fields.brief) && /Part 1 research/.test(u.fields.brief)));
  assert.deepEqual(picked, [0, 1]);
  assert.ok(lists.every((r) => r === 'arion.blog'), 'Social Media rows are never read or touched');
});

test('no offer yet: the Take stays held, with words that say why (never silent)', async () => {
  const out = await takeTopicsForAskedWrite({}, { tenantId: T, rows: ROWS(), deps: { read: async () => null, list: async () => { throw new Error('not read'); } } });
  assert.deepEqual(out, { filled: [], held: [QUANTUM, FATIGUE] });
});

test('POST /content-plan/write asked:true writes the held Take rows; the Plan tab button (no asked) still holds them', async () => {
  const rows = ROWS();
  const byId = (id) => rows.find((r) => r.item_id.toLowerCase() === id.toLowerCase());
  const run = async (body, fill) => {
    const sent = [];
    const tab = router({
      getItem: async (_p, _t, id) => byId(id),
      unpickedTakes: async () => [QUANTUM, FATIGUE],
      takeTopicsForAskedWrite: fill,
      writeItems: async ({ itemIds }) => { sent.push(...itemIds); return { accepted: itemIds, refused: [], done: Promise.resolve([]) }; },
    });
    const res = await tab('post', '/content-plan/write', { body });
    return { res, sent };
  };
  const asked = await run({ itemIds: [QUANTUM, FATIGUE], asked: true }, async (_p, a) => ({ filled: a.rows.map((r) => r.item_id.toLowerCase()), held: [] }));
  assert.equal(asked.res.code, 202);
  assert.deepEqual(asked.sent, [QUANTUM, FATIGUE]);
  assert.deepEqual(asked.res.body.data.refused, []);
  assert.match(asked.res.body.data.words, /2/);

  const button = await run({ itemIds: [QUANTUM, FATIGUE] }, async () => { throw new Error('the button never auto-fills'); });
  assert.deepEqual(button.sent, []);
  assert.deepEqual(button.res.body.data.refused.map((r) => r.words), [TAKE_WORDS.pickFirst, TAKE_WORDS.pickFirst]);

  const noOffer = await run({ itemIds: [QUANTUM, FATIGUE], asked: true }, async () => ({ filled: [], held: [QUANTUM, FATIGUE] }));
  assert.deepEqual(noOffer.sent, []);
  assert.deepEqual(noOffer.res.body.data.refused.map((r) => r.words), [TAKE_WORDS.noTopicYet, TAKE_WORDS.noTopicYet]);
});

test('questions: up to 10 are kept (Brandon: "5-10 questions")', () => {
  assert.equal(QUESTION_LIMITS.max, 10);
  assert.equal(cleanQuestions(Array.from({ length: 12 }, (_, i) => `${i + 1}. Question ${i + 1}?`)).length, 10);
});

test('the rewrite of a Take with answers carries the "## Brandon\'s Take" section; not without answers, not for a Take-day post', () => {
  const turn = (label, questions) => buildUserTurn({
    topic: { keyword: 'decision fatigue research' }, styleContext: '',
    plan: { label, topic: 'Why Decision Fatigue Might Be a Myth', ownerInput: true, firstDraft: 'Research part.', questions },
  });
  const answered = [{ q: 'Does it match your days?', a: 'Not at all, I decide better late.' }];
  assert.match(turn("Brandon's Take", answered), /section headed exactly "## Brandon's Take"/);
  assert.match(turn('Brandon’s Take', answered), /"## Brandon's Take"/);
  assert.doesNotMatch(turn("Brandon's Take", [{ q: 'Q?', a: null }]), /THE OWNER'S SECTION/);
  assert.doesNotMatch(turn("Brandon's Take day", answered), /THE OWNER'S SECTION/);
  assert.doesNotMatch(turn('How-To', answered), /THE OWNER'S SECTION/);
});
