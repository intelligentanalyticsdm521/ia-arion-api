// scripts/idasites/setup-idasites.mjs: the one-time setup of idasites.com, the address that holds
// IDA AI's free customer websites (summit-lawn.idasites.com), on IA's Hostinger account, and the
// proof that one customer subdomain with HTTPS can be made by API (owner, 16 Nov 2026: "Go ahead
// and get a main landing page and general set up for that. Can be super simple design there and
// links back to getida.ai"). Plan: knowledge-base/scopes-and-research/SCOPE_FREE_SITES_HOSTING_2026-11-11.md.
//
// Every Hostinger call below was checked against Hostinger's current API reference
// (https://developers.hostinger.com/openapi/openapi.json, read 15 Nov 2026):
//   GET    /api/domains/v1/portfolio/{domain}                                  domains_getDomainDetailsV1
//   GET    /api/dns/v1/zones/{domain}                                          DNS_getDNSRecordsV1
//   PUT    /api/dns/v1/zones/{domain}  { zone, overwrite }                     DNS_updateDNSRecordsV1
//   GET    /api/hosting/v1/orders                                              hosting_listOrdersV1
//   GET    /api/hosting/v1/websites?domain_filter=                             hosting_listWebsitesV1
//   POST   /api/hosting/v1/orders/{order_id}/onboardings  { domain }           hosting_startWebsiteSetupV1 (empty website)
//   GET    /api/hosting/v1/onboardings?domain=                                 hosting_listWebsiteSetupsV1
//   POST   /api/hosting/v1/accounts/{u}/websites/{d}/subdomains                hosting_createWebsiteSubdomainV1
//   GET    same path                                                           hosting_listWebsiteSubdomainsV1
//   DELETE /api/hosting/v1/accounts/{u}/websites/{d}/subdomains/{sub}          hosting_deleteWebsiteSubdomainV1
//   POST   /api/hosting/v1/accounts/{u}/websites/{d}/ssl/setup                 hosting_installSSLV1
//   GET    /api/hosting/v1/accounts/{u}/websites/{d}/ssl/status                hosting_getSSLStatusV1
//   PATCH  /api/hosting/v1/accounts/{u}/websites/{d}/ssl/https-redirect/toggle hosting_toggleHTTPSRedirectV1
//
//   node scripts/idasites/setup-idasites.mjs read                 portfolio, zone, orders, websites (read only)
//   node scripts/idasites/setup-idasites.mjs add-website --order <id>   empty website idasites.com on that order
//   node scripts/idasites/setup-idasites.mjs setups               the website setup's progress
//   node scripts/idasites/setup-idasites.mjs dns --ip <a.b.c.d>   wildcard * A record (and @ A when missing), zone before/after
//   node scripts/idasites/setup-idasites.mjs upload               the landing page (scripts/idasites/site/) to public_html over SFTP
//   node scripts/idasites/setup-idasites.mjs ssl [--host <fqdn>]  certificate, wait for active, HTTPS redirect on
//   node scripts/idasites/setup-idasites.mjs prove-subdomain      ida-check.idasites.com: make, page, certificate, load, remove
//   node scripts/idasites/setup-idasites.mjs remove-label --label <x> [--apply]
//                                                                 one free site's <x>.idasites.com: subdomain, its folder and the DNS
//                                                                 records named <x> (the ARION Free release check's cleanup); without
//                                                                 --apply it only says what it would remove
//
// Only idasites.com and its subdomains are ever touched: every write checks the domain first.
// Secrets (Key Vault kv-iadm-prod: arion-hosting-api-token, ARION-HOSTINGER-SSH-*) are read with the
// signed-in Azure CLI and never printed.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DOMAIN = 'idasites.com';
export const CHECK_PREFIX = 'ida-check';
const VAULT = 'kv-iadm-prod';
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SITE_DIR = path.join(HERE, 'site');

/** Is this an address we may write to? Only idasites.com and one level under it. Pure. */
export function ours(host) {
  const h = String(host || '').toLowerCase();
  return h === DOMAIN || /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.idasites\.com$/.test(h);
}

