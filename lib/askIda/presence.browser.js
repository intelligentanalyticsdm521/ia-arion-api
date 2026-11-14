// IDA Presence: talk to IDA, full page, on the IDA website (the private preview first).
// The look is Brandon's approved voice orb prototype (knowledge-base/walks/MOCKUP_IDA_VOICE_ORB_2026-11-10.html):
// Part 2 "Talk to IDA" (the business box, the tapped questions with who answers, the orb, the tier tag,
// the caption, the input bar and mic, the legal line, "This is a demo business") with Part 1's
// movement (idle breathing, listening rings, IDA speaking, the hand-off, a product speaking) and its
// transcript. Since 13 Nov 2026 (knowledge-base/projects/PRESENCE_MOCKUP_PARITY_2026-11-13.md) the
// movement is the prototype's own engine (orb.browser.js makeOrb, placed before this code by
// presencePage.js), the nodes can be tapped for their voice, and the transcript types with the
// caption, as in the prototype. It talks to LUMEN's public demo API (/api/v1/ida-demo: samples, challenge, visits, ask,
// speak, events) about a made-up business. Wrapped by presencePage.js as (function (C) { ... })(config);
// C = { api, site, portal }. Comment lines starting with // are removed when the page is made.
//
// Voice, in order: the IDA voice from /speak (engine 'audio': real loudness from a Web Audio analyser
// drives the orb); the browser's own voice (engine 'browser', no Azure Speech key yet: the node's
// rate and pitch, loudness from the words being said); text with captions (no voice in this browser,
// sound off, or the spoken-answer cap). Nothing plays before the visitor taps something.
'use strict';
var API = String(C.api || '').replace(/\/+$/, '');
var SITE = String(C.site || '/');
var KEY = 'ida-presence-v1';
// IDA Presence's spoken conversation uses the approved personalities (LUMEN services/ida/personality.js,
// voice guide 13 Nov 2026): IDA's lines, the hand-off and each product's answer in that node's voice.
// Only this page sends it; the Ask IDA bubble asks without it and gets the plain answers.
var SURFACE = 'presence';
var NODES = {
  ida: { svg: 'core', name: 'IDA', color: '#8B3DFF', text: '#B48CFF' },
  arion: { svg: 'arion', name: 'ARION', color: '#2D9CDB', text: '#2D9CDB' },
  spark: { svg: 'spark', name: 'SPARK', color: '#E64A28', text: '#FF7A5C' },
  oliver: { svg: 'oliver', name: 'OLIVER', color: '#FEC82C', text: '#FEC82C' },
  stella: { svg: 'stella', name: 'STELLA', color: '#C2367F', text: '#E66AAE' },
  forge: { svg: 'forge', name: 'FORGE', color: '#27AE7A', text: '#3CCB92' },
  argus: { svg: 'argus', name: 'ARGUS', color: '#97CC04', text: '#97CC04' }
};
// Who answers each tapped question (LUMEN services/ida/demo/intents.js RULES).
var SAMPLE_NODE = { q4: 'stella', post: 'arion', owes: 'oliver', today: 'ida' };
var SVG_IDS = ['core', 'arion', 'spark', 'oliver', 'stella', 'forge', 'argus'];
var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
var $ = function (id) { return document.getElementById(id); };

var S = load();
var info = null, visit = null, starting = null, busy = false;
var state = 'idle', speakingNode = null, rec = null, audioCtx = null;

