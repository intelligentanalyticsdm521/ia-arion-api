// test/flow-record-outputs.test.mjs — ARION's part of the flows' Power Automate
// model, phase 2 (19 Oct 2026; SCOPE_ARGUS_PROCESS_FLOW_POWER_AUTOMATE_PARITY
// section 2, "ARION capture steps"): a start about a website form, a booking
// request or a Google review exposes the record's fields, and ARION's steps
// answer what they produced.
//
// MUTATIONS (each turned this file red, then was restored):
//   1. read-record without the tenant in its WHERE  -> "this business's form only"
//   2. a record key named like a person's field     -> "no key is a person's field name"
import test from 'node:test';
import assert from 'node:assert/strict';

import { makeFlowActionHandlers, inquiryOutputs, reviewOutputs, answersText, RECORD_TYPES } from '../lib/flowActions.js';

const T = 'a0000001-0000-4000-8000-000000000001';
const RUN = 'b0000001-0000-4000-8000-000000000001';
const SUB = 'c0000001-0000-4000-8000-000000000001';
const body = (extra = {}) => ({ tenant_id: T, person_key: null, flow_run_id: RUN, node_id: 'trigger', config: {}, ...extra });

function fakePool(answers) {
  const statements = [];
  return {
    statements,
    request() {
      const inputs = {};
      return {
        input(name, _type, value) { inputs[name] = value; return this; },
        async query(text) {
          statements.push({ text, inputs: { ...inputs } });
          for (const [re, rows] of Object.entries(answers)) if (new RegExp(re).test(text)) return { recordset: typeof rows === 'function' ? rows(inputs) : rows };
          return { recordset: [] };
        },
      };
    },
  };
}

test("a website form's fields now, keyed for the builder: this business's form only", async () => {
  const pool = fakePool({ 'FROM arion\\.site_form_submission WHERE tenant_id = @t AND submission_id = @id': [{
    form_type: 'Contact us', first_name: 'Dana', last_name: 'Ng', email: 'dana@example.com', phone: null, message: 'Need gutters',
    raw_fields: JSON.stringify({ service: 'Gutters', how_soon: 'This week', empty: '' }), utm_source: 'google', submitted_at: new Date('2026-11-03T15:00:00Z'),
  }] });
  const h = makeFlowActionHandlers({ getPool: async () => pool });
  const out = await h['read-record'](body({ record: { type: 'form_submission', id: SUB } }));
  assert.equal(out.status, 200);
  assert.deepEqual(out.body, { ok: true, outputs: {
    form_name: 'Contact us', form_first_name: 'Dana', form_last_name: 'Ng', form_email: 'dana@example.com', form_phone: null,
    form_message: 'Need gutters', form_service: 'Gutters', form_answers: 'service: Gutters; how soon: This week',
    form_campaign_source: 'google', form_submitted_at: '2026-11-03T15:00:00.000Z',
  } });
  assert.deepEqual(pool.statements[0].inputs, { t: T, id: SUB });
});

test('a booking request adds the day, time and address asked for; a review its stars; anything else is not ARION\'s', async () => {
  const row = { first_name: 'Lee', last_name: null, email: null, phone: '515', message: null, raw_fields: null, utm_source: null, service_type: 'Mowing', preferred_date: '2026-11-08', preferred_time: 'Morning', address_line_1: '1 Main', city: 'Ames', state: 'IA', postal_code: null, submitted_at: null, created_at: new Date('2026-11-03T15:00:00Z') };
  const b = inquiryOutputs('booking_request', row);
  assert.deepEqual([b.form_name, b.form_service, b.form_preferred_date, b.form_preferred_time, b.form_address, b.form_submitted_at], ['Booking request', 'Mowing', '2026-11-08', 'Morning', '1 Main, Ames, IA', '2026-11-03T15:00:00.000Z']);
  assert.deepEqual(reviewOutputs({ reviewer_name: 'Sam', star_rating: 4, review_text: 'Great', status: 'posted' }), { review_stars: 4, review_text: 'Great', reviewer_name: 'Sam', review_reply_status: 'posted' });
  assert.equal(answersText('not json'), null);
  const h = makeFlowActionHandlers({ getPool: async () => fakePool({}) });
  const gone = await h['read-record'](body({ record: { type: 'review', id: SUB } }));
  assert.deepEqual([gone.body.error, gone.body.retry], ['record_gone', false]);
  const other = await h['read-record'](body({ record: { type: 'invoice', id: SUB } }));
  assert.equal(other.body.error, 'not_this_product');
  const none = await h['read-record'](body());
  assert.equal(none.status, 400);
  assert.deepEqual([...RECORD_TYPES].sort(), ['booking_request', 'form_submission', 'review']);
});

test("no key is a person's field name (the engine reads a trigger key from the record or the person by its name)", () => {
  const person = ['first_name', 'last_name', 'business', 'email', 'phone', 'score', 'tier', 'stage', 'tags', 'lead_source', 'title', 'city', 'state', 'zip'];
  const keys = [...Object.keys(inquiryOutputs('booking_request', {})), ...Object.keys(reviewOutputs({}))];
  for (const k of keys) assert.ok(!person.includes(k), k);
});
