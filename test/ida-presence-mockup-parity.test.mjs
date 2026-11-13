// test/ida-presence-mockup-parity.test.mjs: IDA Presence matches Brandon's approved voice orb prototype
// (knowledge-base/walks/MOCKUP_IDA_VOICE_ORB_2026-11-10.html) row for row. Brandon, 13 Nov 2026: "for the
// actual presence and the future videos I'd rather use that super detailed mock up". The parity table:
// knowledge-base/projects/PRESENCE_MOCKUP_PARITY_2026-11-13.md. Each test names the parity rows it holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { presencePage, presenceCode, orbCode, orbSvg, orbSceneSvg, markIconSvg, PRESENCE_CSS } from '../lib/askIda/presencePage.js';
import { presenceOrb, fullSceneSvg } from '../scripts/getida-site/ida-orb-v2.mjs';
import { orbStagePage, orbStageCode } from '../lib/askIda/orbStage.js';
import { readArgs } from '../scripts/getida-site/orb-stage.mjs';

const UAT = 'https://demo-api.getida.ai/api/v1/ida-demo';
const html = presencePage({ api: UAT });

// A small stand-in for the browser, enough to run the orb engine (orb.browser.js) frame by frame.
function fakeDom() {
  const mk = (tag) => {
    const e = { tag, style: { setProperty(k, v) { this[k] = v; } }, attrs: {}, children: [], cls: '' };
    e.setAttribute = (k, v) => { e.attrs[k] = String(v); };
    e.getAttribute = (k) => (k in e.attrs ? e.attrs[k] : null);
    e.removeAttribute = (k) => { delete e.attrs[k]; };
    e.appendChild = (c) => { e.children.push(c); return c; };
    e.insertBefore = (c) => { e.children.unshift(c); return c; };
    e.firstChild = null;
    return e;
  };
  const groups = {};
  for (const id of ['core', 'arion', 'spark', 'oliver', 'stella', 'forge', 'argus']) {
    const g = mk('g');
    g.parts = { '.halo': mk('circle'), '.orb': mk('g'), '.beam': id === 'core' ? null : mk('g'), '.spark': id === 'core' ? mk('g') : null };
    g.querySelector = (sel) => g.parts[sel];
    groups[id] = g;
  }
  const svg = mk('svg');
  svg.querySelector = (sel) => groups[sel.slice(1)] || null;
  const meter = mk('div');
  const document = { createElementNS: (ns, t) => mk(t), createElement: (t) => mk(t) };
  return { svg, meter, groups, document };
}
function engine(reduce) {
  const d = fakeDom();
  const makeOrb = new Function('document', 'requestAnimationFrame', `${orbCode()}\nreturn makeOrb;`)(d.document, () => {});
  const orb = makeOrb({ svg: d.svg, meter: d.meter, reduce, start: false });
  const run = (s, node, from = 0, frames = 120) => { orb.set(s, node); for (let i = 0; i < frames; i++) orb.frame(from + i * 16.7); };
  return { ...d, orb, run };
}
const scale = (e) => Number(/scale\(([\d.]+)\)/.exec(e.style.transform)[1]);

test('rows O1-O9: the HD mark is the prototype\'s, alive in the prototype\'s states; the engine keeps its V table (pace, depth, pitch)', () => {
  const code = orbCode();
  for (const [id, rate, depth, pitch] of [['core', '3.1', '1', '1'], ['arion', '3.6', '1.05', '1.25'], ['spark', '4.3', '1.15', '1.4'], ['oliver', '2.9', '0.95', '0.9'], ['stella', '2.5', '0.85', '1.1'], ['forge', '3.0', '0.9', '0.7'], ['argus', '3.9', '1', '0.8']]) {
    assert.match(code, new RegExp(`${id}: \\{ name: '\\w+', color: '#[0-9A-F]{6}', rate: ${rate}, depth: ${depth}, pitch: ${pitch} \\}`), id);
  }
  // amplitude(): syllables, phrase swell, jitter and the pauses between phrases (the gate)
  assert.match(code, /var jitter = 0\.82 \+ 0\.18 \* Math\.sin\(t \* 6\.283 \* 7\.3 \+ who\.length\);/);
  assert.match(code, /var gate = Math\.sin\(t \* 6\.283 \* 0\.21 \+ 0\.4\) > -0\.82 \? 1 : 0\.08;/);
  const e = engine(false);
  assert.equal(e.meter.children.length, 28, 'row M1: 28 meter bars');
  const rings = e.groups.core.children.filter((c) => c.attrs.class === 'ring');
  assert.equal(rings.length, 3, 'row O6: three listening rings under the core');
  assert.ok(rings.every((r) => r.attrs.stroke === '#22C3D6'));
});