function load() {
  var d = { sound: true, log: [] };
  try { var s = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (s && typeof s === 'object') { d.sound = s.sound !== false; d.log = Array.isArray(s.log) ? s.log : []; d.visit = s.visit || null; } } catch (e) { /* storage off */ }
  try { var m = localStorage.getItem(KEY + '-sound'); if (m === 'off') d.sound = false; } catch (e) { /* storage off */ }
  return d;
}
function save() {
  try { S.log = S.log.slice(-40); sessionStorage.setItem(KEY, JSON.stringify({ sound: S.sound, log: S.log, visit: visit })); } catch (e) { /* storage off: this page still works */ }
}
function el(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = String(text);
  return e;
}
function get(path) {
  return fetch(API + path).then(function (r) { return r.json().catch(function () { return {}; }); });
}
function post(path, body, keep) {
  return fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), keepalive: !!keep })
    .then(function (r) { return r.status === 204 ? {} : r.json().catch(function () { return {}; }); });
}
function event(type, demoId) {
  if (!visit) return;
  post('/events', { visitId: visit.visitId, type: type, demoId: demoId || null }, true).catch(function () {});
}

// ALTCHA (the platform's self-hosted robot check): proof of work, PBKDF2, run in the browser.
function hex(h) { return new Uint8Array(String(h).match(/../g).map(function (x) { return parseInt(x, 16); })); }
function solve(ch) {
  var P = ch.parameters || {};
  var hash = { 'PBKDF2/SHA-256': 'SHA-256', 'PBKDF2/SHA-384': 'SHA-384', 'PBKDF2/SHA-512': 'SHA-512' }[P.algorithm];
  if (!hash || !window.crypto || !crypto.subtle) return Promise.resolve(null);
  var nonce = hex(P.nonce), salt = hex(P.salt), pre = String(P.keyPrefix || '').toLowerCase(), bits = (P.keyLength || 32) * 8;
  var buf = new Uint8Array(nonce.length + 4), dv = new DataView(buf.buffer), n = 0;
  buf.set(nonce);
  function step() {
    dv.setUint32(nonce.length, n, false);
    return crypto.subtle.importKey('raw', buf, 'PBKDF2', false, ['deriveBits'])
      .then(function (k) { return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: hash, salt: salt, iterations: P.cost }, k, bits); })
      .then(function (b) {
        var h = Array.prototype.map.call(new Uint8Array(b), function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
        if (h.indexOf(pre) === 0) return btoa(JSON.stringify({ challenge: ch, solution: { counter: n, derivedKey: h } }));
        n += 1;
        return n > 2000000 ? null : step();
      });
  }
  return step();
}
function start() {
  if (visit) return Promise.resolve(visit);
  if (starting) return starting;
  starting = get('/challenge')
    .then(function (j) { var ch = j && j.data && j.data.challenge; return ch ? solve(ch) : null; })
    .then(function (altcha) { return post('/visits', { altcha: altcha }); })
    .then(function (j) {
      if (!j || !j.data) throw new Error((j && j.error && j.error.message) || 'IDA is not open right now.');
      var d = j.data;
      visit = { visitId: d.visitId, startFree: (d.startFree && d.startFree.url) || '', portal: d.portal || '', left: d.caps ? d.caps.questionsPerVisit : null, spokenLeft: d.caps ? d.caps.spokenPerVisit : null };
      save();
      drawStartFree();
      drawLeft();
      return visit;
    });
  starting.catch(function () { starting = null; });
  return starting;
}

// the orb: the prototype's own movement (orb.browser.js makeOrb, shared with the orb stage)

var orb = null;
function orbSetup() {
  var svg = $('orb');
  if (!svg) return;
  orb = makeOrb({ svg: svg, meter: $('meter'), reduce: reduce });
  // The prototype: "Or tap any colored node on the logo to see that product's voice."
  SVG_IDS.forEach(function (id) {
    var g = svg.querySelector('#' + id);
    if (!g) return;
    var node = id === 'core' ? 'ida' : id;
    g.setAttribute('tabindex', '0');
    g.setAttribute('role', 'button');
    g.setAttribute('aria-label', NODES[node].name + ' voice');
    g.addEventListener('click', function () { nodeVoice(node); });
    g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); nodeVoice(node); } });
  });
}

// labels: who, state, tier, caption

