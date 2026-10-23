// lib/integrations/gbpSync.js
//
// Multi-location Google Business Profile sync.
//
// Why this exists:
//   Onboarding V3 Phase 3 supports tenants with more than one GBP listing
//   (a regional plumbing co with 4 branches, a multi-location dental
//   practice, etc.). The legacy ARION flow stored one location per site on
//   arion.site.gbp_location_name. That's still the per-site SELECTION; this
//   sync layer is the canonical set of ALL locations the OAuth'd user can
//   access, written to arion.business_location.
//
// What it does:
//   1. Enumerate every account the OAuth'd user owns
//   2. Enumerate every location under each account (reusing
//      lib/gbpApi.js#listAllGbpLocations so we keep ONE place that knows the
//      Google API)
//   3. Upsert each location into arion.business_location keyed by
//      (tenant_id, gbp_location_id)
//   4. Mark any location no longer returned by Google as removed (delete)
//   5. If no row is is_primary=1 yet, promote the first location to primary
//   6. Log to arion.site_integration_status as an audit breadcrumb
//
// Idempotent. Safe to re-run on every OAuth completion + on every cron pass.
//
// References:
//   lib/gbpApi.js               — Google API client (single source of truth)
//   db/migrations/027_arion_business_location.sql — target table

import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import { listAllGbpLocations } from '../gbpApi.js';
import { queueLocationCoords } from '../seoOwn/locationCoords.js';

/**
 * Pull every location/account from Google and upsert into
 * arion.business_location.
 *
 * @param {string} tenantId    UUID of the tenant
 * @param {string} accessToken OAuth access token (already exchanged from refresh)
 * @param {object} opts
 * @param {string} [opts.siteId]        Optional site_id to associate with these locations
 * @param {string} [opts.siteDomain]    Optional site domain — passed to gbpApi for match_score
 * @param {object} [opts.injectedClient] Test seam: replace the gbpApi client with a stub
 *                                       that returns a fixture array of locations.
 * @param {object} [opts.injectedPool]   Test seam: replace getServicesPool() with a stub pool.
 * @returns {Promise<{added:number, updated:number, removed:number, primary:string|null, total:number}>}
 */
