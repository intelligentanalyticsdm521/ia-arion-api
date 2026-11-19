// test/cold-sender-steps.test.mjs — lib/coldSenderSteps.js stepsOf: where a cold
// sending domain's setup REALLY is (Brandon 17 Nov 2026: the card said
// "Success! ... up to 48 hours" for 15 days while nobody worked on it). One
// test per row of the scope's section 5
// (SCOPE_COLD_SENDER_DO_IT_IN_THE_PORTAL_2026-11-17) and per state of the
// approved mockup (walks/MOCKUP_COLD_SENDER_CARD_2026-11-17.html, A to I).
// PURE: no clock, no database, no network.
//
// RED on review/1117 8e5d024: lib/coldSenderSteps.js and stepsOf do not exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepsOf, limitAt, addBusinessHours, ticketRef, namesPending, MACHINE_LIMIT_MS } from '../lib/coldSenderSteps.js';
import * as coldSender from '../lib/coldSender.js';

const H = 3600 * 1000;
const T = (s) => Date.parse(s);
const NOW = T('2026-11-17T20:14:00Z'); // a Tuesday
const row = (over = {}) => ({
  cold_sender_domain_id: 7, tenant_id: '11111111-2222-3333-4444-555555555555', domain: 'acmeplumbing.net', plan_key: 'authority',
  status: 'payment_pending', owner_name: 'Dana Reyes', reply_to: 'dana@acmeplumbing.com', mailbox_names: null, last_error: null,
  purchased_at: '2026-11-17T20:10:00Z', updated_at: '2026-11-17T20:10:00Z', step_since: '2026-11-17T20:10:00Z', step_tries: 0,
  auto_setup: false, names_confirmed_at: '2026-11-17T20:10:00Z', ...over,
});
const states = (s) => s.steps.map((x) => x.state);

test('stepsOf is reachable from lib/coldSender.js too (the scope names it there)', () => {
  assert.equal(coldSender.stepsOf, stepsOf);
});

test('A. payment_pending: step 1 is being worked on by us, the other four have not started', () => {
  const s = stepsOf(row(), [], null, NOW);
  assert.equal(s.current, 1);
  assert.equal(s.state, 'setting_up');
  assert.deepEqual(states(s), ['working', 'todo', 'todo', 'todo', 'todo']);
  assert.equal(s.steps[0].waiting_on, 'us');
  assert.equal(s.stuck, false);
  // the planned mailboxes are listed before they exist
  assert.deepEqual(s.steps[3].addresses.map((a) => a.address), ['dana@acmeplumbing.net', 'dana.reyes@acmeplumbing.net', 'dreyes@acmeplumbing.net']);
  assert.equal(s.steps[3].planned, 3);
  assert.equal(s.steps[4].reply_to, 'dana@acmeplumbing.com');
});

test('B. purchased: step 1 done with its time, step 2 being worked on', () => {
  const s = stepsOf(row({ status: 'purchased', registered_at: '2026-11-17T20:14:00Z', step_since: '2026-11-17T20:14:00Z' }), [], null, NOW);
  assert.equal(s.current, 2);
  assert.deepEqual(states(s), ['done', 'working', 'todo', 'todo', 'todo']);
  assert.equal(s.steps[0].done_at, '2026-11-17T20:14:00.000Z');
  assert.equal(s.state, 'setting_up');
});

test('C. purchased + a records error: step 2 is a problem being retried, with the tries and when a ticket would open', () => {
  const s = stepsOf(row({ status: 'purchased', registered_at: '2026-11-17T20:14:00Z', step_since: '2026-11-17T20:14:00Z', step_tries: 3, last_error: 'DNS: 422 zone locked' }), [], null, T('2026-11-17T20:34:00Z'));
  assert.equal(s.state, 'retrying');
  assert.equal(s.steps[1].state, 'problem');
  assert.equal(s.steps[1].retrying, true);
  assert.equal(s.steps[1].tries, 3);
  assert.equal(s.steps[1].limit_at, '2026-11-17T22:14:00.000Z', 'machine steps: 2 hours');
  assert.equal(s.stuck, false);
  // the vendor's words never ride along
  assert.ok(!JSON.stringify(s).includes('zone locked'));
});

