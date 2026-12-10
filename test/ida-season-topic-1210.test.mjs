// test/ida-season-topic-1210.test.mjs - D-ASK-IDA-SEASON-TOPIC-1210 (DEV click test, 10 Dec 2026).
//
// Ask IDA, Summit Lawn: "Write a social post about our gutter cleaning visits this month" made a social draft titled
// "Spring cleanup visits moving through Bismarck yards this month" on 10 December. Two causes, both in ARION:
//   1. The piece was not on the plan (no day), so the draft had no date at all ("Planned for null: ..."): only a piece the
//      owner asked for through Ask ARGUS was told today. The model guessed the season and wrote spring.
//   2. Gutter cleaning is not on the business's service list, and the prompt's only rule was "never write that we do a
//      service that is not listed ... or leave it out": the model left the topic out and wrote about Spring Cleanup.
// Fix: every draft is told today and the season it is written in (on the business's clock), a planned piece the season
// it goes out in, and the plan's TOPIC leads (never swapped for another service, offer or season).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildUserTurn, TOPIC_LEADS_RULE, seasonRule } from '../lib/contentAgent/drafting.js';
import { seasonOfDay, seasonOfMonth } from '../lib/contentAgent/ownerNotes.js';
import { draftPlanItem } from '../lib/contentPlan/writer.js';
import { STARTERS } from './helpers/team-job-fakes.mjs';

const T = 'a1111111-1111-4111-8111-111111111111';
const ITEM = 'c3333333-3333-4333-8333-333333333333';
const OUT = 'd4444444-4444-4444-8444-444444444444';
const TOPIC = 'Our gutter cleaning visits this month';

test('S1 the season follows the date: December is winter, never spring', () => {
  assert.equal(seasonOfDay('2026-12-10 (Thu)'), 'winter');
  assert.equal(seasonOfDay('2027-01-04'), 'winter');
  assert.equal(seasonOfDay('2027-03-15'), 'spring');
  assert.equal(seasonOfDay('2027-07-01'), 'summer');
  assert.equal(seasonOfDay('2027-10-01'), 'fall');
  assert.equal(seasonOfMonth(12), 'winter');
  assert.equal(seasonOfDay('no date'), null);
  assert.equal(seasonOfMonth(13), null);
});

