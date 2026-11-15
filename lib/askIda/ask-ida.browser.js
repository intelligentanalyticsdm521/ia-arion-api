// Ask IDA bubble for a Website Studio site (getida.ai): bottom right on every page, IDA Basic.
// The look is Brandon's approved Ask IDA State A (knowledge-base/walks/MOCKUP_ASK_IDA_CHAT_2026-11-10.html).
// It answers questions about the website and the software, and about a made-up demo business, from
// LUMEN's public demo API (/api/v1/ida-demo: challenge, visits, ask, events, speak).
// Wrapped by askIdaWidget.js as (function (C) { ... })(config); C = { api, voice, presence, top, cta, site, greeting }.
// site: the website's key, sent with every call, so LUMEN answers for this site from its own pages
// (intelligentanalyticsdm.com, getida.ai; LUMEN services/ida/demo/sites.js). greeting: the site's own first line.
// IDA's mark (the approved IDA AI nodes icon) is an image from the demo API (GET /mark.svg): the icon is too
// big for the 20,000-character code box. If it does not load, the gradient dot is drawn in its place.
// top: px kept clear at the top of the screen when the chat is open (the site's header and its button).
// The soft Aqua ring's CSS is one line (the @keyframes rg line); askIdaEmbed leaves it out with ring: false (the IA site).
// cta: { label, href } in place of every Start free in the chat (the Intelligent Analytics site: Book a call).
// Comment lines starting with // are removed when the embed is made; keep code on its own lines.
'use strict';
if (window.__idaAsk) return;
window.__idaAsk = 1;
var API = String(C.api || '').replace(/\/+$/, '');
var KEY = 'ida-ask-v1';
var COLORS = { arion: '#2D9CDB', spark: '#E64A28', oliver: '#FEC82C', stella: '#C2367F', forge: '#27AE7A', argus: '#97CC04' };
var CSS = [
  ':host{all:initial}',
  '*{box-sizing:border-box}',
  '.w{position:fixed;right:20px;bottom:20px;z-index:2147483000;display:flex;flex-direction:column;align-items:flex-end;gap:12px;--fb:Inter,"Segoe UI",system-ui,sans-serif;--fh:Sora,"Segoe UI",system-ui,sans-serif;font:14px/1.5 var(--fb);color:#0B1020}',
  'button,input{font:inherit}',
  'button:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid #22C3D6;outline-offset:2px}',
  '.bub{position:relative;display:inline-flex;align-items:center;gap:10px;background:#0F1630;color:#fff;border:0;border-radius:999px;padding:8px 18px 8px 8px;font:700 14px var(--fh);cursor:pointer;box-shadow:0 10px 28px rgba(15,22,48,.35)}',
  // The soft Aqua ring (getida.ai's bold effects, approved 15 Nov 2026, effect 12): two rings take turns every 2.8 s; still while the chat is open, never for reduced motion.
  '@media (prefers-reduced-motion:no-preference){.bub::before,.bub::after{content:"";position:absolute;inset:-2px;border-radius:inherit;border:2px solid #22c3d6e6;opacity:0;pointer-events:none;animation:rg 2.8s ease-out infinite}.bub::after{animation-delay:1.4s}.open .bub::before,.open .bub::after{animation:none}@keyframes rg{0%{opacity:.95}to{opacity:0;transform:scale(1.32,1.75)}}}',
  '.orb{width:38px;height:38px;border-radius:50%;background:radial-gradient(circle,#22C3D6 0%,#8B3DFF 100%);box-shadow:0 0 14px rgba(139,61,255,.45);flex:none;display:inline-block}',
  '.orb.s{width:22px;height:22px;box-shadow:none}',
  '.mk{flex:none;display:block}',
  '.pop{width:380px;height:min(600px,calc(100vh - 100px - var(--top,0px)));background:#fff;border:1px solid #E2E6F0;border-radius:16px;box-shadow:0 18px 44px rgba(15,22,48,.22);display:flex;flex-direction:column;overflow:hidden}',
  '.pop[hidden]{display:none}',
  '.ph{background:#0F1630;color:#fff;padding:10px 12px;display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;font:700 14px var(--fh);white-space:nowrap}',
  '.ph .sp{flex:1}',
  '.ph button{background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.2);color:#fff;border-radius:8px;padding:3px 8px;font:600 12px var(--fb);cursor:pointer}',
  '.ph button[aria-pressed="true"]{background:#fff;color:#0F1630}',
  '.ph a.talk{background:linear-gradient(90deg,#22C3D6,#8B3DFF);border:0;color:#fff;border-radius:8px;padding:3px 9px;font:600 12px var(--fb);text-decoration:none}',
  '.tier{font:600 11px var(--fb);color:#B9F5FF;background:rgba(34,195,214,.14);border:1px solid rgba(34,195,214,.5);border-radius:999px;padding:1px 8px}',
  '.pb{padding:12px;display:flex;flex-direction:column;gap:10px;background:#F7F8FC;overflow-y:auto;flex:1;min-height:0}',
  '.me{align-self:flex-end;background:#8B3DFF;color:#fff;border-radius:14px 14px 4px 14px;padding:9px 12px;max-width:88%;overflow-wrap:anywhere}',
  '.ida{display:flex;gap:8px;align-items:flex-start}',
  '.ai{background:#fff;border:1px solid #E2E6F0;border-radius:14px 14px 14px 4px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;min-width:0;flex:1;overflow-wrap:anywhere}',
  '.rh{font:600 11px var(--fb);letter-spacing:.08em;text-transform:uppercase;color:#5A6478;display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
  '.chip{display:inline-flex;align-items:center;gap:6px;background:#fff;border:1px solid #E2E6F0;border-radius:999px;padding:2px 9px;font:600 12px var(--fb);color:#0F1630;white-space:nowrap;text-transform:none;letter-spacing:0}',
  '.dot{width:10px;height:10px;border-radius:50%;background:var(--c);display:inline-block;flex:none}',
  '.task{display:flex;flex-direction:column;gap:4px;border:1px solid #E2E6F0;border-left:4px solid var(--c);border-radius:10px;padding:8px 10px;background:#FAFBFE}',
  '.task b{color:#0F1630}',
  '.allow{display:flex;gap:6px;flex-wrap:wrap}',
  '.allow a,.allow button{border:1px solid #C3CADB;border-radius:8px;padding:5px 10px;font:600 12px var(--fb);background:#fff;color:#0F1630;cursor:pointer;text-decoration:none;display:inline-block}',
  '.allow .k{background:#8B3DFF;border-color:#8B3DFF;color:#fff}',
  '.sugg{display:flex;flex-wrap:wrap;gap:6px}',
  '.sugg button{border:1px solid #D6DCEB;border-radius:999px;padding:4px 10px;font-size:12px;color:#0F1630;background:#fff;cursor:pointer;text-align:left}',
  '.pf{padding:10px 12px;border-top:1px solid #E2E6F0;background:#fff;display:flex;flex-direction:column;gap:6px}',
  '.cmp{display:flex;gap:8px;align-items:center;background:#fff;border:1px solid #C3CADB;border-radius:12px;padding:5px 5px 5px 10px}',
  '.cmp input{flex:1;min-width:0;border:0;outline:0;font-size:14px;color:#0B1020;background:transparent;padding:4px 0}',
  '.send,.mic{width:30px;height:30px;border-radius:8px;background:#8B3DFF;color:#fff;border:0;display:grid;place-items:center;cursor:pointer;flex:none;padding:0}',
  '.mic{background:#0F1630}.mic.on{background:#C2367F}.mic[hidden]{display:none}',
  '.send:disabled{opacity:.5;cursor:default}',
  '.tiny{font-size:12px;color:#5A6478}',
  '.pw{display:flex;align-items:center;justify-content:center;gap:6px;font-size:11px;color:#8A94AE;letter-spacing:.02em}.pw .mk{opacity:.9}',
  '.wait{color:#5A6478;font-style:italic}',
  '.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}',
  '@media (max-width:560px){.w{right:12px;bottom:12px}.w.open .bub{display:none}.w.open .pop{position:fixed;inset:var(--top,0px) 0 0;width:auto;height:auto;border-radius:0;border:0}}'
].join('');

