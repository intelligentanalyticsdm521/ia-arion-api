// lib/seoReport/build.js — one client's SEO report, decided once (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md section 3 row "Reports" and
// section 5.7). PURE: it is handed the rows our tables hold and returns the
// report MODEL; the Reports page, the scheduled email and the white-label PDF
// all paint this one model (lib/seoReport/paint.js), so the three can never
// say different things. The model is kept on arion.seo_report.model_json as it
// was made, so a report downloaded a month later says what it said then.
//
// WHAT IS IN IT, each section from our own tables and labelled ours:
//   rankings   search visibility (ours), average position, keywords on page
//              one, against the period before (arion.seo_keyword and
//              arion.seo_position, through the same parser the rank pages use)
//   movers     the keywords that moved most, up and down
//   audit      our audit score and the issues of our latest crawl, what is new
//              since the crawl before and what was fixed (arion.seo_audit_run)
//   links      link strength (ours) and the sites that link to this one
//   ai         AI visibility (ours) per AI engine the add-on includes
//              (arion.seo_ai_answer)
//   changes    the period's changes in plain sentences
//
// NEVER A VENDOR'S NAME OR SCORE. Every label says "ours"; the agency's name
// comes from the business identity of the agency that serves the client
// (lib/agency.js resolveAgencyTenantId), never a literal. A section with
// nothing behind it says so in words; it never shows a made-up zero.

export const REPORT_MODEL_VERSION = 1;

