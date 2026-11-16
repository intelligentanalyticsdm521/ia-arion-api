// test/ida-website-changes.test.mjs - PLAN_IDA_WORK 7.6: changing a Website Studio website by
// asking IDA (lib/websiteBuilder/idaStudioChanges.js, studioWords.js, idaFactGuard.js, and the
// door in argusWebsite.js). Nothing reaches a database, a model or a website: every seam is stubbed.
//
// MUTATIONS (each turned this file red, then was restored; 16 Nov 2026):
//   1. siteRefusal without the isFreeSite check                       -> "a free website is never changed"
//   2. runWebsiteAction without the studioOnly check AND running the studio half on any site (either one alone
//      still refuses: two guards) -> "Approve is refused on a WordPress website"
//   3. idaLevelRefusal answering null for basic                       -> "IDA Basic never writes"
//   4. factProblems without the figures check                         -> "an invented price is refused"
//   5. factProblems without the review check                          -> "a review is never written"
//   6. applyWords without the before-words check                      -> "Approve refuses when the words changed since"
//   7. getRow's SQL without site_id = @s                              -> "pin (static): every ida_site_change statement ..."
//   8. websiteChangesOn true by default                               -> "the switch is off by default"
//   9. publishable() always true                                      -> "Approve does not publish when other changes are not live"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { argusWebsiteDeps, runWebsiteAction } from '../lib/websiteBuilder/argusWebsite.js';
import { idaStudioDeps, websiteChangesOn, changeIdFor, siteRefusal, idaLevelRefusal } from '../lib/websiteBuilder/idaStudioChanges.js';
import { readSlots, applyWords, newPageDoc, addMenuItem, removePage, richToPlain, plainToRich, NEVER_WIDGETS, SLOT_FIELDS } from '../lib/websiteBuilder/studioWords.js';
import { factProblems, problemWords, figuresIn } from '../lib/websiteBuilder/idaFactGuard.js';

const T = 'a0000001-0000-4000-8000-000000000001';
const T2 = 'a0000002-0000-4000-8000-000000000002';
const SITE = 'd0000001-0000-4000-8000-000000000001';
const WP = 'd0000003-0000-4000-8000-000000000003';

const W = (id, type, content) => ({ id, type, content });
function design() {
  return {
    schema: 'ia-design-site', version: 1, id: 'site', name: 'Acme Gutters', theme: { skin: 'signal', scheme: 'light', preset: 'simple' },
    header: [{ id: 'hdr-1', columns: [{ id: 'hc1', widgets: [W('ph', 'phone-hours', { phone: '555-0100', hours: 'Open Monday to Friday, 8 to 5', email: '' })] }] },
      { id: 'hdr-2', columns: [{ id: 'hc2', widgets: [W('menu', 'nav-menu', { label: 'Main', items: [{ label: 'Home', link: { href: '/' } }, { label: 'Contact', link: { href: '/contact/' } }] })] }] }],
    footer: [],
    pages: [
      { schema: 'ia-design', version: 1, mode: 'website', id: 'home', title: 'Home', meta: { slug: '' }, sections: [{ id: 's1', columns: [{ id: 'c1', widgets: [
        W('h1', 'heading', { text: 'Clean gutters, every season' }),
        W('t1', 'text', { body: '<p>We clear gutters in Pooler.</p>' }),
        W('t2', 'text', { body: '<p>See <a href="/x">this</a></p>' }),
        W('rev', 'testimonial', { quote: 'Great work', name: 'Ann' }),
        W('f1', 'form', { fields: [] }),
      ] }] }] },
      { schema: 'ia-design', version: 1, mode: 'website', id: 'contact', title: 'Contact', meta: { slug: 'contact' }, sections: [{ id: 's2', columns: [{ id: 'c2', widgets: [
        W('h2', 'heading', { text: 'Contact us' }),
        W('hrs', 'text', { body: '<p>Open Monday to Friday, 8 to 5</p>' }),
      ] }] }] },
    ],
  };
}

