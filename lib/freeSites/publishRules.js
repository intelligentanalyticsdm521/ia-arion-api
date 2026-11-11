// lib/freeSites/publishRules.js — the free website rules at the one place every
// website goes live: lib/sitePublish/publisher.js publishSite (PLAN_IDA_WORK 7.8
// and 5.5). The publisher asks freeContext() once; null means "not a free
// website" and nothing below runs.
//
// For a free website, before anything is written:
//   1. a site IDA took down cannot be published by its owner (only put back by IDA);
//   2. the Free plan's file rules (lib/freeSites/gates.js freeFileProblems);
//   3. the content scan (lib/freeSites/scan.js): 'block' stops the publish and is
//      kept on the audit trail, 'review' publishes and waits in IDA's list.
// On the way out: the owner's own head/body code is left off (no custom code on
// Free), then the badge, the visit ping and the host rules (overlay.js), and
// for a hold (lifecycle.js) the hold page. A publish by the owner of a resting
// site wakes it.

import { getEntitlements } from '../entitlements.js';
import { freePolicy, isFreeSite } from './policy.js';
import { freeFileProblems } from './gates.js';
import { scanSite, blockWords, hostOf } from './scan.js';
import { withFreeOverlay, withHold } from './overlay.js';
import { freeSitesDomain } from './rules.js';
import * as FS from './store.js';

export const TAKEN_DOWN_WORDS = 'This website was taken offline for breaking the rules for free websites, so it cannot be published. Contact support if you think this is a mistake.';

/** Hosts a free site's forms may send to: our API, the shop's API, the site search. */
export function allowedFormHosts(base, env = process.env) {
  const out = new Set(['duckduckgo.com']);
  for (const u of [base, env.OLIVER_PUBLIC_API_URL, env.OLIVER_API_BASE_URL]) {
    const h = hostOf(u);
    if (h) out.add(h);
  }
  return out;
}

export const freeDeps = {
  entitlements: (tenantId) => getEntitlements(tenantId),
  store: FS,
};

/**
 * @returns {Promise<null | { policy, base, domain, badHosts: Set<string>, ownHost: string|null }>}
 */
export async function freeContext({ pool, site, env = process.env }, deps = freeDeps) {
  if (!isFreeSite(site)) return null;
  let payload = null;
  try { payload = await deps.entitlements(site.tenant_id); } catch { payload = null; }
  const policy = freePolicy(site, payload);
  if (!policy) return null;
  const domain = freeSitesDomain(env);
  let badHosts = new Set();
  try { badHosts = await deps.store.loadBadHosts(pool, domain); } catch (e) { console.warn(`[freeSites] bad host list not read: ${e.message}`); }
  for (const h of String(env.FREE_SITE_BAD_HOSTS || '').split(/[\s,]+/).filter(Boolean)) badHosts.add(h.toLowerCase());
  const base = String(env.ARION_PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  const ownHost = policy.label ? `${policy.label}.${domain}` : null;
  if (ownHost) badHosts.delete(ownHost);
  return { policy, base, domain, badHosts, ownHost };
}

/**
 * The checks before a free publish. Throws { code, status, message } through
 * `makeError` (the publisher's PublishError) when the publish may not go on.
 * @returns {Promise<{ scan: object }>}
 */
export async function checkBeforePublish({ pool, site, files, ctx, by = null, env = process.env }, makeError, deps = freeDeps) {
  if (ctx.policy.state === 'taken_down') throw makeError(TAKEN_DOWN_WORDS, 'SITE_TAKEN_DOWN', 423);
  const problems = freeFileProblems(files);
  if (problems.length) throw makeError(problems.join(' '), 'FREE_PLAN_LIMIT', 403);
  // IDA staff putting a site back (lifecycle.restore) decided it themselves: no scan.
  if (ctx.skipScan) return { scan: null };
  const scan = scanSite(files, { allowedFormHosts: allowedFormHosts(ctx.base, env), badHosts: ctx.badHosts, ownHost: ctx.ownHost });
  if (scan.verdict !== 'pass') {
    try {
      await deps.store.recordEvent(pool, {
        siteId: site.site_id, tenantId: site.tenant_id, kind: scan.verdict === 'block' ? 'scan_blocked' : 'scan_review',
        reason: scan.findings.map((f) => f.detail).slice(0, 5).join('; '), by, detail: { findings: scan.findings.slice(0, 50) },
      });
    } catch (e) {
      // The audit row is how IDA sees a held or flagged site: a block still blocks without it; a review is logged loudly.
      console.error(`[freeSites] scan ${scan.verdict} for site ${site.site_id} NOT recorded: ${e.message}`);
    }
  }
  if (scan.verdict === 'block') throw makeError(blockWords(scan), 'CONTENT_HELD', 422);
  return { scan };
}

/** The owner's head/body code is not on Free. Pure. */
export function trackingForFree(tracking) {
  if (!tracking) return tracking;
  return { ...tracking, headHtml: '', bodyHtml: '' };
}

/** The free additions, and the hold when there is one. Pure. */
export function finishFiles(files, { site, ctx, hold = null, env = process.env }) {
  let out = withFreeOverlay(files, {
    badge: ctx.policy.badge, ping: true, siteId: String(site.site_id), label: ctx.policy.label || '', base: ctx.base, env,
  });
  if (hold) out = withHold(out, hold);
  return out;
}

/** After a publish by the owner: a resting site is awake again. */
export async function afterPublish({ pool, site, ctx, by = null, hold = null }, deps = freeDeps) {
  if (hold || ctx.policy.state !== 'sleeping') return false;
  const moved = await deps.store.setState(pool, { siteId: site.site_id, from: 'sleeping', to: 'active' });
  if (moved) await deps.store.recordEvent(pool, { siteId: site.site_id, tenantId: site.tenant_id, kind: 'woke', reason: 'the owner published the website', by });
  return moved;
}

export default { freeContext, checkBeforePublish, trackingForFree, finishFiles, afterPublish, allowedFormHosts, TAKEN_DOWN_WORDS };
