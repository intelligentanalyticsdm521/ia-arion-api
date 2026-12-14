// lib/seoLinks/runner.js - the link checks (scope section 3, Backlinks and the
// link part of Competitor analysis; section 5.6). One run (POST
// /internal/seo-links/tick, rung daily by arion-func's timer):
//
//   1. BING (free): for every site with an SEO add-on, a domain and a
//      connected Bing Webmaster key, the site's own inbound links are read
//      when the last Bing read is a week old. Written as a 'bing' check with
//      new and lost linking websites against the last Bing read.
//   2. THE DATA FEED (paid): with the account not set up, stop here and say
//      so: nothing is claimed, nothing is called. Otherwise, for every site
//      whose switch is ON (arion.site.seo_feed_on = 1, migration 081; every
//      site starts off) at Growth (QUARTERLY: every 90 days) or Authority
//      (MONTHLY: every 30 days), with the plan including arion_seo_competitors
//      for the business: its own domain and its active competitors (the rung's
//      competitor count at most), each when its last feed check is due.
//      A website whose check could take the month past the site's cap (081:
//      seo_feed_month_cap_usd, else the tier's default; one cap for rank, AI
//      and link checks) is NOT checked; the History says so once a day and the
//      site stops for this run. Each website is CLAIMED first (the unique row
//      for site, domain, source and day), then bought; the cost rows are
//      written before the answers are used (lib/seoLinks/linkFeed.js).
//   3. LINK STRENGTH: when anything was written, every website's strength is
//      scored again for today (lib/seoLinks/strength.js, one formula, ours).
//
// Never throws for one site; a site that fails is said in the summary.

import { feedConfig, FEED_NOT_CONFIGURED_MESSAGE } from '../serpFeed.js';
import { recordFeedCost, monthCapFor, monthCostUsd, wouldPassCap } from '../seoFeedCost.js';
import { featureDecision } from '../featureGate.js';
import { rungMeets } from '../../middleware/requireSeoAddon.js';
import sql from 'mssql';
import { readBingOwnLinks } from './bingLinks.js';
import { getSiteEntry as bingGetSiteEntry, verifySite as bingVerifySite } from '../bingWebmaster.js';
import { buyWebsiteLinks } from './linkFeed.js';
import { diffReferringDomains, bareDomain } from './diff.js';
import { BING_LINK_DAYS, feedIntervalDays, isLinkCheckDue, websiteCheckMaxUsd, feedWebsitesFor } from './plan.js';
import * as storeImpl from './store.js';

export const LINK_FEATURE_KEY = 'arion_seo_competitors';
export const LINK_NOT_CONFIGURED_MESSAGE = 'Link checks from the data feed are not switched on yet: the data feed account is not set up. Bing links for connected websites are still read.';
/** Answers after which a check MAY have been charged though nothing came back; its claim stays. */
export const MAYBE_BOUGHT_CODES = Object.freeze(['feed_unreachable', 'cost_not_recorded']);
const DEFAULT_BUDGET_MS = 100_000;
const FEED_RUNGS = ['growth', 'authority'];

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
const isOn = (v) => v === true || Number(v) === 1;

async function bingSites(pool) {
  const r = await pool.request().query(`/* seoLinks:bing_sites */
    SELECT site_id, tenant_id, domain, seo_addon_tier, bing_api_key, bing_site_url, bing_connected
      FROM arion.site
     WHERE domain IS NOT NULL AND LEN(domain) > 0
       AND seo_addon_tier IS NOT NULL AND LEN(LTRIM(RTRIM(seo_addon_tier))) > 0
       AND bing_connected = 1`);
  return r.recordset || [];
}

async function feedSites(pool) {
  const r = await pool.request().query(`/* seoLinks:feed_sites */
    SELECT site_id, tenant_id, domain, seo_addon_tier, seo_feed_month_cap_usd, seo_feed_on
      FROM arion.site
     WHERE seo_feed_on = 1
       AND domain IS NOT NULL AND LEN(domain) > 0
       AND LOWER(LTRIM(RTRIM(seo_addon_tier))) IN (N'growth', N'authority')`);
  return r.recordset || [];
}

async function activeCompetitors(pool, siteId) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).query(`/* seoLinks:competitors */
    SELECT seo_competitor_id, domain FROM arion.seo_competitor
     WHERE site_id = @siteId AND status = N'active' ORDER BY created_at, seo_competitor_id`);
  return r.recordset || [];
}