function setState(s, node) {
  state = s;
  speakingNode = s === 'speaking' ? (node || 'ida') : null;
  var v = NODES[speakingNode] || NODES.ida;
  var color = orb ? orb.set(s, v.svg) : (s === 'listening' ? '#22C3D6' : (s === 'speaking' ? v.color : '#8B3DFF'));
  $('who').style.setProperty('--c', color);
  $('whoName').textContent = s === 'listening' ? 'You' : (s === 'speaking' ? v.name : 'IDA');
  $('whoState').textContent = s === 'idle' ? 'Idle' : s === 'listening' ? 'Listening' : s === 'thinking' ? 'Thinking' : (speakingNode === 'ida' ? 'Speaking' : 'Speaking for IDA');
}
function setTier(text) { $('tier').textContent = text; }
// The caption and the transcript line type out together, as in the prototype's line(); a line cut
// short by the next one is finished at once, so the transcript never keeps half a sentence.
var typing = null, typingDone = null;
function caption(who, text, color, row) {
  $('capWho').textContent = who;
  $('capWho').style.color = color || '';
  var box = $('capTxt'), n = 0, all = String(text || ''), span = row ? row.querySelector('span') : null;
  if (typing) clearTimeout(typing);
  if (typingDone) typingDone();
  typingDone = span ? function () { span.textContent = all; } : null;
  // The caption box has a fixed height (nothing on the page moves while IDA talks): it shows the
  // latest lines, like subtitles; the whole answer is in the transcript.
  var cap = box;
  if (reduce || all.length > 600) { box.textContent = all; if (span) span.textContent = all; typingDone = null; cap.scrollTop = cap.scrollHeight; return; }
  (function tick() {
    n += 2;
    box.textContent = all.slice(0, n);
    if (span) span.textContent = box.textContent;
    cap.scrollTop = cap.scrollHeight;
    if (n < all.length) typing = setTimeout(tick, 18); else typingDone = null;
  })();
}
function line(who, text, node, typed) {
  var d = el('div', 'ln' + (who === 'you' ? ' you' : ''));
  var v = NODES[node] || NODES.ida;
  if (who !== 'you') d.style.setProperty('--c', v.text);
  d.appendChild(el('b', '', who === 'you' ? 'You' : v.name));
  d.appendChild(el('span', '', typed ? '' : text));
  $('tr').appendChild(d);
  $('tr').scrollTop = $('tr').scrollHeight;
  return d;
}

// speaking

