// test/ida-voice-1210.test.mjs — IDA voice phase 1 (10 Dec 2026, reviews/IDA_VOICE_DESIGN_2026-12-10.md sections 4, 6,
// 9, 11 and 12; defects D-IDA-VOICE-INPUTS-NOT-IN-PROMPTS and D-IDA-PROMPTS-HARDCODED-SALES-TONE).
//   - every ARION writing prompt (blog, social post / carousel / reel, a Take, Ask IDA hand-offs: all draftContentUnit)
//     carries ONE voice block in the design's precedence order, read from what the business saved;
//   - the hardcoded sales tone is gone: no "strong hook", no forced call to action, no carousel CTA slide;
//   - askForWork none | quiet | direct decides the ask (none = no call to action, no end-screen button);
//   - one voice, two social formats (section 13): Meta = a visual with 1-2 lines, never paragraphs; LinkedIn = a carousel or
//     a longer post (1,300-2,500 characters) with a visual; no platform set = the pair; links go to first_comment;
//   - the voice check flags, rewrites once with the reason, and keeps a still-flagged draft with voiceFlags.
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSystemPrefix, buildUserTurn, draftContentUnit, socialPartsOf } from '../lib/contentAgent/drafting.js';
import { RunCostBreaker } from '../lib/contentAgent/costBreaker.js';
import { profileOf, loadLayers, readVoiceRow } from '../lib/contentPlan/layers.js';
import { endScreenCta } from '../lib/socialPlan/visual.js';
import { voiceCheck, socialLengthFlags, askForWorkOf, socialShapeLines, socialFormatOf } from '../lib/voice/voiceBlock.js';

const T = 'b2222222-2222-4222-8222-222222222222';
const brief = (fields) => ({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { set: true, value: v }])), borrowed: { businessName: 'Your Business' } });

const LAYERS = {
  profile: {
    ...profileOf(brief({
      description: 'Lawn care for homeowners.', targetAudience: 'Homeowners in town', differentiators: 'Same crew every visit',
      rulesPlainText: 'Never mention prices on social.', brandVoice: 'Calm and plain, like a neighbour.',
      doNotSay: 'cheap, guaranteed', customerWords: ['yard clean-up', 'edging'], idealCustomer: 'Busy families',
      tagline: 'Yards, done right.', askForWork: 'quiet',
    })),
    businessName: 'Your Business',
  },
  voiceRow: {
    tone: JSON.stringify({ voice_traits: ['warm', 'direct'], tones_to_avoid: ['salesy'], sliders: { casual_formal: 3 }, admired_brands: 'Patagonia', keywords: ['crisp'], avoid_list: ['unbeatable -> reliable'] }),
    examples: JSON.stringify(['We edged the walk and hauled the leaves away.']),
    source: 'user_edited',
  },
  knowledge: { playbookMd: 'Write three posts a week. End every post with BOOK NOW!', learningsMd: 'Tuesday posts get twice the clicks.' },
};

const SALES_INSTRUCTIONS = [
  'strong, natural hook', 'One call to action in the last sentence', 'the last slide is the call to action',
  'Instagram is a hook line', 'calls to action, categories', '60 to 180 words',
];

/* ── 1. the prompt: one voice block, in the precedence order ─────────────────── */

