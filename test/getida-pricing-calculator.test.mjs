// test/getida-pricing-calculator.test.mjs: getida.ai Pricing, SPARK as approved and Monthly or Yearly on every tab
// (Brandon, 15 Nov 2026: "the spark pricing is still not updated correctly with the slider and the leads" and "we have
// an about 10% off when you pay yearly ... so you can see the price differences between the monthly price and the
// annual price per month ... that's IDA AI pricing").
//   - SPARK is Website Studio's Plan calculator with the approved table (knowledge-base
//     SCOPE_SPARK_PLANS_SIGNUP_2026-11-12 section 1): Free, the slider 5k to 500k, Standard / Pro / Business on top,
//     the three Leads cards with none picked; its sums give the scope's price examples.
//   - Every yearly price is 12 x monthly less 10% (the real catalog prices are exactly that), shown a month.
//   - Every product tab has the Monthly / Yearly switch; FORGE's on HESTIA; FORGE's project prices do not change.
//   - Start buttons carry the plan and the period sign-up reads (and SPARK's volume and Leads).
//   - Gate D: every pre-v5 SPARK compare row is still there, but the two the 12 Nov approval dropped.
//   - catalog-prices: the book from the sign-up catalog, with the differences said.
//   - The real Website Studio compiler draws it (when rv-portal is beside this repo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSite, PRICE_BOOK, START, money, perMonth } from '../scripts/dev/getida-site/design.mjs';
import { bookFromCatalogs } from '../scripts/dev/getida-site/catalog-prices.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMG = { mark: { src: 'data:image/webp;base64,MARK', alt: 'IDA AI' }, hero: { src: 'data:image/webp;base64,HERO' }, icon: { src: 'data:image/webp;base64,ICON' }, cta: { src: 'data:image/webp;base64,CTA', alt: 'IDA AI' } };
const site = buildSite(IMG);
const pricing = site.pages.find((p) => p.id === 'pricing');
const walk = (list, out = []) => { (list ?? []).forEach((x) => { out.push(x); walk(x.children, out); }); return out; };
const widgetsOf = (sections) => sections.flatMap((s) => s.columns.flatMap((c) => walk(c.widgets)));
const tabs = widgetsOf(pricing.sections).find((x) => x.type === 'tabs' && x.label === 'Product tabs');
const panel = (id) => tabs.children.find((c) => c.style.cssId === id);
const inPanel = (id) => walk([panel(id)]);
const calc = inPanel('spark').find((x) => x.type === 'plan-calculator' && x.options.layout === 'calculator');
const C = calc.content;

/* The approved table, typed here from the scope (never read from the code under test). */
const APPROVED = [
  ['5k', 5000, 1000, 100, 19.99, 215.89], ['10k', 10000, 2500, 150, 29.99, 323.89], ['15k', 15000, 5000, 200, 39.99, 431.89],
  ['25k', 25000, 10000, 300, 59.99, 647.89], ['50k', 50000, 20000, 500, 89.99, 971.89], ['100k', 100000, 40000, 1000, 129.99, 1403.89],
  ['150k', 150000, 60000, 1500, 169.99, 1835.89], ['250k', 250000, 100000, 2500, 229.99, 2483.89], ['350k', 350000, 140000, 3500, 299.99, 3239.89],
  ['500k', 500000, 200000, 5000, 399.99, 4319.89]];
const c2 = (x) => Math.round(x * 100) / 100;
/** The calculator's sum for a choice, from the widget's own data: the slider's price + the plan's fee + the Leads card. */
const sum = (step, plan, extra, year) => {
  const s = C.steps.find((r) => r.key === step);
  const p = C.plans.find((r) => r.key === plan);
  const x = C.extras.find((r) => r.key === extra);
  const m = c2(s.monthly + p.monthly + (x ? x.monthly : 0));
  const y = c2(s.yearly + p.yearly + (x ? x.yearly : 0));
  return year ? y : m;
};

test('SPARK: the slider steps are the approved table, amounts and prices, 5k to 500k', () => {
  assert.deepEqual(C.steps.map((s) => [s.key, s.a1, s.a2, s.a3, s.monthly, s.yearly]), APPROVED);
  assert.deepEqual([C.amount1, C.amount2, C.amount3, C.amount3Off], ['emails a month', 'contacts', 'texts a month', 'texts a month, with Pro or Business']);
  assert.equal(C.showFree, true, 'Free first');
  assert.match(C.freeLines, /^500 contacts and 1,000 emails a month\n/);
  assert.match(C.freeNo, /No inbox and no texts/);
});

