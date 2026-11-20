// D-IDA-RULES-NOT-IN-PLAYBOOK (code half, 20 Nov 2026): an owner's Take publish day gets a Social post promoting it.
// The social planner reads the blog plan's Take rows; when Blog plans after Social, the posts are added to the Social plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposePlan, addTakePostsToSocial } from '../lib/contentPlan/planner.js';
import { takesOf, missingTakePosts, isTakeRow } from '../lib/contentPlan/takeDays.js';
import { needsOwnerWords } from '../lib/contentAgent/openDraft.js';

const T = '11111111-1111-1111-1111-111111111111';
const TZ = 'America/New_York';
const NOW = new Date('2026-11-20T15:00:00Z');
const CH = ['facebook', 'instagram', 'linkedin', 'x'];
const blogRow = (id, planned_at, label, topic, keyword, extra = {}) => ({ id, status: 'proposed', planned_at, label, topic, keyword, website: { slug: `${keyword.replace(/ /g, '-')}-slug` }, ...extra });
const BLOG = [
  blogRow('b1', '2026-12-08T13:00:00Z', "Brandon's Take", 'Why AI will not replace your bookkeeper', 'ai bookkeeper'),
  blogRow('b2', '2026-12-10T13:00:00Z', 'How-To', 'Set up payroll', 'payroll setup'),
  blogRow('b3', '2026-12-22T13:00:00Z', 'Brandon’s Take', 'What small firms get wrong about dashboards', 'dashboard mistakes'),
  blogRow('b4', '2026-12-15T13:00:00Z', "Brandon's Take", 'Dropped idea', 'dropped idea', { status: 'removed' }),
];
const layers = (settings = { channels: ['linkedin', 'facebook'], post_times: ['10:00'] }) => ({
  timeZone: TZ, covered: [], unread: [], knowledge: { ok: true, playbookMd: '## Social', playbookSettings: settings },
});
const fakeDeps = ({ blog = BLOG, social = [], modelItems = [], asked = [], saved = [], added = [], connected = ['linkedin', 'facebook'] } = {}) => ({
  briefFor: async () => ({ ok: true, brief: {} }),
  loadLayers: async () => layers(),
  connectedChannels: async () => connected,
  list: async (_p, { roleKey }) => (roleKey === 'arion.blog' ? blog : social),
  askForJson: async (a) => { asked.push(a); return { json: { items: modelItems, notes: [] } }; },
  save: async (_p, { items }) => { saved.push(...items); return items.map((i, n) => ({ ...i, id: `s${n}`, status: 'proposed' })); },
  add: async (_p, { items }) => { added.push(...items); return items; },
});
const local = (iso) => new Date(iso).toLocaleString('en-CA', { timeZone: TZ, hour12: false }).slice(0, 10);

test('Take rows are found by the playbook label; removed rows and other pieces are not', () => {
  const takes = takesOf(BLOG, TZ);
  assert.deepEqual(takes.map((t) => t.date), ['2026-12-08', '2026-12-22']);
  assert.equal(isTakeRow({ label: 'How-To' }), false);
  assert.equal(isTakeRow({ label: "Brandon's Take day" }), false, 'the Social post about a Take is not a Take');
  assert.equal(needsOwnerWords({ label: "Brandon's Take day" }), false);
  assert.equal(needsOwnerWords({ label: "Brandon's Take" }), true, 'the Take itself still needs the owner words');
});

