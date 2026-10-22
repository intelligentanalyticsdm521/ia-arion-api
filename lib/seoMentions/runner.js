// lib/seoMentions/runner.js - the mention finder's run (POST
// /internal/seo-mentions/tick, rung daily by arion-func's timer). For every
// site whose switch is ON (arion.site.seo_feed_on = 1; every site starts off)
// at Authority (Brandon, 22 Oct 2026), with the plan including arion_seo_mention_finder at
// the site's rung:
//
//   own (Authority weekly): ONE web search of the business's
//       recorded name (never the neutral "Your Service Provider"), then each
//       page found is read by our crawler: named but not linked, linked to the
//       wrong place (each link to us is followed), linked with the wrong phone.
//   gap (Authority monthly): one web search per competitor name (up to three);
//       a page naming two or more of them and not the business is a mention gap.
//   ai  (free; Authority weekly): the pages AI answers cited
//       for the business's prompts are read; one that does not name the
//       business is an AI source that skips it.
//
// MONEY. Every search's price (at most SEARCH_LIMIT rows) is checked against
// the site's month BEFORE it is bought (one cap for rank, AI, link, grid and
// mention pulls, lib/seoFeedCost.js); a search that could pass it is NOT
// made, the History says so once a day. The month's bill is read again before
// every search. Each scope is CLAIMED first; the cost row is written before
// the answer is used (lib/seoFeedLive.js). With the data feed account not set
// up, nothing is bought (the free AI scope still runs).
//
// Nothing here sends anything to anyone: the owner asks for the link.

import { feedConfig, FEED_NOT_CONFIGURED_MESSAGE } from '../serpFeed.js';
import { recordFeedCost, monthCapFor, monthCostUsd, wouldPassCap } from '../seoFeedCost.js';
import { featureDecision } from '../featureGate.js';
import { rungMeets } from '../../middleware/requireSeoAddon.js';
import { getBusinessIdentity } from '../businessIdentityClient.js';
import { bareHost } from '../seoAi/mentions.js';
import { sameSite } from '../serpFeed.js';
import { intervalDays, isDue, maxSearchUsd, GAP_COMPETITORS, PAGES_PER_SCOPE, SKIP_HOSTS } from './plan.js';
import { searchPhrase } from './webSearch.js';
import { readPage as readPageImpl, checkTarget as checkTargetImpl, phoneDigits, pageFromContents } from './pageRead.js';
import { fallbackRead, wantsFallback } from '../seoPageFallback.js';
import { classifyPage } from './classify.js';
import * as storeImpl from './store.js';

