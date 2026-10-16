// lib/seoAi/runner.js — the AI answer runner (scope sections 3, 4 and 5.5):
// asks each AI engine a site's prompts at the add-on's cadence, stores each
// answer in arion.seo_ai_answer with what our finder, parser and formula read
// in it, and records every check's cost in arion.seo_feed_cost (purpose 'ai').
//
// Rung by rung (Brandon, 11 Oct 2026): Growth asks Google AI Overviews and AI
// Mode; Authority adds ChatGPT, Gemini and Claude; Starter and Essentials have
// no AI checks. Weekly at most (lib/seoAi/cadence.js), never daily.
//
// ONE RUN (POST /internal/seo-ai/tick, rung by arion-func's timer):
//   1. read back the queued checks bought on earlier runs (free), store their
//      answers;
//   2. with the data feed account not set up, stop here: "AI answer checks
//      are not switched on yet: the data feed account is not set up." Nothing
//      is claimed, nothing is called;
//   3. for every site with the SEO add-on at a rung with AI engines AND its
//      switch on (arion.site.seo_feed_on = 1, migration 081, every site starts
//      off): the plan must include arion_seo_ai_search for this business (the
//      feature catalog; a cancelled add-on is refused there, and an undecided
//      answer holds the site this run), and the site's rung must reach the
//      catalog row's rung;
//   4. for each active prompt (the add-on's prompt count at most) on each
//      engine the rung includes, due when its last check is a week old (a
//      month for a 'monthly' prompt): a check that would take the site's month
//      past its cap (081: arion.site.seo_feed_month_cap_usd, else the tier's
//      default) is NOT made; the site's History gets one 'skipped_cap' row and
//      the site stops for this run;
//   5. the check is CLAIMED first (arion.seo_ai_task, migration 082; one row
//      per prompt, engine and day, unique), then bought; the cost row is
//      written before anything bought is used (lib/seoAi/aiFeed.js).
// A run stops starting new checks when its time is up and says `more: true`;
// the timer rings again. An engine the feed cannot answer for is said plainly
// and never fails the run.

import sql from 'mssql';
import { feedConfig, FEED_PRICES_USD, FEED_PROVIDER } from '../serpFeed.js';
import { recordFeedCost, monthCapFor, monthCostUsd, wouldPassCap } from '../seoFeedCost.js';
import { featureDecision } from '../featureGate.js';
import { rungMeets } from '../../middleware/requireSeoAddon.js';
import { AI_ENGINES, aiEnginesForRung } from '../seoOwn/engines.js';
import { runnerEnginesFor, aiCadenceDays, isDue, ymd, AI_PROMPT_CAP } from './cadence.js';
import { postQueuedCheck, getQueuedCheck, askLive, QUEUED_ENGINES, LIVE_ENGINES, AI_OVERVIEW_USD, LIVE_ESTIMATE_USD } from './aiFeed.js';
import { analyzeAnswer } from './analyze.js';

export const AI_FEATURE_KEY = 'arion_seo_ai_search';
export const AI_NOT_CONFIGURED_MESSAGE = 'AI answer checks are not switched on yet: the data feed account is not set up.';
export { LIVE_ESTIMATE_USD };
/**
 * Answers from the feed after which the check MAY have been bought though no
 * cost row says so: the request left and no answer came back (a live answer
 * can run two minutes), or the provider took it and our cost row could not be
 * written. Such a check is marked 'expired' (bought, never used) and counts as
 * the week's check, so it is never bought again the next day.
 */
export const MAYBE_BOUGHT_CODES = Object.freeze(['feed_unreachable', 'cost_not_recorded']);
/** A queued check still not finished after this long is given up on. */
export const QUEUED_EXPIRE_MS = 2 * 24 * 3600 * 1000;
/** A claim with nothing bought, older than this, was left by a run that stopped. */
export const STALE_CLAIM_MS = 60 * 60 * 1000;
const DEFAULT_BUDGET_MS = 100_000;
const MAX_COLLECT = 100;

