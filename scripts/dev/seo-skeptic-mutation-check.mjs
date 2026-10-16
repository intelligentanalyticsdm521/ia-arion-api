#!/usr/bin/env node
/**
 * seo-skeptic-mutation-check.mjs - break each guard the SEO skeptic pass of
 * 16 Oct 2026 added in arion-api and prove test/seo-skeptic.test.mjs goes RED
 * for every one (memory: feedback_mutation_test_your_guards).
 *
 *   node scripts/dev/seo-skeptic-mutation-check.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEST = path.join(ROOT, 'test', 'seo-skeptic.test.mjs');
const CWV = 'lib/seoOwn/coreWebVitals.js';

function passes() {
  try {
    execFileSync(process.execPath, ['--test', TEST], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 120000 });
    return true;
  } catch {
    return false;
  }
}

const M = [
  { name: 'Core Web Vitals: a lab stand-in labelled as real visitors', file: CWV, from: "if (k !== 'inp' && lab[k]) return { ...lab[k], from: 'lab' };", to: "if (k !== 'inp' && lab[k]) return { ...lab[k], from: 'field' };" },
  { name: 'Core Web Vitals: a pass claimed off a lab number', file: CWV, from: "const passing = all.every((m) => m && m.from === 'field')", to: 'const passing = all.every((m) => m)' },
  { name: 'Market Monitor: an unmeasured page change read as 0 %', file: 'routes/arion.js', from: 'changeMagnitude: p.change_magnitude == null ? null : Number(p.change_magnitude),', to: 'changeMagnitude: Number(p.change_magnitude) || 0,' },
];

let caught = 0;
const notCaught = [];
for (const m of M) {
  const file = path.join(ROOT, m.file);
  const before = fs.readFileSync(file, 'utf8');
  const count = before.split(m.from).length - 1;
  if (count !== 1) { console.log(`  SKIP   ${m.name} (found ${count} times)`); notCaught.push(m.name); continue; }
  fs.writeFileSync(file, before.replace(m.from, m.to));
  let red;
  try { red = !passes(); } finally { fs.writeFileSync(file, before); }
  if (red) { caught += 1; console.log(`  RED    ${m.name}`); }
  else { notCaught.push(m.name); console.log(`  GREEN  ${m.name}  <- NOT CAUGHT`); }
}
console.log(`\n${caught} of ${M.length} mutations caught.`);
if (notCaught.length) { console.log('Not caught:\n  ' + notCaught.join('\n  ')); process.exitCode = 1; }
