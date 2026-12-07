// test/infographic-social.test.mjs - the infographic social post, ARION's half (Brandon 7 Dec 2026: "A simple background
// picture with like 1-2 sentence that have like a fun design or that switch the sentences... either a actual graph or a
// background picture."; approved mockup reviews/ia-infographics). Canvas Studio (the Portal) draws; this is the post style
// a business gets, what IDA is asked to write, which look the post gets, where its background comes from, and where the
// files go. Tests named GUARD were broken on purpose once and seen red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  INFO_FAMILY, INFO_IDS, INFO_LIMITS, SENTENCE_ASK, fitSentence, STYLE_PLAYBOOK_LINE, STYLE_WORDS, DEFAULT_STYLE, styleOf, planStyle, namesTldr, infoPromptLines, numberGiven, markIn, tagOf,
  resolveInfo, cleanInfoFields, wordsOf, isInfoFamily,
} from '../lib/socialPlan/infographic.js';
import { PICTURE_RULES, pickLibraryPhoto, backgroundPrompt, makeBackground, describeAsset, BACKGROUND_WORDS, GENERATE_SIZE, GENERATE_QUALITY } from '../lib/socialPlan/background.js';
import { infoVisual, makeSocialVisual } from '../lib/socialPlan/visual.js';
import { tldrJob } from '../lib/socialPlan/canvasRender.js';
import { styleFor, readStyle, setStyle } from '../lib/socialPlan/styleStore.js';
import { checkPlan, planSystemPrefix } from '../lib/contentPlan/planner.js';
import { tldrFor } from '../lib/contentPlan/writer.js';
import { buildSystemPrefix, draftSchema } from '../lib/contentAgent/drafting.js';
import { extrasOf } from '../lib/contentAgent/chatDraft.js';
import { parseReel } from '../lib/socialPlan/reelStore.js';
import { costFromUsage, TOKEN_RATE_USD_PER_M, COST_PER_IMAGE_USD } from '../lib/imageGen.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const T = '8c9527b9-0000-4000-8000-000000000001';
const ON = { SOCIAL_CANVAS_VISUALS: 'on' };
const read = (rel) => readFileSync(path.join(here, '..', rel), 'utf8');

// ── the post style ───────────────────────────────────────────────────────────────────────────

test('the default post style is INFOGRAPHIC for every business; the plan\'s own words win, then the saved setting', () => {
  assert.equal(DEFAULT_STYLE, 'infographic');
  assert.equal(styleOf({}), 'infographic');
  assert.equal(styleOf({ setting: 'tldr' }), 'tldr');
  assert.equal(styleOf({ setting: 'nonsense' }), 'infographic');
  assert.equal(styleOf({ setting: 'tldr', playbookMd: `## Pictures\n${STYLE_PLAYBOOK_LINE}` }), 'infographic', 'the plan says infographics');
  assert.equal(styleOf({ setting: 'infographic', playbookMd: 'Post style: TLDR' }), 'tldr', 'the plan says TLDR');
  assert.equal(planStyle('nothing about it'), null);
  assert.equal(STYLE_PLAYBOOK_LINE, 'Social posts are infographics: a background picture or a real chart with 1-2 short sentences, 5-10 s motion; no carousels or slide decks.');
  assert.match(STYLE_WORDS.infographic, /No carousels or slide decks/);
});

test('the TLDR set stays reachable: a row that names one keeps it', () => {
  assert.equal(namesTldr({ label: 'Tuesday Insight', brief: 'One idea' }), false);
  for (const label of ['TLDR carousel', 'Checklist', 'Before and after', 'Step-by-step how-to', 'Stat card']) assert.equal(namesTldr({ label }), true, label);
});

test('the writer: a post row is an infographic by default, only with the switch on; TLDR by style or by name', () => {
  const row = { label: 'Tuesday Insight', topic: 'Why data beats gut calls', keyword: 'data decisions', brief: '', content_type: 'social_post' };
  assert.equal(tldrFor(row, ON, T), INFO_FAMILY);
  assert.equal(tldrFor(row, ON, T, 'infographic'), INFO_FAMILY);
  assert.equal(tldrFor(row, {}, T), null, 'the switch is off: today\'s plain post');
  assert.equal(tldrFor({ ...row, content_type: 'blog_post' }, ON, T), null);
  assert.equal(tldrFor({ ...row, label: "Brandon's Take day" }, ON, T), INFO_FAMILY, 'a Take day is a simple picture post');
  assert.equal(tldrFor({ ...row, label: 'Holiday', topic: 'Merry Christmas' }, ON, T), INFO_FAMILY);
  assert.equal(tldrFor({ ...row, label: 'Checklist' }, ON, T), 'ia-tldr-compare', 'a row that names a TLDR template keeps it');
  assert.equal(tldrFor({ ...row, content_type: 'social_carousel' }, ON, T, 'tldr'), 'ia-tldr-carousel', 'the TLDR style is the 20 Nov rule');
  assert.equal(tldrFor({ ...row, content_type: 'social_reel', label: 'Thursday Capability' }, ON, T), 'ia-tldr-howto', 'a row planned as a reel stays a reel');
});

const NOW = Date.parse('2026-11-30T12:00:00Z');
const ROWS = [
  { date: '2026-12-01', time: '10:00', label: 'Tuesday Insight', topic: 'Lead speed', keyword: 'lead speed', format: 'carousel' },
  { date: '2026-12-03', time: '10:00', label: 'Thursday Capability', topic: 'How to plan a month', keyword: 'plan month', format: 'reel' },
  { date: '2026-12-05', time: '10:00', label: "Brandon's Take day", topic: 'The Take', keyword: 'the take', format: 'post' },
  { date: '2026-12-08', time: '10:00', label: 'Checklist', topic: 'Year-end list', keyword: 'year end list', format: 'post' },
];
const plan = (o) => checkPlan(ROWS, { roleKey: 'arion.social', month: '2026-12', timeZone: 'America/Chicago', settings: { channels: ['linkedin'] }, covered: [], now: NOW, connected: null, reels: true, ...o }).items.map((i) => i.content_type);