function setLevel(f) { if (orb) orb.levelFn = f; }
function stopVoice() {
  try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) { /* none */ }
  if (stopVoice.audio) { try { stopVoice.audio.pause(); } catch (e) { /* none */ } stopVoice.audio = null; }
  setLevel(null);
}
// Say one part of an answer; resolves when it has been said (or could not be).
function sayPart(turnId, part, node, text) {
  if (!S.sound || !visit) return showOnly(node, text);
  return post('/speak', { visitId: visit.visitId, turnId: turnId, part: part, surface: SURFACE }).then(function (j) {
    var d = j && j.data;
    if (!d) return showOnly(node, text);
    if (d.spokenLeft != null) { visit.spokenLeft = d.spokenLeft; drawLeft(); }
    if (d.refused === 'voice_cap') {
      // The spoken-answer cap: IDA says so in text, the answers keep coming in text, demos are offered.
      voiceCapped = true;
      line('ida', d.message, 'ida');
      demoCards(d.demos || []);
      return showOnly(node, text);
    }
    if (d.engine === 'audio' && d.audioBase64) return playAudio(d, node);
    if (d.engine === 'browser' && window.speechSynthesis) return browserVoice(d, node);
    return showOnly(node, text);
  }).catch(function () { return showOnly(node, text); });
}
var voiceCapped = false;
function playAudio(d, node) {
  return new Promise(function (done) {
    var a = new Audio('data:' + d.mime + ';base64,' + d.audioBase64);
    stopVoice.audio = a;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        audioCtx = audioCtx || new AC();
        var src = audioCtx.createMediaElementSource(a), an = audioCtx.createAnalyser();
        an.fftSize = 512;
        src.connect(an); an.connect(audioCtx.destination);
        var buf = new Uint8Array(an.fftSize);
        setLevel(function () {
          an.getByteTimeDomainData(buf);
          var sum = 0;
          for (var i = 0; i < buf.length; i++) { var x = (buf[i] - 128) / 128; sum += x * x; }
          return Math.min(1, Math.sqrt(sum / buf.length) * 3.2);
        });
      }
    } catch (e) { setLevel(null); }
    setState('speaking', node);
    a.onended = a.onerror = function () { setLevel(null); done(); };
    a.play().catch(function () { setLevel(null); done(); });
  });
}
// The browser's own voices, one per node until the IDA voices are on: IDA, ARION and STELLA female;
// SPARK, OLIVER, FORGE and ARGUS male (Brandon, 13 Nov 2026: "OLIVER is supposed to be a male voice",
// which corrects the 11 Nov list). The natural ("Online", "Natural") voices
// first: Microsoft Edge has them built in, so a demo sounds best in Edge.
var FEMALE = /aria|jenny|michelle|\bana\b|emma|ava|sara|zira|samantha|susan|google us english|female/i;
var MALE = /guy|christopher|eric|roger|steffan|andrew|brian|david|mark|davis|tony|jason|male/i;
var NODE_GENDER = { ida: ['f', 0], arion: ['f', 1], stella: ['f', 2], spark: ['m', 0], oliver: ['m', 1], forge: ['m', 2], argus: ['m', 3] };
function pickVoice(node) {
  var all = [];
  try { all = speechSynthesis.getVoices() || []; } catch (e) { return null; }
  var en = all.filter(function (v) { return /^en[-_]US/i.test(v.lang); });
  if (!en.length) en = all.filter(function (v) { return /^en/i.test(v.lang); });
  var rank = function (v) { return /natural|online/i.test(v.name) ? 0 : 1; };
  en.sort(function (a, b) { return rank(a) - rank(b); });
  var g = NODE_GENDER[node] || NODE_GENDER.ida;
  var pool = en.filter(function (v) { return g[0] === 'f' ? FEMALE.test(v.name) && !/\bmale\b/i.test(v.name) : MALE.test(v.name) && !FEMALE.test(v.name); });
  if (!pool.length) pool = en;
  return pool.length ? pool[g[1] % pool.length] : null;
}
function browserVoice(d, node) {
  return new Promise(function (done) {
    var u = new SpeechSynthesisUtterance(d.speechText || d.text || '');
    if (d.voice) { u.rate = d.voice.rate || 1; u.pitch = d.voice.pitch || 1; u.lang = d.voice.lang || 'en-US'; }
    var pv = pickVoice(node);
    if (pv) { u.voice = pv; u.lang = pv.lang; }
    var finished = false;
    var end = function () { if (!finished) { finished = true; done(); } };
    u.onboundary = function () { if (orb) orb.kick(0.35); };
    u.onend = end;
    u.onerror = end;
    setState('speaking', node);
    speechSynthesis.speak(u);
    // Some browsers never fire onend: the words at an easy pace, plus a margin.
    setTimeout(end, 2500 + String(u.text).length * 95);
  });
}
// The orb speaks at least as long as the words take to read, even when a voice ends early (a
// browser with no voices installed, a silent test voice) or never starts.
function readTime(text) { return Math.min(9000, 900 + String(text || '').length * 38); }
function atLeastRead(p, text) {
  var t = new Promise(function (done) { setTimeout(done, readTime(text)); });
  return Promise.all([p, t]);
}
// No voice: the orb still moves for the time the words take to read.
function showOnly(node, text) {
  return new Promise(function (done) {
    setState('speaking', node);
    setTimeout(done, readTime(text));
  });
}