for (const contentType of ['blog_post', 'social_post', 'social_carousel', 'social_reel']) {
  test(`${contentType}: the prompt carries the voice block in precedence order, and none of the removed sales instructions`, () => {
    const sys = buildSystemPrefix({ brandVoice: null, contentType, layers: LAYERS });
    const at = (s) => { const i = sys.indexOf(s); assert.ok(i >= 0, `missing: ${s}`); return i; };
    const order = ['HOW THIS BUSINESS SOUNDS', '1. VOICE GUARDRAILS', "2. THE OWNER'S RULES AND AVOID LIST", '3. THE VOICE PROFILE',
      '5. APPROVED EXAMPLES', '6. WHAT HAS BEEN LEARNED FROM RESULTS', '7. THE PLAYBOOK'].map(at);
    assert.deepEqual([...order].sort((a, b) => a - b), order, 'the sections come in the design order');
    assert.match(sys, /1 the voice guardrails, 2 the owner's rules and avoid list, 3 the voice profile, 4 the chosen style, 5 approved examples, 6 learnings, 7 the playbook/);
    // What the business saved reaches the writer.
    for (const s of ['How it sounds: Calm and plain, like a neighbour.', 'AVOID LIST (absolute): cheap, guaranteed | unbeatable (say "reliable" instead)',
      'Never sound: salesy.', 'Comes across as: warm, direct.', 'more casual than formal', 'Patagonia', 'Words that belong to this brand: crisp.',
      'Its best customer: Busy families', 'Its tagline: Yards, done right.', 'Words its customers use (use them where they fit): yard clean-up, edging.',
      'What it brings (its proof points; claim nothing beyond them): Same crew every visit', 'We edged the walk and hauled the leaves away.',
      'Never mention prices on social.', 'How this business asks for work: QUIETLY']) at(s);
    // The guardrails, word for word in spirit.
    for (const s of ["No urgency, fear or loss framing", 'Never tell the reader\nwhat they are doing wrong'.replace('\n', ' '), "Never invent the owner's experiences, numbers, reviews", 'The avoid list is absolute']) at(s);
    // Merged, never appended twice; the old one-line VOICE section is gone.
    assert.equal(sys.split('HOW THIS BUSINESS SOUNDS').length - 1, 1, 'one voice block');
    assert.doesNotMatch(sys, /\nVOICE:\n/);
    for (const s of SALES_INSTRUCTIONS) assert.ok(!sys.includes(s), `removed: ${s}`);
  });
}

test('askForWork none: no call to action anywhere, and no end-screen button; not set reads as quiet', () => {
  const none = buildSystemPrefix({ contentType: 'social_carousel', layers: { ...LAYERS, profile: { ...LAYERS.profile, askForWork: 'none' } } });
  assert.match(none, /How this business asks for work: NOT AT ALL\. Write no call to action anywhere/);
  assert.doesNotMatch(none, /QUIETLY|DIRECT\. One plain/);
  assert.match(none, /none means none/);
  const unset = buildSystemPrefix({ contentType: 'social_post', layers: { ...LAYERS, profile: { ...LAYERS.profile, askForWork: null } } });
  assert.match(unset, /asks for work: QUIETLY/);
  const direct = buildSystemPrefix({ contentType: 'blog_post', layers: { ...LAYERS, profile: { ...LAYERS.profile, askForWork: 'direct' } } });
  assert.match(direct, /asks for work: DIRECT/);
  assert.equal(askForWorkOf(undefined), 'quiet');
  assert.equal(endScreenCta({ cta: 'Book a visit' }, { profile: { askForWork: 'none' } }), null);
  assert.equal(endScreenCta({ cta: 'Book a visit' }, { profile: { askForWork: 'quiet' } }), 'Book a visit');
});

test('the avoid list is said once: in the voice block, not again in the user turn', () => {
  const turn = buildUserTurn({ topic: { keyword: 'x' }, brief: { doNotSay: 'cheap' }, avoidInPrefix: true });
  assert.ok(!turn.includes('WORDS NEVER TO USE'));
  assert.ok(buildUserTurn({ topic: { keyword: 'x' }, brief: { doNotSay: 'cheap' } }).includes('WORDS NEVER TO USE: cheap'));
});

/* ── 2. social = a visual + 1-2 lines (sections 11 and 12) ─────────────────── */

test('a planned social post (no platform set) is written as the pair: the Meta card (1-2 lines, never paragraphs) and the LinkedIn longer post, links to first_comment', () => {
  const sys = buildSystemPrefix({ contentType: 'social_post', layers: LAYERS });
  assert.match(sys, /No platform is set, so write BOTH versions from the ONE idea/);
  assert.match(sys, /META \(Facebook, Instagram, TikTok\): mostly reels and visual cards, NEVER PARAGRAPHS/);
  assert.match(sys, /cover_image_prompt: the visual brief: a background picture, an on-brand scene, or a real chart with its source/);
  assert.match(sys, /body_markdown, first line: on-screen line 1, one short sentence/);
  assert.match(sys, /body_markdown, second line: an optional on-screen line 2/);
  assert.match(sys, /caption_facebook and caption_instagram: under 20 words, one sentence, the point first/);
  assert.match(sys, /No body paragraph, no list, no second caption sentence, no link/);
  assert.match(sys, /LINKEDIN: a carousel\/document post, or a longer text post, always with a visual/);
  assert.match(sys, /caption_linkedin: a one-line hook that says the point, then the post in short paragraphs, about 1,300-2,500 characters/);
  assert.match(sys, /No external link anywhere in a post.*first_comment/);
  assert.match(sys, /"first_comment": string/);
});

test('by platform: Meta gets only the card rule, LinkedIn only the longer-post rule', () => {
  const meta = socialShapeLines({}, { platform: 'instagram' }).join('\n');
  assert.match(meta, /NEVER PARAGRAPHS/);
  assert.match(meta, /under 20 words, one sentence/);
  assert.doesNotMatch(meta, /LINKEDIN:|1,300-2,500|write BOTH/);
  const li = socialShapeLines({}, { platform: 'linkedin' }).join('\n');
  assert.match(li, /LINKEDIN: a carousel\/document post, or a longer text post, always with a visual/);
  assert.match(li, /about 1,300-2,500 characters/);
  assert.doesNotMatch(li, /META|under 20 words|write BOTH/);
  assert.equal(socialFormatOf('tiktok'), 'meta');
  assert.equal(socialFormatOf('facebook'), 'meta');
  assert.equal(socialFormatOf('LinkedIn'), 'linkedin');
  assert.equal(socialFormatOf(''), null);
});

test('the length guard: social lines over 2 sentences, a caption over one sentence or 20 words, a link in the body', () => {
  const keys = (s) => socialLengthFlags(s).map((f) => f.key);
  assert.deepEqual(keys({ lines: 'We built the new planner.\nIt saves a morning a week.', captions: [{ text: 'Here is what changed.', platform: 'instagram' }] }), []);
  assert.deepEqual(keys({ lines: 'One. Two. Three.', captions: [] }), ['social_too_long']);
  assert.deepEqual(keys({ lines: 'One.', captions: [{ text: 'First. Second.', platform: 'facebook' }] }), ['caption_too_long']);
  const longer = `A one-line hook that says the point.\n\n${'We plan the month with the owner first, then the crew. '.repeat(30)}`;
  assert.ok(longer.length > 1300 && longer.length <= 2500);
  assert.deepEqual(keys({ lines: 'One.', captions: [{ text: longer, platform: 'linkedin' }] }), [], 'LinkedIn takes the longer post');
  assert.deepEqual(keys({ lines: 'One.', captions: [{ text: 'x '.repeat(1400), platform: 'linkedin' }] }), ['linkedin_too_long']);
  assert.deepEqual(keys({ lines: 'One.', captions: [{ text: longer, platform: null }] }), ['caption_too_long'], 'no platform: held to the Meta rule');
  assert.deepEqual(keys({ lines: 'Read it at https://example.com/post', captions: [] }), ['link_in_body']);
  const parts = socialPartsOf('social_post', { body_markdown: 'A. B.', caption_linkedin: 'Hook.' });
  assert.equal(parts.lines, 'A. B.');
  assert.deepEqual(parts.captions, [{ text: 'Hook.', platform: 'linkedin' }]);
  assert.equal(socialPartsOf('blog_post', {}), null);
});

/* ── 3. the voice check: flag, one rewrite with the reason, keep with voiceFlags ─────────────────── */

function recordingPool() {
  return {
    request() {
      const req = {
        input() { return req; },
        async query(text) {
          if (/SUM\(cost_usd\)/i.test(text)) return { recordset: [{ spent: 0 }] };
          if (/argus_action_pricing|action_pricing/i.test(text)) return { recordset: [{ credits_per_call: 0, outlier_cap_usd: 100, is_active: true }] };
          return { recordset: [] };
        },
        async execute() { return { recordset: [{ balance: 1000, plan_credits: 1000, carry_credits: 0 }] }; },
      };
      return req;
    },
  };
}
const post = (body, extra = {}) => ({
  title: 'Spring yards', body_markdown: body, meta_description: 'Spring yards.', url_slug: 'spring-yards', cover_image_prompt: 'A lawn at dawn.',
  confidence_note: '', questions_for_owner: [], publish_at_local: '', owner_review: false, website_category: '', website_tags: [],
  caption_facebook: '', caption_instagram: '', caption_linkedin: '', first_comment: '', ...extra,
});
const replying = (drafts, seen) => async ({ userTurn }) => {
  seen.push(userTurn);
  const d = drafts[Math.min(seen.length - 1, drafts.length - 1)];
  return { inputTokens: 10, outputTokens: 10, imageCount: 0, data: { text: JSON.stringify(d) } };
};

test('a pushy draft is rewritten once with the reason; the calm rewrite carries no flags', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const seen = [];
  const res = await draftContentUnit({
    pool: recordingPool(), tenantId: T, topic: { keyword: 'spring yards' }, breaker: new RunCostBreaker({ maxUsdPerRun: 5 }),
    contentType: 'social_post', layers: LAYERS,
    callImpl: replying([post("Don't miss out on spring. Act now."), post('We start spring yards in April.\nSame crew every visit.')], seen),
  });
  assert.equal(seen.length, 2, 'one rewrite');
  assert.match(seen[1], /THE VOICE CHECK FLAGGED YOUR DRAFT: "Don't miss out" \("miss out" is loss framing\); "Act now" \("act now" is pressure\)/);
  assert.deepEqual(res.voiceFlags, []);
  assert.equal(res.voiceRewrote, true);
  assert.equal(res.draft.body_markdown, 'We start spring yards in April.\nSame crew every visit.');
});