const SITES = [
  { site_id: SITE, tenant_id: T, domain: 'acme.example', arion_tier: 'pro', publish_mode: 'static', created_at: new Date('2026-01-01') },
  { site_id: WP, tenant_id: T2, domain: 'wp.example', arion_tier: 'pro', publish_mode: 'wordpress', created_at: new Date('2026-01-01') },
];

function stub({ on = true, ida = { decided: true, tier: 'advanced' }, answer = null, liveAfterSave = true, free = false, tier = 'pro' } = {}) {
  const savedA = { ...argusWebsiteDeps };
  const savedS = { ...idaStudioDeps };
  const rows = new Map();
  let current = design();
  let saveAt = new Date('2026-11-16T10:00:00Z');
  const log = { models: 0, puts: [], prompts: [], moved: [], sql: [] };
  Object.assign(argusWebsiteDeps, {
    getServicesPool: async () => ({}),
    listSites: async (_p, tenantId) => SITES.filter((s) => s.tenant_id === tenantId),
    readSite: async (_p, tenantId, siteId) => {
      const s = SITES.find((x) => x.tenant_id === tenantId && x.site_id === siteId);
      return s ? { ...s, ...(free ? { free_site: true, arion_tier: 'lite' } : {}) } : null;
    },
    purchasedArionTier: async () => ({ state: 'owned', tier: free ? 'lite' : tier }),
    loadBrandContext: async () => ({ business_name: 'Acme Gutters', location: 'Pooler' }),
  });
  let versions = [{ version_id: 10 }];
  Object.assign(idaStudioDeps, {
    env: { IDA_WEBSITE_CHANGES: on ? 'on' : '' },
    getEntitlements: async () => ({ decided: true, ida }),
    design: {
      getDesign: async () => ({ design_json: JSON.stringify(current), content_hash: 'h'.repeat(64), updated_at: saveAt }),
      putDesign: async (_p, a) => { log.puts.push(a); current = JSON.parse(a.text); versions = [{ version_id: versions[0].version_id + 1 }, ...versions]; return { content_hash: 'x' }; },
      listVersions: async () => versions,
    },
    lastLive: async () => ({ finished_at: liveAfterSave ? new Date('2026-11-16T11:00:00Z') : new Date('2026-11-16T09:00:00Z') }),
    loadServicePrices: async () => ({ ok: true, services: [{ name: 'Gutter cleaning', price: '$149', period: '' }, { name: 'Quote only', price: '' }] }),
    meterAndAudit: async ({ runCall }) => { await runCall(); return { ok: true, audit: {} }; },
    callModel: async ({ system, user }) => {
      log.models += 1; log.prompts.push({ system, user });
      const data = answer || { changes: [{ slot: 's2', words: 'Open Monday to Saturday, 7 to 5' }], summary: 'Hours changed.' };
      return { ok: true, data, inputTokens: 10, outputTokens: 10 };
    },
    saveRow: async (_p, r) => { rows.set(r.proposalId, { proposal_id: r.proposalId, tenant_id: r.tenantId, site_id: r.siteId, kind: r.kind, page_key: r.pageKey, page_title: r.pageTitle, changes_json: JSON.stringify(r.changes), diff_json: JSON.stringify(r.diff), status: 'proposed' }); },
    getRow: async (_p, t, s, id) => { const r = rows.get(id); return r && r.tenant_id === t && r.site_id === s ? r : null; },
    moveRow: async (_p, t, s, id, from, to, extra) => { log.moved.push([id, from, to, extra]); const r = rows.get(id); if (!r || r.tenant_id !== t || r.site_id !== s || r.status !== from) return 0; r.status = to; return 1; },
    listDrafts: async () => [...rows.values()].filter((r) => r.kind === 'page' && r.status === 'proposed').map((r) => ({ proposal_id: r.proposal_id, page_title: r.page_title })),
  });
  return {
    log, rows, get current() { return current; }, set current(v) { current = v; },
    restore() { Object.assign(argusWebsiteDeps, savedA); Object.assign(idaStudioDeps, savedS); },
  };
}

const body = (input, key = 'k-1', tenantId = T) => ({ tenantId, actor: { ownerUserId: null, ownerEmail: 'owner@acme.example' }, key, input });

/* ── studioWords: what IDA may change ─────────────────────────────────────── */