test('SPARK: Standard / Pro / Business are +$0 / +$49.99 / +$99.99 on top, features only, Pro picked at the start', () => {
  assert.deepEqual(C.plans.map((p) => [p.key, p.monthly, p.yearly, p.a3]), [['standard', 0, 0, false], ['pro', 49.99, 539.89, true], ['business', 99.99, 1079.89, true]]);
  for (const p of C.plans) assert.doesNotMatch(p.lines, /contacts|emails a month/i, `${p.name} lists features, never amounts`);
  assert.equal(C.startPlan, 'pro');
});

test('SPARK: the slider math gives the scope\'s price examples, monthly and yearly', () => {
  for (const [step, plan, m, y] of [['5k', 'standard', 19.99, 215.89], ['5k', 'pro', 69.98, 755.78], ['25k', 'pro', 109.98, 1187.78], ['50k', 'business', 189.98, 2051.78], ['500k', 'business', 499.98, 5399.78]]) {
    assert.equal(sum(step, plan, '', false), m, `${step} ${plan} monthly`);
    assert.equal(sum(step, plan, '', true), y, `${step} ${plan} yearly`);
  }
  // Every step with every plan: the volume price plus the flat fee.
  for (const [step, , , , m] of APPROVED) for (const [plan, fee] of [['standard', 0], ['pro', 49.99], ['business', 99.99]]) assert.equal(sum(step, plan, '', false), c2(m + fee));
});

