// lib/contentPlan/layers.js — what a role reads before it works
// (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING section 2: the five layers).
//
//   1. business profile  the saved Brief (platform-api, lib/team/brief.js):
//                        description, audience, differentiators, the owner's
//                        rules in their own words, the time zone
//   2. brand             the voice and the words never to use: the Brief's
//                        brandVoice, doNotSay, customerWords, idealCustomer,
//                        tagline, askForWork, and LUMEN's lumen.brand_voice_profile
//                        (Brand direction + My Brand > Voice: traits, tones to
//                        avoid, sliders, admired brands, Voice Examples, Brand
//                        Keywords, Avoid List) as `voiceRow` (IDA voice phase 1,
//                        10 Dec 2026; lib/voice/voiceBlock.js builds the block)
//   3. role playbook     platform-api core.agent_document (lib/team/knowledge.js)
//   4. role memory       what this role already wrote (arion.content_agent_output)
//                        and, for the website's posts, what the site already
//                        has (lib/contentPlan/sitePosts.js) -> "ALREADY COVERED"
//   5. role learnings    platform-api core.agent_document, kind 'learnings'
//
// loadLayers NEVER THROWS: every source that could not be read is named in
// `unread` and the caller decides (a planned piece is not written without its
// playbook; the weekly run writes as it did before and says so).
//
// No business's process is written here: these are generic readers. The
// business's own way of working is the playbook text.

import sql from 'mssql';
import { knowledgeFor as defaultKnowledgeFor } from '../team/knowledge.js';
import { readSitePosts as defaultReadSitePosts } from './sitePosts.js';
import { businessTimeZone, isValidTimeZone, DEFAULT_TZ } from '../businessTimeZone.js';
import { briefValue } from '../jobChecks.js';
import { DEDUP_WINDOW_DAYS } from '../contentAgent/config.js';
import { columnReady } from '../voice/voicePicks.js';

/** The content types each role writes. */
export const ROLE_TYPES = Object.freeze({
  'arion.blog': Object.freeze(['blog_post']),
  // social_reel: a reel's words (IDA runs your social media, 16 Nov 2026); Canvas Studio draws it.
  'arion.social': Object.freeze(['social_post', 'social_carousel', 'social_reel']),
});

/** The role that writes a content type. PURE. */
export function roleForType(contentType) {
  return contentType === 'blog_post' ? 'arion.blog' : 'arion.social';
}

export const MAX_WINDOW_DAYS = 730;

/** The "do not repeat" window: the playbook's own number, else the platform default. PURE. */
export function windowDaysOf(settings) {
  const raw = settings && (settings.window_days ?? settings.memory_window_days ?? settings.repeat_window_days);
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return DEDUP_WINDOW_DAYS;
  return Math.min(MAX_WINDOW_DAYS, Math.round(n));
}

const clean = (v, n) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s ? s.slice(0, n) : null;
};

/** The profile fields the drafting reads (saved answers only). PURE. */
export function profileOf(brief) {
  const words = briefValue(brief, 'customerWords');
  return {
    businessName: clean(briefValue(brief, 'businessName'), 200),
    description: clean(briefValue(brief, 'description'), 2000),
    targetAudience: clean(briefValue(brief, 'targetAudience'), 1000),
    differentiators: clean(briefValue(brief, 'differentiators'), 2000),
    rulesPlainText: clean(briefValue(brief, 'rulesPlainText'), 8000),
    // IDA voice phase 1 (10 Dec 2026, D-IDA-VOICE-INPUTS-NOT-IN-PROMPTS): what the business said about its voice.
    brandVoice: clean(briefValue(brief, 'brandVoice'), 500),
    doNotSay: clean(briefValue(brief, 'doNotSay'), 2000),
    tagline: clean(briefValue(brief, 'tagline'), 280),
    idealCustomer: clean(briefValue(brief, 'idealCustomer'), 1000),
    customerWords: Array.isArray(words) ? words.map((w) => clean(typeof w === 'string' ? w : w?.words, 60)).filter(Boolean) : [],
    askForWork: clean(briefValue(brief, 'askForWork'), 10),
  };
}

/**
 * The business's voice profile row in LUMEN (lumen.brand_voice_profile, the same database): Brand direction answers
 * and My Brand > Voice (examples, keywords, avoid list). null when there is none or it cannot be read. Never throws.
 */
