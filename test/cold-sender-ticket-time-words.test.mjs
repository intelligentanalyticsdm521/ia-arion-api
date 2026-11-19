// test/cold-sender-ticket-time-words.test.mjs — the stuck ticket the OWNER can read
// (Consulting > Requests, "See the ticket" on the cold sender card) says when the step
// started in words on the business's own clock, never a raw ISO instant.
//
// Found clicking the card on the spare stack, 19 Nov 2026 (D-COLD-TICKET-RAW-TIME): the
// owner's ticket read "Waiting since: 2026-11-17T19:37:09.263Z (2 days)".
// RED on feat/cold-sender-card-1117 7f... (before the fix): the body carried toISOString().
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stuckTicket, sinceForOwner } from '../lib/coldSenderTickets.js';

const T = (s) => new Date(s).getTime();
const row = { cold_sender_domain_id: 7, domain: 'example.net', plan_key: 'growth', last_error: 'No mail order on the domain yet' };

test('the owner reads the start of the step on the business clock, with its zone', () => {
  const t = stuckTicket(row, 3, { sinceMs: T('2026-11-17T19:37:09.263Z'), now: T('2026-11-19T19:38:00Z'), businessName: 'Summit', timeZone: 'America/Chicago' });
  assert.match(t.body, /Waiting since: Nov 17, 2026, 1:37 PM CST \(2 days\)/);
  assert.doesNotMatch(t.body, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, 'no raw ISO instant in the owner-visible body');
});

test('another business keeps its own clock (Pacific)', () => {
  const t = stuckTicket(row, 3, { sinceMs: T('2026-11-17T19:37:09Z'), now: T('2026-11-19T19:38:00Z'), timeZone: 'America/Los_Angeles' });
  assert.match(t.body, /Nov 17, 2026, 11:37 AM PST/);
});

test('no zone or a nonsense zone falls back to a named clock, never the ISO text', () => {
  for (const tz of [undefined, null, 'Not/AZone']) {
    const s = sinceForOwner(T('2026-11-17T19:37:09Z'), tz);
    assert.match(s, /^Nov 17, 2026, \d{1,2}:37 (AM|PM) [A-Z]{2,5}$/);
  }
  assert.equal(sinceForOwner(NaN, 'America/Chicago'), 'unknown');
});

test('the dedupe key still uses the exact instant (one ticket per row per step per start)', () => {
  const t = stuckTicket(row, 3, { sinceMs: T('2026-11-17T19:37:09.263Z'), now: T('2026-11-19T19:38:00Z'), timeZone: 'America/Chicago' });
  assert.equal(t.dedupeKey, 'cold-sender:7:step3:2026-11-17T19:37:09.263Z');
});