var S = load();
var host, root, wrap, pop, bub, logEl, input, sendB, micB, leftEl, segT, segV, busy = false, starting = null;

// Storage off: the chat still works on this page.
function load() {
  try { var s = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (s && typeof s === 'object') return s; } catch (e) {}
  return { log: [], open: false, mode: 'text' };
}
function save() {
  try { S.log = S.log.slice(-40); sessionStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {}
}
function el(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = String(text);
  return e;
}
function post(path, body, keep) {
  body = body || {};
  if (C.site) body.site = C.site;
  return fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: !!keep })
    .then(function (r) { return r.status === 204 ? {} : r.json().catch(function () { return {}; }); });
}
function event(type, demoId) {
  if (!S.visit) return;
  post('/events', { visitId: S.visit.visitId, type: type, demoId: demoId || null }, true).catch(function () {});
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
  if (S.visit) return Promise.resolve(S.visit);
  if (starting) return starting;
  starting = fetch(API + '/challenge').then(function (r) { return r.json(); })
    .then(function (j) { var ch = j && j.data && j.data.challenge; return ch ? solve(ch) : null; })
    .then(function (altcha) { return post('/visits', { altcha: altcha }); })
    .then(function (j) {
      if (!j || !j.data) throw Object.assign(new Error((j && j.error && j.error.message) || 'Ask IDA is not open right now.'), { shown: true });
      var d = j.data;
      S.visit = { visitId: d.visitId, business: d.business, startFree: (d.startFree && d.startFree.url) || '', portal: d.portal || '', lines: d.lines || {}, samples: d.samples || [], siteSamples: d.siteSamples || [], left: d.caps ? d.caps.questionsPerVisit : null };
      save();
      tagStartFree();
      return S.visit;
    });
  starting.catch(function () { starting = null; });
  return starting;
}