const secrets = new Map();
function kv(name) {
  if (!secrets.has(name)) {
    secrets.set(name, execFileSync('az', ['keyvault', 'secret', 'show', '--vault-name', VAULT, '--name', name, '--query', 'value', '-o', 'tsv'], { encoding: 'utf8', shell: process.platform === 'win32' }).trim());
  }
  return secrets.get(name);
}

/** One Hostinger call: { status, ms, json, text }. The token never leaves this function. */
export async function hostinger(method, apiPath, body) {
  const t0 = Date.now();
  const r = await fetch(`https://developers.hostinger.com${apiPath}`, {
    method,
    headers: { Authorization: `Bearer ${kv('arion-hosting-api-token')}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, ms: Date.now() - t0, json, text };
}

const log = (label, r) => console.log(`${new Date().toISOString()}  ${label}: HTTP ${r.status} in ${r.ms} ms  ${r.text.slice(0, 400)}`);
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const arg = (k, d) => { const a = process.argv; const i = a.indexOf(`--${k}`); return i >= 0 && a[i + 1] && !a[i + 1].startsWith('--') ? a[i + 1] : d; };

/** The zone as flat lines "name TYPE ttl content", sorted. Pure. */
export function zoneLines(zone) {
  const out = [];
  for (const rr of Array.isArray(zone) ? zone : []) for (const rec of rr.records || []) out.push(`${rr.name} ${rr.type} ${rr.ttl} ${rec.content}${rec.is_disabled ? ' (disabled)' : ''}`);
  return out.sort();
}

async function readZone() {
  const r = await hostinger('GET', `/api/dns/v1/zones/${DOMAIN}`);
  log(`GET zone ${DOMAIN}`, { ...r, text: '' });
  return r.status === 200 ? r.json : null;
}

async function website() {
  const r = await hostinger('GET', `/api/hosting/v1/websites?domain_filter=${DOMAIN}&per_page=100`);
  const rows = Array.isArray(r.json?.data) ? r.json.data : [];
  return { r, row: rows.find((w) => String(w.domain).toLowerCase() === DOMAIN) || null };
}

async function cmdRead() {
  const p = await hostinger('GET', `/api/domains/v1/portfolio/${DOMAIN}`);
  log(`GET portfolio ${DOMAIN}`, p);
  const z = await readZone();
  console.log(`zone ${DOMAIN}:\n  ${zoneLines(z).join('\n  ')}`);
  const o = await hostinger('GET', '/api/hosting/v1/orders?per_page=100');
  const orders = Array.isArray(o.json?.data) ? o.json.data : [];
  log('GET hosting orders', { ...o, text: '' });
  for (const x of orders) console.log(`  order ${x.id} status=${x.status} plan=${x.plan?.name || JSON.stringify(x.plan)} created=${x.created_at}`);
  const all = await hostinger('GET', '/api/hosting/v1/websites?per_page=100');
  const rows = Array.isArray(all.json?.data) ? all.json.data : [];
  log('GET websites', { ...all, text: '' });
  const counts = {};
  for (const w of rows) { const k = `${w.order_id ?? w.subscription_id ?? '?'} ${w.username}`; counts[k] = (counts[k] || 0) + 1; }
  console.log(`  ${rows.length} websites; per order/user: ${JSON.stringify(counts)}`);
  const { row } = await website();
  console.log(`  idasites.com website: ${row ? JSON.stringify(row) : 'none'}`);
}

async function cmdAddWebsite() {
  const order = Number(arg('order'));
  if (!order) throw new Error('--order <hosting order id> is required');
  const { row } = await website();
  if (row) { console.log(`already a website: ${JSON.stringify(row)}`); return; }
  const r = await hostinger('POST', `/api/hosting/v1/orders/${order}/onboardings`, { domain: DOMAIN });
  log(`POST onboardings order ${order} { domain: ${DOMAIN} }`, r);
}

async function cmdSetups() {
  const r = await hostinger('GET', `/api/hosting/v1/onboardings?domain=${DOMAIN}`);
  log('GET onboardings', r);
  const { row } = await website();
  console.log(`website: ${row ? JSON.stringify(row) : 'none yet'}`);
}

async function cmdDns() {
  const ip = arg('ip');
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(String(ip))) throw new Error('--ip <the website A record address> is required');
  const before = await readZone();
  if (!before) throw new Error('zone not readable');
  console.log(`BEFORE:\n  ${zoneLines(before).join('\n  ')}`);
  const has = (name, type) => before.some((rr) => rr.name === name && rr.type === type);
  const zone = [{ name: '*', type: 'A', ttl: 300, records: [{ content: ip }] }];
  if (!has('@', 'A') && !has('@', 'ALIAS')) zone.push({ name: '@', type: 'A', ttl: 300, records: [{ content: ip }] });
  // overwrite false: existing records are kept (only TTLs of matching name+type are updated, new ones appended).
  const v = await hostinger('POST', `/api/dns/v1/zones/${DOMAIN}/validate`, { overwrite: false, zone });
  log('POST zone validate', v);
  if (v.status >= 300) throw new Error('validation refused');
  const r = await hostinger('PUT', `/api/dns/v1/zones/${DOMAIN}`, { overwrite: false, zone });
  log(`PUT zone ${JSON.stringify(zone)}`, r);
  await sleep(3000);
  const after = await readZone();
  console.log(`AFTER:\n  ${zoneLines(after).join('\n  ')}`);
}

async function sftpSession() {
  const { connectSftp } = await import('../../lib/sitePublish/targets/sftp.js');
  const { rehydratePem } = await import('../../lib/sitePublish/secretRef.js');
  return connectSftp({ host: kv('ARION-HOSTINGER-SSH-HOST'), port: Number(kv('ARION-HOSTINGER-SSH-PORT')) || 22, username: kv('ARION-HOSTINGER-SSH-USER'), privateKey: rehydratePem(kv('ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM')) });
}

/** Write files into a folder that must belong to idasites.com. */
async function putFiles(root, files) {
  if (!/\/domains\/idasites\.com\/public_html(\/[a-z0-9-]+)*$/.test(root)) throw new Error(`refused: ${root} is not an idasites.com folder`);
  const conn = await sftpSession();
  try {
    try { await conn.sftp.mkdir(root); } catch { /* exists */ }
    for (const [name, buf] of files) { await conn.sftp.writeFile(`${root}/${name}`, buf); console.log(`  wrote ${root}/${name} (${buf.length} bytes)`); }
    const names = (await conn.sftp.readdir(root)).map((e) => e.filename).sort();
    console.log(`  ${root} now holds: ${names.join(', ')}`);
  } finally { conn.end(); }
}

async function cmdUpload() {
  const { row } = await website();
  if (!row) throw new Error('idasites.com is not a website yet');
  const root = String(row.root_directory || '').replace(/\/+$/, '');
  const files = fs.readdirSync(SITE_DIR).filter((f) => fs.statSync(path.join(SITE_DIR, f)).isFile()).map((f) => [f, fs.readFileSync(path.join(SITE_DIR, f))]);
  const total = files.reduce((n, [, b]) => n + b.length, 0);
  console.log(`uploading ${files.length} files, ${total} bytes, to ${root}`);
  if (total > 150 * 1024) throw new Error('over 150 KB');
  await putFiles(root, files);
}

/** Certificate for host (a website or a subdomain of one), wait until active, then HTTPS redirect on. */
async function ssl(user, host, { redirect = true, maxMs = 15 * 60_000 } = {}) {
  if (!ours(host)) throw new Error(`refused: ${host}`);
  const base = `/api/hosting/v1/accounts/${user}/websites/${host}`;
  const t0 = Date.now();
  let s = await hostinger('GET', `${base}/ssl/status`);
  log(`GET ssl/status ${host}`, s);
  if (s.json?.status !== 'active' && s.json?.status !== 'installing' && s.json?.status !== 'waiting_for_retry') {
    const r = await hostinger('POST', `${base}/ssl/setup`);
    log(`POST ssl/setup ${host}`, r);
    if (r.status >= 300) return { ok: false, ms: Date.now() - t0, step: 'setup', r };
  }
  while (Date.now() - t0 < maxMs) {
    s = await hostinger('GET', `${base}/ssl/status`);
    if (['active', 'failed', 'expired'].includes(s.json?.status)) break;
    await sleep(15000);
  }
  log(`GET ssl/status ${host} (after ${Math.round((Date.now() - t0) / 1000)} s)`, s);
  if (s.json?.status !== 'active') return { ok: false, ms: Date.now() - t0, step: 'status', r: s };
  if (redirect && !s.json?.is_https_redirect_enabled) {
    const t = await hostinger('PATCH', `${base}/ssl/https-redirect/toggle`, { is_enabled: true });
    log(`PATCH https-redirect on ${host}`, t);
  }
  return { ok: true, ms: Date.now() - t0 };
}

async function cmdSsl() {
  const host = arg('host', DOMAIN);
  const { row } = await website();
  if (!row) throw new Error('idasites.com is not a website yet');
  const res = await ssl(row.username, host);
  console.log(`ssl ${host}: ${res.ok ? 'active' : `NOT active (${res.step})`} after ${Math.round(res.ms / 1000)} s`);
}

async function probe(url) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
    const body = await r.text();
    return { status: r.status, ms: Date.now() - t0, location: r.headers.get('location'), body: body.slice(0, 200) };
  } catch (e) { return { status: 0, ms: Date.now() - t0, error: String(e.cause?.code || e.cause?.message || e.message) }; }
}

async function cmdProveSubdomain() {
  const { row } = await website();
  if (!row) throw new Error('idasites.com is not a website yet');
  const user = row.username;
  const host = `${CHECK_PREFIX}.${DOMAIN}`;
  const base = `/api/hosting/v1/accounts/${user}/websites/${DOMAIN}/subdomains`;
  const T0 = Date.now();
  const list = async () => { const r = await hostinger('GET', base); return { r, row: (Array.isArray(r.json) ? r.json : r.json?.data || []).find((s) => String(s.domain).toLowerCase() === host) }; };
  let found = await list();
  log('GET subdomains (before)', found.r);
  if (!found.row && !process.argv.includes('--remove-only')) {
    const c = await hostinger('POST', base, { subdomain: CHECK_PREFIX, directory: CHECK_PREFIX });
    log(`POST subdomain ${CHECK_PREFIX} directory ${CHECK_PREFIX}`, c);
    for (let i = 0; i < 20 && !found.row; i++) { await sleep(6000); found = await list(); }
    log(`GET subdomains (after create, ${Math.round((Date.now() - T0) / 1000)} s)`, found.r);
  }
  if (found.row && !process.argv.includes('--remove-only')) {
    const root = String(found.row.root_directory).replace(/\/+$/, '');
    console.log(`subdomain ${host} -> ${root}`);
    await putFiles(root, [['index.html', Buffer.from('<!doctype html><meta charset="utf-8"><title>check</title><p>ida-check: idasites.com subdomain check</p>\n')]]);
    let http = await probe(`http://${host}/`);
    console.log(`  http://${host}/ -> ${JSON.stringify(http)}`);
    const s = await ssl(user, host, { redirect: false });
    console.log(`  certificate ${host}: ${s.ok ? 'active' : 'NOT active'} after ${Math.round(s.ms / 1000)} s`);
    let https = { status: 0 };
    for (let i = 0; i < 12; i++) { https = await probe(`https://${host}/`); if (https.status === 200) break; await sleep(10000); }
    console.log(`  https://${host}/ -> ${JSON.stringify(https)} (total ${Math.round((Date.now() - T0) / 1000)} s since start)`);
    http = null;
  }
  if (process.argv.includes('--keep')) return;
  await removeLabel(user, CHECK_PREFIX);
}

/** Why a label may not be removed with remove-label, or null. Never the root, www, ftp, mail or a wildcard. Pure. */
export function removeLabelProblem(label) {
  const l = String(label || '').toLowerCase();
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l)) return 'not a single label (letters, digits and dashes)';
  if (['www', 'ftp', 'mail', 'webmail', 'cpanel', 'autodiscover'].includes(l)) return `${l} belongs to idasites.com itself`;
  if (!ours(`${l}.${DOMAIN}`)) return 'not under idasites.com';
  return null;
}