export const MENTION_FEATURE_KEY = 'arion_seo_mention_finder';
export const MENTION_NOT_CONFIGURED_MESSAGE = 'The mention finder\'s web search is not switched on yet: the data feed account is not set up. Pages AI answers cite are still read.';
export const MAYBE_BOUGHT_CODES = Object.freeze(['feed_unreachable', 'cost_not_recorded']);
const DEFAULT_BUDGET_MS = 100_000;
const ENGINE_WORDS = { google_ai_overview: 'Google AI Overviews', google_ai_mode: 'Google AI Mode', chatgpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude' };

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
const isOn = (v) => v === true || Number(v) === 1;
const round6 = (n) => Math.round(Number(n) * 1e6) / 1e6;

/**
 * @param {object} pool
 * @param {object} [deps] { env, now, fetchImpl, getEntitlements, log, budgetMs, recordCost, onlySites, store,
 *                          identity(tenantId), readPage, checkTarget }
 */
export async function runSeoMentionTick(pool, deps = {}) {
  const started = Date.now();
  const d = {
    env: deps.env || process.env,
    now: deps.now || (() => new Date()),
    fetchImpl: deps.fetchImpl || globalThis.fetch,
    log: deps.log || ((m) => console.log(`[seo-mentions] ${m}`)),
    budgetMs: deps.budgetMs ?? DEFAULT_BUDGET_MS,
    getEntitlements: deps.getEntitlements,
  };
  d.recordCost = deps.recordCost || ((row) => recordFeedCost(pool, row));
  const store = deps.store || storeImpl;
  const identity = deps.identity || ((tid) => getBusinessIdentity(tid));
  const readPage = deps.readPage || ((url, who) => readPageImpl(url, who, { env: d.env }));
  const checkTarget = deps.checkTarget || ((href, o) => checkTargetImpl(href, { ...o, env: d.env }));
  const summary = {
    ok: true, configured: false, sites: 0, searches: 0, usd: 0, pagesRead: 0, rowsWritten: 0,
    skippedCap: 0, notDue: 0, refused: 0, held: 0, noName: 0, failed: 0, more: false, notes: [],
    // the fallback page reader (lib/seoPageFallback.js): our reader's failures and what the fallback did
    ownReaderFailed: 0, fallbackSent: 0, fallbackRead: 0, fallbackSkippedCap: 0,
  };
  const has = await store.installed(pool);
  if (!has.mention || !has.switch) {
    summary.ok = false;
    summary.code = 'not_installed';
    summary.message = 'The mention finder needs migrations 081 and 093 on this database; nothing was done.';
    d.log(summary.message);
    return summary;
  }
  const cfg = feedConfig(d.env);
  summary.configured = cfg.ok;
  if (!cfg.ok) { summary.notes.push(MENTION_NOT_CONFIGURED_MESSAGE); d.log(`${FEED_NOT_CONFIGURED_MESSAGE} No web searches were bought.`); }
  const today = ymd(d.now());
  const only = deps.onlySites || null;
  const timeUp = () => Date.now() - started > d.budgetMs;

  for (const site of (await store.mentionSites(pool)).filter((s) => !only || only.has(String(s.site_id).toUpperCase()))) {
    if (timeUp()) { summary.more = true; break; }
    const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
    if (!isOn(site.seo_feed_on)) continue;
    try {
      const gate = await featureDecision(site.tenant_id, MENTION_FEATURE_KEY, 'spend', { getEntitlements: d.getEntitlements });
      if (gate.action === 'refuse') { summary.refused += 1; continue; }
      if (gate.action !== 'run') { summary.held += 1; d.log(`site ${site.site_id}: held (${gate.reason})`); continue; }
      if (!rungMeets(rung, gate.entry?.addon_min_tier || null)) { summary.refused += 1; continue; }
      summary.sites += 1;
      const id = await identity(site.tenant_id);
      const brandName = id && !id.neutral && id.display_name ? String(id.display_name) : null;
      const phone = phoneDigits(id?.phone) || phoneDigits(await store.locationPhone(pool, site.tenant_id, site.site_id));
      const comps = await store.competitors(pool, site.site_id);
      const who = { brandName, domain: site.domain, phone, competitors: comps };
      const last = await store.lastDays(pool, site.site_id);
      const { capUsd } = monthCapFor(site);
      let monthUsd = await monthCostUsd(pool, site.site_id, d.now());
      const ctxBase = { phone };

      /** Buy one search inside the cap. null = not bought (cap, refusal). */
      const buySearch = async (phrase) => {
        monthUsd = Math.max(await monthCostUsd(pool, site.site_id, d.now()), monthUsd);
        if (wouldPassCap(monthUsd, maxSearchUsd(), capUsd)) {
          summary.skippedCap += 1;
          const line = `Mention finder skipped: the next web search could take this month's data bill past the site's cap of $${Number(capUsd).toFixed(2)} (so far $${monthUsd.toFixed(2)}). Nothing was bought.`;
          await store.writeHistory(pool, has, { tenantId: site.tenant_id, siteId: site.site_id, kind: 'skipped_cap', detail: line, checks: 0, usd: 0, oncePerDay: true });
          return { ok: false, code: 'cap' };
        }
        const got = await searchPhrase({ phrase, domain: site.domain, tenantId: site.tenant_id, siteId: site.site_id }, d);
        if (got.ok) { monthUsd = round6(monthUsd + got.usd); summary.searches += 1; summary.usd = round6(summary.usd + got.usd); }
        return got;
      };

      /** Read pages, classify, write rows. */
      const readAndFile = async (pages, scope, extra = () => ({})) => {
        let read = 0;
        let found = 0;
        // Our reader first (free), every page.
        const tried = [];
        for (const p of pages.slice(0, PAGES_PER_SCOPE)) {
          if (timeUp()) { summary.more = true; break; }
          tried.push({ p, page: await readPage(p.url, who) });
          read += 1;
        }
        // Then the paid fallback for the pages ours could not read (blocked,
        // JavaScript-only, too slow), inside the month's cap (Brandon, 22 Oct 2026).
        const failedOurs = tried.filter((t) => wantsFallback(t.page));
        summary.ownReaderFailed += failedOurs.length;
        if (failedOurs.length && !timeUp()) {
          const fb = await fallbackRead(pool, site, failedOurs.map((t) => t.p.url), { env: d.env, now: d.now, fetchImpl: d.fetchImpl, recordCost: d.recordCost, monthCostUsd: deps.monthCostUsd });
          summary.fallbackSent += fb.counts.sent;
          summary.fallbackRead += fb.counts.read;
          summary.fallbackSkippedCap += fb.counts.skippedCap;
          summary.usd = round6(summary.usd + fb.counts.usd);
          monthUsd = round6(monthUsd + fb.counts.usd);
          for (const n of fb.notes) summary.notes.push(`${site.domain} (${scope}): ${n}`);
          for (const t of failedOurs) { const got = fb.pages.get(t.p.url); if (got) t.page = pageFromContents(got, who); }
          if (fb.counts.sent) d.log(`site ${site.site_id} (${scope}): our reader failed on ${failedOurs.length} of ${tried.length} page(s); the fallback read ${fb.counts.read} of ${fb.counts.sent} ($${fb.counts.usd.toFixed(3)}).`);
        }
        for (const { p, page } of tried) {
          if (!page.ok) continue;
          const targets = new Map();
          for (const l of (page.links || []).slice(0, 3)) targets.set(l.href, await checkTarget(l.href, { domain: site.domain }));
          const ex = extra(p);
          const rows = classifyPage(page, { ...ctxBase, scope, targets, aiNote: ex.aiNote });
          if (scope !== 'gap' && page.namesUs && (page.links || []).length && !rows.some((r) => r.kind === 'wrong_place')) await store.markLinkedNow(pool, site.site_id, p.url);
          for (const r of rows) {
            await store.upsertMention(pool, {
              tenantId: site.tenant_id, siteId: site.site_id, kind: r.kind, url: page.finalUrl || p.url, domain: bareHost(page.finalUrl || p.url),
              title: page.title || p.title, snippet: p.snippet, detail: r.detail, linkTarget: r.linkTarget || null,
              contactEmail: page.contactEmail, contactUrl: page.contactUrl, names: ex.names || (r.kind === 'mention_gap' ? page.competitorsNamed : null),
              foundVia: scope === 'ai' ? 'ai_citation' : 'web_search',
            });
            found += 1;
          }
        }
        summary.pagesRead += read;
        summary.rowsWritten += found;
        return { read, found };
      };

      // ---- own: pages that name the business (paid search) -----------------
      const ownDays = intervalDays(rung, 'own');
      if (cfg.ok && isDue(last.get('own'), ownDays, today)) {
        if (!brandName) {
          summary.noName += 1;
          await store.writeHistory(pool, has, { tenantId: site.tenant_id, siteId: site.site_id, kind: 'checks_failed', detail: 'Mention finder not run: the business has no recorded name yet. Nothing was bought.', oncePerDay: true });
        } else {
          const claim = await store.claimCheck(pool, { tenantId: site.tenant_id, siteId: site.site_id, scope: 'own', checkedFor: today });
          if (claim) {
            const got = await buySearch(brandName);
            if (!got.ok) {
              if (got.code === 'cap' || !MAYBE_BOUGHT_CODES.includes(got.code)) await store.dropCheck(pool, claim);
              else await store.finishCheck(pool, claim, { state: 'failed', note: got.message });
              if (got.code !== 'cap') { summary.failed += 1; summary.notes.push(`${site.domain} (own): ${got.message}`); }
            } else {
              const r = await readAndFile(got.pages, 'own');
              await store.finishCheck(pool, claim, { usd: got.usd, pagesRead: r.read, found: r.found });
              await store.writeHistory(pool, has, { tenantId: site.tenant_id, siteId: site.site_id, kind: 'checks_bought', detail: `Mention finder: 1 web search for your name, ${r.read} page${r.read === 1 ? '' : 's'} read.`, checks: 1, usd: got.usd });
            }
          }
        }
      } else if (cfg.ok) summary.notDue += 1;

      // ---- gap: pages naming competitors, not the business (paid) ---------
      const gapDays = intervalDays(rung, 'gap');
      const named = comps.filter((c) => c.name).slice(0, GAP_COMPETITORS);
      if (cfg.ok && named.length >= 2 && isDue(last.get('gap'), gapDays, today) && !timeUp()) {
        const claim = await store.claimCheck(pool, { tenantId: site.tenant_id, siteId: site.site_id, scope: 'gap', checkedFor: today });
        if (claim) {
          const pages = new Map();
          let usd = 0;
          let bought = 0;
          let maybe = false;
          for (const c of named) {
            const got = await buySearch(c.name);
            if (!got.ok) {
              if (MAYBE_BOUGHT_CODES.includes(got.code)) maybe = true;
              if (got.code !== 'cap') summary.notes.push(`${site.domain} (gap ${c.name}): ${got.message}`);
              if (got.code === 'cap' || got.code === 'feed_not_configured') break;
              continue;
            }
            usd = round6(usd + got.usd); bought += 1;
            for (const p of got.pages) if (!pages.has(p.url)) pages.set(p.url, p);
          }
          if (!bought && maybe) await store.finishCheck(pool, claim, { state: 'failed', note: 'A web search may have been charged and gave nothing back.' });
          else if (!bought) await store.dropCheck(pool, claim);
          else {
            const r = await readAndFile([...pages.values()], 'gap');
            await store.finishCheck(pool, claim, { usd, pagesRead: r.read, found: r.found });
            await store.writeHistory(pool, has, { tenantId: site.tenant_id, siteId: site.site_id, kind: 'checks_bought', detail: `Mention finder: ${bought} web search${bought === 1 ? '' : 'es'} for competitors' names, ${r.read} page${r.read === 1 ? '' : 's'} read.`, checks: bought, usd });
          }
        }
      }

      // ---- ai: pages AI answers cite (free) --------------------------------
      const aiDays = intervalDays(rung, 'ai');
      if (isDue(last.get('ai'), aiDays, today) && !timeUp()) {
        const cited = (await store.aiCitedPages(pool, site.site_id))
          .filter((c) => !sameSite(bareHost(c.url), site.domain) && !SKIP_HOSTS.some((s) => sameSite(bareHost(c.url), s)));
        if (cited.length) {
          const claim = await store.claimCheck(pool, { tenantId: site.tenant_id, siteId: site.site_id, scope: 'ai', checkedFor: today });
          if (claim) {
            const r = await readAndFile(cited.map((c) => ({ url: c.url, title: c.title, snippet: null, _c: c })), 'ai', (p) => {
              const c = p._c;
              const engines = c.engines.map((e) => ENGINE_WORDS[e] || e);
              return { names: { engines, prompts: c.prompts.slice(0, 3) }, aiNote: `${engines.join(' and ')} cite${engines.length === 1 ? 's' : ''} this page ${c.times} time${c.times === 1 ? '' : 's'} for "${c.prompts[0]}"` };
            });
            await store.finishCheck(pool, claim, { usd: 0, pagesRead: r.read, found: r.found });
          }
        }
      }
    } catch (err) {
      summary.failed += 1;
      summary.notes.push(`site ${site.site_id}: ${err.message}`);
      d.log(`site ${site.site_id} (mention finder): ${err.message}`);
    }
  }
  return summary;
}

export default { runSeoMentionTick, MENTION_FEATURE_KEY, MENTION_NOT_CONFIGURED_MESSAGE, MAYBE_BOUGHT_CODES };
