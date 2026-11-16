// lib/googleOAuthConfig.js: what ARION's Google connect asks for and where
// Google sends the person back (16 Nov 2026, Google sign-in verification
// readiness; MASTER_DEFECT_REGISTER 16 Nov "ARION GOOGLE SIGN-IN").
//
// SCOPES. Google's user data policy: "Request the minimum relevant
// permissions", and every requested scope must be shown in use in the
// verification video (developers.google.com/terms/api-services-user-data-policy;
// support.google.com/cloud/answer/13464321). The connect used to send whatever
// GOOGLE_OAUTH_SCOPE held; production (Key Vault ARION-GOOGLE-OAUTH-SCOPE) still
// holds siteverification and calendar.events, which no code uses. The code now
// owns the list: the setting can only narrow it, never widen it.
//
//   scope                                   what needs it (the client's own Google account)
//   openid + userinfo.email                 routes/oauth.js: the id_token email must match the
//                                           person who pressed Connect (cross-account guard)
//   analytics.readonly                      GA4 property list (analyticsadmin accountSummaries,
//                                           routes/oauth.js auto-pick, routes/arion.js) and reports
//                                           (analyticsdata runReport: lib/googleServices.js,
//                                           lib/insightsSnapshot.js)
//   webmasters                              Search Console reads (searchAnalytics/query:
//                                           lib/googleServices.js, lib/insightsSnapshot.js; URL
//                                           inspection: routes/arion.js) AND sitemap submit
//                                           (PUT sites/{site}/sitemaps/{feed}: lib/sitemapGenerator.js),
//                                           which needs write, so not webmasters.readonly
//   business.manage                         Business Profile: accounts, locations, create a
//                                           listing, verifications, performance
//                                           (lib/gbpApi.js, lib/googleBusiness.js,
//                                           lib/gbpVerifications.js); the only Business Profile scope
//
// Not asked any more: userinfo.profile / profile (no code reads the name or
// picture), siteverification (only the IA master service account in
// lib/iaMasterGoogle.js would verify sites, and it does not use this consent),
// calendar.events (no ARION code). Google Ads (lib/ads/*) uses IA's own manager
// account keys, YouTube uses its own client: neither is on this consent.
//
// REDIRECT. GOOGLE_OAUTH_REDIRECT_URI is the ONE setting for where Google sends
// the person back. The consent link (POST /arion/integrations/google/connect,
// POST /onboarding/google-oauth/byo-start) and the code exchange
// (GET /oauth/google/callback) must send the identical value or Google refuses
// the exchange, so all three read it here. Moving the callback from the
// azurewebsites.net host to an IDA address (for example
// https://api.getida.ai/oauth/google/callback) is a settings change only, once
// that host is bound to app-arion-api-prod and the URI is added to the Google
// client.

import { usableValue } from './configHealth.js';

const AUTH = 'https://www.googleapis.com/auth/';

/** The scopes the code uses, in the order they are asked. */
export const GOOGLE_CONNECT_SCOPES = Object.freeze([
  'openid',
  `${AUTH}userinfo.email`,
  `${AUTH}analytics.readonly`,
  `${AUTH}webmasters`,
  `${AUTH}business.manage`,
]);

// Short names Google accepts for the same scope.
const ALIASES = Object.freeze({ email: `${AUTH}userinfo.email` });

// Always asked: without them the callback cannot read the Google email and
// refuses the connect.
const REQUIRED = Object.freeze(['openid', `${AUTH}userinfo.email`]);

function normalize(s) {
  const t = String(s || '').trim();
  return ALIASES[t] || t;
}

/**
 * The scope string for the consent link.
 * GOOGLE_OAUTH_SCOPE (space or comma separated) may leave scopes out; anything
 * not in GOOGLE_CONNECT_SCOPES is dropped. Unset or empty means all of them.
 * Returns { scope, dropped } so the caller can say what it left out.
 */
export function googleConnectScope(env = process.env) {
  const raw = String(env?.GOOGLE_OAUTH_SCOPE || '').trim();
  const asked = raw ? raw.split(/[\s,]+/).filter(Boolean).map(normalize) : [...GOOGLE_CONNECT_SCOPES];
  const dropped = [...new Set(asked.filter((s) => !GOOGLE_CONNECT_SCOPES.includes(s)))];
  const keep = new Set([...REQUIRED, ...asked.filter((s) => GOOGLE_CONNECT_SCOPES.includes(s))]);
  const scope = GOOGLE_CONNECT_SCOPES.filter((s) => keep.has(s)).join(' ');
  return { scope, dropped };
}

let _warned = '';
/** googleConnectScope, logging once per process what the setting asked for that the code does not use. */
export function googleConnectScopeLogged(env = process.env, log = console.warn) {
  const r = googleConnectScope(env);
  const key = r.dropped.join(' ');
  if (key && key !== _warned) {
    _warned = key;
    log(`[google-oauth] GOOGLE_OAUTH_SCOPE asks for scopes no ARION code uses; not requested: ${key}`);
  }
  return r.scope;
}

/**
 * Where Google sends the person back: GOOGLE_OAUTH_REDIRECT_URI, or '' when it
 * is missing or not a usable callback (the callers answer 503 NOT_CONFIGURED).
 * Google's rules: https (localhost exempt), no fragment, no userinfo
 * (developers.google.com/identity/protocols/oauth2/web-server, redirect URI
 * validation rules). Our route is /oauth/google/callback.
 */
export function googleRedirectUri(env = process.env) {
  const v = usableValue(env?.GOOGLE_OAUTH_REDIRECT_URI);
  if (!v) return '';
  let u;
  try { u = new URL(v); } catch { return ''; }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return '';
  if (u.username || u.password || u.hash) return '';
  if (u.pathname.replace(/\/+$/, '') !== '/oauth/google/callback') return '';
  return v;
}