/** Remove <label>.idasites.com: the subdomain, then its folder (only the expected path), then the DNS records named <label>. */
async function removeLabel(user, label) {
  const problem = removeLabelProblem(label);
  if (problem) throw new Error(`will not remove ${label}: ${problem}`);
  const host = `${label}.${DOMAIN}`;
  const base = `/api/hosting/v1/accounts/${user}/websites/${DOMAIN}/subdomains`;
  const list = async () => { const r = await hostinger('GET', base); return { r, row: (Array.isArray(r.json) ? r.json : r.json?.data || []).find((s) => String(s.domain).toLowerCase() === host) }; };
  let found = await list();
  if (found.row) {
    const root = String(found.row.root_directory).replace(/\/+$/, '');
    const d = await hostinger('DELETE', `${base}/${label}`);
    log(`DELETE subdomain ${label}`, d);
    for (let i = 0; i < 10; i++) { await sleep(5000); found = await list(); if (!found.row) break; }
    log('GET subdomains (after delete)', found.r);
    if (root.endsWith(`/domains/idasites.com/public_html/${label}`)) {
      const conn = await sftpSession();
      try {
        for (const e of await conn.sftp.readdir(root).catch(() => [])) await conn.sftp.unlink(`${root}/${e.filename}`).catch((err) => console.log(`  could not remove ${e.filename}: ${err.message}`));
        await conn.sftp.rmdir(root).then(() => console.log(`  removed folder ${root}`)).catch((err) => console.log(`  folder ${root}: ${err.message}`));
      } finally { conn.end(); }
    } else console.log(`  folder ${root} left alone (not the expected path)`);
  } else console.log(`  no subdomain ${host} on the hosting`);
  // Hostinger adds <label> ALIAS -> CDN when the subdomain is made and, on delete, swaps it for
  // <label> A and AAAA records that stay behind (seen 16 Nov 2026). The wildcard * covers any
  // label, so the leftovers only clutter the zone: remove the records named exactly <label>.
  const z = await hostinger('GET', `/api/dns/v1/zones/${DOMAIN}`);
  const left = (Array.isArray(z.json) ? z.json : []).filter((rr) => rr.name === label);
  if (left.length) {
    const filters = left.map((rr) => ({ name: rr.name, type: rr.type }));
    const d = await hostinger('DELETE', `/api/dns/v1/zones/${DOMAIN}`, { filters });
    log(`DELETE zone records ${JSON.stringify(filters)}`, d);
    await sleep(3000);
    const after = await hostinger('GET', `/api/dns/v1/zones/${DOMAIN}`);
    console.log(`zone after cleanup:\n  ${zoneLines(after.json).join('\n  ')}`);
  }
}

