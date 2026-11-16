import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../db/servicesPool.js';
import { getPlatformPool } from '../db/platformPool.js';
// Onboarding V3 Phase 3 (Batch 14+) — close the "Connect your Google Business
// Profile" walkthrough task once the OAuth callback completes the GBP listing
// sync. Cross-product HTTP call to LUMEN-API; failure NEVER breaks the
// callback redirect (fire-and-forget).
import { completeWalkthroughTaskByKindFor } from '../lib/walkthroughClient.js';
import { verifyOAuthState, signOAuthState, decodeGoogleIdTokenEmail } from '../lib/oauthState.js';
import { storeGoogleRefreshToken } from '../lib/gbpTokenAtRest.js';
import { reportSkip, usableValue } from '../lib/configHealth.js';
import { googleRedirectUri, googleConnectScopeLogged } from '../lib/googleOAuthConfig.js';
import { BRAND } from "../lib/brand.js";
import { callbackPage, confirmPage, googleErrorReason } from '../lib/googleCallbackPage.js';

const router = Router();

// ─── GET /oauth/google/connect ────────────────────────────────
// 2026-06-27 — DEPRECATED. The legacy unauthenticated `state = base64url(json)`
// flow was the entry point for a cross-tenant refresh-token swap attack. The
// portal must use the authenticated POST /arion/integrations/google/connect
// or POST /onboarding/google-oauth/byo-start, both of which sign state via
// lib/oauthState.signOAuthState. Returning 410 Gone makes the regression
// obvious if anything still hits this path.
router.get('/google/connect', (req, res) => {
  return res.status(410).json({
    error: {
      code: 'ENDPOINT_DEPRECATED',
      message: 'GET /oauth/google/connect was removed. Use the authenticated POST /arion/integrations/google/connect or POST /onboarding/google-oauth/byo-start instead.',
      status: 410,
    },
  });
});

