// test/ida-voice-calibration-1210.test.mjs — IDA voice phase 2 in ARION (10 Dec 2026).
//
// Design: reviews/IDA_VOICE_SIMPLE_CALIBRATION_2026-12-10.md (approved by Brandon 10 Dec 2026). LUMEN stores the
// owner's ranking (lumen.voice_calibration, migration 374) with the computed order and weights. ARION READS it:
//   - each draft picks its style from the owner's ranking by weight (social pieces the social order, blog posts the
//     blog order), in the user turn, never the cached prefix; a piece written as the owner from their own past pieces
//     takes no style;
//   - redo notes and skipped topics go on the avoid side of the voice block;
//   - the look order is a preference for the visual brief and for the picture makers (featured image, background).
// No network, no database.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildSystemPrefix, buildUserTurn, draftContentUnit, draftStyleOf } from '../lib/contentAgent/drafting.js';
import { RunCostBreaker } from '../lib/contentAgent/costBreaker.js';
import { profileOf, loadLayers, readCalibration } from '../lib/contentPlan/layers.js';
import { buildImagePrompt, pictureLookOf, PICTURE_LOOKS } from '../lib/contentPlan/featuredImage.js';
import { backgroundPrompt } from '../lib/socialPlan/background.js';
import { calibrationOf, pickStyle, visualPreferenceLine, voiceProfileOf } from '../lib/voice/voiceBlock.js';
import { MODELS } from '../lib/contentAgent/config.js';

const T = 'b2222222-2222-4222-8222-222222222222';
const brief = (fields) => ({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { set: true, value: v }])), borrowed: { businessName: 'Your Business' } });

/** The state LUMEN stores, as its route computes it (calibration.resultOf): social A first, blog C first, looks. */
const card = (key, name, what, place, weight, n = 2, extra = {}) => ({ key, name, what, avg: place, n, redos: 0, place, tie: false, close: false, low: false, weight, ...extra });
const STATE = {
  v: 1, runId: 'run-1', step: 'done', businessType: 'service', blogOff: false,
  interview: { across: ['steady', 'plain-spoken'], avoid: ['act now'], person: 'we', bring: [{ label: '', text: 'We photograph every roof before we quote', social: true }, { label: '', text: 'Licensed and insured', social: false }], who: 'Homeowners who found a stain', ask: 'none', sample: '', unsure: {} },
  rounds: {},
  result: {
    social: { saved: 2, any: true, order: [
      card('A', 'From the job', 'One real job: what we found and what we did.', 1, 40),
      card('B', 'Straight answer', 'One question customers ask, answered first.', 2, 25),
      card('C', 'How we call it', 'The reasoning behind a decision.', 3, 15),
      card('D', 'One thing to check', 'One small step the reader can do.', 4, 12),
      card('E', 'Years in', 'A pattern from years of work.', 5, 8),
    ] },
    blog: { saved: 1, any: true, order: [
      card('C', 'How we call it', 'The reasoning behind a decision.', 1, 40, 1),
      card('A', 'From the job', 'One real job: what we found and what we did.', 2, 25, 1),
      card('B', 'Straight answer', 'One question customers ask, answered first.', 3, 15, 1),
      card('D', 'One thing to check', 'One small step the reader can do.', 4, 12, 1),
      card('E', 'Years in', 'A pattern from years of work.', 5, 8, 1),
    ] },
    socialVisual: { saved: 5, any: true, order: [
      card('D', 'Branded tip', 'Clear type on your brand colour, one simple icon.', 1, 40, 5),
      card('B', 'Person at work', 'You or your team doing the work.', 2, 25, 5),
      card('A', 'Real job or finished result', 'The work itself: the job, the fix, the finished result.', 3, 15, 5),
      card('C', 'Before and after', 'The same spot, before and after.', 4, 12, 5),
      card('E', 'Simple explainer', 'A small diagram, checklist or chart.', 5, 8, 5),
    ] },
    blogVisual: null,
    avoidNotes: ['style "Straight answer" (social): Too pushy; softer'],
    skippedTopics: ['Flashing (would post instead about: gutters)'],
    provisionalVisuals: true,
  },
};