export async function syncAllLocations(tenantId, accessToken, opts = {}) {
  if (!tenantId) throw new Error('syncAllLocations: tenantId required');
  if (!accessToken && !opts.injectedClient) throw new Error('syncAllLocations: accessToken required');

  const { siteId = null, siteDomain = null, injectedClient = null, injectedPool = null } = opts;

  // Fetch via real API or injected stub (used by tests / fixtures)
  const fetchLocations = injectedClient
    ? injectedClient
    : (token, domain) => listAllGbpLocations(token, domain);

  const remoteLocations = await fetchLocations(accessToken, siteDomain);
  const remoteList = Array.isArray(remoteLocations) ? remoteLocations : [];

  const pool = injectedPool || (await getServicesPool());

  // Load existing rows so we can compute added / updated / removed.
  const existingResult = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .query('SELECT location_id, gbp_location_id, is_primary FROM arion.business_location WHERE tenant_id = @tenantId');

  const existingByGbpId = new Map();
  for (const row of existingResult.recordset) {
    existingByGbpId.set(row.gbp_location_id, row);
  }

  // ── F2: the tenant boundary ────────────────────────────────────────────────
  //
  // This loop used to import EVERY listing the authorising Google identity can
  // reach, with no notion of which ones are the tenant's. That is why
  // arion.business_location held 12 rows = 4 tenants x the same 3 businesses:
  // one Google identity legitimately manages Briarwood Dental, Midwest Ag and
  // Intelligent Analytics, so every tenant that connected got all three.
  //
  // Electing the right primary (fixed above) stops the WORST symptom, but the
  // foreign rows are still imported and GET /arion/business-locations still
  // returns them. The boundary has to be here.
  //
  // A listing is the tenant's if EITHER:
  //   - it matches their site domain (match_score >= 1.0), or
  //   - it is the location they explicitly selected
  //     (arion.site.gbp_location_name — set by the picker, which refuses to
  //     guess; see routes/oauth.js:245-248).
  //
  // Anything else is another business and is skipped. This FAILS CLOSED: a
  // tenant whose GBP listing has no websiteUri set, and who has not used the
  // picker, imports nothing. That is correct — importing nothing is a prompt to
  // pick; importing somebody else's dental practice is a leak. The picker is the
  // escape hatch.
  //
  // gbpSync never read arion.site before, which is precisely why it had no way
  // to know the answer that was already stored there.
  const selectedResult = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .query('SELECT gbp_location_name FROM arion.site WHERE tenant_id = @tenantId AND gbp_location_name IS NOT NULL');
  const selectedLocationNames = new Set(
    (selectedResult.recordset || []).map((r) => String(r.gbp_location_name))
  );

  let added = 0;
  let updated = 0;
  const seenGbpIds = new Set();
  let hadPrimary = existingResult.recordset.some((r) => r.is_primary === true || r.is_primary === 1);
  let primaryLocationName = null;

  // ── Which listing (if any) may be auto-elected primary? ────────────────────
  //
  // This USED to be decided inside the insert loop as:
  //     const shouldBePrimary = !hadPrimary && added === 0;
  // i.e. "whichever listing happens to be first in the array wins".
  //
  // That is how Rolling In It's portal came to show BRIARWOOD DENTAL as its
  // primary business. The identity that authorises the sync legitimately manages
  // three businesses; nothing matches rollinginitllc.com, so every match_score
  // is 0, gbpApi.js's sort collapses to alphabetical, and "Briarwood Dental"
  // sorts first. Replaying RII's first sync against the real code reproduces the
  // exact value stored in prod. The other tenants are correct only BY LUCK —
  // change one client's websiteUri in Google and they break identically.
  //
  // Forty lines away, routes/oauth.js:245-248 makes the CORRECT decision on the
  // SAME data in the SAME request: pick only when there is exactly one listing,
  // or exactly one unique domain match — otherwise refuse to guess and leave it
  // to the user. Two code paths, identical input, opposite conclusions.
  //
  // This is also a REGRESSION: c874bc7 (2026-05-08) "SECURITY FIX: GBP location
  // picker — block silent auto-pick of wrong listings" removed this exact
  // anti-pattern; c296d6b (2026-06-20) reintroduced it in a new file 43 days
  // later. That fix was scoped to a function; the invariant belongs here.
  //
  // THE INVARIANT: never elect a listing that does not belong to this tenant.
  //
  // The discriminator we have is the domain match. So:
  //   - exactly one listing            -> it is theirs; elect it.
  //   - one or more exact domain match -> elect the best (the list is already
  //     sorted match_score desc, then alphabetical). A genuine multi-location
  //     business — e.g. four branches all on acmeplumbing.example.com — is
  //     normal and every branch is legitimately theirs, so electing one is safe
  //     and the user can change it.
  //   - MANY listings and ZERO matches -> we cannot tell which is theirs.
  //     REFUSE. This is exactly Rolling In It: three listings, nothing matches
  //     rollinginitllc.com, every match_score 0, so any "pick" is somebody
  //     else's business.
  //
  // Note this is deliberately NOT identical to oauth.js:245-248, which also
  // refuses when several listings match. That is correct THERE — it is choosing
  // the single location to bind to arion.site.gbp_location_name, where picking
  // the wrong branch has real consequences. Here we are electing a default
  // primary among locations already known to be the tenant's own, which is a
  // weaker question. The shared rule — the one that actually matters — is
  // "never elect across a domain boundary".
  const exactMatches = remoteList.filter((l) => Number(l.match_score || 0) >= 1.0);

  // F8 — the PICKER WINS. arion.site.gbp_location_name and
  // arion.business_location.is_primary are two separate stores of "which location
  // is mine", written by different code paths that never consulted each other, so
  // divergence was guaranteed rather than possible: a user could pick location X
  // in the UI and still have Y flagged primary here.
  //
  // The picker is authoritative. It is an explicit human answer to exactly this
  // question, and routes/oauth.js:245-248 already refuses to guess before writing
  // it. A domain heuristic must never overrule a person who told us the answer.
  const pickedLoc = remoteList.find((l) => selectedLocationNames.has(String(l.location_name)));

  let autoPrimaryGbpId = null;
  if (pickedLoc) {
    autoPrimaryGbpId = parseLocationName(pickedLoc.location_name).locationId;
  } else if (remoteList.length === 1) {
    autoPrimaryGbpId = parseLocationName(remoteList[0].location_name).locationId;
  } else if (exactMatches.length >= 1) {
    autoPrimaryGbpId = parseLocationName(exactMatches[0].location_name).locationId;
  } else if (remoteList.length > 1) {
    console.warn(
      `[gbpSync] tenant=${tenantId}: ${remoteList.length} listings and NO domain match for "${siteDomain || '(no site domain)'}" — ` +
      `refusing to auto-elect a primary; any pick would be another business. The user must choose.`
    );
  }

  const skippedForeign = [];
  for (const loc of remoteList) {
    const parsed = parseLocationName(loc.location_name);
    const gbpLocationId = parsed.locationId;
    if (!gbpLocationId) continue; // skip malformed entries — defensive

    // F2 — the tenant boundary. Mine = matches my domain, or I picked it.
    const isMine =
      Number(loc.match_score || 0) >= 1.0 ||
      selectedLocationNames.has(String(loc.location_name)) ||
      // A tenant with exactly one reachable listing owns it by definition —
      // preserves the single-location case where the listing has no websiteUri.
      remoteList.length === 1;

    if (!isMine) {
      skippedForeign.push(loc.title || gbpLocationId);
      // Deliberately STILL marked seen. seenGbpIds means "Google returned this",
      // and Google did — we simply declined to import it. The reconcile deletes
      // rows Google did NOT return, which is its actual job.
      //
      // Leaving it out would make the reconcile implicitly delete any existing
      // foreign row. Tempting — it would auto-clean the bleed — but an implicit
      // delete driven by a match-score heuristic is the same class of silent
      // data mutation that caused this defect: a tenant who changes their
      // website would have their REAL location score 0 and be deleted out from
      // under them. The 9 existing foreign rows are removed deliberately, with a
      // backup and a dry run, by scripts/repair-gbp-cross-tenant-bleed.mjs.
      seenGbpIds.add(gbpLocationId);
      continue;
    }

    seenGbpIds.add(gbpLocationId);

    const fields = mapToColumns(loc, parsed);

    if (existingByGbpId.has(gbpLocationId)) {
      // UPDATE — refresh every field from Google. We treat Google as
      // authoritative for the address/phone/website on each sync; if the
      // tenant has edited the local row we'd lose that, but today the table
      // is write-only from Google (no manual UI yet), so it's safe.
      const req = pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('gbpLocationId', sql.NVarChar(100), gbpLocationId)
        .input('gbpAccountId', sql.NVarChar(100), fields.gbpAccountId)
        .input('locationName', sql.NVarChar(200), fields.locationName)
        .input('displayName', sql.NVarChar(200), fields.displayName)
        .input('addressLine1', sql.NVarChar(500), fields.addressLine1)
        .input('city', sql.NVarChar(100), fields.city)
        .input('region', sql.NVarChar(100), fields.region)
        .input('postalCode', sql.NVarChar(20), fields.postalCode)
        .input('country', sql.NVarChar(2), fields.country)
        .input('phone', sql.NVarChar(50), fields.phone)
        .input('website', sql.NVarChar(500), fields.website)
        .input('primaryCategory', sql.NVarChar(200), fields.primaryCategory)
        .input('placeId', sql.NVarChar(100), fields.placeId)
        .input('reviewUri', sql.NVarChar(500), fields.reviewUri)
        // T5: refresh verification on EVERY sync so a Google suspension
        // (hasVoiceOfMerchant flipping false) propagates without a reconnect.
        .input('isVerified', sql.Bit, fields.isVerified);
      if (siteId) req.input('siteId', sql.UniqueIdentifier, siteId);
      await req.query(`
        UPDATE arion.business_location
        SET gbp_account_id   = @gbpAccountId,
            location_name    = @locationName,
            display_name     = @displayName,
            address_line1    = @addressLine1,
            city             = @city,
            region           = @region,
            postal_code      = @postalCode,
            country          = @country,
            phone            = @phone,
            website          = @website,
            primary_category = @primaryCategory,
            place_id         = @placeId,
            review_uri       = @reviewUri,
            is_verified      = @isVerified,
            ${siteId ? 'site_id = COALESCE(site_id, @siteId),' : ''}
            last_synced_at   = SYSDATETIMEOFFSET(),
            updated_at       = SYSDATETIMEOFFSET()
        WHERE tenant_id = @tenantId AND gbp_location_id = @gbpLocationId
      `);
      updated += 1;
    } else {
      // INSERT — first time we've seen this listing.
      // NOT `!hadPrimary && added === 0` (first-in-array wins). Only the
      // unambiguously-identified listing may be elected — see autoPrimaryGbpId.
      const shouldBePrimary = !hadPrimary && autoPrimaryGbpId !== null && gbpLocationId === autoPrimaryGbpId;
      const req = pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('gbpLocationId', sql.NVarChar(100), gbpLocationId)
        .input('gbpAccountId', sql.NVarChar(100), fields.gbpAccountId)
        .input('locationName', sql.NVarChar(200), fields.locationName)
        .input('displayName', sql.NVarChar(200), fields.displayName)
        .input('addressLine1', sql.NVarChar(500), fields.addressLine1)
        .input('city', sql.NVarChar(100), fields.city)
        .input('region', sql.NVarChar(100), fields.region)
        .input('postalCode', sql.NVarChar(20), fields.postalCode)
        .input('country', sql.NVarChar(2), fields.country)
        .input('phone', sql.NVarChar(50), fields.phone)
        .input('website', sql.NVarChar(500), fields.website)
        .input('primaryCategory', sql.NVarChar(200), fields.primaryCategory)
        .input('placeId', sql.NVarChar(100), fields.placeId)
        .input('reviewUri', sql.NVarChar(500), fields.reviewUri)
        .input('isVerified', sql.Bit, fields.isVerified)
        .input('isPrimary', sql.Bit, shouldBePrimary ? 1 : 0);
      if (siteId) req.input('siteId', sql.UniqueIdentifier, siteId);
      await req.query(`
        INSERT INTO arion.business_location
          (tenant_id, ${siteId ? 'site_id, ' : ''}gbp_account_id, gbp_location_id, location_name,
           display_name, address_line1, city, region, postal_code, country,
           phone, website, primary_category, place_id, review_uri,
           is_verified, is_primary, last_synced_at)
        VALUES
          (@tenantId, ${siteId ? '@siteId, ' : ''}@gbpAccountId, @gbpLocationId, @locationName,
           @displayName, @addressLine1, @city, @region, @postalCode, @country,
           @phone, @website, @primaryCategory, @placeId, @reviewUri,
           @isVerified, @isPrimary, SYSDATETIMEOFFSET())
      `);
      added += 1;
      if (shouldBePrimary) {
        primaryLocationName = fields.locationName;
        hadPrimary = true;
      }
    }
  }

  // REMOVED — anything we have but Google didn't return is stale.
  // Hard-delete rather than soft-delete: if the user revoked a listing's
  // access we shouldn't keep stale rows around feeding the Portal.
  //
  // ⚠️ 2026-07-16 — THIS LOOP HAD NO EMPTY-SET GUARD.
  //
  // It deletes every stored row absent from `remoteList`. If Google returned a
  // degraded or partial response, `remoteList` is short or empty through no
  // fault of the tenant — and this silently deleted their entire set, then
  // returned HTTP 200 with the toast "Sync complete — 3 removed". The delete is
  // hard, so the rows are simply gone.
  //
  // gbpApi.listAllGbpLocations had FOUR ways to produce a falsely-empty or
  // partial list from a degraded response, none distinguishable from "this
  // tenant genuinely has no listings". It now reports `complete` (see the
  // completeness contract there), and this loop refuses to delete unless the
  // remote list is the whole truth.
  //
  // The trade-off is deliberate: an occasional stale row is trivially fixable by
  // re-syncing, while a wrongly-deleted set is unrecoverable without Google. We
  // fail toward keeping data.
  let removed = 0;
  let removeSkippedReason = null;

  const remoteIsComplete = remoteLocations?.complete !== false; // injected seams in tests pass plain arrays
  if (!remoteIsComplete) {
    removeSkippedReason = `remote list incomplete (${(remoteLocations.partialErrors || []).join('; ') || 'unknown'})`;
  } else if (remoteList.length === 0 && existingByGbpId.size > 0) {
    // Authoritative-but-empty is POSSIBLE (the user removed every listing), but
    // it is indistinguishable in impact from a bad day at Google, and the cost of
    // being wrong is the tenant's whole set. Require a deliberate act.
    removeSkippedReason = `Google returned zero locations while ${existingByGbpId.size} are stored — refusing to delete them all on an empty response`;
  }

  if (removeSkippedReason) {
    console.warn(`[gbpSync] tenant=${tenantId}: SKIPPING ${existingByGbpId.size} candidate deletion(s) — ${removeSkippedReason}`);
  } else {
    for (const [gbpId] of existingByGbpId) {
      if (!seenGbpIds.has(gbpId)) {
        await pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('gbpLocationId', sql.NVarChar(100), gbpId)
          .query('DELETE FROM arion.business_location WHERE tenant_id = @tenantId AND gbp_location_id = @gbpLocationId');
        removed += 1;
      }
    }
  }

  // F5 — recompute hadPrimary AFTER the deletes.
  //
  // It was computed once at the top from rows loaded BEFORE the reconcile, and
  // never refreshed. So if Google stopped returning the listing that WAS the
  // primary, the DELETE above removed that row while hadPrimary stayed true —
  // the promote below never ran and the tenant was left with ZERO primaries,
  // permanently, with nothing to signal it. Re-syncing could not fix it either,
  // because the next run would compute hadPrimary=false and then need an
  // unambiguous pick anyway.
  //
  // Cheap to ask the database what is actually true now rather than trust a
  // variable that predates the writes.
  if (hadPrimary) {
    const stillPrimary = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .query('SELECT TOP 1 1 AS hit FROM arion.business_location WHERE tenant_id = @tenantId AND is_primary = 1');
    if (!stillPrimary.recordset.length) {
      console.warn(`[gbpSync] tenant=${tenantId}: the primary listing was removed during reconcile — re-electing`);
      hadPrimary = false;
    }
  }

  // If after sync we still have no primary, promote — but ONLY the listing we
  // can identify unambiguously.
  //
  // This block used to run whenever `remoteList.length > 0` and read:
  //     UPDATE TOP (1) ... WHERE is_primary = 0
  // with NO ORDER BY, while its own comment claimed "promote the first one
  // alphabetically". That comment was false — `UPDATE TOP (1)` without ORDER BY
  // takes an ARBITRARY row, whichever the engine reaches first. So even a tenant
  // that dodged the insert-time guess could still be handed a foreign business
  // as their primary, non-deterministically. It was a second, independent route
  // to the same cross-tenant bleed.
  //
  // Now it promotes only autoPrimaryGbpId — the same refuse-to-guess rule as
  // oauth.js:245-248. Having NO primary is the correct outcome when we cannot
  // tell which business is the tenant's; the UI must ask. A wrong primary is
  // strictly worse than none.
  if (!hadPrimary && autoPrimaryGbpId) {
    const promoted = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('gbpLocationId', sql.NVarChar(100), autoPrimaryGbpId)
      .query(`
        UPDATE arion.business_location
        SET is_primary = 1, updated_at = SYSDATETIMEOFFSET()
        OUTPUT inserted.location_name
        WHERE tenant_id = @tenantId
          AND gbp_location_id = @gbpLocationId
          AND is_primary = 0
      `);
    primaryLocationName = promoted.recordset[0]?.location_name || null;
    if (primaryLocationName) hadPrimary = true;
  } else if (!hadPrimary && remoteList.length > 0) {
    console.warn(
      `[gbpSync] tenant=${tenantId}: leaving primary UNSET — ${remoteList.length} listings and no unambiguous match for "${siteDomain}". ` +
      `The user must select their business.`
    );
  }

  // Audit breadcrumb to arion.site_integration_status. This is best-effort;
  // a missing migration 017 should not fail the sync.
  if (siteId) {
    try {
      await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('externalRef', sql.NVarChar(200), `synced ${remoteList.length} locations (added=${added}, updated=${updated}, removed=${removed})`)
        .query(`
          MERGE arion.site_integration_status AS target
          USING (SELECT @tenantId AS tenant_id, @siteId AS site_id, 'gbp' AS integration_key) AS src
          ON target.tenant_id = src.tenant_id
            AND target.site_id = src.site_id
            AND target.integration_key = src.integration_key
          WHEN MATCHED THEN
            UPDATE SET status = 'active',
                       external_ref = @externalRef,
                       last_attempt_at = SYSDATETIMEOFFSET(),
                       updated_at = SYSDATETIMEOFFSET()
          WHEN NOT MATCHED THEN
            INSERT (tenant_id, site_id, integration_key, status, external_ref, last_attempt_at)
            VALUES (@tenantId, @siteId, 'gbp', 'active', @externalRef, SYSDATETIMEOFFSET());
        `);
    } catch (auditErr) {
      console.warn('[gbpSync] audit breadcrumb skipped:', auditErr.message);
    }
  }

  if (skippedForeign.length) {
    console.warn(
      `[gbpSync] tenant=${tenantId}: skipped ${skippedForeign.length} listing(s) that are not this tenant's ` +
      `(no domain match for "${siteDomain || '(none)'}", not selected): ${skippedForeign.join(', ')}`
    );
  }

  // A new location, or a place id that changed, gets its coordinates from the
  // data feed in the background (lib/seoOwn/locationCoords.js: only for a
  // website with SEO checks on, never over coordinates a person set).
  if ((added || updated) && opts.fillCoords !== false) queueLocationCoords(pool, tenantId);

  return {
    added,
    updated,
    removed,
    // Surfaced so the caller/UI can say "we found N listings but 2 aren't yours"
    // rather than silently showing a shorter list than Google reported.
    skippedForeign: skippedForeign.length,
    skippedRemovals: removeSkippedReason || undefined,
    total: remoteList.length,
    primary: primaryLocationName,
  };
}

