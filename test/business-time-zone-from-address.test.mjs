// arion-api's business clock (lib/businessTimeZone.js), 13 Nov 2026 (Brandon:
// "fix the time zone default too", "we want to sell this nation wide"). It
// used to end on America/Chicago for every business with no location zone:
// a Denver business's "tomorrow at 10:00" post went out at 9:00 its time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { businessTimeZone, nextDayAt, DEFAULT_TZ } from '../lib/businessTimeZone.js';
import { LAST_RESORT_TIME_ZONE } from '../lib/timeZoneFromAddress.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = '88888888-8888-8888-8888-888888888888';
const services = (row) => ({ request() { const r = { input() { return r; }, async query() { return { recordset: row ? [row] : [] }; } }; return r; } });
const platform = (row) => async () => services(row);
const quiet = { log: () => {} };

test("a location's own zone wins, as before", async () => {
  assert.equal(await businessTimeZone(services({ timezone: 'America/New_York' }), T, { getPlatformPool: platform({ time_zone: 'America/Denver' }), ...quiet }), 'America/New_York');
});

test("no location zone: the business's saved zone", async () => {
  assert.equal(await businessTimeZone(services(null), T, { getPlatformPool: platform({ time_zone: 'America/Los_Angeles', state_province: 'CO' }), ...quiet }), 'America/Los_Angeles');
});

test('MUTATION guard: no zone saved, a Denver address: Mountain, and tomorrow 10:00 is 10:00 Mountain', async () => {
  const z = await businessTimeZone(services(null), T, { getPlatformPool: platform({ time_zone: null, state_province: 'CO', postal_code: '80202', country_region: 'US' }), ...quiet });
  assert.equal(z, 'America/Denver');
  assert.equal(nextDayAt(z, '10:00', new Date('2026-11-12T18:00:00Z')), '2026-11-13T17:00:00.000Z');
});

test("no business address: the location's address (Phoenix)", async () => {
  assert.equal(await businessTimeZone(services({ timezone: null, region: 'AZ', postal_code: '85004', country: 'US' }), T, { getPlatformPool: platform({ time_zone: null }), ...quiet }), 'America/Phoenix');
});

test('nothing at all: the NAMED last resort, logged', async () => {
  const lines = [];
  assert.equal(await businessTimeZone(services(null), T, { getPlatformPool: async () => { throw new Error('no platform'); }, log: (l) => lines.push(l) }), LAST_RESORT_TIME_ZONE);
  assert.equal(DEFAULT_TZ, LAST_RESORT_TIME_ZONE);
  assert.ok(lines.some((l) => /using the last-resort default/.test(l)), lines.join('\n'));
});

test('no bare America/Chicago left in the content agent and plan', () => {
  for (const f of ['lib/contentAgent/chatDraft.js', 'lib/contentAgent/revise.js', 'lib/contentAgent/runner.js', 'lib/contentPlan/layers.js', 'lib/contentPlan/learningReview.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /'America\/Chicago'/, f);
  }
});