test('rows S1-S6: state attributes and movement: idle, listening (products dim, rings ripple), IDA speaking, a product takes over (its node swells, the others dim, the core stays lit)', () => {
  const e = engine(false);
  e.run('idle');
  assert.equal(e.svg.getAttribute('data-state'), 'idle');
  e.run('listening', null, 3000);
  assert.equal(e.svg.getAttribute('data-state'), 'listening');
  assert.ok(Number(e.groups.arion.parts['.halo'].style.opacity) < 0.35, 'products dim while listening');
  assert.ok(e.groups.core.children.some((c) => c.attrs.class === 'ring' && Number(c.attrs.opacity) > 0), 'a ring is out');
  assert.equal(e.meter.style['--c'], '#22C3D6', 'the meter is Aqua while listening');
  e.run('speaking', 'arion', 6000, 200);
  assert.equal(e.svg.getAttribute('data-state'), 'speaking');
  assert.equal(e.svg.getAttribute('data-speaker'), 'arion');
  assert.equal(e.meter.style['--c'], '#2D9CDB', 'the meter takes ARION blue');
  assert.ok(scale(e.groups.arion.parts['.halo']) > scale(e.groups.spark.parts['.halo']), 'ARION\'s halo is larger than the others');
  assert.ok(Number(e.groups.spark.parts['.beam'].style.opacity) < 0.3, 'the other lines dim');
  assert.ok(Number(e.groups.core.parts['.halo'].style.opacity) > 0.5, 'the core stays softly lit');
  e.run('thinking', null, 12000);
  assert.equal(e.svg.getAttribute('data-speaker'), null);
});

test('row A1 (reduced motion): no ripple and no syllable flicker; the rings stand still and the speaking level is steady', () => {
  const e = engine(true);
  e.run('listening');
  const rings = e.groups.core.children.filter((c) => c.attrs.class === 'ring');
  assert.deepEqual(rings.map((r) => Number(r.attrs.r)).sort((a, b) => a - b), [6.2, 8.2, 10.2]);
  e.run('speaking', 'core', 2000);
  const a = e.orb.level;
  e.run('speaking', 'core', 2777, 7);
  assert.equal(e.orb.level, a);
  assert.equal(a, 0.45);
  assert.match(PRESENCE_CSS, /@media \(prefers-reduced-motion: reduce\)/);
});