// ─── GET /oauth/google/callback ───────────────────────────────
// Google redirects here after user consents
router.get('/google/callback', async (req, res) => {
  const { code, state, error: oauthError } = req.query;

  // Handle OAuth errors from Google
  if (oauthError) {
    console.error('[oauth/google/callback] OAuth error from Google:', String(oauthError).slice(0, 100));
    // The back button returns to the page they came from, read only from a state we signed.
    const signed = state ? verifyOAuthState(state) : null;
    return res.status(400).type('html').send(callbackPage(googleErrorReason(oauthError), { returnUrl: signed?.returnUrl || null }));
  }

  if (!code || !state) {
    return res.status(400).type('html').send(callbackPage('link_incomplete'));
  }

  // 2026-06-27 — Cross-tenant refresh-token swap defense:
  //   verifyOAuthState rejects unsigned states + states whose HMAC doesn't
  //   match the configured OAUTH_STATE_SECRET. Anything that gets here
  //   without a valid signature is either an attacker probe, a stale
  //   state from before this deploy, or a misconfigured client. All three
  //   fail closed with a single user-visible "please retry" page.
  const stateData = verifyOAuthState(state);
  if (!stateData) {
    console.warn('[oauth/google/callback] Rejected unsigned or tampered state');
    return res.status(400).type('html').send(callbackPage('link_expired'));
  }

  const { tenantId, siteId, returnUrl, initiatorEmail } = stateData;
  if (!tenantId || !siteId) {
    return res.status(400).type('html').send(callbackPage('link_incomplete'));
  }

  // 2026-06-27 (Q-01) — OAuth code-replay defense. Mirrors the
  // platform-api LinkedIn/Meta/X pattern: sha256(code) goes into
  // core.oauth_code_log with PK(code_hash, platform). A PK violation
  // (2627/2601) means the browser hit /callback twice — back button,
  // double-fetch, retry. We MUST NOT re-exchange the code because Google
  // rotates the refresh token on every exchange, which would silently
  // invalidate the token already saved on arion.site and break active
  // GBP/GSC/GA4 reads. Missing table (208) → platform-api migration 027
  // hasn't been applied here yet; log and proceed rather than block OAuth
  // on a defensive side-channel.
  try {
    const { createHash } = await import('node:crypto');
    const codeHash = createHash('sha256').update(String(code)).digest('hex');
    const platformPool = await getPlatformPool();
    await platformPool.request()
      .input('hash', sql.Char(64), codeHash)
      .input('platform', sql.NVarChar(40), 'google')
      .input('tid', sql.UniqueIdentifier, tenantId)
      .query(`INSERT INTO core.oauth_code_log (code_hash, platform, tenant_id)
              VALUES (@hash, @platform, @tid)`);
  } catch (dedupeErr) {
    if (dedupeErr?.number === 2627 || dedupeErr?.number === 2601) {
      const portalUrl = process.env.PORTAL_URL || BRAND.portalUrl;
      const alreadyTo = returnUrl || `${portalUrl}/app/settings?tab=connected&status=already_processed&siteId=${encodeURIComponent(siteId)}`;
      return res.redirect(alreadyTo);
    }
    if (dedupeErr?.number === 208) {
      console.warn('[oauth/google/callback] core.oauth_code_log not present; skipping dedupe (apply platform-api migration 027)');
    } else {
      console.warn('[oauth/google/callback] oauth_code_log write failed (non-fatal):', dedupeErr.message);
    }
  }

  // Exchange authorization code for tokens
  const clientId = usableValue(process.env.GOOGLE_OAUTH_CLIENT_ID);
  const clientSecret = usableValue(process.env.GOOGLE_OAUTH_CLIENT_SECRET);
  // The identical value the consent link sent (lib/googleOAuthConfig.js), or
  // Google refuses the exchange.
  const redirectUri = googleRedirectUri();

  if (!clientId || !clientSecret) {
    reportSkip(!clientId ? 'GOOGLE_OAUTH_CLIENT_ID' : 'GOOGLE_OAUTH_CLIENT_SECRET', 'a Google sign-in callback was refused');
    console.error('[oauth/google/callback] Missing GOOGLE_OAUTH_CLIENT_ID or GOOGLE_OAUTH_CLIENT_SECRET');
    return res.status(503).type('html').send(callbackPage('not_available', { returnUrl }));
  }

  let tokens;
  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
      })
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text().catch(() => '');
      console.error('[oauth/google/callback] Token exchange failed:', tokenRes.status, errText.slice(0, 500));
      return res.status(502).type('html').send(callbackPage('exchange_failed', { returnUrl }));
    }

    tokens = await tokenRes.json();
  } catch (err) {
    console.error('[oauth/google/callback] Token exchange error:', err.message);
    return res.status(502).type('html').send(callbackPage('exchange_failed', { returnUrl }));
  }

  const refreshToken = tokens.refresh_token;
  if (!refreshToken) {
    console.error('[oauth/google/callback] No refresh_token in response. Tokens:', Object.keys(tokens).join(', '));
    return res.status(502).type('html').send(callbackPage('no_lasting_access', { returnUrl }));
  }

  // 2026-06-27 — Email-match check.
  // The state HMAC proves the user who started the OAuth was authorised on
  // this tenant at /connect time. The id_token email proves which Google
  // account the user just signed into. If they don't match, an attacker
  // is trying to bind their OWN Google account to someone else's site
  // (e.g. they intercepted the auth URL or copy-pasted state across
  // browsers). We require initiatorEmail to be present and to match the
  // verified id_token email exactly.
  const googleEmail = decodeGoogleIdTokenEmail(tokens.id_token);
  // 16 Nov 2026 (Brandon: "yes to GBP"): a Google account whose email differs
  // from the sign-in email is allowed, but only after the person confirms it
  // on a page that names both addresses. Confirm returns to Google with a
  // state we sign that names the confirmed account; nothing is stored until
  // the callback sees that state with the same account.
  let confirmedDifferentGoogle = false;
  if (initiatorEmail) {
    const same = !!googleEmail && googleEmail === String(initiatorEmail).toLowerCase();
    if (!same) {
      if (!googleEmail) {
        console.warn('[oauth/google/callback] Google gave no email', { tenantId, siteId });
        return res.status(403).type('html').send(callbackPage('no_google_email', { returnUrl }));
      }
      const confirmed = String(stateData.confirmedGoogleEmail || '').toLowerCase();
      if (confirmed && confirmed === googleEmail) {
        confirmedDifferentGoogle = true;
      } else {
        console.warn('[oauth/google/callback] Google email differs from the sign-in email; asking the person to confirm',
          { tenantId, siteId, initiatorEmail, googleEmail });
        let businessName = null;
        try {
          const pp = await getPlatformPool();
          const t = await pp.request().input('t', sql.UniqueIdentifier, tenantId)
            .query('SELECT TOP 1 business_name FROM core.tenants WHERE tenant_id = @t');
          businessName = t.recordset[0]?.business_name || null;
        } catch { /* the page says "your business" */ }
        let confirmUrl = null; let otherUrl = null;
        try {
          const base = { tenantId, siteId, setupMode: stateData.setupMode, returnUrl, initiatorEmail };
          const mk = (st, extra) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
            client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: googleConnectScopeLogged(),
            state: st, access_type: 'offline', ...extra,
          }).toString();
          confirmUrl = mk(signOAuthState({ ...base, confirmedGoogleEmail: googleEmail }), { prompt: 'consent', login_hint: googleEmail });
          otherUrl = mk(signOAuthState(base), { prompt: 'select_account consent' });
        } catch (e) {
          console.error('[oauth/google/callback] confirm links not built:', e.message);
          return res.status(503).type('html').send(callbackPage('not_available', { returnUrl }));
        }
        return res.status(200).type('html').send(confirmPage({ confirmUrl, otherUrl, returnUrl, googleEmail, portalEmail: initiatorEmail, businessName }));
      }
    }
  }

  // Store refresh token and update connection flags in the database
  try {
    const pool = await getServicesPool();
    // Sealed at rest when the server holds the key (lib/gbpTokenAtRest.js).
    await storeGoogleRefreshToken(pool, { tenantId, siteId, refreshToken });

    console.log(`[oauth/google/callback] Successfully stored refresh token for tenant=${tenantId} site=${siteId}`);

    if (confirmedDifferentGoogle) {
      // Who confirmed which Google account for which business (platform.audit_log).
      try {
        const ap = await getPlatformPool();
        await ap.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('userEmail', sql.NVarChar(320), String(initiatorEmail).slice(0, 320))
          .input('entityId', sql.NVarChar(80), String(siteId).slice(0, 80))
          .input('summary', sql.NVarChar(500), [initiatorEmail, 'confirmed connecting Google account', googleEmail, '(a different email than their sign-in) to Google Business Profile'].join(' ').slice(0, 500))
          .input('meta', sql.NVarChar(sql.MAX), JSON.stringify({ sign_in_email: initiatorEmail, google_email: googleEmail, site_id: siteId }))
          .query(`INSERT INTO platform.audit_log (tenant_id, user_email, product, action, entity_type, entity_id, summary, metadata_json)
                  VALUES (@tenantId, @userEmail, 'arion', 'google.account_confirmed_different_email', 'site', @entityId, @summary, @meta)`);
      } catch (auditErr) {
        console.warn('[oauth/google/callback] audit row for the confirmed Google account not written:', auditErr.message);
      }
    }

    // v2.0.13: Immediately auto-select GBP location, GA4 property, and GSC site
    // when there's no ambiguity. The 90% case is "one Google account, one
    // business" — without this the user sees "Connected" in Settings but
    // "Not connected" on Business pages because gbp_location_name is null.
    try {
      const { getAccessToken } = await import('../lib/googleBusiness.js');
      const tokenData = await getAccessToken(refreshToken);
      if (tokenData?.access_token) {
        const accessToken = tokenData.access_token;
        const siteRow = await pool.request()
          .input('siteId', sql.UniqueIdentifier, siteId)
          .query('SELECT domain FROM arion.site WHERE site_id = @siteId');
        const siteDomain = siteRow.recordset[0]?.domain || '';
        const siteHost = String(siteDomain).replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');

        // GBP — auto-pick if single listing or unique domain match
        try {
          const { listAllGbpLocations } = await import('../lib/gbpApi.js');
          const locations = await listAllGbpLocations(accessToken, siteDomain);
          const exactMatches = locations.filter((l) => l.match_score >= 1.0);
          let pick = null;
          if (locations.length === 1) pick = locations[0];
          else if (exactMatches.length === 1) pick = exactMatches[0];
          if (pick) {
            await pool.request()
              .input('siteId', sql.UniqueIdentifier, siteId)
              .input('locationName', sql.NVarChar(200), pick.location_name)
              .input('placeId', sql.NVarChar(80), pick.place_id || null)
              .query('UPDATE arion.site SET gbp_location_name = @locationName, gbp_place_id = @placeId WHERE site_id = @siteId');
            console.log(`[oauth/google/callback] Auto-picked GBP location: ${pick.title} (${pick.location_name})`);
            // Push Google review URL to the shared tenant profile so OLIVER
            // (review automation/invoices) and others use it automatically.
            if (pick.place_id || pick.review_uri) {
              try {
                const tRow = await pool.request()
                  .input('siteId', sql.UniqueIdentifier, siteId)
                  .query('SELECT tenant_id FROM arion.site WHERE site_id = @siteId');
                const tid = tRow.recordset[0]?.tenant_id;
                if (tid) {
                  const platformPool = await getPlatformPool();
                  await platformPool.request()
                    .input('tenantId', sql.UniqueIdentifier, tid)
                    .input('placeId', sql.NVarChar(80), pick.place_id || null)
                    .input('reviewUrl', sql.NVarChar(500), pick.review_uri || null)
                    .query('UPDATE core.tenants SET google_place_id = @placeId, google_review_url = @reviewUrl WHERE tenant_id = @tenantId');
                }
              } catch (shareErr) {
                console.warn('[oauth/google/callback] shared-profile GBP write skipped:', shareErr.message);
              }
            }
          } else {
            console.log(`[oauth/google/callback] GBP picker needed — ${locations.length} locations, ${exactMatches.length} domain matches`);
          }
        } catch (e) { console.warn('[oauth/google/callback] GBP auto-pick failed:', e.message); }

        // Onboarding V3 Phase 3 — multi-location auto-import.
        // Persist EVERY discoverable GBP location to arion.business_location
        // so multi-branch tenants (regional plumbing chains, multi-location
        // dental practices, etc.) get all their locations rather than just
        // the one anchored to this site. Best-effort: failure shouldn't
        // break the OAuth callback. See lib/integrations/gbpSync.js.
        try {
          const tRow = await pool.request()
            .input('siteId', sql.UniqueIdentifier, siteId)
            .query('SELECT tenant_id FROM arion.site WHERE site_id = @siteId');
          const tid = tRow.recordset[0]?.tenant_id;
          if (tid) {
            const { syncAllLocations } = await import('../lib/integrations/gbpSync.js');
            const syncResult = await syncAllLocations(tid, accessToken, { siteId, siteDomain });
            console.log(`[oauth/google/callback] GBP multi-location sync: added=${syncResult.added} updated=${syncResult.updated} removed=${syncResult.removed} total=${syncResult.total}`);
          }
        } catch (e) { console.warn('[oauth/google/callback] GBP multi-location sync failed:', e.message); }

        // Walkthrough hook (Batch 14+) — close the "Connect your Google
        // Business Profile" task now that the OAuth callback has both
        // stored credentials AND attempted location discovery. The OAuth
        // callback is unauthenticated (no inbound bearer), so we send the
        // shared-secret `x-internal-token` instead (same env var the seed
        // helper uses). LUMEN-API has an internal-token variant on the
        // by-kind/complete endpoint; if the token isn't configured we
        // warn and skip rather than throw.
        {
          const walkthroughInternalToken =
            process.env.LUMEN_WALKTHROUGH_SEED_TOKEN ||
            process.env.WALKTHROUGH_SEED_INTERNAL_TOKEN ||
            '';
          if (!walkthroughInternalToken) {
            console.warn('[oauth/google/callback] LUMEN_WALKTHROUGH_SEED_TOKEN not set — skipping connect_gbp walkthrough completion');
          } else {
            completeWalkthroughTaskByKindFor(tenantId, 'connect_gbp', {
              internalToken: walkthroughInternalToken,
            }).catch(() => {});
          }
        }

        // GA4 — auto-pick if single property or domain match
        try {
          const ga4Res = await fetch('https://analyticsadmin.googleapis.com/v1beta/accountSummaries', {
            headers: { Authorization: 'Bearer ' + accessToken }
          });
          if (ga4Res.ok) {
            const data = await ga4Res.json();
            const props = [];
            for (const acct of (data.accountSummaries || [])) {
              for (const prop of (acct.propertySummaries || [])) {
                props.push({ propertyId: prop.property.replace('properties/', ''), displayName: prop.displayName });
              }
            }
            // Robust matcher: strip non-alphanumeric, check substring both directions
            const cleanHost = siteHost.toLowerCase().replace(/[^a-z0-9]/g, '');
            const ga4Match = props.find((p) => {
              const cleanDn = (p.displayName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
              if (!cleanDn) return false;
              return cleanHost.includes(cleanDn) || cleanDn.includes(cleanHost);
            });
            const ga4Pick = ga4Match || (props.length === 1 ? props[0] : null);
            if (ga4Pick) {
              await pool.request()
                .input('siteId', sql.UniqueIdentifier, siteId)
                .input('ga4PropertyId', sql.NVarChar(40), ga4Pick.propertyId)
                .query('UPDATE arion.site SET ga4_property_id = @ga4PropertyId WHERE site_id = @siteId');
              console.log(`[oauth/google/callback] Auto-picked GA4: ${ga4Pick.displayName}`);
            }
          }
        } catch (e) { console.warn('[oauth/google/callback] GA4 auto-pick failed:', e.message); }

        // GSC — auto-pick if single site or exact domain match
        try {
          const gscRes = await fetch('https://www.googleapis.com/webmasters/v3/sites', {
            headers: { Authorization: 'Bearer ' + accessToken }
          });
          if (gscRes.ok) {
            const data = await gscRes.json();
            const sites = (data.siteEntry || []).map(s => ({ siteUrl: s.siteUrl }));
            const gscMatch = sites.find((s) => {
              const sHost = String(s.siteUrl || '').replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
              return sHost === siteHost;
            });
            const gscPick = gscMatch || (sites.length === 1 ? sites[0] : null);
            if (gscPick) {
              await pool.request()
                .input('siteId', sql.UniqueIdentifier, siteId)
                .input('gscSiteUrl', sql.NVarChar(500), gscPick.siteUrl)
                .query('UPDATE arion.site SET gsc_site_url = @gscSiteUrl WHERE site_id = @siteId');
              console.log(`[oauth/google/callback] Auto-picked GSC: ${gscPick.siteUrl}`);
            }
          }
        } catch (e) { console.warn('[oauth/google/callback] GSC auto-pick failed:', e.message); }
      }
    } catch (e) { console.warn('[oauth/google/callback] auto-select outer failed:', e.message); }
  } catch (err) {
    console.error('[oauth/google/callback] DB update error:', err.message);
    return res.status(500).type('html').send(callbackPage('save_failed', { returnUrl }));
  }

  // Redirect back to portal settings with selectProperties flag
  const portalUrl = process.env.PORTAL_URL || BRAND.portalUrl;
  const redirectTo = returnUrl || `${portalUrl}/app/settings?tab=connected&selectProperties=true&siteId=${encodeURIComponent(siteId)}`;
  res.redirect(redirectTo);
});

export default router;
