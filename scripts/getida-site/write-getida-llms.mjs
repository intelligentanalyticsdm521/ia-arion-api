#!/usr/bin/env node
// scripts/getida-site/write-getida-llms.mjs: getida.ai/llms.txt, the one file at the site root that tells AI tools
// what IDA AI is and where each product page is (SCOPE_GETIDA_PRODUCT_PAGES_2026-11-15, question 5 = A: uploaded
// like the demo videos, written from the same page data, so it always matches the pages).
//
//   node scripts/getida-site/write-getida-llms.mjs                    dry run: prints the file
//   node scripts/getida-site/write-getida-llms.mjs --dev              DEV: into the dev publish folder (<folder root>/getida-ai/llms.txt)
//   node scripts/getida-site/write-getida-llms.mjs --host preview.getida.ai --upload                the private preview
//   node scripts/getida-site/write-getida-llms.mjs --host getida.ai --upload --confirm getida.ai    the public site: Brandon's go only
//
// Why outside Website Studio: a publish writes only sitemap.xml and robots.txt for a site (Portal src/design/compile.ts
// compileSite). A .txt file is allowed on the host (lib/sitePublish/fileGuard.js refuses only server code and host
// settings), and a Website Studio publish (swap) removes only files an earlier release published, so the file survives
// every publish, as the videos do. Rerun it whenever the product pages change.
//
// The words: each page's own search title and description (design.mjs buildSite, product-pages.mjs). No price here:
// prices live on the Pricing page only (Brandon, 15 Nov 2026: "the pricing can be separte from the product pages").
// The SFTP key for --upload is read with the signed-in Azure CLI (Key Vault ARION-HOSTINGER-SSH-*) and never printed.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { buildSite, ULTRA_LIVE } from '../dev/getida-site/design.mjs';
import { PRODUCT_PAGES, ORIGIN, pathOf } from '../dev/getida-site/product-pages.mjs';
import { targetFor, DEFAULTS } from './upload-getida-videos.mjs';

export const FILE = 'llms.txt';
/** The dev publish folder's site folder (seed-getida-site.mjs FOLDER). */
export const DEV_FOLDER = 'getida-ai';

const NO_IMAGES = new Proxy({}, { get: (_, k) => ({ src: 'data:image/png;base64,AA==', alt: String(k) }) });
const plain = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&rarr;/g, 'to').replace(/&middot;/g, '·').replace(/\s+/g, ' ').trim();

/**
 * The llms.txt text (llmstxt.org: an H1, a one-paragraph summary, then H2 lists of links with a line each). PURE.
 * @param {object} [site] a built getida.ai design (buildSite); built here without pictures when not given
 */
export function llmsText(site = buildSite(NO_IMAGES)) {
  const page = (id) => site.pages.find((p) => p.id === id);
  const line = (id, url, name = page(id).title) => `- [${name}](${url}): ${plain(page(id).meta.description)}`;
  // Only the product pages the site has (none while they are switched off: design.mjs GETIDA_PRODUCT_PAGES).
  const products = PRODUCT_PAGES.filter((p) => page(`product-${p.key}`)).map((p) => {
    const pg = page(`product-${p.key}`);
    return `- [${p.k}](${ORIGIN}${pathOf(p)}): ${p.kicker}. ${plain(pg.meta.description)}`;
  });
  return [
    '# IDA AI',
    '',
    '> IDA AI is one place to run a small business: website, customers, jobs, invoices, books and reports, with AI (IDA) built into every product. Each product has its own Intelligence Layer, IDA\'s own AI for that part of the business: it answers from the business\'s own data, says where each answer came from, and asks before anything is sent, posted or charged. ARION, SPARK, OLIVER, STELLA and ARGUS can be started free; FORGE is software built for you with our sister company Intelligent Analytics.',
    '',
    ...(products.length ? ['## Products', '', ...products, ''] : []),
    '## IDA AI',
    '',
    `- [What an Intelligence Layer is](${ORIGIN}/#intelligence-layer): every product has its own Intelligence Layer, an expert in one part of the business, working from the business's own records.`,
    `- [IDA AI models](${ORIGIN}/pricing/#ida-pricing): IDA Basic reads and answers on every plan; IDA Advanced also writes and runs the agents you set up; IDA Ultra${ULTRA_LIVE ? '' : ' (coming soon)'} adds deep analysis and comes to you with the next move.`,
    '',
    '## Pricing',
    '',
    `- [Pricing](${ORIGIN}/pricing/): every plan and price, product by product, paid monthly or yearly.`,
    '',
    '## Optional',
    '',
    line('products', `${ORIGIN}/products/`, 'All products'),
    line('how-to', `${ORIGIN}/how-to/`),
    line('agencies', `${ORIGIN}/agencies/`),
    line('about', `${ORIGIN}/about/`),
    line('terms', `${ORIGIN}/terms/`),
    line('privacy', `${ORIGIN}/privacy/`),
    '',
  ].join('\n');
}