const LAYERS = {
  profile: { ...profileOf(brief({ description: 'Roofing repairs and replacements.', brandVoice: 'Steady and plain.' })), businessName: 'Your Business' },
  voiceRow: null,
  calibration: JSON.stringify(STATE),
  knowledge: { playbookMd: '', learningsMd: '' },
};

test('the ARION voiceBlock is the declared copy of LUMEN\'s (same body)', () => {
  const lumen = 'C:/dev/iadm/voice-lumen/src/lib/voice/voiceBlock.js';
  if (!fs.existsSync(lumen)) return;
  const body = (t) => t.replace(/\r\n/g, '\n').slice(t.replace(/\r\n/g, '\n').indexOf('const ASK_FOR_WORK')).replace('module.exports = {', 'export {');
  assert.equal(body(fs.readFileSync('lib/voice/voiceBlock.js', 'utf8')), body(fs.readFileSync(lumen, 'utf8')));
});

test('each draft picks its style by the owner\'s weights: social order for social, blog order for blog, in the user turn', () => {
  assert.equal(draftStyleOf(LAYERS, 'social_post', { random: () => 0 }).name, 'From the job');
  assert.equal(draftStyleOf(LAYERS, 'social_reel', { random: () => 0.99 }).name, 'Years in');
  assert.equal(draftStyleOf(LAYERS, 'blog_post', { random: () => 0 }).name, 'How we call it', 'the blog ranking');
  assert.equal(draftStyleOf({ ...LAYERS, voiceExamples: [{ text: 'my own Take' }] }, 'blog_post'), null, 'written as the owner from their own pieces: no style');
  assert.equal(draftStyleOf({ ...LAYERS, calibration: null }, 'social_post'), null, 'no ranking: no style');
  const turn = buildUserTurn({ topic: { keyword: 'ceiling stains' }, voiceStyle: draftStyleOf(LAYERS, 'social_post', { random: () => 0 }) });
  assert.match(turn, /4\. THE CHOSEN STYLE FOR THIS DRAFT[^\n]*\nFrom the job: One real job/);
});

