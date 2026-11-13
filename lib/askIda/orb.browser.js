// The IDA orb's movement: Brandon's approved voice orb prototype (knowledge-base/walks/
// MOCKUP_IDA_VOICE_ORB_2026-11-10.html, its V table, amplitude(), micLevel(), frame(), the listening
// rings and the 28-bar meter), taken from the prototype line for line, not redrawn. Brandon, 13 Nov 2026:
// "for the actual presence and the future videos I'd rather use that super detailed mock up".
// One engine for IDA Presence (presence.browser.js) and the orb stage (orbStage.js, the standalone
// page for video intros). Added to the prototype: a "thinking" state (built 13 Nov: the wait for an
// answer), the real loudness of the playing voice (levelFn) and a word kick from the browser voice.
//
// makeOrb({ svg, meter, reduce, bars }) -> orb
//   orb.set(state, node)  state: idle | listening | thinking | speaking; node: core (IDA) or a product
//   orb.levelFn           null (simulated syllables at the node's pace) or function (t) -> 0..1
//   orb.kick(x)           a word was reached: the level jumps by x and falls back
//   orb.level             the loudness drawn on the last frame
// The svg gets data-state and data-speaker on every change (the page's CSS and tests read them).
// Comment lines starting with // are removed when a page is made.
function makeOrb(o) {
var NS = 'http://www.w3.org/2000/svg';
var svg = o.svg, meter = o.meter, reduce = !!o.reduce;
// Each speaker: name, color, syllable pace (per second), pulse depth, browser pitch (the prototype's V).
var V = {
core: { name: 'IDA', color: '#8B3DFF', rate: 3.1, depth: 1, pitch: 1 },
arion: { name: 'ARION', color: '#2D9CDB', rate: 3.6, depth: 1.05, pitch: 1.25 },
spark: { name: 'SPARK', color: '#E64A28', rate: 4.3, depth: 1.15, pitch: 1.4 },
oliver: { name: 'OLIVER', color: '#FEC82C', rate: 2.9, depth: 0.95, pitch: 0.9 },
stella: { name: 'STELLA', color: '#C2367F', rate: 2.5, depth: 0.85, pitch: 1.1 },
forge: { name: 'FORGE', color: '#27AE7A', rate: 3.0, depth: 0.9, pitch: 0.7 },
argus: { name: 'ARGUS', color: '#97CC04', rate: 3.9, depth: 1, pitch: 0.8 }
};
var IDS = ['core', 'arion', 'spark', 'oliver', 'stella', 'forge', 'argus'];
var el = {}, rings = [], bars = [], hist = [], state = 'idle', speaker = null, kick = 0;
var orb = { V: V, IDS: IDS, levelFn: null, level: 0, reduce: reduce };
IDS.forEach(function (id) {
var g = svg.querySelector('#' + id);
if (!g) return;
el[id] = { g: g, halo: g.querySelector('.halo'), orb: g.querySelector('.orb'), beam: g.querySelector('.beam'), spark: g.querySelector('.spark'), cur: { hs: 1, ho: 0.8, os: 1, bo: 0.8, bb: 1 } };
});
// The listening rings, under the core orb.
if (el.core) {
rings = [0, 1, 2].map(function () {
var c = document.createElementNS(NS, 'circle');
c.setAttribute('cx', 16); c.setAttribute('cy', 16); c.setAttribute('r', 5); c.setAttribute('fill', 'none');
c.setAttribute('stroke', '#22C3D6'); c.setAttribute('stroke-width', '.18'); c.setAttribute('opacity', '0');
c.setAttribute('class', 'ring');
el.core.g.insertBefore(c, el.core.g.firstChild);
return c;
});
}
// The meter: 28 bars.
if (meter) {
for (var i = 0; i < (o.bars || 28); i++) { var b = document.createElement('i'); meter.appendChild(b); bars.push(b); hist.push(0); }
}
// The prototype's simulated voice: syllable beats, a slower phrase swell, short pauses between phrases.
function amplitude(t, who) {
var v = V[who] || V.core;
var syll = 0.5 + 0.5 * Math.sin(t * 6.283 * v.rate);
var phrase = 0.62 + 0.38 * Math.sin(t * 6.283 * 0.55 + 1.3);
var jitter = 0.82 + 0.18 * Math.sin(t * 6.283 * 7.3 + who.length);
var gate = Math.sin(t * 6.283 * 0.21 + 0.4) > -0.82 ? 1 : 0.08;
return Math.max(0, Math.min(1, Math.pow(syll, 1.6) * phrase * jitter * gate * v.depth));
}
function micLevel(t) { return 0.35 + 0.3 * Math.sin(t * 6.283 * 2.2) * Math.sin(t * 6.283 * 0.4) + 0.2 * Math.sin(t * 6.283 * 5.1); }
function lerp(a, b, k) { return a + (b - a) * k; }
var t0 = null;
function frame(now) {
if (t0 === null) t0 = now;
var t = (now - t0) / 1000, sp = state === 'speaking' ? speaker : null, a = 0;
if (sp) {
a = orb.levelFn ? orb.levelFn(t) : amplitude(t, sp);
if (kick > 0) { a = Math.min(1, a + kick); kick *= 0.9; }
if (reduce) a = 0.45;
}
orb.level = a;
var k = reduce ? 0.05 : 0.16;
var breath = 0.5 + 0.5 * Math.sin(t * 6.283 / 5);
IDS.forEach(function (id, ix) {
var e = el[id];
if (!e) return;
var c = e.cur, isCore = id === 'core', T;
var own = 0.5 + 0.5 * Math.sin(t * 6.283 / 5 + ix * 1.05);
if (state === 'listening') {
var m = reduce ? 0.4 : Math.max(0, micLevel(t));
T = isCore ? { hs: 1 + 0.1 * m, ho: 0.85, os: 1 + 0.02 * m, bo: 1, bb: 1 } : { hs: 0.92, ho: 0.28, os: 0.97, bo: 0.3, bb: 0.8 };
} else if (state === 'thinking') {
var p = reduce ? 0.5 : 0.5 + 0.5 * Math.sin(t * 6.283 * 1.2);
T = isCore ? { hs: 1 + 0.08 * p, ho: 0.75 + 0.25 * p, os: 1 + 0.015 * p, bo: 1, bb: 1 } : { hs: 1 + 0.03 * own, ho: 0.45 + 0.2 * own, os: 1, bo: 0.5 + 0.3 * p, bb: 1 };
} else if (sp === 'core') {
T = isCore ? { hs: 1 + 0.26 * a, ho: 0.7 + 0.3 * a, os: 1 + 0.045 * a, bo: 1, bb: 1 } : { hs: 1 + 0.06 * a, ho: 0.5 + 0.2 * a, os: 1, bo: 0.55 + 0.45 * a, bb: 1 + 0.5 * a };
} else if (sp) {
if (id === sp) T = { hs: 1 + 0.42 * a, ho: 0.8 + 0.2 * a, os: 1 + 0.09 * a, bo: 1, bb: 1.15 + 0.9 * a };
else if (isCore) T = { hs: 1 + 0.05 * breath, ho: 0.6 + 0.1 * a, os: 1, bo: 1, bb: 1 };
else T = { hs: 0.9, ho: 0.2, os: 0.96, bo: 0.22, bb: 0.75 };
} else {
T = isCore ? { hs: 1 + 0.04 * breath, ho: 0.78 + 0.22 * breath, os: 1 + 0.012 * breath, bo: 1, bb: 1 } : { hs: 1 + 0.05 * own, ho: 0.6 + 0.3 * own, os: 1, bo: 0.7 + 0.2 * own, bb: 1 };
}
c.hs = lerp(c.hs, T.hs, k); c.ho = lerp(c.ho, T.ho, k); c.os = lerp(c.os, T.os, k); c.bo = lerp(c.bo, T.bo, k); c.bb = lerp(c.bb, T.bb, k);
if (e.halo) { e.halo.style.transform = 'scale(' + c.hs.toFixed(3) + ')'; e.halo.style.opacity = c.ho.toFixed(3); }
if (e.orb) { e.orb.style.transform = 'scale(' + c.os.toFixed(3) + ')'; e.orb.style.opacity = (!isCore && c.ho < 0.4) ? (0.55 + c.ho).toFixed(2) : 1; }
if (e.beam) { e.beam.style.opacity = c.bo.toFixed(3); e.beam.style.filter = Math.abs(c.bb - 1) > 0.02 ? 'brightness(' + c.bb.toFixed(2) + ')' : ''; }
if (e.spark) { var ss = sp === 'core' ? 1 + 0.55 * a : 1 + 0.08 * breath; e.spark.style.transform = 'scale(' + ss.toFixed(3) + ')'; }
});
rings.forEach(function (r, i) {
if (state === 'listening' && !reduce) {
var q = ((t * 0.55) + i / 3) % 1;
r.setAttribute('r', (5 + q * 7.5).toFixed(2)); r.setAttribute('opacity', (0.7 * (1 - q)).toFixed(2));
} else if (state === 'listening') { r.setAttribute('r', 6.2 + i * 2); r.setAttribute('opacity', 0.35 - i * 0.1); }
else r.setAttribute('opacity', '0');
});
var lvl = state === 'listening' ? Math.max(0, reduce ? 0.4 : micLevel(t)) : a;
hist.push(lvl); hist.shift();
for (var j = 0; j < bars.length; j++) bars[j].style.height = (4 + hist[j] * 30).toFixed(0) + 'px';
}
function loop(now) { frame(now); requestAnimationFrame(loop); }
orb.set = function (s, node) {
state = s;
speaker = s === 'speaking' ? (V[node] ? node : 'core') : null;
var color = s === 'listening' ? '#22C3D6' : (speaker ? V[speaker].color : '#8B3DFF');
if (meter) meter.style.setProperty('--c', color);
bars.forEach(function (b) { b.style.background = color; });
svg.setAttribute('data-state', s);
if (speaker) svg.setAttribute('data-speaker', speaker); else svg.removeAttribute('data-speaker');
return color;
};
orb.kick = function (x) { kick = x; };
orb.state = function () { return state; };
orb.speaker = function () { return speaker; };
orb.frame = frame;
orb.set('idle');
if (o.start !== false) requestAnimationFrame(loop);
return orb;
}