/**
 * The History line for a Bing link read that did not come back. Starts "Link
 * check" so store.writeHistory's once-a-day guard holds it to one a day.
 */
export function bingFailedLine(siteUrl, read, verify = null) {
  let why;
  if (verify?.state === 'not_verified') {
    why = `Bing Webmaster Tools has ${verify.url || siteUrl} but has not verified it, and would not verify it today${verify.error ? ` (${verify.error})` : ''}. The site must carry the Bing tag (msvalidate.01) of IA's Bing account.`;
  } else if (verify?.state === 'not_added') {
    why = `${siteUrl} is not in IA's Bing Webmaster Tools account. Add it there and verify it.`;
  } else if (read?.code === 'bing_no_answer') {
    why = `Bing Webmaster Tools did not answer the link read for ${siteUrl}. Check that this address is added and verified in Bing Webmaster Tools.`;
  } else {
    why = String(read?.message || 'Bing did not answer.');
  }
  return `Link check from Bing did not run: ${why} It is tried again tomorrow.`;
}

/**
 * A Bing link read that did not come back: is the site in the account but not
 * verified? Then ask Bing to verify it (the site may carry the tag while no one
 * ever pressed Verify: Rolling In It, D-SEO-RII-NO-LINK-CHECK, 14 Dec 2026).
 * The functions come from deps.bing when a test gives deps.bing (a test that
 * gives none of them gets no verify step), else the real free Bing calls.
 * @returns {Promise<{ state: 'verified_now'|'already_verified'|'not_verified'|'not_added'|'unknown', url?: string, error?: string }>}
 */
export async function verifyBingSite({ apiKey, siteUrl, bing = null }) {
  const entryOf = bing ? bing.getSiteEntry : bingGetSiteEntry;
  const verify = bing ? bing.verifySite : bingVerifySite;
  if (typeof entryOf !== 'function' || typeof verify !== 'function') return { state: 'unknown' };
  const entry = await entryOf(apiKey, siteUrl).catch(() => null);
  if (!entry) return { state: 'not_added' };
  if (entry.IsVerified) return { state: 'already_verified', url: entry.Url };
  const v = await verify(apiKey, entry.Url || siteUrl).catch((e) => ({ ok: false, error: e.message }));
  if (v?.ok && v.verified) return { state: 'verified_now', url: entry.Url };
  return { state: 'not_verified', url: entry.Url, error: v?.ok ? null : (v?.error || null) };
}

/** Write one website's check: diff against the last one, then fill the claim. */
async function writeCheck(pool, store, { claimId, siteId, domain, source, today, read }) {
  const prev = read.domains ? await store.previousCheck(pool, { siteId, domain, source, before: today }) : null;
  const diff = read.domains ? diffReferringDomains(prev, { domains: read.domains, complete: read.complete }) : { newDomains: null, lostDomains: null, newCount: null, lostCount: null };
  await store.fillCheck(pool, claimId, {
    referringDomains: read.referringDomains, links: read.links, complete: !!read.complete && !!read.domains,
    domains: read.domains, newCount: diff.newCount, lostCount: diff.lostCount, newDomains: diff.newDomains, lostDomains: diff.lostDomains,
  });
  return diff;
}

/**
 * @param {object} pool  the iadm_services pool
 * @param {object} [deps] { env, now, fetchImpl, getEntitlements, log, budgetMs, recordCost, onlySites, store, bing: { getLinkCounts, getUrlLinks } }
 */
