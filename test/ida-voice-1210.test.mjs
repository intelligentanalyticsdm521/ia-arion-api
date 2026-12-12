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
import { MODELS } from '../lib/contentAgent/config.js';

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
    for (const s of ["No urgency, fear or loss framing", 'Never tell the reader\nwhat they are doing wrong'.replace('\n', ' '), 'Claims about the business (what it does, how it works', 'The avoid list is absolute']) at(s);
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
  assert.match(sys, /caption_linkedin: a one-line hook of its own \(not the Meta caption again\) that says the point, then the post in short paragraphs\. It MUST be 1,300-2,500 characters/);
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
  assert.match(li, /It MUST be 1,300-2,500 characters \(about 220-420 words\): a post under 1,300 characters is wrong/);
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
// The fake model: draft calls get the drafts in order; judge calls (the Haiku-class model, round 2) get the judge's
// answers in order (default: a pass) and are counted apart.
const PASS = { pass: true, reasons: [] };
const replying = (drafts, seen, judgeAnswers = [], judged = []) => async ({ systemPrefix, userTurn, model }) => {
  if (model === MODELS.SCAN) {
    judged.push(userTurn);
    const j = judgeAnswers[judged.length - 1] || PASS;
    return { inputTokens: 5, outputTokens: 5, imageCount: 0, data: { text: JSON.stringify(j) } };
  }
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
  assert.ok(note && /^Voice check: this may sound pushier, or claim more, than you want/.test(note.detail));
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

/* ── round 2 (10 Dec 2026 real-output test): wider patterns, the judge, copied text, LinkedIn length ── */

test('round 2: soft deadlines, need framing, guilt and pressure-by-denial are flagged; calm words are not', () => {
  const k = (t) => voiceCheck(t).flags.map((f) => f.key);
  assert.deepEqual(k('Fall cleanup means getting beds ready before the freeze.'), ['soft_deadline']);
  assert.deepEqual(k('Mulch beds before the ground freezes.'), ['soft_deadline']);
  assert.deepEqual(k('{{first name|there}}, your yard needs us'), ['needs_us']);
  assert.deepEqual(k('We miss you, {{first name|there}}'), ['guilt']);
  assert.deepEqual(k('No pressure, just reply if interested.'), ['pressure_denial']);
  assert.deepEqual(k('A free spring yard check, no strings attached.'), ['pressure_denial']);
  assert.deepEqual(k('Book your fall cleanup today.'), ['now_today']);
  assert.deepEqual(k('This week only.'), ['now_today']);
  assert.deepEqual(k('Everything you need for a tidy yard, in one visit. We edge, we clear, we haul.'), []);
});

test('round 2: the social guard flags a seasonal deadline in a caption ("before the freeze")', () => {
  const draft = post('Beds cleared.\nEdges cut.', { caption_facebook: 'Fall cleanup means getting beds ready before the freeze.' });
  const flags = voiceCheck(textOf2(draft), { social: socialPartsOf('social_post', draft) }).flags.map((f) => f.key);
  assert.deepEqual(flags, ['soft_deadline']);
});
const textOf2 = (d) => [d.title, d.body_markdown, d.caption_facebook, d.caption_instagram, d.caption_linkedin].join('\n');

test('round 3: a LinkedIn post under 1,300 characters is flagged too short (the real 1,160); 1,300 and up is not; short when the owner asked is not', () => {
  const keys = (text, o) => socialLengthFlags({ lines: 'One.', captions: [{ text, platform: 'linkedin' }] }, o).map((f) => f.key);
  assert.deepEqual(keys('x'.repeat(896)), ['linkedin_too_short']);
  assert.deepEqual(keys('x'.repeat(1160)), ['linkedin_too_short'], 'the roofer post of round 2');
  assert.deepEqual(keys('x'.repeat(1300)), []);
  assert.deepEqual(keys('x'.repeat(400), { linkedinShortOk: true }), []);
  assert.deepEqual(keys(''), [], 'no LinkedIn version: nothing to measure');
});

test('round 2: the prompt quotes no sample closing line, says examples are not facts, and names where claims come from', () => {
  const sys = buildSystemPrefix({ contentType: 'social_post', layers: LAYERS });
  assert.doesNotMatch(sys, /we're easy to find/i);
  assert.match(sys, /How this business asks for work: QUIETLY\. At most one soft invitation, as a plain closing line written fresh/);
  assert.match(sys, /They are NOT a source of facts: never take a claim, a method, a detail, a season or a phrase from them/);
  assert.match(sys, /Claims about the business \(what it does, how it works, its methods, timing, results, customers, people\) come ONLY from/);
  assert.match(sys, /No pressure by denial: never write "no pressure", "no strings attached" or "no obligation"/);
});

test('round 2: a sentence copied from the instructions or from an approved example is flagged', () => {
  const k = (t, o) => voiceCheck(t, o).flags.map((f) => f.key + ':' + f.phrase);
  assert.deepEqual(k('We are around. It says the business is around if the reader wants it.'), ['copied_instruction:it says the business is around if the reader wants it']);
  assert.deepEqual(k('We edged the walk and hauled the leaves away this week.', { echo: { examples: ['We edged the walk and hauled the leaves away.'] } }),
    ['copied_example:we edged the walk and hauled the leaves away']);
});

test('round 2: patterns pass, the judge fails it (an invented claim): one rewrite with the judge\'s reason, then kept clean', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const seen = []; const judged = [];
  const fail = { pass: false, reasons: [{ kind: 'invented_claim', quote: 'We time our work to the soil', why: 'not in the profile' }] };
  const res = await draftContentUnit({
    pool: recordingPool(), tenantId: T, topic: { keyword: 'spring yards' }, breaker: new RunCostBreaker({ maxUsdPerRun: 5 }),
    contentType: 'social_post', layers: LAYERS, brief: { whatWeSell: ['Mowing', 'Edging'], whereWeWork: ['Town'], approvedOffers: [], approvedProof: [] },
    callImpl: replying([post('We time our work to the soil.\nSame crew.'), post('Same crew every visit.\nEdges cut clean.')], seen, [fail], judged),
  });
  assert.equal(judged.length, 2, 'the first draft, then the final draft (at most 2)');
  assert.match(judged[0], /THE DRAFT:/);
  assert.equal(seen.length, 2, 'one rewrite');
  assert.match(seen[1], /THE VOICE CHECK FLAGGED YOUR DRAFT: "We time our work to the soil" \(not in the profile\)/);
  assert.deepEqual(res.voiceFlags, [], 'the judged quote is gone from the rewrite');
  assert.equal(res.voiceRewrote, true);
  assert.deepEqual(res.voiceJudged, { pass: true, reasons: [] }, 'the verdict on the FINAL draft');
});

test('round 3: the final draft is judged again; a claim still in the rewrite stays flagged (voice_judge); 2 judge calls at most', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const seen = []; const judged = [];
  const fail = { pass: false, reasons: [{ kind: 'invented_claim', quote: 'We time our work to the soil', why: 'not in the profile' }] };
  const same = post('We time our work to the soil.\nSame crew.');
  const res = await draftContentUnit({
    pool: recordingPool(), tenantId: T, topic: { keyword: 'spring yards' }, breaker: new RunCostBreaker({ maxUsdPerRun: 5 }),
    contentType: 'social_post', layers: LAYERS, callImpl: replying([same, same], seen, [fail, fail], judged),
  });
  assert.equal(judged.length, 2);
  assert.equal(seen.length, 2, 'still one rewrite');
  assert.deepEqual(res.voiceFlags.map((f) => `${f.rule}:${f.key}`), ['voice_judge:judge_invented_claim']);
  assert.ok(res.guardrails.failures.some((f) => f.rule === 'voice_check'), 'the reason is on the draft');
});

