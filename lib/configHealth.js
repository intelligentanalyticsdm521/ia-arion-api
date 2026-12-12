// lib/configHealth.js - which settings arion-api REQUIRES in production, and
// whether each one is actually there.
//
// WHY (Brandon, 23 Oct 2026: "This is a massive issue... make sure this doesn't
// happen again"). On 18 Apr 2026 func-iadm-arion-prod got a new managed
// identity and its Key Vault grant was left on the deleted one. Every Key
// Vault-referenced setting then held the literal "@Microsoft.KeyVault(...)"
// text (or nothing), the code read each one as "not configured" and skipped
// quietly, and rank checks, Hostinger, Google sign-in, Bing and the plan gate
// did nothing for six months without anybody being told.
//
// WHAT THIS DOES. One list (SETTINGS) of what this app needs. For each one it
// says present, missing (empty) or unresolved (still a Key Vault reference).
// /health carries "config": { ok, missing: [names], unresolved: [names] }; the
// app logs one [config-health] error per problem at startup; the code paths
// that used to skip quietly call reportSkip(). lib/configWatch.js reads every
// app's block hourly and emails Brandon.
//
// NEVER A VALUE. Only names and states leave this file (test/config-health).
// SAME SHAPE IN EVERY REPO: the list differs, the engine below does not.

export const APP = "arion-api";

/** The text App Service leaves in a setting it could not resolve from Key Vault. */
export const KV_REFERENCE_PREFIX = "@microsoft.keyvault(";

/**
 * `names` = canonical first, then older spellings the code still accepts.
 * `optional: true` = runs correctly without it (a default, a Key Vault
 * fallback read by the code itself, or a feature genuinely off). A missing
 * optional setting is fine; an UNRESOLVED one is still a problem.
 */