test('GUARD the planner: with the infographic style every social row is ONE post (never a carousel or a reel); TLDR keeps its formats', () => {
  assert.deepEqual(plan({}), ['social_post', 'social_post', 'social_post', 'social_post'], 'the default');
  assert.deepEqual(plan({ style: 'infographic' }), ['social_post', 'social_post', 'social_post', 'social_post']);
  assert.deepEqual(plan({ style: 'tldr' }), ['social_carousel', 'social_reel', 'social_post', 'social_post']);
  assert.deepEqual(plan({ reels: false }), ['social_post', 'social_post', 'social_post', 'social_post']);
});

test('the plan prompt tells IDA each post is one infographic (one idea), only for that style', () => {
  const layers = { knowledge: { playbookMd: '', playbookSettings: {} }, profile: {}, covered: [] };
  const info = planSystemPrefix({ roleKey: 'arion.social', layers, reels: true });
  assert.match(info, /every social post here is ONE infographic/);
  assert.doesNotMatch(info, /"reel" \| "post" \| "carousel"/);
  const tldr = planSystemPrefix({ roleKey: 'arion.social', layers, reels: true, style: 'tldr' });
  assert.match(tldr, /"reel" \| "post" \| "carousel"/);
  assert.doesNotMatch(planSystemPrefix({ roleKey: 'arion.social', layers, reels: false }), /infographic/);
});

// ── what IDA is asked ─────────────────────────────────────────────────────────────────────────

test('the prompt: one or two sentences, a picture or a real chart, never an invented number, the caption separate', () => {
  const p = infoPromptLines().join('\n');
  assert.match(p, /ONE or TWO short sentences/);
  assert.match(p, new RegExp(`${SENTENCE_ASK} words or fewer each`));
  assert.ok(SENTENCE_ASK < INFO_LIMITS.sentence, 'IDA is asked for less than what still fits the frame whole');
  assert.match(p, /NOT a carousel, a slide deck or a list/);
  assert.match(p, /NEVER invent a number or a source/);
  assert.match(p, /REQUIRED: who the number comes from/);
  assert.match(p, /The sentences are NOT the caption/);
  assert.match(p, /No words, signs, logos or faces/);
  assert.doesNotMatch(p, /\b\d{2,}%/, 'the prompt gives IDA no example number to copy');
  assert.match(infoPromptLines({ holiday: true }).join('\n'), /holiday post: warm and simple, a picture \(never a chart\), no offer, no web address, no button/);
  const sys = buildSystemPrefix({ brandVoice: null, contentType: 'social_post', layers: null, tldr: INFO_FAMILY });
  assert.match(sys, /INFOGRAPHIC FOR THIS POST/);
  assert.match(sys, /"tldr_json": string/);
  assert.doesNotMatch(buildSystemPrefix({ brandVoice: null, contentType: 'social_post', layers: null, tldr: null }), /INFOGRAPHIC FOR THIS POST/);
  assert.ok(draftSchema('social_post', { tldr: INFO_FAMILY }).properties.tldr_json);
  assert.ok(isInfoFamily('ia-info-chart-ring') && isInfoFamily(INFO_FAMILY) && !isInfoFamily('ia-tldr-stat'));
});

// ── which look, and what is kept ──────────────────────────────────────────────────────────────

const j = (o) => JSON.stringify(o);
const MATERIAL = 'Plan row: a BARC research panel found 58% of companies base at least half their decisions on gut feel; 42% mostly on data. Our own records: 1,250 jobs in 2026, 980 in 2025.';

test('two sentences -> the swap; one -> the marker; the tag is the plan\'s own name for the slot', () => {
  const two = resolveInfo(j({ sentences: ['Gut calls feel fast.', 'Three numbers, checked weekly, are faster.'], mark: 'faster', picture: 'An owner at a laptop in a small office.', chart: null }), { label: 'Tuesday Insight', material: MATERIAL });
  assert.equal(two.tldr.template, 'ia-info-photo-swap');
  assert.deepEqual(two.tldr.fields, { tag: 'Tuesday Insight', first: 'Gut calls feel fast.', second: 'Three numbers, checked weekly, are faster.', mark: 'faster', pictureIdea: 'An owner at a laptop in a small office.' });
  const one = resolveInfo(j({ sentences: ['Stop guessing. Start counting.'], mark: 'counting' }), { label: 'Tuesday Insight (weekly)', material: '' });
  assert.equal(one.tldr.template, 'ia-info-photo-marker');
  assert.equal(one.tldr.fields.line, 'Stop guessing. Start counting.');
  assert.equal(one.tldr.fields.tag, 'Tuesday Insight');
  assert.equal(wordsOf(two.tldr), 'Gut calls feel fast. Three numbers, checked weekly, are faster.');
});

test('GUARD a sentence is never chopped mid-thought: whole within the limit, else cut at a clause break, else left off (IA 15 and 17 Dec, 7 Dec 2026)', () => {
  assert.equal(fitSentence('Most job costs show up after the job is done.'), 'Most job costs show up after the job is done.', 'ten words fit whole');
  assert.equal(fitSentence("Your field data lives in three apps that don't talk."), "Your field data lives in three apps that don't talk.");
  assert.equal(fitSentence('Reply within the first five minutes, because after that the lead has already called the next name on the list.'), 'Reply within the first five minutes.', 'cut back to the comma, closed with a full stop');
  const long = Array.from({ length: 20 }, (_, i) => `w${i}`).join(' ');
  assert.equal(fitSentence(long), '', 'no clause break inside the limit: not usable');
  const r = resolveInfo(j({ sentences: ['Most job costs show up after the job is done.', "By then, the margin's already gone."], mark: 'gone' }), { label: 'Tuesday Insight' });
  assert.equal(r.tldr.fields.first, 'Most job costs show up after the job is done.');
  assert.equal(r.over.length, 0);
  // A sentence that cannot be kept is left off: the other one stands alone (the marker look), never half a sentence.
  const one = resolveInfo(j({ sentences: [long, 'Short one.'] }), { label: 'Post' });
  assert.equal(one.tldr.template, 'ia-info-photo-marker');
  assert.equal(one.tldr.fields.line, 'Short one.');
  assert.ok(one.over.includes('the first sentence'));
  assert.match(one.note, /too long to put on the picture/);
  // None can be kept: the post's own title is the one line.
  const titled = resolveInfo(j({ sentences: [long] }), { label: 'Post', title: 'The fastest reply wins more jobs' });
  assert.equal(titled.tldr.fields.line, 'The fastest reply wins more jobs');
  assert.equal(resolveInfo(j({ sentences: [long] }), { label: 'Post' }).tldr, null);
  for (const s of [r, one, titled]) for (const v of [s.tldr.fields.first, s.tldr.fields.second, s.tldr.fields.line].filter(Boolean)) assert.ok(v.split(' ').length <= INFO_LIMITS.sentence, v);
});

