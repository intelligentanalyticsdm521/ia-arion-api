// Loads named app settings of app-arion-api-prod into process.env, resolving Key Vault references (read-only diagnostics).
import { execSync } from 'node:child_process';
import { AzureCliCredential } from '@azure/identity';
import { SecretClient } from '@azure/keyvault-secrets';
export async function loadProdEnv(names) {
  const all = JSON.parse(execSync('az webapp config appsettings list -g rg-apps-prod -n app-arion-api-prod -o json', { encoding: 'utf8', maxBuffer: 1 << 26 }));
  const cred = new AzureCliCredential();
  for (const n of names) {
    let v = all.find((x) => x.name === n)?.value || '';
    let vault = null, secret = null, m;
    if ((m = /VaultName=([^;]+);SecretName=([^;)]+)/.exec(v))) { vault = `https://${m[1]}.vault.azure.net`; secret = m[2]; }
    else if ((m = /SecretUri=(https:\/\/[^\/]+)\/secrets\/([^\/)]+)/.exec(v))) { vault = m[1]; secret = m[2]; }
    if (vault) v = (await new SecretClient(vault, cred).getSecret(secret)).value;
    if (v) process.env[n] = v;
  }
}