// Every Start free on the page carries the visit, so a sign-up traces back to Ask IDA. The Portal is
// app.getida.ai since 13 Nov 2026 (portal.* before it; uat-* for the private preview).
function tagStartFree() {
  if (!S.visit) return;
  Array.prototype.forEach.call(document.querySelectorAll('a[href]'), function (a) {
    var u;
    try { u = new URL(a.getAttribute('href'), location.href); } catch (e) { return; }
    if (!/^(uat-)?(portal|app)\./.test(u.hostname) || !/^\/(pricing|signup)\/?$/.test(u.pathname)) return;
    u.searchParams.set('demo', S.visit.visitId);
    a.setAttribute('href', u.toString());
    if (!a.__idaTag) { a.__idaTag = 1; a.addEventListener('click', function () { event('start_free_clicked'); }); }
  });
}

function href(h) {
  if (h === 'start-free') {
    if (S.visit && S.visit.startFree) return S.visit.startFree;
    // No visit (the demo is closed or used up for today): the page's own Start free (the Portal's
    // .../pricing; the site's own Pricing page is /pricing/, with the slash).
    var own = document.querySelector('a[href$="/pricing"]');
    return own ? own.href : '#';
  }
  if (h === 'log-in') return S.visit && S.visit.portal ? S.visit.portal + '/' : '#';
  return h;
}
function linkBtn(label, url, primary, onClick) {
  var a = el('a', primary ? 'k' : '', label);
  a.href = url;
  if (/^https?:/.test(url) && url.indexOf(location.origin) !== 0) { a.target = '_blank'; a.rel = 'noopener'; }
  if (onClick) a.addEventListener('click', onClick);
  return a;
}
// The site's own next step (C.cta) stands in for Start free.
function startFreeBtn(primary) {
  if (C.cta) return linkBtn(C.cta.label, C.cta.href, primary);
  return linkBtn('Start free', href('start-free'), primary, function () { event('start_free_clicked'); });
}

// IDA's mark, px square; the gradient dot (cls) if the picture does not load.
function mark(px, cls) {
  var i = el('img', 'mk');
  i.src = API + '/mark.svg';
  i.alt = '';
  i.width = i.height = px;
  i.onerror = function () { i.replaceWith(el('span', cls)); };
  return i;
}

function product(node) { return node && node !== 'ida' && COLORS[node] ? node : null; }
function chip(node) {
  var c = el('span', 'chip');
  var d = el('i', 'dot');
  d.style.setProperty('--c', COLORS[node]);
  c.appendChild(d);
  c.appendChild(document.createTextNode(node.toUpperCase()));
  return c;
}

function bubbleRow(card) {
  var row = el('div', 'ida');
  row.appendChild(mark(20, 'orb s'));
  row.appendChild(card);
  logEl.appendChild(row);
  logEl.scrollTop = logEl.scrollHeight;
  return row;
}