test('rows L1-L9: the layout: the orb at the prototype\'s full size, the speaker label and meter UNDER it, "Idle", the side panel with the node hint, Transcript and the voice box, the white demo band', () => {
  const dm = html.slice(html.indexOf('<div class="dm">'), html.indexOf('</div></section>'));
  const order = ['<svg id="orb"', 'id="who"', 'id="meter"', 'id="tier"', 'id="capTxt"', 'id="form"', 'id="legal"'].map((s) => dm.indexOf(s));
  assert.ok(order.every((x) => x >= 0), 'all in the orb column');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'orb, who, meter, tier, caption, bar, legal');
  assert.match(html, /<small id="whoState">Idle<\/small>/);
  assert.match(PRESENCE_CSS, /\.orbwrap\{position:relative;width:100%;max-width:440px;aspect-ratio:1\/1/);
  assert.match(html, /<section class="side"[\s\S]*Or tap any colored node on the logo to see that product's voice\.[\s\S]*>Transcript<\/h2>[\s\S]*id="tr"[\s\S]*<input type="checkbox" id="sound" checked>/);
  assert.match(PRESENCE_CSS, /\.side\{background:rgba\(8,12,26,\.55\)/);
  assert.match(PRESENCE_CSS, /\.tr\{display:flex;flex-direction:column;gap:8px;min-height:230px/);
  assert.match(PRESENCE_CSS, /\.after\{background:#fff;color:var\(--midnight\)\}/);
  assert.match(PRESENCE_CSS, /\.mic\{width:48px;height:48px;/);
  assert.match(PRESENCE_CSS, /\.mic::before\{content:"";width:10px;height:16px;border-radius:6px;background:#fff;box-shadow:0 9px 0 -6px #fff\}/);
  assert.match(PRESENCE_CSS, /h1\{font-size:clamp\(1\.5rem,3vw,2\.1rem\)/);
  // nothing moves while IDA talks: the caption box has a fixed height
  assert.match(PRESENCE_CSS, /\.cap\{[^}]*height:104px;/);
});

test('row C3: tap a node to hear that product: each node is a button with the prototype\'s line; it spends no question and never calls the demo API', () => {
  const code = presenceCode();
  assert.match(code, /g\.setAttribute\('role', 'button'\);/);
  assert.match(code, /g\.setAttribute\('tabindex', '0'\);/);
  assert.match(code, /g\.setAttribute\('aria-label', NODES\[node\]\.name \+ ' voice'\);/);
  for (const l of ['This is how IDA looks when it talks.', 'ARION here: website, social, reviews and ads.', 'SPARK here: customers, leads and campaigns.', 'OLIVER here: quotes, jobs and invoices.', 'STELLA here: your books and your numbers.', 'FORGE here: custom software for your business.', 'ARGUS here: watches and automations.']) assert.ok(code.includes(l), l);
  const body = code.slice(code.indexOf('function nodeVoice('), code.indexOf('function ask('));
  assert.doesNotMatch(body, /post\(|get\(|start\(\)/, 'MUTATION guard: a node tap never spends the demo');
});

test('row T1: the transcript types out with the caption (the prototype\'s line()), and a cut-short line is finished', () => {
  const code = presenceCode();
  assert.match(code, /function caption\(who, text, color, row\)/);
  assert.match(code, /if \(span\) span\.textContent = box\.textContent;/);
  assert.match(code, /typingDone = span \? function \(\) \{ span\.textContent = all; \} : null;/);
  assert.match(code, /caption\(v\.name, a\.answer, v\.text, row\);/);
});

test('the built behaviors stay: voice (audio, browser, text), per-node voices, the spoken hand-off, the surface, sound on/off remembered, phone scroll to the orb', () => {
  const code = presenceCode();
  assert.match(code, /d\.engine === 'audio'/);
  assert.match(code, /setLevel\(function \(\) \{/, 'real loudness drives the shared engine');
  assert.match(code, /var NODE_GENDER = /);
  assert.match(code, /'handoff'/);
  assert.match(code, /var SURFACE = 'presence';/);
  assert.match(code, /localStorage\.setItem\(KEY \+ '-sound'/);
  assert.match(code, /orbBox\.scrollIntoView\(/);
  assert.doesNotThrow(() => new Function('C', `${orbCode()}\n${presenceCode()}`));
});

test('the orb stage (for videos): Part 1 with its controls and window.IDAOrb; bare and caption modes; it cannot break out of its script', () => {
  const page = orbStagePage({});
  for (const s of ['data-s="idle"', 'data-s="listening"', 'data-s="core"', 'data-s="arion"', 'id="play"', 'Play the hand-off', 'id="tr"', 'id="snd"', 'Or tap any colored node on the logo']) assert.ok(page.includes(s), s);
  assert.match(page, /<meta name="robots" content="noindex, nofollow">/);
  assert.equal((page.match(/<\/script>/g) || []).length, 1);
  const code = orbStageCode();
  for (const k of ['state:', 'drive:', 'line:', 'handoff:', 'clear:']) assert.ok(code.includes(k), k);
  assert.match(code, /q\.bare === '1'/);
  assert.match(orbStagePage({ bare: true }), /<body class="bare">/);
  assert.doesNotThrow(() => new Function('C', `${orbCode()}\n${code}`));
  assert.equal(readArgs(['--bare', '--out', 'x.html']).bare, true);
  assert.throws(() => readArgs(['--upload']), /unknown option/);
});

// Brandon, 13 Nov 2026: the orb must be the APPROVED HD vector v2 ("you took the chatgpt HD image and
// actually improved it"), not the first vector: textured glowing nodes, glowing beams, the starfield and
// the hologram rings and base under the orb (knowledge-base/sales-and-marketing/IDA_brand/IDA_logo_HD_vector.svg).
const APPROVED_V2 = 'C:/Users/brand/OneDrive/Desktop/Claude Code Session Sync/knowledge-base/sales-and-marketing/IDA_brand/IDA_logo_HD_vector.svg';

test('row O1 (v2): the orb is the approved HD vector v2: the copied generator still writes the approved file byte for byte, and the shipped files are its output', { skip: !fs.existsSync(APPROVED_V2) && 'the approved v2 file is not on this machine' }, () => {
  assert.equal(fullSceneSvg(), fs.readFileSync(APPROVED_V2, 'utf8'));
});

test('row O1 (v2): the shipped orb files are what the v2 generator makes (rerun scripts/getida-site/ida-orb-v2.mjs after any change)', () => {
  const o = presenceOrb();
  assert.equal(orbSvg(), o.mark);
  assert.equal(orbSceneSvg(), o.scene);
  assert.equal(markIconSvg(), o.icon);
});

test('rows O2, O3 (v2): the mark keeps every part the movement needs and the v2 detail: textured glass, veins, scan lines, glowing beams with sparks; MUTATION guard against the v1 mark', () => {
  const m = orbSvg();
  assert.match(m, /^<svg id="orb" /);
  for (const id of ['arion', 'spark', 'oliver', 'stella', 'forge', 'argus']) {
    const g = m.slice(m.indexOf(`<g id="${id}" class="node"`));
    assert.ok(m.includes(`<g id="${id}" class="node"`), id);
    for (const c of ['class="halo"', 'class="beam"', 'class="orb"', 'class="orb-texture"', 'class="orb-veins"', 'class="beam-sparks"']) assert.ok(g.includes(c), `${id} ${c}`);
  }
  assert.match(m, /<g id="core" class="node"[\s\S]*class="halo"[\s\S]*class="orb"[\s\S]*<g id="core-spark" class="spark">/);
  assert.match(m, /<filter id="orb-texture"[^>]*><feTurbulence/);
  assert.ok(m.length > 90_000, 'the v2 mark is the detailed one (v1 was 18 KB)');
  assert.doesNotMatch(m, /stop-color="#12a0f1"/, 'not the v1 ARION glass');
});

test('rows O10, O11 (v2): the scene behind the orb: starfield, hologram rings and the projector base; its own ids (s-), the same viewBox, still', () => {
  const sc = orbSceneSvg();
  assert.match(sc, /^<svg id="orb-scene" [^>]*viewBox="-5\.93 -4\.815 43\.88 43\.88" aria-hidden="true"/);
  assert.match(orbSvg(), /viewBox="-5\.93 -4\.815 43\.88 43\.88"/);
  for (const id of ['s-particles', 's-holo-rings', 's-projector', 's-projector-rings', 's-background']) assert.ok(sc.includes(`id="${id}"`), id);
  const ids = (s) => [...s.matchAll(/\sid="([^"]+)"/g)].map((x) => x[1]);
  const clash = ids(sc).filter((i) => ids(orbSvg()).includes(i) || ids(markIconSvg()).includes(i));
  assert.deepEqual(clash, [], 'no id is used twice on the page');
  assert.ok(!/url\(#(?!s-)/.test(sc), 'the scene only points at its own defs');
  // the scene sits under the mark in one square box; the mark is its own layer
  assert.match(html, /<div class="orbwrap"><svg id="orb-scene"[\s\S]*?<\/svg><svg id="orb" /);
  assert.match(PRESENCE_CSS, /#orb\{will-change:transform\}/);
});

test('the header carries the approved small icon, not a second live copy of the orb', () => {
  assert.doesNotMatch(html, /<use href="#mark"/);
  assert.ok(html.includes(markIconSvg()));
  assert.ok(orbStagePage({}).includes('<div class="orbwrap"><svg id="orb-scene"'));
});
