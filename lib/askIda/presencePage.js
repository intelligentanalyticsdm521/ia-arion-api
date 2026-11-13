// lib/askIda/presencePage.js: the IDA Presence page (talk to IDA, full page) for the IDA website.
// Pure: settings in, one HTML page out.
//
// Brandon, 12 Nov 2026: the JARVIS-style assistant is named IDA Presence ("never 'JARVIS'"); the
// demo for 22 Nov is a private getida.ai with Ask IDA plus IDA Presence against UAT. The page is
// Brandon's approved voice orb prototype (knowledge-base/walks/MOCKUP_IDA_VOICE_ORB_2026-11-10.html,
// Part 2 "Talk to IDA" with Part 1's movement and transcript), drawn with the real HD vector mark
// (ida-orb.svg, taken from that prototype: one group per node with its halo, beam and orb).
// The browser code is presence.browser.js; the voice and the answers come from LUMEN's public demo
// API (/api/v1/ida-demo), the made-up demo business only.
//
// It lives outside lib/websiteBuilder for the same reason as the Ask IDA bubble: IDA's own marketing
// part in IDA's and the products' colors, never on a client site. It is its own page (not a Website
// Studio page) because the orb and its script are larger than the builder's code box.
//
// Settings:
//   api      the demo API base, https://<lumen host>/api/v1/ida-demo (http only for a local address)
//   site     where "IDA AI" and "Back to the site" go (default "/")
//   portal   the Portal Start free opens until the demo visit gives its own link (default https://app.getida.ai, the IDA app's address since 13 Nov 2026)
//   noindex  true (default): the page tells search engines to stay away (the private preview)

import fs from 'node:fs';

let browserSource = null;
let orbSource = null;

/** The page's browser code, comment lines and indentation taken out. */
export function presenceCode() {
  if (browserSource === null) {
    const raw = fs.readFileSync(new URL('./presence.browser.js', import.meta.url), 'utf8');
    browserSource = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('//')).join('\n');
  }
  return browserSource;
}

