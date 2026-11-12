// test/content-finished-email.test.mjs — "ARION finished your content: N
// items to review" (Brandon, 27 Oct 2026). ONE email per business per
// finished batch, only when something new waits in Needs you, through the
// preference gate and LUMEN's templated email door (a fake door here).

import "./helpers/hermetic-env.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  notifyContentFinished, finishedWords, batchKey, needsYouUrl, FINISHED_OUTCOME, FINISHED_TEMPLATE_KEY, FINISHED_CATEGORY,
} from '../lib/contentAgent/finishedEmail.js';
import { GateUnavailable } from '../lib/notificationGate.js';
import { enqueue, _resetBatches } from '../lib/contentPlan/writer.js';
import { runTick } from '../lib/contentAgent/tick.js';
import { fakeJobsOn, fakeBriefFor } from './helpers/team-job-fakes.mjs';

const T = 'a1111111-1111-4111-8111-111111111111';
const IA = '8C9527B9-8999-4B31-A306-F3D4CCC39FBD';
const O = (n) => `d444444${n}-4444-4444-8444-444444444444`;
const I = (n) => `c333333${n}-3333-4333-8333-333333333333`;

/** A pool that answers by `answer(text, params)`, records every query, and holds the claim table. */
function fakePool(answer = () => null) {
  const queries = [];
  const claims = new Set();
  return {
    queries, claims,
    request() {
      const params = {};
      const req = {
        input(n, _t, v) { params[n] = v; return req; },
        async query(text) {
          queries.push({ text, params: { ...params } });
          if (/INSERT INTO arion\.content_finished_notice/.test(text)) {
            if (claims.has(params.k)) throw Object.assign(new Error('dup'), { number: 2627 });
            claims.add(params.k);
            return { recordset: [], rowsAffected: [1] };
          }
          if (/DELETE FROM arion\.content_finished_notice/.test(text)) { claims.delete(params.k); return { recordset: [] }; }
          const rows = answer(text, params);
          if (rows) return { recordset: rows, rowsAffected: [rows.length] };
          if (/@@ROWCOUNT AS affected/.test(text)) return { recordset: [{ affected: 1 }] };
          if (/OUTPUT INSERTED\.run_id/.test(text)) return { recordset: [{ run_id: `run-${queries.length}` }] };
          return { recordset: [] };
        },
      };
      return req;
    },
  };
}

const ENV = { LUMEN_API_BASE_URL: 'https://lumen.test', LUMEN_EMAIL_INTERNAL_TOKEN: 'x', PORTAL_BASE_URL: 'https://portal.test' };

/** The fake door and gate; `sent` records every email. */
function doors({ allowed = true, gateThrows = false, sendOk = true, rows = null } = {}) {
  const sent = [];
  const gated = [];
  return {
    sent, gated,
    deps: {
      canSend: async (a) => { gated.push(a); if (gateThrows) throw new GateUnavailable('platform_unreachable'); return { allowed, reason: allowed ? null : 'opted_out' }; },
      send: async (a) => { sent.push(a); return sendOk ? { ok: true } : { ok: false, error: 'lumen_http_500' }; },
      ownerEmail: async () => 'owner@acme.example',
      businessName: async () => 'Acme Yard',
      ...(rows ? { readBatch: async (_p, _t, ids) => rows.filter((r) => ids.includes(r.output_id)) } : {}),
    },
  };
}

const ROWS = [
  { output_id: O(1), content_type: 'blog_post', review_status: 'pending' },
  { output_id: O(2), content_type: 'blog_post', review_status: 'pending' },
  { output_id: O(3), content_type: 'social_post', review_status: 'escalated' },
  { output_id: O(4), content_type: 'social_post', review_status: 'approved' },
];

/* ── the words ─────────────────────────────────────────────────────────── */

test('the email counts what waits, by type, and the link opens ARION > Needs you', () => {
  const w = finishedWords(ROWS, 1);
  assert.equal(w.total, 4, '3 drafts waiting + 1 planned piece waiting for answers; the one that went out is not counted');
  assert.equal(w.items_words, '4 items');
  assert.equal(w.written, '2 blog posts, 2 social posts and 1 planned piece that needs your answers first');
  assert.match(w.automatic_line, /^1 piece already went out by itself/);
  assert.equal(finishedWords([ROWS[0]]).items_words, '1 item');
  assert.equal(needsYouUrl(ENV), 'https://portal.test/app/services/argus_agent_arion?tab=needs-you');
  for (const s of [w.items_words, w.written, w.automatic_line]) assert.doesNotMatch(s, /tenant/i);
});