export const SETTINGS = Object.freeze([
  // Databases (managed identity; the server names are settings).
  { names: ["PLATFORM_SQL_SERVER", "SQL_SERVER"], why: "the iadm_platform SQL server" },
  { names: ["SERVICES_SQL_SERVER", "SQL_SERVER"], why: "the iadm_services SQL server" },
  // Sign-in.
  { names: ["AUTH_METADATA_ADDRESS"], why: "the sign-in authority every portal call is checked against" },
  { names: ["AUTH_API_AUDIENCE"], why: "the audience a portal token must carry" },
  { names: ["IADM_PORTAL_CLIENT_ID"], why: "the portal's app id (surface detection)" },
  { names: ["IDA_PORTAL_CLIENT_ID"], optional: true, why: "IDA's own Portal sign-in app on app.getida.ai (unset = the shared app; RUNBOOK_IDA_APP_DOMAIN_2026-11-13)" },
  { names: ["CORS_ORIGINS"], why: "the portal origins allowed to call (defaults to localhost only)" },
  // platform-api: the plan gate, business names, the outbox gate.
  { names: ["PLATFORM_API_URL", "PLATFORM_API_BASE_URL", "PLATFORM_API_BASE"], why: "platform-api's address (plan gate, outbox gate)" },
  { names: ["PLATFORM_INTERNAL_TOKEN", "PLATFORM_INTERNAL_SERVICE_TOKEN", "LUMEN_INTERNAL_SERVICE_TOKEN"], why: "the token platform-api's /internal accepts" },
  // The /internal doors arion-func rings.
  { names: ["ARION_INGEST_KEY"], why: "the key every /internal door here accepts (arion-func's timers)" },
  // LUMEN / SPARK.
  { names: ["LUMEN_API_BASE_URL", "LUMEN_API_URL", "SPARK_API_BASE_URL"], why: "LUMEN's address (SPARK intake, social hand-off, welcome email)" },
  { names: ["LUMEN_INTERNAL_SERVICE_TOKEN", "LUMEN_INTERNAL_TOKEN", "LUMEN_WALKTHROUGH_SEED_TOKEN", "WALKTHROUGH_SEED_INTERNAL_TOKEN"], why: "the token LUMEN's internal routes accept" },
  // SEO: our own rank checks (the data feed) and SE Ranking side by side.
  { names: ["DATAFORSEO_LOGIN"], why: "the rank-check data feed account" },
  { names: ["DATAFORSEO_PASSWORD"], why: "the rank-check data feed account" },
  { names: ["DATAFORSEO_BASE"], why: "the rank-check data feed address" },
  { names: ["SERANKING_API_SYSTEM_KEY", "SE_RANKING_API_SYSTEM_KEY", "SE-RANKING-API-SYSTEM-KEY", "SE_RANKING_API_KEY"], optional: true, why: "SE Ranking (retired 12 Dec 2026, lib/seRankingRetired.js; only a hand run with SERANKING_ENABLED=1 reads it)" },
  // Hosting, Google, Bing.
  { names: ["HOSTINGER_API_TOKEN"], why: "Hostinger (websites, DNS, domains)" },
  { names: ["GOOGLE_OAUTH_CLIENT_ID"], why: "Google sign-in (Search Console, Business Profile)" },
  { names: ["GOOGLE_OAUTH_CLIENT_SECRET"], why: "Google sign-in and token refresh" },
  { names: ["GOOGLE_OAUTH_REDIRECT_URI"], why: "Google sign-in callback" },
  { names: ["BING_WMT_API_KEY", "BING-WMT-API-KEY"], why: "the Bing Webmaster master key (auto-connect, inbound links)" },
  { names: ["OAUTH_STATE_SECRET", "AUTH_PROVIDER_KEY"], why: "signs the OAuth state (Google/Bing connect refuses without it)" },
  { names: ["GBP_TOKEN_KEY"], why: "seals Google refresh tokens at rest" },
  { names: ["SITE_SECRET_KEY"], why: "seals website tokens and WordPress app passwords at rest" },
  // Storage, mail, forms.
  { names: ["STORAGE_CONNECTION_STRING"], why: "audit reports and rendered content assets" },
  { names: ["WEBHOOKS_BASE_URL", "WEBHOOK_BASE_URL"], why: "iadm-webhooks' address (SEO report emails)" },
  { names: ["IADM_WEBHOOK_KEY"], why: "the key iadm-webhooks' email sender accepts" },
  { names: ["ALTCHA_HMAC_KEY"], why: "the website forms' robot check (skipped without it)" },

  // Optional.
  { names: ["ANTHROPIC_API_KEY"], optional: true, why: "AI copy (Key Vault ANTHROPIC-API-KEY fallback)" },
  { names: ["GOOGLE_API_KEY"], optional: true, why: "PageSpeed (Key Vault GOOGLE-PAGESPEED-API-KEY fallback)" },
  { names: ["GOOGLE_MASTER_SERVICE_ACCOUNT_JSON"], optional: true, why: "IA master Google account (Key Vault fallback)" },
  { names: ["SERANKING_DATA_API_KEY", "SE_RANKING_DATA_API_KEY"], optional: true, why: "SE Ranking data key (falls back to the project key)" },
  { names: ["IA_PLUGIN_STORAGE_CONNECTION"], optional: true, why: "plugin blob (managed identity fallback)" },
  { names: ["STRIPE_SECRET_KEY"], optional: true, why: "Stripe (purchases go through OLIVER)" },
  { names: ["ENTRA_GRAPH_TENANT_ID"], optional: true, why: "Entra invitations (warns and skips without)" },
  { names: ["ENTRA_GRAPH_CLIENT_ID"], optional: true, why: "Entra invitations" },
  { names: ["ENTRA_GRAPH_CLIENT_SECRET"], optional: true, why: "Entra invitations" },
  { names: ["AUTH_ALLOWED_CLIENT_IDS"], optional: true, why: "client allow list (open when empty)" },
  { names: ["OPENAI_API_KEY"], optional: true, why: "image generation" },
  { names: ["YOU_CONTENTS_API_KEY"], optional: true, why: "page reader fallback" },
  { names: ["PROVISIONER_SHARED_SECRET"], optional: true, why: "the old provisioner worker" },
  { names: ["BROWSER_DRIVER_SHARED_KEY"], optional: true, why: "the browser driver" },
  { names: ["HOUSE_AGENCY_TENANT_ID", "FOUNDER_TENANT_ID"], optional: true, why: "the house agency (has a default)" },
  { names: ["PLATFORM_OWNER_TENANT_ID"], optional: true, why: "the platform owner (has a default)" },
  { names: ["KEY_VAULT_URI"], optional: true, why: "Key Vault address (defaults to kv-iadm-prod)" },
  // The config watch's own settings: never needed to alert (defaults in lib/configWatch.js).
  { names: ["CONFIG_WATCH_TARGETS"], optional: true, why: "config watch: apps to read (defaults to production)" },
  { names: ["CONFIG_WATCH_ALERT_TO"], optional: true, why: "config watch: who is told (defaults to Brandon)" },
]);

