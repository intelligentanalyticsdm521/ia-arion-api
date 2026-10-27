// scripts/_cold_sender_provision.mjs — a Lead Gen business's cold sending domain
// and mailboxes on Hostinger (lib/coldSender.js).
//
//   node scripts/_cold_sender_provision.mjs --tenant <id> --plan <essentials|growth|authority>
//        --domain <their current domain> [--owner "<owner name>"] [--reply-to <real inbox>]
//        [--forward <https://their site>] [--expect <the domain the owner OK'd>]
//        [--choose <the owner's own pick>] [--apply]
//
// Without --apply: a dry run. It searches Hostinger for the variations, reads the
// catalog prices and prints the pick, the price and the mailboxes. It buys
// nothing and writes nothing.
// With --apply: buys ONLY --expect (or --choose) if it is still the pick and both
// prices are <= $19.99/yr (.com or .net only), writes the DNS, makes the mailboxes once the free
// email is claimed, and records them (needs migration 104 on iadm_services and
// COLD_SENDER_MAILBOX_KEY).
//
// The token: HOSTINGER_API_TOKEN, else read from Key Vault kv-iadm-prod secret
// arion-hosting-api-token (the one app-arion-api-prod uses). Never printed.

import { SecretClient } from '@azure/keyvault-secrets';
import { DefaultAzureCredential } from '@azure/identity';

function argsOf(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    out[k] = v;
  }
  return out;
}

const a = argsOf(process.argv.slice(2));
if (!a.tenant || !a.plan || !a.domain) {
  console.error('Usage: --tenant <id> --plan <essentials|growth|authority> --domain <current domain> [--owner ..] [--reply-to ..] [--forward ..] [--expect ..] [--choose ..] [--apply]');
  process.exit(2);
}
if (a.apply === true && !a.expect && !a.choose) {
  console.error('--apply buys only the domain named with --expect (the dry run pick) or --choose.');
  process.exit(2);
}

if (!String(process.env.HOSTINGER_API_TOKEN || '').trim() || String(process.env.HOSTINGER_API_TOKEN).startsWith('@Microsoft.KeyVault')) {
  const kv = new SecretClient(process.env.KEY_VAULT_URI || 'https://kv-iadm-prod.vault.azure.net/', new DefaultAzureCredential());
  const s = await kv.getSecret(process.env.HOSTINGER_TOKEN_SECRET || 'arion-hosting-api-token');
  process.env.HOSTINGER_API_TOKEN = String(s.value || '').trim();
}
if (!process.env.HOSTINGER_API_TOKEN) { console.error('No Hostinger API token.'); process.exit(1); }

// lib/hostinger.js reads the token when it loads, so it loads after the token is set.
const { provisionColdSender, defaultColdSenderDeps } = await import('../lib/coldSender.js');
const deps = await defaultColdSenderDeps();
const apply = a.apply === true;

if (!apply) {
  // A dry run reads the store only to resume; before migration 104 there is nothing to resume.
  const real = deps.store;
  deps.store = {
    ...real,
    async findDomain(t) {
      try { return await real.findDomain(t); } catch (e) {
        // Before 104 (or with no database from this machine) there is nothing to resume.
        console.warn(`(no saved cold sender read: ${/Invalid object name/i.test(e.message) ? 'migration 104 not applied yet' : e.message.slice(0, 120)})`);
        return null;
      }
    },
  };
}

const out = await provisionColdSender({
  tenantId: a.tenant, plan: a.plan, businessDomain: a.domain,
  ownerName: a.owner === true ? undefined : a.owner, replyTo: a['reply-to'], forwardTo: a.forward,
  expectDomain: a.expect, chosenDomain: a.choose,
  confirm: apply,
}, deps);

const money = (c) => (c == null ? '-' : `$${(c / 100).toFixed(2)}`);
console.log(apply ? '== APPLY ==' : '== DRY RUN (nothing bought) ==');
console.log(out.message);
if (out.labels) console.log('Variations searched:', out.labels.join(', '));
if (out.available) console.log('Available:', out.available.join(', ') || '(none)');
if (out.prices) for (const [t, p] of Object.entries(out.prices)) console.log(`  .${t}: first year ${money(p.firstCents)}, renews ${money(p.renewCents)} (${p.itemId})`);
if (out.considered?.length) console.log('Under the cap:', out.considered.map((c) => `${c.domain} ${money(c.firstCents)}/${money(c.renewCents)}`).join('; '));
if (out.overCap?.length) console.log('Over the cap (refused):', out.overCap.length, 'e.g.', out.overCap.slice(0, 3).map((c) => `${c.domain} ${money(c.firstCents)}/${money(c.renewCents)}`).join('; '));
if (out.skipped?.length) console.log('Skipped:', out.skipped.map((c) => `${c.domain} (${c.reason})`).join('; '));
if (out.proposal) console.log(`PICK: ${out.proposal.domain}  first year ${money(out.proposal.first_year_cents)}, renews ${money(out.proposal.renewal_cents)}/yr`);
if (out.freeEmail) console.log(`Email: Hostinger Free Business Email, ${out.freeEmail.mailboxes} mailboxes on the domain, $0, free until ${out.freeEmail.free_until || '(date not read)'}`);
if (out.mailboxes) console.log('Mailboxes:', (out.mailboxes || []).map((m) => (typeof m === 'string' ? m : m.address)).join(', '));
console.log(JSON.stringify({ ok: out.ok, error: out.error || null, dryRun: out.dryRun ?? !apply, domain: out.domain || null, status: out.status || null }));
process.exit(0);
