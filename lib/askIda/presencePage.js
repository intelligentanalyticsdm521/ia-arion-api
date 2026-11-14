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
let engineSource = null;

const strip = (raw) => raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('//')).join('\n');

/** The orb's movement (the prototype's frame(), shared with the orb stage), comment lines taken out. */
export function orbCode() {
  if (engineSource === null) engineSource = strip(fs.readFileSync(new URL('./orb.browser.js', import.meta.url), 'utf8'));
  return engineSource;
}

/** The page's browser code, comment lines and indentation taken out. */
export function presenceCode() {
  if (browserSource === null) {
    browserSource = strip(fs.readFileSync(new URL('./presence.browser.js', import.meta.url), 'utf8'));
  }
  return browserSource;
}

const files = {};
const lib = (name) => { if (!(name in files)) files[name] = fs.readFileSync(new URL(`./${name}`, import.meta.url), 'utf8').trim(); return files[name]; };

/**
 * The approved HD vector v2 (scripts/getida-site/ida-orb-v2.mjs, from IDA_logo_HD_vector_generator.js):
 * the animated mark, a group per node (core, arion, spark, oliver, stella, forge, argus).
 */
export function orbSvg() { return lib('ida-orb.svg'); }
/** The still scene behind the mark: the glow, hologram rings, starfield and projector base. */
export function orbSceneSvg() { return lib('ida-orb-scene.svg'); }
/** The approved small icon (v2 icon set) for headers. */
export function markIconSvg() { return lib('ida-mark-icon.svg'); }
/** The orb as placed on a page: the still scene, the live mark over it, one square box. */
export function orbBox() { return `<div class="orbwrap">${orbSceneSvg()}${orbSvg()}</div>`; }

// The orb box: the scene and the mark stacked in one square. The mark is its own paint layer
// (will-change on the <svg>), so the 2,500-star scene is painted once, not on every frame.
export const ORB_BOX_CSS = `.orbwrap{position:relative;width:100%;max-width:440px;aspect-ratio:1/1;flex:none}
#orb-scene,#orb{position:absolute;inset:0;width:100%;height:100%;display:block;overflow:visible}
#orb{will-change:transform}
#orb .node{cursor:pointer}
#orb .halo,#orb .orb,#orb .beam,#orb .spark{transform-box:fill-box;transform-origin:center}`;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function checkApi(api) {
  const base = String(api || '').trim().replace(/\/+$/, '');
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(`${base}/`);
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?\//.test(`${base}/`) && !local) throw Object.assign(new Error('The IDA demo address must start with https://.'), { code: 'BAD_API' });
  if (!/\/ida-demo$/.test(base)) throw Object.assign(new Error('The IDA demo address ends with /ida-demo.'), { code: 'BAD_API' });
  return base;
}

