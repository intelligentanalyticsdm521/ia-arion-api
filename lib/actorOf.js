// lib/actorOf.js: who did this, for "saved by" / "created by" / audit stamps.
//
// Production's sign-in check (middleware/requireAuth.js) puts the signed-in person's claims on
// req.auth. req.user is set only by the local dev sign-in, so a route that read only req.user
// stamped every change on production with no name (siteDesign.js 6 Nov, freeSites.js 16 Nov,
// and the 13 places swept on 16 Nov 2026: posts, redirects, add website, publish, website build,
// page saves, content agent, Google connect, uploads). req.auth first, req.user as the dev fallback.

/** The signed-in person's email (or sign-in name), or null. */
export function actorEmail(req) {
  const a = req?.auth || null;
  const u = req?.user || null;
  return a?.email || a?.preferred_username || (Array.isArray(a?.emails) ? a.emails[0] : null)
    || u?.email || u?.preferred_username || null;
}

/** The best name for the person: email first, then a display name or the account id. */
export function actorOf(req) {
  return actorEmail(req) || req?.user?.name || req?.auth?.name || req?.auth?.oid || req?.user?.oid || null;
}

export default { actorEmail, actorOf };
