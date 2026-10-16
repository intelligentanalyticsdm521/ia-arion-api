// The guardrail library (lib/team/guardrails.js): four hard rules that run in
// code before anything an agent wrote goes out. One block per rule; each
// block has a test named "MUTATION guard" that goes red when that rule is
// switched off.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GUARDRAILS, RULES, checkContent, guardrailContext, guardBeforePublish, heldSentence, plainWords, phrases,
} from '../lib/team/guardrails.js';

const brief = {
  version: 3,
  borrowed: { businessName: 'Summit Lawn & Landscape' },
  fields: {
    doNotSay: { set: true, value: 'cheap\nbudget option; no-brainer' },
    noGoList: { set: true, value: 'same-day service, licensed in Texas' },
    competitors: { set: true, value: ['GreenCo Lawn'] },
    offersAllowed: { set: true, value: [{ words: '10% off your first mow' }] },
    proofAllowed: { set: true, value: [{ words: 'award-winning team (Best of Plano 2025)' }] },
    namesYouMayMention: { set: true, value: ['Pat Moore'] },
    serviceArea: { set: true, value: { cities: ['Plano', 'Frisco'] } },
  },
  catalog_services: { available: true, items: [{ offering_id: 'a', name: 'Snow removal', mention: false }, { offering_id: 'b', name: 'Mowing', mention: true }] },
};
const ctx = (extra = {}) => guardrailContext(brief, extra);
const rulesHit = (text, c = ctx()) => checkContent(text, c).hits.map((h) => h.rule);

test('the library has exactly the four rules', () => {
  assert.deepEqual([...GUARDRAILS], ['no_negative_wording', 'on_brand', 'no_forbidden_claims', 'confidentiality']);
  for (const r of GUARDRAILS) assert.equal(typeof RULES[r], 'function');
});

test('clean words pass every rule', () => {
  const r = checkContent('Spring is here in Plano. Our crew at Summit Lawn & Landscape can get your yard ready for summer.', ctx());
  assert.deepEqual(r, { ok: true, hits: [] });
});

/* ── no_negative_wording ─────────────────────────────────────────────── */

test('no_negative_wording: running others down, insults and swearing are held', () => {
  assert.deepEqual(rulesHit('Unlike other contractors, we show up.'), ['no_negative_wording']);
  assert.deepEqual(rulesHit('The other guys are a total rip-off.'), ['no_negative_wording']);
  assert.deepEqual(rulesHit("Don't trust anyone else with your lawn."), ['no_negative_wording']);
  assert.deepEqual(rulesHit('That was a damn good mow.'), ['no_negative_wording']);
});

test('no_negative_wording: ordinary words are not caught (no false alarm on "hello" or "assess")', () => {
  assert.deepEqual(rulesHit('Hello! We assess every yard before we start.'), []);
});

test('MUTATION guard: no_negative_wording holds "the worst lawn crews"', () => {
  const r = checkContent('Tired of the worst lawn crews in town?', ctx());
  assert.equal(r.ok, false);
  assert.equal(r.hits[0].rule, 'no_negative_wording');
  assert.match(r.hits[0].words, /negative wording \("worst"\)/);
});

/* ── on_brand ─────────────────────────────────────────────────────────── */

test('on_brand: a word the Brief says never to use is held', () => {
  const r = checkContent('Our cheap mowing plans start in May.', ctx());
  assert.deepEqual(r.hits.map((h) => h.rule), ['on_brand']);
  assert.match(r.hits[0].words, /"cheap" is on the words never to use/);
});

test("on_brand: a competitor's name and a service the owner hid are held", () => {
  assert.deepEqual(rulesHit('Switching from GreenCo Lawn is easy.'), ['on_brand']);
  assert.deepEqual(rulesHit('Book your snow removal now.'), ['on_brand']);
  assert.deepEqual(rulesHit('Book your mowing now.'), []);
});

test('on_brand: shouting and a pile of exclamation marks are held', () => {
  assert.deepEqual(rulesHit('BOOK YOUR SPRING CLEANUP TODAY.'), ['on_brand']);
  assert.deepEqual(rulesHit('Spring is here!!'), ['on_brand']);
  assert.deepEqual(rulesHit('Spring is here! Call us.'), []);
});

test('MUTATION guard: on_brand holds a phrase from doNotSay', () => {
  const r = checkContent('It is a no-brainer for busy families.', ctx());
  assert.equal(r.ok, false);
  assert.equal(r.hits[0].rule, 'on_brand');
});

/* ── no_forbidden_claims ─────────────────────────────────────────────── */

test('no_forbidden_claims: a claim the Brief rules out is held', () => {
  const r = checkContent('We offer same-day service across Plano.', ctx());
  assert.deepEqual(r.hits.map((h) => h.rule), ['no_forbidden_claims']);
  assert.match(r.hits[0].words, /ruled out in your business details/);
});

test('no_forbidden_claims: a promised place on Google, a guarantee and an unapproved offer are held', () => {
  assert.deepEqual(rulesHit('We will get you to the first page of Google.'), ['no_forbidden_claims']);
  assert.deepEqual(rulesHit('Every mow is guaranteed.'), ['no_forbidden_claims']);
  assert.deepEqual(rulesHit('Get 25% off this week.'), ['no_forbidden_claims']);
  assert.deepEqual(rulesHit('One of our customers said we were the best they ever had.'), ['no_forbidden_claims']);
});

test('no_forbidden_claims: the offer and proof the Brief allows go out', () => {
  assert.deepEqual(rulesHit('New customers get 10% off your first mow.'), []);
  assert.deepEqual(rulesHit('Meet our award-winning team (Best of Plano 2025).'), []);
});