const ENGINE_LABEL = Object.fromEntries(AI_ENGINES.map((e) => [e.key, e.label]));
/** The rungs whose add-on includes at least one AI engine. */
export const AI_RUNGS = ['starter', 'essentials', 'growth', 'authority'].filter((r) => aiEnginesForRung(r).length > 0);

/** What one check of `engine` is reckoned at against the cap. Pure. */
export function estimateUsd(engine) {
  if (engine === 'google_ai_overview') return AI_OVERVIEW_USD;
  return QUEUED_ENGINES.includes(engine) ? FEED_PRICES_USD.ai_page : LIVE_ESTIMATE_USD;
}

/** The task state for a check the feed did not hand back: 'expired' when it may have been bought, else 'failed'. Pure. */
export function stateForFailure(code) {
  return MAYBE_BOUGHT_CODES.includes(code) ? 'expired' : 'failed';
}

async function installed(pool) {
  const r = await pool.request().query(`/* seoAi:installed */
    SELECT has_switch = CASE WHEN COL_LENGTH('arion.site', 'seo_feed_on') IS NULL THEN 0 ELSE 1 END,
           has_tasks  = CASE WHEN OBJECT_ID('arion.seo_ai_task', 'U') IS NULL THEN 0 ELSE 1 END,
           has_history = CASE WHEN OBJECT_ID('arion.seo_feed_history', 'U') IS NULL THEN 0 ELSE 1 END`);
  const row = r.recordset?.[0] || {};
  return { switch: Number(row.has_switch) === 1, tasks: Number(row.has_tasks) === 1, history: Number(row.has_history) === 1 };
}

async function writeHistory(pool, has, { tenantId, siteId, kind, detail, checks = null, usd = null, oncePerDay = false }) {
  if (!has.history) return;
  // A skip is said once a day per site, not on every hourly run.
  const guard = oncePerDay
    ? `WHERE NOT EXISTS (SELECT 1 FROM arion.seo_feed_history WHERE site_id = @siteId AND kind = @kind
                           AND detail_plain LIKE N'AI answer%' AND happened_at >= CAST(CAST(SYSUTCDATETIME() AS DATE) AS DATETIMEOFFSET))`
    : '';
  await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('kind', sql.NVarChar(20), kind)
    .input('detail', sql.NVarChar(1000), String(detail).slice(0, 1000))
    .input('checks', sql.Int, checks)
    .input('usd', sql.Decimal(12, 6), usd)
    .query(`/* seoAi:history */
      INSERT INTO arion.seo_feed_history (tenant_id, site_id, kind, detail_plain, checks, usd)
      SELECT @tenantId, @siteId, @kind, @detail, @checks, @usd ${guard}`);
}

/** The business, its address and its tracked competitors, for the mention finder. */
async function whoFor(pool, site, deps, cache) {
  const key = String(site.site_id).toUpperCase();
  if (cache.has(key)) return cache.get(key);
  let name = null;
  try {
    const resolved = await deps.resolveBrandName(site.tenant_id);
    name = resolved && resolved.status === 'set' && resolved.name ? resolved.name : null;
  } catch {
    name = null;
  }
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, site.site_id)
    .query(`/* seoAi:competitors */
      SELECT domain, display_name FROM arion.seo_competitor WHERE site_id = @siteId AND status = N'active'`);
  const who = {
    brand: { name, domains: [site.domain].filter(Boolean) },
    competitors: (r.recordset || []).map((c) => ({ domain: c.domain, name: c.display_name || null })),
  };
  cache.set(key, who);
  return who;
}