test('D. dns_set / needs_mail_order under the limit: step 3 waits on our team, not on the owner', () => {
  for (const status of ['dns_set', 'needs_mail_order']) {
    const s = stepsOf(row({ status, registered_at: '2026-11-17T20:14:00Z', dns_set_at: '2026-11-17T20:14:30Z', step_since: '2026-11-17T20:14:30Z', last_error: 'No mail order on the domain yet' }), [], null, T('2026-11-17T21:04:00Z'));
    assert.equal(s.current, 3, status);
    assert.equal(s.state, 'waiting_team');
    assert.deepEqual(states(s), ['done', 'done', 'waiting', 'todo', 'todo']);
    assert.equal(s.steps[2].waiting_on, 'team');
    assert.equal(s.steps[2].since, '2026-11-17T20:14:30.000Z');
    assert.equal(s.stuck, false);
    assert.equal(s.ticket, null);
  }
});

test("E. needs_mail_order past one business day (IA's own row): stuck, a problem on step 3, the ticket when there is one", () => {
  // IA's production row: no step times (bought before migration 177), waiting since updated_at 13 Nov.
  const ia = row({ domain: 'intelligentanalyticsdm.net', owner_name: 'Brandon Sheriff', status: 'needs_mail_order', purchased_at: '2026-11-02T15:45:00Z', updated_at: '2026-11-13T17:23:00Z', step_since: null, mailbox_names: '["brandon","brandon.sheriff","bsheriff"]', last_error: 'No mail order on the domain yet' });
  const s = stepsOf(ia, [], null, NOW);
  assert.equal(s.state, 'stuck');
  assert.equal(s.stuck, true);
  assert.equal(s.steps[2].state, 'problem');
  assert.equal(s.steps[2].since, '2026-11-13T17:23:00.000Z', 'without step_since it counts from the last change');
  assert.equal(s.steps[0].done_at, '2026-11-02T15:45:00.000Z');
  assert.equal(s.ticket, null);
  assert.equal(s.ticket_pending, true, 'past the limit and no ticket yet: the card may not claim one');
  const withTicket = stepsOf({ ...ia, stuck_ticket_ref: '7F3A2C1B-0000-4000-8000-000000000001', stuck_ticket_at: '2026-11-14T17:23:00Z', stuck_ticket_step: 3 }, [], null, NOW);
  assert.deepEqual(withTicket.ticket, { id: '7F3A2C1B-0000-4000-8000-000000000001', ref: '7F3A2C1B', opened_at: '2026-11-14T17:23:00.000Z', step: 3 });
  assert.equal(withTicket.ticket_pending, false);
  assert.deepEqual(withTicket.steps[3].addresses.map((a) => a.address), ['brandon@intelligentanalyticsdm.net', 'brandon.sheriff@intelligentanalyticsdm.net', 'bsheriff@intelligentanalyticsdm.net']);
});

test('the limits: machines 2 hours; our team one business day with the weekend skipped; the owner never', () => {
  assert.equal(MACHINE_LIMIT_MS, 2 * H);
  for (const n of [1, 2, 4]) assert.equal(limitAt(n, NOW), NOW + 2 * H);
  // Friday 3 PM UTC + one business day = Monday 3 PM UTC
  assert.equal(new Date(addBusinessHours(T('2026-11-20T15:00:00Z'))).toISOString(), '2026-11-23T15:00:00.000Z');
  // Tuesday -> Wednesday
  assert.equal(new Date(limitAt(3, T('2026-11-17T15:00:00Z'))).toISOString(), '2026-11-18T15:00:00.000Z');
  // started on a Saturday: the day starts counting Monday 00:00
  assert.equal(new Date(limitAt(3, T('2026-11-21T10:00:00Z'))).toISOString(), '2026-11-24T00:00:00.000Z');
  assert.equal(limitAt(5, NOW), null);
  // Friday evening, read on Sunday: not stuck yet
  const fri = row({ status: 'needs_mail_order', step_since: '2026-11-20T22:00:00Z' });
  assert.equal(stepsOf(fri, [], null, T('2026-11-22T23:00:00Z')).stuck, false);
  assert.equal(stepsOf(fri, [], null, T('2026-11-23T22:00:01Z')).stuck, true);
});

