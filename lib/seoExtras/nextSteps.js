// lib/seoExtras/nextSteps.js - SEO > Overview > "What to do next" (the
// replacement read-through, 10 Oct 2026, extra 9): three to five actions in
// plain words, tied to what the business sells and where, each with its
// evidence and the button that does it.
//
// INTELLIGENCE LAYER FIRST. The actions are CHOSEN and RANKED by our own rules
// below, from our own rows only (the map grid, the mention finder, the site
// audit, the rank readings, Search Console, the Business Profile, the content
// gap). A model is used ONLY for wording (arion.seo_wording, metered), at most
// once while the facts stay the same (arion.seo_next_step keyed by a hash of
// the facts), and its words are thrown away if they carry a number the facts
// do not. Without the model the same actions show in our own sentences.
// Starter shows the top 3; every other rung the top 5.

import crypto from 'node:crypto';
import sql from 'mssql';
import { askForWords, firstJson } from './words.js';
import { getBusinessIdentity } from '../businessIdentityClient.js';
import { servicesOf } from './services.js';

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));
const n = (v) => (v === null || v === undefined ? null : Number(v));
const page = (key, query = '') => `/app/services/${key}${query}`;

/** How many actions a rung sees. */
export function stepsFor(rung) {
  return String(rung || '').toLowerCase() === 'starter' ? 3 : 5;
}

/**
 * The candidate actions from the facts. Pure. Each: { id, impact (0-100), title, why, evidence[], link, button }.
 * @param {object} f  the facts (see gatherFacts)
 */