export async function readVoiceRow(pool, tenantId) {
  if (!pool || !tenantId) return null;
  try {
    const r = await pool.request().input('t', sql.NVarChar(100), String(tenantId)).query(`
      SELECT TOP 1 COALESCE(tone_attributes_json, tone_attributes) AS tone,
             COALESCE(voice_examples_json, voice_examples) AS examples,
             [source], voice_traits_csv, tones_to_avoid_csv, admired_brands_text, avoid_brand_text,
             slider_casual_formal, slider_affordable_premium, slider_traditional_modern, slider_local_corporate
        FROM lumen.brand_voice_profile
       WHERE TRY_CONVERT(UNIQUEIDENTIFIER, tenant_id) = TRY_CONVERT(UNIQUEIDENTIFIER, @t)
       ORDER BY updated_at DESC`);
    return r?.recordset?.[0] || null;
  } catch (err) {
    console.warn(`[layers] ${tenantId}: voice profile not read: ${err.message}`);
    return null;
  }
}

/**
 * The business's style calibration (lumen.voice_calibration, LUMEN migration 374; IDA voice phase 2, 10 Dec 2026): the
 * owner's ranked text styles and looks, redo notes and skipped topics, as the saved state JSON. Its own read, so a
 * database without the table still reads the rest of the voice. null when there is none. Never throws.
 */
export async function readCalibration(pool, tenantId) {
  if (!pool || !tenantId) return null;
  try {
    // What the owner's approvals and edits taught since (LUMEN migration 376), when the column is there.
    const learned = await columnReady(pool, 'lumen.voice_calibration', 'learned_json');
    const r = await pool.request().input('t', sql.NVarChar(100), String(tenantId)).query(`
      SELECT TOP 1 state_json${learned ? ', learned_json' : ''} FROM lumen.voice_calibration
       WHERE TRY_CONVERT(UNIQUEIDENTIFIER, tenant_id) = TRY_CONVERT(UNIQUEIDENTIFIER, @t) OR tenant_id = @t`);
    const row = r?.recordset?.[0];
    if (!row?.state_json) return null;
    if (!row.learned_json) return row.state_json;
    try { return { ...JSON.parse(row.state_json), learnedLive: row.learned_json }; } catch { return row.state_json; }
  } catch (err) {
    if (!/Invalid object name/i.test(String(err?.message))) console.warn(`[layers] ${tenantId}: calibration not read: ${err.message}`);
    return null;
  }
}

/** The business's clock: the saved profile's time zone, else the platform rule (location, then its address, then the named last resort). */
export async function timeZoneFor(pool, tenantId, brief, { fallback = businessTimeZone } = {}) {
  const saved = briefValue(brief, 'timeZone');
  if (isValidTimeZone(saved)) return saved;
  return fallback(pool, tenantId);
}

/**
 * This role's own drafts inside the window: date, title, keyword, type. A
 * draft the owner said no to is not "covered" (it never went out); everything
 * else is (waiting, approved, out).
 */
export async function readMemory(pool, tenantId, roleKey, windowDays, { excludePlanItemId = null } = {}) {
  const types = ROLE_TYPES[roleKey] || [];
  if (!types.length) return [];
  const req = pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('days', sql.Int, windowDays);
  types.forEach((ct, i) => req.input(`ct${i}`, sql.NVarChar(40), ct));
  const r = await req.query(`
    SELECT TOP (300) created_at, published_at, title, primary_keyword, content_type, review_status${excludePlanItemId ? ', plan_item_id' : ''}
      FROM arion.content_agent_output
     WHERE tenant_id = @t
       AND content_type IN (${types.map((_, i) => `@ct${i}`).join(', ')})
       AND review_status <> 'rejected'
       AND created_at >= DATEADD(DAY, -@days, SYSDATETIMEOFFSET())
     ORDER BY created_at DESC`);
  const skip = excludePlanItemId ? String(excludePlanItemId).toLowerCase() : null;
  return (r.recordset || [])
    .filter((row) => !skip || String(row.plan_item_id || '').toLowerCase() !== skip)
    .map((row) => ({
      date: new Date(row.published_at || row.created_at).toISOString(),
      title: row.title || null,
      keyword: row.primary_keyword || null,
      type: row.content_type,
      source: 'arion',
    }));
}

/** The website's posts inside the window, as covered entries. PURE. */
export function siteCovered(posts, windowDays, now = Date.now()) {
  const since = now - windowDays * 86_400_000;
  return (Array.isArray(posts) ? posts : [])
    .filter((p) => p && p.title && (p.status === 'future' || (Date.parse(p.date || '') || 0) >= since))
    .map((p) => ({
      date: p.date || null,
      title: p.title,
      keyword: null,
      type: p.status === 'future' ? 'website post (scheduled)' : 'website post',
      categories: p.categories || [],
      tags: p.tags || [],
      url: p.url || null,
      source: 'website',
    }));
}

