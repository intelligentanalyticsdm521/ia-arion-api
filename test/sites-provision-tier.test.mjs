// test/sites-provision-tier.test.mjs: the legacy POST /arion/sites/provision site limit follows the plan the
// business pays for, not the raise-only arion.tenant / arion.site rows (16 Nov 2026, same cause as
// D-ARION-POSTS-TIER-LEGACY-ROWS). Mutation: return highestBaseTier(rows) first and this goes red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { provisionDeps, provisionBaseTier, TIER_SITE_LIMITS } from '../routes/arion/sites.js';

const keep = { ...provisionDeps };
test.afterEach(() => Object.assign(provisionDeps, keep));
const T = '11111111-2222-4333-8444-555555555555';

test('a business moved down from Business to Standard gets Standard\'s site limit', async () => {
  provisionDeps.purchased = async () => ({ state: 'owned', tier: 'standard' });
  const tier = await provisionBaseTier(T, ['business', 'business']);
  assert.equal(tier, 'standard');
  assert.equal(TIER_SITE_LIMITS[tier], TIER_SITE_LIMITS.standard);
});

test('no tier from the subscription: the highest row, as before', async () => {
  provisionDeps.purchased = async () => ({ state: 'undecided', tier: null });
  assert.equal(await provisionBaseTier(T, ['lite', 'business']), 'business');
  provisionDeps.purchased = async () => ({ state: 'owned', tier: null });
  assert.equal(await provisionBaseTier(T, ['pro']), 'pro');
});

test('the provision handler keys the limit to provisionBaseTier', () => {
  const src = readFileSync(new URL('../routes/arion/sites.js', import.meta.url), 'utf8');
  assert.match(src, /const tenantTier = await provisionBaseTier\(tenantId, \[/);
});
