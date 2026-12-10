// test/ida-voice-calibration-1210.test.mjs — IDA voice phase 2 in ARION (10 Dec 2026).
//
// Design: reviews/IDA_VOICE_SIMPLE_CALIBRATION_2026-12-10.md (approved by Brandon 10 Dec 2026). LUMEN stores the
// owner's ranking (lumen.voice_calibration, migration 374) with the computed order and weights. ARION READS it:
//   - each draft picks its style from the owner's ranking by weight (social pieces the social order, blog posts the
//     blog order), in the user turn, never the cached prefix; a piece written as the owner from their own past pieces
//     takes no style;
//   - redo notes and skipped topics go on the avoid side of the voice block;
//   - the look order is a preference for the visual brief and for the picture makers (featured image, background).
// After IA's own visual round (Brandon 10 Dec 2026: "I don't really want to get pigeon holed into a style"): the looks
// are two orders (picture type, design); each draft picks its style, picture type and design by weight, a share tries
// one outside the top two ("Trying something new", kept beside the draft, ARION migration 187), and the owner's
// approve / edit / send back moves the weights (lumen.voice_calibration.learned_json, LUMEN migration 376).
// No network, no database.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildSystemPrefix, buildUserTurn, draftContentUnit, draftStyleOf, draftLookOf } from '../lib/contentAgent/drafting.js';
import { pickOf, tryingNewWords, learnedFromDecision, recordVoicePick, learnFromDecision, _resetReady } from '../lib/voice/voicePicks.js';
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
    socialPicture: { saved: 2, any: true, order: [
      card('C', 'Diagram', 'Your points drawn as a small diagram; a chart only from your real numbers.', 1, 40),
      card('D', 'Person at work', 'You or your team doing the work.', 2, 25),
      card('A', 'Your work', 'The job or the finished result: your own photo, else one IDA makes.', 3, 15),
      card('B', 'Abstract', 'A calm generated scene in your colours, no people.', 4, 12),
      card('E', 'Words only', 'No picture: the headline, set large.', 5, 8),
    ] },
    socialDesign: { saved: 2, any: true, order: [
      card('B', 'Light editorial', 'White space, a thin rule and quiet type, like a good magazine.', 1, 40),
      card('E', 'Light infographic', 'Light, the points as numbered tiles; organised and useful.', 2, 25),
      card('A', 'Dark tech grid', 'Dark, a fine grid and one sharp accent colour; technical and calm.', 3, 15),
      card('C', 'Bold poster', 'Your brand colour edge to edge and big type; loud and confident.', 4, 12),
      card('D', 'Full photo, overlay', 'The picture edge to edge under a dark fade, the words at the foot; cinematic.', 5, 8),
    ] },
    blogPicture: null,
    blogDesign: null,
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
  assert.match(a, /For the visual brief: the owner's preferred looks \(a preference, not a rule[^\n]*picture types, most liked first: 1 Diagram[^\n]*designs, most liked first: 1 Light editorial/);
  assert.match(a, /For cover_image_prompt: the owner's preferred looks/);
  assert.match(a, /How this business asks for work: NOT AT ALL/, 'the interview\'s "No ask" when the Brief has none');
  assert.match(a, /talks about itself as "we"/);
  assert.match(a, /NOT for social posts \(blog and email only\): Licensed and insured/);
  const blog = buildSystemPrefix({ contentType: 'blog_post', layers: LAYERS });
  assert.match(blog, /For cover_image_prompt: the owner's preferred looks[^\n]*1 Diagram/, 'no blog images ranked: the social looks');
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
  assert.deepEqual(PICTURE_LOOKS, ['Your work', 'Abstract', 'Abstract tech', 'Person at work', 'Real job or finished result']);
  const look = pictureLookOf(LAYERS.calibration, 'social');
  assert.equal(look.name, 'Person at work', 'a diagram is drawn from words, never generated: the next one down');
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
  const seq = (...v) => { let i = 0; return () => v[Math.min(i++, v.length - 1)]; };
  assert.equal(pickStyle(p, 'social', { random: seq(0.5, 0.7) }).key, 'B', 'no try (0.5 < 0.83); 0.7 x 65 = 45.5: past A\'s 40, inside B\'s 25');
  assert.equal(pickStyle(p, 'social', { random: seq(0.5, 0.7) }).exploring, false);
  assert.match(visualPreferenceLine(p, 'social'), /picture types, most liked first: 1 Diagram \(Your points drawn as a small diagram[^)]*\); 2 Person at work/);
  assert.match(visualPreferenceLine(p, 'social'), /Sleek modern infographic style[^\n]*Never clip art/, 'Brandon 10 Dec 2026: sleek modern infographic style');
});

