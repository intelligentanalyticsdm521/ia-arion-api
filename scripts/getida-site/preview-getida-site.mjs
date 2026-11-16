// scripts/getida-site/preview-getida-site.mjs: the PRIVATE preview of getida.ai for Brandon's demo
// (by 22 Nov 2026: "a private website with the ask IDA and then the JARVIS style IDA that we
// mocked up"). It compiles the getida.ai design (scripts/dev/getida-site/design.mjs, the five
// design calls of 12 Nov) with the Portal's own compiler, adds the Ask IDA bubble and the IDA
// Presence page (both against UAT's LUMEN, demo-api.getida.ai), keeps every page out of search
// engines, and can publish the files to a subdomain on IA's Hostinger hosting over SFTP.
//
//   node scripts/getida-site/preview-getida-site.mjs                 build only (dry run): files to --out
//        [--portal-repo C:/dev/iadm/gk-portal]   the Portal checkout whose compiler draws the site
//        [--host preview.getida.ai]              the private address (its origin goes into canonical links)
//        [--ask-ida-api https://demo-api.getida.ai/api/v1/ida-demo]   UAT LUMEN (never production)
//        [--portal https://uat-portal.getida.ai] where Log in, Start free and the walkthroughs go
//        [--out <folder>]                        default %TEMP%/ida-preview/<host>
//        [--make-subdomain]  Hostinger: POST /api/hosting/v1/accounts/{user}/websites/{parent}/subdomains
//        [--upload]          SFTP to the subdomain's folder (Key Vault ARION-HOSTINGER-SSH-*)
//
// Search engines, three ways (a link found somewhere must not put a copy of the site in results):
// every page has <meta name="robots" content="noindex, nofollow">; robots.txt disallows everything;
// no sitemap; and the .htaccess sends X-Robots-Tag "noindex, nofollow" on every file. The preview is
// never linked from any public page. The checks run before anything is written or sent.
//
// Secrets: the Hostinger API token (Key Vault arion-hosting-api-token) and the SFTP key are read
// with the signed-in Azure CLI and never printed.

import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as T from '../../lib/sitePublish/transforms.js';
import { askIdaEmbed } from '../../lib/askIda/askIdaWidget.js';
import { presencePage } from '../../lib/askIda/presencePage.js';

export const DEFAULTS = Object.freeze({
  host: 'preview.getida.ai',
  askIdaApi: 'https://demo-api.getida.ai/api/v1/ida-demo',
  portal: 'https://uat-portal.getida.ai',
  portalRepo: 'C:/dev/iadm/gk-portal',
  hostingUser: 'u142423944',
  vault: 'kv-iadm-prod',
});
export const PRESENCE_PATH = 'presence/index.html';
const NOINDEX_META = '<meta name="robots" content="noindex, nofollow">';

export function readArgs(argv = process.argv.slice(2)) {
  const flag = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
  const host = String(flag('host', DEFAULTS.host)).toLowerCase();
  return {
    host,
    askIdaApi: String(flag('ask-ida-api', DEFAULTS.askIdaApi)),
    portal: String(flag('portal', DEFAULTS.portal)).replace(/\/+$/, ''),
    portalRepo: String(flag('portal-repo', DEFAULTS.portalRepo)),
    out: String(flag('out', path.join(os.tmpdir(), 'ida-preview', host))),
    makeSubdomain: argv.includes('--make-subdomain'),
    upload: argv.includes('--upload'),
  };
}

/** What is wrong with these settings, in plain words (empty = fine). Pure. */
export function problems(o) {
  const out = [];
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(o.host)) out.push(`--host ${o.host} is not an address`);
  // The parent must be a site we own on IA's hosting, and the preview never IS the public site.
  if (o.host === 'getida.ai' || o.host === 'www.getida.ai') out.push('the preview is never the public getida.ai address');
  // UAT only (the demo business lives there): demo-api.getida.ai or a *uat* App Service, never production.
  if (!/^https:\/\/(demo-api\.getida\.ai|[a-z0-9-]*-uat\.azurewebsites\.net)\/api\/v1\/ida-demo$/i.test(o.askIdaApi)) out.push('--ask-ida-api must be UAT LUMEN (https://demo-api.getida.ai/api/v1/ida-demo), never production');
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(o.portal)) out.push('--portal must be https://<host>');
  return out;
}

