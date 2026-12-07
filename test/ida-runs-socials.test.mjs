// test/ida-runs-socials.test.mjs - IDA runs your social media, ARION's half
// (approved 16 Nov 2026: MOCKUP_IDA_RUNS_YOUR_SOCIALS_2026-11-16 with all 13 Recommended
// answers; SCOPE_IDA_RUNS_YOUR_SOCIALS_2026-11-16). Every guard here was broken on purpose
// once and seen red (the MUTATION lines say which).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { PLAN_HEADINGS, sectionsOf, aiPicturesAllowed, reelRulesOf, askAbovePercent, cleanScreens, contentTypeForFormat, REEL_DEFAULTS } from '../lib/socialPlan/plan.js';
import { visualRoute, makeSocialVisual, canvasVisualsOn } from '../lib/socialPlan/visual.js';
import { renderJob, renderOnCanvas, RENDER_WORDS, renderPageUrl } from '../lib/socialPlan/canvasRender.js';
import { weekOf, weekWords, inWeek, usageWords, weekCountWords, planNextWeek, overAskAbove, draftView, weekAheadOn } from '../lib/socialPlan/week.js';
import { waitingOf, shareOfMonth } from '../lib/socialPlan/weekStore.js';
import { readSocialPlan, withoutSwitch, setupSystemPrefix } from '../lib/contentPlan/setupRead.js';
import { isWeekAheadRun } from '../lib/roles/contentRoles.js';
import { checkPlan, planSystemPrefix } from '../lib/contentPlan/planner.js';
import { buildSystemPrefix, draftSchema, isSocialType, revisionLines } from '../lib/contentAgent/drafting.js';
import { extrasOf } from '../lib/contentAgent/chatDraft.js';
import { runSocialAction, planSections, socialDoorDeps } from '../lib/socialPlan/argusSocial.js';
import { ROLE_TYPES } from '../lib/contentPlan/layers.js';
import { signVideo, videoPath, signImage, videoSignatureOk } from '../lib/contentPlan/imageLink.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const IA_PLAN = readFileSync(path.join(here, 'fixtures', 'social-plan-ia-acceptance.md'), 'utf8');
const T = '8c9527b9-0000-4000-8000-000000000001';
const TZ = 'America/Chicago';

// ── the plan (scope 4.2) and the IA acceptance plan (scope section 6, question 13) ─────────────

test('ACCEPTANCE (question 13): IA\'s plan from the scope is read under all twelve headings, in order', () => {
  const s = sectionsOf(IA_PLAN);
  assert.deepEqual(PLAN_HEADINGS.filter((h) => s[h]), [...PLAN_HEADINGS]);
  assert.match(s['What social should do'], /Book discovery calls/);
  assert.match(s.Series, /SEO series: get found \(with IDA\).*4 parts, odd weeks/);
  assert.match(s.Series, /CRM series: never lose a lead \(with IDA\).*4 parts, even weeks/);
  assert.match(s.Approvals, /^Ask me first/);
  // The plan never says "free call" (IA says "discovery call").
  assert.doesNotMatch(IA_PLAN, /free call/i);
});

test('ACCEPTANCE: IA\'s reel rules are the owner\'s words over question 6\'s defaults; AI pictures no; no ask-above number', () => {
  const r = reelRulesOf(IA_PLAN);
  assert.equal(r.seconds, 10);
  assert.equal(r.sound, false);
  assert.equal(r.maxScreens, 4);
  assert.equal(r.maxWords, 8);
  assert.equal(r.cta, 'Book a discovery call');
  assert.equal(r.site, 'intelligentanalyticsdm.com');
  assert.equal(aiPicturesAllowed(IA_PLAN), false);
  assert.equal(askAbovePercent(IA_PLAN), null);
});

test('question 6 defaults: 10 s, no sound, 1080 x 1920, up to 4 screens, 8 words or fewer', () => {
  assert.deepEqual({ ...REEL_DEFAULTS }, { seconds: 10, sound: false, width: 1080, height: 1920, maxScreens: 4, maxWords: 8 });
  const r = reelRulesOf('');
  assert.equal(r.seconds, 10); assert.equal(r.cta, null); assert.equal(r.site, null);
});