test('each draft picks a look too (picture type and design), in the user turn; a try is marked and kept beside it', () => {
  const look = draftLookOf(LAYERS, 'social_post', { random: () => 0 });
  assert.equal(look.picture.name, 'Diagram'); assert.equal(look.design.name, 'Light editorial'); assert.equal(look.exploring, false);
  assert.equal(draftLookOf(LAYERS, 'email_campaign'), null, 'no look for words-only pieces');
  const turn = buildUserTurn({ topic: { keyword: 'ceiling stains' }, voiceLook: look });
  assert.match(turn, /THIS DRAFT'S LOOK \(for cover_image_prompt and any visual brief\): this post's look, picked from the owner's ranking[^\n]*design: Light editorial[^\n]*picture: Diagram/);
  const prefix = buildSystemPrefix({ contentType: 'social_post', layers: LAYERS });
  assert.doesNotMatch(prefix, /THIS DRAFT'S LOOK/, 'the cached prefix stays stable');
  // A draw at the top of the range tries something outside the top two.
  const seq = (...v) => { let i = 0; return () => v[Math.min(i++, v.length - 1)]; };
  const tried = draftLookOf(LAYERS, 'social_post', { random: seq(0.99, 0, 0, 0) });
  assert.equal(tried.picture.exploring, true); assert.ok(!['Diagram', 'Person at work'].includes(tried.picture.name));
  const pick = pickOf({ runId: 'run-1', style: draftStyleOf(LAYERS, 'social_post', { random: () => 0 }), look: tried });
  assert.equal(pick.runId, 'run-1'); assert.equal(pick.text.key, 'A'); assert.equal(pick.text.channel, 'social'); assert.equal(pick.exploring, true);
  assert.match(tryingNewWords(pick), /^Trying something new: a Your work picture\. Approve it, edit it or send it back and IDA learns from it\.$/);
  assert.equal(tryingNewWords(pickOf({ runId: 'run-1', style: draftStyleOf(LAYERS, 'social_post', { random: () => 0 }), look })), null, 'a favourite says nothing');
  assert.equal(tryingNewWords(JSON.stringify(pick)), tryingNewWords(pick), 'read from the stored column too');
});

test('the owner\'s decision moves the weights: approve +3, edit +1, send back -3, only on the run the draft came from', () => {
  const pick = { v: 1, runId: 'run-1', text: { channel: 'social', key: 'E', name: 'Years in', exploring: true }, picture: null, design: { channel: 'socialDesign', key: 'C', name: 'Bold poster', exploring: true }, exploring: true };
  let l = learnedFromDecision(null, pick, 'run-1', 'approved');
  assert.deepEqual(l, { runId: 'run-1', social: { E: 3 }, socialDesign: { C: 3 } });
  l = learnedFromDecision(l, pick, 'run-1', 'edited');
  assert.deepEqual([l.social.E, l.socialDesign.C], [4, 4]);
  assert.equal(learnedFromDecision(l, pick, 'run-1', 'rejected').social.E, 1);
  assert.equal(learnedFromDecision(l, pick, 'run-2', 'approved'), null, 'a re-run: the old pick teaches nothing');
  assert.equal(learnedFromDecision(l, null, 'run-1', 'approved'), null);
  // Read back with the calibration, the moves change what is picked.
  for (let i = 0; i < 8; i += 1) l = learnedFromDecision(l, pick, 'run-1', 'approved');
  const layers = { ...LAYERS, calibration: { ...STATE, learnedLive: JSON.stringify(l) } };
  const seq = (...v) => { let i = 0; return () => v[Math.min(i++, v.length - 1)]; };
  const now = draftStyleOf(layers, 'social_post', { random: seq(0, 0.99) });
  assert.deepEqual([now.name, now.exploring], ['Years in', false], 'approved again and again, it moved into the top two (8 + 28 = 36)');
});

/** A pool that answers the column probes and records what was written (no database). */
function fakePool({ cols = true, state = { runId: 'run-1' }, learned = null, pick = null } = {}) {
  const writes = [];
  const req = () => {
    const inputs = {};
    const r = {
      input(k, _t, v) { inputs[k] = v; return r; },
      async query(q) {
        if (/COL_LENGTH/.test(q)) return { recordset: [{ n: cols ? 1 : null }] };
        if (/SELECT voice_pick_json/.test(q)) return { recordset: [{ voice_pick_json: pick ? JSON.stringify(pick) : null }] };
        if (/SELECT state_json, learned_json/.test(q)) return { recordset: [{ state_json: JSON.stringify(state), learned_json: learned ? JSON.stringify(learned) : null }] };
        if (/UPDATE/.test(q)) { writes.push({ q, inputs: { ...inputs } }); return { recordset: [] }; }
        return { recordset: [] };
      },
    };
    return r;
  };
  return { writes, request: req };
}

test('the pick is written beside the draft and learned from on a decision; a database without the columns is a quiet no-op', async (t) => {
  t.mock.method(console, 'warn', () => {});
  _resetReady();
  const pick = { v: 1, runId: 'run-1', text: { channel: 'social', key: 'B', name: 'Straight answer', exploring: false }, picture: null, design: null, exploring: false };
  const p1 = fakePool();
  assert.equal(await recordVoicePick(p1, { tenantId: T, outputId: T, pick }), true);
  assert.match(p1.writes[0].q, /UPDATE arion\.content_agent_output SET voice_pick_json = @p/);
  assert.equal(JSON.parse(p1.writes[0].inputs.p).text.key, 'B');
  const none = fakePool({ cols: false });
  assert.equal(await recordVoicePick(none, { tenantId: T, outputId: T, pick }), false, 'before migration 187: nothing written');
  assert.equal(none.writes.length, 0);
  assert.equal(await learnFromDecision(none, { tenantId: T, outputId: T, outcome: 'approved' }), false);
});