/**
 * The compiled site, made into the private preview. Pure.
 * @param {Map<string, Buffer>} files  the compiler's files
 * @param {{ headHtml: string, askIdaApi: string, portal: string }} o
 * @returns {Map<string, Buffer>}
 */
export function previewFiles(files, { headHtml = '', askIdaApi, portal }) {
  const tracking = T.normalizeTracking({ headHtml, bodyHtml: askIdaEmbed({ api: askIdaApi, presence: '/presence/' }) });
  let out = T.transformPages(files, { tracking });
  out = new Map(out);
  // IDA Presence: its own page (the orb and its script are larger than the builder's code box).
  out.set(PRESENCE_PATH, Buffer.from(presencePage({ api: askIdaApi, site: '/', portal, noindex: false }), 'utf8'));
  out = T.withNotFoundPage(out, {});
  // Staging's rules: noindex on every page, robots.txt keeps everyone out, no sitemap.
  out = T.forStaging(out);
  out = T.withStaticHostFiles(out, { staging: true });
  return out;
}

/** The checks that must hold before a byte is written or sent. Pure. @returns {string[]} what failed */
export function privacyChecks(files) {
  const bad = [];
  if (files.has('sitemap.xml')) bad.push('sitemap.xml is in the files');
  const robots = files.get('robots.txt')?.toString('utf8') || '';
  if (!/User-agent:\s*\*\s*\nDisallow:\s*\/\s*$/m.test(robots)) bad.push('robots.txt does not disallow everything');
  const ht = files.get('.htaccess')?.toString('utf8') || '';
  if (!/X-Robots-Tag "noindex, nofollow"/.test(ht)) bad.push('.htaccess has no X-Robots-Tag noindex');
  const pages = [...files.keys()].filter((p) => p.endsWith('.html'));
  if (!pages.includes('index.html')) bad.push('no home page');
  if (!pages.includes(PRESENCE_PATH)) bad.push('no IDA Presence page');
  for (const p of pages) {
    const html = files.get(p).toString('utf8');
    if (!/<meta name="robots" content="noindex[^"]*"/i.test(html)) bad.push(`${p} has no noindex`);
  }
  return bad;
}

/* ── I/O below: the compiler, Key Vault, Hostinger, SFTP ─────────────────── */

function kv(name, vault = DEFAULTS.vault) {
  return execFileSync('az', ['keyvault', 'secret', 'show', '--vault-name', vault, '--name', name, '--query', 'value', '-o', 'tsv'], { encoding: 'utf8', shell: process.platform === 'win32' }).trim();
}