/** The HD vector mark with a group per node (core, arion, spark, oliver, stella, forge, argus). */
export function orbSvg() {
  if (orbSource === null) orbSource = fs.readFileSync(new URL('./ida-orb.svg', import.meta.url), 'utf8').trim();
  return orbSource;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function checkApi(api) {
  const base = String(api || '').trim().replace(/\/+$/, '');
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(`${base}/`);
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?\//.test(`${base}/`) && !local) throw Object.assign(new Error('The IDA demo address must start with https://.'), { code: 'BAD_API' });
  if (!/\/ida-demo$/.test(base)) throw Object.assign(new Error('The IDA demo address ends with /ida-demo.'), { code: 'BAD_API' });
  return base;
}

export const PRESENCE_CSS = `
:root{--midnight:#0F1630;--uv:#8B3DFF;--aqua:#22C3D6;--ink:#0B1020;--slate:#5A6478;--soft:#AEB8D6;--line:#1F2A48;--fh:"Sora","Segoe UI",system-ui,sans-serif;--fb:"Inter","Segoe UI",system-ui,sans-serif;color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;background:#070B16;color:#EAF0FF;font:15px/1.5 var(--fb)}
a{color:inherit}
button,input{font:inherit}
button:focus-visible,a:focus-visible,input:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--aqua);outline-offset:2px}
.top{display:flex;align-items:center;gap:12px;padding:14px 20px;border-bottom:1px solid var(--line);background:var(--midnight)}
.top .br{display:inline-flex;align-items:center;gap:10px;font:800 16px var(--fh);letter-spacing:.14em;text-decoration:none;color:#fff;margin-right:auto}
.top .br svg{width:30px;height:30px;overflow:visible}
.top a.back{font:600 13px var(--fb);color:#C9D2EE;text-decoration:none;border:1px solid rgba(255,255,255,.22);border-radius:10px;padding:7px 12px}
.hero{background:radial-gradient(ellipse at 70% 40%,#18214A 0%,#0F1630 50%,#080C1A 100%);display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:28px;padding:36px 28px;align-items:start;max-width:1240px;margin:0 auto}
.sm{font:600 11px var(--fb);letter-spacing:.12em;text-transform:uppercase;color:var(--aqua)}
h1{font:800 clamp(1.8rem,3.4vw,2.6rem)/1.15 var(--fh);margin:6px 0 0;color:#fff;letter-spacing:-.01em}
.lead{color:#C9D2EE;margin:10px 0 0;max-width:56ch}
.biz{margin-top:18px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:2px}
.biz b{color:#fff}.biz span{font-size:12px;color:var(--soft)}
.pr{display:flex;flex-direction:column;gap:8px;margin-top:14px}
.pr button{border:1px solid rgba(255,255,255,.22);border-radius:12px;padding:9px 12px;font-size:14px;color:#EAF0FF;background:rgba(255,255,255,.05);display:flex;justify-content:space-between;gap:10px;align-items:center;text-align:left;cursor:pointer;min-height:44px}
.pr button:hover:not(:disabled){background:rgba(255,255,255,.1)}
.pr button:disabled{opacity:.55;cursor:default}
.pr em{font-style:normal;font:700 10px var(--fb);letter-spacing:.08em;text-transform:uppercase;border-radius:999px;padding:2px 8px;background:var(--c);color:#0B1020;white-space:nowrap}
.dm{display:flex;flex-direction:column;align-items:center;gap:10px;min-width:0}
#orb{width:100%;max-width:360px;height:auto;display:block;overflow:visible}
#orb .halo,#orb .orb,#orb .beam,#orb .spark{transform-box:fill-box;transform-origin:center;will-change:transform,opacity}
.who{display:flex;align-items:center;gap:8px;font:700 15px var(--fh);min-height:26px}
.who i{width:12px;height:12px;border-radius:50%;background:var(--c,#8B3DFF);box-shadow:0 0 12px var(--c,#8B3DFF);display:block}
.who small{font:600 11px var(--fb);letter-spacing:.1em;text-transform:uppercase;color:var(--soft)}
.meter{display:flex;gap:3px;align-items:center;height:34px}
.meter i{width:4px;height:4px;border-radius:2px;background:#8B3DFF;display:block;opacity:.9}
.tier span{font:700 10px var(--fb);letter-spacing:.08em;text-transform:uppercase;border-radius:999px;padding:2px 9px;border:1px solid rgba(255,255,255,.3);color:#EAF0FF}
.cap{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);border-radius:12px;padding:10px 12px;font-size:14px;width:100%;max-width:420px;min-height:64px}
.cap b{font:700 10px var(--fb);letter-spacing:.08em;text-transform:uppercase;color:#B48CFF;display:block}
.bar{display:flex;gap:8px;align-items:center;width:100%;max-width:420px}
.bar input{flex:1;border:1px solid rgba(255,255,255,.22);border-radius:999px;padding:11px 14px;font-size:14px;color:#EAF0FF;background:rgba(255,255,255,.04);min-width:0}
.bar input::placeholder{color:var(--soft)}
.send{width:40px;height:40px;border-radius:50%;border:0;background:var(--uv);color:#fff;display:grid;place-items:center;cursor:pointer;flex:none}
.send:disabled{opacity:.5;cursor:default}
.mic{width:52px;height:52px;border-radius:50%;border:0;background:radial-gradient(circle,var(--aqua),var(--uv));flex:none;display:grid;place-items:center;box-shadow:0 0 0 5px rgba(34,195,214,.22);cursor:pointer;color:#fff}
.mic.on{box-shadow:0 0 0 7px rgba(34,195,214,.5)}
.mic[hidden]{display:none}
.legal,.hint,.left{font-size:12px;color:var(--soft);max-width:420px;text-align:center}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:center}
.tog{border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.06);color:#EAF0FF;border-radius:999px;padding:5px 12px;font:600 12px var(--fb);cursor:pointer}
.tog[aria-pressed="false"]{color:var(--soft)}
.conv{max-width:1240px;margin:0 auto;padding:8px 28px 28px}
.conv h2{font:700 13px var(--fb);letter-spacing:.1em;text-transform:uppercase;color:var(--soft);margin:12px 0 10px}
.tr{display:flex;flex-direction:column;gap:10px;max-height:340px;overflow-y:auto}
.ln{display:flex;flex-direction:column;gap:2px;border-left:3px solid var(--c,#5A6478);padding:2px 0 2px 10px}
.ln b{font:700 11px var(--fb);letter-spacing:.08em;text-transform:uppercase;color:var(--c,#AEB8D6)}
.ln.you{--c:#AEB8D6}
.ln small{font-size:12px;color:var(--soft)}
.demo{display:flex;flex-direction:column;gap:4px;border:1px solid var(--line);border-left:4px solid var(--c);border-radius:10px;padding:10px 12px;background:rgba(255,255,255,.04)}
.demo b{color:#fff}.demo span{font-size:13px;color:#C9D2EE}
.demo a{align-self:flex-start;border:1px solid rgba(255,255,255,.3);border-radius:8px;padding:5px 10px;font:600 12px var(--fb);text-decoration:none;margin-top:4px}
.after{max-width:1240px;margin:0 auto;padding:16px 28px 40px;display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap;border-top:1px solid var(--line)}
.after .cta{background:var(--uv);color:#fff;border-radius:10px;padding:10px 18px;font:600 14px var(--fb);text-decoration:none}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
@media (max-width:820px){.hero{grid-template-columns:1fr;padding:24px 16px}.conv,.after{padding-left:16px;padding-right:16px}.top{padding:12px 16px}}
`;

/**
 * The whole page.
 * @param {{ api: string, site?: string, portal?: string, noindex?: boolean, title?: string }} o
 * @returns {string}
 */
export function presencePage({ api, site = '/', portal = 'https://app.getida.ai', noindex = true, title = 'IDA Presence: talk to IDA' } = {}) {
  const base = checkApi(api);
  const portalBase = String(portal || '').trim().replace(/\/+$/, '');
  if (!/^https:\/\/[A-Za-z0-9.-]+$/.test(portalBase)) throw Object.assign(new Error('The Portal address must be https://<host>.'), { code: 'BAD_PORTAL' });
  const code = presenceCode();
  if (/<\/script/i.test(code)) throw Object.assign(new Error('The IDA Presence code cannot hold a closing script tag.'), { code: 'BAD_CODE' });
  const config = JSON.stringify({ api: base, site: String(site || '/'), portal: portalBase }).replace(/</g, '\\x3c');
  const mark = '<svg viewBox="-5 -5 42 42" aria-hidden="true"><use href="#mark"/></svg>';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${noindex ? '<meta name="robots" content="noindex, nofollow">\n' : ''}<title>${esc(title)}</title>
<meta name="theme-color" content="#0F1630">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@600;700;800&family=Inter:wght@400;500;600;700&display=swap">
<style>${PRESENCE_CSS}</style>
</head>
<body>
<header class="top"><a class="br" id="home" href="/">${mark}IDA AI</a><a class="back" href="${esc(site || '/')}">Back to the site</a></header>
<main>
<section class="hero" aria-labelledby="h">
  <div>
    <span class="sm">IDA Presence &middot; Live demo</span>
    <h1 id="h">Talk to IDA.</h1>
    <p class="lead">Ask out loud, type, or tap a question. IDA answers from a demo business so you can see what it would do with yours.</p>
    <div class="biz" aria-live="polite"><b id="bizName">Opening the demo business...</b><span id="bizLine"></span></div>
    <div class="pr" id="prompts" aria-label="Questions to try"></div>
  </div>
  <div class="dm">
    <div class="who" id="who"><i></i><span id="whoName">IDA</span><small id="whoState">Ready</small></div>
    ${orbSvg()}
    <div class="meter" id="meter" aria-hidden="true"></div>
    <div class="tier"><span id="tier">IDA Basic</span></div>
    <div class="cap" aria-live="polite"><b id="capWho">IDA</b><span id="capTxt">Tap a question or the mic to start.</span></div>
    <form class="bar" id="form">
      <label class="sr" for="q">Ask IDA a question</label>
      <input id="q" maxlength="300" autocomplete="off" placeholder="Ask IDA anything">
      <button class="send" id="send" type="submit" title="Send" aria-label="Send"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>
      <button class="mic" id="mic" type="button" title="Tap to talk" aria-label="Tap to talk to IDA" aria-pressed="false"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
    </form>
    <div class="row"><button class="tog" id="sound" type="button" aria-pressed="true">Sound on</button><span class="left" id="left"></span></div>
    <span class="hint" id="micHint"></span>
    <span class="legal" id="legal">Your voice is turned into text to answer your question. Voices you hear are AI-generated. The demo cannot send, post or charge anything.</span>
  </div>
</section>
<section class="conv" aria-labelledby="ch"><h2 id="ch">The conversation</h2><div class="tr" id="tr" aria-live="polite"></div></section>
</main>
<footer class="after"><span><b>This is a demo business.</b> Want IDA on yours? IDA Basic is on every plan.</span><a class="cta" id="startFree" href="${esc(portalBase)}/pricing">Start free</a></footer>
<script>/* IDA Presence */(function(C){
${code}
})(${config});</script>
</body>
</html>
`;
}

export default { presencePage, presenceCode, orbSvg, checkApi, PRESENCE_CSS };
