// test/getida-managers.test.mjs - getida.ai/pricing for IDA as your manager (approved by Brandon 16 Nov 2026,
// MOCKUP_IDA_MANAGER_BY_PLAN_2026-11-16 section 6 and question 14; question 5 by his rule: "getting a proactive
// plan where the IDA Consultant reads, analyzes and adjusts is Business+"). HELD FOR THE RELEASE BRANDON OKs.
//
// MUTATION CHECK (broken on purpose, seen red, restored):
//   M1 the manager row marked Y on Pro  -> "Business only" RED
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCTS, SPARK_TIER_CARDS, MANAGER_ROW } from '../scripts/dev/getida-site/design.mjs';
import { MANAGER_NAMES } from '../lib/team/roles.js';

const byK = Object.fromEntries(PRODUCTS.map((p) => [p.k, p]));
const rowsOf = (p) => p.t.flatMap(([, rows]) => rows);

test('one Business card line per product names what the manager does', () => {
  assert.ok(byK.ARION.f[3].includes('ARION agent included: IDA runs your digital presence plan'));
  assert.ok(byK.OLIVER.f[3].includes('OLIVER agent included: IDA runs your office week'));
  assert.ok(byK.STELLA.f[3].includes('AI bookkeeper included: IDA closes your books each month (coming soon)'));
  assert.ok(SPARK_TIER_CARDS.find((c) => c.key === 'business').lines.includes('SPARK agent included: IDA runs your Growth plan every week'));
});

test('the compare row "IDA as your manager" is Business only on every product (STELLA soon) (M1)', () => {
  for (const k of ['ARION', 'SPARK', 'OLIVER', 'STELLA']) {
    const row = rowsOf(byK[k]).find((r) => r[0] === MANAGER_ROW);
    assert.ok(row, `${k} has the row`);
    assert.deepEqual(row.slice(2), ['-', '-', '-', k === 'STELLA' ? 'soon' : 'Y'], k);
  }
  for (const k of ['ARION', 'SPARK', 'OLIVER', 'STELLA']) {
    for (const r of rowsOf(byK[k])) for (const cell of r.filter((c) => typeof c === 'string')) assert.doesNotMatch(cell, /—|–/, cell);
  }
});

test('SPARK\'s manager is the Growth Manager (IDA Ultra, a Business plan includes it); the SPARK Pro card does not sell it', () => {
  const pro = SPARK_TIER_CARDS.find((c) => c.key === 'pro').lines;
  assert.ok(!pro.some((l) => /Growth Strategist|Growth Manager|Growth plan|Growth Strategy/i.test(l)), 'Pro: IDA does the jobs you switch on');
  const row = rowsOf(byK.SPARK).find((r) => r[0] === `${MANAGER_NAMES.spark.name} (IDA Ultra): first plan each month, plus a monthly review`);
  assert.ok(row, 'the compare row names the manager from lib/team/roles.js MANAGER_NAMES');
  assert.deepEqual(row.slice(2), ['-', '-', '-', 'Y']);
  assert.equal(MANAGER_NAMES.spark.name, 'Growth Manager', 'Brandon, 17 Nov 2026');
  for (const p of PRODUCTS) for (const r of rowsOf(p)) assert.doesNotMatch(String(r[0]), /Growth Strategist|Growth Analyst/, r[0]);
});