test('slots: words only; reviews, forms and rich text with links are never offered', () => {
  const { page, slots } = readSlots(design(), 'home');
  assert.equal(page.id, 'home');
  const ids = slots.map((s) => s.id);
  assert.ok(ids.some((i) => i.includes('|h1|text')));
  assert.ok(ids.some((i) => i.includes('|t1|body')));
  assert.ok(!ids.some((i) => i.includes('|t2|')), 'a text with a link is left alone');
  assert.ok(!ids.some((i) => i.includes('|rev|')), 'a testimonial is never a slot');
  assert.ok(!ids.some((i) => i.includes('|f1|')), 'a form is never a slot');
  assert.ok(slots.some((s) => s.where === 'Every page (header)' && s.label === 'Opening hours'));
  for (const t of NEVER_WIDGETS) assert.ok(!SLOT_FIELDS[t], `${t} has no slots`);
});

test('a page is found by its id, its title or its address', () => {
  assert.equal(readSlots(design(), 'Contact').page.id, 'contact');
  assert.equal(readSlots(design(), '/contact/').page.id, 'contact');
  assert.equal(readSlots(design(), 'nope').page, null);
});

test('rich text: plain words in and out by code', () => {
  assert.equal(richToPlain('<p>One</p><p>Two &amp; three</p>'), 'One\n\nTwo & three');
  assert.equal(richToPlain('<ul><li>x</li></ul>'), null);
  assert.equal(plainToRich('One\n\nTwo <b>'), '<p>One</p><p>Two &lt;b&gt;</p>');
});

test('Approve refuses when the words changed since (applyWords checks the before words)', () => {
  const d = design();
  const { slots } = readSlots(d, 'contact');
  const hrs = slots.find((s) => s.id.includes('|hrs|'));
  const ok = applyWords(d, [{ slot: hrs.id, before: hrs.words, after: 'Open every day' }]);
  assert.equal(ok.ok, true);
  assert.equal(d.pages[1].sections[0].columns[0].widgets[1].content.body, '<p>Open Monday to Friday, 8 to 5</p>', 'the input is not touched');
  const bad = applyWords(d, [{ slot: hrs.id, before: 'Something else', after: 'Open every day' }]);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.conflicts, [hrs.id]);
});

test('a new page: real prices only, the site\'s own form, and its menu item', () => {
  const doc = newPageDoc({ site: design(), title: 'Gutter Cleaning', slug: 'gutter-cleaning', words: { intro: 'We clean gutters.', whatWeDo: 'We clear and flush.' }, prices: [{ name: 'Gutter cleaning', price: '$149' }, { name: 'Quote only', price: '' }] });
  const text = JSON.stringify(doc);
  assert.match(text, /\$149/);
  assert.doesNotMatch(text, /Quote only/, 'a service with no price is not listed with a made-up one');
  assert.ok(doc.sections.some((s) => s.columns[0].widgets.some((w) => w.type === 'form')), 'the site\'s own form is copied');
  const m = addMenuItem(design(), { label: 'Gutter Cleaning', href: '/gutter-cleaning/' });
  assert.equal(m.added, true);
  assert.equal(m.site.header[1].columns[0].widgets[0].content.items.at(-1).label, 'Gutter Cleaning');
  const back = removePage({ ...m.site, pages: [...m.site.pages, doc] }, doc.id, '/gutter-cleaning/');
  assert.equal(back.removed, true);
  assert.equal(back.site.header[1].columns[0].widgets[0].content.items.length, 2);
});

/* ── the fact guard ───────────────────────────────────────────────────────── */

test('an invented price is refused; a figure from the request or the site is fine', () => {
  const known = 'Open Monday to Friday, 8 to 5\nChange our hours to 7 to 5, Monday to Saturday.';
  assert.deepEqual(factProblems('Open Monday to Saturday, 7 to 5', { known }), []);
  const p = factProblems('Gutter cleaning from $99', { known });
  assert.equal(p[0].kind, 'number');
  assert.equal(p[0].token, '99');
  assert.ok(factProblems('Call 555-0199', { known: 'Call 555-0100' }).some((x) => x.kind === 'number'));
  assert.deepEqual(factProblems('Call 555-0100', { known: 'Call 555-0100' }), []);
  assert.ok(factProblems('Over twenty years', { known }).some((x) => x.token.toLowerCase() === 'twenty'));
  assert.ok(figuresIn('$45.00').has('45'));
});