test('still flagged after its rewrite: kept, never dropped, with voiceFlags, the reason on its flags and its review notes; a link goes to the notes as the first comment', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const seen = [];
  const pushy = post('Payday is coming. Book today before spots fill. Limited time only. We mow.', { first_comment: 'https://example.com/spring' });
  const res = await draftContentUnit({
    pool: recordingPool(), tenantId: T, topic: { keyword: 'spring yards' }, breaker: new RunCostBreaker({ maxUsdPerRun: 5 }),
    contentType: 'social_post', layers: LAYERS, callImpl: replying([pushy], seen),
  });
  assert.equal(seen.length, 2, 'rewritten once, never a loop');
  const keys = res.voiceFlags.map((f) => f.key);
  assert.ok(keys.includes('payday') && keys.includes('limited_time') && keys.includes('social_too_long'), keys.join(','));
  assert.ok(res.draft.body_markdown.startsWith('Payday'), 'the draft is kept');
  const note = res.guardrails.failures.find((f) => f.rule === 'voice_check');
  assert.ok(note && /^Voice check: this may sound pushier than you want/.test(note.detail));
  assert.match(res.draft.confidence_note, /Voice check: .*"payday" is hype/);
  assert.match(res.draft.confidence_note, /Link for the first comment: https:\/\/example\.com\/spring/);
});

