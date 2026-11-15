// The IA site's copy rules on its imported posts (Brandon 15 Nov 2026): discovery call, never "free";
// no IA email address anywhere on the site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixPostCopy, BOOK_URL } from '../scripts/ia-site-cutover/postCopy.mjs';

test('the five newsletter closings read "discovery call" and link the booking page, never an email', () => {
  const cases = [
    '<p>The first conversation is free. <a href="mailto:info@intelligentanalyticsdm.com">Get in touch &rarr;</a></p>',
    '<p>The first conversation is free. <a href="mailto:info@intelligentanalyticsdm.com">Get in touch →</a></p>',
    '<p>The first conversation is free. We&#8217;ll talk through your operation. <a href="mailto:info@intelligentanalyticsdm.com">info@intelligentanalyticsdm.com</a></p>',
    '<p>The first conversation is free. We&#8217;ll talk through your operation, and tell you honestly whether Intelligent Analytics is the right fit.</p>',
    '<p>that&#8217;s what we&#8217;re here for. The first conversation is free.</p>',
  ];
  for (const c of cases) {
    const { html, changes } = fixPostCopy(c);
    assert.ok(changes >= 1, c);
    assert.doesNotMatch(html, /free/i, html);
    assert.doesNotMatch(html, /@intelligentanalyticsdm\.com|mailto:/, html);
    assert.match(html, /It starts with a discovery call\./, html);
  }
  assert.equal(fixPostCopy(cases[0]).html, `<p>It starts with a discovery call. <a href="${BOOK_URL}">Book a discovery call &rarr;</a></p>`);
});

test('ordinary uses of "free" in an article stay as they are', () => {
  for (const c of ['<p>Search Console is free. Three reports help:</p>', '<p>Free text becomes unsearchable within a month.</p>', '<p>Google Keyword Planner (free with a Google Ads account)</p>']) {
    assert.deepEqual(fixPostCopy(c), { html: c, changes: 0, left: 0 });
  }
});

test('other "free call" wording is caught; a bare address is left and counted for a hand edit', () => {
  assert.equal(fixPostCopy('Book a free consultation today.').html, 'Book a discovery call today.');
  assert.deepEqual(fixPostCopy('Email brandon@intelligentanalyticsdm.com.'), { html: 'Email brandon@intelligentanalyticsdm.com.', changes: 0, left: 1 });
});

test('a signature line keeps the phone and drops the address', () => {
  const sig = '<p>Brandon Sheriff<br>Founder, Intelligent Analytics<br>info@intelligentanalyticsdm.com · 515-200-2100<br>intelligentanalyticsdm.com</p>';
  assert.deepEqual(fixPostCopy(sig), { html: '<p>Brandon Sheriff<br>Founder, Intelligent Analytics<br>515-200-2100<br>intelligentanalyticsdm.com</p>', changes: 1, left: 0 });
  assert.equal(fixPostCopy('515-200-2100 &middot; info@intelligentanalyticsdm.com').html, '515-200-2100');
});