test('a review is never written, even when the request asks for one', () => {
  const known = 'Add a review from Ann saying we are great';
  for (const t of ['Rated 5 stars by our neighbors', '\u2605\u2605\u2605\u2605\u2605', '"They did a wonderful job" - Ann B', 'Our customers say we are the best', 'Read our Google reviews']) {
    assert.ok(factProblems(t, { known }).some((x) => x.kind === 'review'), t);
  }
  assert.deepEqual(factProblems('Rated 5 stars on Google', { known: 'Rated 5 stars on Google', before: 'Rated 5 stars on Google' }).filter((x) => x.kind === 'review'), [], 'words the slot already had may stay');
  assert.match(problemWords([{ kind: 'review', token: 'x' }]), /never writes reviews/);
});

test('claims, free offers, emails and links need the business\'s own word', () => {
  assert.ok(factProblems('Fully licensed and insured', { known: '' }).some((x) => x.kind === 'claim'));
  assert.deepEqual(factProblems('Fully licensed', { known: 'We are licensed in Georgia' }).filter((x) => x.kind === 'claim'), []);
  assert.ok(factProblems('Get a free estimate', { known: '' }).some((x) => x.kind === 'offer'));
  assert.ok(factProblems('Write to hi@other.example', { known: '' }).some((x) => x.kind === 'email'));
  assert.ok(factProblems('Visit www.other.com', { known: '' }).some((x) => x.kind === 'link'));
  assert.doesNotMatch(problemWords([{ kind: 'number', token: '9' }]), /\u2014|\u2013/, 'no em or en dashes');
});

/* ── the switch, the plan, the website kind ───────────────────────────────── */

test('the switch is off by default', () => {
  assert.equal(websiteChangesOn({}), false);
  assert.equal(websiteChangesOn({ IDA_WEBSITE_CHANGES: 'on' }), true);
  assert.equal(siteRefusal(SITES[0], {}).error, 'fast_website');
});

test('switch off: a Website Studio website is refused as before, nothing read or asked', async () => {
  const s = stub({ on: false });
  try {
    const out = await runWebsiteAction('website.change_text', body({ pageId: 'contact', instruction: 'Change the hours' }));
    assert.equal(out.error, 'fast_website');
    assert.equal(s.log.models, 0);
  } finally { s.restore(); }
});

test('a free website is never changed', async () => {
  const s = stub({ free: true, tier: 'pro' });
  try {
    assert.equal(siteRefusal({ ...SITES[0], free_site: true, arion_tier: 'lite' }, { IDA_WEBSITE_CHANGES: 'on' }).error, 'free_website');
    argusWebsiteDeps.purchasedArionTier = async () => ({ state: 'owned', tier: 'pro' });
    const out = await runWebsiteAction('website.change_text', body({ pageId: 'contact', instruction: 'Change the hours' }));
    assert.equal(out.ok, false);
    assert.equal(out.error, 'free_website');
    assert.equal(s.log.models, 0);
  } finally { s.restore(); }
});

test('IDA Basic never writes (Standard is refused too)', async () => {
  const s = stub({ ida: { decided: true, tier: 'basic' } });
  try {
    const out = await runWebsiteAction('website.change_text', body({ pageId: 'contact', instruction: 'Change the hours' }));
    assert.equal(out.error, 'ida_basic_only');
    assert.equal(s.log.models, 0);
    assert.equal((await idaLevelRefusal(T)).status, 403);
  } finally { s.restore(); }
  const s2 = stub({ tier: 'standard' });
  try {
    const out = await runWebsiteAction('website.change_text', body({ pageId: 'contact', instruction: 'Change the hours' }));
    assert.equal(out.error, 'plan_too_low');
  } finally { s2.restore(); }
});

