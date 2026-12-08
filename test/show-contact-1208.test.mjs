// test/show-contact-1208.test.mjs: step A's "Show my phone / email on my website" ticks (Brandon 8 Dec 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStudioSite, pagePlan, headerSections, blockToStudioSections, idMaker } from '../lib/websiteBuilder/studioAdapter.js';
import { cleanInputs } from '../routes/websiteBuild.js';

const COLORS = { primary: '#14532D' };
const PHONE = '515-555-0142';
const EMAIL = 'hello@yourbusiness.example';
const blocks = {
  contact: { headline: 'Contact us', contact_methods: [{ kind: 'phone', value: PHONE, href: `tel:${PHONE}` }, { kind: 'email', value: EMAIL, href: `mailto:${EMAIL}` }], form_config: { fields: ['Name', 'Email'], submit_text: 'Send' } },
  cta: { headline: 'Ready?', primary_cta_text: 'Get a quote', primary_cta_href: '#contact', secondary_cta_text: 'Call us', secondary_cta_href: `tel:5155550142` },
};
const build = (contact) => {
  const plan = pagePlan({ services: [] });
  const byPage = { contact: [{ kind: 'contact', block: blocks.contact }], home: [{ kind: 'cta', block: blocks.cta }] };
  return JSON.stringify(buildStudioSite({ name: 'Your Business', lookId: 'classic', colors: COLORS, plan, blocksByPage: byPage, contact }));
};

test('default (no flags) shows phone and email everywhere, as before', () => {
  const s = build({ phone: PHONE, email: EMAIL });
  assert.ok(s.includes('tel:'));
  assert.ok(s.includes(`mailto:${EMAIL}`));
  assert.ok(s.includes('Call us'));
});

test('showPhone false: the number is never printed (no top bar, no contact line); the Call us button keeps the own tel:', () => {
  const s = build({ phone: PHONE, email: EMAIL, showPhone: false });
  assert.ok(!s.includes('555-0142'), 'no printed number');
  assert.ok(!s.includes('Top bar'));
  assert.ok(s.includes('Call us') && s.includes('tel:+15155550142'));
  assert.ok(s.includes(EMAIL));
});

test('showEmail false: the email is never printed; the phone stays', () => {
  const s = build({ phone: PHONE, email: EMAIL, showEmail: false });
  assert.ok(!s.includes(EMAIL));
  assert.ok(s.includes('555-0142'));
});

test('both off: neither is printed anywhere, the form is still there, and no top bar', () => {
  const s = build({ phone: PHONE, email: EMAIL, showPhone: false, showEmail: false });
  assert.ok(!s.includes(EMAIL) && !s.includes('555-0142'));
  assert.ok(!s.includes('Top bar'));
  assert.ok(s.includes('"form"'), 'the contact form is still there');
  assert.equal(headerSections({ menu: [], contact: {} }).some((x) => x.label === 'Top bar'), false);
});

test('cleanInputs keeps the ticks; old inputs without them mean shown', () => {
  const body = (b) => ({ business: { name: 'Your Business', ...b }, brand: { colors: { primary: '#14532d' } }, look: 'classic' });
  const site = { arion_tier: 'pro' };
  assert.deepEqual([cleanInputs(body({}), site).inputs.business.showPhone, cleanInputs(body({}), site).inputs.business.showEmail], [true, true]);
  const off = cleanInputs(body({ showPhone: false, showEmail: false }), site).inputs.business;
  assert.deepEqual([off.showPhone, off.showEmail], [false, false]);
});

test('D-FREESITE-CTA-CALL-WRONG-NUMBER: a writer\'s tel:/mailto: target is replaced by the business\'s own', async () => {
  const { ownContactHref } = await import('../lib/websiteBuilder/studioAdapter.js');
  const c = { phone: '(712) 249-7509', email: EMAIL };
  assert.equal(ownContactHref('tel:+17124497509', c), 'tel:+17122497509');
  assert.equal(ownContactHref('mailto:wrong@example.com', c), `mailto:${EMAIL}`);
  assert.equal(ownContactHref('/contact/', c), '/contact/');
  assert.equal(ownContactHref('tel:+17124497509', { ...c, phoneRaw: '712-249-7509', phone: '', showPhone: false }), 'tel:+17122497509');
  assert.equal(ownContactHref('tel:+17124497509', { email: EMAIL }), null);
  assert.equal(ownContactHref('mailto:x@example.com', { emailRaw: EMAIL, email: '', showEmail: false }), `mailto:${EMAIL}`);
  const plan = pagePlan({ services: [] });
  const cta = { headline: 'Ready?', primary_cta_text: 'Get a quote', primary_cta_href: '#contact', secondary_cta_text: 'Call us', secondary_cta_href: 'tel:+17124497509' };
  const site = (contact) => JSON.stringify(buildStudioSite({ name: 'Your Business', lookId: 'classic', colors: COLORS, plan, blocksByPage: { home: [{ kind: 'cta', block: cta }] }, contact }));
  assert.ok(site(c).includes('tel:+17122497509') && !site(c).includes('7124497509'));
  const off = site({ ...c, showPhone: false });
  assert.ok(off.includes('Call us') && off.includes('tel:+17122497509') && !off.includes('(712) 249-7509'));
  const none = site({ email: EMAIL });
  assert.ok(!none.includes('Call us') && none.includes('Get a quote'));
});
