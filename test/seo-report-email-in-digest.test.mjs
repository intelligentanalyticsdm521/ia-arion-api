// test/seo-report-email-in-digest.test.mjs
//
// ONE EMAIL (Brandon, 10 Dec 2026): while the "your insights are updated"
// digest is on (INSIGHTS_DIGEST_ENABLED=true, the same setting name LUMEN
// reads), the SEO report is still built and kept, but its own email stands
// down: the report is a section of the digest. Nothing is sent and nobody's
// preference is asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendSeoReport, digestCarriesReports } from '../lib/seoReport/send.js';

const EMAIL = { subject: 's', html: '<p>h</p>', text: 't' };

test('digest on: the SEO report email is not sent, and the gate is not asked', async () => {
  const sends = []; const asked = [];
  const out = await sendSeoReport(
    { tenantId: 'A0000001-0000-0000-0000-000000000001', recipients: ['owner@example.com'], email: EMAIL, fromName: 'Your Agency', correlationId: 'c1' },
    { env: { INSIGHTS_DIGEST_ENABLED: 'true' }, canSend: async (a) => { asked.push(a); return { allowed: true }; }, send: async (m) => { sends.push(m); return { ok: true }; }, log: { warn() {} } },
  );
  assert.equal(out.status, 'not_attempted:in_insights_digest');
  assert.equal(sends.length, 0);
  assert.equal(asked.length, 0);
});

test('digest off: the SEO report email behaves exactly as before', async () => {
  const sends = [];
  const out = await sendSeoReport(
    { tenantId: 'A0000001-0000-0000-0000-000000000001', recipients: ['owner@example.com'], email: EMAIL, fromName: 'Your Agency', correlationId: 'c1' },
    { env: {}, canSend: async () => ({ allowed: true }), send: async (m) => { sends.push(m); return { ok: true }; }, log: { warn() {} } },
  );
  assert.equal(out.status, 'sent');
  assert.equal(sends.length, 1);
});

test('the switch: only "true" turns it on', () => {
  assert.equal(digestCarriesReports({}), false);
  assert.equal(digestCarriesReports({ INSIGHTS_DIGEST_ENABLED: 'TRUE' }), true);
  assert.equal(digestCarriesReports({ INSIGHTS_DIGEST_ENABLED: 'false' }), false);
});