export const REPORT_WORDS = Object.freeze({
  visibilityLabel: 'Search visibility (ours)',
  visibilityFormula: 'Our weighted measure of how visible you are for your tracked terms: each search counts by the share of clicks its position usually gets.',
  auditLabel: 'Our audit score',
  linksLabel: 'Link strength (ours)',
  aiLabel: 'AI visibility (ours)',
  noRankings: 'No readings from our own rank checks fall in this period yet.',
  noAudit: 'No site audit of ours has finished yet.',
  noLinks: 'No link check of ours is on file for this website yet.',
  noLinkStrength: 'Link strength (ours) has not been measured for this website yet.',
  noAi: 'No AI answer checks of ours fall in this period yet.',
  aiNotOnRung: 'AI answer checks come with the Growth and Authority SEO plans.',
  noChanges: 'Nothing we measure changed in this period.',
});

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_MS = 86400000;

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const dateOf = (s) => new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const round1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const diff = (a, b) => (a == null || b == null ? null : round1(a - b));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "1 to 30 September 2026", "28 September to 4 October 2026", "1 December 2026 to 3 January 2027". */
export function periodWords(start, end) {
  const a = dateOf(start);
  const b = dateOf(end);
  const day = (d) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  if (a.getUTCFullYear() !== b.getUTCFullYear()) return `${day(a)} ${a.getUTCFullYear()} to ${day(b)} ${b.getUTCFullYear()}`;
  if (a.getUTCMonth() === b.getUTCMonth()) return `${a.getUTCDate()} to ${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
  return `${day(a)} to ${day(b)} ${b.getUTCFullYear()}`;
}

/** The cadences a report schedule may have (arion.seo_report_schedule.cadence, migration 189). */
export const REPORT_CADENCES = Object.freeze(['weekly', 'biweekly', 'monthly']);

/**
 * D-SEO-REPORT-CADENCE-NOT-BY-TIER (10 Dec 2026): a report summarises each
 * audit cycle the SEO add-on sells (getida.ai/pricing: Essentials "Site audit
 * every 30 days", Growth "every 14 days", Authority "every 7 days";
 * lib/seoOnboarding.js TIER_CONFIG audit_cadence_days 30/30/14/7), so the
 * DEFAULT schedule's cadence follows the rung. A rung not here is monthly.
 */
export const TIER_REPORT_CADENCE = Object.freeze({ starter: 'monthly', essentials: 'monthly', growth: 'biweekly', authority: 'weekly' });

/** The default report cadence for an SEO add-on rung. */
export function cadenceForTier(tier) {
  const t = String(tier || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(TIER_REPORT_CADENCE, t) ? TIER_REPORT_CADENCE[t] : 'monthly';
}

/**
 * Brandon, 10 Dec 2026: reports go out on MONDAYS, and nothing goes out
 * before the 15 Dec 2026 launch: the first send is Monday 21 Dec 2026 or later.
 */
export const REPORTS_START_ON = '2026-12-21';

/** The Monday on or after `d` (a Date at UTC midnight). */
function mondayOnOrAfter(d) {
  const dow = (d.getUTCDay() + 6) % 7; // Monday 0 ... Sunday 6
  return new Date(d.getTime() + ((7 - dow) % 7) * DAY_MS);
}

/** The first Monday of the month `d` falls in plus `add` months (the Monday on or after the 1st). */
function firstMondayOfMonth(d, add = 0) {
  return mondayOnOrAfter(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + add, 1)));
}

/**
 * The period a report covers and the period before it.
 *   weekly    the last full week, Monday to Sunday, before `now`
 *   biweekly  the last two full weeks, Monday to Sunday, before `now`
 *   monthly   the last full calendar month before `now`
 *   last30    the 30 days ending yesterday (a report made by hand)
 * @returns {{ start, end, priorStart, priorEnd, label }}
 */
export function periodFor(cadence, now = new Date()) {
  const today = dateOf(ymd(now));
  let start;
  let end;
  if (cadence === 'monthly') {
    end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0));
    start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
    const priorEnd = new Date(start.getTime() - DAY_MS);
    const priorStart = new Date(Date.UTC(priorEnd.getUTCFullYear(), priorEnd.getUTCMonth(), 1));
    return { start: ymd(start), end: ymd(end), priorStart: ymd(priorStart), priorEnd: ymd(priorEnd), label: periodWords(ymd(start), ymd(end)) };
  }
  if (cadence === 'weekly' || cadence === 'biweekly') {
    const dow = (today.getUTCDay() + 6) % 7; // Monday 0 ... Sunday 6
    end = new Date(today.getTime() - (dow + 1) * DAY_MS); // the Sunday before this week
    start = new Date(end.getTime() - (cadence === 'biweekly' ? 13 : 6) * DAY_MS);
  } else {
    end = new Date(today.getTime() - DAY_MS);
    start = new Date(end.getTime() - 29 * DAY_MS);
  }
  const span = Math.round((end - start) / DAY_MS) + 1;
  const priorEnd = new Date(start.getTime() - DAY_MS);
  const priorStart = new Date(priorEnd.getTime() - (span - 1) * DAY_MS);
  return { start: ymd(start), end: ymd(end), priorStart: ymd(priorStart), priorEnd: ymd(priorEnd), label: periodWords(ymd(start), ymd(end)) };
}

/**
 * The day the NEXT scheduled report is due, after a report for the period
 * ending `periodEnd`. Always a Monday.
 *   weekly    the Monday after the next week ends (every Monday)
 *   biweekly  the Monday after the next two weeks end (every other Monday)
 *   monthly   the first Monday of the month after the next month ends
 */
export function nextDueAfter(cadence, periodEnd) {
  const end = dateOf(periodEnd);
  if (cadence === 'monthly') return ymd(firstMondayOfMonth(end, 2));
  if (cadence === 'biweekly') return ymd(mondayOnOrAfter(new Date(end.getTime() + 15 * DAY_MS)));
  return ymd(mondayOnOrAfter(new Date(end.getTime() + 8 * DAY_MS)));
}

/**
 * The day a NEW schedule's first report is due: next Monday (weekly and
 * biweekly) or the first Monday of next month (monthly). With `notBefore`
 * (REPORTS_START_ON for every real schedule), never before that day: the
 * cadence's first Monday on or after it.
 */
export function firstDueOn(cadence, now = new Date(), notBefore = null) {
  const today = dateOf(ymd(now));
  let due;
  if (cadence === 'monthly') due = firstMondayOfMonth(today, 1);
  else {
    const dow = (today.getUTCDay() + 6) % 7;
    due = new Date(today.getTime() + (7 - dow) * DAY_MS);
  }
  if (notBefore && ymd(due) < String(notBefore).slice(0, 10)) {
    const floor = dateOf(notBefore);
    if (cadence !== 'monthly') due = mondayOnOrAfter(floor);
    else {
      due = firstMondayOfMonth(floor);
      if (due < floor) due = firstMondayOfMonth(floor, 1);
    }
  }
  return ymd(due);
}

function rankingsSection(rank) {
  const cur = rank?.current || null;
  const pri = rank?.prior || null;
  const available = !!(cur && cur.keywords && cur.keywords.some((k) => typeof k.currentPosition === 'number' && k.currentPosition > 0));
  if (!available) {
    return { label: REPORT_WORDS.visibilityLabel, formula: REPORT_WORDS.visibilityFormula, available: false, words: REPORT_WORDS.noRankings, tracked: cur?.stats?.totalKeywords ?? null };
  }
  const s = cur.stats;
  const p = pri && pri.keywords && pri.keywords.length ? pri.stats : null;
  return {
    label: REPORT_WORDS.visibilityLabel,
    formula: REPORT_WORDS.visibilityFormula,
    available: true,
    visibility: round1(num(s.visibilityScore)),
    visibilityChange: p ? diff(num(s.visibilityScore), num(p.visibilityScore)) : null,
    avgPosition: num(s.avgPosition),
    // A lower position is better: a positive change here means it moved UP.
    avgPositionChange: p && s.avgPosition != null && p.avgPosition != null ? num(p.avgPosition) - num(s.avgPosition) : null,
    top10: num(s.top10Count),
    top10Change: p ? num(s.top10Count) - num(p.top10Count) : null,
    tracked: num(s.totalKeywords),
    ranking: num(s.rankingKeywords),
    buckets: s.buckets || null,
    jumped: num(s.movers?.jumped) ?? 0,
    dropped: num(s.movers?.dropped) ?? 0,
  };
}

function moversSection(rank, limit = 5) {
  const list = (rank?.current?.keywords || []).filter((k) => typeof k.positionChange === 'number' && k.positionChange !== 0);
  const row = (k) => ({
    keyword: String(k.keyword || ''),
    from: k.previousPosition > 0 ? k.previousPosition : null,
    to: k.currentPosition > 0 ? k.currentPosition : null,
    change: k.positionChange,
  });
  const up = list.filter((k) => k.positionChange > 0).sort((a, b) => b.positionChange - a.positionChange || String(a.keyword).localeCompare(String(b.keyword))).slice(0, limit).map(row);
  const down = list.filter((k) => k.positionChange < 0).sort((a, b) => a.positionChange - b.positionChange || String(a.keyword).localeCompare(String(b.keyword))).slice(0, limit).map(row);
  return { up, down };
}

function parseSummary(run) {
  if (!run?.summary_json) return {};
  try { return JSON.parse(run.summary_json) || {}; } catch { return {}; }
}

function auditSection(audit) {
  const latest = audit?.latest || null;
  if (!latest) return { label: REPORT_WORDS.auditLabel, available: false, words: REPORT_WORDS.noAudit };
  const prev = audit?.previous || null;
  const s = parseSummary(latest);
  const ps = prev ? parseSummary(prev) : null;
  const types = Array.isArray(s.issueTypes) ? s.issueTypes : [];
  const prevKeys = new Set((Array.isArray(ps?.issueTypes) ? ps.issueTypes : []).map((t) => t.key));
  const keys = new Set(types.map((t) => t.key));
  const order = { error: 0, warning: 1, notice: 2 };
  const issueRow = (t) => ({ name: String(t.name || t.key || ''), severity: t.severity || 'notice', pages: num(t.pages) ?? num(t.count) ?? 0 });
  return {
    label: REPORT_WORDS.auditLabel,
    available: true,
    score: num(latest.score),
    scoreChange: prev ? diff(num(latest.score), num(prev.score)) : null,
    finishedOn: latest.finished_at ? ymd(new Date(latest.finished_at)) : null,
    pagesCrawled: num(latest.pages_crawled),
    errors: num(latest.errors_found) ?? 0,
    warnings: num(latest.warnings_found) ?? 0,
    notices: num(latest.notices_found) ?? 0,
    topIssues: [...types].sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3) || (num(b.pages) ?? 0) - (num(a.pages) ?? 0)).slice(0, 5).map(issueRow),
    newIssues: prev ? types.filter((t) => !prevKeys.has(t.key)).map(issueRow) : [],
    fixedIssues: prev ? (ps.issueTypes || []).filter((t) => !keys.has(t.key)).map(issueRow) : [],
  };
}

function linksSection(links) {
  const snap = links?.snapshot || null;
  const strength = links?.strength || null;
  if (!snap && !strength) return { label: REPORT_WORDS.linksLabel, available: false, words: REPORT_WORDS.noLinks };
  return {
    label: REPORT_WORDS.linksLabel,
    available: true,
    strength: strength ? num(strength.score) : null,
    strengthChange: strength ? diff(num(strength.score), num(strength.priorScore)) : null,
    strengthWords: strength && num(strength.score) != null ? null : REPORT_WORDS.noLinkStrength,
    referringDomains: snap ? num(snap.referringDomains) : null,
    newDomains: snap ? num(snap.newDomains) : null,
    lostDomains: snap ? num(snap.lostDomains) : null,
    checkedOn: snap?.checkedOn || strength?.checkedOn || null,
  };
}

function aiSection(ai, rungEngines) {
  if (!rungEngines || rungEngines.length === 0) return { label: REPORT_WORDS.aiLabel, available: false, words: REPORT_WORDS.aiNotOnRung, engines: [] };
  const cards = (ai || []).filter((c) => rungEngines.includes(c.engineId));
  const checked = cards.filter((c) => (c.current?.answers || 0) > 0);
  if (!checked.length) return { label: REPORT_WORDS.aiLabel, available: false, words: REPORT_WORDS.noAi, engines: [] };
  const engines = checked.map((c) => ({
    label: c.label,
    answers: c.current.answers,
    mentions: c.current.mentions,
    linked: c.current.linked,
    visibility: c.current.visibility,
    visibilityChange: c.prior && c.prior.answers > 0 ? diff(c.current.visibility, c.prior.visibility) : null,
  }));
  const totalAnswers = engines.reduce((s, e) => s + e.answers, 0);
  const weighted = engines.filter((e) => e.visibility != null);
  const overall = weighted.length ? round1(weighted.reduce((s, e) => s + e.visibility * e.answers, 0) / weighted.reduce((s, e) => s + e.answers, 0)) : null;
  return {
    label: REPORT_WORDS.aiLabel,
    available: true,
    overall,
    answers: totalAnswers,
    mentions: engines.reduce((s, e) => s + e.mentions, 0),
    engines,
  };
}

function changeSentences({ rankings, movers, audit, links, ai, keywordsAdded }) {
  const out = [];
  if (rankings.available && rankings.visibilityChange != null && rankings.visibilityChange !== 0) {
    out.push(`Search visibility (ours) went ${rankings.visibilityChange > 0 ? 'up' : 'down'} ${Math.abs(rankings.visibilityChange)} points to ${rankings.visibility}.`);
  }
  if (rankings.available && rankings.top10Change > 0) out.push(`${plural(rankings.top10Change, 'more keyword')} reached page one.`);
  if (rankings.available && rankings.top10Change < 0) out.push(`${plural(-rankings.top10Change, 'fewer keyword')} sat on page one than in the period before.`);
  if (movers.up.length) out.push(`${plural(rankings.jumped || movers.up.length, 'keyword')} moved up; the biggest climb was "${movers.up[0].keyword}" (${movers.up[0].change} ${movers.up[0].change === 1 ? 'place' : 'places'}).`);
  if (movers.down.length) out.push(`${plural(rankings.dropped || movers.down.length, 'keyword')} moved down; "${movers.down[0].keyword}" dropped the most (${-movers.down[0].change} ${movers.down[0].change === -1 ? 'place' : 'places'}).`);
  if (keywordsAdded > 0) out.push(`${plural(keywordsAdded, 'new keyword')} started being tracked.`);
  if (audit.available && audit.scoreChange != null && audit.scoreChange !== 0) {
    out.push(`Our audit score went ${audit.scoreChange > 0 ? 'up' : 'down'} ${Math.abs(audit.scoreChange)} points to ${audit.score}.`);
  }
  if (audit.available && audit.fixedIssues.length) out.push(`${plural(audit.fixedIssues.length, 'kind of issue')} found before ${audit.fixedIssues.length === 1 ? 'is' : 'are'} fixed.`);
  if (audit.available && audit.newIssues.length) out.push(`${plural(audit.newIssues.length, 'new kind of issue')} showed up in the latest audit.`);
  if (links.available && links.newDomains) out.push(`${plural(links.newDomains, 'new website')} started linking to yours.`);
  if (links.available && links.lostDomains) out.push(`${plural(links.lostDomains, 'website')} stopped linking to yours.`);
  if (links.available && links.strengthChange) out.push(`Link strength (ours) went ${links.strengthChange > 0 ? 'up' : 'down'} ${Math.abs(links.strengthChange)} points.`);
  if (ai.available) {
    const moved = ai.engines.filter((e) => e.visibilityChange);
    for (const e of moved) out.push(`AI visibility (ours) on ${e.label} went ${e.visibilityChange > 0 ? 'up' : 'down'} ${Math.abs(e.visibilityChange)} points.`);
  }
  return out.length ? out : [REPORT_WORDS.noChanges];
}

/**
 * THE REPORT, DECIDED ONCE.
 *
 * @param {object} p
 * @param {object} p.site            { domain, seo_addon_tier }
 * @param {string} p.businessName    the client's name (its business identity)
 * @param {object} p.agency          { name, phone, website, logoUrl, colours } (the agency's identity and brand kit)
 * @param {object} p.period          periodFor(...)
 * @param {object|null} p.rank       { current: { keywords, stats }, prior: { keywords, stats } } (parsePositions + computeAggregateStats)
 * @param {object|null} p.audit      { latest, previous } arion.seo_audit_run rows
 * @param {object|null} p.links      { snapshot, strength }
 * @param {Array} p.ai               readAiEngineCards(...) cards for the period
 * @param {string[]} p.aiEngines     the AI engine keys the site's rung includes
 * @param {number} [p.keywordsAdded] keywords that started being tracked in the period
 * @param {Date} [p.now]
 */
export function buildSeoReport({ site = {}, businessName = '', agency = {}, period, rank = null, audit = null, links = null, ai = [], aiEngines = [], keywordsAdded = 0, now = new Date(), timeZone = null } = {}) {
  if (!period?.start || !period?.end) throw new TypeError('buildSeoReport needs the period (periodFor)');
  const domain = String(site.domain || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');
  const rankings = rankingsSection(rank);
  const movers = rankings.available ? moversSection(rank) : { up: [], down: [] };
  const auditS = auditSection(audit);
  const linksS = linksSection(links);
  const aiS = aiSection(ai, aiEngines);
  const subject = String(businessName || '').trim() || domain || 'your website';
  return {
    version: REPORT_MODEL_VERSION,
    title: `SEO report for ${subject}`,
    business: { name: String(businessName || '').trim() || null },
    site: { domain: domain || null, plan: site.seo_addon_tier ? String(site.seo_addon_tier).toLowerCase() : null },
    agency: {
      name: String(agency.name || '').trim() || null,
      phone: agency.phone ? String(agency.phone) : null,
      website: agency.website ? String(agency.website) : null,
      logoUrl: agency.logoUrl ? String(agency.logoUrl) : null,
      colours: agency.colours || null,
    },
    period: { start: period.start, end: period.end, priorStart: period.priorStart || null, priorEnd: period.priorEnd || null, label: period.label || periodWords(period.start, period.end) },
    madeAt: now.toISOString(),
    // The business's clock, for the day the report says it was made (D-DATE-UTC-ARION-SEO-REPORT).
    timeZone: timeZone || null,
    rankings,
    movers,
    audit: auditS,
    links: linksS,
    ai: aiS,
    changes: changeSentences({ rankings, movers, audit: auditS, links: linksS, ai: aiS, keywordsAdded: Number(keywordsAdded) || 0 }),
  };
}

export default { buildSeoReport, periodFor, periodWords, nextDueAfter, firstDueOn, REPORT_WORDS, REPORT_MODEL_VERSION };
