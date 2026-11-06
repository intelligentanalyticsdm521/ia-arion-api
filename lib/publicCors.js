// lib/publicCors.js - the page-view beacon is public (6 Nov 2026).
//
// A client's published website (its own domain) posts page views to
// /webhooks/beacon. The Portal-only CORS rule in index.js refused every one of
// them ("CORS blocked for origin: https://midwestagservices.com"), so nothing
// was stored. The beacon carries no token and writes only a page view for a
// site id that must exist, so any origin may send it, without credentials.

export const PUBLIC_BEACON_PATH = '/webhooks/beacon';

/** cors() options for the beacon: any origin, POST only, no credentials. */
export const publicBeaconCors = Object.freeze({
  origin: true,
  methods: ['POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type'],
  credentials: false,
  maxAge: 86400,
});

/** True for the beacon's own path (with or without a trailing slash). Pure. */
export function isPublicBeacon(path) {
  const p = String(path || '').split('?')[0].replace(/\/+$/, '');
  return p === PUBLIC_BEACON_PATH;
}

/** Wraps the Portal-only CORS middleware so it never runs for the beacon. */
export function skipForPublicBeacon(mw) {
  return (req, res, next) => (isPublicBeacon(req.path) ? next() : mw(req, res, next));
}
