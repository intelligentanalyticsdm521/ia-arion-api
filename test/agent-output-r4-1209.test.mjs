// 9 Dec 2026 - Codex agent-output r10 (ARION side). Each check goes red when its fix is reverted.
//  1 held = every state that says a check failed      3 notes say what to look at and why      4 no empty blocks
//  5 offers kept + the facts a post relies on         7 season of the draft against its plan piece
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentHeld, contentHeldWords, normaliseContentRow, normaliseReviewReplyRow } from '../lib/agents/activity.js';
import { recheckQuality } from '../lib/contentAgent/heldRecheck.js';
import { recheckOf } from '../routes/arion/contentAgentEdit.js';
import { articleHtmlOf } from '../lib/contentAgent/chatDraft.js';
import { bodyToSave } from '../lib/contentAgent/drafting.js';
import { markdownToHtml, cleanArticleHtml } from '../lib/websiteBuilder/postComposer.js';
import {
  dropEmptyBlocksHtml, dropEmptyBlocksMd, keywordNoteWords, qualityFlagWords, offersKeptWords, seasonNoteFor, seasonOfText, businessFactsOf,
} from '../lib/contentAgent/ownerNotes.js';

const tooShort = [{ rule: 'too_short', detail: '275 words, below the 300-word floor', evidence: null }];
const keywordOnly = [{ rule: 'keyword_placement', detail: 'The keyword "Getting your lawn ready for winter" is not in: a subheading.' }];
const base = { output_id: 'AAAAAAAA-0000-4000-8000-000000000001', content_type: 'blog_post', title: 'A post', body_markdown: 'Hello there.', created_at: new Date('2026-12-08T10:00:00Z'), review_status: 'pending', held_reason: 'send_me_first' };

// ── 1 ──────────────────────────────────────────────────────────────────────────
test('1. a draft that failed its own quality check is HELD (so the Held count matches the words it carries)', () => {
  const quality = { ...base, held_reason: 'quality', decision_rule_flags_json: JSON.stringify(tooShort) };
  assert.equal(contentHeld(quality), true);
  assert.match(contentHeldWords(quality), /quality check/);
  assert.equal(normaliseContentRow(quality).held, true);
});

test('1. every state that says a check failed is held; a mode or a keyword note alone is not', () => {
  assert.equal(contentHeld({ ...base, review_status: 'escalated', held_reason: null }), true);
  assert.equal(contentHeld({ ...base, held_reason: 'automatic_failed' }), true);
  assert.equal(contentHeld({ ...base, held_reason: null, decision_rule_flags_json: JSON.stringify(tooShort) }), true, 'an older row whose flags name a failed check');
  for (const r of ['send_me_first', 'always_asks', 'playbook_review', 'agent_not_bought']) assert.equal(contentHeld({ ...base, held_reason: r }), false, r);
  assert.equal(contentHeld({ ...base, held_reason: null, decision_rule_flags_json: JSON.stringify(keywordOnly) }), false, 'a keyword note is a note, not a hold');
  assert.doesNotMatch(contentHeldWords({ ...base, held_reason: null, decision_rule_flags_json: JSON.stringify(keywordOnly) }), /quality check/);
  assert.equal(contentHeld({ ...base, review_status: 'approved' }), false);
});

test('1. a held review reply (a rule held it) counts; a reply that waits for the job\'s mode does not', () => {
  const reply = { draft_id: 'BBBBBBBB-0000-4000-8000-000000000002', status: 'held', star_rating: 2, reply_text: 'x', created_at: new Date() };
  assert.equal(normaliseReviewReplyRow({ ...reply, held_reason: 'low_star', held_words: 'Reviews of 3 stars or fewer always wait for you.' }).held, true);
  assert.equal(normaliseReviewReplyRow({ ...reply, held_reason: 'send_me_first', held_words: 'Your job is set to Send me first.' }).held, false);
});

test('1. the edit route says held from the row\'s own held flag, so a quality hold is re-checked and reported', () => {
  assert.deepEqual(recheckOf({ held: true, held_words: 'Still short.', decide: { approve: {} } }), { held: true, words: 'Still short.' });
  assert.deepEqual(recheckOf({ held: false, decide: { approve: {} } }), { held: false, words: null });
});

test('1. saving an edit clears a quality hold when the words now pass, and names what still fails when they do not', async () => {
  const calls = [];
  const pool = { request() { const r = { input() { return r; }, query: async (q) => { calls.push(q); return { recordset: [{ affected: 1 }] }; } }; return r; } };
  const long = Array.from({ length: 320 }, (_, i) => `word${i}`).join(' ');
  const row = { ...base, held_reason: 'quality', decision_rule_flags_json: JSON.stringify([...tooShort, ...keywordOnly]), body_markdown: 'short', body_markdown_final: long };
  const out = await recheckQuality(pool, { tenantId: 'a0000001-0000-0000-0000-000000000001', row });
  assert.deepEqual([out.changed, out.cleared], [true, true]);
  assert.deepEqual(out.flags.map((f) => f.rule), ['keyword_placement'], 'the keyword note stays, the failed check goes');
  assert.match(calls[0], /held_reason = 'send_me_first'/);
  const still = await recheckQuality(pool, { tenantId: 'a0000001-0000-0000-0000-000000000001', row: { ...row, body_markdown_final: 'Game-changer. In conclusion, ' + long.slice(0, 1200) } });
  assert.equal(still.cleared, false);
  assert.ok(still.flags.some((f) => f.rule === 'auto_fail_phrase'));
  // A hold it cannot re-run (the owner's story slot) is left alone.
  const other = await recheckQuality(pool, { tenantId: 'x', row: { ...row, decision_rule_flags_json: JSON.stringify([{ rule: 'owner_story_slot', detail: 'x' }]) } });
  assert.equal(other.changed, false);
});