test('AI pictures only when the plan says yes (question 5); anything else is no', () => {
  assert.equal(aiPicturesAllowed(''), false);
  assert.equal(aiPicturesAllowed('## Pictures\nCanvas Studio templates. AI pictures: no.'), false);
  assert.equal(aiPicturesAllowed('## Pictures\nAI pictures: yes, for the How-to series.'), true);
  assert.equal(aiPicturesAllowed('Some pictures. We like AI.'), false);
});

test('"ask me above ___%" stays empty until the owner types a number (question 10)', () => {
  assert.equal(askAbovePercent('## Approvals\nAsk me first. Ask me before a week would use more than ___ % of this month.'), null);
  assert.equal(askAbovePercent('## Approvals\nAsk me first. Ask me before a week would use more than 3% of this month.'), 3);
  assert.equal(overAskAbove(4, 3), true);
  assert.equal(overAskAbove(2, 3), false);
  assert.equal(overAskAbove(4, null), false);
});

test('screens: at most 3 of words (the 4th is the end screen code draws), each cut to 8 words', () => {
  const s = cleanScreens(['Most small businesses do not need more tools at all today', 'They need the right few.', 'Set up properly.', 'Book a discovery call']);
  assert.equal(s.length, 3);
  assert.equal(s[0].split(' ').length, 8);
  assert.deepEqual(contentTypeForFormat('Reel, 10 s'), 'social_reel');
  assert.deepEqual(contentTypeForFormat('carousel'), 'social_carousel');
  assert.deepEqual(contentTypeForFormat('post'), 'social_post');
});

// ── the reel content type (question 6) ────────────────────────────────────────────────────────

test('social_reel is a social type of the Social Media role; the model writes screens and captions, never the end screen', () => {
  assert.ok(ROLE_TYPES['arion.social'].includes('social_reel'));
  assert.equal(isSocialType('social_reel'), true);
  const prefix = buildSystemPrefix({ brandVoice: 'Direct.', contentType: 'social_reel', layers: null });
  assert.match(prefix, /SHAPE OF A REEL/);
  assert.match(prefix, /"screens": \[string\]/);
  assert.match(prefix, /never write it as a screen/);
  assert.match(prefix, /caption_linkedin/);
  const schema = draftSchema('social_reel');
  assert.ok(schema.properties.screens);
  assert.ok(schema.required.includes('screens'));
  assert.ok(!draftSchema('social_post').properties.screens);
  const x = extrasOf({ screens: ['Your website has one job.', 'Turn a stranger into a phone call.'], caption_linkedin: 'One job.' }, { timeZone: TZ, contentType: 'social_reel' });
  assert.deepEqual(x.screens, ['Your website has one job.', 'Turn a stranger into a phone call.']);
  assert.equal(extrasOf({ screens: ['x'] }, { timeZone: TZ, contentType: 'social_post' }).screens, undefined);
  assert.match(revisionLines({ instruction: 'shorter second screen', current: { title: 't', screens: ['A', 'B'] } }).join('\n'), /SCREEN 2: B/);
});

// ── pictures and reels by code (question 5): THE GUARD ───────────────────────────────────────

test('visual route: switch off is today (AI picture for a post, nothing else); on = Canvas unless the plan says AI pictures yes', () => {
  assert.equal(visualRoute({ contentType: 'social_post', switchOn: false }), 'ai');
  assert.equal(visualRoute({ contentType: 'social_reel', switchOn: false }), 'none');
  assert.equal(visualRoute({ contentType: 'social_carousel', switchOn: false }), 'none');
  assert.equal(visualRoute({ contentType: 'social_post', playbookMd: IA_PLAN, switchOn: true }), 'canvas');
  assert.equal(visualRoute({ contentType: 'social_post', playbookMd: '## Pictures\nAI pictures: yes', switchOn: true }), 'ai');
  // A reel is ALWAYS code, even when the plan allows AI pictures.
  assert.equal(visualRoute({ contentType: 'social_reel', playbookMd: '## Pictures\nAI pictures: yes', switchOn: true }), 'canvas');
  assert.equal(canvasVisualsOn({}), false);
  assert.equal(canvasVisualsOn({ SOCIAL_CANVAS_VISUALS: 'on' }), true);
});

