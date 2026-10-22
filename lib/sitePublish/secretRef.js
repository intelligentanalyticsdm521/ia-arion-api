// lib/sitePublish/secretRef.js — a publish target's credential is stored as a
// REFERENCE (arion.site_publish_target.secret_ref) and read only at the moment
// of a publish. It is never returned by a route, never logged, never stored.
//
//   kv:<secret-name>   Azure Key Vault (KEY_VAULT_URI). Production only: a dev
//                      machine never reads the production vault for a publish.
//   env:<NAME>         an environment variable. Dev only (NODE_ENV not
//                      'production'): the local SFTP host's password.
//
// The Hostinger master key already in Key Vault (ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM)
// is the usual kv: reference for a site we host; a key is told apart from a
// password by its PEM header.

import { SecretClient } from '@azure/keyvault-secrets';
import { DefaultAzureCredential } from '@azure/identity';

let client = null;
function vault(env) {
  if (!client) client = new SecretClient(env.KEY_VAULT_URI || 'https://kv-iadm-prod.vault.azure.net/', new DefaultAzureCredential());
  return client;
}

export function describeRef(ref) {
  const s = String(ref || '');
  if (s.startsWith('kv:')) return 'Stored in Key Vault';
  if (s.startsWith('env:')) return 'Stored on this server (development)';
  return 'Not set';
}

/**
 * @returns {Promise<{ password?: string, privateKey?: string }>}
 * @throws with a plain sentence when the reference cannot be read here.
 */
export async function resolveSecretRef(ref, { env = process.env, readVault = null } = {}) {
  const s = String(ref || '').trim();
  const production = env.NODE_ENV === 'production';
  let value = null;
  if (s.startsWith('env:')) {
    if (production) throw Object.assign(new Error('This publish target names a development credential, which production never reads.'), { code: 'SECRET_REF_REFUSED' });
    value = env[s.slice(4)] || null;
  } else if (s.startsWith('kv:')) {
    if (!production && env.SITE_PUBLISH_ALLOW_VAULT !== 'true') {
      throw Object.assign(new Error('This publish target uses a Key Vault credential, which is read only in production.'), { code: 'SECRET_REF_REFUSED' });
    }
    const name = s.slice(3);
    if (!/^[A-Za-z0-9-]{1,127}$/.test(name)) throw Object.assign(new Error('The credential reference is not a Key Vault name.'), { code: 'SECRET_REF_BAD' });
    const got = readVault ? await readVault(name) : await vault(env).getSecret(name);
    value = got?.value ?? got ?? null;
  } else {
    throw Object.assign(new Error('This publish target has no credential.'), { code: 'SECRET_REF_MISSING' });
  }
  if (!value) throw Object.assign(new Error('The publish credential could not be read.'), { code: 'SECRET_UNREADABLE' });
  const v = String(value);
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(v)) return { privateKey: rehydratePem(v) };
  return { password: v };
}

/** A key stored on one line in Key Vault gets its PEM line breaks back (as lib/hostingerSsh.js does). */
export function rehydratePem(raw) {
  if (raw.includes('\n')) return raw;
  const m = raw.match(/-----BEGIN ([^-]+)----- (.+) -----END \1-----/);
  if (!m) return raw;
  const body = m[2].trim().split(/\s+/).join('\n');
  return `-----BEGIN ${m[1]}-----\n${body}\n-----END ${m[1]}-----\n`;
}

export default { resolveSecretRef, describeRef, rehydratePem };