test('no_forbidden_claims: a price is held in public words and allowed in a private message about the amount', () => {
  assert.deepEqual(rulesHit('Mowing starts at $45.'), ['no_forbidden_claims']);
  assert.deepEqual(rulesHit('Your balance is $45.', ctx({ audience: 'private', allowPrices: true })), []);
});

test('MUTATION guard: no_forbidden_claims holds a ranking promise', () => {
  const r = checkContent('You will be number one on Google within a month.', ctx());
  assert.equal(r.ok, false);
  assert.equal(r.hits[0].rule, 'no_forbidden_claims');
});

/* ── confidentiality ─────────────────────────────────────────────────── */

test("confidentiality: a customer's name, address and what they paid are held in public words", () => {
  assert.deepEqual(rulesHit('Our client Dana Ruiz loved her new patio.'), ['confidentiality']);
  assert.deepEqual(rulesHit('We just finished a patio at 1420 Oak Ridge Dr.'), ['confidentiality']);
  assert.deepEqual(rulesHit('The homeowner paid £300 for the work.', ctx()).includes('confidentiality'), true);
  assert.deepEqual(rulesHit('The Hartley family has a new lawn.'), ['confidentiality']);
});

test('confidentiality: names the owner allows, the business and its towns are never held', () => {
  assert.deepEqual(rulesHit('Our customer Pat Moore said yes to this photo.'), []);
  assert.deepEqual(rulesHit('The Plano home of Summit Lawn & Landscape.'), []);
});

test('confidentiality: the people a piece is about are protected by name', () => {
  assert.deepEqual(rulesHit('Thanks to Jordan Lee for the kind words.', ctx({ customerNames: ['Jordan Lee'] })), ['confidentiality']);
});

test('confidentiality: in a private message the addressee may be named and given their own details', () => {
  const c = ctx({ audience: 'private', addressee: 'Dana Ruiz', addresseeEmail: 'dana@example.com', addresseeAddresses: ['1420 Oak Ridge Dr'] });
  assert.deepEqual(rulesHit('Hi Dana Ruiz, we will be at 1420 Oak Ridge Dr on Tuesday. Reply to dana@example.com.', c), []);
  // ...but never another customer.
  assert.deepEqual(rulesHit('Hi Dana, our client Sam Price had the same issue.', c), ['confidentiality']);
});

test("confidentiality: a customer's own email or phone is held; the business's own number goes out", () => {
  assert.deepEqual(rulesHit('Reach Jo at jo@example.com.', ctx({ customerContacts: ['jo@example.com'] })), ['confidentiality']);
  assert.deepEqual(rulesHit('Call us at 555-123-4567.'), []);
  assert.deepEqual(rulesHit('Call us at 555-123-4567.', ctx({ ownPhones: ['(555) 123-4567'] })), []);
  assert.deepEqual(rulesHit('Call 555-987-6543 today.', ctx({ ownPhones: ['(555) 123-4567'] })), ['confidentiality']);
});

test('MUTATION guard: confidentiality holds "our client Dana Ruiz"', () => {
  const r = checkContent('Our client Dana Ruiz loved it.', ctx());
  assert.equal(r.ok, false);
  assert.equal(r.hits[0].rule, 'confidentiality');
  assert.match(r.hits[0].words, /never go into public words/);
});

/* ── reading the words, and the publish wrapper ──────────────────────── */

test('HTML and markdown are read as the words a reader sees', () => {
  assert.equal(plainWords('<p>Hi <b>there</b></p>'), 'Hi there');
  assert.equal(plainWords('## Rank #1'), 'Rank #1');
  assert.deepEqual(rulesHit({ title: 'Spring', body_markdown: '**Unlike other contractors**, we call back.' }), ['no_negative_wording']);
  assert.deepEqual(phrases('a\nbb; cc, dd'), ['bb', 'cc', 'dd']);
});

test('the held sentence says every rule that fired', () => {
  const r = checkContent('The worst crews charge $99.', ctx());
  assert.match(heldSentence(r.hits), /^Held before it went out: This uses negative wording/);
  assert.equal(heldSentence([]), null);
});

test('guardBeforePublish: clear words go out; a fired rule stops them with the sentence', async () => {
  const briefFor = async () => ({ ok: true, brief });
  assert.deepEqual((await guardBeforePublish({ tenantId: 't', content: 'Spring is here in Plano.', briefFor })).ok, true);
  const held = await guardBeforePublish({ tenantId: 't', content: 'Switch from GreenCo Lawn.', briefFor });
  assert.equal(held.ok, false);
  assert.equal(held.reason, 'guardrail');
  assert.match(held.words, /competitor/);
});

test('guardBeforePublish: an unreadable Brief stops a role going out by itself, and runs the platform rules for a person', async () => {
  const briefFor = async () => ({ ok: false, error: 'down' });
  const auto = await guardBeforePublish({ tenantId: 't', content: 'Spring is here.', briefFor, requireBrief: true });
  assert.equal(auto.ok, false);
  assert.equal(auto.reason, 'brief_unreadable');
  const person = await guardBeforePublish({ tenantId: 't', content: 'Spring is here.', briefFor });
  assert.equal(person.ok, true);
  const personHeld = await guardBeforePublish({ tenantId: 't', content: 'The other guys are crooks.', briefFor });
  assert.equal(personHeld.reason, 'guardrail');
  const throws = await guardBeforePublish({ tenantId: 't', content: 'ok', briefFor: async () => { throw new Error('x'); }, requireBrief: true });
  assert.equal(throws.reason, 'brief_unreadable');
});
