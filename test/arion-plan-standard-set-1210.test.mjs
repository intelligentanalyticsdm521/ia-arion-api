// test/arion-plan-standard-set-1210.test.mjs - D-ARION-PLAN-STANDARD-SET-1210 (DEV click test, 10 Dec 2026).
//
// Summit Lawn, Settings > IDA > Agents > ARION > Social Media: the banner said "Playbook: Version 1, the standard set"
// and Plan > Plan next month said "it has no Playbook". The banner reads the role's job description (the platform
// starter every role runs on: posts a week, the time, the steps, what is never done); the planner read only the owner's
// own Playbook (core.agent_document, none for Summit Lawn). The standard set says enough to plan a month from, and the
// writer already writes every planned piece from it, so the planner was the one reading the wrong thing: with no
// Playbook of the owner's own the month is planned from the standard set and the plan says so. Refused only with neither.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { standardPlaybookOf, planPlaybookFor, STANDARD_SET_NOTE } from '../lib/contentPlan/standardPlaybook.js';
import { proposePlan, PLAN_WORDS } from '../lib/contentPlan/planner.js';
import { STARTERS } from './helpers/team-job-fakes.mjs';

const T = '11111111-1111-1111-1111-111111111111';
const TZ = 'America/Chicago';
const NOW = new Date('2026-12-10T21:00:00Z');
const STARTER = { vars: {}, playbook: { version: 1, def: STARTERS['arion.social'] } };
const jobsOnWith = (job) => async () => ({ ok: true, on: new Map(job ? [[T.toUpperCase(), new Map([['arion.social', job]])]] : []) });
const noOwnPlaybook = () => ({ timeZone: TZ, covered: [], unread: [], knowledge: { ok: true, playbookMd: null, playbookSettings: {}, learningsMd: null, version: null } });

test('G1 the standard set reads as a Playbook: posts a week, the time, the steps; settings the plan checks use', () => {
  const std = standardPlaybookOf(STARTER);
  assert.equal(std.version, 1);
  assert.match(std.playbookMd, /the standard set \(version 1\)/);
  assert.match(std.playbookMd, /Posts a week: 2/);
  assert.match(std.playbookMd, /Time of day it goes out: 10:00/);
  assert.match(std.playbookMd, /1\. Picks a topic people near you search for/);
  assert.match(std.playbookMd, /not a posting day/);
  assert.deepEqual(std.playbookSettings, { posts_per_week: 2, post_time: '10:00' });
  // The business's own settings win over the job description's defaults.
  const own = standardPlaybookOf({ ...STARTER, vars: { posts_per_week: 4, post_time: '08:30' } });
  assert.deepEqual(own.playbookSettings, { posts_per_week: 4, post_time: '08:30' });
  assert.equal(standardPlaybookOf(null), null);
  assert.equal(standardPlaybookOf({ playbook: { version: 1, def: null } }), null);
});

test('G2 planPlaybookFor: the owner\'s own Playbook wins; else the standard set; null with neither or an unreadable knowledge', async () => {
  let asked = 0;
  const own = await planPlaybookFor({ tenantId: T, roleKey: 'arion.social', layers: { knowledge: { ok: true, playbookMd: '## Mine', playbookSettings: { post_days: ['tue'] } } }, deps: { jobsOn: async () => { asked += 1; return { ok: true, on: new Map() }; } } });
  assert.equal(own.standard, false);
  assert.equal(own.playbookMd, '## Mine');
  assert.equal(asked, 0, 'the job description is not read when the owner has their own');
  const std = await planPlaybookFor({ tenantId: T, roleKey: 'arion.social', layers: noOwnPlaybook(), deps: { jobsOn: jobsOnWith(STARTER) } });
  assert.equal(std.standard, true);
  assert.equal(std.version, 1);
  assert.equal(await planPlaybookFor({ tenantId: T, roleKey: 'arion.social', layers: noOwnPlaybook(), deps: { jobsOn: jobsOnWith(null) } }), null, 'role off: nothing to plan from');
  assert.equal(await planPlaybookFor({ tenantId: T, roleKey: 'arion.social', layers: noOwnPlaybook(), deps: { jobsOn: async () => ({ ok: false, error: 'down' }) } }), null);
  assert.equal(await planPlaybookFor({ tenantId: T, roleKey: 'arion.social', layers: { knowledge: { ok: false } }, deps: { jobsOn: jobsOnWith(STARTER) } }), null);
});