function demoCards(card, demos) {
  (demos || []).forEach(function (d) {
    var p = String(d.product || '').toLowerCase();
    var t = el('div', 'task');
    t.style.setProperty('--c', COLORS[p] || '#8B3DFF');
    var h = el('div', 'rh');
    if (COLORS[p]) h.appendChild(chip(p));
    h.appendChild(document.createTextNode('Demo'));
    t.appendChild(h);
    t.appendChild(el('b', '', d.title));
    t.appendChild(el('span', 'tiny', d.shows));
    var url = d.videoUrl || (S.visit && S.visit.portal && d.tourId ? S.visit.portal + '/app/help/' + encodeURIComponent(d.tourId) : '');
    if (url) {
      var bar = el('div', 'allow');
      bar.appendChild(linkBtn(d.videoUrl ? 'Watch the demo' : 'Open the walkthrough', url, true, function () { event('demo_opened', d.id); }));
      t.appendChild(bar);
    }
    card.appendChild(t);
  });
}

// One answer from IDA, drawn the State A way: who IDA asked, the answer, links, demos, the close.
// A visitor never sees a browser error ("Failed to fetch"): only the server's own words, else a plain line (15 Nov 2026).
function said(e) { return e && e.shown ? e.message : 'IDA could not connect just now. Please try again in a moment.'; }
function drawAnswer(a) {
  var card = el('div', 'ai');
  var p = product(a.node);
  if (p) {
    var h = el('span', 'rh', 'IDA asked ');
    h.appendChild(chip(p));
    card.appendChild(h);
  }
  card.appendChild(el('span', '', a.answer));
  if (a.simulated) card.appendChild(el('span', 'tiny', (a.simulated.wouldDo ? a.simulated.wouldDo + '. ' : '') + (a.simulated.label || 'Demo: nothing was sent or changed')));
  // The answer's next steps (a site's Book a call, Start free, Ask a person, a page), else its one link.
  var bar = el('div', 'allow');
  (a.links && a.links.length ? a.links : a.link ? [a.link] : []).forEach(function (l) {
    if (l.href && l.href !== '#') bar.appendChild(l.href === 'start-free' ? startFreeBtn(true) : linkBtn(l.label, href(l.href), false));
  });
  if (bar.firstChild) card.appendChild(bar);
  demoCards(card, a.demos);
  if (a.closing) card.appendChild(el('span', '', a.closing));
  if (a.capped) {
    // The limit line asks "Would you like to see some demos?": Yes hands off to the demo cards.
    var end = el('div', 'allow');
    if (a.askDemos) {
      var yes = el('button', 'k', 'Yes, show me demos');
      yes.type = 'button';
      yes.addEventListener('click', function () { ask({ question: 'Yes', label: 'Yes, show me demos' }); });
      end.appendChild(yes);
    }
    end.appendChild(startFreeBtn(!a.askDemos));
    card.appendChild(end);
  }
  bubbleRow(card);
}

function drawGreeting() {
  var card = el('div', 'ai');
  var name = S.visit && S.visit.business;
  card.appendChild(el('span', '', C.greeting || "Hi, I'm IDA. Ask me what IDA costs, what each product does" + (name ? ', or try me on ' + name + ', a made-up business.' : '.')));
  var sugg = el('div', 'sugg');
  var chips = [];
  if (S.visit) {
    chips = (S.visit.siteSamples || []).concat((S.visit.samples || []).filter(function (s) { return s.id === 'owes' || s.id === 'post'; }));
  }
  chips.forEach(function (s) {
    var b = el('button', '', s.text);
    b.type = 'button';
    b.addEventListener('click', function () { ask({ sampleId: s.id, label: s.text }); });
    sugg.appendChild(b);
  });
  if (chips.length) card.appendChild(sugg);
  if (C.cta) { var cb = el('div', 'allow'); cb.appendChild(startFreeBtn(true)); card.appendChild(cb); }
  if (S.visit && S.visit.lines && S.visit.lines.demoData) card.appendChild(el('span', 'tiny', S.visit.lines.demoData));
  bubbleRow(card);
}

// The line under the box: "Powered by IDA AI" with IDA AI's mark, small. Never a countdown of questions left
// (Brandon 15 Nov 2026: "that is not friendly ... a negative more aggressive tone and we never want that").
function drawLeft() {
  if (leftEl.firstChild) return;
  leftEl.appendChild(mark(13, 'orb s'));
  leftEl.appendChild(document.createTextNode('Powered by IDA AI'));
}

function redraw() {
  logEl.textContent = '';
  drawGreeting();
  S.log.forEach(function (m) {
    if (m.k === 'me') { var me = el('div', 'me', m.t); logEl.appendChild(me); }
    else drawAnswer(m.a);
  });
  drawLeft();
  logEl.scrollTop = logEl.scrollHeight;
}