test('round 2: the judge reads the business\'s own facts and the ask rule; an owner-answer piece is never judged', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const seen = []; const judged = [];
  await draftContentUnit({
    pool: recordingPool(), tenantId: T, topic: { keyword: 'spring yards' }, breaker: new RunCostBreaker({ maxUsdPerRun: 5 }),
    contentType: 'social_post', layers: LAYERS, brief: { whatWeSell: ['Mowing'], whereWeWork: ['Town'], approvedOffers: ['Free edge check'], approvedProof: [] },
    callImpl: async (a) => { if (a.model === MODELS.SCAN) judged.push(a); return replying([post('Same crew.')], seen)(a); },
  });
  assert.equal(judged.length, 1);
  assert.match(judged[0].systemPrefix, /What it brings \(proof points\): Same crew every visit/);
  assert.match(judged[0].systemPrefix, /Services: Mowing/);
  assert.match(judged[0].systemPrefix, /Offers: Free edge check/);
  assert.match(judged[0].systemPrefix, /How this business asks for work: QUIETLY/);
  assert.match(judged[0].systemPrefix, /avoid_list: any of these words or phrases: .*cheap/);
  assert.equal(judged[0].effort, null, 'no effort setting on the small model');
  const owner = []; const ownerJudged = [];
  await draftContentUnit({
    pool: recordingPool(), tenantId: T, topic: { keyword: 'spring yards' }, breaker: new RunCostBreaker({ maxUsdPerRun: 5 }),
    contentType: 'social_post', layers: LAYERS, plan: { ownerInput: true, questions: [{ q: 'Why?', a: 'Same crew.' }] },
    callImpl: replying([post('Same crew.')], owner, [], ownerJudged),
  });
  assert.equal(ownerJudged.length, 0);
});

