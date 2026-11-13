// lib/askIda/orbStage.js: the IDA orb stage, a standalone page: Part 1 of Brandon's approved voice orb
// prototype (knowledge-base/walks/MOCKUP_IDA_VOICE_ORB_2026-11-10.html), the HD mark (ida-orb.svg) with
// the movement IDA Presence uses (orb.browser.js), the prototype's state buttons, hand-off, transcript
// and browser voice box. Pure: settings in, one HTML page out; no network but the fonts.
//
// For the video recorder and anything else that needs the detailed orb on its own (Brandon, 13 Nov
// 2026: "for the actual presence and the future videos I'd rather use that super detailed mock up").
// Make the file with `node scripts/getida-site/orb-stage.mjs --out <file>`, open it in the recording
// browser and drive it with window.IDAOrb (orb-stage.browser.js); ?bare=1 is the orb alone.
// How to use it: knowledge-base/projects/PRESENCE_MOCKUP_PARITY_2026-11-13.md, "The orb for videos".

import fs from 'node:fs';
import { orbSvg, orbCode } from './presencePage.js';

let stageSource = null;
/** The stage's browser code, comment lines and indentation taken out. */
export function orbStageCode() {
  if (stageSource === null) {
    const raw = fs.readFileSync(new URL('./orb-stage.browser.js', import.meta.url), 'utf8');
    stageSource = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('//')).join('\n');
  }
  return stageSource;
}

// The prototype's CSS for Part 1 (.stage, .orbside, #orb, .who, .meter, .side, .ctl, .sm, .tr, .ln,
// .hint, .tog), unchanged; the caption and tier from Part 2 (shown with ?caption=1) and the bare card.
export const ORB_STAGE_CSS = `
:root{--midnight:#0F1630;--uv:#8B3DFF;--aqua:#22C3D6;--fh:"Sora","Segoe UI",system-ui,sans-serif;--fb:"Inter","Segoe UI",system-ui,sans-serif;color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;background:#070B16;color:#EAF0FF;font:15px/1.5 var(--fb)}
.wrap{max-width:1200px;margin:0 auto;padding:32px 16px}
.stage{background:radial-gradient(ellipse at 50% 30%,#18214A 0%,#0F1630 45%,#080C1A 100%);color:#EAF0FF;border-radius:20px;border:1px solid #1F2A48;display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);overflow:hidden}
.orbside{padding:20px 16px 16px;display:flex;flex-direction:column;align-items:center;gap:10px;min-width:0}
#orb{width:100%;max-width:440px;height:auto;display:block;overflow:visible;aspect-ratio:1/1}
#orb .node{cursor:pointer}
#orb .halo,#orb .orb,#orb .beam,#orb .spark{transform-box:fill-box;transform-origin:center;will-change:transform,opacity}
.who{display:flex;align-items:center;gap:8px;font:700 15px var(--fh);min-height:26px}
.who i{width:12px;height:12px;border-radius:50%;background:var(--c,#8B3DFF);box-shadow:0 0 12px var(--c,#8B3DFF);display:block}
.who small{font:600 11px var(--fb);letter-spacing:.1em;text-transform:uppercase;color:#AEB8D6}
.meter{display:flex;gap:3px;align-items:center;height:34px}
.meter i{width:4px;height:4px;border-radius:2px;background:var(--c,#22C3D6);display:block;opacity:.9}
.tier{display:flex;gap:6px;flex-wrap:wrap;justify-content:center}
.tier span{font:700 10px var(--fb);letter-spacing:.08em;text-transform:uppercase;border-radius:999px;padding:2px 9px;border:1px solid rgba(255,255,255,.3);color:#EAF0FF}
.cap{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);border-radius:12px;padding:10px 12px;font-size:13px;width:100%;max-width:380px;min-height:62px}
.cap b{font:700 10px var(--fb);letter-spacing:.08em;text-transform:uppercase;color:#B48CFF;display:block}
.side{background:rgba(8,12,26,.55);border-left:1px solid #1F2A48;padding:18px 16px;display:flex;flex-direction:column;gap:12px;min-width:0}
.ctl{display:flex;flex-wrap:wrap;gap:6px}
.ctl button{border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.06);color:#EAF0FF;border-radius:999px;padding:7px 13px;font:600 13px var(--fb);cursor:pointer;min-height:36px}
.ctl button.on{background:#fff;color:var(--midnight);border-color:#fff}
.ctl button.play{background:var(--uv);border-color:var(--uv);color:#fff}
.ctl button:focus-visible,#orb .node:focus-visible{outline:2px solid var(--aqua);outline-offset:2px}
.sm{font:600 11px var(--fb);letter-spacing:.1em;text-transform:uppercase;color:#AEB8D6}
.tr{display:flex;flex-direction:column;gap:8px;min-height:230px}
.ln{display:flex;flex-direction:column;gap:2px;border-left:3px solid var(--c,#5A6478);padding:2px 0 2px 10px}
.ln b{font:700 11px var(--fb);letter-spacing:.08em;text-transform:uppercase;color:var(--c,#AEB8D6)}
.ln.you{--c:#AEB8D6}
.ln span{color:#EAF0FF}
.hint{font-size:12px;color:#AEB8D6}
.tog{display:flex;align-items:center;gap:8px;font-size:12px;color:#AEB8D6}
.tog input{width:16px;height:16px;accent-color:#8B3DFF}
body:not(.caption) .orbside .tier,body:not(.caption) .orbside .cap{display:none}
body.bare{background:radial-gradient(ellipse at 50% 40%,#18214A 0%,#0F1630 45%,#080C1A 100%);min-height:100vh}
body.bare .wrap{padding:24px 16px}
body.bare .stage{display:block;background:none;border:0;border-radius:0}
body.bare .side,body.bare .tier,body.bare .cap{display:none}
@media (max-width:820px){.stage{grid-template-columns:1fr}.side{border-left:0;border-top:1px solid #1F2A48}}
`;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The stage page.
 * @param {{ bare?: boolean, noindex?: boolean, title?: string }} [o]
 * @returns {string}
 */
