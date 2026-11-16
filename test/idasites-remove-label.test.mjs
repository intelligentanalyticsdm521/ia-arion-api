// test/idasites-remove-label.test.mjs - scripts/idasites/setup-idasites.mjs remove-label, the ARION Free
// release check's cleanup (16 Nov 2026): it may only ever remove one free site's <label>.idasites.com,
// never idasites.com itself, its own www/ftp/mail names, a wildcard or another domain. No network here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { removeLabelProblem } from '../scripts/idasites/setup-idasites.mjs';

test('remove-label takes one free label and refuses idasites.com\'s own names', () => {
  assert.equal(removeLabelProblem('idacheck-1116'), null);
  assert.equal(removeLabelProblem('summitlawn'), null);
  for (const bad of ['', '*', '@', 'www', 'ftp', 'mail', 'a.b', 'idasites.com', '-x', 'x-', 'has space', '../etc']) {
    assert.ok(removeLabelProblem(bad), `refused: ${JSON.stringify(bad)}`);
  }
});

test('the removal reads before it writes and only deletes the label\'s own folder', () => {
  const src = fs.readFileSync(new URL('../scripts/idasites/setup-idasites.mjs', import.meta.url), 'utf8');
  assert.match(src, /if \(!process\.argv\.includes\('--apply'\)\) \{ console\.log\('read only: add --apply to remove them'\); return; \}/);
  assert.ok(src.includes("root.endsWith(`/domains/idasites.com/public_html/${label}`)"), 'folder removed only at public_html/<label>');
  assert.ok(src.includes("await removeLabel(user, CHECK_PREFIX);"), 'prove-subdomain still cleans up ida-check the same way');
  assert.ok(src.includes("'remove-label': cmdRemoveLabel"));
});