test('a third sentence is dropped; a marked word not in the sentence is dropped', () => {
  const r = resolveInfo(j({ sentences: ['First one here.', 'Short one.', 'A third.'], mark: 'missing' }), { label: 'Post' });
  assert.equal(r.tldr.fields.first, 'First one here.');
  assert.equal(r.tldr.fields.second, 'Short one.');
  assert.equal(r.tldr.fields.mark, undefined);
  assert.equal(markIn('counting', 'Stop guessing. Start counting.'), 'counting');
  assert.equal(resolveInfo('not json', {}).tldr, null);
  assert.equal(resolveInfo(j({ sentences: [] }), {}).tldr, null);
});

test('a real number WITH its source that IDA was given -> a chart: a ring for one share, bars for a comparison', () => {
  const ring = resolveInfo(j({ sentences: ['Most companies still decide on gut feel.', 'Be in the other 42%.'], mark: '42%', chart: { kind: 'ring', value: '58', caption: 'of companies base at least half their decisions on gut feel', headline: 'Be in the other 42%.', source: 'BARC research panel' } }), { label: 'Tuesday Insight', material: MATERIAL });
  assert.equal(ring.tldr.template, 'ia-info-chart-ring');
  assert.deepEqual(ring.tldr.fields, { tag: 'Tuesday Insight', value: '58', caption: 'of companies base at least half their decisions on gut feel', source: 'BARC research panel', headline: 'Be in the other 42%.', mark: '42%' });
  const bars = resolveInfo(j({ sentences: ['How companies really decide.'], mark: 'really', chart: { kind: 'bars', rows: [{ label: 'Half or more on gut feel', value: '58' }, { label: 'Mostly on data', value: '42' }], suffix: '%', source: 'BARC research panel' } }), { label: 'Tuesday Insight', material: MATERIAL });
  assert.equal(bars.tldr.template, 'ia-info-chart-bars');
  assert.equal(bars.tldr.fields.headline, 'How companies really decide.', 'the chart with no headline of its own takes the post\'s last sentence');
  assert.equal(bars.tldr.fields.rows.length, 2);
  const own = resolveInfo(j({ sentences: ['More jobs than last year.'], chart: { kind: 'bars', rows: [{ label: '2026', value: '1,250' }, { label: '2025', value: '980' }], headline: 'Jobs finished', source: 'Our own job records' } }), { label: 'Friday Build', material: MATERIAL });
  assert.equal(own.tldr.template, 'ia-info-chart-bars');
});

test('GUARD a chart with no source is never drawn: the post gets a picture', () => {
  const r = resolveInfo(j({ sentences: ['Most decide on gut feel.', 'Be in the other 42%.'], chart: { kind: 'ring', value: '58', caption: 'of companies decide on gut feel', source: '' } }), { label: 'Tuesday Insight', material: MATERIAL });
  assert.equal(r.tldr.template, 'ia-info-photo-swap');
  assert.match(r.note, /no source/);
});

test('GUARD a number IDA was not given is never drawn (never invents a number): the post gets a picture', () => {
  const made = { kind: 'ring', value: '73', caption: 'of owners check their numbers weekly', source: 'A well-known study' };
  const r = resolveInfo(j({ sentences: ['Most owners guess.', 'Count instead.'], chart: made }), { label: 'Tuesday Insight', material: MATERIAL });
  assert.equal(r.tldr.template, 'ia-info-photo-swap');
  assert.match(r.note, /not in what IDA was given/);
  const bars = resolveInfo(j({ sentences: ['x y.'], chart: { kind: 'bars', rows: [{ label: 'a', value: '58' }, { label: 'b', value: '77' }], headline: 'h', source: 's' } }), { material: MATERIAL });
  assert.equal(bars.tldr.template, 'ia-info-photo-marker', 'one bar\'s number was not given, so no chart');
  assert.equal(resolveInfo(j({ sentences: ['x y.'], chart: made }), { material: '' }).tldr.template, 'ia-info-photo-marker', 'no material at all: no chart');
});

test('numberGiven: the number as a number of its own, thousands commas read, never part of a bigger number', () => {
  assert.equal(numberGiven('58', 'about 58% of them'), true);
  assert.equal(numberGiven('58%', '58 percent'), true);
  assert.equal(numberGiven('58', 'it was 1,580 jobs'), false);
  assert.equal(numberGiven('58', 'it was 158'), false);
  assert.equal(numberGiven('58', 'it was 58.5'), false);
  assert.equal(numberGiven('1,250', '1250 jobs'), true);
  assert.equal(numberGiven('1250', '1,250 jobs'), true);
  assert.equal(numberGiven('4.5', 'rated 4.5 stars'), true);
  assert.equal(numberGiven('', 'x'), false);
  assert.equal(numberGiven('many', 'many'), false);
});

test('a ring is one share out of 100; a holiday is a picture with no tag, never a chart', () => {
  const over = resolveInfo(j({ sentences: ['a b.'], chart: { kind: 'ring', value: '1,250', caption: 'jobs', source: 'Our records' } }), { material: MATERIAL });
  assert.equal(over.tldr.template, 'ia-info-photo-marker');
  const hol = resolveInfo(j({ sentences: ['Merry Christmas.', 'See you Monday.'], chart: { kind: 'ring', value: '58', caption: 'c', source: 'BARC' } }), { label: 'Holiday', holiday: true, material: MATERIAL });
  assert.equal(hol.tldr.template, 'ia-info-photo-swap');
  assert.equal(hol.tldr.fields.tag, undefined);
  assert.equal(tagOf('Holiday', { holiday: true }), '');
  assert.equal(tagOf("Brandon's Take day"), "Brandon's Take day");
  assert.equal(tagOf('Friday Iowa/Build: a note'), 'Friday Iowa/Build');
});