test('the batch key is the business and the exact set of items, in any order', () => {
  assert.equal(batchKey(T, [O(1), O(2)]), batchKey(T.toUpperCase(), [O(2), O(1).toUpperCase()]));
  assert.notEqual(batchKey(T, [O(1)]), batchKey(T, [O(1), O(2)]));
  assert.ok(batchKey(T, [O(1)]).length <= 120);
});

/* ── one email, through the gate, once ─────────────────────────────────── */

test('a finished batch sends ONE transactional email from Intelligent Analytics, through the gate', async () => {
  const pool = fakePool();
  const d = doors({ rows: ROWS });
  const out = await notifyContentFinished({ pool, tenantId: T, outputIds: ROWS.map((r) => r.output_id), source: 'run', env: ENV, deps: d.deps });
  assert.equal(out.outcome, FINISHED_OUTCOME.SENT);
  assert.equal(d.sent.length, 1);
  assert.deepEqual(d.gated[0], { tenantId: T, channel: 'email', to: 'owner@acme.example', categoryKey: FINISHED_CATEGORY });
  const m = d.sent[0];
  assert.equal(m.templateKey, FINISHED_TEMPLATE_KEY);
  assert.equal(m.tenantId.toUpperCase(), IA, 'sent from Intelligent Analytics');
  assert.equal(m.recipientEmail, 'owner@acme.example');
  assert.equal(m.context.arion.items_words, '3 items');
  assert.equal(m.context.arion.needs_you_url, 'https://portal.test/app/services/argus_agent_arion?tab=needs-you');
  assert.equal(m.context.tenant.name, 'Acme Yard');
  assert.equal(m.options.escapeHtmlValues, true);
  assert.equal(m.options.campaignName, undefined, 'no campaign name: a system email never makes a Campaigns row');

  const again = await notifyContentFinished({ pool, tenantId: T, outputIds: [...ROWS.map((r) => r.output_id)].reverse(), source: 'run', env: ENV, deps: d.deps });
  assert.equal(again.outcome, FINISHED_OUTCOME.DUPLICATE, 'the same batch is never emailed twice');
  assert.equal(d.sent.length, 1);
});

test('nothing waiting = no email (everything went out by itself, or nothing was written)', async () => {
  const d = doors({ rows: ROWS });
  const out = await notifyContentFinished({ pool: fakePool(), tenantId: T, outputIds: [O(4)], env: ENV, deps: d.deps });
  assert.equal(out.outcome, FINISHED_OUTCOME.NOTHING_WAITING);
  const none = await notifyContentFinished({ pool: fakePool(), tenantId: T, outputIds: [], env: ENV, deps: d.deps });
  assert.equal(none.outcome, FINISHED_OUTCOME.NOTHING_WAITING);
  assert.equal(d.sent.length, 0);
  assert.equal(d.gated.length, 0, 'the gate is not even asked');
});

test('the gate says no = no email; the gate cannot decide = held, no email', async () => {
  const pool = fakePool();
  const no = doors({ allowed: false, rows: ROWS });
  assert.equal((await notifyContentFinished({ pool, tenantId: T, outputIds: [O(1)], env: ENV, deps: no.deps })).outcome, FINISHED_OUTCOME.SUPPRESSED);
  assert.equal(no.sent.length, 0);
  const down = doors({ gateThrows: true, rows: ROWS });
  assert.equal((await notifyContentFinished({ pool, tenantId: T, outputIds: [O(1)], env: ENV, deps: down.deps })).outcome, FINISHED_OUTCOME.HELD);
  assert.equal(down.sent.length, 0);
  assert.equal(pool.claims.size, 0, 'a refused email claims nothing');
});

test('a send that fails gives the claim back, so the batch can be told later', async () => {
  const pool = fakePool();
  const d = doors({ sendOk: false, rows: ROWS });
  assert.equal((await notifyContentFinished({ pool, tenantId: T, outputIds: [O(1)], env: ENV, deps: d.deps })).outcome, FINISHED_OUTCOME.SEND_FAILED);
  assert.equal(pool.claims.size, 0);
});

test('a claim that cannot be written sends nothing (an email twice is worse than one missing)', async () => {
  const pool = fakePool();
  pool.request = ((orig) => function () {
    const r = orig.call(pool);
    const q = r.query;
    r.query = async (text) => { if (/INSERT INTO arion\.content_finished_notice/.test(text)) throw new Error("Invalid object name 'arion.content_finished_notice'"); return q(text); };
    return r;
  })(pool.request);
  const d = doors({ rows: ROWS });
  assert.equal((await notifyContentFinished({ pool, tenantId: T, outputIds: [O(1)], env: ENV, deps: d.deps })).outcome, FINISHED_OUTCOME.CLAIM_UNAVAILABLE);
  assert.equal(d.sent.length, 0);
});

