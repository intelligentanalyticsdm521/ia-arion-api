// test/wp-backup-plan.test.js — wp-backup.mjs for any website on IA's Hostinger account (gap G11, 16 Nov 2026):
// --domain required, dry run unless --apply --confirm <the same domain>, a dated backup folder, kept names (and a
// kept folder inside one: Midwest Ag's wp-content/uploads), restore that never overwrites. An in-memory host; no
// SFTP, no Key Vault (wpBackupPlan.mjs is pure).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseArgs, pickFolder, runPhase, todayStamp, DEFAULT_KEEP } from '../scripts/ia-site-cutover/wpBackupPlan.mjs';

const U = 'u142423944';
const BASE = `/home/${U}/domains/rollinginitllc.com`;

/** An in-memory host: dirs as Sets of names, files as Buffers. */
function host(tree) {
  const dirs = new Map();
  const files = new Map();
  const add = (p, v) => {
    const parent = p.slice(0, p.lastIndexOf('/')) || '/';
    if (!dirs.has(parent)) add(parent, null);
    dirs.get(parent).add(p.slice(p.lastIndexOf('/') + 1));
    if (v === null) { if (!dirs.has(p)) dirs.set(p, new Set()); } else files.set(p, Buffer.from(v));
  };
  dirs.set('/', new Set());
  for (const [p, v] of Object.entries(tree)) add(p, v);
  const writes = [];
  const moveTree = (a, b) => {
    for (const [k, v] of [...dirs]) if (k === a || k.startsWith(`${a}/`)) { dirs.delete(k); dirs.set(b + k.slice(a.length), v); }
    for (const [k, v] of [...files]) if (k === a || k.startsWith(`${a}/`)) { files.delete(k); files.set(b + k.slice(a.length), v); }
  };
  const parentOf = (p) => p.slice(0, p.lastIndexOf('/'));
  const nameOf = (p) => p.slice(p.lastIndexOf('/') + 1);
  return {
    dirs, files, writes, lines: [],
    io: {
      user: U,
      list: async (d) => [...(dirs.get(d) || [])].sort(),
      isDir: async (p) => (dirs.has(p) ? true : files.has(p) ? false : null),
      readFile: async (p) => files.get(p),
      writeFile: async (p, b) => { writes.push(['write', p]); files.set(p, b); dirs.get(parentOf(p)).add(nameOf(p)); },
      rename: async (a, b) => { writes.push(['rename', a, b]); if (!dirs.has(parentOf(b))) throw new Error(`no folder ${parentOf(b)}`); moveTree(a, b); dirs.get(parentOf(a)).delete(nameOf(a)); dirs.get(parentOf(b)).add(nameOf(b)); },
      mkdir: async (p) => { writes.push(['mkdir', p]); dirs.set(p, new Set()); dirs.get(parentOf(p)).add(nameOf(p)); },
      log: function log(s) { this._lines?.push(s); },
    },
  };
}

const WP = {
  [`${BASE}/public_html/.htaccess`]: '# BEGIN WordPress\nRewriteEngine On',
  [`${BASE}/public_html/wp-config.php`]: '<?php',
  [`${BASE}/public_html/index.php`]: '<?php',
  [`${BASE}/public_html/wp-admin`]: null,
  [`${BASE}/public_html/wp-content/plugins`]: null,
  [`${BASE}/public_html/wp-content/themes`]: null,
  [`${BASE}/public_html/wp-content/uploads/2026/09/flyer.pdf`]: 'pdf',
  [`${BASE}/public_html/.well-known/acme`]: null,
  [`${BASE}/public_html/staging/index.html`]: 'preview',
};
const published = (extra = {}) => ({
  ...WP,
  [`${BASE}/public_html/.ia-manifest.json`]: JSON.stringify({ version: 1, files: { 'index.html': 'h', 'services/index.html': 'h', 'assets/site.css': 'h' } }),
  [`${BASE}/public_html/index.html`]: 'new home',
  [`${BASE}/public_html/services/index.html`]: 'new',
  [`${BASE}/public_html/assets/site.css`]: 'css',
  ...extra,
});

