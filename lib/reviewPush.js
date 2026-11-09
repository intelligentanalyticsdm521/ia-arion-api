// lib/reviewPush.js - "New Google review: 5 stars" on the owner's phone (Runs itself,
// 9 Nov 2026: run-briefs/RUNS_ITSELF_NOTIFICATIONS_BRIEF.md, Builder B item 4; the
// mockup's "New Google reviews" switch, off until a person turns it on).
//
// The review sync that exists is ARION's Reviews intake (lib/gbpReplyRunner.js
// runReviewReplyTick): it takes each new Google review in ONCE, as one
// arion.gbp_reply_draft row (UNIQUE site + review). Right after that row is
// written, this sends one push on the topic "google_reviews" (platform-api
// POST /internal/push/topic through lib/pushTopic.js):
//
//   title  "New Google review: 5 stars" ("1 star")
//   body   the first 80 characters of the review ("..." when it goes on)
//   url    /app/services/arion_business_reviews (ARION > Business Profile > Reviews)
//   tag    google-review-<the row>: each review its own notification
//
// ONCE: the intake's insert is the claim (a second intake finds the row and never
// gets here). Only a review Google dated within the last RECENT_DAYS: the first
// intake after the Reviews role is switched on takes in older unanswered reviews,
// and those are not news. Never throws; a push that fails is logged and returned.
import { pushTopic as defaultPushTopic } from './pushTopic.js';

export const REVIEWS_TOPIC = 'google_reviews';
export const REVIEWS_URL = '/app/services/arion_business_reviews';
export const RECENT_DAYS = 7;
export const BODY_CHARS = 80;

/** "New Google review: 5 stars". PURE. */
export function reviewTitle(stars) {
  const n = Math.max(0, Math.round(Number(stars) || 0));
  return `New Google review: ${n} ${n === 1 ? 'star' : 'stars'}`;
}

/** The first 80 characters of the review, "..." when it goes on; "" with no words. PURE. */
export function reviewBody(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= BODY_CHARS) return t;
  return `${t.slice(0, BODY_CHARS).trimEnd()}...`;
}

/** Did Google date this review within RECENT_DAYS? No date = not known to be new. PURE. */
export function isRecent(createTime, now = Date.now()) {
  const t = createTime ? new Date(createTime).getTime() : NaN;
  if (!Number.isFinite(t)) return false;
  return now - t <= RECENT_DAYS * 24 * 60 * 60 * 1000;
}

/**
 * Push one review just taken in.
 * @param {{ tenantId, draftId, stars, text, createTime }} r
 * @param {{ env?, fetchImpl?, now?, pushTopic? }} [opts]
 * @returns {Promise<{ outcome: 'pushed'|'not_recent'|'push_failed', reason?, sent?, total? }>}
 */
export async function notifyNewReview(r, opts = {}) {
  const now = opts.now ? opts.now() : Date.now();
  if (!isRecent(r?.createTime, now)) return { outcome: 'not_recent' };
  const push = opts.pushTopic || defaultPushTopic;
  try {
    const out = await push({
      tenantId: r.tenantId,
      topic: REVIEWS_TOPIC,
      title: reviewTitle(r.stars),
      body: reviewBody(r.text),
      url: REVIEWS_URL,
      tag: `google-review-${String(r.draftId).toLowerCase()}`,
    }, { env: opts.env, fetchImpl: opts.fetchImpl });
    if (!out?.ok) {
      console.warn(`[review-push] ${r.tenantId}: review ${r.draftId} not pushed (${out?.reason || 'unknown'})`);
      return { outcome: 'push_failed', reason: out?.reason || 'unknown' };
    }
    return { outcome: 'pushed', sent: out.sent, total: out.total };
  } catch (err) {
    console.warn(`[review-push] ${r?.tenantId}: review ${r?.draftId} not pushed (${err?.message})`);
    return { outcome: 'push_failed', reason: err?.message || 'error' };
  }
}

export default { notifyNewReview, reviewTitle, reviewBody, isRecent, REVIEWS_TOPIC, REVIEWS_URL };