test('ready-made fields (the preview, a re-draw): cleaned; a chart refused without its number or source', () => {
  assert.equal(cleanInfoFields('ia-info-chart-ring', { value: '58', caption: 'c', headline: 'h' }).fields, null);
  assert.equal(cleanInfoFields('ia-info-chart-bars', { headline: 'h', rows: [{ label: 'a', value: '1' }], source: 's' }).fields, null);
  assert.ok(cleanInfoFields('ia-info-chart-ring', { value: '58', caption: 'c', headline: 'h', source: 's' }).fields);
  assert.equal(cleanInfoFields('ia-info-photo-swap', { first: 'a' }).fields, null);
  assert.equal(cleanInfoFields('ia-tldr-stat', {}).fields, null);
});

test('the limits are the Portal\'s (tldrParts.ts INFO_LIMITS), when the Portal checkout is beside this one', (t) => {
  const beside = ['infog-portal', 'Portal'].map((d) => path.join(here, '..', '..', d, 'src', 'design', 'samples', 'tldrParts.ts')).find((f) => existsSync(f) && /INFO_LIMITS/.test(readFileSync(f, 'utf8')));
  if (!beside) return t.skip('no Portal checkout with the infographic family beside this one');
  const m = /export const INFO_LIMITS = (\{[^}]+\})/.exec(readFileSync(beside, 'utf8'));
  const theirs = Function(`return (${m[1]})`)();
  assert.deepEqual({ ...INFO_LIMITS }, theirs);
  const ids = /export const INFO_IDS = \[([^\]]+)\]/.exec(readFileSync(beside, 'utf8'))[1].split(',').map((s) => s.trim().replace(/"/g, ''));
  assert.deepEqual([...INFO_IDS], ids);
});

test('the look and its words ride to reel_json and are read back', () => {
  const tldr = { template: 'ia-info-photo-marker', fields: { line: 'Stop guessing. Start counting.', mark: 'counting' } };
  const x = extrasOf({ title: 't', tldr }, { timeZone: 'America/Chicago', contentType: 'social_post' });
  assert.equal(x.tldr.template, 'ia-info-photo-marker');
  assert.equal(parseReel(JSON.stringify({ screens: [], template: tldr.template, fields: tldr.fields })).template, 'ia-info-photo-marker');
});

// ── the background picture ────────────────────────────────────────────────────────────────────

const asset = (o) => ({ asset_id: 'a1', kind: 'image', source: 'uploaded', mime_type: 'image/jpeg', width_px: 2000, height_px: 1500, blob_ref: 'tenants/x/images/a1.jpg', created_at: '2026-11-01T00:00:00Z', ...o });

test('the owner\'s own photo is used only when it FITS: shared words, big enough, a photo and not a finished design', () => {
  const street = asset({ asset_id: 'street', filename: 'main-street-sunrise.jpg', tags: '["downtown","storefronts"]' });
  const truck = asset({ asset_id: 'truck', metadata_json: JSON.stringify({ filename: 'IMG_2231.jpg', description: 'Our service truck at a customer site' }) });
  const rows = [
    asset({ asset_id: 'old-post', metadata_json: JSON.stringify({ filename: 'social-post.jpg' }), width_px: 1080, height_px: 1080 }),
    asset({ asset_id: 'logo', filename: 'street-logo.png' }),
    asset({ asset_id: 'small', filename: 'street.jpg', width_px: 600, height_px: 400 }),
    asset({ asset_id: 'ai', filename: 'street.jpg', source: 'generated' }),
    asset({ asset_id: 'vid', filename: 'street.mp4', kind: 'video' }),
    street, truck,
  ];
  assert.equal(pickLibraryPhoto(rows, 'A small-town main street at sunrise')?.asset_id, 'street');
  assert.equal(pickLibraryPhoto(rows, 'A service truck parked outside a house')?.asset_id, 'truck');
  assert.equal(pickLibraryPhoto(rows, 'An owner at a laptop'), null, 'nothing fits: no library photo');
  assert.equal(pickLibraryPhoto(rows.slice(0, 5), 'A street with a social post'), null, 'a finished design, a logo, a small or generated picture and a video are never the background');
  assert.equal(describeAsset(truck).name, 'IMG_2231');
});