/**
 * Set a specific location as primary for a tenant. Clears the previous
 * primary in a single SQL transaction so we never end up with zero or two.
 *
 * @param {string} tenantId
 * @param {string} locationId — the UNIQUEIDENTIFIER PK of the row
 * @returns {Promise<{primary_location_id:string} | null>} null if not found
 */
export async function setPrimaryLocation(tenantId, locationId) {
  const pool = await getServicesPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const exists = await new sql.Request(tx)
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('locationId', sql.UniqueIdentifier, locationId)
      .query('SELECT location_id FROM arion.business_location WHERE tenant_id = @tenantId AND location_id = @locationId');
    if (exists.recordset.length === 0) {
      await tx.rollback();
      return null;
    }

    await new sql.Request(tx)
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .query('UPDATE arion.business_location SET is_primary = 0, updated_at = SYSDATETIMEOFFSET() WHERE tenant_id = @tenantId AND is_primary = 1');

    await new sql.Request(tx)
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('locationId', sql.UniqueIdentifier, locationId)
      .query('UPDATE arion.business_location SET is_primary = 1, updated_at = SYSDATETIMEOFFSET() WHERE tenant_id = @tenantId AND location_id = @locationId');

    await tx.commit();
    return { primary_location_id: locationId };
  } catch (err) {
    try { await tx.rollback(); } catch {}
    throw err;
  }
}

