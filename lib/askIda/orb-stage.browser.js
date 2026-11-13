// The IDA orb stage: Part 1 of Brandon's approved voice orb prototype (knowledge-base/walks/
// MOCKUP_IDA_VOICE_ORB_2026-11-10.html, "The orb: press a state, or play the hand-off") as its own
// page, with the prototype's own controls (the four states, Play the hand-off, tap a node, the
// transcript, the browser voice box) and the same movement as IDA Presence (orb.browser.js makeOrb).
// Made for the video recorder (Brandon, 13 Nov 2026: "for the actual presence and the future videos
// I'd rather use that super detailed mock up"): window.IDAOrb drives it from a script.
//   IDAOrb.state(s, node)        idle | listening | thinking | speaking (node: ida/core or a product)
//   IDAOrb.drive(node, env)      speak with a real voice's loudness, 60 values a second; resolves at the end
//   IDAOrb.line(node, text, ms)  a transcript line and the caption, typed over ms
//   IDAOrb.handoff()             the prototype's hand-off (You, IDA, You, IDA, ARION)
//   IDAOrb.clear()               stop, empty the transcript, back to idle
// Query: ?bare=1 shows only the orb, the speaker label and the meter (a clean card for a video);
// ?size=720 draws the orb up to 720 px wide (the prototype's is 440);
// ?caption=1 also shows the tier tag and the caption under the meter (Part 2's);
// ?state=listening|thinking|speaking&node=arion starts in that state (a still for a thumbnail).
// Wrapped by orbStage.js as (function (C) { ... })(config). Comment lines starting with // are removed.
'use strict';
var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
var $ = function (id) { return document.getElementById(id); };
var orb = makeOrb({ svg: $('orb'), meter: $('meter'), reduce: reduce });
var V = orb.V;
var q = {};
try { new URLSearchParams(location.search).forEach(function (v, k) { q[k] = v; }); } catch (e) { /* no query */ }
if (q.bare === '1' || C.bare) document.body.classList.add('bare');
if (q.caption === '1') document.body.classList.add('caption');
if (/^\d{2,4}$/.test(q.size || '')) document.querySelector('.orbwrap').style.maxWidth = q.size + 'px';
function key(node) { return node === 'ida' || !node ? 'core' : node; }
var whoBox = $('who'), whoName = $('whoName'), whoState = $('whoState');
var tr = $('tr'), timers = [], snd = $('snd');
// The prototype's setState: 'idle' | 'listening' | 'core' | a product; 'thinking' added for Presence.
function setState(s) {
  var speaking = !!V[s];
  var color = orb.set(speaking ? 'speaking' : s, speaking ? s : null);
  whoBox.style.setProperty('--c', color);
  whoName.textContent = s === 'listening' ? 'You' : (speaking ? V[s].name : 'IDA');
  whoState.textContent = s === 'idle' ? 'Idle' : s === 'listening' ? 'Listening' : s === 'thinking' ? 'Thinking' : (s === 'core' ? 'Speaking' : 'Speaking for IDA');
  Array.prototype.forEach.call(document.querySelectorAll('#states button'), function (b) { b.classList.toggle('on', b.getAttribute('data-s') === s); });
}
function clearRun() { timers.forEach(clearTimeout); timers = []; orb.levelFn = null; try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) { /* none */ } }
function say(who, text) {
  if (!snd || !snd.checked || !window.speechSynthesis || who === 'you') return;
  var u = new SpeechSynthesisUtterance(String(text).replace(/\bIDA\b/g, 'Ida').replace(/\bARION\b/g, 'Air-ee-on'));
  u.pitch = V[who].pitch; u.rate = 1.02; speechSynthesis.speak(u);
}
function line(who, text, ms) {
  var d = document.createElement('div'), v = V[who];
  d.className = 'ln' + (who === 'you' ? ' you' : '');
  if (v) d.style.setProperty('--c', v.color === '#8B3DFF' ? '#B48CFF' : v.color);
  var b = document.createElement('b'); b.textContent = who === 'you' ? 'You' : v.name;
  var s = document.createElement('span');
  d.appendChild(b); d.appendChild(s); tr.appendChild(d);
  $('capWho').textContent = b.textContent;
  $('capWho').style.color = v ? (v.color === '#8B3DFF' ? '#B48CFF' : v.color) : '#AEB8D6';
  say(who, text);
  if (reduce) { s.textContent = text; $('capTxt').textContent = text; return; }
  var n = 0, step = Math.max(12, ms / text.length);
  (function tick() { n++; s.textContent = text.slice(0, n); $('capTxt').textContent = s.textContent; if (n < text.length) timers.push(setTimeout(tick, step)); })();
}
var SCRIPT = [
  { s: 'listening', who: 'you', ms: 2600, tier: 'Listening', text: 'Hey IDA, what are my Q4 projections compared to my actuals?' },
  { s: 'core', who: 'core', ms: 7200, tier: 'IDA Basic', text: 'Q4 is projected at $86,000. With seven weeks left you have booked $61,400. That is 71 percent. Snow contracts are ahead of plan. Fall cleanups are behind.' },
  { s: 'listening', who: 'you', ms: 2400, tier: 'Listening', text: 'What should I post this week to fill the gap?' },
  { s: 'core', who: 'core', ms: 2800, tier: 'IDA Basic', text: "That is ARION's area. Handing you over." },
  { s: 'arion', who: 'arion', ms: 8200, tier: 'IDA Advanced', text: 'ARION here. Your snow posts got the most reach last month. I would post a photo with "two route spots left" on Thursday morning and boost it in your service area. Want a draft?' }
];
function play() {
  clearRun(); tr.textContent = ''; var at = 0;
  return new Promise(function (done) {
    SCRIPT.forEach(function (st) {
      timers.push(setTimeout(function () { setState(st.s); $('tier').textContent = st.tier; line(st.who, st.text, st.ms * 0.8); }, at));
      at += st.ms + 500;
    });
    timers.push(setTimeout(function () { setState('idle'); done(); }, at));
  });
}
var SAMPLE = { core: 'This is how IDA looks when it talks.', arion: 'ARION here: website, social, reviews and ads.', spark: 'SPARK here: customers, leads and campaigns.', oliver: 'OLIVER here: quotes, jobs and invoices.', stella: 'STELLA here: your books and your numbers.', forge: 'FORGE here: custom software for your business.', argus: 'ARGUS here: watches and automations.' };
function manual(s) {
  clearRun(); tr.textContent = ''; setState(s);
  $('tier').textContent = s === 'listening' ? 'Listening' : (s === 'idle' || s === 'core' ? 'IDA Basic' : 'IDA Advanced');
  if (s === 'listening') line('you', 'Hey IDA...', 900);
  else if (V[s]) line(s, SAMPLE[s], 2600);
  else { $('capWho').textContent = 'IDA'; $('capWho').style.color = ''; $('capTxt').textContent = 'Tap a question or the mic to start.'; }
}
Array.prototype.forEach.call(document.querySelectorAll('#states button'), function (b) { b.addEventListener('click', function () { manual(b.getAttribute('data-s')); }); });
$('play').addEventListener('click', function () { play(); });
orb.IDS.forEach(function (id) {
  var g = $('orb').querySelector('#' + id);
  if (!g) return;
  g.setAttribute('tabindex', '0'); g.setAttribute('role', 'button'); g.setAttribute('aria-label', V[id].name + ' voice');
  g.addEventListener('click', function () { manual(id); });
  g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); manual(id); } });
});
// For a script: a real voice's loudness (60 values a second) drives the speaking node, like IDA
// Presence's Web Audio analyser does with the IDA voices.
function drive(node, env, o) {
  var k = key(node), list = Array.prototype.slice.call(env || []), t0 = null;
  if (!V[k]) return Promise.reject(new Error('no such node: ' + node));
  clearRun();
  setState(k);
  orb.levelFn = function () {
    var now = performance.now();
    if (t0 === null) t0 = now;
    var f = (now - t0) / 1000 * 60, i = Math.floor(f);
    if (i >= list.length - 1) return 0;
    return Math.max(0, Math.min(1, list[i] + (list[i + 1] - list[i]) * (f - i)));
  };
  return new Promise(function (done) {
    timers.push(setTimeout(function () { orb.levelFn = null; if (!(o && o.hold)) setState('idle'); done(); }, Math.ceil(list.length / 60 * 1000) + 120));
  });
}
window.IDAOrb = {
  orb: orb,
  state: function (s, node) { clearRun(); setState(s === 'speaking' ? key(node) : s); },
  drive: drive,
  line: function (node, text, ms) { line(node === 'you' ? 'you' : key(node), String(text || ''), ms || 2000); },
  handoff: play,
  clear: function () { clearRun(); tr.textContent = ''; setState('idle'); }
};
setState('idle');
if (q.state) window.IDAOrb.state(q.state, q.node);