const WORD = /[a-z0-9]+/g;
const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'with', 'your', 'you', 'how', 'what', 'why', 'is', 'are', 'it', 'at', 'by', 'from', 'do', 'does', 'can']);
const words = (s) => new Set((String(s || '').toLowerCase().match(WORD) || []).filter((w) => w.length > 2 && !STOP.has(w)));

/**
 * The website's own posts a draft may link to: real addresses only, the ones
 * that share words with the keyword first, then the newest. PURE.
 */
export function linkCandidates(posts, keyword, max = 15) {
  const want = words(keyword);
  return (Array.isArray(posts) ? posts : [])
    .filter((p) => p && p.title && /^https?:\/\//i.test(String(p.url || '')))
    .map((p, i) => {
      const have = words(`${p.title} ${(p.categories || []).join(' ')} ${(p.tags || []).join(' ')}`);
      let score = 0;
      for (const w of want) if (have.has(w)) score += 1;
      return { title: p.title, url: p.url, score, i };
    })
    .sort((a, b) => (b.score - a.score) || (a.i - b.i))
    .slice(0, max)
    .map(({ title, url }) => ({ title, url }));
}

/**
 * Read every layer for one role. Never throws.
 * @returns {Promise<{ knowledge, profile, voiceRow, calibration, windowDays, covered, sitePosts, timeZone, unread: string[] }>}
 */
export async function loadLayers({ pool, tenantId, roleKey, brief = null, excludePlanItemId = null, deps = {} }) {
  const knowledgeFor = deps.knowledgeFor || defaultKnowledgeFor;
  const readSitePosts = deps.readSitePosts || defaultReadSitePosts;
  const memoryOf = deps.readMemory || readMemory;
  const tzOf = deps.timeZoneFor || timeZoneFor;
  const voiceRowOf = deps.readVoiceRow || readVoiceRow;
  const calibrationOf = deps.readCalibration || readCalibration;
  const unread = [];

  let knowledge = { ok: false, playbookMd: null, playbookSettings: {}, learningsMd: null, version: null };
  try {
    const k = await knowledgeFor(tenantId, roleKey);
    if (k?.ok) {
      knowledge = {
        ok: true,
        playbookMd: k.knowledge.playbook_md,
        playbookSettings: k.knowledge.playbook_settings || {},
        learningsMd: k.knowledge.learnings_md,
        version: k.knowledge.version,
      };
    } else unread.push('knowledge');
  } catch (err) {
    console.warn(`[layers] ${tenantId} ${roleKey}: knowledge read threw: ${err.message}`);
    unread.push('knowledge');
  }

  const windowDays = windowDaysOf(knowledge.playbookSettings);
  const profile = profileOf(brief);

  let memory = [];
  try { memory = await memoryOf(pool, tenantId, roleKey, windowDays, { excludePlanItemId }); } catch (err) {
    console.warn(`[layers] ${tenantId} ${roleKey}: memory read failed: ${err.message}`);
    unread.push('memory');
  }

  // The website's own posts are the blog's memory too (and its link list).
  let sitePosts = [];
  if (roleKey === 'arion.blog') {
    try {
      const s = await readSitePosts(pool, tenantId);
      if (s?.ok) sitePosts = s.posts || [];
      else unread.push('site_posts');
    } catch (err) {
      console.warn(`[layers] ${tenantId}: site posts read threw: ${err.message}`);
      unread.push('site_posts');
    }
  }

  let timeZone = null;
  try { timeZone = await tzOf(pool, tenantId, brief); } catch { timeZone = null; }

  let voiceRow = null;
  try { voiceRow = await voiceRowOf(pool, tenantId); } catch { voiceRow = null; }

  let calibration = null;
  try { calibration = await calibrationOf(pool, tenantId); } catch { calibration = null; }

  const covered = [...memory, ...siteCovered(sitePosts, windowDays)]
    .sort((a, b) => (Date.parse(b.date || '') || 0) - (Date.parse(a.date || '') || 0));

  return { knowledge, profile, voiceRow, calibration, windowDays, covered, sitePosts, timeZone: timeZone || DEFAULT_TZ, unread };
}

export default { ROLE_TYPES, roleForType, windowDaysOf, profileOf, readVoiceRow, readCalibration, timeZoneFor, readMemory, siteCovered, linkCandidates, loadLayers };
