// routes/arion/agencyIdentity.js — the agency that serves the caller's
// business, for the words a client reads.
//
//   GET /arion/agency/identity
//
// agencyClient (16 Nov 2026): whether an agency serves this business, so the
// Portal says "<agency> connects your Google Business Profile for you" to an
// agency's client and gives a self-serve business the steps.
//
// The Portal's shared "talk to us" card used to say "Talk to IA", the
// agency's initials hardcoded on 47 pages (found on the 16 Oct 2026 dev click
// of SEO > Reports). Nothing is hardcoded for any agency: the agency is the
// one that serves this business (lib/agency.js resolveAgencyTenantId: the
// agency business, or the platform owner) and its name, phone, website and
// logo come from the ONE business identity chain (lib/businessIdentityClient.js,
// platform-api's GET /internal/business-identity/:tenantId). A neutral identity
// (no recorded name) answers name null, and the Portal says "your service
// provider". The identity client never throws and keeps the last known
// identity through a blip; a thrown error here answers 503 so the Portal
// falls back to the neutral words rather than a wrong name.

import { Router } from 'express';

export const IDENTITY_WORDS = Object.freeze({
  unavailable: "The agency's details could not be read just now.",
  noBusiness: 'This request named no business.',
});

async function defaults() {
  const [agency, identity] = await Promise.all([
    import('../../lib/agency.js'),
    import('../../lib/businessIdentityClient.js'),
  ]);
  return { agencyOf: agency.resolveAgencyTenantId, identityOf: identity.getBusinessIdentity, kindOf: agency.resolveTenantKind };
}

/**
 * agencyClient: true when an agency serves this business (tenant_kind
 * agency_client), so the agency connects things like Google Business Profile
 * for it (Brandon, 16 Nov 2026); false for a self-serve business or an agency
 * itself; null when the kind could not be read. PURE.
 */
export function agencyClientOf(kind) {
  if (kind === null || kind === undefined || kind === '') return null;
  return String(kind).trim().toLowerCase() === 'agency_client';
}

/** The identity as the Portal reads it: a named agency, or nulls for a neutral one. PURE. */
export function shapeAgencyIdentity(agencyTenantId, identity) {
  const named = !!(identity && identity.found && identity.name_source !== 'neutral' && String(identity.display_name || '').trim());
  return {
    agencyTenantId: agencyTenantId ? String(agencyTenantId).toUpperCase() : null,
    name: named ? String(identity.display_name).trim() : null,
    phone: named && identity.phone ? String(identity.phone) : null,
    website: named && identity.website_url ? String(identity.website_url) : null,
    logoUrl: named && identity.logo_url ? String(identity.logo_url) : null,
    stale: !!(identity && identity.stale),
  };
}

/**
 * @param {object} [injected] test seam: { agencyOf, identityOf }
 */
export function createAgencyIdentityRouter(injected = null) {
  const router = Router();
  let depsPromise = injected ? Promise.resolve(injected) : null;
  const deps = () => (depsPromise ||= defaults());

  router.get('/agency/identity', async (req, res) => {
    const caller = String(req.tenant?.tenantId || '').toUpperCase();
    if (!caller) return res.status(400).json({ error: 'no_business', message: IDENTITY_WORDS.noBusiness });
    try {
      const d = await deps();
      const agencyId = await d.agencyOf(caller);
      const [identity, kind] = await Promise.all([
        d.identityOf(agencyId),
        d.kindOf ? d.kindOf(caller).catch(() => null) : Promise.resolve(null),
      ]);
      return res.json({ ...shapeAgencyIdentity(agencyId, identity), agencyClient: agencyClientOf(kind) });
    } catch (err) {
      console.error('[arion/agency/identity]', err?.message || err);
      return res.status(503).json({ error: 'identity_unavailable', message: IDENTITY_WORDS.unavailable });
    }
  });

  return router;
}

export default createAgencyIdentityRouter;