async function storeAnswer(pool, { tenantId, siteId, promptId, engine, checkedFor, analysis, rawRef }) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('promptId', sql.BigInt, promptId)
    .input('engine', sql.NVarChar(20), engine)
    .input('checkedFor', sql.Date, checkedFor)
    .input('answer', sql.NVarChar(sql.MAX), analysis.answerText)
    .input('mentioned', sql.Bit, analysis.mentioned ? 1 : 0)
    .input('position', sql.SmallInt, analysis.position)
    .input('linked', sql.Bit, analysis.linked ? 1 : 0)
    .input('sentiment', sql.NVarChar(10), analysis.sentiment)
    .input('cited', sql.NVarChar(sql.MAX), JSON.stringify(analysis.citations || []))
    .input('competitors', sql.NVarChar(sql.MAX), JSON.stringify(analysis.competitorMentions || []))
    .input('visibility', sql.Decimal(5, 2), analysis.visibility)
    .input('rawRef', sql.NVarChar(400), rawRef ? String(rawRef).slice(0, 400) : null)
    .query(`/* seoAi:store_answer */
      INSERT INTO arion.seo_ai_answer
        (tenant_id, site_id, seo_prompt_id, engine, place_key, checked_for, checked_at, answer_text,
         brand_mentioned, brand_position, brand_linked, sentiment, cited_urls_json, competitor_mentions_json,
         visibility_score, source, raw_ref)
      OUTPUT INSERTED.answer_id
      VALUES (@tenantId, @siteId, @promptId, @engine, N'', @checkedFor, SYSDATETIMEOFFSET(), @answer,
              @mentioned, @position, @linked, @sentiment, @cited, @competitors, @visibility, N'feed', @rawRef)`);
  return r.recordset?.[0]?.answer_id ?? null;
}

async function setTask(pool, taskId, fields) {
  const req = pool.request().input('id', sql.BigInt, taskId).input('state', sql.NVarChar(10), fields.state);
  const sets = ['state = @state'];
  if ('providerTaskId' in fields) { req.input('ptid', sql.NVarChar(64), fields.providerTaskId); sets.push('provider_task_id = @ptid', `provider = N'${FEED_PROVIDER}'`); }
  if ('costId' in fields) { req.input('costId', sql.BigInt, fields.costId); sets.push('cost_id = @costId'); }
  if ('answerId' in fields) { req.input('answerId', sql.BigInt, fields.answerId); sets.push('answer_id = @answerId'); }
  if ('error' in fields) { req.input('err', sql.NVarChar(1000), fields.error ? String(fields.error).slice(0, 1000) : null); sets.push('error_plain = @err'); }
  if (fields.state === 'posted') sets.push('posted_at = SYSDATETIMEOFFSET()');
  if (['done', 'failed', 'expired'].includes(fields.state)) sets.push('finished_at = SYSDATETIMEOFFSET()');
  await req.query(`/* seoAi:set_task */ UPDATE arion.seo_ai_task SET ${sets.join(', ')} WHERE ai_task_id = @id`);
}

/** Claim one check before buying it. false when another run already holds it today. */
async function claim(pool, { tenantId, siteId, promptId, engine, checkedFor }) {
  try {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('promptId', sql.BigInt, promptId)
      .input('engine', sql.NVarChar(20), engine)
      .input('checkedFor', sql.Date, checkedFor)
      .query(`/* seoAi:claim */
        INSERT INTO arion.seo_ai_task (tenant_id, site_id, seo_prompt_id, engine, checked_for, state)
        OUTPUT INSERTED.ai_task_id
        SELECT @tenantId, @siteId, @promptId, @engine, @checkedFor, N'claimed'
         WHERE NOT EXISTS (SELECT 1 FROM arion.seo_ai_task WITH (UPDLOCK, HOLDLOCK)
                            WHERE seo_prompt_id = @promptId AND engine = @engine AND checked_for = @checkedFor)`);
    return r.recordset?.[0]?.ai_task_id ?? false;
  } catch (err) {
    if (/UX_seo_ai_task_prompt_engine_day|duplicate key/i.test(String(err?.message))) return false;
    throw err;
  }
}