// The look, row for row from the approved prototype (knowledge-base/projects/PRESENCE_MOCKUP_PARITY_2026-11-13.md):
// Part 2 "Talk to IDA" is the page (the hero, the business box, the tapped questions, the tier tag,
// the caption, the input bar and mic, the legal line, the white "This is a demo business" band);
// Part 1 gives the orb its full size (440), the speaker label and meter under it, and the dark side
// panel with the node hint, the Transcript and the voice checkbox. The header is the getida.ai
// site's (approved 12 Nov), which the page sits in.
export const PRESENCE_CSS = `
:root{--midnight:#0F1630;--uv:#8B3DFF;--aqua:#22C3D6;--ink:#0B1020;--slate:#5A6478;--soft:#AEB8D6;--line:#1F2A48;--fh:"Sora","Segoe UI",system-ui,sans-serif;--fb:"Inter","Segoe UI",system-ui,sans-serif;color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;background:#070B16;color:#EAF0FF;font:15px/1.5 var(--fb)}
a{color:inherit}
button,input{font:inherit}
button:focus-visible,a:focus-visible,input:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--aqua);outline-offset:2px}
#orb .node:focus-visible{outline:none}
#orb .node:focus-visible .orb{filter:drop-shadow(0 0 .6px #22C3D6)}
.top{display:flex;align-items:center;gap:12px;padding:14px 20px;border-bottom:1px solid var(--line);background:var(--midnight)}
.top .br{display:inline-flex;align-items:center;gap:10px;font:800 16px var(--fh);letter-spacing:.14em;text-decoration:none;color:#fff;margin-right:auto}
.top .br svg{width:30px;height:30px;overflow:visible}
.top a.back{font:600 13px var(--fb);color:#C9D2EE;text-decoration:none;border:1px solid rgba(255,255,255,.22);border-radius:10px;padding:7px 12px}
.hero{background:radial-gradient(ellipse at 70% 40%,#18214A 0%,#0F1630 50%,#080C1A 100%)}
.hero .in{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px;padding:36px 28px;align-items:center;max-width:1240px;margin:0 auto}
.sm{font:600 11px var(--fb);letter-spacing:.1em;text-transform:uppercase;color:#AEB8D6}
.hero .sm{color:var(--aqua)}
h1,h2{font-family:var(--fh);letter-spacing:-.01em;text-wrap:balance;margin:0}
h1{font-size:clamp(1.5rem,3vw,2.1rem);color:#fff;font-weight:700;line-height:1.2}
.lead{color:#C9D2EE;margin:8px 0 0;max-width:72ch}
.biz{margin-top:16px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:2px}
.biz b{color:#fff}.biz span{font-size:12px;color:var(--soft)}
.pr{display:flex;flex-direction:column;gap:6px;margin-top:14px}
.pr button{border:1px solid rgba(255,255,255,.22);border-radius:12px;padding:8px 12px;font-size:13px;color:#EAF0FF;background:rgba(255,255,255,.05);display:flex;justify-content:space-between;gap:10px;align-items:center;text-align:left;cursor:pointer;min-height:44px}
.pr button:hover:not(:disabled){background:rgba(255,255,255,.1)}
.pr button:disabled{opacity:.55;cursor:default}
.pr em{font-style:normal;font:700 10px var(--fb);letter-spacing:.08em;text-transform:uppercase;border-radius:999px;padding:2px 8px;background:var(--c);color:#0B1020;white-space:nowrap}
.dm{display:flex;flex-direction:column;align-items:center;gap:10px;min-width:0;padding:20px 0 0}
${ORB_BOX_CSS}
.who{display:flex;align-items:center;gap:8px;font:700 15px var(--fh);min-height:26px}
.who i{width:12px;height:12px;border-radius:50%;background:var(--c,#8B3DFF);box-shadow:0 0 12px var(--c,#8B3DFF);display:block}
.who small{font:600 11px var(--fb);letter-spacing:.1em;text-transform:uppercase;color:var(--soft)}
.meter{display:flex;gap:3px;align-items:center;height:34px}
.meter i{width:4px;height:4px;border-radius:2px;background:var(--c,#8B3DFF);display:block;opacity:.9}
.tier{display:flex;gap:6px;flex-wrap:wrap;justify-content:center}
.tier span{font:700 10px var(--fb);letter-spacing:.08em;text-transform:uppercase;border-radius:999px;padding:2px 9px;border:1px solid rgba(255,255,255,.3);color:#EAF0FF}
.cap{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);border-radius:12px;padding:10px 12px;font-size:13px;width:100%;max-width:380px;height:104px;display:flex;flex-direction:column}
.cap #capTxt{display:block;flex:1;min-height:0;overflow:hidden}
.cap b{font:700 10px var(--fb);letter-spacing:.08em;text-transform:uppercase;color:#B48CFF;display:block}
.bar{display:flex;gap:8px;align-items:center;width:100%;max-width:380px}
.bar input{flex:1;border:1px solid rgba(255,255,255,.22);border-radius:999px;padding:9px 14px;font-size:13px;color:#EAF0FF;background:transparent;min-width:0}
.bar input::placeholder{color:var(--soft)}
.send{width:36px;height:36px;border-radius:50%;border:0;background:var(--uv);color:#fff;display:grid;place-items:center;cursor:pointer;flex:none}
.send:disabled{opacity:.5;cursor:default}
.mic{width:48px;height:48px;border-radius:50%;border:0;padding:0;background:radial-gradient(circle,var(--aqua),var(--uv));flex:none;display:grid;place-items:center;box-shadow:0 0 0 5px rgba(34,195,214,.22);cursor:pointer}
.mic::before{content:"";width:10px;height:16px;border-radius:6px;background:#fff;box-shadow:0 9px 0 -6px #fff}
.mic.on{box-shadow:0 0 0 7px rgba(34,195,214,.5)}
.mic[hidden]{display:none}
.legal,.hint{font-size:11px;color:var(--soft);max-width:380px;text-align:center}
.hint:empty{display:none}
.side{background:rgba(8,12,26,.55);border-top:1px solid var(--line)}
.side .in{max-width:1240px;margin:0 auto;padding:18px 28px 24px;display:flex;flex-direction:column;gap:12px}
.side .hint{font-size:12px;text-align:left;max-width:none}
.tr{display:flex;flex-direction:column;gap:8px;min-height:230px;max-height:420px;overflow-y:auto}
.ln{display:flex;flex-direction:column;gap:2px;border-left:3px solid var(--c,#5A6478);padding:2px 0 2px 10px}
.ln b{font:700 11px var(--fb);letter-spacing:.08em;text-transform:uppercase;color:var(--c,#AEB8D6)}
.ln.you{--c:#AEB8D6}
.ln span{color:#EAF0FF}
.ln small{font-size:12px;color:var(--soft)}
.demo{display:flex;flex-direction:column;gap:4px;border:1px solid var(--line);border-left:4px solid var(--c);border-radius:10px;padding:10px 12px;background:rgba(255,255,255,.04)}
.demo b{color:#fff}.demo span{font-size:13px;color:#C9D2EE}
.demo a{align-self:flex-start;border:1px solid rgba(255,255,255,.3);border-radius:8px;padding:5px 10px;font:600 12px var(--fb);text-decoration:none;margin-top:4px}
.row{display:flex;gap:8px 16px;align-items:center;flex-wrap:wrap}
.tog{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--soft);cursor:pointer}
.tog input{width:16px;height:16px;accent-color:#8B3DFF;margin:0;flex:none}
.left{font-size:12px;color:var(--soft)}
.after{background:#fff;color:var(--midnight)}
.after .in{max-width:1240px;margin:0 auto;padding:16px 20px;display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap}
.after .cta{background:var(--uv);color:#fff;border-radius:10px;padding:9px 16px;font:600 13px var(--fb);text-decoration:none}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
@media (max-width:820px){.hero .in{grid-template-columns:1fr;padding:26px 16px}.side .in{padding-left:16px;padding-right:16px}.after .in{padding-left:16px;padding-right:16px}.top{padding:12px 16px}}
@media (prefers-reduced-motion: reduce){html{scroll-behavior:auto}}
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
  if (/<\/script/i.test(code + orbCode())) throw Object.assign(new Error('The IDA Presence code cannot hold a closing script tag.'), { code: 'BAD_CODE' });
  const config = JSON.stringify({ api: base, site: String(site || '/'), portal: portalBase }).replace(/</g, '\\x3c');
  const mark = markIconSvg();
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
<section class="hero" aria-labelledby="h"><div class="in">
  <div>
    <span class="sm">IDA Presence &middot; Live demo</span>
    <h1 id="h">Talk to IDA.</h1>
    <p class="lead">Ask out loud, type, or tap a question. IDA answers from a demo business so you can see what it would do with yours.</p>
    <div class="biz" aria-live="polite"><b id="bizName">Opening the demo business...</b><span id="bizLine"></span></div>
    <div class="pr" id="prompts" aria-label="Questions to try"></div>
  </div>
  <div class="dm">
    ${orbBox()}
    <div class="who" id="who"><i></i><span id="whoName">IDA</span><small id="whoState">Idle</small></div>
    <div class="meter" id="meter" aria-hidden="true"></div>
    <div class="tier"><span id="tier">IDA Basic</span></div>
    <div class="cap" aria-live="polite"><b id="capWho">IDA</b><span id="capTxt">Tap a question or the mic to start.</span></div>
    <form class="bar" id="form">
      <label class="sr" for="q">Ask IDA a question</label>
      <input id="q" maxlength="300" autocomplete="off" placeholder="Ask IDA anything">
      <button class="send" id="send" type="submit" title="Send" aria-label="Send"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>
      <button class="mic" id="mic" type="button" title="Tap to talk" aria-label="Tap to talk to IDA" aria-pressed="false"></button>
    </form>
    <span class="hint" id="micHint"></span>
    <span class="legal" id="legal">Your voice is turned into text to answer your question. Voices you hear are AI-generated. The demo cannot send, post or charge anything.</span>
  </div>
</div></section>
<section class="side" aria-labelledby="ch"><div class="in">
  <span class="hint" id="nodeHint">Or tap any colored node on the logo to see that product's voice.</span>
  <h2 class="sm" id="ch">Transcript</h2>
  <div class="tr" id="tr" aria-live="polite"></div>
  <div class="row"><label class="tog"><input type="checkbox" id="sound" checked>Sound on: speak the answers out loud</label><span class="left" id="left"></span></div>
</div></section>
</main>
<footer class="after"><div class="in"><span><b>This is a demo business.</b> Want IDA on yours? IDA Basic is on every plan.</span><a class="cta" id="startFree" href="${esc(portalBase)}/pricing">Start free</a></div></footer>
<script>/* IDA Presence */(function(C){
${orbCode()}
${code}
})(${config});</script>
</body>
</html>
`;
}

export default { presencePage, presenceCode, orbCode, orbSvg, orbSceneSvg, markIconSvg, orbBox, checkApi, PRESENCE_CSS };