/* ── the month plan's "Write these drafts": after the LAST row only ───────── */

function planPool() {
  return fakePool((text, p) => {
    if (/SET status = 'drafting'/.test(text)) return [{ affected: 1 }];
    if (/FROM arion\.content_plan_item i\s+LEFT JOIN/.test(text)) {
      return [{ item_id: p.id, tenant_id: T, role_key: 'arion.social', plan_month: '2026-11', planned_at: new Date('2026-11-03T16:00:00Z'),
        content_type: 'social_post', label: 'Tip', topic: 'Leaves', keyword: 'leaves', brief: 'b', channels_json: '["facebook"]', status: 'drafting' }];
    }
    return null;
  });
}

test('the plan queue emails once, after its last row, with every draft of the batch', async () => {
  _resetBatches();
  const pool = planPool();
  let written = 0;
  const finished = [];
  const deps = {
    env: {},
    briefFor: async () => ({ ok: true, brief: { version: 1, fields: { services: { set: true, value: ['Mowing'] } } } }),
    jobsOn: async () => ({ ok: true, on: new Map([[T.toUpperCase(), new Map([['arion.social', { playbook: { version: 1, def: (await import('./helpers/team-job-fakes.mjs')).STARTERS['arion.social'] } }]])]]) }),
    loadLayers: async () => ({ knowledge: { ok: true, playbookMd: '' }, timeZone: 'America/Chicago' }),
    runCycle: async () => { written += 1; return { status: 'completed', drafted: 1, outputIds: [O(written)], alerts: [] }; },
    makeFeaturedImage: async () => ({ ok: true }),
    notifyFinished: async (a) => { finished.push({ ...a, writtenSoFar: written }); return { outcome: 'sent' }; },
  };
  const first = enqueue(pool, T, [I(1), I(2)], deps);
  const second = enqueue(pool, T, [I(3)], deps); // a second "Write these drafts" joins the same batch
  await first;
  assert.equal(finished.length, 0, 'nothing mid-batch: one row is still to write');
  await second;
  assert.equal(finished.length, 1, 'ONE email for the batch');
  assert.equal(finished[0].writtenSoFar, 3, 'sent after the last row, not before');
  assert.deepEqual(finished[0].outputIds, [O(1), O(2), O(3)]);
  assert.equal(finished[0].source, 'plan');
  assert.equal(finished[0].tenantId, T);
});

/* ── a weekly / flow run: once, after all the business's roles ────────────── */

const research = async () => ({ provider: 'none', capabilities: { provider: 'none' }, rows: [{ keyword: 'lawn care tips' }], detail: 'test' });
const ALL_ON = async (product, ids) => ({ product, owned: [...ids], off: [], unknown: [], undecided: false, error: null });

test('a run emails once after every role of the business has run, never for the chat\'s own piece', async () => {
  let n = 0;
  const order = [];
  const cycle = async (a) => { n += 1; order.push(`cycle:${a.jobKey}`); return { runId: `r${n}`, status: 'completed', outcome: 'selected', drafted: 1, escalated: 0, outputIds: [O(n)], costUsd: 0, alerts: [] }; };
  const finished = [];
  const notifyFinished = async (a) => { order.push('email'); finished.push(a); return { outcome: 'sent' }; };
  const base = {
    pool: fakePool(), env: {}, ownership: ALL_ON, notify: async () => [], doResearch: research,
    jobsOn: fakeJobsOn({ [T]: ['arion.blog', 'arion.social'] }), briefFor: fakeBriefFor(), cycle, notifyFinished,
    layersFor: async () => null,
  };
  const s = await runTick(base);
  assert.deepEqual(order, ['cycle:arion.blog', 'cycle:arion.social', 'email']);
  assert.deepEqual(finished[0].outputIds, [O(1), O(2)]);
  assert.equal(finished[0].source, 'run');
  assert.equal(s.finished.length, 1);

  finished.length = 0;
  await runTick({ ...base, ownerAsk: 'Write about leaves' });
  assert.equal(finished.length, 0, 'the chat asked for one piece: no email');

  const empty = async () => ({ runId: 'r', status: 'completed', outcome: 'nothing', drafted: 0, escalated: 0, outputIds: [], costUsd: 0, alerts: [] });
  await runTick({ ...base, cycle: empty });
  assert.equal(finished.length, 0, 'nothing written: no email');
});

test('no LUMEN door on this host: nothing is read, claimed or sent', async () => {
  const pool = fakePool();
  const out = await notifyContentFinished({ pool, tenantId: T, outputIds: [O(1)], env: {} });
  assert.equal(out.outcome, FINISHED_OUTCOME.NOT_CONFIGURED);
  assert.equal(pool.queries.length, 0);
});