function fakes({ renderOk = true } = {}) {
  const calls = { image: 0, render: [], store: [], record: [], writeImage: 0 };
  return {
    calls,
    deps: {
      makeFeaturedImage: async () => { calls.image += 1; return { ok: true, uri: 'content-agent/x/featured.jpg', alt: 'a' }; },
      render: async (job) => { calls.render.push(job); return renderOk ? { ok: true, buffer: Buffer.from('mp4'), mime: job.kind === 'reel' ? 'video/mp4' : 'image/png' } : { ok: false, code: 'no_browser', words: RENDER_WORDS.noBrowser }; },
      storeAsset: async (a) => { calls.store.push(a); return `content-agent/${a.tenantId}/${a.outputId}/${a.name}`; },
      recordVisual: async (_p, r) => { calls.record.push(r); return true; },
      writeImage: async () => { calls.writeImage += 1; },
      getBrandKit: async () => ({ colours: { primary: '#0C4A60' }, fonts: { heading: 'Manrope', body: 'Inter' } }),
    },
  };
}
const layersOf = (md) => ({ knowledge: { playbookMd: md }, profile: { businessName: 'Intelligent Analytics' } });

test('GUARD: with the switch on and a plan that says AI pictures no, a post never calls the image model (MUTATION: route forced to "ai" -> red)', async () => {
  const f = fakes();
  const out = await makeSocialVisual({ pool: {}, tenantId: T, outputId: 'o1', contentType: 'social_post', draft: { title: 'Real SEO starts with what your customers search.' }, layers: layersOf(IA_PLAN), env: { SOCIAL_CANVAS_VISUALS: 'on' }, deps: f.deps });
  assert.equal(f.calls.image, 0, 'no AI picture');
  assert.equal(out.by, 'canvas');
  assert.equal(f.calls.render[0].kind, 'post');
  assert.equal(f.calls.store[0].contentType, 'image/png');
  assert.equal(f.calls.writeImage, 1);
});

test('GUARD: a reel never calls the image model and is a 10 s MP4 stored with the draft (no IDA usage)', async () => {
  const f = fakes();
  const out = await makeSocialVisual({ pool: {}, tenantId: T, outputId: 'o2', contentType: 'social_reel', draft: { title: 'The right few tools', screens: ['Most small businesses don\'t need more tools.', 'They need the right few.', 'Set up properly.'] }, layers: layersOf(IA_PLAN), env: { SOCIAL_CANVAS_VISUALS: '1' }, deps: f.deps });
  assert.equal(f.calls.image, 0);
  assert.equal(out.ok, true);
  const job = f.calls.render[0];
  assert.equal(job.kind, 'reel'); assert.equal(job.size, 'reel'); assert.equal(job.seconds, 10);
  assert.equal(job.end.cta, 'Book a discovery call'); assert.equal(job.end.site, 'intelligentanalyticsdm.com');
  assert.equal(job.business, 'Intelligent Analytics');
  assert.deepEqual(job.screens, ['Most small businesses don\'t need more tools.', 'They need the right few.', 'Set up properly.']);
  assert.equal(f.calls.store[0].name, 'reel.mp4'); assert.equal(f.calls.store[0].contentType, 'video/mp4');
  assert.equal(f.calls.record[0].by, 'canvas');
});

test('Gate D: with the switch off a planned social post still gets its AI picture, exactly as today', async () => {
  const f = fakes();
  const out = await makeSocialVisual({ pool: {}, tenantId: T, outputId: 'o3', contentType: 'social_post', draft: { title: 'x' }, layers: layersOf(IA_PLAN), env: {}, deps: f.deps });
  assert.equal(f.calls.image, 1);
  assert.equal(f.calls.render.length, 0);
  assert.equal(f.calls.record.length, 0, 'today writes no new columns');
  assert.equal(out.by, 'ai');
});

test('a reel that cannot be made leaves the draft waiting with a plain sentence, never a failed draft', async () => {
  const f = fakes({ renderOk: false });
  const out = await makeSocialVisual({ pool: {}, tenantId: T, outputId: 'o4', contentType: 'social_reel', draft: { title: 't', screens: ['a'] }, layers: layersOf(''), env: { SOCIAL_CANVAS_VISUALS: 'on' }, deps: f.deps });
  assert.equal(out.ok, false);
  assert.equal(f.calls.record[0].note, RENDER_WORDS.noBrowser);
  assert.doesNotMatch(out.words, /credit|tenant|—|–/i);
});