export function candidates(f) {
  const out = [];
  const add = (c) => out.push(c);
  if (f.keywordsTracked === 0) {
    add({ id: 'add_keywords', impact: 95, title: 'Tell us the searches you want to be found for', why: 'Nothing is tracked yet, so nothing can be measured or improved.', evidence: [], link: page('arion_seo_rankings', '?open=add'), button: 'Add keywords' });
  }
  if (f.grid && f.grid.read > 0 && f.grid.top3At / f.grid.read < 0.4) {
    const leader = f.grid.leader;
    add({
      id: `map_pack:${f.grid.keyword}`, impact: 90,
      title: `Get into the map's top 3 for "${f.grid.keyword}"`,
      why: `You are in the top 3 at ${f.grid.top3At} of ${f.grid.read} points on the map.${leader ? ` ${leader.name} is there most often${leader.rating ? `, with ${leader.rating} stars from ${leader.reviews ?? 0} reviews` : ''}.` : ''}`,
      evidence: [`Map grid of ${ymd(f.grid.day)}`], link: page('arion_seo_rankings', '?tab=map-grid'), button: 'Open the map grid',
    });
  }
  if (f.reviewPace && f.reviewPace.theirs !== null && f.reviewPace.ours !== null && f.reviewPace.theirs > f.reviewPace.ours) {
    add({
      id: 'review_pace', impact: 85,
      title: 'Ask more customers for a review',
      why: `You add ${f.reviewPace.ours} review${f.reviewPace.ours === 1 ? '' : 's'} a month; the businesses above you on the map add about ${f.reviewPace.theirs}.`,
      evidence: ['Business Profile', 'Map grid'], link: page('arion_business_reviews'), button: 'Open reviews',
    });
  }
  if (f.mentions.ai_source_skip > 0) {
    add({ id: 'ai_sources', impact: 80, title: 'Get named on the pages AI answers trust', why: `${f.mentions.ai_source_skip} page${f.mentions.ai_source_skip === 1 ? '' : 's'} that ChatGPT, Gemini or Google's AI cite for your searches ${f.mentions.ai_source_skip === 1 ? 'does' : 'do'} not name you.`, evidence: ['AI Search', 'Mention finder'], link: page('arion_seo_links_mentions', '?tab=mentions'), button: 'See the pages' });
  }
  if (f.mentions.named_not_linked > 0) {
    add({ id: 'ask_links', impact: 70, title: 'Ask for the links you have earned', why: `${f.mentions.named_not_linked} website${f.mentions.named_not_linked === 1 ? ' names' : 's name'} your business without linking to you. A short email usually fixes it.`, evidence: ['Mention finder'], link: page('arion_seo_links_mentions', '?tab=mentions'), button: 'Ask for the links' });
  }
  if (f.mentions.wrong_details > 0) {
    add({ id: 'wrong_details', impact: 75, title: 'Correct your phone number around the web', why: `${f.mentions.wrong_details === 1 ? '1 page that links to you prints' : `${f.mentions.wrong_details} pages that link to you print`} another number. Google compares these details.`, evidence: ['Mention finder'], link: page('arion_seo_links_mentions', '?tab=mentions'), button: 'See the pages' });
  }
  if (f.audit && f.audit.topError) {
    const e = f.audit.topError;
    add({ id: `audit:${e.key}`, impact: 78, title: `Fix "${e.name}" on your website`, why: `${e.pages} page${e.pages === 1 ? '' : 's'} ${e.pages === 1 ? 'has' : 'have'} it. ${e.fixable ? 'Many can be fixed from Site Audit with one click.' : e.fix}`, evidence: [`Site audit of ${ymd(f.audit.day)}`], link: page('arion_seo_site_audit', '?tab=issues'), button: e.fixable ? 'Fix it' : 'See how' });
  }
  if (f.striking) {
    add({ id: `striking:${f.striking.query}`, impact: 72, title: `Move "${f.striking.query}" onto page one`, why: `Google shows you at about place ${Math.round(f.striking.position)} for it, seen ${f.striking.impressions} times last month. A better page for this search is the shortest way up.`, evidence: ['Search Console'], link: page('arion_seo_rankings'), button: 'See rankings' });
  }
  if (f.contentGap) {
    add({ id: `gap:${f.contentGap.topic}`, impact: 68, title: `Add a page about "${f.contentGap.topic}"`, why: `You offer it, and ${f.contentGap.competitors} competitor${f.contentGap.competitors === 1 ? ' has' : 's have'} a page for it; you have none.`, evidence: ['Competitor content gap'], link: page('arion_seo_site_audit', '?tab=content-gap'), button: 'See the gap' });
  }
  if (f.oldPage) {
    add({ id: `old_page:${f.oldPage.page}`, impact: 66, title: 'Win back the clicks an old page earned', why: `${f.oldPage.page} earned ${f.oldPage.clicksThen} clicks before; it brought ${f.oldPage.clicksLast3Months} in the last three months.`, evidence: ['Search Console'], link: page('arion_search_performance', '?view=old-pages'), button: 'See old pages' });
  }
  if (f.listingSearch) {
    add({ id: `listing_kw:${f.listingSearch.keyword}`, impact: 60, title: `Track "${f.listingSearch.keyword}"`, why: `People found your Business Profile by searching it ${f.listingSearch.impressions} times last month, and it is not on your keyword list.`, evidence: ['Business Profile'], link: page('arion_seo_rankings', '?open=add'), button: 'Add keyword' });
  }
  if (f.keywordsTracked > 0 && !f.switchedOn) {
    add({ id: 'switch_on', impact: 55, title: 'Switch on rank checks for this website', why: 'Your keywords are listed, but nothing checks where you rank yet.', evidence: [], link: page('arion_seo_rankings'), button: 'Open rankings' });
  }
  return out.sort((a, b) => b.impact - a.impact);
}

/** Every number written in a text. Pure. */
export function numbersIn(text) {
  return (String(text || '').match(/\d+(?:[.,]\d+)?/g) || []).map((x) => x.replace(',', ''));
}

/** Are the model's words safe to show (same ids, no number the facts do not have)? Pure. */
export function wordsAreSafe(steps, worded) {
  if (!Array.isArray(worded) || worded.length !== steps.length) return false;
  for (let i = 0; i < steps.length; i += 1) {
    const w = worded[i];
    if (!w || w.id !== steps[i].id || typeof w.title !== 'string' || typeof w.why !== 'string') return false;
    if (!w.title.trim() || w.title.length > 120 || w.why.length > 400) return false;
    const allowed = new Set(numbersIn(`${steps[i].title} ${steps[i].why}`));
    if (numbersIn(`${w.title} ${w.why}`).some((x) => !allowed.has(x))) return false;
  }
  return true;
}