// Tap a node: that node says who it is (the prototype's SAMPLE lines and its manual()), in its own
// browser voice when sound is on. No question is spent and nothing is asked of the demo API.
var NODE_LINES = {
  ida: 'This is how IDA looks when it talks.',
  arion: 'ARION here: website, social, reviews and ads.',
  spark: 'SPARK here: customers, leads and campaigns.',
  oliver: 'OLIVER here: quotes, jobs and invoices.',
  stella: 'STELLA here: your books and your numbers.',
  forge: 'FORGE here: custom software for your business.',
  argus: 'ARGUS here: watches and automations.'
};
// The names as the voice should say them (IDA is the name Ida; ARION is AIR-ee-on), on screen as written.
function spokenNames(text) { return String(text).replace(/IDA/g, 'Ida').replace(/ARION/g, 'Air-ee-on').replace(/(SPARK|OLIVER|STELLA|FORGE|ARGUS)/g, function (w) { return w.charAt(0) + w.slice(1).toLowerCase(); }); }
var nodeTurn = 0;
function nodeVoice(node) {
  if (busy || rec || !NODES[node]) return;
  stopVoice();
  var v = NODES[node], text = NODE_LINES[node], turn = ++nodeTurn;
  setTier(node === 'ida' ? 'IDA Basic' : 'IDA Advanced');
  caption(v.name, text, v.text, line(node, text, node, true));
  var pitch = orb && orb.V[v.svg] ? orb.V[v.svg].pitch : 1;
  var said = S.sound && window.speechSynthesis ? browserVoice({ speechText: spokenNames(text), voice: { rate: 1.02, pitch: pitch, lang: 'en-US' } }, node) : showOnly(node, text);
  atLeastRead(said, text).then(function () {
    if (turn === nodeTurn && !busy && !rec) { setState('idle'); setTier('IDA Basic'); }
  });
}

// asking

function ask(o) {
  if (busy) return;
  var label = o.label || o.question;
  if (!label) return;
  busy = true;
  nodeTurn += 1;
  setBusy(true);
  stopVoice();
  caption('You', label, '#AEB8D6', line('you', label, null, true));
  // On a phone the orb sits under the questions: bring it into view so the answer is seen and heard.
  var orbBox = $('orb'), r = orbBox.getBoundingClientRect();
  if (r.top < 0 || r.top > window.innerHeight * 0.5) { try { orbBox.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }); } catch (e) { orbBox.scrollIntoView(); } }
  setState('thinking');
  setTier('Thinking');
  start().then(function (v) {
    var body = { visitId: v.visitId, inputMode: o.voice ? 'voice' : 'typed', surface: SURFACE };
    if (o.sampleId) body.sampleId = o.sampleId; else body.question = o.question;
    return post('/ask', body);
  }).then(function (j) {
    var a = j && j.data;
    if (!a) a = { answer: (j && j.error && j.error.message) || 'IDA could not answer just now. Try a sample question.', node: 'ida', tier: 'IDA Basic' };
    if (a.questionsLeft != null) { visit.left = a.questionsLeft; }
    S.log.push({ k: 'you', t: label });
    S.log.push({ k: 'ida', t: a.answer, n: a.node || 'ida' });
    save();
    drawLeft();
    return answer(a);
  }).catch(function (e) {
    var msg = (e && e.message) || 'IDA is not open right now.';
    line('ida', msg, 'ida');
    caption('IDA', msg, NODES.ida.text);
  }).then(function () {
    busy = false;
    setBusy(false);
    setState('idle');
    setTier('IDA Basic');
  });
}
function answer(a) {
  var node = NODES[a.node] ? a.node : 'ida';
  var v = NODES[node];
  setTier(a.tier || 'IDA Basic');
  var said = Promise.resolve();
  if (a.handoff && node !== 'ida') {
    // The hand-off is spoken: IDA says who is taking over, then that voice starts.
    said = said.then(function () {
      caption('IDA', a.handoff, NODES.ida.text, line('ida', a.handoff, 'ida', true));
      return a.turnId && !voiceCapped ? atLeastRead(sayPart(a.turnId, 'handoff', 'ida', a.handoff), a.handoff) : showOnly('ida', a.handoff);
    });
  }
  return said.then(function () {
    var row = line(node, a.answer, node, true);
    if (a.simulated) row.appendChild(el('small', '', (a.simulated.wouldDo ? a.simulated.wouldDo + '. ' : '') + (a.simulated.label || 'Demo: nothing was sent or changed')));
    // The caption is the answer as written (digits, not the words the voice is given for numbers).
    caption(v.name, a.answer, v.text, row);
    demoCards(a.demos || []);
    if (a.closing) line('ida', a.closing, 'ida');
    return a.turnId && !voiceCapped ? atLeastRead(sayPart(a.turnId, 'answer', node, a.spoken || a.answer), a.spoken || a.answer) : showOnly(node, a.spoken || a.answer);
  });
}
function demoCards(demos) {
  (demos || []).forEach(function (d) {
    var p = String(d.product || '').toLowerCase();
    var card = el('div', 'demo');
    card.style.setProperty('--c', (NODES[p] || NODES.ida).color);
    card.appendChild(el('b', '', d.title));
    card.appendChild(el('span', '', d.shows));
    var portal = C.portal || (visit && visit.portal) || '';
    var url = d.videoUrl || (portal && d.tourId ? String(portal).replace(/\/+$/, '') + '/app/help/' + encodeURIComponent(d.tourId) : '');
    if (url) {
      var a = el('a', '', d.videoUrl ? 'Watch the demo' : 'Open the walkthrough');
      a.href = url; a.target = '_blank'; a.rel = 'noopener';
      a.addEventListener('click', function () { event('demo_opened', d.id); });
      card.appendChild(a);
    }
    $('tr').appendChild(card);
  });
  $('tr').scrollTop = $('tr').scrollHeight;
}