test('the Social planner puts a post on each Take day even when the model leaves them out, and tells the model the dates', async () => {
  const asked = []; const saved = [];
  const modelItems = [{ date: '2026-12-02', time: '10:00', label: 'Tip', topic: 'A tip', keyword: 'a tip', brief: 'b', channels: ['linkedin'] }];
  const out = await proposePlan({ pool: {}, tenantId: T, roleKey: 'arion.social', month: '2026-12', now: NOW, deps: fakeDeps({ asked, saved, modelItems }) });
  assert.match(asked[0].userTurn, /2026-12-08 - "Why AI will not replace your bookkeeper" - keyword "ai bookkeeper"/);
  assert.match(asked[0].userTurn, /2026-12-22/);
  assert.doesNotMatch(asked[0].userTurn, /Dropped idea/);
  const promo = saved.filter((i) => /Take day/.test(i.label));
  assert.deepEqual(promo.map((i) => local(i.planned_at)), ['2026-12-08', '2026-12-22']);
  assert.match(promo[0].topic, /Why AI will not replace your bookkeeper/);
  assert.match(promo[0].brief, /ai-bookkeeper-slug/);
  assert.deepEqual(promo[0].channels, ['linkedin', 'facebook']);
  assert.ok(Date.parse(promo[0].planned_at) > Date.parse('2026-12-08T13:00:00Z'), 'after the piece itself goes out');
  assert.equal(promo[0].owner_input, false);
  assert.equal(out.items.length, 3);
});

test('a Take day the model already planned is not doubled, and a day already in the Social plan is not either', async () => {
  const saved = [];
  const modelItems = [{ date: '2026-12-08', time: '11:00', label: "Brandon's Take day", topic: 'Read the new Take', keyword: 'read take', brief: 'b', channels: ['linkedin'] }];
  const social = [{ status: 'approved', planned_at: '2026-12-22T15:00:00Z', label: "Brandon's Take day", topic: 'x', keyword: 'y' }];
  await proposePlan({ pool: {}, tenantId: T, roleKey: 'arion.social', month: '2026-12', now: NOW, deps: fakeDeps({ saved, modelItems, social }) });
  assert.equal(saved.filter((i) => /Take day/.test(i.label)).length, 1, 'one model row, nothing added by code');
});

test('Blog planned after Social: the missing Take-day posts are ADDED to the Social plan (proposed), never replacing a row', async () => {
  const added = []; const saved = [];
  const social = [{ status: 'approved', planned_at: '2026-12-02T15:00:00Z', label: 'Tip', topic: 'A tip', keyword: 'a tip' }];
  const blogModel = [{ date: '2026-12-09', time: '08:00', label: "Brandon's Take", topic: 'A fresh Take', keyword: 'fresh take', brief: 'b', owner_input: true, website: { category: 'News' } }];
  const deps = fakeDeps({ added, saved, social, blog: [], modelItems: blogModel });
  const out = await proposePlan({ pool: {}, tenantId: T, roleKey: 'arion.blog', month: '2026-12', now: NOW, deps });
  assert.equal(saved.length, 1);
  assert.equal(added.length, 1);
  assert.equal(local(added[0].planned_at), '2026-12-09');
  assert.match(added[0].label, /Take day/);
  assert.ok(out.notes.some((n) => /Added 1 post to your Social plan/.test(n)));
});

test('Blog planned before any Social plan exists: nothing is added (Social reads the blog plan when it plans)', async () => {
  const added = [];
  const takes = takesOf(BLOG, TZ);
  const r = await addTakePostsToSocial({ pool: {}, tenantId: T, month: '2026-12', takes, tz: TZ, brief: {}, now: NOW, deps: fakeDeps({ added, social: [] }) });
  assert.equal(r.added, 0);
  assert.equal(added.length, 0);
});

test('a Take day that has passed, or with no connected account, is said and skipped', () => {
  const takes = takesOf(BLOG, TZ);
  const past = missingTakePosts({ takes, socialItems: [], tz: TZ, settings: { channels: ['linkedin'] }, connected: ['linkedin'], now: Date.parse('2026-12-09T00:00:00Z'), channelsList: CH });
  assert.equal(past.items.length, 1);
  assert.match(past.dropped[0], /already passed/);
  const none = missingTakePosts({ takes, socialItems: [], tz: TZ, settings: { channels: ['linkedin'] }, connected: [], now: NOW, channelsList: CH });
  assert.equal(none.items.length, 0);
  assert.equal(none.dropped.length, 2);
});
