// test/static-target-plan.test.js — set-static-target.mjs (gap G11, 16 Nov 2026): where a client website publishes
// after its move to static files. --domain required, --apply needs --confirm of the same domain, exactly one site
// row (the business when named), the target is the domain's own folder on IA's Hostinger account. Pure, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseArgs, pickSite, targetFor, targetLines } from '../scripts/ia-site-cutover/staticTargetPlan.mjs';

const RII = '12839687-67FA-4144-A152-1219D1A64901';
const IA_HOST = { host: 'ssh.example', port: 65002, username: 'u142423944', secretRef: 'kv:ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM' };

test('the command line: --domain required; a dry run unless --apply --confirm <the same domain>; the business is a GUID', () => {
  assert.throws(() => parseArgs([]), /REFUSED: --domain is required/);
  assert.throws(() => parseArgs(['--domain', 'not a domain']), /not a domain/);
  assert.throws(() => parseArgs(['--domain', 'rollinginitllc.com', '--apply']), /--apply needs --confirm rollinginitllc.com/);
  assert.throws(() => parseArgs(['--domain', 'rollinginitllc.com', '--apply', '--confirm', 'midwestagservices.com']), /--confirm rollinginitllc.com/);
  assert.throws(() => parseArgs(['--domain', 'rollinginitllc.com', '--business', 'RII']), /GUID/);
  assert.deepEqual(parseArgs(['--domain', 'RollingInItLLC.com']), { domain: 'rollinginitllc.com', business: null, apply: false });
  assert.deepEqual(parseArgs(['--domain', 'rollinginitllc.com', '--business', RII.toLowerCase(), '--apply', '--confirm', 'rollinginitllc.com']), { domain: 'rollinginitllc.com', business: RII, apply: true });
});

test('the site row: exactly one for the domain (and the business when named), deleted rows ignored', () => {
  const row = { site_id: '4E3B2AE2-4133-4813-84AA-4196661ED6F9', tenant_id: RII, domain: 'rollinginitllc.com', status: 'active' };
  assert.equal(pickSite([row], { domain: 'rollinginitllc.com', business: null }), row);
  assert.throws(() => pickSite([], { domain: 'rollinginitllc.com', business: null }), /no website rollinginitllc.com/);
  assert.throws(() => pickSite([row], { domain: 'rollinginitllc.com', business: '8C9527B9-8999-4B31-A306-F3D4CCC39FBD' }), /no website .* for business/);
  const other = { ...row, site_id: 'AAAAAAAA-0000-0000-0000-000000000000', tenant_id: '8C9527B9-8999-4B31-A306-F3D4CCC39FBD' };
  assert.throws(() => pickSite([row, other], { domain: 'rollinginitllc.com', business: null }), /2 websites named rollinginitllc.com/);
  assert.equal(pickSite([row, other], { domain: 'rollinginitllc.com', business: RII }), row);
  assert.equal(pickSite([row, { ...other, status: 'deleted' }], { domain: 'rollinginitllc.com', business: null }), row);
});

test('the target: SFTP to the domain\'s own public_html on IA\'s account, swap, its https address', () => {
  const t = targetFor({ site_id: '4E3B2AE2-4133-4813-84AA-4196661ED6F9' }, 'rollinginitllc.com', IA_HOST);
  assert.deepEqual(t, {
    siteId: '4E3B2AE2-4133-4813-84AA-4196661ED6F9', env: 'production', kind: 'sftp', host: 'ssh.example', port: 65002, username: 'u142423944',
    secretRef: 'kv:ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM', rootPath: '/home/u142423944/domains/rollinginitllc.com/public_html', publicUrl: 'https://rollinginitllc.com/', switchMode: 'swap',
  });
  assert.throws(() => targetFor({ site_id: 'x' }, 'rollinginitllc.com', { host: '' }), /not known/);
  assert.deepEqual(targetLines([{ env: 'production', kind: 'sftp', root_path: t.rootPath, public_url: t.publicUrl, switch_mode: 'swap' }]), [`production:sftp@${t.rootPath} -> https://rollinginitllc.com/ (switch swap)`]);
});