async function hostinger(method, apiPath, body) {
  const token = kv('arion-hosting-api-token');
  const r = await fetch(`https://developers.hostinger.com${apiPath}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
}

/** The subdomain's folder on the host, or null when it is not there. */
export async function findSubdomain(host, user = DEFAULTS.hostingUser, call = hostinger) {
  const [sub, ...rest] = host.split('.');
  const parent = rest.join('.');
  const r = await call('GET', `/api/hosting/v1/accounts/${user}/websites/${encodeURIComponent(parent)}/subdomains`);
  if (r.status === 404) return { parentMissing: true, parent, sub };
  if (r.status !== 200 || !Array.isArray(r.json)) throw new Error(`Hostinger answered ${r.status} for the subdomains of ${parent}`);
  const row = r.json.find((s) => String(s.domain).toLowerCase() === host);
  return { parent, sub, row: row || null };
}

async function compile(o) {
  const repo = path.resolve(o.portalRepo);
  register(pathToFileURL(path.join(repo, 'scripts', 'test-ts-hooks.mjs')).href, pathToFileURL(path.join(repo, 'scripts') + path.sep));
  process.env.GETIDA_PORTAL_URL = o.portal;   // design.mjs reads it when it loads
  const { compileForPublish } = await import(pathToFileURL(path.join(repo, 'src', 'arion', 'sites', 'sitePublish.ts')).href);
  const { buildSite, productPagesFromEnv } = await import('../dev/getida-site/design.mjs');
  const { loadImages, headCode, DEFAULT_BRAND_DIR } = await import('../dev/getida-site/images.mjs');
  // The product pages only with GETIDA_PRODUCT_PAGES=on (design.mjs), as on the live site.
  const design = buildSite(loadImages(DEFAULT_BRAND_DIR), { productPages: productPagesFromEnv() });
  const raw = compileForPublish(design, { origin: `https://${o.host}` });
  // A Site icon's pictures come as { base64 } (Portal src/design/siteIcon.ts), as the publish route takes them.
  const files = new Map(Object.entries(raw).map(([p, b]) => [p, Buffer.isBuffer(b) ? b : b && typeof b === 'object' && typeof b.base64 === 'string' ? Buffer.from(b.base64, 'base64') : Buffer.from(String(b), 'utf8')]));
  return { files, headHtml: headCode(DEFAULT_BRAND_DIR), pages: design.pages.length };
}

async function main() {
  const o = readArgs();
  const bad = problems(o);
  if (bad.length) { console.error(`REFUSED: ${bad.join('; ')}`); process.exit(2); }
  const { files, headHtml, pages } = await compile(o);
  const out = previewFiles(files, { headHtml, askIdaApi: o.askIdaApi, portal: o.portal });
  const failed = privacyChecks(out);
  if (failed.length) { console.error(`REFUSED (privacy checks): ${failed.join('; ')}`); process.exit(2); }
  fs.rmSync(o.out, { recursive: true, force: true });
  for (const [p, b] of out) { const f = path.join(o.out, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); }
  const htmlCount = [...out.keys()].filter((p) => p.endsWith('.html')).length;
  console.log(`built ${pages} pages + IDA Presence: ${out.size} files (${htmlCount} pages, all noindex), robots.txt disallow all, no sitemap -> ${o.out}`);
  console.log(`Ask IDA and IDA Presence -> ${o.askIdaApi}; Log in / Start free -> ${o.portal}`);

  if (!o.makeSubdomain && !o.upload) { console.log('dry run: add --make-subdomain and/or --upload'); return; }
  let found = await findSubdomain(o.host);
  if (found.parentMissing) {
    console.error(`STOPPED: ${found.parent} is not a website on IA's Hostinger hosting (Hostinger answered 404 for its subdomains), so ${o.host} cannot be made with the subdomain call. Add ${found.parent} as a website first (runbook step 1), or use another address.`);
    process.exit(3);
  }
  if (!found.row && o.makeSubdomain) {
    const r = await hostinger('POST', `/api/hosting/v1/accounts/${DEFAULTS.hostingUser}/websites/${encodeURIComponent(found.parent)}/subdomains`, { subdomain: found.sub, directory: found.sub });
    console.log(`Hostinger make subdomain ${o.host}: ${r.status} ${r.text.slice(0, 300)}`);
    if (r.status >= 300) process.exit(3);
    found = await findSubdomain(o.host);
  }
  if (!found.row) { console.error(`STOPPED: ${o.host} is not on the host yet (run with --make-subdomain).`); process.exit(3); }
  console.log(`subdomain: ${found.row.domain} -> ${found.row.root_directory}`);
  if (!o.upload) return;
  const M = await import('../../lib/sitePublish/manifest.js');
  const { publishSftp } = await import('../../lib/sitePublish/targets/sftp.js');
  const { rehydratePem } = await import('../../lib/sitePublish/secretRef.js');
  const config = { host: kv('ARION-HOSTINGER-SSH-HOST'), port: Number(kv('ARION-HOSTINGER-SSH-PORT')) || 22, username: kv('ARION-HOSTINGER-SSH-USER'), root_path: found.row.root_directory, switch_mode: 'swap' };
  const manifest = M.buildManifest(out);
  const res = await publishSftp({ files: out, manifest, previous: null, version: 1, config, secret: { privateKey: rehydratePem(kv('ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM')) }, log: (m) => console.log(`sftp: ${m}`) });
  console.log(`uploaded: ${JSON.stringify(res)} -> https://${o.host}/  and  https://${o.host}/presence/`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((e) => { console.error(`FAILED: ${e.message}`); process.exit(1); });
}

export default { readArgs, problems, previewFiles, privacyChecks, findSubdomain, DEFAULTS, PRESENCE_PATH };