test('Approve is refused on a WordPress website (never published from Ask IDA)', async () => {
  const s = stub();
  try {
    const out = await runWebsiteAction('website.approve', body({ proposalId: changeIdFor(T2, 'website.change_text', 'k') }, 'k-2', T2));
    assert.equal(out.ok, false);
    assert.equal(out.error, 'not_studio');
    assert.equal(s.log.puts.length, 0);
  } finally { s.restore(); }
});

/* ── propose, approve, undo, no ───────────────────────────────────────────── */

test('change: proposes the words, stores them, changes nothing on the website', async () => {
  const s = stub();
  try {
    const out = await runWebsiteAction('website.change_text', body({ pageId: 'contact', instruction: 'Change our hours on the Contact page to 7 to 5, Monday to Saturday.' }));
    assert.equal(out.ok, true, out.summary);
    assert.equal(s.log.models, 1);
    assert.doesNotMatch(s.log.prompts[0].user, /\|hrs\|/, 'slot ids never reach the model');
    assert.equal(s.log.puts.length, 0, 'nothing saved to the design');
    assert.equal(out.data.approvable, true);
    assert.equal(out.data.diff[0].before, 'Open Monday to Friday, 8 to 5');
    assert.equal(out.data.diff[0].after, 'Open Monday to Saturday, 7 to 5');
    assert.match(out.summary, /Here is the change for the Contact page/);
    // a repeat of the key answers the stored proposal and asks no model again
    const again = await runWebsiteAction('website.change_text', body({ pageId: 'contact', instruction: 'whatever' }));
    assert.equal(again.data.proposalId, out.data.proposalId);
    assert.equal(s.log.models, 1);
  } finally { s.restore(); }
});

test('an invented fact from the model is refused before anyone is asked', async () => {
  const s = stub({ answer: { changes: [{ slot: 's2', words: 'Open Monday to Saturday, 6 to 9. Rated 5 stars.' }] } });
  try {
    const out = await runWebsiteAction('website.change_text', body({ pageId: 'contact', instruction: 'Change our hours to Monday to Saturday' }));
    assert.equal(out.ok, false);
    assert.equal(out.error, 'unbacked_fact');
    assert.equal(s.rows.size, 0, 'not stored');
  } finally { s.restore(); }
});

test('Approve: Website Studio\'s own save (a kept version by IDA for the owner), then the Portal publishes', async () => {
  const s = stub();
  try {
    const p = await runWebsiteAction('website.change_text', body({ pageId: 'contact', instruction: 'Change our hours to 7 to 5, Monday to Saturday' }));
    const out = await runWebsiteAction('website.approve', body({ proposalId: p.data.proposalId }, 'k-a'));
    assert.equal(out.ok, true, out.summary);
    assert.equal(s.log.puts.length, 1);
    assert.equal(s.log.puts[0].kind, 'save');
    assert.equal(s.log.puts[0].by, 'IDA for owner@acme.example');
    assert.equal(s.log.puts[0].baseHash, 'h'.repeat(64), 'conditional on the design IDA read');
    assert.match(JSON.stringify(s.current), /Open Monday to Saturday, 7 to 5/);
    assert.deepEqual(out.data.publish, { siteId: SITE, env: 'production' });
    assert.equal(out.undo.kind, 'website.undo_change');
    assert.equal(out.data.versionBefore, '10');
    // twice is refused
    const twice = await runWebsiteAction('website.approve', body({ proposalId: p.data.proposalId }, 'k-b'));
    assert.equal(twice.error, 'already_approved');
    // Undo: the words back, as a kept version (restore)
    const undo = await runWebsiteAction('website.undo_change', body({ proposalId: p.data.proposalId }, 'k-u'));
    assert.equal(undo.ok, true, undo.summary);
    assert.equal(s.log.puts[1].kind, 'restore');
    assert.match(JSON.stringify(s.current), /Open Monday to Friday, 8 to 5/);
  } finally { s.restore(); }
});

test('Approve does not publish when other changes are not live', async () => {
  const s = stub({ liveAfterSave: false });
  try {
    const p = await runWebsiteAction('website.change_text', body({ pageId: 'contact', instruction: 'Change our hours to 7 to 5, Monday to Saturday' }));
    const out = await runWebsiteAction('website.approve', body({ proposalId: p.data.proposalId }, 'k-a'));
    assert.equal(out.ok, true);
    assert.equal(out.data.publish, null);
    assert.match(out.summary, /not live yet/);
  } finally { s.restore(); }
});

