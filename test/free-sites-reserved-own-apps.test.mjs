// Brandon's own apps live on idasites.com subdomains (7 Dec 2026): a free site can never claim them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { labelIssue } from '../lib/freeSites/rules.js';

test('lifeiq and fatebound are reserved labels', () => {
  for (const l of ['lifeiq', 'fatebound']) {
    assert.equal(labelIssue(l)?.code, 'reserved', l);
  }
});