test('F. email on, mailboxes being made: step 3 done, step 4 working with 1 of 3 made and each address marked', () => {
  const r = row({ status: 'needs_mail_order', mail_order_id: 'OR1', registered_at: '2026-11-02T15:50:00Z', dns_set_at: '2026-11-02T15:51:00Z', mail_on_at: '2026-11-17T20:40:00Z', step_since: '2026-11-17T20:40:00Z' });
  const s = stepsOf(r, [{ address: 'dana@acmeplumbing.net', forwarder_id: 'FW1', forwarder_confirmed: false }], null, T('2026-11-17T20:41:00Z'));
  assert.equal(s.current, 4);
  assert.equal(s.state, 'setting_up');
  assert.deepEqual(states(s), ['done', 'done', 'done', 'working', 'todo']);
  assert.equal(s.steps[2].done_at, '2026-11-17T20:40:00.000Z');
  assert.equal(s.steps[3].made, 1);
  assert.equal(s.steps[3].planned, 3);
  assert.deepEqual(s.steps[3].addresses.map((a) => a.made), [true, false, false]);
});

test('a refused mailbox: step 4 is a problem being retried and names the mailbox, never the vendor words', () => {
  const r = row({ status: 'needs_mail_order', mail_order_id: 'OR1', mail_on_at: '2026-11-17T20:40:00Z', step_since: '2026-11-17T20:40:00Z', step_tries: 2, last_error: 'Mailbox dana.reyes@acmeplumbing.net: 422 mailbox quota exceeded' });
  const s = stepsOf(r, [{ address: 'dana@acmeplumbing.net' }], null, T('2026-11-17T21:00:00Z'));
  assert.equal(s.state, 'retrying');
  assert.equal(s.steps[3].state, 'problem');
  assert.equal(s.steps[3].refused, 'dana.reyes@acmeplumbing.net');
  assert.ok(!JSON.stringify(s).includes('quota exceeded'));
  // past 2 hours it is stuck
  assert.equal(stepsOf(r, [], null, T('2026-11-17T22:40:01Z')).state, 'stuck');
});

test("the owner's caveat: an automatic setup waits on the OWNER for the mailbox names at step 4, and that is never stuck", () => {
  const auto = row({ auto_setup: true, names_confirmed_at: null, status: 'needs_mail_order', mail_order_id: 'OR1', mail_on_at: '2026-11-10T20:40:00Z', step_since: '2026-11-10T20:40:00Z' });
  assert.equal(namesPending(auto), true);
  const s = stepsOf(auto, [], null, NOW); // a week later
  assert.equal(s.state, 'waiting_names');
  assert.equal(s.names_pending, true);
  assert.equal(s.steps[3].state, 'waiting');
  assert.equal(s.steps[3].waiting_on, 'you');
  assert.equal(s.stuck, false, 'waiting on the owner never opens a ticket');
  assert.deepEqual(s.planned_names, ['dana', 'dana.reyes', 'dreyes'], 'the suggestions the card prefills');
  // asked from step 1 on, so the owner can answer early
  assert.equal(stepsOf(row({ auto_setup: true, names_confirmed_at: null }), [], null, NOW).names_pending, true);
  // confirmed: the owner's names, no longer pending
  const done = stepsOf({ ...auto, names_confirmed_at: '2026-11-17T20:00:00Z', mailbox_names: '["sales","dana","hello"]', step_since: '2026-11-17T20:00:00Z' }, [], null, NOW);
  assert.equal(done.names_pending, false);
  assert.deepEqual(done.steps[3].addresses.map((a) => a.address), ['sales@acmeplumbing.net', 'dana@acmeplumbing.net', 'hello@acmeplumbing.net']);
  // a setup the owner OK'd on the card never asks again
  assert.equal(namesPending(row()), false);
});

const BOXES = (confirmed) => ['dana', 'dana.reyes', 'dreyes'].map((l, i) => ({ address: `${l}@acmeplumbing.net`, forwarder_id: `FW${i}`, forwarder_confirmed: confirmed[i] }));
const ACTIVE = { status: 'active', mail_order_id: 'OR1', registered_at: '2026-11-17T20:14:00Z', dns_set_at: '2026-11-17T20:14:30Z', mail_on_at: '2026-11-17T20:40:00Z', active_at: '2026-11-17T20:42:00Z', step_since: '2026-11-17T20:42:00Z' };