// listening (the browser's own speech recognition; typed always works)

function canListen() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); }
function listen() {
  if (busy) return;
  if (rec) { rec.stop(); return; }
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  stopVoice();
  nodeTurn += 1;
  rec = new SR();
  rec.lang = 'en-US';
  rec.interimResults = true;
  var heard = '', limit = setTimeout(function () { if (rec) rec.stop(); }, ((info && info.caps && info.caps.voiceMaxSeconds) || 15) * 1000);
  setState('listening');
  setTier('Listening');
  $('mic').classList.add('on');
  $('mic').setAttribute('aria-pressed', 'true');
  caption('You', 'Listening...', '#22C3D6');
  rec.onresult = function (e) {
    heard = '';
    for (var i = 0; i < e.results.length; i++) heard += e.results[i][0].transcript;
    heard = heard.replace(/\b(idaho|ida|i\s*\.?\s*d\s*\.?\s*a\.?|aida)\b/gi, 'IDA');
    $('capTxt').textContent = heard;
  };
  rec.onerror = function () { /* onend follows */ };
  rec.onend = function () {
    clearTimeout(limit);
    rec = null;
    $('mic').classList.remove('on');
    $('mic').setAttribute('aria-pressed', 'false');
    var q = heard.trim().slice(0, 300);
    if (q) ask({ question: q, voice: true });
    else { setState('idle'); setTier('IDA Basic'); caption('IDA', "Didn't catch that. Tap the mic and try again, or type it.", NODES.ida.text); }
  };
  rec.start();
}

// the page