function ask(o) {
  if (busy) return;
  var label = o.label || o.question;
  if (!label) return;
  busy = true;
  sendB.disabled = true;
  logEl.appendChild(el('div', 'me', label));
  var wait = bubbleRow(el('div', 'ai wait', 'IDA is thinking...'));
  start().then(function (v) {
    var body = { visitId: v.visitId, inputMode: o.voice ? 'voice' : 'typed' };
    if (o.sampleId) body.sampleId = o.sampleId; else body.question = o.question;
    return post('/ask', body);
  }).then(function (j) {
    wait.remove();
    var a = j && j.data;
    if (!a) a = { answer: (j && j.error && j.error.message) || 'IDA could not answer just now. Try a sample question.', node: 'ida' };
    var keep = { answer: a.answer, node: a.node, link: a.link || null, links: a.links || null, demos: a.demos || [], closing: a.closing || null, capped: !!a.capped, askDemos: !!a.askDemos, simulated: a.simulated || null };
    S.log.push({ k: 'me', t: label });
    S.log.push({ k: 'ai', a: keep });
    if (a.questionsLeft != null && S.visit) S.visit.left = a.questionsLeft;
    save();
    drawAnswer(keep);
    drawLeft();
    if (S.mode === 'talk' && a.turnId) speak(a.turnId);
  }).catch(function (e) {
    wait.remove();
    drawAnswer({ answer: said(e), node: 'ida' });
  }).then(function () { busy = false; sendB.disabled = false; });
}

// Talk to IDA: hidden until the site turns it on (C.voice). Browser listening; IDA's voice from /speak.
function speak(turnId) {
  if (!S.visit) return;
  post('/speak', { visitId: S.visit.visitId, turnId: turnId }).then(function (j) {
    var d = j && j.data;
    if (!d) return;
    if (d.refused === 'voice_cap') { drawAnswer({ answer: d.message, node: 'ida', demos: d.demos || [] }); return; }
    if (d.engine === 'audio' && d.audioBase64) { new Audio('data:' + d.mime + ';base64,' + d.audioBase64).play().catch(function () {}); return; }
    if (d.engine === 'browser' && window.speechSynthesis) {
      var u = new SpeechSynthesisUtterance(d.speechText || d.text || '');
      if (d.voice) { u.rate = d.voice.rate || 1; u.pitch = d.voice.pitch || 1; u.lang = d.voice.lang || 'en-US'; }
      speechSynthesis.speak(u);
    }
  }).catch(function () {});
}
function listen() {
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  var rec = new SR();
  rec.lang = 'en-US';
  rec.interimResults = false;
  micB.classList.add('on');
  rec.onresult = function (e) {
    var t = String(e.results[0][0].transcript || '').replace(/\b(idaho|ida|i\s*\.?\s*d\s*\.?\s*a\.?|aida)\b/gi, 'IDA');
    ask({ question: t, voice: true });
  };
  rec.onend = function () { micB.classList.remove('on'); };
  rec.start();
}
function setMode(m) {
  S.mode = C.voice && m === 'talk' ? 'talk' : 'text';
  save();
  if (segT) { segT.setAttribute('aria-pressed', String(S.mode === 'text')); segV.setAttribute('aria-pressed', String(S.mode === 'talk')); }
  micB.hidden = S.mode !== 'talk';
}

function setOpen(open) {
  S.open = !!open;
  save();
  pop.hidden = !S.open;
  wrap.classList.toggle('open', S.open);
  bub.setAttribute('aria-expanded', String(S.open));
  if (S.open) {
    if (!S.visit) start().then(function () { redraw(); }).catch(function (e) { redraw(); drawAnswer({ answer: said(e), node: 'ida', link: { href: 'start-free' } }); });
    redraw();
    setTimeout(function () { input.focus(); }, 0);
  }
}