const planDeps = (over = {}) => {
  const asked = []; const saved = [];
  return {
    asked, saved,
    deps: {
      briefFor: async () => ({ ok: true, brief: {} }),
      loadLayers: async () => noOwnPlaybook(),
      connectedChannels: async () => ['facebook'],
      list: async () => [],
      readStyle: async () => null,
      reels: false,
      askForJson: async (a) => { asked.push(a); return { json: { items: [{ date: '2027-01-05', label: 'Tip', topic: 'Clear the walk before it freezes', keyword: 'sidewalk ice', brief: 'b', channels: ['facebook'] }], notes: [] } }; },
      save: async (_p, { items }) => { saved.push(...items); return items.map((i, n) => ({ ...i, id: `s${n}`, status: 'proposed' })); },
      jobsOn: jobsOnWith(STARTER),
      ...over,
    },
  };
};

test('G3 Plan next month with only the standard set plans the month from it (never "it has no Playbook") and says so', async () => {
  const { asked, saved, deps } = planDeps();
  const out = await proposePlan({ pool: {}, tenantId: T, roleKey: 'arion.social', month: '2027-01', now: NOW, deps });
  assert.equal(asked.length, 1, 'the planner ran');
  assert.match(asked[0].systemPrefix, /<<<PLAYBOOK[\s\S]*the standard set \(version 1\)[\s\S]*Posts a week: 2[\s\S]*PLAYBOOK>>>/);
  assert.match(asked[0].userTurn, /THE PLAYBOOK'S SETTINGS: \{"posts_per_week":2,"post_time":"10:00"\}/);
  assert.equal(saved.length, 1);
  assert.match(saved[0].planned_at, /^2027-01-05T16:00/, 'the standard set\'s 10:00 on the business\'s clock');
  assert.equal(out.notes[0], STANDARD_SET_NOTE(1));
  assert.match(out.notes[0], /Planned from the standard set \(version 1\)/);
});

test('G4 with neither a Playbook of the owner\'s own nor a standard set it is still refused, with the setup words', async () => {
  const { asked, deps } = planDeps({ jobsOn: jobsOnWith(null) });
  await assert.rejects(proposePlan({ pool: {}, tenantId: T, roleKey: 'arion.social', month: '2027-01', now: NOW, deps }), (e) => e.code === 'no_playbook' && e.status === 409 && e.message === PLAN_WORDS.noPlaybook);
  assert.equal(asked.length, 0);
});

test('G5 the owner\'s own Playbook is planned from as before, with no standard-set note', async () => {
  const { asked, deps } = planDeps({ loadLayers: async () => ({ ...noOwnPlaybook(), knowledge: { ok: true, playbookMd: '## Our way\nTuesdays.', playbookSettings: {} } }), jobsOn: async () => { throw new Error('never read'); } });
  const out = await proposePlan({ pool: {}, tenantId: T, roleKey: 'arion.social', month: '2027-01', now: NOW, deps });
  assert.match(asked[0].systemPrefix, /## Our way/);
  assert.doesNotMatch(asked[0].systemPrefix, /the standard set/);
  assert.ok(!out.notes.some((n) => /standard set/.test(n)));
});

// D-ARION-PLAN-AUDIT-USER-ID-1210 (the same DEV click, 10 Dec 2026): Plan next month made its model call, then the audit
// row's insert threw "Validation failed for parameter 'user_id'. Invalid GUID." (the DEV sign-in's id is "dev-<tenant>")
// and the paid plan was thrown away: "ARION couldn't plan the month. Something went wrong on our side."
import { auditUserId } from '../lib/argus/callWrapper.js';
test('G6 the audit row keeps a GUID user id and writes null for anything else, never a failed insert', () => {
  assert.equal(auditUserId('A0000001-0000-0000-0000-000000000001'), 'A0000001-0000-0000-0000-000000000001');
  assert.equal(auditUserId('dev-a0000001-0000-0000-0000-000000000001'), null);
  assert.equal(auditUserId(null), null);
  assert.equal(auditUserId(''), null);
});
