// test/actor-of.test.mjs: "who did this" reads production's sign-in claims (req.auth) first.
// requireAuth.js sets req.auth; req.user exists only with the local dev sign-in, so a route that
// read only req.user stamped every change on production with no name (16 Nov 2026 sweep).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { actorEmail, actorOf } from '../lib/actorOf.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('production claims (req.auth) name the person; dev req.user is the fallback', () => {
  assert.equal(actorEmail({ auth: { email: 'owner@biz.example' } }), 'owner@biz.example');
  assert.equal(actorEmail({ auth: { emails: ['ciam@biz.example'] } }), 'ciam@biz.example');
  assert.equal(actorEmail({ auth: { preferred_username: 'pu@biz.example' }, user: { email: 'dev@x' } }), 'pu@biz.example');
  assert.equal(actorEmail({ user: { email: 'dev@local' } }), 'dev@local');
  assert.equal(actorEmail({}), null);
  assert.equal(actorOf({ auth: { oid: 'abc' } }), 'abc');
  assert.equal(actorOf(undefined), null);
});

function jsFiles(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...jsFiles(p));
    else if (/\.(js|mjs)$/.test(n)) out.push(p);
  }
  return out;
}

test('no route names the person from req.user alone (it is never set on production)', () => {
  const bad = [];
  for (const f of jsFiles(join(ROOT, 'routes'))) {
    readFileSync(f, 'utf8').split(/\r?\n/).forEach((line, i) => {
      if (/req\.user\?\.(email|preferred_username)\b/.test(line) && !/req\.auth/.test(line)) bad.push(`${f.slice(ROOT.length + 1)}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, [], `use lib/actorOf.js (req.auth first): ${bad.join(', ')}`);
});
