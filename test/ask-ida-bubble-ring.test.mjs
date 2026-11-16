// test/ask-ida-bubble-ring.test.mjs: the Ask IDA bubble's soft Aqua ring (getida.ai's bold effects, approved by Brandon
// 15 Nov 2026, effect 12; knowledge-base walks/MOCKUP_GETIDA_BOLD_EFFECTS_2026-11-15.html): two rings take turns every
// 2.8 s from the bubble, as the mockup draws them. On by default (getida.ai); off with ring: false (the IA site, whose
// approved effects are the quiet set 1, 2, 4, 5, 6, without it; 15 Nov 2026),
// never for visitors who ask for less motion, still while the chat is open, and the code still fits its 20,000 box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askIdaEmbed, bubbleCode, MAX_BODY_CODE } from '../lib/askIda/askIdaWidget.js';

const code = bubbleCode();
const guard = '@media (prefers-reduced-motion:no-preference){';

test('the mockup ring: 2px Aqua at .9, from the bubble out to 1.32 by 1.75, fading, 2.8 s, the second 1.4 s later', () => {
  const at = code.indexOf(`${guard}.bub::before,.bub::after{`);
  assert.ok(at > 0, 'the ring is inside the reduced-motion guard');
  const block = code.slice(at, code.indexOf("'", at));
  // rgba(34,195,214,.9) as #22c3d6e6 and the bubble's own round corners: the same ring in fewer characters.
  assert.ok(block.includes('content:"";position:absolute;inset:-2px;border-radius:inherit;border:2px solid #22c3d6e6;opacity:0;pointer-events:none;animation:rg 2.8s ease-out infinite'));
  assert.ok(block.includes('.bub::after{animation-delay:1.4s}'));
  assert.ok(block.includes('@keyframes rg{0%{opacity:.95}to{opacity:0;transform:scale(1.32,1.75)}}'));
  assert.ok(block.includes('.open .bub::before,.open .bub::after{animation:none}'), 'still while the chat is open');
  assert.ok(/\.bub\{position:relative;/.test(code), 'the bubble places its rings');
  assert.equal(/\.bub::before|\.bub::after|@keyframes rg/.test(code.slice(0, at) + code.slice(at + block.length)), false, 'nothing of the ring outside the guard');
});

test('getida.ai gets it by default, ring: false turns it off, and the code still fits the 20,000-character box', () => {
  // The IA site used ring: false until 16 Nov 2026 (it runs the business website chat since); the switch stays.
  for (const [site, ring] of [['getida.ai', undefined], ['getida.ai', false]]) {
    const c = askIdaEmbed({ api: 'https://demo-api.getida.ai/api/v1/ida-demo', site, top: 72, cta: { label: 'Book a call', href: '/contact/' }, greeting: 'Hi, I am IDA. Ask me anything about this site.', ring });
    assert.equal(c.includes('animation:rg 2.8s'), ring !== false, `${site} ring ${ring}`);
    assert.ok(!c.includes('"ring"'), 'nothing to switch in the page: the line is left out of the code');
    assert.ok(c.length <= MAX_BODY_CODE, `${site}: ${c.length}`);
  }
});