test('the renderer opens the Studio\'s own page and fails in words when there is no browser', async () => {
  assert.equal(renderPageUrl({ SOCIAL_RENDER_PAGE_URL: 'https://app.example.test/render/social.html' }), 'https://app.example.test/render/social.html');
  assert.match(renderPageUrl({ PORTAL_BASE_URL: 'https://app.getida.ai/' }), /^https:\/\/app\.getida\.ai\/render\/social\.html$/);
  const out = await renderOnCanvas(renderJob({ kind: 'reel', screens: ['a'] }), { env: {}, launch: async () => { throw new Error('Executable does not exist'); } });
  assert.deepEqual(out, { ok: false, code: 'no_browser', words: RENDER_WORDS.noBrowser });
  const job = renderJob({ kind: 'post', screens: ['a', '', 'b'], portrait: true });
  assert.equal(job.size, 'portrait'); assert.deepEqual(job.screens, ['a', 'b']);
});

test('a reel has its own signed address; an image signature never opens it', () => {
  const env = { PLATFORM_INTERNAL_TOKEN: 'k', ARION_PUBLIC_BASE_URL: 'https://arion.example.test' };
  const id = '11111111-2222-4333-8444-555555555555';
  assert.match(videoPath(id, true, env), /^https:\/\/arion\.example\.test\/public\/content-image\/11111111-2222-4333-8444-555555555555\/[0-9a-f]{32}\.mp4$/);
  assert.notEqual(signVideo(id, env), signImage(id, env));
  assert.equal(videoSignatureOk(id, signImage(id, env), env), false);
  assert.equal(videoSignatureOk(id, signVideo(id, env), env), true);
});

// ── the plan from the chat (questions 1, 3): the Set up reader, social only, no switch ─────────

test('the chat becomes a Social plan through the Set up reader: social only, the plan\'s headings, never the switch, day or time', async () => {
  let asked = null;
  const out = await readSocialPlan({
    pool: {}, tenantId: T, text: 'Owner: discovery calls. Mostly 10 second reels.',
    deps: {
      briefFor: async () => ({ ok: true, brief: {} }),
      askForJson: async (a) => { asked = a; return { json: { roles: { 'arion.blog': { playbook_md: 'blog' }, 'arion.social': { playbook_md: '## Who it\'s for\nOwners', settings: { mode: 'automatic', run_day: 'mon', run_time: '06:00', posts_per_week: 4, tone_linkedin: 'expert' } } }, understood: ['Discovery calls'], missing: [] } }; },
    },
  });
  assert.match(asked.systemPrefix, /THIS IS A SOCIAL PLAN/);
  for (const h of PLAN_HEADINGS) assert.ok(asked.systemPrefix.includes(h), h);
  assert.deepEqual(Object.keys(out.roles), ['arion.social'], 'the blog playbook is never touched from the social chat');
  // MUTATION: social: false -> mode/run_day/run_time come back -> red.
  assert.deepEqual(out.roles['arion.social'].settings, { posts_per_week: 4, tone_linkedin: 'expert' });
  assert.deepEqual(withoutSwitch({ mode: 'review', enabled: true, run_day: 'tue', post_time: '08:00' }), { post_time: '08:00' });
  assert.doesNotMatch(setupSystemPrefix({ blankFields: [] }), /THIS IS A SOCIAL PLAN/, 'Set up ARION itself is unchanged');
});

// ── a week ahead (question 4) ─────────────────────────────────────────────────────────────────

test('next week is Monday to Sunday on the business\'s clock', () => {
  // Monday 16 Nov 2026, 10:00 in Chicago -> the week of Mon 23 Nov.
  const w = weekOf(new Date('2026-11-16T16:00:00Z'), TZ);
  assert.equal(w.start, '2026-11-23'); assert.equal(w.end, '2026-11-29');
  assert.equal(weekWords(w.start, TZ), 'Week of Mon 23 Nov');
  // Sunday 22 Nov late evening in Chicago is still the week before.
  assert.equal(weekOf(new Date('2026-11-23T04:30:00Z'), TZ).start, '2026-11-23');
  const across = weekOf(new Date('2026-11-25T16:00:00Z'), TZ);
  assert.deepEqual(across.months, ['2026-11', '2026-12']);
  assert.equal(inWeek('2026-11-23T14:00:00Z', w, TZ), true);
  assert.equal(inWeek('2026-11-30T14:00:00Z', w, TZ), false);
});