test('GUARD the generated picture\'s fixed rules: a photograph, no words, no logos, no faces, room for the words', () => {
  const rules = PICTURE_RULES.join(' ');
  assert.match(rules, /No words, letters, numbers, signs/);
  assert.match(rules, /logos or watermarks/);
  assert.match(rules, /No recognizable faces/);
  assert.match(rules, /top third calm/);
  const p = backgroundPrompt({ idea: 'An owner at a laptop.', colours: { primary: '#0C4A60', accent: '#EF6C33' }, imageRules: 'Iowa, never stock handshakes.' });
  for (const r of PICTURE_RULES) assert.ok(p.includes(r));
  assert.match(p, /^An owner at a laptop\./);
  assert.match(p, /#0C4A60/);
  assert.match(p, /Iowa, never stock handshakes\./);
  assert.match(backgroundPrompt({ title: 'Why data beats gut calls', business: 'Acme' }), /titled "Why data beats gut calls" from Acme/);
});

const bgDeps = (o = {}) => {
  const calls = { generated: [], metered: [] };
  return {
    calls,
    deps: {
      libraryRows: async () => o.rows || [],
      readLibraryBlob: async (ref) => Buffer.from(`lib:${ref}`),
      crop: async (b) => Buffer.concat([Buffer.from('crop:'), b]),
      generate: async (prompt) => { calls.generated.push(prompt); return { buffer: Buffer.from('ai'), costUsd: 0.0421 }; },
      meter: async (m) => { calls.metered.push(m); if (o.broke) return { ok: false, error: { code: 'insufficient_credits' } }; const r = await m.runCall(); return { ok: true, result: r.data, cost: r.costUsd }; },
    },
  };
};

test('the background: the owner\'s own photo first (nothing generated, nothing metered)', async () => {
  const b = bgDeps({ rows: [asset({ asset_id: 'street', filename: 'main-street-sunrise.jpg' })] });
  const out = await makeBackground({ pool: {}, tenantId: T, outputId: 'o1', idea: 'A main street at sunrise', deps: b.deps });
  assert.equal(out.ok, true);
  assert.equal(out.by, 'library');
  assert.equal(out.assetId, 'street');
  assert.equal(out.buffer.toString(), 'crop:lib:tenants/x/images/a1.jpg');
  assert.equal(b.calls.generated.length, 0);
  assert.equal(b.calls.metered.length, 0);
});

test('GUARD the background: nothing fits -> a generated one, metered as THIS business\'s social IDA use with its real cost', async () => {
  const b = bgDeps({ rows: [asset({ metadata_json: JSON.stringify({ filename: 'social-post.jpg' }) })] });
  const out = await makeBackground({ pool: {}, tenantId: T, outputId: 'o2', idea: 'An owner at a laptop', business: 'Acme', deps: b.deps });
  assert.equal(out.by, 'ai');
  assert.equal(out.buffer.toString(), 'crop:ai');
  assert.equal(b.calls.metered.length, 1);
  const m = b.calls.metered[0];
  assert.equal(m.tenantId, T);
  assert.equal(m.actionType, 'arion.social_copy');
  assert.equal(m.provider, 'openai');
  assert.equal(m.model, 'gpt-image-2');
  assert.equal(m.roleKey, 'arion.social');
  assert.equal(m.meta.purpose, 'social_background');
  assert.equal(m.meta.output_id, 'o2');
  assert.notEqual(m.alreadySpent, true, 'a paused or empty account is refused before the picture is made');
  assert.equal((await m.runCall()).costUsd, 0.0421, 'the real cost from the answer');
  for (const r of PICTURE_RULES) assert.ok(b.calls.generated[0].includes(r));
  assert.equal(GENERATE_SIZE, '1024x1536');
  assert.equal(GENERATE_QUALITY, 'medium');
});

test('the background: the plan says no AI pictures -> none is generated; a refused meter -> none; never throws', async () => {
  const no = bgDeps();
  const out = await makeBackground({ pool: {}, tenantId: T, idea: 'x laptop', playbookMd: '## Pictures\nAI pictures: no', deps: no.deps });
  assert.deepEqual([out.ok, out.by, out.words], [false, null, BACKGROUND_WORDS.refused]);
  assert.equal(no.calls.metered.length, 0);
  const broke = bgDeps({ broke: true });
  const out2 = await makeBackground({ pool: {}, tenantId: T, idea: 'x laptop', deps: broke.deps });
  assert.deepEqual([out2.ok, out2.words], [false, BACKGROUND_WORDS.failed]);
  assert.equal(broke.calls.generated.length, 0);
  const boom = await makeBackground({ pool: {}, tenantId: T, idea: 'x laptop', deps: { ...bgDeps().deps, libraryRows: async () => { throw new Error('db'); }, meter: async () => { throw new Error('x'); } } });
  assert.equal(boom.ok, false);
});

// ── drawing it ────────────────────────────────────────────────────────────────────────────────

const layers = { knowledge: { playbookMd: '## Reels\nButton: "Book a call". Site: acme.com' }, profile: { businessName: 'Acme' } };
const fakeRender = () => {
  const seen = { jobs: [], stored: [], extras: [], images: [], recorded: [], metered: [] };
  const deps = {
    getBrandKit: async () => ({ colours: { primary: '#0C4A60', accent: '#EF6C33' }, logo_url: 'https://x/logo.png' }),
    inlineLogo: async (k) => k,
    makeBackground: async (a) => { seen.background = a; return { ok: true, by: 'ai', buffer: Buffer.from('JPEG') }; },
    render: async (job) => { seen.jobs.push(job); return { ok: true, files: [{ name: 'post.png', buffer: Buffer.from('png') }, { name: 'loop.mp4', buffer: Buffer.from('mp4'), seconds: 8 }], costUsd: 0.004, wallMs: 9000, renderMs: 4000 }; },
    storeAsset: async (a) => { seen.stored.push(a.name); return `content-agent/${a.tenantId}/${a.outputId}/${a.name}`; },
    saveExtras: async (_p, a) => { seen.extras.push(a.extras); return true; },
    writeImage: async (_p, a) => { seen.images.push(a); },
    recordVisual: async (_p, a) => { seen.recorded.push(a); return true; },
    meterRender: async (a) => { seen.metered.push(a); return { charged: true, credits: 1 }; },
  };
  return { seen, deps };
};

test('one render job makes the picture and its 4:5 loop; a picture look carries its background as data; no address or button', async () => {
  const r = fakeRender();
  const tldr = { template: 'ia-info-photo-swap', fields: { tag: 'Tuesday Insight', first: 'Gut calls feel fast.', second: 'Counting is faster.', mark: 'faster', pictureIdea: 'An owner at a laptop.' } };
  const out = await infoVisual({ pool: {}, tenantId: T, outputId: 'o1', tldr, draft: { title: 'Data beats gut' }, layers, env: ON, deps: r.deps });
  assert.equal(out.ok, true);
  assert.equal(r.seen.jobs.length, 1);
  const job = r.seen.jobs[0];
  assert.equal(job.kind, 'tldr');
  assert.equal(job.template_id, 'ia-info-photo-swap');
  assert.deepEqual(job.outputs, ['post', 'loop']);
  assert.equal(job.size, 'portrait');
  assert.equal(job.fields.photo, `data:image/jpeg;base64,${Buffer.from('JPEG').toString('base64')}`);
  assert.equal(job.fields.pictureIdea, undefined, 'the picture idea is for the picture maker, not the page');
  assert.deepEqual(job.end, { cta: null, site: null, line: null }, 'no button and no web address on an infographic');
  assert.equal(r.seen.background.idea, 'An owner at a laptop.');
  assert.deepEqual(r.seen.stored, ['background.jpg', 'post.png', 'loop.mp4']);
  assert.deepEqual(r.seen.extras, [{ background: `content-agent/${T}/o1/background.jpg`, backgroundBy: 'ai' }]);
  assert.equal(out.uri, `content-agent/${T}/o1/post.png`);
  assert.equal(out.videoUri, `content-agent/${T}/o1/loop.mp4`);
  assert.equal(out.background, 'ai');
  assert.deepEqual(tldrJob({ template: 'ia-info-chart-ring', fields: {}, outputs: ['post', 'loop', 'nonsense'] }).outputs, ['post', 'loop']);
});

test('GUARD a chart look never asks for a background picture (no picture is made for it)', async () => {
  const r = fakeRender();
  const tldr = { template: 'ia-info-chart-ring', fields: { value: '58', caption: 'of companies', headline: 'Be in the other 42%.', source: 'BARC' } };
  const out = await infoVisual({ pool: {}, tenantId: T, outputId: 'o2', tldr, layers, env: ON, deps: r.deps });
  assert.equal(out.ok, true);
  assert.equal(r.seen.background, undefined);
  assert.equal(r.seen.jobs[0].fields.photo, undefined);
  assert.deepEqual(r.seen.stored, ['post.png', 'loop.mp4']);
});

test('no background (the plan refuses AI pictures, or it failed): still drawn, on the brand color, with the reason kept', async () => {
  const r = fakeRender();
  r.deps.makeBackground = async () => ({ ok: false, by: null, words: BACKGROUND_WORDS.refused });
  const out = await infoVisual({ pool: {}, tenantId: T, outputId: 'o3', tldr: { template: 'ia-info-photo-marker', fields: { line: 'Stop guessing.' } }, layers, env: ON, deps: r.deps });
  assert.equal(out.ok, true);
  assert.equal(r.seen.jobs[0].fields.photo, undefined);
  assert.equal(out.backgroundNote, BACKGROUND_WORDS.refused);
  assert.equal((await infoVisual({ pool: {}, tenantId: T, outputId: 'o', tldr: { template: 'ia-tldr-stat', fields: {} }, deps: r.deps })).ok, false, 'not an infographic look');
  r.deps.render = async () => ({ ok: false, words: 'The render server is asleep.' });
  assert.deepEqual(await infoVisual({ pool: {}, tenantId: T, outputId: 'o4', tldr: { template: 'ia-info-photo-marker', fields: { line: 'x' } }, layers, deps: r.deps }), { ok: false, words: 'The render server is asleep.' });
});

const poolWith = (reel) => ({ request: () => ({ input() { return this; }, query: async () => ({ recordset: [{ reel_json: JSON.stringify(reel) }] }) }) });

test('GUARD a post with an infographic kept: its picture is the post\'s picture AND its loop the post\'s video, even when the plan allows AI pictures; one IDA job', async () => {
  const r = fakeRender();
  let aiCalled = false;
  const reel = { screens: [], template: 'ia-info-photo-marker', fields: { line: 'Stop guessing. Start counting.', mark: 'counting' } };
  const aiPlan = { knowledge: { playbookMd: '## Pictures\nAI pictures: yes' }, profile: { businessName: 'Acme' } };
  const out = await makeSocialVisual({ pool: poolWith(reel), tenantId: T, outputId: 'o5', contentType: 'social_post', draft: { title: 'Count it', label: 'Tuesday Insight' }, layers: aiPlan, env: ON, deps: { ...r.deps, makeFeaturedImage: async () => { aiCalled = true; return { ok: true, uri: 'x' }; } } });
  assert.equal(out.ok, true);
  assert.equal(out.by, 'canvas');
  assert.equal(out.infographic, 'ia-info-photo-marker');
  assert.equal(aiCalled, false, 'the square AI picture of an ordinary post is not made for an infographic');
  assert.deepEqual(r.seen.images, [{ tenantId: T, outputId: 'o5', uri: `content-agent/${T}/o5/post.png`, alt: 'Count it' }]);
  assert.equal(r.seen.recorded[0].by, 'canvas');
  assert.equal(r.seen.recorded[0].videoUri, `content-agent/${T}/o5/loop.mp4`);
  assert.equal(r.seen.metered.length, 1);
  assert.equal(r.seen.metered[0].costUsd, 0.004);
});

test('the switch off, or the render failing: the post keeps today\'s path (never left bare)', async () => {
  const reel = { screens: [], template: 'ia-info-photo-marker', fields: { line: 'x y' } };
  const r = fakeRender();
  let ai = 0;
  const off = await makeSocialVisual({ pool: poolWith(reel), tenantId: T, outputId: 'o6', contentType: 'social_post', draft: { title: 't' }, layers, env: {}, deps: { ...r.deps, makeFeaturedImage: async () => { ai += 1; return { ok: true, uri: 'ai.jpg' }; } } });
  assert.equal(off.by, 'ai');
  assert.equal(r.seen.jobs.length, 0);
  const f = fakeRender();
  f.deps.render = async () => ({ ok: false, words: 'no' });
  const fell = await makeSocialVisual({ pool: poolWith(reel), tenantId: T, outputId: 'o7', contentType: 'social_post', draft: { title: 't' }, layers, env: ON, deps: { ...f.deps, makeFeaturedImage: async () => { ai += 1; return { ok: true, uri: 'ai.jpg' }; } } });
  assert.equal(fell.ok, true);
  assert.equal(fell.by, 'ai');
  assert.equal(ai, 2);
});

// ── the setting, kept ─────────────────────────────────────────────────────────────────────────

const stylePool = (row, seen = []) => ({ request: () => { const inputs = {}; return { input(k, _t, v) { inputs[k] = v; return this; }, query: async (q) => { seen.push({ q, inputs }); return { recordset: row ? [row] : [] }; } }; } });

test('the saved setting: read (no row or no table = no setting), written for ONE business, shown in words', async () => {
  assert.equal(await readStyle(stylePool({ style: 'tldr' }), T), 'tldr');
  assert.equal(await readStyle(stylePool(null), T), null);
  assert.equal(await readStyle({ request: () => { throw new Error('down'); } }, T), null, 'never throws');
  const seen = [];
  assert.equal(await setStyle(stylePool(null, seen), { tenantId: T, style: 'Infographic', by: 'Brandon, 7 Dec 2026' }), 'infographic');
  assert.match(seen[0].q, /MERGE arion\.social_style/);
  assert.deepEqual([seen[0].inputs.t, seen[0].inputs.s, seen[0].inputs.by], [T, 'infographic', 'Brandon, 7 Dec 2026']);
  await assert.rejects(() => setStyle(stylePool(null), { tenantId: T, style: 'carousel' }), /no such post style/);
  assert.deepEqual(await styleFor(stylePool({ style: 'infographic' }), T, ''), { style: 'infographic', words: STYLE_WORDS.infographic, from: 'setting', line: STYLE_PLAYBOOK_LINE });
  assert.equal((await styleFor(stylePool(null), T, '')).from, 'default');
  assert.equal((await styleFor(stylePool({ style: 'tldr' }), T, STYLE_PLAYBOOK_LINE)).from, 'plan');
  const mig = read('db/migrations/184_social_post_style.sql').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  assert.match(mig, /IF OBJECT_ID\('arion\.social_style', 'U'\) IS NULL/);
  assert.match(mig, /CHECK \(style IN \(N'infographic', N'tldr'\)\)/);
  assert.doesNotMatch(mig, /\b(DROP|ALTER TABLE|DELETE|UPDATE|TRUNCATE)\b/, 'additive only');
});

test('GET /arion/social-style: this business\'s style in words (Social Hub > Plan)', async () => {
  const { makeSocialWeekRouter } = await import('../routes/arion/socialWeek.js');
  const express = (await import('express')).default;
  const app = express();
  app.use((req, _res, next) => { req.tenant = { tenantId: T }; next(); });
  let md = null;
  app.use('/arion', makeSocialWeekRouter({ getPool: async () => ({}), deps: { knowledgeFor: async () => ({ ok: true, knowledge: { playbook_md: 'PLAN' } }), styleFor: async (_p, t, m) => { md = [t, m]; return { style: 'infographic', words: STYLE_WORDS.infographic, from: 'setting', line: 'x' }; } } }));
  const server = app.listen(0);
  try {
    const out = await (await fetch(`http://127.0.0.1:${server.address().port}/arion/social-style`)).json();
    assert.deepEqual(out, { data: { style: 'infographic', words: STYLE_WORDS.infographic, from: 'setting' } });
    assert.deepEqual(md, [T, 'PLAN']);
  } finally { server.close(); }
});

test('the preview door draws an infographic look for a business and keeps nothing; a chart with no source is refused', async () => {
  const { makeContentAgentReviseRouter } = await import('../routes/internal/contentAgentRevise.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  let seen = null;
  app.use('/internal/content-agent', makeContentAgentReviseRouter({
    env: { PLATFORM_INTERNAL_TOKEN: 'tok' }, getPool: async () => ({}), loadLayers: async () => ({ profile: { businessName: 'Acme' } }),
    infoVisual: async (a) => { seen = a; await a.deps.storeAsset({ name: 'post.png', contentType: 'image/png', buffer: Buffer.from('png') }); await a.deps.storeAsset({ name: 'loop.mp4', contentType: 'video/mp4', buffer: Buffer.from('mp4') }); return { ok: true, background: a.deps.makeBackground ? null : 'ai', seconds: 8, costUsd: 0.004, wallMs: 1 }; },
  }));
  const server = app.listen(0);
  const url = `http://127.0.0.1:${server.address().port}/internal/content-agent/template-preview`;
  const headers = { 'content-type': 'application/json', 'x-internal-token': 'tok' };
  const post = async (b, h = headers) => fetch(url, { method: 'POST', headers: h, body: JSON.stringify(b) });
  try {
    assert.equal((await post({ tenant_id: T, template: 'ia-info-photo-marker', fields: { line: 'x y' } }, { 'content-type': 'application/json' })).status, 401);
    assert.equal((await post({ tenant_id: T, template: 'ia-info-chart-ring', fields: { value: '58', caption: 'c', headline: 'h' } })).status, 400, 'a number with no source');
    const ok = await (await post({ tenant_id: T, template: 'ia-info-photo-marker', fields: { line: 'Stop guessing. Start counting.', mark: 'counting' } })).json();
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.files.map((f) => f.name), ['post.png', 'loop.mp4']);
    assert.equal(ok.background, 'ai');
    assert.equal(seen.outputId, 'preview');
    assert.equal(seen.tldr.template, 'ia-info-photo-marker');
    const none = await (await post({ tenant_id: T, template: 'ia-info-photo-marker', fields: { line: 'x y' }, background: 'none' })).json();
    assert.equal(none.background, null, '"none" draws on the brand color: nothing is generated');
    assert.deepEqual(await seen.deps.makeBackground(), { ok: false, by: null, words: null });
  } finally { server.close(); }
});

test('GUARD a re-draw (keepBackground) uses the background the draft kept, never makes a new one, and leaves the draft alone when none was kept (7 Dec 2026)', async () => {
  const kept = { screens: [], template: 'ia-info-photo-swap', fields: { first: 'A fast reply beats a polished one.', second: 'Speed closes more deals.', mark: 'Speed closes more' }, extras: { background: `content-agent/${T}/o8/background.jpg`, backgroundBy: 'ai' } };
  const r = fakeRender();
  let made = 0;
  r.deps.makeBackground = async () => { made += 1; return { ok: true, by: 'ai', buffer: Buffer.from('NEW') }; };
  r.deps.readAsset = async ({ tenantId, path }) => { r.seen.read = { tenantId, path }; return { buffer: Buffer.from('KEPT') }; };
  const out = await makeSocialVisual({ pool: poolWith(kept), tenantId: T, outputId: 'o8', contentType: 'social_post', draft: { title: 'Speed' }, layers, env: ON, keepBackground: true, deps: r.deps });
  assert.equal(out.ok, true);
  assert.equal(made, 0, 'no new picture is generated');
  assert.deepEqual(r.seen.read, { tenantId: T, path: `content-agent/${T}/o8/background.jpg` });
  assert.equal(r.seen.jobs[0].fields.photo, `data:image/jpeg;base64,${Buffer.from('KEPT').toString('base64')}`);
  assert.deepEqual(r.seen.jobs[0].fields.first, 'A fast reply beats a polished one.', 'the SAME words');
  assert.ok(!r.seen.stored.includes('background.jpg'), 'the kept background is not stored again');
  // none kept: the draft is left as it is, nothing rendered
  const r2 = fakeRender();
  r2.deps.readAsset = async () => { throw new Error('gone'); };
  const left = await makeSocialVisual({ pool: poolWith({ ...kept, extras: undefined }), tenantId: T, outputId: 'o9', contentType: 'social_post', draft: {}, layers, env: ON, keepBackground: true, deps: r2.deps });
  assert.equal(left.ok, false);
  assert.match(left.words, /not kept/);
  assert.equal(r2.seen.jobs.length, 0);
});

test('the redraw door draws a WAITING infographic post again with its kept words and picture; only the product token; anything else is refused', async () => {
  const { makeContentAgentReviseRouter } = await import('../routes/internal/contentAgentRevise.js');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const asked = [];
  let waiting = true;
  const pool = { request: () => ({ input() { return this; }, query: async (q) => { asked.push(q); return { recordset: waiting ? [{ content_type: 'social_post', title: 'Speed' }] : [] }; } }) };
  let seen = null;
  app.use('/internal/content-agent', makeContentAgentReviseRouter({
    env: { PLATFORM_INTERNAL_TOKEN: 'tok' }, getPool: async () => pool, loadLayers: async () => ({ profile: { businessName: 'Acme' } }),
    makeSocialVisual: async (a) => { seen = a; return { ok: true, by: 'canvas', infographic: 'ia-info-photo-swap', uri: 'content-agent/x/post.png', videoUri: 'content-agent/x/loop.mp4' }; },
  }));
  const server = app.listen(0);
  const url = `http://127.0.0.1:${server.address().port}/internal/content-agent/redraw`;
  const headers = { 'content-type': 'application/json', 'x-internal-token': 'tok' };
  const post = (b, h = headers) => fetch(url, { method: 'POST', headers: h, body: JSON.stringify(b) });
  const O = '11111111-2222-4333-8444-555555555555';
  try {
    assert.equal((await post({ tenant_id: T, output_id: O }, { 'content-type': 'application/json' })).status, 401);
    assert.equal((await post({ tenant_id: 'x', output_id: O })).status, 400);
    const ok = await (await post({ tenant_id: T, output_id: O })).json();
    assert.equal(ok.ok, true);
    assert.equal(seen.keepBackground, true);
    assert.equal(seen.outputId, O);
    assert.match(asked[0], /review_status IN \('pending','escalated'\) AND o\.approved_at IS NULL AND o\.published_at IS NULL/, 'only a draft still waiting');
    waiting = false;
    assert.equal((await post({ tenant_id: T, output_id: O })).status, 404, 'approved, scheduled or posted: not touched');
  } finally { server.close(); }
});

// ── what a picture costs ──────────────────────────────────────────────────────────────────────

test('a generated picture\'s cost is OpenAI\'s own token counts at the published rates; the estimate only when there are none', () => {
  assert.deepEqual({ ...TOKEN_RATE_USD_PER_M }, { textIn: 5, imageIn: 8, imageOut: 30 });
  assert.equal(costFromUsage({ input_tokens: 200, output_tokens: 1000, input_tokens_details: { text_tokens: 200, image_tokens: 0 } }), 0.031);
  assert.equal(costFromUsage({ input_tokens: 300, output_tokens: 2000 }), 0.0615, 'no detail: the input is text');
  assert.equal(costFromUsage({ input_tokens: 1200, output_tokens: 1000, input_tokens_details: { text_tokens: 200, image_tokens: 1000 } }), 0.039);
  assert.equal(costFromUsage(null), null);
  assert.equal(costFromUsage({ output_tokens: 'x' }), null);
  assert.ok(COST_PER_IMAGE_USD['1024x1536'] > 0);
  const src = read('lib/imageGen.js');
  assert.match(src, /const OPENAI_MODEL = 'gpt-image-2';/);
  assert.match(src, /\.\.\.\(quality \? \{ quality \} : \{\}\)/);
  assert.match(read('lib/contentPlan/featuredImage.js'), /costUsd: out\?\.costUsd \?\? COST_PER_IMAGE_USD\[genSize\]/);
});

test('GUARD no control characters hide in the drafting rules (a backspace inside the TLDR holiday check meant no holiday was ever seen, 20 Nov to 7 Dec 2026)', () => {
  for (const f of ['lib/contentAgent/drafting.js', 'lib/socialPlan/infographic.js', 'lib/socialPlan/tldr.js', 'lib/socialPlan/visual.js', 'lib/socialPlan/background.js', 'lib/contentPlan/writer.js', 'lib/contentPlan/planner.js']) {
    assert.doesNotMatch(read(f), /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/, f);
  }
  assert.match(read('lib/contentAgent/drafting.js'), /holiday: holidayPost,/);
});

test('GUARD a row that turns a format DOWN ("no carousel") or only carries the direction of the month is still an infographic (IA 8 Dec row, 7 Dec 2026)', () => {
  const direction = `

The owner's direction for this month (Ask IDA): Every post is ONE idea; no carousels, no slide decks, no multi-step how-tos. Make a carousel never.`;
  const row = { label: 'Tuesday Insight', topic: 'Lead follow-up speed', keyword: 'lead follow-up speed', content_type: 'social_post', brief: `Single infographic: one bold sentence on response speed, sourced, no carousel.${direction}` };
  assert.equal(namesTldr(row), false);
  assert.equal(tldrFor(row, ON, T), INFO_FAMILY);
  for (const brief of ['Not a slide deck.', 'One picture instead of a carousel', 'never a checklist', 'A picture, without any step-by-step']) assert.equal(namesTldr({ label: 'Post', brief }), false, brief);
  assert.equal(namesTldr({ label: 'Post', brief: `Make it a carousel of five tips.${direction}` }), true, 'a row that asks for one keeps it');
  assert.equal(namesTldr({ label: 'Checklist', brief: 'no carousel' }), true);
  const raw = [{ date: '2026-12-08', time: '08:30', label: 'Tuesday Insight', topic: 'Lead follow-up speed', keyword: 'lead follow-up speed', format: 'post', brief: 'Single infographic, sourced, no carousel.' }];
  assert.equal(checkPlan(raw, { roleKey: 'arion.social', month: '2026-12', timeZone: 'America/Chicago', settings: {}, covered: [], now: NOW, connected: null, reels: true }).items[0].content_type, 'social_post');
});