export function orbStagePage({ bare = false, noindex = true, title = 'IDA orb' } = {}) {
  const code = orbCode() + '\n' + orbStageCode();
  if (/<\/script/i.test(code)) throw Object.assign(new Error('The orb stage code cannot hold a closing script tag.'), { code: 'BAD_CODE' });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${noindex ? '<meta name="robots" content="noindex, nofollow">\n' : ''}<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@600;700;800&family=Inter:wght@400;500;600&display=swap">
<style>${ORB_STAGE_CSS}</style>
</head>
<body${bare ? ' class="bare"' : ''}>
<div class="wrap">
<div class="stage">
  <div class="orbside">
    ${orbSvg()}
    <div class="who" id="who"><i></i><span id="whoName">IDA</span><small id="whoState">Idle</small></div>
    <div class="meter" id="meter" aria-hidden="true"></div>
    <div class="tier"><span id="tier">IDA Basic</span></div>
    <div class="cap" aria-live="polite"><b id="capWho">IDA</b><span id="capTxt">Tap a question or the mic to start.</span></div>
  </div>
  <div class="side">
    <span class="sm">States</span>
    <div class="ctl" id="states">
      <button type="button" data-s="idle" class="on">Idle</button>
      <button type="button" data-s="listening">Listening</button>
      <button type="button" data-s="core">IDA speaking</button>
      <button type="button" data-s="arion">ARION takes over</button>
    </div>
    <div class="ctl"><button type="button" class="play" id="play">Play the hand-off</button></div>
    <span class="hint">Or tap any colored node on the logo to see that product's voice.</span>
    <span class="sm">Transcript</span>
    <div class="tr" id="tr" aria-live="polite"></div>
    <label class="tog"><input type="checkbox" id="snd">Also speak the lines with this browser's built-in voice</label>
  </div>
</div>
</div>
<script>/* IDA orb stage */(function(C){
${code}
})(${JSON.stringify({ bare: !!bare })});</script>
</body>
</html>
`;
}

export default { orbStagePage, orbStageCode, ORB_STAGE_CSS };