test('round 3: a pattern flag no longer hides an invented line: the rewrite is judged, and its claim is flagged (the roofer case)', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const seen = []; const judged = [];
  const fail = { pass: false, reasons: [{ kind: 'invented_claim', quote: 'Neighbors have asked us all season', why: 'not in the profile' }] };
  const res = await draftContentUnit({
    pool: recordingPool(), tenantId: T, topic: { keyword: 'spring yards' }, breaker: new RunCostBreaker({ maxUsdPerRun: 5 }),
    contentType: 'social_post', layers: LAYERS,
    callImpl: replying([post('Book before winter.\nSame crew.'), post('Neighbors have asked us all season.\nSame crew.')], seen, [fail], judged),
  });
  assert.equal(seen.length, 2, 'the deadline is rewritten once');
  assert.equal(judged.length, 1, 'the first draft was pattern-flagged, so only the final is judged');
  assert.match(judged[0], /Neighbors have asked us all season/);
  assert.deepEqual(res.voiceFlags.map((f) => `${f.rule}:${f.key}`), ['voice_judge:judge_invented_claim']);
});

test('round 4: the ARION social draft with a LinkedIn caption gets the keep-the-length rewrite; the trade fact passes, the blame fails', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const seen = [];
  const long = `No pressure to decide.\n\n${'The owner climbs every roof. '.repeat(55)}`;
  await draftContentUnit({
    pool: recordingPool(), tenantId: T, topic: { keyword: 'roofs' }, breaker: new RunCostBreaker({ maxUsdPerRun: 5 }),
    contentType: 'social_post', layers: LAYERS,
    callImpl: replying([post('One roof at a time.', { caption_linkedin: long }), post('One roof at a time.', { caption_linkedin: long })], seen),
  });
  assert.equal(seen.length, 2);
  assert.match(seen[1], /The LinkedIn post must stay 1,300-2,500 characters: replace removed sentences with substance from the profile/);
  assert.deepEqual(voiceCheck('Hail damage is not always obvious from the driveway.').flags, []);
  assert.deepEqual(voiceCheck('Most homeowners make the mistake of ignoring their roof.').flags.map((f) => f.key), ['doing_it_wrong']);
});

test('Gate E 12 Dec: a judge or rewrite that fails at the provider never fails a written draft; only no credits stops it', async () => {
  const { withVoiceCheck } = await import('../lib/voice/voiceBlock.js');
  const providerError = () => { const e = new Error('provider'); e.metered = { code: 'provider_error' }; throw e; };
  const kept = await withVoiceCheck({ value: 'We cut lawns.', judge: async () => providerError() });
  assert.equal(kept.value, 'We cut lawns.');
  assert.deepEqual(kept.voiceFlags, []);
  const flagged = await withVoiceCheck({ value: "Don't miss out, act now.", rewrite: async () => providerError(), judge: async () => providerError() });
  assert.equal(flagged.value, "Don't miss out, act now.");
  assert.ok(flagged.voiceFlags.length > 0);
  const noCredits = () => { const e = new Error('credits'); e.metered = { code: 'insufficient_credits' }; throw e; };
  await assert.rejects(withVoiceCheck({ value: 'We cut lawns.', judge: async () => noCredits() }), /credits/);
});

