// test/site-design-who.test.mjs - every Website Studio save, staging copy and
// push names who did it on production (claims on req.auth), not only on dev
// (req.user). Found 6 Nov 2026: a production staging copy saved with no name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { who } from '../routes/arion/siteDesign.js';

test('production claims (req.auth) name the person', () => {
  assert.equal(who({ auth: { email: 'owner+games@gmail.com' } }), 'owner+games@gmail.com');
  assert.equal(who({ auth: { emails: ['owner@x.com'] } }), 'owner@x.com');
  assert.equal(who({ auth: { preferred_username: 'owner@y.com' } }), 'owner@y.com');
});

test('dev sign-in (req.user) still works, and nobody signed in is null', () => {
  assert.equal(who({ user: { email: 'dev@ia-dev.test' } }), 'dev@ia-dev.test');
  assert.equal(who({}), null);
});