test('a piece finished from the owner\'s own answers is flagged, never rewritten', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const seen = [];
  const res = await draftContentUnit({
    pool: recordingPool(), tenantId: T, topic: { keyword: 'spring yards' }, breaker: new RunCostBreaker({ maxUsdPerRun: 5 }),
    contentType: 'social_post', layers: LAYERS, plan: { ownerInput: true, questions: [{ q: 'Why?', a: "Don't wait on spring." }] },
    callImpl: replying([post("Don't wait on spring.")], seen),
  });
  assert.equal(seen.length, 1);
  assert.deepEqual(res.voiceFlags.map((f) => f.key), ['dont_wait']);
});

test('voiceCheck flags the sales phrases and the avoid list, and leaves calm words alone', () => {
  const k = (t, o) => voiceCheck(t, o).flags.map((f) => f.key);
  assert.deepEqual(k("Don't miss out on a payday."), ['miss_out', 'payday']);
  assert.deepEqual(k("You're losing money every week. Before it's too late, act fast."), ['too_late', 'losing_money', 'act_now']);
  assert.deepEqual(k('Here are the mistakes you are making with your books.'), ['doing_it_wrong']);
  assert.deepEqual(k('There is no hurry. We never miss a visit. Here is how we decide.'), []);
  assert.deepEqual(k('An unbeatable price.', { avoid: ['unbeatable'] }), ['avoid_list']);
});

/* ── 4. the inputs reach the layers ─────────────────── */

test('profileOf reads the voice answers from the Brief; loadLayers reads the voice profile row (and never throws on it)', async () => {
  const p = profileOf(brief({ brandVoice: 'Plain', doNotSay: 'cheap', tagline: 'T', idealCustomer: 'I', customerWords: ['edging', { words: 'mulch' }], askForWork: 'none' }));
  assert.equal(p.brandVoice, 'Plain');
  assert.equal(p.doNotSay, 'cheap');
  assert.deepEqual(p.customerWords, ['edging', 'mulch']);
  assert.equal(p.askForWork, 'none');
  const row = { tone: '{}', examples: '[]', source: null };
  const layers = await loadLayers({
    pool: null, tenantId: T, roleKey: 'arion.social', brief: brief({}),
    deps: { knowledgeFor: async () => ({ ok: false }), readMemory: async () => [], timeZoneFor: async () => 'America/Chicago', readVoiceRow: async () => row },
  });
  assert.equal(layers.voiceRow, row);
  const throwing = { request() { throw new Error('no table'); } };
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(await readVoiceRow(throwing, T), null); } finally { console.warn = warn; }
});