test('the cached prefix stays stable: no style in it; the avoid side and the looks are in it', () => {
  const a = buildSystemPrefix({ contentType: 'social_post', layers: LAYERS });
  const b = buildSystemPrefix({ contentType: 'social_post', layers: LAYERS });
  assert.equal(a, b, 'the same every call');
  assert.doesNotMatch(a, /THE CHOSEN STYLE FOR THIS DRAFT/);
  assert.match(a, /sent these back; avoid what they describe: style "Straight answer" \(social\): Too pushy; softer/);
  assert.match(a, /would not post about[^\n]*Flashing/);
  assert.match(a, /For the visual brief: the owner's preferred looks, most liked first \(a preference, not a rule[^\n]*1 Branded tip/);
  assert.match(a, /For cover_image_prompt: the owner's preferred looks/);
  assert.match(a, /How this business asks for work: NOT AT ALL/, 'the interview\'s "No ask" when the Brief has none');
  assert.match(a, /talks about itself as "we"/);
  assert.match(a, /NOT for social posts \(blog and email only\): Licensed and insured/);
  const blog = buildSystemPrefix({ contentType: 'blog_post', layers: LAYERS });
  assert.match(blog, /For cover_image_prompt: the owner's preferred looks[^\n]*1 Branded tip/, 'no blog images ranked: the social looks');
});

test('a draft carries its one style across a retry, and the model sees it', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(Math, 'random', () => 0);
  const seen = [];
  const post = { title: 'Stains', body_markdown: 'One cracked boot.\nNot a new roof.', meta_description: 'x', url_slug: 'stains', cover_image_prompt: 'A roof.', confidence_note: '', questions_for_owner: [], publish_at_local: '', owner_review: false, website_category: '', website_tags: [], caption_facebook: '', caption_instagram: '', caption_linkedin: '', first_comment: '' };
  const pool = { request() { const r = { input() { return r; }, async query(q) { if (/SUM\(cost_usd\)/i.test(q)) return { recordset: [{ spent: 0 }] }; if (/action_pricing/i.test(q)) return { recordset: [{ credits_per_call: 0, outlier_cap_usd: 100, is_active: true }] }; return { recordset: [] }; }, async execute() { return { recordset: [{ balance: 1000, plan_credits: 1000, carry_credits: 0 }] }; } }; return r; } };
  await draftContentUnit({
    pool, tenantId: T, topic: { keyword: 'ceiling stains' }, breaker: new RunCostBreaker({ maxUsdPerRun: 5 }), contentType: 'social_post', layers: LAYERS,
    callImpl: async ({ userTurn, model }) => {
      if (model === MODELS.SCAN) return { inputTokens: 1, outputTokens: 1, imageCount: 0, data: { text: JSON.stringify({ pass: true, reasons: [] }) } };
      seen.push(userTurn);
      return { inputTokens: 1, outputTokens: 1, imageCount: 0, data: { text: JSON.stringify(post) } };
    },
  });
  assert.ok(seen.length >= 1);
  assert.match(seen[0], /THE CHOSEN STYLE FOR THIS DRAFT[^\n]*\nFrom the job/);
});

test('the picture makers get the best-ranked look a picture can be, as a preference only', () => {
  assert.deepEqual(PICTURE_LOOKS, ['Real job or finished result', 'Person at work', 'Abstract tech']);
  const look = pictureLookOf(LAYERS.calibration, 'social');
  assert.equal(look.name, 'Person at work', 'Branded tip is drawn from words, never generated: the next one down');
  const p = buildImagePrompt({ coverPrompt: 'A roofer checking a vent boot.', title: 'Stains', look });
  assert.match(p, /The owner's preferred look, as a preference only \(the subject above comes first\): Person at work, You or your team doing the work\./);
  assert.ok(p.indexOf('A roofer checking') < p.indexOf('preferred look'), 'the subject comes first');
  assert.equal(pictureLookOf(null, 'blog'), null);
  assert.doesNotMatch(buildImagePrompt({ coverPrompt: 'x', title: 'y' }), /preferred look/, 'no ranking: unchanged');
  assert.match(backgroundPrompt({ idea: 'A tidy roof', look }), /The owner's preferred look, as a preference only \(the subject comes first\): Person at work\./);
});

test('loadLayers reads the calibration on its own read; a database without the table still reads the rest', async (t) => {
  const layers = await loadLayers({
    pool: null, tenantId: T, roleKey: 'arion.social', brief: brief({}),
    deps: { knowledgeFor: async () => ({ ok: false }), readMemory: async () => [], timeZoneFor: async () => 'America/Chicago', readVoiceRow: async () => null, readCalibration: async () => JSON.stringify(STATE) },
  });
  assert.equal(calibrationOf(layers.calibration).social[0].name, 'From the job');
  const noTable = { request() { const r = { input() { return r; }, async query() { throw new Error("Invalid object name 'lumen.voice_calibration'."); } }; return r; } };
  const warn = t.mock.method(console, 'warn', () => {});
  assert.equal(await readCalibration(noTable, T), null);
  assert.equal(warn.mock.callCount(), 0, 'a missing table (before migration 374) is quiet');
});

test('the voice profile from the calibration alone', () => {
  const p = voiceProfileOf({ calibration: STATE });
  assert.equal(pickStyle(p, 'social', { random: () => 0.5 }).key, 'B', '0.5 x 100 = 50: past A\'s 40, inside B\'s 25');
  assert.match(visualPreferenceLine(p, 'social'), /1 Branded tip \(Clear type on your brand colour, one simple icon\.\); 2 Person at work/);
  assert.match(visualPreferenceLine(p, 'social'), /Sleek modern infographic style[^\n]*Never clip art/, 'Brandon 10 Dec 2026: sleek modern infographic style');
});