test('the week-ahead run: switch, weekly, Social Media alone, never a chat ask or a monthly schedule', () => {
  const on = { SOCIAL_WEEK_AHEAD: 'on' };
  const ctx = { job: { on: ['arion.social'] }, vars: {} };
  assert.equal(isWeekAheadRun(ctx, {}), false, 'off by default');
  assert.equal(weekAheadOn({}), false);
  assert.equal(isWeekAheadRun(ctx, on), true);
  assert.equal(isWeekAheadRun({ ...ctx, chat: true }, on), false);
  assert.equal(isWeekAheadRun({ ...ctx, vars: { schedule_repeat: 'monthly_day' } }, on), false);
  assert.equal(isWeekAheadRun({ job: { on: ['arion.blog'] }, vars: {} }, on), false);
  assert.equal(isWeekAheadRun({ job: { on: ['arion.blog', 'arion.social'] }, vars: {} }, on), false);
});

test('planNextWeek writes ONLY next week\'s rows; a business with no Social plan writes as it always has', async () => {
  const written = [];
  const rows = [
    { item_id: 'a', status: 'proposed', planned_at: '2026-11-23T14:00:00Z' },
    { item_id: 'b', status: 'proposed', planned_at: '2026-11-30T14:00:00Z' },
    { item_id: 'c', status: 'drafted', planned_at: '2026-11-25T14:00:00Z' },
    { item_id: 'd', status: 'removed', planned_at: '2026-11-24T14:00:00Z' },
  ];
  const over = {
    now: () => new Date('2026-11-16T16:00:00Z'),
    briefFor: async () => ({ ok: true, brief: {} }), timeZoneFor: async () => TZ,
    listPlan: async (_p, { month }) => (month === '2026-11' ? rows : []),
    proposePlan: async () => { const e = new Error('empty'); e.code = 'empty_plan'; throw e; },
    writeItems: async ({ itemIds }) => { written.push(...itemIds); return { accepted: itemIds, done: Promise.resolve() }; },
  };
  const out = await planNextWeek({ pool: {}, tenantId: T }, over);
  // MUTATION: the inWeek filter removed -> 'b' is written too -> red.
  assert.deepEqual(written, ['a']);
  assert.match(out.nothing, /^Planned 1 post for the week of mon 23 nov/);
  const none = await planNextWeek({ pool: {}, tenantId: T }, { ...over, listPlan: async () => [], proposePlan: async () => { const e = new Error('no'); e.code = 'no_playbook'; throw e; } });
  assert.deepEqual(none, { fallThrough: true, why: 'no_plan' });
});

test('reels in the month plan only with the switch: a row\'s format reel becomes social_reel', () => {
  const raw = [{ date: '2026-12-07', time: '08:00', topic: 'The right few tools', keyword: 'right few tools', format: 'reel', channels: ['instagram'] }];
  const now = Date.parse('2026-11-16T16:00:00Z');
  const off = checkPlan(raw, { roleKey: 'arion.social', month: '2026-12', timeZone: TZ, now });
  // The TLDR style keeps a row's own format; with the infographic style (the default since 7 Dec 2026) every row is one post.
  const on = checkPlan(raw, { roleKey: 'arion.social', month: '2026-12', timeZone: TZ, now, reels: true, style: 'tldr' });
  assert.equal(off.items[0].content_type, 'social_post');
  assert.equal(on.items[0].content_type, 'social_reel');
  assert.match(planSystemPrefix({ roleKey: 'arion.social', layers: null, reels: true, style: 'tldr' }), /"format": "reel"/);
  assert.doesNotMatch(planSystemPrefix({ roleKey: 'arion.social', layers: null }), /"format"/);
});

// ── the week card and usage in plain words (questions 7, 8, 10) ───────────────────────────────

test('usage in plain words: a percent of this month\'s IDA Advanced usage, reels by Canvas Studio with no IDA usage, never units', () => {
  const w = usageWords({ share: 1.2 });
  assert.equal(w, "Writing this week used about 1% of this month's IDA Advanced usage. Reels and pictures made by Canvas Studio count as part of the same IDA job.");
  assert.match(usageWords({ share: 0.4, estimate: true }), /^Writing next week: less than 1%/);
  assert.match(usageWords({ share: null }), /a little/);
  assert.match(usageWords({ share: 1, aiPictureShare: 2 }), /AI pictures: about 2% more\./);
  for (const s of [w, usageWords({ share: null })]) assert.doesNotMatch(s, /credit|unit|\$|tenant/i);
  assert.equal(shareOfMonth(15, 1500), 1);
  assert.equal(shareOfMonth(15, 0), null);
});