function build() {
  host = el('div');
  host.id = 'ida-ask';
  // The bubble steps aside while the site's own full-screen phone menu is open, so it never covers the menu's
  // Call and Book a call buttons (clicked on the IA dev site, 15 Nov 2026).
  var hs = el('style');
  hs.textContent = 'body:has(.ds-nav.ds-open) #ida-ask{display:none}';
  (document.head || document.body).appendChild(hs);
  root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
  var st = el('style');
  st.textContent = CSS;
  root.appendChild(st);
  wrap = el('div', 'w');
  pop = el('div', 'pop');
  pop.id = 'ida-ask-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Ask IDA');
  var ph = el('div', 'ph');
  ph.appendChild(mark(28, 'orb s'));
  ph.appendChild(document.createTextNode('Ask IDA'));
  ph.appendChild(el('span', 'tier', 'IDA Basic'));
  ph.appendChild(el('span', 'sp'));
  if (C.voice) {
    segT = el('button', '', 'Text'); segT.type = 'button'; segT.title = 'Type to IDA';
    segV = el('button', '', 'Talk'); segV.type = 'button'; segV.title = 'Talk to IDA';
    segT.addEventListener('click', function () { setMode('text'); });
    segV.addEventListener('click', function () { setMode('talk'); });
    ph.appendChild(segT);
    ph.appendChild(segV);
  }
  // IDA Presence (talk to IDA, its own page on this site): the header's Talk opens it.
  if (!C.voice && C.presence) {
    var tk = el('a', 'talk', 'Talk to IDA');
    tk.href = C.presence;
    tk.title = 'Talk to IDA out loud (IDA Presence)';
    ph.appendChild(tk);
  }
  var x = el('button', '', 'Close');
  x.type = 'button';
  x.title = 'Close';
  x.addEventListener('click', function () { setOpen(false); bub.focus(); });
  ph.appendChild(x);
  logEl = el('div', 'pb');
  logEl.setAttribute('aria-live', 'polite');
  var pf = el('div', 'pf');
  var form = el('form', 'cmp');
  var lab = el('label', 'sr', 'Ask IDA a question');
  lab.setAttribute('for', 'ida-ask-q');
  input = el('input');
  input.id = 'ida-ask-q';
  input.maxLength = 300;
  input.placeholder = C.cta ? 'Ask IDA a question' : 'Ask IDA anything about IDA';
  input.autocomplete = 'off';
  micB = el('button', 'mic');
  micB.type = 'button';
  micB.title = 'Talk to IDA';
  micB.setAttribute('aria-label', 'Talk to IDA');
  micB.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  micB.addEventListener('click', listen);
  sendB = el('button', 'send');
  sendB.type = 'submit';
  sendB.title = 'Send';
  sendB.setAttribute('aria-label', 'Send');
  sendB.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
  form.appendChild(lab);
  form.appendChild(input);
  form.appendChild(micB);
  form.appendChild(sendB);
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var q = input.value.trim();
    if (!q || busy) return;
    input.value = '';
    ask({ question: q });
  });
  leftEl = el('span', 'pw');
  pf.appendChild(form);
  pf.appendChild(leftEl);
  if (C.voice) pf.appendChild(el('span', 'tiny', 'Your voice is turned into text to answer your question. Voices you hear are AI-generated.'));
  pop.appendChild(ph);
  pop.appendChild(logEl);
  pop.appendChild(pf);
  bub = el('button', 'bub');
  bub.type = 'button';
  bub.setAttribute('aria-controls', 'ida-ask-pop');
  bub.appendChild(mark(26, 'orb'));
  bub.appendChild(document.createTextNode('Ask IDA'));
  bub.addEventListener('click', function () { setOpen(!S.open); });
  wrap.appendChild(pop);
  wrap.appendChild(bub);
  wrap.addEventListener('keydown', function (e) { if (e.key === 'Escape' && S.open) { setOpen(false); bub.focus(); } });
  if (C.top) wrap.style.setProperty('--top', C.top + 'px');
  root.appendChild(wrap);
  document.body.appendChild(host);
  setMode(S.mode);
  pop.hidden = true;
  if (S.open) setOpen(true); else bub.setAttribute('aria-expanded', 'false');
  tagStartFree();
  // "Ask IDA about ARION" on a product page links to #ask=<the question>: the chat opens and asks it (after the
  // visit starts, so the open's redraw cannot wipe the question). The page does not jump and the address stays.
  // Written short (the window's listener; a click bubbles up to it): the getida.ai embed sits close to the code box's
  // size budget (askIdaWidget.js MAX_BODY_CODE).
  addEventListener('click', (e) => {
    var a = e.target.closest?.('[href^="#ask="]');
    if (a) { e.preventDefault(); setOpen(1); start().then(() => ask({ question: decodeURIComponent(a.hash.slice(5)) }), Boolean); }
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
