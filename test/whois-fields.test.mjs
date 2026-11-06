// Hostinger's WHOIS field names and rules (6 Nov 2026: the first live order was
// refused with HTTP 422 because we sent address1/state/zip/phone/country).
// MUTATION: address1 instead of address -> RED; phone not split -> RED.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whoisProfileFor, whoisAddress, whoisPhone } from '../lib/websiteBuilder/domainBuy.js';

const REG = { businessName: 'IA Game Lab', firstName: 'Brandon', lastName: 'Sheriff', email: 'b@example.com', phone: '+1 (515) 555-0142', address1: '2400 Grand Ave. #5', city: 'Des Moines', state: 'ia', zip: '50310', country: 'US' };
const BANNED = "~!@#$%^&*`+_=()|\/'\"][}{°º";

test("a US registrant uses Hostinger's own field names", () => {
  const p = whoisProfileFor('.com', REG);
  assert.equal(p.tld, 'com'); assert.equal(p.entity_type, 'organization'); assert.equal(p.country, 'US');
  assert.deepEqual(Object.keys(p.whois_details).sort(), ['address', 'city', 'company_name', 'country_code', 'email', 'first_name', 'last_name', 'phone_cc', 'phone_number', 'state_us', 'zip_us'].sort());
  assert.equal(p.whois_details.phone_cc, '1');
  assert.equal(p.whois_details.phone_number, '5155550142');
  assert.equal(p.whois_details.state_us, 'IA');
  assert.equal(p.whois_details.zip_us, '50310');
});

test('the street keeps letters and numbers only, at most 50 characters', () => {
  assert.equal(whoisAddress('2400 Grand Ave. #5'), '2400 Grand Ave 5');
  assert.ok(whoisAddress('1 ' + 'x'.repeat(80)).length <= 50);
  const cleaned = whoisAddress("12 O'Brien St, (rear) @ #2 \ / [x] {y}");
  for (const ch of BANNED) assert.ok(!cleaned.includes(ch), `no ${ch} in "${cleaned}"`);
});

test('phone numbers are split into country code and digits', () => {
  assert.deepEqual(whoisPhone('+1.5155550142'), { cc: '1', number: '5155550142' });
  assert.deepEqual(whoisPhone('(515) 555-0142'), { cc: '1', number: '5155550142' });
});