/**
 * Parse "accounts/{accountId}/locations/{locationId}" into {accountId, locationId}.
 * Tolerates the location_name field already being only "locations/{l}" or "{l}".
 */
export function parseLocationName(fullName) {
  if (!fullName || typeof fullName !== 'string') return { accountId: null, locationId: null };
  // "accounts/A/locations/L" → accountId=A, locationId=L
  const matchFull = fullName.match(/accounts\/([^/]+)\/locations\/([^/]+)/);
  if (matchFull) return { accountId: matchFull[1], locationId: matchFull[2] };
  // "locations/L" → locationId=L
  const matchLoc = fullName.match(/locations\/([^/]+)/);
  if (matchLoc) return { accountId: null, locationId: matchLoc[1] };
  // bare id
  return { accountId: null, locationId: fullName };
}

/**
 * Convert a gbpApi.listAllGbpLocations entry into the column shape used by
 * arion.business_location. Pulled out so tests can call it directly without
 * a database.
 */
export function mapToColumns(loc, parsed) {
  // Address: gbpApi returns "address" pre-formatted as a single string for the
  // picker. We DO need the structured parts; in v2 we'd pass storefrontAddress
  // through directly. For now, split on commas as a pragmatic mapping — the
  // structured fields are nullable so a partial parse degrades gracefully.
  const addressStr = loc.address || '';
  const parts = addressStr.split(',').map((p) => p.trim()).filter(Boolean);
  let addressLine1 = null;
  let city = null;
  let region = null;
  let postalCode = null;
  if (parts.length === 1) {
    addressLine1 = parts[0];
  } else if (parts.length === 2) {
    addressLine1 = parts[0];
    city = parts[1];
  } else if (parts.length === 3) {
    addressLine1 = parts[0];
    city = parts[1];
    // "ST 12345" → region + postal
    const last = parts[2];
    const m = last.match(/^([A-Za-z .]+?)\s+(\S+)$/);
    if (m) { region = m[1].trim(); postalCode = m[2].trim(); }
    else region = last;
  } else if (parts.length >= 4) {
    addressLine1 = parts.slice(0, parts.length - 3).join(', ');
    city = parts[parts.length - 3];
    region = parts[parts.length - 2];
    postalCode = parts[parts.length - 1];
  }

  return {
    gbpAccountId: parsed.accountId || null,
    locationName: loc.location_name || null,
    displayName: loc.title || null,
    addressLine1,
    city,
    region,
    postalCode,
    country: null, // not in current gbpApi response — left null until v2 plumbing
    phone: loc.primary_phone || null,
    website: loc.website_uri || null,
    primaryCategory: loc.category || null,
    placeId: loc.place_id || null,
    reviewUri: loc.review_uri || null,
    // T5: FAIL-CLOSED — only gbpApi's explicit `is_verified: true` maps to 1.
    // Missing field (older fixture, degraded payload) stays unverified.
    isVerified: loc.is_verified === true ? 1 : 0,
  };
}