test('Gate E 12 Dec: a blog voice rewrite that drops the keyword is named on the draft (the checks run again on the rewrite)', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const seen = [];
  const first = post("## Spring yards\n\nSpring yards start in April. Don't miss out, act now.", { title: 'Spring yards', meta_description: 'Spring yards in April.' });
  const calm = post('## April work\n\nWe start lawns in April. Same crew every visit.', { title: 'Lawns in April', meta_description: 'Lawns in April.' });
  const res = await draftContentUnit({
    pool: recordingPool(), tenantId: T, topic: { keyword: 'spring yards' }, breaker: new RunCostBreaker({ maxUsdPerRun: 5 }),
    contentType: 'blog_post', layers: LAYERS,
    callImpl: replying([first, calm], seen),
  });
  assert.equal(res.voiceRewrote, true);
  assert.equal(res.draft.title, 'Lawns in April');
  const fails = (res.guardrails.failures || []).map((f) => f.rule);
  assert.ok(fails.includes('keyword_placement'), `keyword gap named: ${JSON.stringify(fails)}`);
});

test('Gate E 12 Dec: a carousel with a short LinkedIn caption is not flagged short or rewritten', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const seen = [];
  const res = await draftContentUnit({
    pool: recordingPool(), tenantId: T, topic: { keyword: 'spring yards' }, breaker: new RunCostBreaker({ maxUsdPerRun: 5 }),
    contentType: 'social_carousel', layers: LAYERS,
    callImpl: replying([post('We start spring yards in April.', { caption_linkedin: 'Same crew every visit, start to finish.', slides: [{ heading: 'April', body: 'We start.' }] })], seen),
  });
  assert.equal(seen.length, 1, 'no rewrite');
  assert.ok(!res.voiceFlags.some((f) => f.key === 'linkedin_too_short'), JSON.stringify(res.voiceFlags));
});

test('Gate E 12 Dec: withoutDashes keeps a spaced range as "to"; a dash between words is still a comma', async () => {
  const { withoutDashes } = await import('../lib/contentAgent/drafting.js');
  assert.equal(withoutDashes('Open Mon - Fri, 8 am - 5 pm'), 'Open Mon to Fri, 8 am to 5 pm');
  assert.equal(withoutDashes('Prices $20 - $40 a visit'), 'Prices $20 to $40 a visit');
  assert.equal(withoutDashes('Monday - Friday'), 'Monday to Friday');
  assert.equal(withoutDashes('We mow - and we edge'), 'We mow, and we edge');
  assert.equal(withoutDashes('3–5 days'), '3-5 days');
});

test('Gate E 12 Dec: the reel end screen reads the IDA interview "not at all" when the Brief has no answer; images use the draft\'s own pick', async () => {
  const cal = { runId: 'r1', interview: { across: [], avoid: [], bring: [], ask: 'none' }, rounds: {} };
  assert.equal(endScreenCta({ cta: 'Book a visit' }, { profile: {}, calibration: cal }), null);
  assert.equal(endScreenCta({ cta: 'Book a visit' }, { profile: { askForWork: 'quiet' }, calibration: cal }), 'Book a visit', 'the Brief answer wins');
  const { draftPictureOf } = await import('../lib/contentPlan/featuredImage.js');
  const { lookArgs } = await import('../lib/socialPlan/visual.js');
  assert.deepEqual(draftPictureOf({ voice_pick_json: JSON.stringify({ picture: { key: 'D', name: 'Person at work', what: 'x', exploring: true } }) }), { key: 'D', name: 'Person at work', what: 'x' });
  assert.equal(draftPictureOf({ voice_pick_json: JSON.stringify({ picture: { key: 'C', name: 'Diagram' } }) }), null, 'a diagram is not a picture');
  assert.equal(draftPictureOf({}), null);
  assert.equal(lookArgs({ name: 'Abstract' }).kind, 'abstract');
  assert.equal(lookArgs({ name: 'Your work' }).kind, undefined);
});