test('SPARK: the Leads cards, none picked, each adds its own price', () => {
  assert.deepEqual(C.extras.map((x) => [x.key, x.name, x.monthly, x.yearly, x.included]), [
    ['essentials', 'Leads Essentials', 49.99, 539.89, '50 leads a month'], ['growth', 'Leads Growth', 99.99, 1079.89, '100 leads a month'], ['authority', 'Leads Authority', 149.99, 1619.89, '150 leads a month']]);
  assert.equal('startExtra' in C, false, 'none is picked when the page opens');
  assert.equal(sum('25k', 'pro', 'growth', false), 209.97);
  assert.equal(sum('25k', 'pro', 'growth', true), 2267.67);
  assert.equal(sum('5k', 'standard', 'authority', false), 169.98);
  for (const x of C.extras) assert.match(x.lines, /^# Lead Generation\n[\s\S]*\n# SPARK Enhancements\n/, `${x.name}: the approved two sections`);
});

test('yearly is 10% off: every yearly price is 12 x monthly less 10%, and each card shows it a month', () => {
  const pairs = [];
  for (const k of ['ARION', 'OLIVER', 'STELLA', 'ARGUS', 'HESTIA', 'SEO']) for (const [key, [m, y]] of Object.entries(PRICE_BOOK[k])) pairs.push([`${k} ${key}`, m, y]);
  for (const r of PRICE_BOOK.SPARK.volumes) pairs.push([`SPARK ${r[0]}`, r[4], r[5]]);
  for (const [key, [m, y]] of [...Object.entries(PRICE_BOOK.SPARK.tiers), ...Object.entries(PRICE_BOOK.SPARK.leads)]) pairs.push([`SPARK ${key}`, m, y]);
  for (const [nm, m, y] of pairs) assert.equal(y, Math.floor(m * 12 * 0.9 * 100 + 1e-6) / 100, nm);
  // The cards: on Yearly, the price a month (yearly / 12) and the yearly amount under it.
  const cards = widgetsOf(pricing.sections).filter((x) => x.type === 'price-table' && x.content.yearPrice);
  assert.ok(cards.length >= 12 + 4 + 3 + 3, `${cards.length} cards with a yearly price`);
  for (const c of cards) {
    const m = Number(c.content.price.replace(/[$,]/g, ''));
    if (!m) { assert.equal(c.content.yearPrice, '$0', c.content.name); continue; }
    const y = Number(/billed \$([\d,.]+) a year/.exec(c.content.yearPeriod)[1].replace(/,/g, ''));
    assert.equal(c.content.yearPrice, money(perMonth(y)), c.content.name);
    assert.equal(y, Math.floor(m * 12 * 0.9 * 100 + 1e-6) / 100, c.content.name);
  }
  assert.equal(money(perMonth(539.89)), '$44.99');
  assert.equal(money(perMonth(1890)), '$157.50');
});

test('every product tab has the Monthly / Yearly switch; FORGE has it on HESTIA, and its project prices do not change', () => {
  const sw = (ws) => ws.filter((x) => x.type === 'plan-calculator' && x.options.layout === 'switch');
  for (const id of ['arion', 'spark', 'oliver', 'stella', 'argus']) assert.equal(sw(inPanel(id)).length, 1, id);
  const forge = inPanel('forge');
  const hestia = forge.find((x) => x.style?.cssId === 'hestia');
  assert.equal(sw(walk([hestia])).length, 1, 'the switch sits on HESTIA');
  assert.equal(sw(forge).length, 1, 'one switch on the FORGE tab');
  for (const id of ['data', 'visual-analytics']) {
    const cards = walk([forge.find((x) => x.style?.cssId === id)]).filter((x) => x.type === 'price-table');
    assert.ok(cards.length >= 3, id);
    for (const c of cards) assert.equal(c.content.yearPrice, undefined, `${id} ${c.content.name}: one price`);
  }
  // Every Price table on the ARION, OLIVER, STELLA and ARGUS tabs (SEO included) and HESTIA has its yearly price.
  for (const id of ['arion', 'oliver', 'stella', 'argus']) for (const c of inPanel(id).filter((x) => x.type === 'price-table')) assert.ok(c.content.yearPrice, `${id} ${c.content.name}`);
  for (const c of walk([hestia]).filter((x) => x.type === 'price-table')) assert.ok(c.content.yearPrice, `HESTIA ${c.content.name}`);
});

test('the header says how each product is priced (v5), never "four plans on every product"', () => {
  const t = JSON.stringify(pricing);
  assert.match(t, /Start free\. Pay for what you use\. AI on every plan\./);
  assert.doesNotMatch(t, /Four plans on every product|per product\. ARGUS/);
  assert.match(t, />10% off<\/strong> when you pay yearly/);
});

test('Start buttons carry the plan and the period sign-up reads; SPARK also its volume and Leads', () => {
  const cards = (id) => inPanel(id).filter((x) => x.type === 'price-table' && ['Free', 'Standard', 'Pro', 'Business'].includes(x.content.name));
  for (const [id, free] of [['arion', 'free'], ['oliver', 'lite'], ['stella', 'free'], ['argus', 'free']]) {
    assert.deepEqual(cards(id).map((c) => c.content.link.href), [free, 'standard', 'pro', 'business'].map((p) => `${START}?platform=${id}&plan=${p}&billing=monthly`), id);
    assert.deepEqual(cards(id).map((c) => c.content.yearLink.href), [free, 'standard', 'pro', 'business'].map((p) => `${START}?platform=${id}&plan=${p}&billing=annual`), id);
  }
  assert.equal(C.link.href, `${START}?platform=spark&plan={plan}&volume={step}&leads={extra}&billing={billing}`);
  assert.equal(C.freeLink.href, `${START}?platform=spark&plan=free&leads={extra}&billing={billing}`);
});

test('Gate D: every pre-v5 SPARK compare row is still there, but the two the 12 Nov approval dropped', () => {
  const PRE_V5 = ['Contacts included', 'Contacts, lists and import', 'Companies, custom fields, lifecycle, merge', 'Segments, auto-tag, routing', '360 view, health score, scoring rules', 'Forms and QR codes', 'Lead sources and visitor tracking', 'Landing pages', 'Emails a month included', 'Campaigns and templates', 'Your own sending domain', 'More senders and mailboxes (sales@, admin@)', 'Scheduling and deliverability', 'Newsletter Studio', 'Email Studio and A/B tests', 'Texts a month included', 'Conversations inbox', 'Journeys', 'Workflows, tasks and webhooks', 'Approvals, anomaly alerts, re-score steps', 'Pipelines, deals and forecast', 'Proposals from the deal, sales booking page, call list', 'Rep forecast, win/loss, manager approvals, auto-assign, attribution', 'AI deal assistant', 'Reviews hub', 'Referral program and referral partners', 'NPS surveys', 'Growth scorecard', 'Growth Strategist: first plan each month, plus a monthly review', 'Multiple locations', 'IDA Basic: reads your data and content, answers and basic insights', 'IDA Advanced: writes your content, runs agents you schedule', 'IDA Ultra: deep analysis, comes to you, your full AI consultant', 'AI usage included', 'SPARK agent: Bulk Marketing, Promotions'];
  // Brandon, 12 Nov 2026: "The difference between the standard/pro/business plans shouldn't really be contacts and emails."
  const APPROVED_DROPS = ['Contacts included', 'Emails a month included'];
  const html = inPanel('spark').find((x) => x.type === 'html').content.code;
  const rows = [...html.matchAll(/<tr><td>([^<]+)/g)].map((m) => m[1]);
  // Brandon, 16-17 Nov 2026: the Growth Strategist is SPARK's manager, the Growth Manager (IDA Ultra): renamed, not dropped.
  const APPROVED_RENAMES = { 'Growth Strategist: first plan each month, plus a monthly review': 'Growth Manager (IDA Ultra): first plan each month, plus a monthly review' };
  for (const [was, now] of Object.entries(APPROVED_RENAMES)) { assert.ok(!rows.includes(was), was); assert.ok(rows.includes(now), now); }
  const missing = PRE_V5.filter((r) => !rows.includes(r) && !APPROVED_DROPS.includes(r) && !APPROVED_RENAMES[r]);
  assert.deepEqual(missing, []);
  for (const r of APPROVED_DROPS) assert.ok(!rows.includes(r), r);
  // The approved inbox: none on Free (replies go to the business's own email), never email.
  assert.match(html, /<tr><td>Conversations inbox<\/td><td class="p p0"><span class="no"/);
  assert.doesNotMatch(html, /Email, chat|Email and chat/);
});

test('visitor words on Pricing: no em dash, no "tenant", "credits" or "add-on"', () => {
  const t = JSON.stringify(pricing).replace(/data:[^"]+/g, '');
  assert.doesNotMatch(t, /—/);
  assert.doesNotMatch(t, /tenant|credits|add-on/i);
});

test('catalog-prices: the book from the sign-up catalog, every difference said', () => {
  const env = (m, y) => ({ monthly_usd: m, pricing: { monthly_usd: m, annual_usd: y } });
  const plans = (rows) => ({ data: { plans: Object.entries(rows).map(([key, [m, y]]) => ({ key, ...env(m, y) })) } });
  const answers = {
    // Business $279.99 / $3,023.89 (pricing v12.75, 18 Nov 2026): the catalog once Brandon has made the new Stripe Prices.
    oliver: plans({ lite: [0, 0], standard: [49.99, 539.89], pro: [99.99, 1079.89], business: [279.99, 3023.89] }),
    stella: plans({ standard: [49.99, 539.89], pro: [99.99, 1079.89], business: [279.99, 3023.89] }),
    hestia: plans({ standard: [175, 1890], pro: [275, 2970], premium: [395, 4266] }),
    arion: { plans: [['standard', 49.99, 539.89], ['pro', 99.99, 1079.89], ['business', 199.99, 2159.89]].map(([key, m, y]) => ({ key, pricing: { monthly_usd: m, annual_usd: y } })), seoAddons: { authority: { pricing: { monthly_usd: 199.99, annual_usd: 2159.89 } } } },
    spark: { volumes: APPROVED.map(([volume, emails, contacts, texts, m, y]) => ({ volume, emails, contacts, texts, ...env(m, y) })), featureAddons: { pro: env(49.99, 539.89), business: env(99.99, 1079.89) }, leads: { essentials: env(49.99, 539.89), growth: env(99.99, 1079.89), authority: env(149.99, 1619.89) } },
  };
  const same = bookFromCatalogs(answers);
  assert.deepEqual(same.book, PRICE_BOOK, 'the catalog of 15 Nov 2026 answers the book');
  assert.deepEqual(same.notes, ['SEO authority: kept 149.99 / 1619.89 as decided; the catalog answers 199.99 / 2159.89']);
  // A changed price wins and is said; a missing one keeps the book's and is said; an unread catalog keeps everything.
  answers.spark.featureAddons.pro = env(59.99, 647.89);
  delete answers.stella.data.plans[2];
  answers.stella.data.plans = answers.stella.data.plans.filter(Boolean);
  const moved = bookFromCatalogs({ ...answers, hestia: null });
  assert.deepEqual(moved.book.SPARK.tiers.pro, [59.99, 647.89]);
  assert.deepEqual(moved.book.STELLA.business, PRICE_BOOK.STELLA.business);
  assert.ok(moved.notes.includes('SPARK pro: 49.99 / 539.89 -> catalog 59.99 / 647.89'));
  assert.ok(moved.notes.includes('STELLA business: not in the catalog, kept 279.99 / 3023.89'));
  // Before the new Prices exist the catalog still answers $199.99: the seed would take it and say so (build with --no-catalog).
  const before = bookFromCatalogs({ ...answers, oliver: plans({ lite: [0, 0], standard: [49.99, 539.89], pro: [99.99, 1079.89], business: [199.99, 2159.89] }) });
  assert.ok(before.notes.includes('OLIVER business: 279.99 / 3023.89 -> catalog 199.99 / 2159.89'));
  assert.ok(moved.notes.includes('HESTIA: catalog not read, kept the book'));
  // The site is built from the book it is given.
  const built = buildSite(IMG, { prices: moved.book, source: 'test' });
  const c = walk(built.pages.find((p) => p.id === 'pricing').sections.flatMap((s) => s.columns.flatMap((x) => x.widgets))).find((x) => x.type === 'plan-calculator' && x.options.layout === 'calculator');
  assert.deepEqual([c.content.plans[1].monthly, c.content.plans[1].yearly, c.content.source], [59.99, 647.89, 'test']);
  buildSite(IMG);
});

const PORTAL_DIR = process.env.GETIDA_PORTAL_DIR || path.resolve(ROOT, '..', 'rv-portal');
const HAS_PORTAL = fs.existsSync(path.join(PORTAL_DIR, 'src', 'design', 'widgets', 'planCalculator.ts'));
test('the real Website Studio compiler draws Pricing: six switches, the SPARK calculator, yearly prices on the cards', { skip: !HAS_PORTAL && 'rv-portal with the Plan calculator is not beside this repo' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'getida-pricing-'));
  try {
    const script = path.join(dir, 'compile.mjs');
    fs.writeFileSync(script, `import { buildSite } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts/dev/getida-site/design.mjs')).href)};
import { normalizeSite } from ${JSON.stringify(pathToFileURL(path.join(PORTAL_DIR, 'src/design/schema.ts')).href)};
import { compilePage } from ${JSON.stringify(pathToFileURL(path.join(PORTAL_DIR, 'src/design/compile.ts')).href)};
const IMG = ${JSON.stringify(IMG)};
const s = normalizeSite(buildSite(IMG));
const p = compilePage(s.pages.find((x) => x.id === 'pricing'), { site: s, pagePath: '/pricing/' });
process.stdout.write(JSON.stringify({ html: p.html, js: p.js, notes: p.notes.filter((n) => n.kind === 'unknown-widget') }));`);
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(path.join(PORTAL_DIR, 'scripts', 'test-ts-loader.mjs')).href, script], { cwd: PORTAL_DIR, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.deepEqual(out.notes, []);
    const body = out.html.slice(out.html.indexOf('<body'));
    assert.equal((body.match(/class="ds-pc-cyc" role="group" aria-label="Billing period"/g) || []).length, 6, 'ARION, SPARK, OLIVER, STELLA, ARGUS and HESTIA');
    assert.equal((body.match(/data-ds-pc>/g) || []).length, 1, 'one calculator: SPARK');
    assert.match(body, /type="range" id="[^"]+-range" class="ds-pc-range" min="0" max="9"/);
    assert.match(body, /<span>Volume 5k: 5,000 emails, 1,000 contacts, 100 texts<\/span><b>\$19\.99<\/b>.*<span>Each month<\/span><b>\$69\.98<\/b>/s, 'the first total, drawn by the compiler');
    assert.match(body, /<span class="ds-pm">\$49\.99<small>a month<\/small><\/span><span class="ds-py">\$44\.99<small>a month, billed \$539\.89 a year<\/small><\/span>/);
    assert.match(body, /<span class="ds-pm">\$175<small>a month<\/small><\/span><span class="ds-py">\$157\.50<small>a month, billed \$1,890 a year<\/small><\/span>/);
    assert.ok(out.js.includes('pcCycle'), 'the page carries the switch script');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