/** Step 1: read back what earlier runs bought in the queue. */
async function collect(pool, deps, summary, has, whoCache) {
  // A claim with no cost row, left by a run that stopped: the run may have
  // stopped after the request left, so it may have been bought. It is let go
  // as 'expired' and counts as the week's check (never bought again tomorrow).
  await pool.request().input('staleMs', sql.Int, Math.round(STALE_CLAIM_MS / 1000)).query(`/* seoAi:release_stale */
    UPDATE arion.seo_ai_task SET state = N'expired', finished_at = SYSDATETIMEOFFSET(),
           error_plain = N'The run that claimed this check stopped before its cost was recorded; it may have been bought, so it counts as this week''s check.'
     WHERE state = N'claimed' AND cost_id IS NULL AND claimed_at < DATEADD(second, -@staleMs, SYSDATETIMEOFFSET())`);
  const r = await pool.request().input('max', sql.Int, MAX_COLLECT).query(`/* seoAi:posted */
    SELECT TOP (@max) t.ai_task_id, t.tenant_id, t.site_id, t.seo_prompt_id, t.engine, t.checked_for,
           t.provider_task_id, t.posted_at, s.domain
      FROM arion.seo_ai_task t
      JOIN arion.site s ON s.site_id = t.site_id
     WHERE t.state = N'posted'
     ORDER BY t.posted_at`);
  const only = deps.onlySites;
  const tasks = (r.recordset || []).filter((t) => !only || only.has(String(t.site_id).toUpperCase()));
  const perSite = new Map();
  for (const t of tasks) {
    const got = await getQueuedCheck(t.engine, t.provider_task_id, deps);
    if (!got.ok) { summary.notes.push(`${ENGINE_LABEL[t.engine] || t.engine}: ${got.message}`); continue; }
    if (got.state === 'pending') {
      const age = deps.now().getTime() - new Date(t.posted_at).getTime();
      if (age > QUEUED_EXPIRE_MS) {
        await setTask(pool, t.ai_task_id, { state: 'expired', error: 'The data feed never finished this check.' });
        summary.expired += 1;
      } else summary.pending += 1;
      continue;
    }
    if (got.state === 'failed') {
      await setTask(pool, t.ai_task_id, { state: 'failed', error: got.message });
      summary.failed += 1;
      continue;
    }
    const who = await whoFor(pool, { site_id: t.site_id, tenant_id: t.tenant_id, domain: t.domain }, deps, whoCache);
    const analysis = analyzeAnswer(t.engine, got.result, who);
    const answerId = await storeAnswer(pool, {
      tenantId: t.tenant_id, siteId: t.site_id, promptId: t.seo_prompt_id, engine: t.engine,
      checkedFor: ymd(t.checked_for), analysis, rawRef: `${FEED_PROVIDER}:${t.provider_task_id}`,
    });
    await setTask(pool, t.ai_task_id, { state: 'done', answerId });
    summary.answersStored += 1;
    const k = String(t.site_id).toUpperCase();
    const ps = perSite.get(k) || { tenantId: t.tenant_id, siteId: t.site_id, n: 0 };
    ps.n += 1;
    perSite.set(k, ps);
  }
  for (const ps of perSite.values()) {
    await writeHistory(pool, has, { tenantId: ps.tenantId, siteId: ps.siteId, kind: 'checks_read', detail: `${ps.n} AI answer check${ps.n === 1 ? '' : 's'} read back and stored.`, checks: ps.n });
  }
}

/** The sites the runner may buy checks for: an add-on rung with AI engines, a domain, the switch on. */
async function candidateSites(pool) {
  const req = pool.request();
  AI_RUNGS.forEach((rung, i) => req.input(`r${i}`, sql.NVarChar(20), rung));
  const r = await req.query(`/* seoAi:sites */
    SELECT site_id, tenant_id, domain, seo_addon_tier, seo_feed_month_cap_usd, seo_feed_on
      FROM arion.site
     WHERE seo_feed_on = 1
       AND domain IS NOT NULL AND LEN(domain) > 0
       AND LOWER(LTRIM(RTRIM(seo_addon_tier))) IN (${AI_RUNGS.map((_, i) => `@r${i}`).join(', ')})`);
  return r.recordset || [];
}