test("G. active, the owner's confirmation not clicked: ready to send, step 5 waits on the owner, never stuck", () => {
  const s = stepsOf(row(ACTIVE), BOXES([false, false, false]), null, T('2026-12-20T00:00:00Z'));
  assert.equal(s.state, 'waiting_owner');
  assert.equal(s.current, 5);
  assert.deepEqual(states(s), ['done', 'done', 'done', 'done', 'waiting']);
  assert.equal(s.steps[4].waiting_on, 'you');
  assert.equal(s.steps[4].confirmed, 0);
  assert.equal(s.steps[4].total, 3);
  assert.equal(s.steps[4].sent_at, '2026-11-17T20:42:00.000Z');
  assert.equal(s.stuck, false);
  // one of three clicked; a fresh read from the mail host wins over the kept value
  const fresh = [{ mailbox: { address: 'dana@acmeplumbing.net' }, destination: 'Dana@AcmePlumbing.com', is_confirmed: true }, { mailbox: { address: 'dana@acmeplumbing.net' }, destination: 'coldreply+0123456789abcdef@in.example.com', is_confirmed: false }];
  assert.equal(stepsOf(row(ACTIVE), BOXES([false, false, false]), fresh, NOW).steps[4].confirmed, 1);
});

test('H. active and confirmed: ready, nothing current, every step done', () => {
  const s = stepsOf(row(ACTIVE), BOXES([true, true, true]), null, NOW);
  assert.equal(s.state, 'ready');
  assert.equal(s.current, null);
  assert.ok(s.steps.every((x) => x.state === 'done'));
  assert.equal(s.steps[3].done_at, '2026-11-17T20:42:00.000Z');
  // a row made before the confirmation was kept (never read): ready as today, no false "waiting on you"
  assert.equal(stepsOf(row(ACTIVE), BOXES([null, null, null]), null, NOW).state, 'ready');
  // no reply inbox: nothing to confirm
  assert.equal(stepsOf(row({ ...ACTIVE, reply_to: null }), [{ address: 'dana@acmeplumbing.net', forwarder_id: null }], null, NOW).state, 'ready');
});

test('I. failed: stopped at the step its ticket was for, with the ticket; nothing is "being worked on"', () => {
  const s = stepsOf(row({ status: 'failed', registered_at: '2026-11-17T20:14:00Z', dns_set_at: '2026-11-17T20:14:30Z', updated_at: '2026-12-01T20:14:00Z', stuck_ticket_ref: '7f3a2c1b-aaaa-4bbb-8ccc-000000000002', stuck_ticket_at: '2026-11-17T20:14:00Z', stuck_ticket_step: 3 }), [], null, T('2026-12-02T00:00:00Z'));
  assert.equal(s.state, 'stopped');
  assert.equal(s.stopped, true);
  assert.equal(s.current, 3);
  assert.deepEqual(states(s), ['done', 'done', 'stopped', 'todo', 'todo']);
  assert.equal(s.stopped_at, '2026-12-01T20:14:00.000Z');
  assert.equal(s.ticket.ref, '7F3A2C1B');
  assert.equal(s.stuck, false);
  assert.equal(s.names_pending, false);
});

test('ticketRef: the first eight characters, upper case; no row, no steps', () => {
  assert.equal(ticketRef('91c0d2aa-1111-2222-3333-444444444444'), '91C0D2AA');
  assert.equal(stepsOf(null, [], null, NOW), null);
});

// 19 Nov 2026 (D-COLD-STEP4-THREW-SHOWS-WORKING, found clicking on the spare stack): the carry-on THREW making the
// mailboxes (last_error "carry-on: threw: ..."), and step 4 still read "hello@ and team@ are being made now." Any
// failed last try on step 4 is a problem being retried, named by the mailboxes not made yet; never the error words.
test('step 4: a last try that threw (not a refused mailbox) is a problem being retried, not "being made now"', () => {
  const r = row({ status: 'needs_mail_order', mail_order_id: 'OR1', mail_on_at: '2026-11-17T20:40:00Z', step_since: '2026-11-17T20:40:00Z', step_tries: 1, last_error: "carry-on: threw: Cannot insert duplicate key row in object 'arion.cold_sender_mailbox'" });
  const s = stepsOf(r, [], null, T('2026-11-17T21:00:00Z'));
  assert.equal(s.state, 'retrying');
  assert.equal(s.steps[3].state, 'problem');
  assert.equal(s.steps[3].retrying, true);
  assert.equal(s.steps[3].refused, null);
  assert.ok(!JSON.stringify(s).includes('duplicate key'));
  // the step-3 wait words are not a step-4 failure
  const waiting = row({ status: 'needs_mail_order', mail_order_id: 'OR1', mail_on_at: '2026-11-17T20:40:00Z', step_since: '2026-11-17T20:40:00Z', last_error: null });
  assert.equal(stepsOf(waiting, [], null, T('2026-11-17T21:00:00Z')).steps[3].state, 'working');
});