/** remove-label --label <x> [--apply]: the ARION Free release check's cleanup. Without --apply it only reads. */
async function cmdRemoveLabel() {
  const label = String(arg('label', '')).toLowerCase();
  const problem = removeLabelProblem(label);
  if (problem) throw new Error(`--label ${label || '(missing)'}: ${problem}`);
  const { row } = await website();
  if (!row) throw new Error('idasites.com is not a website yet');
  const host = `${label}.${DOMAIN}`;
  const subs = await hostinger('GET', `/api/hosting/v1/accounts/${row.username}/websites/${DOMAIN}/subdomains`);
  const sub = (Array.isArray(subs.json) ? subs.json : subs.json?.data || []).find((s) => String(s.domain).toLowerCase() === host);
  const z = await hostinger('GET', `/api/dns/v1/zones/${DOMAIN}`);
  const recs = (Array.isArray(z.json) ? z.json : []).filter((rr) => rr.name === label).map((rr) => `${rr.name} ${rr.type}`);
  console.log(`${host}: subdomain ${sub ? `yes (${sub.root_directory})` : 'no'}; DNS records named ${label}: ${recs.join(', ') || 'none'}`);
  if (!process.argv.includes('--apply')) { console.log('read only: add --apply to remove them'); return; }
  await removeLabel(row.username, label);
}

const COMMANDS = { read: cmdRead, 'add-website': cmdAddWebsite, setups: cmdSetups, dns: cmdDns, upload: cmdUpload, ssl: cmdSsl, 'prove-subdomain': cmdProveSubdomain, 'remove-label': cmdRemoveLabel };

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const fn = COMMANDS[process.argv[2]];
  if (!fn) { console.error(`usage: ${Object.keys(COMMANDS).join(' | ')}`); process.exit(2); }
  fn().catch((e) => { console.error(`FAILED: ${e.message}`); process.exit(1); });
}