async function promptsAndLastBuys(pool, siteId) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('cap', sql.Int, AI_PROMPT_CAP)
    .query(`/* seoAi:prompts */
      SELECT TOP (@cap) seo_prompt_id, prompt_text, engines, cadence
        FROM arion.seo_prompt
       WHERE site_id = @siteId AND status = N'active'
       ORDER BY created_at, seo_prompt_id;
      SELECT seo_prompt_id, engine, last_bought = MAX(checked_for)
        FROM arion.seo_ai_task
       WHERE site_id = @siteId AND (state IN (N'claimed', N'posted', N'done', N'expired') OR cost_id IS NOT NULL)
       GROUP BY seo_prompt_id, engine;`);
  const sets = r.recordsets || [r.recordset || []];
  const last = new Map();
  for (const row of sets[1] || []) last.set(`${row.seo_prompt_id}|${row.engine}`, ymd(row.last_bought));
  return { prompts: sets[0] || [], last };
}

/**
 * One run. Never throws for one site or one engine; a site that fails is said
 * in the summary and the run goes on.
 * @param {object} pool  the iadm_services pool
 * @param {object} [deps] { env, now, fetchImpl, getEntitlements, resolveBrandName, log, budgetMs, recordCost, onlySites }
 */
export async function runSeoAiTick(pool, deps = {}) {
  const started = Date.now();
  const d = {
    env: deps.env || process.env,
    now: deps.now || (() => new Date()),
    fetchImpl: deps.fetchImpl || globalThis.fetch,
    log: deps.log || ((m) => console.log(`[seo-ai] ${m}`)),
    budgetMs: deps.budgetMs ?? DEFAULT_BUDGET_MS,
    getEntitlements: deps.getEntitlements,
    // test seam: only these site ids (a Set of upper-case ids); production passes nothing.
    onlySites: deps.onlySites || null,
    resolveBrandName: deps.resolveBrandName || (async (tenantId) => (await import('../businessName.js')).resolveBusinessName(tenantId)),
  };
  d.recordCost = deps.recordCost || ((row) => recordFeedCost(pool, row));
  const summary = {
    ok: true, configured: false, sites: 0, bought: 0, usd: 0, answersStored: 0, pending: 0, failed: 0, expired: 0,
    skippedCap: 0, switchOff: 0, held: 0, refused: 0, notDue: 0, more: false, notes: [],
  };
  const has = await installed(pool);
  if (!has.switch || !has.tasks) {
    summary.ok = false;
    summary.code = 'not_installed';
    summary.message = 'AI answer checks need migrations 081 and 082 on this database; nothing was done.';
    d.log(summary.message);
    return summary;
  }
  const cfg = feedConfig(d.env);
  summary.configured = cfg.ok;
  const whoCache = new Map();

  if (cfg.ok) await collect(pool, d, summary, has, whoCache);
  else {
    d.log(AI_NOT_CONFIGURED_MESSAGE);
    summary.notes.push(AI_NOT_CONFIGURED_MESSAGE);
    return summary;
  }

  const today = ymd(d.now());
  const only = d.onlySites;
  const sites = (await candidateSites(pool)).filter((x) => !only || only.has(String(x.site_id).toUpperCase()));
  for (const site of sites) {
    if (Date.now() - started > d.budgetMs) { summary.more = true; break; }
    const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
    // The switch, read again here: a site whose switch is off is never bought for.
    if (!(site.seo_feed_on === true || Number(site.seo_feed_on) === 1)) { summary.switchOff += 1; continue; }
    if (!AI_RUNGS.includes(rung)) continue;
    try {
      const gate = await featureDecision(site.tenant_id, AI_FEATURE_KEY, 'spend', { getEntitlements: d.getEntitlements });
      if (gate.action === 'refuse') { summary.refused += 1; continue; }
      if (gate.action !== 'run') { summary.held += 1; d.log(`site ${site.site_id}: held (${gate.reason})`); continue; }
      if (!rungMeets(rung, gate.entry?.addon_min_tier || null)) { summary.refused += 1; continue; }
      summary.sites += 1;

      const { prompts, last } = await promptsAndLastBuys(pool, site.site_id);
      const { capUsd } = monthCapFor(site);
      let monthUsd = await monthCostUsd(pool, site.site_id, d.now());
      let boughtHere = 0;
      let usdHere = 0;
      let stopSite = false;
      for (const p of prompts) {
        if (stopSite) break;
        const days = aiCadenceDays(rung, p.cadence);
        for (const engine of runnerEnginesFor(rung, p.engines)) {
          if (Date.now() - started > d.budgetMs) { summary.more = true; stopSite = true; break; }
          if (!isDue(last.get(`${p.seo_prompt_id}|${engine}`), today, days)) { summary.notDue += 1; continue; }
          const est = estimateUsd(engine);
          if (wouldPassCap(monthUsd, est, capUsd)) {
            summary.skippedCap += 1;
            const line = `AI answer checks skipped: the next check would take this month's data bill past the site's cap of $${Number(capUsd).toFixed(2)} (so far $${monthUsd.toFixed(2)}). Nothing was bought.`;
            d.log(`site ${site.site_id}: ${line}`);
            await writeHistory(pool, has, { tenantId: site.tenant_id, siteId: site.site_id, kind: 'skipped_cap', detail: line, checks: 0, usd: 0, oncePerDay: true });
            stopSite = true;
            break;
          }
          const taskId = await claim(pool, { tenantId: site.tenant_id, siteId: site.site_id, promptId: p.seo_prompt_id, engine, checkedFor: today });
          if (!taskId) { summary.notDue += 1; continue; }
          const spec = { engine, prompt: p.prompt_text, tenantId: site.tenant_id, siteId: site.site_id, tag: `ai:${p.seo_prompt_id}:${engine}` };
          if (QUEUED_ENGINES.includes(engine)) {
            const r = await postQueuedCheck(spec, d);
            if (!r.ok) {
              await setTask(pool, taskId, { state: stateForFailure(r.code), error: r.message });
              summary.failed += 1;
              summary.notes.push(`${ENGINE_LABEL[engine]}: ${r.message}`);
              continue;
            }
            await setTask(pool, taskId, { state: 'posted', providerTaskId: r.taskId, costId: r.costId });
            monthUsd += r.usd; usdHere += r.usd; boughtHere += 1;
          } else if (LIVE_ENGINES.includes(engine)) {
            const r = await askLive(spec, d);
            if (!r.ok) {
              await setTask(pool, taskId, { state: stateForFailure(r.code), error: r.message });
              summary.failed += 1;
              summary.notes.push(`${ENGINE_LABEL[engine]}: ${r.message}`);
              continue;
            }
            monthUsd += r.usd; usdHere += r.usd; boughtHere += 1;
            // What was bought is on the claim before anything else can fail.
            await setTask(pool, taskId, { state: 'claimed', costId: r.costId, ...(r.taskId ? { providerTaskId: r.taskId } : {}) });
            try {
              const who = await whoFor(pool, site, d, whoCache);
              const analysis = analyzeAnswer(engine, r.result, who);
              const answerId = await storeAnswer(pool, {
                tenantId: site.tenant_id, siteId: site.site_id, promptId: p.seo_prompt_id, engine,
                checkedFor: today, analysis, rawRef: r.taskId ? `${FEED_PROVIDER}:${r.taskId}` : null,
              });
              await setTask(pool, taskId, { state: 'done', answerId });
              summary.answersStored += 1;
            } catch (err) {
              await setTask(pool, taskId, { state: 'failed', error: `The answer was bought but could not be stored (${err.message}).` });
              summary.failed += 1;
              summary.notes.push(`${ENGINE_LABEL[engine]}: the answer was bought but could not be stored (${err.message}).`);
            }
          }
        }
      }
      if (boughtHere > 0) {
        summary.bought += boughtHere;
        summary.usd = Math.round((summary.usd + usdHere) * 1e6) / 1e6;
        await writeHistory(pool, has, { tenantId: site.tenant_id, siteId: site.site_id, kind: 'checks_bought', detail: `${boughtHere} AI answer check${boughtHere === 1 ? '' : 's'} bought.`, checks: boughtHere, usd: Math.round(usdHere * 1e6) / 1e6 });
      }
    } catch (err) {
      summary.notes.push(`site ${site.site_id}: ${err.message}`);
      d.log(`site ${site.site_id}: ${err.message}`);
    }
  }
  return summary;
}
