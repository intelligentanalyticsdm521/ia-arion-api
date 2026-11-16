// scripts/ia-site-cutover/staticTargetPlan.mjs: what set-static-target.mjs saves, for ANY website on IA's
// Hostinger account (gap G11, 16 Nov 2026; step 4 of setup-ia-site-prod.mjs, which did it for IA on 15 Nov). The
// Publishing card says "IA sets it up with you before the first publish" and has no screen for it. Pure: the
// arguments, the site row and IA's host in, the target row out, so every refusal is tested without a database.

const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const USAGE = 'usage: set-static-target.mjs --domain <domain> [--business <business id>] [--apply --confirm <domain>]';

const valueOf = (args, flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };

/** The command line, or an Error starting "REFUSED:". */
export function parseArgs(argv) {
  const args = [...argv];
  const domain = String(valueOf(args, '--domain') || '').trim().toLowerCase();
  if (!domain) throw new Error(`REFUSED: --domain is required (no website is assumed). ${USAGE}`);
  if (!DOMAIN_RE.test(domain)) throw new Error(`REFUSED: "${domain}" is not a domain`);
  const business = valueOf(args, '--business');
  if (business !== undefined && !GUID_RE.test(business)) throw new Error('REFUSED: --business must be the business id (a GUID)');
  const apply = args.includes('--apply');
  const confirm = String(valueOf(args, '--confirm') || '').trim().toLowerCase();
  if (apply && confirm !== domain) throw new Error(`REFUSED: --apply needs --confirm ${domain}`);
  return { domain, business: business ? business.toUpperCase() : null, apply };
}

/** The one site row for the domain (and the business, when named), or an Error. rows: arion.site rows with that domain. */
export function pickSite(rows, { domain, business }) {
  const live = (rows || []).filter((r) => String(r.domain || '').toLowerCase() === domain && !/^(deleted|removed)$/i.test(String(r.status || '')));
  const mine = business ? live.filter((r) => String(r.tenant_id).toUpperCase() === business) : live;
  if (!mine.length) throw new Error(`REFUSED: no website ${domain}${business ? ` for business ${business}` : ''} in arion.site`);
  if (mine.length > 1) throw new Error(`REFUSED: ${mine.length} websites named ${domain} (${mine.map((r) => `${r.site_id} business ${r.tenant_id}`).join('; ')}); name the business with --business`);
  return mine[0];
}

/** The production target: the domain's own folder on IA's Hostinger account over SFTP, switch 'swap' (only the site's own files are written). */
export function targetFor(site, domain, ia) {
  if (!ia?.host || !ia?.username) throw new Error('REFUSED: IA\'s Hostinger SSH host and user are not known');
  return {
    siteId: String(site.site_id), env: 'production', kind: 'sftp', host: ia.host, port: Number(ia.port || 22), username: ia.username,
    secretRef: ia.secretRef, rootPath: `/home/${ia.username}/domains/${domain}/public_html`, publicUrl: `https://${domain}/`, switchMode: 'swap',
  };
}

/** One line per target row, for before and after. */
export const targetLines = (rows) => (rows || []).map((t) => `${t.env}:${t.kind}@${t.root_path} -> ${t.public_url} (switch ${t.switch_mode})`);

export default { parseArgs, pickSite, targetFor, targetLines, USAGE };