test('the command line: --domain required, --apply needs --confirm of the SAME domain, folder and keep checked', () => {
  assert.throws(() => parseArgs(['before']), /REFUSED: --domain is required/);
  assert.throws(() => parseArgs(['wipe', '--domain', 'rollinginitllc.com']), /REFUSED: usage/);
  assert.throws(() => parseArgs(['after', '--domain', 'rollinginitllc.com', '--apply']), /REFUSED: --apply needs --confirm rollinginitllc.com/);
  assert.throws(() => parseArgs(['after', '--domain', 'rollinginitllc.com', '--apply', '--confirm', 'intelligentanalyticsdm.com']), /--confirm rollinginitllc.com/);
  assert.throws(() => parseArgs(['after', '--domain', '../etc']), /not a domain/);
  assert.throws(() => parseArgs(['after', '--domain', 'rollinginitllc.com', '--keep', '../x']), /--keep/);
  assert.throws(() => parseArgs(['after', '--domain', 'rollinginitllc.com', '--keep', 'a/b/c']), /--keep/);
  assert.throws(() => parseArgs(['after', '--domain', 'rollinginitllc.com', '--folder', 'public_html']), /--folder/);
  const p = parseArgs(['after', '--domain', 'MidwestAgServices.com', '--keep', 'wp-content/uploads', '--apply', '--confirm', 'midwestagservices.com']);
  assert.deepEqual(p, { phase: 'after', domain: 'midwestagservices.com', apply: true, folder: null, keep: [...DEFAULT_KEEP, 'wp-content/uploads'] });
  assert.equal(parseArgs(['before', '--domain', 'rollinginitllc.com']).apply, false, 'a dry run by default');
  assert.equal(parseArgs(['--domain', 'rollinginitllc.com', 'after', '--apply', '--confirm', 'rollinginitllc.com']).phase, 'after', 'the runbook order works too');
  assert.deepEqual(parseArgs(['restore', '--domain', 'intelligentanalyticsdm.com']).keep, ['.well-known', 'staging', 'portal', 'iadm-template-lab', '.private'], 'IA keeps what it kept on 15 Nov');
});

test('the backup folder: today\'s for before; the one there for after and restore; refuses when unclear', () => {
  assert.equal(todayStamp(new Date('2026-11-19T23:30:00Z')), '20261119');
  assert.equal(todayStamp(new Date('2026-11-20T03:00:00Z')), '20261119', 'Central time, not UTC');
  assert.equal(pickFolder({ phase: 'before', folder: null, existing: [], today: '20261119' }), 'wp-legacy-20261119');
  assert.equal(pickFolder({ phase: 'after', folder: null, existing: ['public_html', 'wp-legacy-20261119'], today: '20261120' }), 'wp-legacy-20261119');
  assert.throws(() => pickFolder({ phase: 'after', folder: null, existing: ['public_html'], today: '20261119' }), /Run before first/);
  assert.throws(() => pickFolder({ phase: 'restore', folder: null, existing: ['wp-legacy-20261119', 'wp-legacy-20261201'], today: '20261210' }), /name one with --folder/);
  assert.equal(pickFolder({ phase: 'restore', folder: 'wp-legacy-20261119', existing: ['wp-legacy-20261119', 'wp-legacy-20261201'], today: '20261210' }), 'wp-legacy-20261119');
});

test('a dry run writes nothing, in every phase', async () => {
  for (const phase of ['before', 'after', 'restore']) {
    const h = host(published({ [`${BASE}/wp-legacy-20261119/.htaccess.wordpress`]: 'x', [`${BASE}/wp-legacy-20261119/wp-admin`]: null }));
    await runPhase(parseArgs([phase, '--domain', 'rollinginitllc.com']), h.io, { today: '20261119' });
    assert.deepEqual(h.writes, [], phase);
  }
});

test('a website not on IA\'s Hostinger account is refused', async () => {
  const h = host(WP);
  await assert.rejects(runPhase(parseArgs(['before', '--domain', 'midwestagservices.com', '--apply', '--confirm', 'midwestagservices.com']), h.io, { today: '20261119' }), /is not on this Hostinger account/);
  assert.deepEqual(h.writes, []);
});

