// lib/ads/dataManager.js - won jobs sent back to Google Ads as conversions,
// through the Data Manager API (HH2, SCOPE_ARION_PAID_ADS_2026-11-10).
//
// VENDOR FACTS (developers.google.com, read 10 Nov 2026):
//   POST https://datamanager.googleapis.com/v1/events:ingest
//   scope https://www.googleapis.com/auth/datamanager
//   destinations[].operatingAccount { accountType: GOOGLE_ADS, accountId: 10 digits },
//   loginAccount (the manager), productDestinationId = the numeric conversion
//   action id (type UPLOAD_CLICKS, "Website (Import from clicks)").
//   events[]: adIdentifiers.gclid, conversionValue, currency, eventTimestamp,
//   transactionId (unique per event: it de-duplicates), eventSource, userData
//   .userIdentifiers (SHA-256 hex with encoding HEX), consent { adUserData, adPersonalization }.
//   validateOnly: true checks without recording.
// Google restricted UploadClickConversions for new adopters (15 Jun 2026), so
// this is the only way won jobs go back.
//
// RULES: a won job is sent once (transactionId = the OLIVER invoice id, and the
// arion.ads_conversion_upload row); an event with neither a click id nor a
// hashed email/phone is not sent; consent must be stated by the business's own
// data (never assumed): an event without it is held back.

import crypto from 'node:crypto';
import { digits, NOT_CONNECTED } from './googleAds.js';

const INGEST_URL = 'https://datamanager.googleapis.com/v1/events:ingest';
const BATCH = 500;

const sha256hex = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

/** Normalized and hashed email, or null. PURE. */
export function hashEmail(email) {
  const e = String(email ?? '').trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? sha256hex(e) : null;
}

/** A US/E.164 phone hashed, or null. PURE. */
export function hashPhone(phone) {
  const raw = String(phone ?? '').trim();
  let d = raw.replace(/[^\d]/g, '');
  if (!d) return null;
  if (!raw.startsWith('+') && d.length === 10) d = `1${d}`;
  if (d.length < 11 || d.length > 15) return null;
  return sha256hex(`+${d}`);
}

const CONSENT = new Set(['CONSENT_GRANTED', 'CONSENT_DENIED']);

/**
 * Won jobs -> { events, held: [{ transactionId, reason }] }. PURE.
 * job: { transactionId, valueCents, currency, wonAt, gclid?, email?, phone?, consent: { adUserData, adPersonalization } }
 */
export function wonJobEvents(jobs) {
  const events = [];
  const held = [];
  const seen = new Set();
  for (const j of Array.isArray(jobs) ? jobs : []) {
    const id = String(j?.transactionId || '').trim();
    if (!id) { held.push({ transactionId: null, reason: 'no invoice id' }); continue; }
    if (seen.has(id)) continue;
    seen.add(id);
    const at = Date.parse(j.wonAt);
    const cents = Math.round(Number(j.valueCents));
    if (!Number.isFinite(at)) { held.push({ transactionId: id, reason: 'no date' }); continue; }
    if (!Number.isInteger(cents) || cents <= 0) { held.push({ transactionId: id, reason: 'no value' }); continue; }
    const c = j.consent || {};
    if (!CONSENT.has(c.adUserData) || !CONSENT.has(c.adPersonalization)) { held.push({ transactionId: id, reason: 'no consent on record' }); continue; }
    const ids = [];
    const he = hashEmail(j.email);
    const hp = hashPhone(j.phone);
    if (c.adUserData === 'CONSENT_GRANTED') {
      if (he) ids.push({ emailAddress: he });
      if (hp) ids.push({ phoneNumber: hp });
    }
    const gclid = typeof j.gclid === 'string' && /^[\w-]{10,200}$/.test(j.gclid) ? j.gclid : null;
    if (!gclid && !ids.length) { held.push({ transactionId: id, reason: 'no click id and no email or phone' }); continue; }
    const ev = {
      ...(gclid ? { adIdentifiers: { gclid } } : {}),
      conversionValue: cents / 100,
      currency: /^[A-Z]{3}$/.test(String(j.currency || '')) ? j.currency : 'USD',
      eventTimestamp: new Date(at).toISOString(),
      transactionId: id.slice(0, 200),
      eventSource: 'OTHER',
      consent: { adUserData: c.adUserData, adPersonalization: c.adPersonalization },
      ...(ids.length ? { userData: { userIdentifiers: ids } } : {}),
    };
    events.push(ev);
  }
  return { events, held };
}

/** The events:ingest bodies (batched). PURE. */
export function ingestBodies({ customerId, managerId, conversionActionId, events, validateOnly = false }) {
  const cid = digits(customerId);
  const mid = digits(managerId);
  if (!cid || !mid) return { error: 'The Google Ads account is not linked.' };
  if (!/^\d+$/.test(String(conversionActionId || ''))) return { error: 'There is no conversion action for won jobs yet.' };
  const destinations = [{
    operatingAccount: { accountType: 'GOOGLE_ADS', accountId: cid },
    loginAccount: { accountType: 'GOOGLE_ADS', accountId: mid },
    productDestinationId: String(conversionActionId),
  }];
  const bodies = [];
  for (let i = 0; i < events.length; i += BATCH) bodies.push({ destinations, encoding: 'HEX', events: events.slice(i, i + BATCH), validateOnly: !!validateOnly });
  return { bodies };
}

/** Send. cfg = googleAdsConfig(); token from accessToken() with the datamanager scope granted. */
export async function sendWonJobs(cfg, { customerId, conversionActionId, jobs, validateOnly = false }, deps = {}) {
  if (!cfg?.connected) return { ok: false, reason: NOT_CONNECTED };
  const { events, held } = wonJobEvents(jobs);
  if (!events.length) return { ok: true, sent: 0, held };
  const b = ingestBodies({ customerId, managerId: cfg.managerId, conversionActionId, events, validateOnly });
  if (b.error) return { ok: false, reason: b.error, held };
  const tok = deps.token ? { ok: true, token: deps.token } : await (await import('./googleAds.js')).accessToken(cfg, deps);
  if (!tok.ok) return { ...tok, held };
  const f = deps.fetch || fetch;
  let sent = 0;
  for (const body of b.bodies) {
    const res = await f(INGEST_URL, { method: 'POST', headers: { authorization: `Bearer ${tok.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, sent, held, reason: String(j?.error?.message || `Google answered ${res.status}`).slice(0, 300) };
    sent += body.events.length;
  }
  return { ok: true, sent, held, sentIds: events.map((e) => e.transactionId) };
}