/** DEV: write the file into a local site folder when it is not already there with the same bytes. */
export function writeToFolder(dir, text = llmsText(), { read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null), write = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); } } = {}) {
  const dest = path.join(dir, FILE);
  if (read(dest) === text) return { written: false, path: dest };
  write(dest, text);
  return { written: true, path: dest };
}

function kv(name, vault = DEFAULTS.vault) {
  return execFileSync('az', ['keyvault', 'secret', 'show', '--vault-name', vault, '--name', name, '--query', 'value', '-o', 'tsv'], { encoding: 'utf8', shell: process.platform === 'win32' }).trim();
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
  const text = llmsText();
  if (argv.includes('--dev')) {
    if (String(process.env.NODE_ENV || '').toLowerCase() === 'production') { console.error('REFUSED: NODE_ENV is production.'); process.exit(2); }
    await import('dotenv/config');   // SITE_PUBLISH_FOLDER, as the seed and arion-api read it
    const { folderRoot } = await import('../../lib/sitePublish/targets/folder.js');
    const r = writeToFolder(path.join(folderRoot(), DEV_FOLDER), text);
    console.log(`${r.written ? 'written' : 'unchanged'} ${r.path} (${text.length} characters)`);
    return;
  }
  const host = flag('host', null);
  if (!host || !argv.includes('--upload')) { console.log(text); console.log(`dry run: ${text.length} characters. --dev writes the dev publish folder; --host <host> --upload sends it.`); return; }
  const t = targetFor(host, { confirm: flag('confirm', null) });
  if (t.refused) { console.error(`REFUSED: ${t.refused}`); process.exit(2); }
  let root = t.root;
  if (t.subdomain) {
    const { findSubdomain } = await import('./preview-getida-site.mjs');
    const found = await findSubdomain(host);
    if (found.parentMissing || !found.row) { console.error(`STOPPED: ${host} is not on IA's hosting yet.`); process.exit(3); }
    root = found.row.root_directory;
  }
  const { connectSftp } = await import('../../lib/sitePublish/targets/sftp.js');
  const { rehydratePem } = await import('../../lib/sitePublish/secretRef.js');
  const conn = await connectSftp({ host: kv('ARION-HOSTINGER-SSH-HOST'), port: Number(kv('ARION-HOSTINGER-SSH-PORT')) || 22, username: kv('ARION-HOSTINGER-SSH-USER'), privateKey: rehydratePem(kv('ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM')) });
  try {
    const dest = `${root.replace(/\/+$/, '')}/${FILE}`;
    await conn.sftp.writeFile(`${dest}.ia-next`, Buffer.from(text, 'utf8'));
    try { await conn.sftp.unlink(dest); } catch { /* new */ }
    await conn.sftp.rename(`${dest}.ia-next`, dest);
  } finally { try { conn.end(); } catch { /* closing */ } }
  console.log(`done: https://${host}/${FILE}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((e) => { console.error(`FAILED: ${e.message}`); process.exit(1); });
}

export default { llmsText, writeToFolder, FILE, DEV_FOLDER };