test('RII: before copies WordPress\'s .htaccess; after (once published) moves WordPress aside and keeps the new site, .well-known and staging; restore puts it back', async () => {
  const h = host(WP);
  await runPhase(parseArgs(['before', '--domain', 'rollinginitllc.com', '--apply', '--confirm', 'rollinginitllc.com']), h.io, { today: '20261119' });
  assert.equal(String(h.files.get(`${BASE}/wp-legacy-20261119/.htaccess.wordpress`)), '# BEGIN WordPress\nRewriteEngine On');
  await assert.rejects(runPhase(parseArgs(['after', '--domain', 'rollinginitllc.com', '--apply', '--confirm', 'rollinginitllc.com']), h.io, { today: '20261119' }), /not published here yet/);

  const p = host(published({ [`${BASE}/wp-legacy-20261119/.htaccess.wordpress`]: '# BEGIN WordPress' }));
  const out = await runPhase(parseArgs(['after', '--domain', 'rollinginitllc.com', '--apply', '--confirm', 'rollinginitllc.com']), p.io, { today: '20261120' });
  assert.equal(out.folder, 'wp-legacy-20261119', 'the folder before made, a day later');
  assert.deepEqual(out.moved.sort(), ['.htaccess', 'index.php', 'wp-admin', 'wp-config.php', 'wp-content'].sort());
  const left = [...p.dirs.get(`${BASE}/public_html`)].sort();
  assert.deepEqual(left, ['.ia-manifest.json', '.well-known', 'assets', 'index.html', 'services', 'staging']);
  assert.ok(p.files.has(`${BASE}/wp-legacy-20261119/wp-content/uploads/2026/09/flyer.pdf`), 'moved, never deleted');

  await runPhase(parseArgs(['restore', '--domain', 'rollinginitllc.com', '--apply', '--confirm', 'rollinginitllc.com']), p.io, { today: '20261201' });
  for (const n of ['wp-admin', 'wp-config.php', 'index.php', 'wp-content']) assert.ok(p.dirs.get(`${BASE}/public_html`).has(n), n);
  assert.equal(String(p.files.get(`${BASE}/public_html/.htaccess`)), '# BEGIN WordPress');
});

test('Midwest Ag: --keep wp-content/uploads keeps the PDFs where posts link them; the rest of wp-content moves; restore merges it back', async () => {
  const p = host(published({ [`${BASE}/wp-legacy-20261119/.htaccess.wordpress`]: '# BEGIN WordPress' }));
  const plan = parseArgs(['after', '--domain', 'rollinginitllc.com', '--keep', 'wp-content/uploads', '--apply', '--confirm', 'rollinginitllc.com']);
  const out = await runPhase(plan, p.io, { today: '20261119' });
  assert.ok(out.moved.includes('wp-content/plugins') && out.moved.includes('wp-content/themes'));
  assert.ok(!out.moved.includes('wp-content') && !out.moved.includes('wp-content/uploads'));
  assert.ok(p.files.has(`${BASE}/public_html/wp-content/uploads/2026/09/flyer.pdf`), 'the PDF still answers at its old address');
  assert.deepEqual([...p.dirs.get(`${BASE}/public_html/wp-content`)], ['uploads']);
  await runPhase(parseArgs(['restore', '--domain', 'rollinginitllc.com', '--apply', '--confirm', 'rollinginitllc.com']), p.io, { today: '20261119' });
  assert.deepEqual([...p.dirs.get(`${BASE}/public_html/wp-content`)].sort(), ['plugins', 'themes', 'uploads']);
});

test('restore never overwrites what public_html has', async () => {
  const p = host(published({ [`${BASE}/wp-legacy-20261119/index.html`]: 'old', [`${BASE}/wp-legacy-20261119/wp-admin`]: null }));
  const out = await runPhase(parseArgs(['restore', '--domain', 'rollinginitllc.com', '--apply', '--confirm', 'rollinginitllc.com']), p.io, { today: '20261119' });
  assert.deepEqual(out.skipped, ['index.html']);
  assert.equal(String(p.files.get(`${BASE}/public_html/index.html`)), 'new home');
});