test('a draft card: reel screens, captions per network, accounts, the plan\'s time; a post the owner writes is a prompt, never words', () => {
  const v = draftView({ item_id: 'I', output_id: 'O', content_type: 'social_reel', label: 'Straight Talk in 10 Seconds', topic: 'The right few tools', title: 'The right few tools', planned_at: '2026-11-23T14:00:00Z', reel_json: '{"screens":["A","B"]}', captions_json: '{"linkedin":"L"}', channels_json: '["instagram","facebook","linkedin"]', review_status: 'pending' }, TZ);
  assert.equal(v.kind, 'reel'); assert.equal(v.status, 'waiting'); assert.deepEqual(v.screens, ['A', 'B']);
  assert.deepEqual(v.channels, ['instagram', 'facebook', 'linkedin']); assert.equal(v.captions.linkedin, 'L');
  assert.equal(v.when_words, 'Mon 23 Nov, 08:00');
  const yours = draftView({ item_id: 'J', output_id: null, content_type: 'social_post', label: "Brandon's Take", owner_input: 1, status: 'questions', brief: 'One setup step owners skip.' }, TZ);
  assert.equal(yours.yours, true); assert.equal(yours.prompt, 'One setup step owners skip.'); assert.equal(yours.caption, null);
  const tik = draftView({ item_id: 'K', output_id: 'P', content_type: 'social_reel', channels_json: '["tiktok"]', review_status: 'pending' }, TZ);
  assert.equal(tik.tiktok, true);
  assert.equal(weekCountWords([v, { ...v, kind: 'post' }, yours]), '1 reel, 1 post, 1 for you to write');
  assert.deepEqual(waitingOf([v, yours, { ...v, status: 'approved' }]).map((d) => d.output_id), ['o']);
});

// ── Ask IDA's doors (questions 1, 3, 9) ───────────────────────────────────────────────────────

test('social.picture says what it read and what it did NOT read (a Growth plan is never assumed)', async () => {
  const keep = { ...socialDoorDeps };
  Object.assign(socialDoorDeps, {
    getServicesPool: async () => ({ request() { const r = { input() { return r; }, async query() { return { recordset: [{ title: 'About', url: 'https://x.test/about/', description: 'Who we work with' }] }; } }; return r; } }),
    briefFor: async () => ({ ok: true, brief: { borrowed: { businessName: 'Intelligent Analytics' }, fields: { description: { set: true, value: 'Consulting' } } } }),
    knowledgeFor: async () => ({ ok: true, knowledge: { playbook_md: '', version: null } }),
  });
  try {
    const out = await runSocialAction('social.picture', { tenantId: T, actor: { ownerEmail: 'o@x.test' }, key: null, input: {} });
    assert.equal(out.ok, true);
    const by = Object.fromEntries(out.data.sources.map((s) => [s.source, s]));
    assert.equal(by['Your website'].read, true); assert.match(by['Your website'].text, /About \(Who we work with\)/);
    assert.equal(by['Social Media playbook'].text, 'None yet.');
    assert.equal(by['Growth plan'].read, false);
    assert.match(out.summary, /Not read: Growth plan/);
    assert.equal(out.data.business, 'Intelligent Analytics');
  } finally { Object.assign(socialDoorDeps, keep); }
});

test('social.propose writes nothing and returns the headed sections; a write door needs an idempotency key', async () => {
  const keep = { ...socialDoorDeps };
  Object.assign(socialDoorDeps, {
    getServicesPool: async () => ({}),
    readSocialPlan: async () => ({ roles: { 'arion.social': { playbook_md: IA_PLAN, settings: { posts_per_week: 4 } } }, understood: ['x'], missing: [] }),
  });
  try {
    const out = await runSocialAction('social.propose', { tenantId: T, actor: {}, key: null, input: { text: 'my answers' } });
    assert.equal(out.ok, true);
    assert.deepEqual(out.data.sections.map((s) => s.heading), [...PLAN_HEADINGS]);
    const empty = await runSocialAction('social.propose', { tenantId: T, actor: {}, key: null, input: {} });
    assert.equal(empty.ok, false);
    const noKey = await runSocialAction('social.week_approve', { tenantId: T, actor: {}, key: null, input: {} });
    assert.equal(noKey.error, 'idempotency_key_required');
    assert.equal((await runSocialAction('social.post_now', { tenantId: T, actor: {}, key: 'k', input: {} })).status, 404);
  } finally { Object.assign(socialDoorDeps, keep); }
  assert.deepEqual(planSections('## Voice\nDirect.\n## Something else\nx').map((s) => s.heading), ['Voice', 'Something else']);
});