/** The facts the rules read, from our own rows. Never throws for a missing table. */
export async function gatherFacts(pool, site) {
  const sid = site.site_id;
  const q = async (text, bind = (r) => r) => {
    try { return (await bind(pool.request().input('siteId', sql.UniqueIdentifier, sid)).query(text)).recordset || []; } catch { return []; }
  };
  const f = { keywordsTracked: 0, switchedOn: site.seo_feed_on === true || Number(site.seo_feed_on) === 1, grid: null, reviewPace: null, mentions: {}, audit: null, striking: null, contentGap: null, oldPage: null, listingSearch: null };
  f.keywordsTracked = Number((await q(`SELECT COUNT(*) AS n FROM arion.seo_keyword WHERE site_id = @siteId AND status = N'active'`))[0]?.n || 0);

  // The map grid: the latest done grid of the first keyword that has one.
  const g = await q(`SELECT TOP 1 p.seo_keyword_id, k.keyword, p.checked_for FROM arion.seo_grid_point p JOIN arion.seo_keyword k ON k.seo_keyword_id = p.seo_keyword_id
                      WHERE p.site_id = @siteId AND p.state = N'done' ORDER BY p.checked_for DESC, p.seo_keyword_id`);
  if (g[0]) {
    const pts = await q(`SELECT position, found_json FROM arion.seo_grid_point WHERE site_id = @siteId AND seo_keyword_id = ${Number(g[0].seo_keyword_id)} AND checked_for = '${ymd(g[0].checked_for)}' AND state = N'done'`);
    const leaders = new Map();
    let top3 = 0;
    for (const p of pts) {
      if (p.position !== null && Number(p.position) <= 3) top3 += 1;
      let l = [];
      try { l = JSON.parse(p.found_json || '[]'); } catch { l = []; }
      for (const x of l.filter((y) => y.rank <= 3 && !y.isOwn)) {
        const e = leaders.get(x.name) || { name: x.name, rating: x.rating, reviews: x.reviews, count: 0 };
        e.count += 1; leaders.set(x.name, e);
      }
    }
    const leader = [...leaders.values()].sort((a, b) => b.count - a.count)[0] || null;
    f.grid = { keyword: g[0].keyword, day: g[0].checked_for, read: pts.length, top3At: top3, leader };
    const theirs = [...leaders.values()].slice(0, 3);
    // Review pace needs two grids: theirs is the reviews added between them.
    const prev = await q(`SELECT MAX(checked_for) AS d FROM arion.seo_grid_point WHERE site_id = @siteId AND seo_keyword_id = ${Number(g[0].seo_keyword_id)} AND checked_for < '${ymd(g[0].checked_for)}' AND state = N'done'`);
    if (prev[0]?.d && theirs.length) {
      const before = await q(`SELECT found_json FROM arion.seo_grid_point WHERE site_id = @siteId AND seo_keyword_id = ${Number(g[0].seo_keyword_id)} AND checked_for = '${ymd(prev[0].d)}' AND state = N'done'`);
      const prevReviews = new Map();
      for (const p of before) { let l = []; try { l = JSON.parse(p.found_json || '[]'); } catch { l = []; } for (const x of l) if (x.reviews !== null) prevReviews.set(x.name, x.reviews); }
      const days = Math.max(1, (Date.parse(ymd(g[0].checked_for)) - Date.parse(ymd(prev[0].d))) / 86400000);
      const adds = theirs.filter((t) => prevReviews.has(t.name) && t.reviews !== null).map((t) => (t.reviews - prevReviews.get(t.name)) * 30 / days);
      const own = await q(`SELECT TOP 1 value FROM arion.metric_monthly WHERE site_id = @siteId AND metric_key = N'gbp_review_velocity' AND dimension IS NULL ORDER BY period_month DESC`);
      if (adds.length && own[0]) f.reviewPace = { theirs: Math.round(adds.reduce((s, x) => s + x, 0) / adds.length), ours: Math.round(Number(own[0].value)) };
    }
  }
  for (const r of await q(`SELECT kind, COUNT(*) AS n FROM arion.seo_mention WHERE site_id = @siteId AND status = N'open' GROUP BY kind`)) f.mentions[r.kind] = Number(r.n);
  for (const k of ['ai_source_skip', 'named_not_linked', 'wrong_details', 'wrong_place', 'mention_gap']) f.mentions[k] = f.mentions[k] || 0;

  const a = await q(`SELECT TOP 1 audit_run_id, finished_at, summary_json FROM arion.seo_audit_run WHERE site_id = @siteId AND status = N'finished' ORDER BY finished_at DESC`);
  if (a[0]) {
    // The audit's own issue list (its names and fixes are the audit rules' words).
    let types = [];
    try { types = (JSON.parse(a[0].summary_json || '{}') || {}).issueTypes || []; } catch { types = []; }
    const top = types.filter((t) => t.severity === 'error' && Number(t.pages || t.count) > 0)
      .sort((x, y) => Number(y.pages || y.count) - Number(x.pages || x.count))[0];
    if (top) {
      const { FIXES } = await import('./auditFix.js');
      f.audit = { day: a[0].finished_at, topError: { key: top.key, name: top.name || String(top.key).replace(/_/g, ' '), fix: top.fix || 'See Site Audit for how to fix it.', pages: Number(top.pages || top.count), fixable: !!FIXES[top.key] } };
    }
  }
  const s = await q(`SELECT TOP 1 p.dimension_value AS query, p.value AS position, i.value AS impressions
                       FROM arion.metric_monthly p
                       JOIN arion.metric_monthly i ON i.site_id = p.site_id AND i.period_month = p.period_month AND i.metric_key = N'gsc_query_impressions' AND i.dimension_value = p.dimension_value
                      WHERE p.site_id = @siteId AND p.metric_key = N'gsc_query_position' AND p.value BETWEEN 4 AND 20
                        AND p.period_month = (SELECT MAX(period_month) FROM arion.metric_monthly WHERE site_id = @siteId AND metric_key = N'gsc_query_position')
                      ORDER BY i.value DESC`);
  if (s[0] && Number(s[0].impressions) >= 20) f.striking = { query: s[0].query, position: Number(s[0].position), impressions: Math.round(Number(s[0].impressions)) };
  const cg = await q(`SELECT TOP 1 topic, competitors_json FROM arion.seo_content_gap WHERE site_id = @siteId AND status = N'open' ORDER BY last_seen_at DESC`);
  if (cg[0]) { let c = []; try { c = JSON.parse(cg[0].competitors_json) || []; } catch { c = []; } f.contentGap = { topic: cg[0].topic, competitors: c.length }; }
  const lk = await q(`SELECT TOP 1 m.dimension_value AS keyword, m.value AS impressions FROM arion.metric_monthly m
                       WHERE m.site_id = @siteId AND m.metric_key = N'gbp_search_keyword_impressions'
                         AND m.period_month = (SELECT MAX(period_month) FROM arion.metric_monthly WHERE site_id = @siteId AND metric_key = N'gbp_search_keyword_impressions')
                         AND NOT EXISTS (SELECT 1 FROM arion.seo_keyword k WHERE k.site_id = m.site_id AND k.status = N'active' AND LOWER(k.keyword) = LOWER(m.dimension_value))
                       ORDER BY m.value DESC`);
  if (lk[0] && Number(lk[0].impressions) >= 15) f.listingSearch = { keyword: lk[0].keyword, impressions: Math.round(Number(lk[0].impressions)) };
  return f;
}