// ---------------------------------------------------------------- the engine
// Identical in every repo below this line (CommonJS repos export the same names).

/** present | missing | unresolved, for one raw value. Never returns the value. */
export function stateOfValue(raw) {
  const s = raw === undefined || raw === null ? "" : String(raw).trim();
  if (!s) return "missing";
  if (s.toLowerCase().startsWith(KV_REFERENCE_PREFIX)) return "unresolved";
  return "present";
}

/** The state of one setting across all its accepted names. */
export function stateOfSetting(setting, env = process.env) {
  let unresolved = false;
  for (const name of setting.names) {
    const st = stateOfValue(env[name]);
    if (st === "present") return "present";
    if (st === "unresolved") unresolved = true;
  }
  return unresolved ? "unresolved" : "missing";
}

/**
 * The whole list, names and states only.
 * ok = no required setting missing and no setting (required or optional) unresolved.
 */
export function checkConfig(env = process.env, settings = SETTINGS) {
  const missing = [];
  const unresolved = [];
  const optionalMissing = [];
  for (const s of settings) {
    const st = stateOfSetting(s, env);
    if (st === "unresolved") unresolved.push(s.names[0]);
    else if (st === "missing") (s.optional ? optionalMissing : missing).push(s.names[0]);
  }
  return { ok: missing.length === 0 && unresolved.length === 0, missing, unresolved, optionalMissing };
}

/** The block every /health carries. */
export function healthBlock(env = process.env, settings = SETTINGS) {
  const r = checkConfig(env, settings);
  return { ok: r.ok, missing: r.missing, unresolved: r.unresolved };
}

/** A setting's value only when it is really there ("" for missing OR unresolved). */
export function usableValue(raw) {
  return stateOfValue(raw) === "present" ? String(raw).trim() : "";
}

function sentence(name, state, where) {
  const what = state === "unresolved"
    ? "is an unresolved Key Vault reference (check the app's managed identity has get on the vault)"
    : state === "present" ? "is set but could not be used" : "is missing";
  return `[config-health] ${APP}: ${name} ${what}${where ? ` - ${where}` : ""}`;
}

/** One error line per problem. Called once when the host loads. Returns the lines. */
export function logConfigHealthAtStartup(env = process.env, log = console.error, settings = SETTINGS) {
  const r = checkConfig(env, settings);
  const lines = [
    ...r.missing.map((n) => sentence(n, "missing", "required in production")),
    ...r.unresolved.map((n) => sentence(n, "unresolved", "required in production")),
  ];
  for (const l of lines) log(l);
  return lines;
}

const REPORT_EVERY_MS = 60 * 60 * 1000;
let _reported = new Map();

/**
 * A code path is skipping because a setting is not there: say so at error
 * level, naming the setting and its state. At most once an hour per setting
 * and place, so a per-site loop is one line, not a thousand. Never throws.
 * `names` = the setting's accepted names (canonical first) or one name.
 * Returns the line logged, or null when it was logged within the hour.
 */
export function reportSkip(names, where, { env = process.env, log = console.error, now = Date.now() } = {}) {
  try {
    const list = Array.isArray(names) ? names : [names];
    const state = stateOfSetting({ names: list }, env);
    const key = `${list[0]}|${where}`;
    const last = _reported.get(key);
    if (last !== undefined && now - last < REPORT_EVERY_MS) return null;
    _reported.set(key, now);
    const line = sentence(list[0], state, where);
    log(line);
    return line;
  } catch {
    return null;
  }
}

/** Test seam. */
export function resetReported() { _reported = new Map(); }

export default { APP, SETTINGS, stateOfValue, stateOfSetting, checkConfig, healthBlock, usableValue, logConfigHealthAtStartup, reportSkip, resetReported };