test('Approve refuses when the owner changed those words since', async () => {
  const s = stub();
  try {
    const p = await runWebsiteAction('website.change_text', body({ pageId: 'contact', instruction: 'Change our hours to 7 to 5, Monday to Saturday' }));
    const d = design(); d.pages[1].sections[0].columns[0].widgets[1].content.body = '<p>Closed for winter</p>';
    s.current = d;
    const out = await runWebsiteAction('website.approve', body({ proposalId: p.data.proposalId }, 'k-a'));
    assert.equal(out.error, 'page_changed');
    assert.equal(s.log.puts.length, 0);
  } finally { s.restore(); }
});

test('a new page: proposed with real prices, approved into the design and the menu, undone again', async () => {
  const s = stub({ answer: { intro: 'We clean gutters in Pooler.', whatWeDo: 'We clear the gutters and flush the downspouts.' } });
  try {
    const p = await runWebsiteAction('website.add_page', body({ title: 'Gutter Cleaning', instruction: 'Add a page for gutter cleaning' }));
    assert.equal(p.ok, true, p.summary);
    assert.equal(p.data.newPage, true);
    assert.match(p.summary, /A new page, Gutter Cleaning, is ready to look at/);
    assert.ok(p.data.diff.some((r) => r.label === 'Main menu'));
    const pages = await runWebsiteAction('website.pages', body({}, null));
    assert.equal(pages.data.drafts[0].title, 'Gutter Cleaning', 'a page kept as a draft is listed for IDA');
    const ok = await runWebsiteAction('website.approve', body({ proposalId: p.data.proposalId }, 'k-a'));
    assert.equal(ok.ok, true, ok.summary);
    assert.equal(s.current.pages.at(-1).title, 'Gutter Cleaning');
    assert.match(JSON.stringify(s.current.pages.at(-1)), /\$149/);
    const undo = await runWebsiteAction('website.undo_change', body({ proposalId: p.data.proposalId }, 'k-u'));
    assert.equal(undo.ok, true, undo.summary);
    assert.equal(s.current.pages.length, 2);
  } finally { s.restore(); }
});

test('No throws the proposal away; it can no longer be approved', async () => {
  const s = stub();
  try {
    const p = await runWebsiteAction('website.change_text', body({ pageId: 'contact', instruction: 'Change our hours to 7 to 5, Monday to Saturday' }));
    const no = await runWebsiteAction('website.discard_change', body({ proposalId: p.data.proposalId }, 'k-n'));
    assert.equal(no.ok, true);
    const out = await runWebsiteAction('website.approve', body({ proposalId: p.data.proposalId }, 'k-a'));
    assert.equal(out.error, 'not_proposed');
  } finally { s.restore(); }
});

test('only this business\'s proposal: another business cannot approve it', async () => {
  const s = stub();
  try {
    const p = await runWebsiteAction('website.change_text', body({ pageId: 'contact', instruction: 'Change our hours to 7 to 5, Monday to Saturday' }));
    SITES.push({ site_id: 'd0000009-0000-4000-8000-000000000009', tenant_id: T2.replace('2', '9'), publish_mode: 'static', arion_tier: 'pro', created_at: new Date() });
    const other = await runWebsiteAction('website.approve', body({ proposalId: p.data.proposalId }, 'k-x', T2.replace('2', '9')));
    assert.equal(other.error, 'proposal_not_found');
    assert.equal(s.log.puts.length, 0);
  } finally { SITES.pop(); s.restore(); }
});

test('pin (static): every ida_site_change statement names the business and the site', () => {
  const src = fs.readFileSync(new URL('../lib/websiteBuilder/idaStudioChanges.js', import.meta.url), 'utf8');
  const qs = [...src.matchAll(/`([^`]*\$\{TABLE\}[^`]*)`/g)].map((m) => m[1]);
  assert.ok(qs.length >= 4);
  for (const q of qs) {
    assert.match(q, /tenant_id = @t\b/, q);
    assert.match(q, /site_id = @s\b/, q);
  }
});