test('S2 a December piece asked for in Ask IDA (not on the plan) is told today, winter, and that the owner\'s topic leads', () => {
  const turn = buildUserTurn({
    topic: { keyword: TOPIC, rationale: `Not on the plan yet: ${TOPIC}` },
    today: '2026-12-10 (Thu)',
    plan: { topic: TOPIC, brief: `Asked for in Ask IDA: ${TOPIC}`, whenWords: null, season: 'winter' },
  });
  assert.match(turn, /TODAY ON THE BUSINESS'S CLOCK: 2026-12-10 \(Thu\)/);
  assert.match(turn, /THE SEASON NOW: winter\. Write for winter: never for another season/);
  assert.doesNotMatch(turn, /Write for spring|THE SEASON IT GOES OUT IN/);
  assert.ok(turn.includes(TOPIC_LEADS_RULE), 'the topic-leads rule is in the prompt');
  assert.match(TOPIC_LEADS_RULE, /Never swap it for another service, offer or season/);
  assert.match(TOPIC_LEADS_RULE, /even when the topic is not in WHAT THE BUSINESS SELLS/);
  assert.doesNotMatch(turn, /Planned for null/);
  // The topic-leads rule comes after the TOPIC line it points at.
  assert.ok(turn.indexOf(`TOPIC: ${TOPIC}`) < turn.indexOf(TOPIC_LEADS_RULE));
});

test('S3 a piece planned for March and written in February is written for spring, and says both seasons', () => {
  const turn = buildUserTurn({
    topic: { keyword: 'spring cleanup', rationale: 'Planned for Tue 2 Mar, 10:00: Spring cleanup' },
    today: '2027-02-20 (Sat)',
    plan: { topic: 'Spring cleanup', whenWords: 'Tue 2 Mar, 10:00', season: 'spring' },
  });
  assert.match(turn, /THE SEASON NOW: winter\.\n/);
  assert.ok(turn.includes(`THE SEASON IT GOES OUT IN: spring. ${seasonRule('spring')}`));
  assert.doesNotMatch(turn, /Write for winter/);
});

test('S4 a draft with no plan and no day still gets today and its season (the weekly run)', () => {
  const turn = buildUserTurn({ topic: { keyword: 'snow removal tips' }, today: '2026-12-10 (Thu)' });
  assert.match(turn, /THE SEASON NOW: winter\. Write for winter/);
  assert.ok(!turn.includes(TOPIC_LEADS_RULE), 'no plan TOPIC line, so no rule pointing at it');
});

function rowPool(row) {
  const pool = {
    request() {
      const req = {
        input() { return req; },
        async query(text) {
          if (/SET status = 'drafting'/.test(text)) return { recordset: [{ affected: 1 }], rowsAffected: [1] };
          if (/FROM arion\.content_plan_item i\s+LEFT JOIN/.test(text)) return { recordset: [row], rowsAffected: [1] };
          if (/SELECT title, cover_image_prompt/.test(text)) return { recordset: [{ title: 'x', cover_image_prompt: 'y' }], rowsAffected: [1] };
          return { recordset: [], rowsAffected: [0] };
        },
      };
      return req;
    },
  };
  return pool;
}

test('S5 the writer gives an unplaced December social row "Not on the plan yet" (never "Planned for null") and the season winter', async () => {
  const row = {
    item_id: ITEM, tenant_id: T, role_key: 'arion.social', plan_month: '2026-12', planned_at: null,
    content_type: 'social_post', label: null, topic: TOPIC, keyword: TOPIC, brief: `Asked for in Ask IDA: ${TOPIC}`,
    channels_json: '[]', website_json: null, status: 'drafting', output_id: null, owner_input: false, first_draft_md: null, questions_json: null,
  };
  let args = null;
  const out = await draftPlanItem({
    pool: rowPool(row), tenantId: T, itemId: ITEM,
    deps: {
      env: {},
      now: () => new Date('2026-12-10T21:04:58Z'),
      briefFor: async () => ({ ok: true, brief: { version: 1, fields: { services: { set: true, value: ['Spring Cleanup', 'Snow Plowing'] } } } }),
      jobsOn: async () => ({ ok: true, on: new Map([[T.toUpperCase(), new Map([['arion.social', { playbook: { version: 1, def: STARTERS['arion.social'] } }]])]]) }),
      loadLayers: async () => ({ knowledge: { ok: true, playbookMd: null, playbookSettings: {}, learningsMd: null }, profile: {}, covered: [], sitePosts: [], unread: [], timeZone: 'America/Chicago' }),
      readStyle: async () => null,
      setAsideDraftFor: async () => null,
      runCycle: async (a) => { args = a; return { outputIds: [OUT] }; },
      makeSocialVisual: async () => ({ ok: true, by: 'test' }),
    },
  });
  assert.equal(out.outcome, 'drafted', out.words);
  assert.equal(args.plannedTopic.rationale, `Not on the plan yet: ${TOPIC}`);
  assert.equal(args.plan.season, 'winter');
  assert.equal(args.plan.topic, TOPIC);
});

test('S6 a row planned for a day takes the season of that day on the business\'s clock', async () => {
  const row = {
    item_id: ITEM, tenant_id: T, role_key: 'arion.social', plan_month: '2027-03', planned_at: new Date('2027-03-02T16:00:00Z'),
    content_type: 'social_post', label: 'Tip', topic: 'Spring cleanup', keyword: 'spring cleanup', brief: 'b',
    channels_json: '[]', website_json: null, status: 'drafting', output_id: null, owner_input: false, first_draft_md: null, questions_json: null,
  };
  let args = null;
  const out = await draftPlanItem({
    pool: rowPool(row), tenantId: T, itemId: ITEM,
    deps: {
      env: {}, now: () => new Date('2026-12-10T21:04:58Z'),
      briefFor: async () => ({ ok: true, brief: { version: 1, fields: { services: { set: true, value: ['Spring Cleanup'] } } } }),
      jobsOn: async () => ({ ok: true, on: new Map([[T.toUpperCase(), new Map([['arion.social', { playbook: { version: 1, def: STARTERS['arion.social'] } }]])]]) }),
      loadLayers: async () => ({ knowledge: { ok: true, playbookMd: null, playbookSettings: {} }, profile: {}, covered: [], sitePosts: [], unread: [], timeZone: 'America/Chicago' }),
      readStyle: async () => null, setAsideDraftFor: async () => null,
      runCycle: async (a) => { args = a; return { outputIds: [OUT] }; },
      makeSocialVisual: async () => ({ ok: true, by: 'test' }),
    },
  });
  assert.equal(out.outcome, 'drafted', out.words);
  assert.equal(args.plan.season, 'spring');
  assert.match(args.plannedTopic.rationale, /^Planned for Tue 2 Mar, 10:00 \(Tip\): Spring cleanup$/);
});