export async function runSeoLinkTick(pool, deps = {}) {
  const started = Date.now();
  const d = {
    env: deps.env || process.env,
    now: deps.now || (() => new Date()),
    fetchImpl: deps.fetchImpl || globalThis.fetch,
    log: deps.log || ((m) => console.log(`[seo-links] ${m}`)),
    budgetMs: deps.budgetMs ?? DEFAULT_BUDGET_MS,
    getEntitlements: deps.getEntitlements,
    onlySites: deps.onlySites || null,
  };
  d.recordCost = deps.recordCost || ((row) => recordFeedCost(pool, row));
  const store = deps.store || storeImpl;
  const summary = {
    ok: true, configured: false, bingRead: 0, bingSkipped: 0, feedSites: 0, websitesChecked: 0, usd: 0,
    skippedCap: 0, notDue: 0, switchOff: 0, held: 0, refused: 0, failed: 0, strengthsWritten: 0, more: false, notes: [],
  };
  const has = await store.installed(pool);
  if (!has.snapshot || !has.strength || !has.switch) {
    summary.ok = false;
    summary.code = 'not_installed';
    summary.message = 'Link checks need migrations 081 and 083 on this database; nothing was done.';
    d.log(summary.message);
    return summary;
  }
  const today = ymd(d.now());
  const only = d.onlySites;
  const keep = (s) => !only || only.has(String(s.site_id).toUpperCase());
  let wrote = 0;

  // ---- 1. Bing, free ------------------------------------------------------
  for (const site of (await bingSites(pool)).filter(keep)) {
    if (Date.now() - started > d.budgetMs) { summary.more = true; break; }
    try {
      const own = bareDomain(site.domain);
      const last = (await store.lastCheckDays(pool, site.site_id, 'bing')).get(own) || null;
      if (!isLinkCheckDue(last, BING_LINK_DAYS, today)) { summary.notDue += 1; continue; }
      const gate = await featureDecision(site.tenant_id, LINK_FEATURE_KEY, 'read', { getEntitlements: d.getEntitlements });
      if (gate.action === 'refuse') { summary.refused += 1; continue; }
      if (!rungMeets(site.seo_addon_tier, gate.entry?.addon_min_tier || null)) { summary.refused += 1; continue; }
      const apiKey = site.bing_api_key || d.env.BING_WMT_API_KEY || null;
      const siteUrl = site.bing_site_url || `https://${site.domain}`;
      if (!apiKey) { summary.bingSkipped += 1; continue; }
      let read = await readBingOwnLinks({ apiKey, siteUrl, ownDomain: own, deps: deps.bing || {} });
      let verify = null;
      if (!read.ok && read.code === 'bing_no_answer') {
        // Refused: the usual cause is a site added to the account but never
        // verified. Verify it, then read once more.
        verify = await verifyBingSite({ apiKey, siteUrl, bing: deps.bing || null });
        if (verify.state === 'verified_now') {
          d.log(`site ${site.site_id} (Bing links): Bing verified ${verify.url || siteUrl} just now`);
          await store.writeHistory(pool, has, { tenantId: site.tenant_id, siteId: site.site_id, kind: 'checks_read', detail: `Bing Webmaster Tools verified ${verify.url || siteUrl} today, so its link checks can run.`, checks: 0, usd: 0, oncePerDay: false }).catch(() => {});
          read = await readBingOwnLinks({ apiKey, siteUrl, ownDomain: own, deps: deps.bing || {} });
        }
      }
      if (!read.ok) {
        // D-SEO-RII-NO-LINK-CHECK (10 Dec 2026): a refused Bing read was a note
        // in the run's answer only, so a site Bing never answered for (Rolling
        // In It, Essentials: Bing is its only link check) went seven weeks with
        // no link check and nothing on file said why. Now it is logged and the
        // site's History says so, once a day.
        summary.bingSkipped += 1;
        summary.notes.push(`${own}: ${read.message}`);
        d.log(`site ${site.site_id} (Bing links): ${read.message}`);
        await store.writeHistory(pool, has, { tenantId: site.tenant_id, siteId: site.site_id, kind: 'checks_failed', detail: bingFailedLine(siteUrl, read, verify), checks: 0, usd: 0, oncePerDay: true });
        continue;
      }
      const claimId = await store.claimCheck(pool, { tenantId: site.tenant_id, siteId: site.site_id, domain: own, isOwn: true, source: 'bing', checkedFor: today });
      if (!claimId) { summary.notDue += 1; continue; }
      await writeCheck(pool, store, { claimId, siteId: site.site_id, domain: own, source: 'bing', today, read });
      summary.bingRead += 1;
      wrote += 1;
    } catch (err) {
      summary.failed += 1;
      summary.notes.push(`site ${site.site_id}: ${err.message}`);
      d.log(`site ${site.site_id} (Bing links): ${err.message}`);
    }
  }

  // ---- 2. The data feed, paid ---------------------------------------------
  const cfg = feedConfig(d.env);
  summary.configured = cfg.ok;
  if (!cfg.ok) {
    summary.notes.push(LINK_NOT_CONFIGURED_MESSAGE);
    d.log(`${FEED_NOT_CONFIGURED_MESSAGE} No link checks were bought.`);
  } else {
    for (const site of (await feedSites(pool)).filter(keep)) {
      if (summary.more || Date.now() - started > d.budgetMs) { summary.more = true; break; }
      const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
      // The switch and the rung, read again here: never bought for otherwise.
      if (!isOn(site.seo_feed_on)) { summary.switchOff += 1; continue; }
      const days = feedIntervalDays(rung);
      if (!FEED_RUNGS.includes(rung) || days == null) continue;
      try {
        const gate = await featureDecision(site.tenant_id, LINK_FEATURE_KEY, 'spend', { getEntitlements: d.getEntitlements });
        if (gate.action === 'refuse') { summary.refused += 1; continue; }
        if (gate.action !== 'run') { summary.held += 1; d.log(`site ${site.site_id}: held (${gate.reason})`); continue; }
        if (!rungMeets(rung, gate.entry?.addon_min_tier || null)) { summary.refused += 1; continue; }
        summary.feedSites += 1;
        const websites = feedWebsitesFor(site, await activeCompetitors(pool, site.site_id));
        const lastDays = await store.lastCheckDays(pool, site.site_id, 'feed');
        const { capUsd } = monthCapFor(site);
        let monthUsd = await monthCostUsd(pool, site.site_id, d.now());
        let checkedHere = 0;
        let usdHere = 0;
        for (const w of websites) {
          if (Date.now() - started > d.budgetMs) { summary.more = true; break; }
          if (!isLinkCheckDue(lastDays.get(w.domain) || null, days, today)) { summary.notDue += 1; continue; }
          const est = websiteCheckMaxUsd();
          // The month's bill is read again before every website: the rank and
          // AI runners share the cap and may have spent since this site began.
          // The larger of the fresh read and our own running total is used.
          monthUsd = Math.max(await monthCostUsd(pool, site.site_id, d.now()), monthUsd);
          if (wouldPassCap(monthUsd, est, capUsd)) {
            summary.skippedCap += 1;
            const line = `Link checks skipped: the next website's check could take this month's data bill past the site's cap of $${Number(capUsd).toFixed(2)} (so far $${monthUsd.toFixed(2)}). Nothing was bought.`;
            d.log(`site ${site.site_id}: ${line}`);
            await store.writeHistory(pool, has, { tenantId: site.tenant_id, siteId: site.site_id, kind: 'skipped_cap', detail: line, checks: 0, usd: 0, oncePerDay: true });
            break;
          }
          const claimId = await store.claimCheck(pool, { tenantId: site.tenant_id, siteId: site.site_id, domain: w.domain, isOwn: w.isOwn, competitorId: w.competitorId, source: 'feed', checkedFor: today });
          if (!claimId) { summary.notDue += 1; continue; }
          const read = await buyWebsiteLinks({ domain: w.domain, tenantId: site.tenant_id, siteId: site.site_id }, d);
          if (!read.ok) {
            if (!MAYBE_BOUGHT_CODES.includes(read.code)) await store.dropClaim(pool, claimId);
            summary.failed += 1;
            summary.notes.push(`${w.domain}: ${read.message}`);
            if (read.code === 'feed_not_configured') break;
            continue;
          }
          monthUsd += read.usd; usdHere += read.usd; checkedHere += 1;
          if (read.partialMessage) summary.notes.push(`${w.domain}: the linking websites could not be listed (${read.partialMessage})`);
          await writeCheck(pool, store, { claimId, siteId: site.site_id, domain: w.domain, source: 'feed', today, read });
          wrote += 1;
        }
        if (checkedHere > 0) {
          summary.websitesChecked += checkedHere;
          summary.usd = Math.round((summary.usd + usdHere) * 1e6) / 1e6;
          await store.writeHistory(pool, has, { tenantId: site.tenant_id, siteId: site.site_id, kind: 'checks_bought', detail: `Link check: ${checkedHere} website${checkedHere === 1 ? '' : 's'} checked for links.`, checks: checkedHere, usd: Math.round(usdHere * 1e6) / 1e6 });
        }
      } catch (err) {
        summary.failed += 1;
        summary.notes.push(`site ${site.site_id}: ${err.message}`);
        d.log(`site ${site.site_id} (link checks): ${err.message}`);
      }
    }
  }

  // ---- 3. Link strength ---------------------------------------------------
  if (wrote > 0 || deps.rescore) {
    try {
      summary.strengthsWritten = await store.recomputeStrengths(pool, d.now());
    } catch (err) {
      summary.notes.push(`link strength: ${err.message}`);
      d.log(`link strength could not be scored: ${err.message}`);
    }
  }
  return summary;
}

export default { runSeoLinkTick, bingFailedLine, LINK_FEATURE_KEY, LINK_NOT_CONFIGURED_MESSAGE, MAYBE_BOUGHT_CODES };