test('social.week_approve approves only THIS business\'s waiting drafts of that week (an id from elsewhere is ignored)', async () => {
  const keep = { ...socialDoorDeps };
  let approvedIds = null;
  Object.assign(socialDoorDeps, {
    getServicesPool: async () => ({}),
    briefFor: async () => ({ ok: true, brief: {} }),
    timeZoneFor: async () => TZ,
    weekStore: {
      readWeek: async () => [{ output_id: 'aaaaaaaa-0000-4000-8000-000000000001', status: 'waiting', yours: false }, { output_id: 'aaaaaaaa-0000-4000-8000-000000000002', status: 'approved', yours: false }],
      waitingOf,
      approveDrafts: async (_p, { outputIds }) => { approvedIds = outputIds; return { approved: outputIds, failed: [] }; },
    },
  });
  try {
    const out = await runSocialAction('social.week_approve', { tenantId: T, actor: { ownerEmail: 'o@x.test' }, key: 'k1', input: { outputIds: ['aaaaaaaa-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000009'] } });
    assert.equal(out.ok, true);
    assert.deepEqual(approvedIds, ['aaaaaaaa-0000-4000-8000-000000000001']);
    assert.match(out.summary, /Approved 1 post; each goes out at its planned time/);
  } finally { Object.assign(socialDoorDeps, keep); }
});

test('an approved reel goes to Social Hub WITH its MP4 as a reel (LUMEN keeps it in the Media Library); a post keeps its picture', async () => {
  const { handoffSocial } = await import('../lib/contentAgent/socialHandoff.js');
  const keep = process.env.PLATFORM_INTERNAL_TOKEN;
  process.env.PLATFORM_INTERNAL_TOKEN = 'k';
  const id = '11111111-2222-4333-8444-555555555555';
  const run = async (row) => {
    const sent = [];
    const pool = { request() { const r = { input() { return r; }, async query(text) {
      if (/SELECT output_id, content_type/.test(text)) return { recordset: [row] };
      if (/SET scheduled_social_post_id = @claim/.test(text)) return { recordset: [{ affected: 1 }] };
      return { recordset: [] };
    } }; return r; } };
    const out = await handoffSocial(pool, {
      tenantId: T, outputId: id, scheduledFor: '2026-11-23T14:00:00Z', approvedBy: 'o@x.test',
      env: { LUMEN_API_BASE_URL: 'https://lumen.test', LUMEN_INTERNAL_SERVICE_TOKEN: 't' },
      guard: async () => ({ ok: true }), previewReady: async () => false, reelColumnsOf: async () => ', reel_json, video_uri, visual_by, visual_note',
      timeZone: async () => TZ,
      fetchImpl: async (_u, init) => { sent.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ data: { post_id: 'p1', status: 'scheduled' } }) }; },
    });
    return { out, body: sent[0] };
  };
  try {
    const reel = await run({ output_id: id, content_type: 'social_reel', review_status: 'approved', body_markdown: 'The right few tools.', scheduled_social_post_id: null, featured_image_uri: null, video_uri: 'content-agent/x/reel.mp4' });
    assert.equal(reel.out.ok, true);
    assert.equal(reel.body.content_type, 'reel');
    assert.match(reel.body.video_url, /\/public\/content-image\/11111111-2222-4333-8444-555555555555\/[0-9a-f]{32}\.mp4$/);
    assert.equal(reel.body.image_url, undefined);
    const post = await run({ output_id: id, content_type: 'social_post', review_status: 'approved', body_markdown: 'x', scheduled_social_post_id: null, featured_image_uri: 'content-agent/x/post.png', video_uri: null });
    assert.match(post.body.image_url, /\.jpg$/);
    assert.equal(post.body.video_url, undefined);
  } finally { if (keep === undefined) delete process.env.PLATFORM_INTERNAL_TOKEN; else process.env.PLATFORM_INTERNAL_TOKEN = keep; }
});
