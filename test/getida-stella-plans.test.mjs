// test/getida-stella-plans.test.mjs - getida.ai STELLA features by plan (Brandon 17 Nov 2026: "Make sure STELLA features
// we discussed today are added as well so they see what's included"). Every compare row matches the code's gate (the
// production feature catalog's min_tier, platform-api db/seed/feature_catalog.json): Standard rows are off on Free, Pro
// rows off on Free and Standard, coming-soon features show Coming soon. The STELLA product page lists features without
// prices and no longer claims the report builder that moved to FORGE (16 Nov 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCTS, PRICE_BOOK } from '../scripts/dev/getida-site/design.mjs';
import { PRODUCT_PAGES } from '../scripts/dev/getida-site/product-pages.mjs';

const STELLA = PRODUCTS.find((p) => p.k === 'STELLA');
const rows = STELLA.t.flatMap((g) => g[1]);
const row = (name) => rows.find((r) => r[0] === name) || assert.fail(`no row "${name}"`);
const page = PRODUCT_PAGES.find((p) => p.key === 'stella');

test('STELLA Business is $279.99 a month, $3,023.89 a year (pricing v12.75)', () => {
  assert.deepEqual(PRICE_BOOK.STELLA.business, [279.99, 3023.89]);
});

test('each compare row follows the code gate: every plan, Standard and up, Pro and up, coming soon', () => {
  const every = ['Import bank statements (CSV, OFX/QFX or PDF)', 'Inbox that learns your categories, including what is personal', 'Bank reconciliation with auto-match', 'Bills: what you owe, record a payment', 'P&L, Balance Sheet, Cash Flow, AR and AP aging, trial balance, general ledger', 'Sales-tax and estimated-tax reminders', 'Invite your accountant or bookkeeper'];
  for (const n of every) assert.deepEqual(row(n).slice(2), ['Y', 'Y', 'Y', 'Y'], n);
  // min_tier standard: stella_recurring, stella_journal_entries, stella_settings_period_close + stella_audit_log, stella_assets,
  // stella_stripe_money, stella_oliver_income, stella_budgets, stella_ue_margins, stella_ia_insights_trends.
  const standard = ['Recurring entries', 'Journal entries', 'Period close and audit log', 'Assets and depreciation', 'Stripe payouts land as gross, fees and net', 'Paid OLIVER invoices land in your books by themselves', 'Budgets and budget vs actual', 'Margin per job and per customer, allocations', 'Insights Trends'];
  for (const n of standard) assert.deepEqual(row(n).slice(2), ['-', 'Y', 'Y', 'Y'], n);
  // min_tier pro: stella_ia_insights_intelligence, stella_ledger_documents.
  for (const n of ['Insights Intelligence', 'Document Library']) assert.deepEqual(row(n).slice(2), ['-', '-', 'Y', 'Y'], n);
  // agent_stella is coming soon; bill pay is planned for early 2027.
  assert.deepEqual(row('AI bookkeeper agent').slice(2), ['-', '-', 'soon', 'soon']);
  assert.deepEqual(row('Pay bills from STELLA: bank transfer, card or check').slice(2), ['soon', 'soon', 'soon', 'soon']);
  // Bank sync: the $9.99 add-on on Free (approved), included from Standard.
  assert.deepEqual(row('Automatic bank sync').slice(2), ['+Add to Free any time for $9.99/mo.', 'Y', 'Y', 'Y']);
});

test('the cards: Free names the $9.99 bank sync, paid cards lead with Everything in, each ends with its AI level', () => {
  assert.ok(STELLA.f[0].includes('Switch on automatic bank sync for $9.99/mo'));
  assert.ok(!STELLA.noplus, 'paid cards say Everything in the plan below, plus');
  assert.ok(STELLA.f[1].includes('Automatic bank and card sync'));
  assert.ok(STELLA.f[2].includes('Insights Intelligence') && STELLA.f[2].includes('Document Library'));
  for (const [j, ai] of ['IDA Basic, Free usage', 'IDA Basic, Free usage', 'IDA Advanced, Lite usage'].entries()) assert.equal(STELLA.f[j].at(-1), ai);
  for (const line of STELLA.f.flat()) if (/bookkeeper|one login/.test(line)) assert.match(line, /coming soon/, line);
});

test('words: no em dash, no QuickBooks named (question 11 open), no tenant, credits or add-on on screen', () => {
  const s = JSON.stringify([STELLA.f, STELLA.t, STELLA.n, page.does, page.faq]);
  assert.doesNotMatch(s, /—|quickbooks|\btenant|\bcredits\b|add-on/i);
});

test('the STELLA product page: features by plan with no price, and no report builder claim (moved to FORGE)', () => {
  const s = JSON.stringify(page);
  assert.doesNotMatch(s, /Report library|report builder|scheduled reports/i);
  assert.doesNotMatch(s, /\$\d/, 'no prices on a product page');
  const faq = page.faq.find(([q]) => q === 'What does each plan include?');
  assert.ok(faq, 'the plan FAQ');
  for (const w of ['Free:', 'Standard adds', 'Pro adds', 'Business adds']) assert.ok(faq[1].includes(w), w);
});