// ── 3 ──────────────────────────────────────────────────────────────────────────
test('3. a keyword note says what to look at and why, in plain words', () => {
  const w = keywordNoteWords('The keyword "Getting your lawn ready for winter" is not in: a subheading.');
  assert.match(w, /"Getting your lawn ready for winter" is missing from a subheading/);
  assert.match(w, /work it in where it reads naturally/);
  assert.match(keywordNoteWords('The keyword "x" is not in: title, first 100 words, meta description.'), /the title, the first paragraph and the search description/);
  const row = normaliseContentRow({ ...base, decision_rule_flags_json: JSON.stringify(keywordOnly) });
  assert.equal(row.detail.check_notes.length, 1);
  assert.match(row.detail.check_notes[0], /Search engines and readers use it/);
});

test('3. a failed quality check names what was found and what to do, not just that it failed', () => {
  assert.match(qualityFlagWords(tooShort), /275 words.*Add a paragraph, or approve it as it is/);
  assert.match(qualityFlagWords([{ rule: 'auto_fail_phrase', detail: 'contains auto-fail phrase "game-changer"' }]), /stock phrase "game-changer".*own words/);
  assert.equal(qualityFlagWords(keywordOnly), '');
  const w = contentHeldWords({ ...base, held_reason: 'quality', decision_rule_flags_json: JSON.stringify(tooShort) });
  assert.match(w, /^This didn't pass my own quality check, so it waited for you\. It is 275 words/);
});

// ── 4 ──────────────────────────────────────────────────────────────────────────
test('4. an article never shows an empty list, an empty paragraph or a heading with nothing under it', () => {
  const html = '<h2>Keep</h2><p>Text.</p><h2>The Other Two Steps, Briefly</h2><ul>\n</ul><p>&nbsp;</p><h2>Nested</h2><h3>Sub</h3><p>Yes.</p><ul><li></li></ul><h2>Last</h2>';
  assert.equal(dropEmptyBlocksHtml(html), '<h2>Keep</h2><p>Text.</p><h2>Nested</h2><h3>Sub</h3><p>Yes.</p>');
  assert.equal(dropEmptyBlocksHtml('<ul><li>One</li></ul>'), '<ul><li>One</li></ul>');
});

test('4. the same rule holds when the writer saves, when an owner saves, and when the article is drawn', () => {
  const md = '## Real\n\nWords here.\n\n## Empty list\n\n- \n\n## Next\n\n- item\n\n## Nothing\n';
  assert.equal(dropEmptyBlocksMd(md), '## Real\n\nWords here.\n\n## Next\n\n- item');
  assert.equal(bodyToSave('blog_post', md), '## Real\n\nWords here.\n\n## Next\n\n- item');
  assert.equal(bodyToSave('social_post', 'Short post'), 'Short post');
  assert.equal(articleHtmlOf({ body_html: '<h2>A</h2><ul></ul><h2>B</h2><p>x</p>' }), '<h2>B</h2><p>x</p>');
  assert.equal(markdownToHtml('## A\n\n## B\n\ntext'), '<h2>B</h2>\n<p>text</p>');
  assert.equal(cleanArticleHtml('<h2>A</h2><ul></ul><p>x</p>'), '<h2>A</h2><p>x</p>');
  assert.equal(cleanArticleHtml('<p>x</p><h2>A</h2><ul></ul>'), '<p>x</p>');
});

// ── 5 ──────────────────────────────────────────────────────────────────────────
const brief = { version: 22, saved_at: null, fields: {} };
const get = (b, api) => ({ offersAllowed: [{ words: 'Free spring yard check' }], services: [{ name: 'Mulch Installation' }, { name: 'Weekly Mowing' }], serviceArea: { cities: ['Bismarck'], note: 'x' } }[api]);

test('5. the offers a draft keeps are named as allowed ones, and the facts it relies on are on the row', () => {
  assert.equal(offersKeptWords('Book our free spring yard check this week.', ['Free spring yard check']), 'Kept: Free spring yard check, one of your allowed offers.');
  assert.equal(offersKeptWords('Nothing to offer here.', ['Free spring yard check']), null);
  assert.deepEqual(businessFactsOf(brief, get), { version: 22, saved_at: null, offers: ['Free spring yard check'], services: ['Mulch Installation', 'Weekly Mowing'], area: ['Bismarck'] });
  const row = normaliseContentRow({ ...base, body_markdown: 'Ask about our free spring yard check.' }, { brief: { version: 22, saved_at: null, fields: {} } });
  // No real Brief shape here: the row still carries the keys (null facts when the Brief cannot be read).
  assert.ok('business_facts' in row.detail && 'offers_note' in row.detail && 'season_note' in row.detail);
});

// ── 7 ──────────────────────────────────────────────────────────────────────────
test('7. a draft written for one season on a plan piece for another is flagged, and one that agrees is not', () => {
  const fall = 'Fall nitrogen timing: early September to mid-October. Fall fertilizer. Fall grubs. Winter is coming.';
  assert.equal(seasonNoteFor(fall, 12), 'Written for fall; this piece is planned for December. Rewrite or keep.');
  assert.equal(seasonNoteFor(fall, 10), null);
  assert.equal(seasonNoteFor('Getting your lawn ready for winter. Winter care. Winter wind. Winter snow. A free spring yard check in March.', 12), null);
  assert.equal(seasonNoteFor('A free spring yard check. A free spring yard check. A free spring yard check. winter winter', 12), null, 'a "spring yard check" is an offer, not a season');
  assert.equal(seasonOfText('hello there'), null);
  assert.equal(seasonNoteFor(fall, null), null);
});
