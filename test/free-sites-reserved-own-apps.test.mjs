// Brandon's own apps live on idasites.com subdomains (7 Dec 2026): a free site can never claim them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { labelIssue } from '../lib/freeSites/rules.js';

test('fatebound stays a reserved label', () => {
  assert.equal(labelIssue('fatebound')?.code, 'reserved');
});

// 8 Dec 2026: the Life IQ app moved to app.lifeiq.idasites.com (CNAME deleted 11:33Z), so the Life IQ website can take lifeiq.
test('lifeiq is no longer reserved', () => {
  assert.notEqual(labelIssue('lifeiq')?.code, 'reserved');
});