/** The facts' fingerprint (only what the chosen steps say). Pure. */
export function factsHash(steps) {
  return crypto.createHash('sha256').update(JSON.stringify(steps.map((s) => [s.id, s.title, s.why]))).digest('hex');
}

/**
 * The actions for a site. { steps, wordedBy, made }.
 * @param {{ site, userId?, words?: boolean, deps? }} args  words false = never ask a model
 */
export async function readNextSteps(pool, { site, userId = null, words = true, deps = {} }) {
  const facts = await (deps.gatherFacts || gatherFacts)(pool, site);
  const steps = candidates(facts).slice(0, stepsFor(site.seo_addon_tier));
  if (!steps.length) return { steps: [], wordedBy: 'rules', note: 'Nothing needs doing right now from what we can see. We look again as new checks come in.' };
  const hash = factsHash(steps);
  try {
    const kept = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).input('hash', sql.Char(64), hash)
      .query(`SELECT steps_json, worded_by, made_at FROM arion.seo_next_step WHERE site_id = @siteId AND facts_hash = @hash`);
    if (kept.recordset?.[0]) {
      const worded = JSON.parse(kept.recordset[0].steps_json);
      return { steps: steps.map((s, i) => ({ ...s, title: worded[i]?.title || s.title, why: worded[i]?.why || s.why })), wordedBy: kept.recordset[0].worded_by, made: kept.recordset[0].made_at };
    }
  } catch { /* no table: our own words */ }
  if (!words) return { steps, wordedBy: 'rules' };
  const id = await (deps.identity || getBusinessIdentity)(site.tenant_id);
  const services = await (deps.servicesOf || servicesOf)(pool, { tenantId: site.tenant_id, siteId: site.site_id }).catch(() => []);
  const ask = await (deps.askForWords || askForWords)({
    pool, tenantId: site.tenant_id, userId, actionType: 'arion.seo_wording', callImpl: deps.callImpl || null,
    meta: { steps: steps.length },
    prompt: {
      system: 'You reword a small local business owner\'s SEO to-do list in plain, warm, direct words, as their own advisor would say it. Keep each item\'s meaning, keep every number exactly, add no number, no fact, no promise and no jargon; never say the business has a page, a service or a plan unless the item says so (never say SERP, backlink, schema, SEO). Title under 70 characters, why under 200. Answer ONLY with JSON: {"steps": [{"id": "...", "title": "...", "why": "..."}]} in the same order.',
      user: JSON.stringify({ business: id && !id.neutral ? id.display_name : null, sells: services.slice(0, 12), steps: steps.map((s) => ({ id: s.id, title: s.title, why: s.why })) }),
      maxTokens: 900,
    },
  });
  const j = ask.ok ? firstJson(ask.text) : null;
  const worded = j && Array.isArray(j.steps) && wordsAreSafe(steps, j.steps) ? j.steps : null;
  const by = worded ? 'model' : 'rules';
  const final = steps.map((s, i) => (worded ? { ...s, title: worded[i].title.trim(), why: worded[i].why.trim() } : s));
  // Kept whichever way it went, so the model is asked at most once while the facts stay the same
  // (a refused spend is not kept: nothing was asked, and it may be allowed tomorrow).
  if (worded || ask.ok) {
    try {
      await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).input('tenantId', sql.UniqueIdentifier, site.tenant_id)
        .input('hash', sql.Char(64), hash).input('json', sql.NVarChar(sql.MAX), JSON.stringify(final.map((s) => ({ id: s.id, title: s.title, why: s.why }))))
        .input('by', sql.NVarChar(10), by)
        .query(`IF NOT EXISTS (SELECT 1 FROM arion.seo_next_step WHERE site_id = @siteId AND facts_hash = @hash)
                  INSERT INTO arion.seo_next_step (site_id, tenant_id, facts_hash, steps_json, worded_by) VALUES (@siteId, @tenantId, @hash, @json, @by)`);
    } catch { /* shown anyway */ }
  }
  return { steps: final, wordedBy: by };
}

export default { stepsFor, candidates, numbersIn, wordsAreSafe, gatherFacts, factsHash, readNextSteps };
