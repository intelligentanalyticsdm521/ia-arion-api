// test/ai-website-site-type.test.mjs — every place a website row is made sets
// its type (AI website in minutes, 6 Nov 2026: "set the site type explicitly
// at creation everywhere a site row is created"); empty used to mean WordPress.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { siteTypeOf } from '../lib/siteType.js';
import { loadOrCreateSiteRow } from '../routes/onboarding/runner.js';
import { __test__ as driver } from '../lib/websiteBuilder/onboardingDriver.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Every runtime file that inserts into arion.site (scripts named _ are one-off dev tools, left as they were). */
function insertSites() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(m?js)$/.test(e.name) && !e.name.startsWith('_')) {
        const text = fs.readFileSync(p, 'utf8');
        const re = /INSERT INTO arion\.site\s*(\(|'\s*\+|\n)/g;
        let m;
        while ((m = re.exec(text))) out.push({ file: path.relative(root, p), at: m.index, text });
      }
    }
  };
  for (const d of ['routes', 'lib', 'workers', 'scripts']) walk(path.join(root, d));
  return out;
}

test('every arion.site insert names publish_mode', () => {
  const found = insertSites();
  assert.ok(found.length >= 6, `found ${found.length}`);
  for (const f of found) {
    const stmt = f.text.slice(f.at, f.at + 900);
    assert.match(stmt, /publish_mode/, `${f.file} makes a site without its type`);
  }
});

test('the choice: WordPress only when picked; anything else is a Fast website', () => {
  assert.equal(siteTypeOf('wordpress'), 'wordpress');
  assert.equal(siteTypeOf('existing_wordpress'), 'wordpress');
  assert.equal(siteTypeOf('static'), 'static');
  assert.equal(siteTypeOf(''), 'static');
  assert.equal(siteTypeOf(undefined), 'static');
});

function fakePool(existing = null) {
  const seen = [];
  const req = () => {
    const inputs = {};
    const r = {
      input(name, _t, v) { inputs[name] = v; return r; },
      async query(q) {
        seen.push({ q, inputs });
        if (/FROM arion\.site WHERE tenant_id/.test(q)) return { recordset: existing ? [existing] : [] };
        if (/FROM arion\.tenant/.test(q)) return { recordset: [{ plan: 'pro', stripe_subscription_id: null }] };
        if (/INSERT INTO arion\.site/.test(q)) return { recordset: [{ site_id: 'new-site', domain: inputs.domain, status_phase: 'questionnaire_saved' }] };
        return { recordset: [] };
      },
    };
    return r;
  };
  return { request: req, seen };
}

test('the consulting runner makes a site with its type (Fast by default, WordPress when picked)', async () => {
  const p1 = fakePool();
  await loadOrCreateSiteRow(p1, 'a0000001-0000-0000-0000-000000000001', 'x.com', 'byo');
  const ins1 = p1.seen.find((s) => /INSERT INTO arion\.site/.test(s.q));
  assert.equal(ins1.inputs.publishMode, 'static');
  assert.match(ins1.q, /@publishMode/);
  const p2 = fakePool();
  await loadOrCreateSiteRow(p2, 'a0000001-0000-0000-0000-000000000001', 'x.com', 'byo', { publishMode: 'wordpress' });
  assert.equal(p2.seen.find((s) => /INSERT INTO arion\.site/.test(s.q)).inputs.publishMode, 'wordpress');
});

test('D-ONBOARDING-FAQ-BRAND: the FAQ seed reads the brand it is given (it threw before, taking the Services page down)', () => {
  const ctx = driver.sectionContextFor({ pageKind: 'services', blockKind: 'faq', imageBundle: null, answers: { industry: 'Lawn care' }, brand: { business_name: 'Summit Lawn', business_name_status: 'set' } });
  assert.match(ctx.topic_seed, /Summit Lawn/);
});
