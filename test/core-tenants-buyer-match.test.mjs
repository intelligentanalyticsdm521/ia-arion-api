// test/core-tenants-buyer-match.test.mjs: an ARION purchase never attaches to a business by guess
// (code sweep 1210 S3). On origin/main 8aaf89d resolveTenantForBuyer took the OLDEST business whose
// contact email or any member's email matched the checkout email (TOP 1 ORDER BY created_at), and it
// read the platform pool directly (no seam), so on main this file stops at the seam check before any
// database is touched. A fake pool answers every query here; nothing reaches a server.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as mod from '../lib/coreTenants.js';

const OLD = 'AAAAAAAA-1111-4111-8111-111111111111';
const NEW = 'BBBBBBBB-2222-4222-8222-222222222222';

function fakePool({ emailMatches = [], known = [] } = {}) {
  const seen = [];
  const pool = {
    seen,
    request() {
      const inputs = {};
      const r = {
        input(k, _t, v) { inputs[k] = v; return r; },
        async query(text) {
          seen.push({ text, inputs: { ...inputs } });
          if (/primary_contact_email\) = @email/.test(text)) {
            // A match is a tenant id, or { tenant_id, status } for a membership; an inactive membership is
            // dropped only when the statement itself carries the active-membership predicate.
            const activeOnly = /tu\.status IS NULL OR tu\.status = 'active'/.test(text);
            const rows = emailMatches
              .map((m) => (typeof m === 'string' ? { tenant_id: m, status: 'active' } : m))
              .filter((m) => !activeOnly || m.status == null || m.status === 'active');
            return { recordset: rows.slice(0, /TOP 2/.test(text) ? 2 : 1).map(({ tenant_id }) => ({ tenant_id })) };
          }
          if (/FROM core\.tenants WHERE tenant_id = @tid/.test(text)) {
            return { recordset: known.includes(inputs.tid) ? [{ tenant_id: inputs.tid }] : [] };
          }
          return { recordset: [], rowsAffected: [1] };
        },
      };
      return r;
    },
  };
  return pool;
}

function withPool(pool) {
  assert.ok(mod.buyerTenantDeps, 'lib/coreTenants.js has no buyerTenantDeps seam (origin/main): the buyer match is the unguarded TOP 1 oldest');
  mod.buyerTenantDeps.getPlatformPool = async () => pool;
}
const inserted = (pool) => pool.seen.some((q) => /INSERT INTO core\.tenants/.test(q.text));

test('one business matches the email: the purchase goes on it', async () => {
  const pool = fakePool({ emailMatches: [OLD] });
  withPool(pool);
  const r = await mod.resolveTenantForBuyer({ email: 'Owner@Example.com' });
  assert.deepEqual(r, { tenantId: OLD, source: 'existing' });
  assert.equal(inserted(pool), false);
});

test('two businesses match the email and the checkout names none: never the oldest, a new business', async () => {
  const pool = fakePool({ emailMatches: [OLD, NEW] });
  withPool(pool);
  const r = await mod.resolveTenantForBuyer({ email: 'owner@example.com' });
  assert.equal(r.source, 'created');
  assert.notEqual(r.tenantId, OLD);
  assert.notEqual(r.tenantId, NEW);
  assert.equal(inserted(pool), true);
});

test('the checkout names the buyer\'s business: that business wins over the email', async () => {
  const pool = fakePool({ emailMatches: [OLD, NEW], known: [NEW] });
  withPool(pool);
  const r = await mod.resolveTenantForBuyer({ email: 'owner@example.com', tenantId: NEW });
  assert.deepEqual(r, { tenantId: NEW, source: 'existing' });
});

test('a named business that does not exist is ignored, and the email rule applies', async () => {
  const pool = fakePool({ emailMatches: [OLD], known: [] });
  withPool(pool);
  const r = await mod.resolveTenantForBuyer({ email: 'owner@example.com', tenantId: NEW });
  assert.deepEqual(r, { tenantId: OLD, source: 'existing' });
});

test('only active memberships count: a removed membership never receives the purchase', async () => {
  const pool = fakePool({ emailMatches: [{ tenant_id: OLD, status: 'removed' }] });
  withPool(pool);
  const r = await mod.resolveTenantForBuyer({ email: 'owner@example.com' });
  assert.equal(r.source, 'created');
  assert.notEqual(r.tenantId, OLD);
  const q = pool.seen.find((x) => /primary_contact_email\) = @email/.test(x.text));
  assert.doesNotMatch(q.text, /ORDER BY t\.created_at/);
});

test('the ARION webhook passes the checkout\'s tenant_id to the match', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../routes/onboarding/webhook.js', import.meta.url), 'utf8');
  assert.match(src, /tenantId: meta\.tenant_id \|\| null/);
});