function setBusy(b) {
  $('send').disabled = b;
  Array.prototype.forEach.call(document.querySelectorAll('.pr button'), function (x) { x.disabled = b; });
}
function drawLeft() {
  var parts2 = [];
  if (visit && visit.left != null) parts2.push(visit.left > 0 ? visit.left + (visit.left === 1 ? ' question left in this demo.' : ' questions left in this demo.') : 'Demo questions used up. There is no limit in the software.');
  if (visit && visit.spokenLeft != null && S.sound) parts2.push(visit.spokenLeft > 0 ? visit.spokenLeft + (visit.spokenLeft === 1 ? ' spoken answer left.' : ' spoken answers left.') : 'Answers now come in text.');
  $('left').textContent = parts2.join(' ');
}
// Start free carries the visit (?demo=), so a sign-up traces back to IDA Presence. A page made with
// its own Portal (the private preview: the UAT Portal) keeps that Portal; else the visit's link.
function drawStartFree() {
  var a = $('startFree');
  if (!visit) return;
  if (C.portal) a.href = String(C.portal).replace(/\/+$/, '') + '/pricing?demo=' + encodeURIComponent(visit.visitId);
  else if (visit.startFree) a.href = visit.startFree;
}
function drawSound() {
  $('sound').checked = !!S.sound;
  drawLeft();
}
function drawInfo() {
  $('bizName').textContent = 'You are running: ' + info.business;
  $('bizLine').textContent = info.lines && info.lines.demoData ? info.lines.demoData : '';
  if (info.lines && info.lines.mic) $('legal').textContent = info.lines.mic + ' The demo cannot send, post or charge anything.' + (canListen() && info.lines.browserListening ? ' ' + info.lines.browserListening : '');
  $('q').placeholder = 'Ask IDA anything about ' + info.business;
  var box = $('prompts');
  box.textContent = '';
  (info.samples || []).forEach(function (s) {
    var node = SAMPLE_NODE[s.id] || 'ida';
    var b = el('button', '');
    b.type = 'button';
    b.appendChild(el('span', '', '"' + s.text + '"'));
    var tag = el('em', '', NODES[node].name);
    // Each tag wears its node's own color; IDA's is IDA's (Ultraviolet, white words), never Aqua, which
    // read as FORGE green beside the product tags (Brandon, 13 Nov 2026: "IDA in the panel is FORGE green").
    tag.style.setProperty('--c', NODES[node].color);
    if (node === 'ida') tag.style.color = '#FFFFFF';
    b.appendChild(tag);
    b.addEventListener('click', function () { ask({ sampleId: s.id, label: s.text }); });
    box.appendChild(b);
  });
}
function closed(msg) {
  $('bizName').textContent = 'IDA Presence is not open right now.';
  $('bizLine').textContent = msg || 'Try again in a little while.';
  setBusy(true);
  $('mic').disabled = true;
}
function build() {
  try { if (window.speechSynthesis) speechSynthesis.getVoices(); } catch (e) { /* no voices */ }
  orbSetup();
  setState('idle');
  drawSound();
  if (!canListen()) {
    $('mic').hidden = true;
    $('micHint').textContent = 'Talking needs Chrome, Edge or Safari. Type your question instead.';
  }
  $('mic').addEventListener('click', listen);
  $('sound').addEventListener('change', function () {
    S.sound = !!$('sound').checked;
    if (!S.sound) stopVoice();
    try { localStorage.setItem(KEY + '-sound', S.sound ? 'on' : 'off'); } catch (e) { /* storage off */ }
    save();
    drawSound();
  });
  $('form').addEventListener('submit', function (e) {
    e.preventDefault();
    var q = $('q').value.trim();
    if (!q || busy) return;
    $('q').value = '';
    ask({ question: q });
  });
  $('startFree').addEventListener('click', function () { event('start_free_clicked'); });
  $('home').href = SITE;
  if (S.visit) { visit = S.visit; drawStartFree(); drawLeft(); }
  S.log.forEach(function (m) { line(m.k === 'you' ? 'you' : 'ida', m.t, m.k === 'you' ? null : m.n); });
  get('/samples').then(function (j) {
    if (!j || !j.data) return closed(j && j.error && j.error.message);
    info = j.data;
    if (info.mode === 'off') return closed();
    drawInfo();
  }).catch(function () { closed(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { stopVoice(); if (rec) rec.stop(); } });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
