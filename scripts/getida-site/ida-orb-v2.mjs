#!/usr/bin/env node
// scripts/getida-site/ida-orb-v2.mjs: IDA Presence's orb drawn from the APPROVED HD vector, version 2.
//
// Brandon, 13 Nov 2026, on the Presence screenshots: they did not look like what he approved, "you took
// the chatgpt HD image and actually improved it". The approved drawing is version 2 of the HD vector
// (knowledge-base/sales-and-marketing/IDA_brand/IDA_logo_HD_vector.svg, made by
// IDA_logo_HD_vector_generator.js, compared in COMPARE_v2_approved_left_vector_right_icons_below.png):
// textured glowing nodes, glowing beams, the starfield, the hologram rings and the projector base under
// the orb, matching IDA_logo_HD_hologram_APPROVED.webp. Presence had the FIRST vector (v1, 18 KB).
//
// The drawing code below is that generator's, copied unchanged (same seeds, same output: --check proves
// the copy still writes the approved IDA_logo_HD_vector.svg byte for byte). What this file adds is the
// split IDA Presence needs:
//   lib/askIda/ida-orb.svg        the mark: <svg id="orb">, the core and six node groups with the
//                                 classes the movement engine moves (.node > .halo, .beam, .orb, core
//                                 .spark), all the shared defs. Animated, its own paint layer.
//   lib/askIda/ida-orb-scene.svg  the still scene behind it, same viewBox: the deep-blue glow, the
//                                 hologram rings, the starfield and the projector base (ids prefixed
//                                 "s-" so nothing clashes). Never repainted when the orb moves. The
//                                 square backdrop fades out at its edges so it sits on any dark page.
//   lib/askIda/ida-mark-icon.svg  the approved small icon (the generator's icon(), level "s",
//                                 transparent) for the page header, in place of a second live orb.
//
//   node scripts/getida-site/ida-orb-v2.mjs                  # write the three files
//   node scripts/getida-site/ida-orb-v2.mjs --check <file>   # is fullSceneSvg() == <file>? (the approved v2 svg)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ---- from IDA_logo_HD_vector_generator.js (v2, 10 Nov 2026), lines 11-254 and 256-314, unchanged ----
const MIDNIGHT='#0F1630';
const CX=16,CY=16,CR=5,R=2.63;
const T=[0,.15,.3,.45,.6,.75,.85,.92,.97,1];
// id, x, y, glass stops (center -> rim, sampled), rim, neon, halo, beam [at orb, middle, at core], tint, center line on beam
const N=[
 {id:'arion', x:16,   y:1.98, g:['#033e8f','#033e8f','#05489c','#0353af','#036ece','#0695ef','#1ebbf8','#55daf9','#8eecf9','#d7feff'],rim:'#d7feff',neon:'#12b4ff',halo:'#0a80ea',beam:['#15dafc','#0a6cf5','#4142f3'],tint:'#8be6ff',mid:1},
 {id:'spark', x:28.35,y:8.0,  g:['#590e0d','#590e0d','#620e0c','#79110b','#aa2014','#ce230d','#f34018','#f77439','#f5a867','#fff0d2'],rim:'#fff0d2',neon:'#ff4a1c',halo:'#e63310',beam:['#ff6831','#f04770','#d43af2'],tint:'#ffb690',mid:0},
 {id:'oliver',x:28.35,y:23.83,g:['#6a4102','#6a4102','#714603','#814e03','#a06203','#ce8405','#efa806','#fbcb1b','#fbe666','#fffbbe'],rim:'#fffbbe',neon:'#ffc21a',halo:'#e09c06',beam:['#fcc41c','#fc9141','#f84ffc'],tint:'#ffe98c',mid:0},
 {id:'stella',x:16,   y:29.63,g:['#4a0e50','#4a0e50','#520e54','#6a0d61','#8f1074','#bc118f','#e829b8','#f34ed2','#f57ae5','#ffdbff'],rim:'#ffdbff',neon:'#ff2fd0',halo:'#de1fb8',beam:['#f040d8','#c818c8','#b419f8'],tint:'#ffa3f1',mid:1},
 {id:'forge', x:3.65, y:23.83,g:['#023a31','#023a31','#034035','#045040','#036c53','#049974','#05c699','#20ebc8','#42f5e2','#b9fffe'],rim:'#b9fffe',neon:'#10e8c0',halo:'#05bd94',beam:['#12f2d1','#10c0ee','#9c56f6'],tint:'#90fff0',mid:0},
 {id:'argus', x:3.65, y:8.0,  g:['#174803','#174803','#1c4f03','#255e03','#3c7c04','#5c9e04','#85c305','#bae722','#dff752','#faffb9'],rim:'#faffb9',neon:'#b4ee10',halo:'#80c605',beam:['#b3e510','#88d04a','#9088f0'],tint:'#e8ff86',mid:0},
];
const h2=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16));
const mix=(a,b,t)=>{a=h2(a);b=h2(b);return '#'+a.map((v,i)=>Math.round(v+(b[i]-v)*t).toString(16).padStart(2,'0')).join('')};
const f=(n,d=3)=>{const s=(+n.toFixed(d)).toString();return s.startsWith('0.')?s.slice(1):s.startsWith('-0.')?'-'+s.slice(2):s};
let seed=20261110;const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296};
const stops=a=>a.map(([o,c,op])=>`<stop offset="${o}" stop-color="${c}"${op==null?'':` stop-opacity="${op}"`}/>`).join('');

// ---- organic veins: random walks on a sphere, projected flat (denser and curved toward the limb) ----
function veins(roots,minR){
 const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 const norm=a=>{const l=Math.hypot(...a);return a.map(v=>v/l)};
 let d='',dots=[];
 const walk=(p,dir,steps,depth)=>{
  let pen=false;
  for(let i=0;i<steps;i++){
   const vis=p[2]>.06&&Math.hypot(p[0],p[1])>=minR;
   if(vis){d+=(pen?'L':'M')+f(p[0])+' '+f(p[1]);pen=true}else pen=false;
   const a=.07+rnd()*.09;
   const p2=norm(p.map((v,k)=>v*Math.cos(a)+dir[k]*Math.sin(a)));
   let d2=norm(dir.map((v,k)=>v*Math.cos(a)-p[k]*Math.sin(a)));
   const j=(rnd()-.5)*.95,c=cross(p2,d2);
   d2=norm(d2.map((v,k)=>v*Math.cos(j)+c[k]*Math.sin(j)));
   if(depth<2&&i>0&&rnd()<.22){
    const b=(rnd()<.5?-1:1)*(.55+rnd()*.7),bd=norm(d2.map((v,k)=>v*Math.cos(b)+c[k]*Math.sin(b)));
    if(vis)dots.push([p[0],p[1]]);
    walk(p.slice(),bd,3+Math.floor(rnd()*7),depth+1);
    pen=false;
    if(vis){d+='M'+f(p[0])+' '+f(p[1]);pen=true}
   }
   p=p2;dir=d2;
  }
 };
 for(let i=0;i<roots;i++){
  const z=rnd()*.95,ph=rnd()*Math.PI*2,rr=Math.sqrt(1-z*z),p=[rr*Math.cos(ph),rr*Math.sin(ph),z];
  const t=norm(cross(p,[rnd()-.5,rnd()-.5,rnd()-.5]));
  walk(p,t,7+Math.floor(rnd()*12),0);
 }
 return {d,dots};
}

function defs(full){
 let d='';
 const reg=full?'x="-8" y="-8" width="48" height="50"':'x="-6" y="-6" width="44" height="44"';
 d+=`<filter id="glow-soft" filterUnits="userSpaceOnUse" ${reg}><feGaussianBlur stdDeviation="0.3"/></filter>`;
 d+=`<filter id="glow-wide" filterUnits="userSpaceOnUse" ${reg}><feGaussianBlur stdDeviation="0.9"/></filter>`;
 d+=`<filter id="glow-tight" filterUnits="userSpaceOnUse" ${reg}><feGaussianBlur stdDeviation="0.11"/></filter>`;
 // organic mottling inside every orb: fractal noise used as the alpha of the orb's own tint (animate baseFrequency or seed)
 d+=`<filter id="orb-texture" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" ${reg}><feTurbulence id="orb-noise" type="fractalNoise" baseFrequency="0.62 0.95" numOctaves="3" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  2.6 0 0 0 -1.02" result="a"/><feComposite in="SourceGraphic" in2="a" operator="in"/></filter>`;
 d+=`<radialGradient id="flare">${stops([[0,'#fff'],[.22,'#fff',.9],[.5,'#fff',.28],[1,'#fff',0]])}</radialGradient>`;
 d+=`<linearGradient id="glint" x1="0" x2="1">${stops([[0,'#fff',0],[.5,'#fff',1],[1,'#fff',0]])}</linearGradient>`;
 d+=`<clipPath id="unit-clip"><circle r="1"/></clipPath>`;
 // shared scan lines, unit radius (stroke color comes from the <use>)
 let a='',b='';
 for(let i=0,y=-0.93;y<0.94;y+=0.085,i++){const w=Math.sqrt(1-y*y);const s=`M${f(-w)} ${f(y)}H${f(w)}`;if(i%3==1)b+=s;else a+=s}
 d+=`<g id="orb-scan" fill="none"><path d="${a}" stroke-width=".02" opacity=".3"/><path d="${b}" stroke-width=".03" opacity=".42"/></g>`;
 a='';b='';for(let i=0,y=-0.955;y<0.96;y+=0.044,i++){const w=Math.sqrt(1-y*y);const s=`M${f(-w)} ${f(y)}H${f(w)}`;if(i%4==1)b+=s;else a+=s}
 d+=`<g id="core-scan" fill="none"><path d="${a}" stroke-width=".008" opacity=".3"/><path d="${b}" stroke-width=".013" opacity=".4"/></g>`;
 for(const n of N){
  const {id,x,y,g}=n;
  d+=`<radialGradient id="${id}-halo">${stops([[0,n.halo,1],[.37,n.halo,1],[.4,n.halo,.86],[.44,n.halo,.58],[.5,n.halo,.36],[.6,n.halo,.2],[.75,n.halo,.09],[.88,n.halo,.03],[1,n.halo,0]])}</radialGradient>`;
  d+=`<radialGradient id="${id}-glass">${stops(T.map((t,i)=>[t,g[i]]))}</radialGradient>`;
  const dx=CX-x,dy=CY-y,L=Math.hypot(dx,dy),ux=dx/L,uy=dy/L;
  const gv=`gradientUnits="userSpaceOnUse" x1="${f(x+ux*R)}" y1="${f(y+uy*R)}" x2="${f(CX-ux*CR)}" y2="${f(CY-uy*CR)}"`;
  d+=`<linearGradient id="${id}-beam" ${gv}>${stops([[0,n.beam[0]],[.12,n.beam[0]],[.5,n.beam[1]],[.88,n.beam[2]],[1,n.beam[2]]])}</linearGradient>`;
  d+=`<linearGradient id="${id}-beam-hot" ${gv}>${stops([[0,mix(n.beam[0],'#ffffff',.8)],[.5,mix(n.beam[1],'#ffffff',.78)],[1,mix(n.beam[2],'#ffffff',.8)]])}</linearGradient>`;
 }
 d+=`<radialGradient id="core-halo">${stops([[0,'#6a4cf6',1],[.52,'#6a4cf6',1],[.56,'#5a40ee',.74],[.6,'#4a38e0',.5],[.66,'#3a30d0',.32],[.74,'#3030c0',.17],[.85,'#2a2cb0',.07],[1,'#2a2cb0',0]])}</radialGradient>`;
 d+=`<radialGradient id="core-glass">${stops([[0,'#ffffff'],[.05,'#f4ffff'],[.15,'#8efbfb'],[.3,'#1bf6fb'],[.45,'#04d1f3'],[.6,'#0e8cea'],[.75,'#2a52f1'],[.85,'#5644f8'],[.92,'#834ff8'],[.97,'#c18df7'],[1,'#dcc4ff']])}</radialGradient>`;
 // measured asymmetry: lower right of the core runs magenta-violet, upper left runs blue
 d+=`<radialGradient id="core-warm" gradientUnits="userSpaceOnUse" cx="19.4" cy="19.6" r="4.6">${stops([[0,'#d030ff',.75],[.55,'#b024f8',.5],[1,'#8a20f8',0]])}</radialGradient>`;
 d+=`<radialGradient id="core-cool" gradientUnits="userSpaceOnUse" cx="12.4" cy="12.6" r="4.4">${stops([[0,'#0a84f4',.6],[.6,'#0a78f0',.32],[1,'#0a78f0',0]])}</radialGradient>`;
 d+=`<radialGradient id="core-bloom">${stops([[0,'#ffffff',1],[.12,'#e8ffff',.95],[.3,'#7ffcff',.6],[.6,'#22e8ff',.22],[1,'#22e8ff',0]])}</radialGradient>`;
 d+=`<linearGradient id="spec" gradientUnits="objectBoundingBox" x1="0" y1="1" x2="1" y2="0">${stops([[0,'#fff',0],[.5,'#fff',1],[1,'#fff',0]])}</linearGradient>`;
 if(full){
  d+=`<radialGradient id="bg" gradientUnits="userSpaceOnUse" cx="16" cy="16.5" r="31">${stops([[0,'#06206a'],[.2,'#031440'],[.29,'#020f2c'],[.46,'#030f24'],[.6,'#010b18'],[.73,'#000916'],[1,'#010813']])}</radialGradient>`;
  d+=`<linearGradient id="axis" gradientUnits="userSpaceOnUse" x1="-5" y1="0" x2="37" y2="0">${stops([[0,'#3aa0ff',0],[.22,'#3aa0ff',.6],[.5,'#8fd8ff',.95],[.78,'#3aa0ff',.6],[1,'#3aa0ff',0]])}</linearGradient>`;
  d+=`<linearGradient id="axis-v" gradientUnits="userSpaceOnUse" x1="0" y1="-4" x2="0" y2="37">${stops([[0,'#3aa0ff',0],[.3,'#3aa0ff',.5],[.7,'#3aa0ff',.5],[1,'#3aa0ff',.1]])}</linearGradient>`;
  d+=`<radialGradient id="base-bloom">${stops([[0,'#9ff4ff',1],[.08,'#35c8ff',.85],[.25,'#1180f0',.5],[.55,'#0a50c8',.2],[1,'#0a50c8',0]])}</radialGradient>`;
  d+=`<radialGradient id="base-rise">${stops([[0,'#58d8ff',.55],[.3,'#1c7cf0',.28],[1,'#1c64e0',0]])}</radialGradient>`;
  d+=`<linearGradient id="shimmer" gradientUnits="userSpaceOnUse" x1="0" y1="35.4" x2="0" y2="29.6">${stops([[0,'#9ff0ff',.85],[.35,'#39b6ff',.4],[1,'#39a0ff',0]])}</linearGradient>`;
  d+=`<linearGradient id="base-beam" gradientUnits="userSpaceOnUse" x1="0" y1="32.2" x2="0" y2="35.4">${stops([[0,'#ffc8ff'],[.14,'#c621d3'],[.4,'#6a30dc'],[.6,'#5d61ff'],[.8,'#62b4ff'],[1,'#d4ffff']])}</linearGradient>`;
 }
 return `<defs>${d}</defs>`;
}

function node(n){
 const {id,x,y}=n;
 const dx=CX-x,dy=CY-y,L=Math.hypot(dx,dy),ux=dx/L,uy=dy/L,ang=Math.atan2(uy,ux)*180/Math.PI;
 const x1=f(x+ux*(R+.02)),y1=f(y+uy*(R+.02)),x2=f(CX-ux*(CR+.02)),y2=f(CY-uy*(CR+.02));
 const ln=`x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"`;
 const jx=x+ux*R,jy=y+uy*R,kx=CX-ux*CR,ky=CY-uy*CR;
 const v=veins(11,0);
 const spark=(px,py,s,o)=>`<g transform="translate(${f(px)} ${f(py)}) rotate(${f(ang,1)})" opacity="${o}">`
  +`<circle r="${f(s*1.5)}" fill="${n.neon}" opacity=".4" filter="url(#glow-soft)"/><circle r="${s}" fill="url(#flare)"/>`
  +`<rect x="${f(-s*1.7)}" y="-.02" width="${f(s*3.4)}" height=".04" fill="url(#glint)" opacity=".8"/><rect x="${f(-s*1.6)}" y="-.02" width="${f(s*3.2)}" height=".04" fill="url(#glint)" transform="rotate(90)" opacity=".7"/>`
  +`</g>`;
 return `<g id="${id}" class="node" data-color="${n.neon}">`
 +`<circle id="${id}-halo-el" class="halo" cx="${x}" cy="${y}" r="${f(R*2.7)}" fill="url(#${id}-halo)"/>`
 +`<g id="${id}-beam-el" class="beam" fill="none">`
 +`<line ${ln} stroke="url(#${id}-beam)" stroke-width="1.6" opacity=".6" filter="url(#glow-wide)"/>`
 +`<line ${ln} stroke="url(#${id}-beam)" stroke-width="1" opacity="1" filter="url(#glow-soft)"/>`
 +`<line class="beam-edge" ${ln} stroke="url(#${id}-beam-hot)" stroke-width=".46"${n.mid?' opacity=".7"':''}/>`
 +`<line class="beam-fill" ${ln} stroke="url(#${id}-beam)" stroke-width=".36"/>`
 +(n.mid?`<line class="beam-core" ${ln} stroke="#fff" stroke-width=".075" opacity=".95"/>`:'')
 +`<g class="beam-sparks">${spark(kx,ky,.5,.85)}</g>`
 +`</g>`
 +`<g id="${id}-orb" class="orb">`
 +`<circle cx="${x}" cy="${y}" r="${R}" fill="url(#${id}-glass)"/>`
 +`<circle class="orb-texture" cx="${x}" cy="${y}" r="${f(R*.97)}" fill="${n.g[6]}" opacity=".42" filter="url(#orb-texture)"/>`
 +`<use class="orb-scan" href="#orb-scan" transform="translate(${x} ${y}) scale(${R})" stroke="${n.g[7]}"/>`
 +`<g class="orb-veins" transform="translate(${x} ${y}) scale(${R})" fill="none" stroke-linejoin="round" stroke-linecap="round">`
 +`<path d="${v.d}" stroke="${n.g[6]}" stroke-width=".04" opacity=".3"/><path d="${v.d}" stroke="${n.g[7]}" stroke-width=".011" opacity=".62"/>`
 +`<path d="${v.dots.map(p=>`M${f(p[0])} ${f(p[1])}h0`).join('')}" stroke="${n.rim}" stroke-width=".022" opacity=".7"/></g>`
 +`<circle class="limb" cx="${x}" cy="${y}" r="${f(R-.24)}" fill="none" stroke="${n.g[6]}" stroke-width=".4" opacity=".75" filter="url(#glow-tight)"/>`
 +`<circle cx="${x}" cy="${y}" r="${f(R*.9)}" fill="none" stroke="${n.rim}" stroke-width=".025" opacity=".45"/>`
 +`<circle cx="${x}" cy="${y}" r="${f(R*.8)}" fill="none" stroke="${n.tint}" stroke-width=".02" opacity=".22" stroke-dasharray=".5 .2 1.4 .3"/>`
 +`<circle class="rim-glow" cx="${x}" cy="${y}" r="${R}" fill="none" stroke="${n.neon}" stroke-width=".42" filter="url(#glow-tight)"/>`
 +`<circle class="rim" cx="${x}" cy="${y}" r="${f(R-.02)}" fill="none" stroke="${n.rim}" stroke-width=".085"/>`
 +`<path class="specular" d="M${f(x-R*.985)} ${f(y-R*.17)}A${R} ${R} 0 0 1 ${f(x-R*.17)} ${f(y-R*.985)}" fill="none" stroke="url(#spec)" stroke-width=".2" stroke-linecap="round" filter="url(#glow-tight)"/>`
 +spark(jx,jy,.55,1)
 +`</g></g>`;
}

function core(){
 const v=veins(40,.66);
 return `<g id="core" class="node" data-color="#8B3DFF">`
 +`<circle id="core-halo-el" class="halo" cx="16" cy="16" r="9.6" fill="url(#core-halo)"/>`
 +`<g id="core-orb" class="orb">`
 +`<circle cx="16" cy="16" r="${CR}" fill="url(#core-glass)"/>`
 +`<circle cx="16" cy="16" r="${CR}" fill="url(#core-warm)"/><circle cx="16" cy="16" r="${CR}" fill="url(#core-cool)"/>`
 +`<circle class="orb-texture" cx="16" cy="16" r="${CR*.97}" fill="#3fb4ff" opacity=".22" filter="url(#orb-texture)"/>`
 +`<use class="orb-scan" href="#core-scan" transform="translate(16 16) scale(${CR})" stroke="#c8f4ff"/>`
 +`<g class="orb-veins" transform="translate(16 16) scale(${CR})" fill="none" stroke-linejoin="round" stroke-linecap="round">`
 +`<path d="${v.d}" stroke="#a66bff" stroke-width=".018" opacity=".28"/><path d="${v.d}" stroke="#dcc8ff" stroke-width=".0055" opacity=".48"/>`
 +`<path d="${v.dots.map(p=>`M${f(p[0])} ${f(p[1])}h0`).join('')}" stroke="#fff" stroke-width=".011" opacity=".55"/></g>`
 +`<circle cx="16" cy="16" r="${f(CR*.9)}" fill="none" stroke="#d8c8ff" stroke-width=".04" opacity=".5"/>`
 +`<circle cx="16" cy="16" r="${f(CR*.8)}" fill="none" stroke="#9fd8ff" stroke-width=".025" opacity=".3" stroke-dasharray="1.1 .25 2.6 .4"/>`
 +`<rect x="10.9" y="15.965" width="10.2" height=".07" fill="url(#glint)" opacity=".9"/>`
 +`<rect x="11" y="15.975" width="10" height=".05" fill="url(#glint)" opacity=".6" transform="rotate(90 16 16)"/>`
 +`<circle class="rim-glow" cx="16" cy="16" r="${CR}" fill="none" stroke="#9a4dff" stroke-width=".55" filter="url(#glow-tight)"/>`
 +`<circle class="limb" cx="16" cy="16" r="${CR-.25}" fill="none" stroke="#8a50ff" stroke-width=".4" opacity=".6" filter="url(#glow-tight)"/>`
 +`<circle class="rim" cx="16" cy="16" r="${CR-.03}" fill="none" stroke="#e6d6ff" stroke-width=".075" opacity=".92"/>`
 +`<path class="specular" d="M${f(16-CR*.985)} ${f(16-CR*.17)}A${CR} ${CR} 0 0 1 ${f(16-CR*.17)} ${f(16-CR*.985)}" fill="none" stroke="url(#spec)" stroke-width=".22" stroke-linecap="round" filter="url(#glow-tight)"/>`
 +`</g>`
 +`<g id="core-spark" class="spark">`
 +`<circle cx="16" cy="16" r="3.9" fill="url(#core-bloom)" opacity=".75"/>`
 +`<circle cx="16" cy="16" r="1.25" fill="url(#flare)"/>`
 +`<rect x="13" y="15.95" width="6" height=".1" fill="url(#glint)"/>`
 +`<rect x="13.8" y="15.96" width="4.4" height=".08" fill="url(#glint)" transform="rotate(90 16 16)"/>`
 +`<circle cx="16" cy="16" r=".3" fill="#fff"/>`
 +`</g></g>`;
}

function dotPaths(list){ // list of [x,y,cls]; cls -> {color,width,opacity}
 const by={};for(const [x,y,k] of list)(by[k]=by[k]||[]).push(`M${f(x,2)} ${f(y,2)}h0`);
 return Object.entries(by).map(([k,a])=>{const [c,w,o]=k.split('|');return `<path d="${a.join('')}" stroke="${c}" stroke-width="${w}" opacity="${o}"/>`}).join('');
}

function background(){
 let s=`<g id="background"><rect x="-5.93" y="-4.815" width="43.88" height="43.88" fill="url(#bg)"/></g>`;
 // measured ring radii (units from the core center); strong ones flagged
 const rings=[[6.3,0],[7.07,0],[7.84,1],[9.41,2],[10.15,0],[10.5,1],[10.85,1],[11.58,0],[11.9,0],[13.16,0],[13.4,1],[14.24,2],[14.63,2],[15.43,2],[15.7,1],[16.62,0],[16.8,1],[17.56,1],[18.68,2],[19.24,2]];
 const dash=['','.06 .1','.04 .16','.22 .09','.05 .07','.5 .12 .05 .12',''];
 let r='';
 rings.forEach(([rad,st],i)=>{r+=`<circle cx="16" cy="16" r="${rad}" stroke-width="${[.02,.026,.034][st]}" opacity="${[.15,.23,.36][st]}"${dash[i%dash.length]?` stroke-dasharray="${dash[i%dash.length]}"`:''}/>`;});
 // tick ring (the dashed band visible far left in the approved image) + faint radial spokes
 r+=`<circle cx="16" cy="16" r="17.15" stroke-width=".28" opacity=".16" stroke-dasharray=".07 .48"/>`;
 r+=`<circle cx="16" cy="16" r="12.4" stroke-width=".14" opacity=".09" stroke-dasharray=".04 .3"/>`;
 let sp='';for(let a=0;a<360;a+=15){if(a%90==0)continue;const c=Math.cos(a*Math.PI/180),sn=Math.sin(a*Math.PI/180);sp+=`M${f(16+c*6.3,2)} ${f(16+sn*6.3,2)}L${f(16+c*19.2,2)} ${f(16+sn*19.2,2)}`;}
 s+=`<g id="holo-rings" fill="none" stroke="#3f84e6">${r}<path d="${sp}" stroke-width=".02" opacity=".13" stroke-dasharray=".05 .13"/>`
  +`<line x1="-5" y1="16" x2="37" y2="16" stroke="url(#axis)" stroke-width=".05"/>`
  +`<line x1="-4" y1="16" x2="36" y2="16" stroke="#9fdcff" stroke-width=".065" stroke-linecap="round" stroke-dasharray="0 .62" opacity=".6"/>`
  +`<line x1="16" y1="-4" x2="16" y2="37" stroke="url(#axis-v)" stroke-width=".035"/></g>`;
 // dense star specks; tinted by the nearest orb like the approved image
 const cols=['#5aa8ff','#5aa8ff','#8fc4ff','#cfe6ff','#a070ff','#40d8f0','#ffffff','#c56bff','#3d7ff0'];
 const list=[];
 const cls=(c)=>{const q=rnd();return q<.74?`${c}|.036|.55`:q<.95?`${c}|.058|.8`:`${c}|.095|.95`};
 for(let i=0;i<2500;i++){
  const a=rnd()*Math.PI*2,rad=5.2+Math.pow(rnd(),.75)*15.5,x=16+Math.cos(a)*rad,y=16+Math.sin(a)*rad;
  let c=cols[Math.floor(rnd()*cols.length)];
  for(const n of N){const dd=Math.hypot(x-n.x,y-n.y);if(dd<R*3.1&&rnd()<1.1-dd/(R*3.1))c=rnd()<.85?n.halo:n.neon}
  if(Math.hypot(x-16,y-16)<8.2&&rnd()<.5)c=rnd()<.5?'#b98cff':'#7fb4ff';
  list.push([x,y,cls(c)]);
 }
 for(const n of N)for(let i=0;i<70;i++){const a=rnd()*Math.PI*2,rad=R*(1.12+rnd()*1.7);list.push([n.x+Math.cos(a)*rad,n.y+Math.sin(a)*rad,cls(rnd()<.8?n.halo:n.neon)])}
 for(let i=0;i<260;i++){list.push([-5.5+rnd()*43,-4.5+rnd()*43,`#5d8fd8|.034|.4`])}
 s+=`<g id="particles" fill="none" stroke-linecap="round">${dotPaths(list)}</g>`;
 return s;
}

function projector(){
 const by=35.4,k=.16;
 const rx=[[2.1,2],[2.65,0],[3.0,1],[3.4,0],[3.97,2],[4.35,0],[4.72,0],[5.16,2],[5.57,0],[6.57,0],[7.3,2],[8.04,0],[8.52,1],[9.9,0],[11.42,2],[13.3,0],[15.5,1],[17.6,0]];
 let e='',gl='';
 rx.forEach(([r,st],i)=>{
  const far=r>9?(r>14?.6:.9):1;
  const col=st==2?(r<6?'#9dfeff':'#3ad0ff'):st==1?'#2aa8f4':'#1784dc';
  e+=`<ellipse cx="16" cy="${by}" rx="${r}" ry="${f(r*k)}" stroke="${col}" stroke-width="${[.03,.045,.07][st]}" opacity="${f([.5,.7,.95][st]*far)}"${i%4==1?' stroke-dasharray="1.1 .14 .3 .14"':i%4==3?' stroke-dasharray=".08 .1"':''}/>`;
  if(st>=1)gl+=`<ellipse cx="16" cy="${by}" rx="${r}" ry="${f(r*k)}" stroke="${r<6?'#35d0ff':'#1a9cff'}" stroke-width=".2"/>`;
 });
 // shimmer: fine light columns and specks rising off the base
 let sh='',dots=[];
 for(let i=0;i<64;i++){const dx=(rnd()+rnd()-1)*10.5,x=16+dx,h=(1-Math.abs(dx)/11.5)*(1.6+rnd()*3.8),y0=by-Math.sqrt(Math.max(0,1-(dx/15.5)**2))*rnd()*1.6;
  sh+=`<path d="M${f(x,2)} ${f(y0,2)}v${f(-h,2)}" stroke-width="${rnd()<.3?.05:.028}"${rnd()<.6?` stroke-dasharray="${f(.04+rnd()*.1,2)} ${f(.06+rnd()*.16,2)}"`:''}/>`;}
 for(let i=0;i<330;i++){const dx=(rnd()+rnd()-1)*13,h=Math.pow(rnd(),1.7)*5.2*(1-Math.abs(dx)/14);dots.push([16+dx,by-h+(rnd()-.5)*1.2,rnd()<.8?'#6fd0ff|.036|.6':'#d6f8ff|.06|.9'])}
 for(let i=0;i<150;i++){const a=rnd()*Math.PI*2,rr=2+rnd()*14;dots.push([16+Math.cos(a)*rr,by+Math.sin(a)*rr*k,rnd()<.7?'#52c4ff|.036|.7':'#e4fbff|.06|.9'])}
 return `<g id="projector">`
 +`<ellipse class="base-bloom" cx="16" cy="${by}" rx="21" ry="3.9" fill="url(#base-bloom)" opacity=".9"/>`
 +`<ellipse class="base-rise" cx="16" cy="${by-1.2}" rx="9" ry="4.6" fill="url(#base-rise)" opacity=".5"/>`
 +`<ellipse cx="16" cy="${by}" rx="9.5" ry="1.8" fill="url(#base-bloom)" opacity=".7"/>`
 +`<g fill="none" filter="url(#glow-soft)" opacity=".85">${gl}</g>`
 +`<g id="projector-rings" fill="none">${e}</g>`
 +`<g id="projector-shimmer" class="shimmer" fill="none" stroke="url(#shimmer)">${sh}</g>`
 +`<g fill="none" stroke-linecap="round">${dotPaths(dots)}</g>`
 +`<rect x="15.55" y="32.2" width=".9" height="3.2" fill="url(#base-beam)" opacity=".5" filter="url(#glow-soft)"/>`
 +`<rect x="15.955" y="32.2" width=".09" height="3.2" fill="url(#base-beam)"/>`
 +`<ellipse cx="16" cy="${by}" rx="2.6" ry=".4" fill="#7fe9ff" opacity=".6" filter="url(#glow-soft)"/>`
 +`<ellipse cx="16" cy="${by}" rx="1.5" ry=".2" fill="#f2ffff"/>`
 +`<circle cx="16" cy="${by}" r="1.5" fill="url(#flare)" opacity=".95"/>`
 +`<rect x="4" y="${by-.025}" width="24" height=".05" fill="url(#glint)" opacity=".8"/>`
 +`</g>`;
}

function svg(full,px=2048){
 const vb=full?'-5.93 -4.815 43.88 43.88':'-4 -4.2 40 40';
 seed=20261110;
 const bgp=full?background()+projector():'';
 seed=77001;
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${px}" height="${px}">`
 +`<title>IDA logo - HD hologram vector v2${full?'':' (mark only)'}</title>`
 +defs(full)+bgp
 +`<g id="mark">${(c=>N.map(node).join('')+c)('')}</g></svg>`.replace('<g id="mark">','<g id="mark">'+core());
}

// ---------------------------------------------------------------- small icon design
// Simplified: core + six neon nodes + beams + a small projector base under the bottom node.
// level 'xs' (16 px), 's' (32/48), 'm' (180 and up). bg: 'round' Midnight rounded square, 'full' Midnight full bleed, 'none'.
function icon({level='s',bg='round',scale=1,px=512}={}){
 const P={xs:{s:.74,r:3.2,cr:5.0,bw:1.5,cy:14.7},s:{s:.75,r:3.0,cr:4.9,bw:1.25,cy:14.6},m:{s:.765,r:2.9,cr:4.9,bw:.8,cy:14.55}}[level];
 const c={x:16,y:P.cy};
 const nodes=N.map(n=>({...n,ix:16+(n.x-16)*P.s,iy:P.cy+(n.y-16)*P.s}));
 const by=nodes[3].iy+P.r+(level=='m'?1.9:level=='s'?1.75:1.6);
 let d='',b='';
 d+=`<radialGradient id="i-core">${level=='m'?stops([[0,'#fff'],[.14,'#bffcff'],[.36,'#1bf0fb'],[.58,'#0e8cea'],[.78,'#3a4df1'],[.93,'#8a4ff8'],[1,'#d9c0ff']]):stops([[0,'#fff'],[.3,'#7ff6ff'],[.62,'#12a4f0'],[1,'#7a3dff']])}</radialGradient>`;
 d+=`<radialGradient id="i-base">${stops([[0,'#c8fbff',1],[.2,'#35c8ff',.8],[.6,'#1180f0',.3],[1,'#1180f0',0]])}</radialGradient>`;
 if(level=='m'){
  d+=`<filter id="i-glow" filterUnits="userSpaceOnUse" x="-4" y="-4" width="40" height="40"><feGaussianBlur stdDeviation=".5"/></filter>`;
  d+=`<radialGradient id="i-flare">${stops([[0,'#fff'],[.25,'#fff',.9],[1,'#fff',0]])}</radialGradient>`;
  d+=`<radialGradient id="i-chalo">${stops([[0,'#6a4cf6',1],[.55,'#6a4cf6',.9],[.7,'#4a38e0',.35],[1,'#3030c0',0]])}</radialGradient>`;
 }
 for(const n of nodes){
  const dx=c.x-n.ix,dy=c.y-n.iy,L=Math.hypot(dx,dy),ux=dx/L,uy=dy/L;
  const x1=f(n.ix+ux*P.r*.9),y1=f(n.iy+uy*P.r*.9),x2=f(c.x-ux*P.cr*.9),y2=f(c.y-uy*P.cr*.9);
  d+=`<linearGradient id="i-${n.id}-b" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops([[0,n.beam[0]],[.5,n.beam[1]],[1,n.beam[2]]])}</linearGradient>`;
  const ln=`x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"`;
  if(level=='m'){
   d+=`<radialGradient id="i-${n.id}-g">${stops([[0,n.g[1]],[.45,n.g[3]],[.72,n.g[5]],[.88,n.g[6]],[1,n.g[8]]])}</radialGradient>`;
   d+=`<radialGradient id="i-${n.id}-h">${stops([[0,n.halo,1],[.5,n.halo,.9],[.62,n.halo,.4],[.8,n.halo,.12],[1,n.halo,0]])}</radialGradient>`;
   b+=`<line ${ln} stroke="url(#i-${n.id}-b)" stroke-width="${P.bw*2.2}" opacity=".6" filter="url(#i-glow)"/><line ${ln} stroke="#fff" stroke-width="${P.bw}" opacity=".92"/><line ${ln} stroke="url(#i-${n.id}-b)" stroke-width="${f(P.bw*.66)}"/>`;
  }else{
   d+=`<radialGradient id="i-${n.id}-g">${stops([[0,n.g[5]],[.55,n.g[6]],[1,n.g[7]]])}</radialGradient>`;
   b+=`<line ${ln} stroke="url(#i-${n.id}-b)" stroke-width="${P.bw}"/>`;
  }
 }
 let o='';
 for(const n of nodes){
  if(level=='m'){
   o+=`<g id="i-${n.id}"><circle cx="${f(n.ix)}" cy="${f(n.iy)}" r="${f(P.r*2)}" fill="url(#i-${n.id}-h)"/>`
    +`<circle cx="${f(n.ix)}" cy="${f(n.iy)}" r="${P.r}" fill="url(#i-${n.id}-g)"/>`
    +`<circle cx="${f(n.ix)}" cy="${f(n.iy)}" r="${f(P.r-.09)}" fill="none" stroke="${n.rim}" stroke-width=".2"/>`
    +`<path d="M${f(n.ix-P.r*.72)} ${f(n.iy-P.r*.1)}A${f(P.r*.74)} ${f(P.r*.74)} 0 0 1 ${f(n.ix-P.r*.1)} ${f(n.iy-P.r*.72)}" fill="none" stroke="#fff" stroke-width=".16" stroke-linecap="round" opacity=".55"/></g>`;
  }else{
   o+=`<circle id="i-${n.id}" cx="${f(n.ix)}" cy="${f(n.iy)}" r="${P.r}" fill="url(#i-${n.id}-g)"${level=='s'?` stroke="${n.g[8]}" stroke-width=".35"`:''}/>`;
  }
 }
 let base='';
 if(level=='m'){
  base=`<ellipse cx="16" cy="${f(by)}" rx="10" ry="2" fill="url(#i-base)" opacity=".85"/>`
   +`<g fill="none"><ellipse cx="16" cy="${f(by)}" rx="8.2" ry="1.3" stroke="#1784dc" stroke-width=".12" opacity=".7"/><ellipse cx="16" cy="${f(by)}" rx="5.6" ry=".9" stroke="#3ad0ff" stroke-width=".18"/><ellipse cx="16" cy="${f(by)}" rx="3.1" ry=".5" stroke="#9dfeff" stroke-width=".2"/></g>`
   +`<ellipse cx="16" cy="${f(by)}" rx="1.3" ry=".22" fill="#f2ffff"/>`
   +`<line x1="16" y1="${f(nodes[3].iy+P.r)}" x2="16" y2="${f(by)}" stroke="#b8a0ff" stroke-width=".12" opacity=".9"/>`;
 }else if(level=='s'){
  base=`<ellipse cx="16" cy="${f(by)}" rx="7.6" ry="1.5" fill="url(#i-base)" opacity=".7"/><ellipse cx="16" cy="${f(by)}" rx="6" ry="1" fill="none" stroke="#35c8ff" stroke-width=".5"/><ellipse cx="16" cy="${f(by)}" rx="2.4" ry=".42" fill="#d4ffff"/>`;
 }else{
  base=`<ellipse cx="16" cy="${f(by)}" rx="6.2" ry="1.05" fill="#2ab8ff"/><ellipse cx="16" cy="${f(by)}" rx="2.6" ry=".5" fill="#e4ffff"/>`;
 }
 const coreG=level=='m'
  ?`<g id="i-core-g"><circle cx="16" cy="${c.y}" r="${f(P.cr*1.75)}" fill="url(#i-chalo)"/><circle cx="16" cy="${c.y}" r="${P.cr}" fill="url(#i-core)"/><circle cx="16" cy="${c.y}" r="${f(P.cr-.1)}" fill="none" stroke="#e2d0ff" stroke-width=".22"/><circle cx="16" cy="${c.y}" r="${f(P.cr*.5)}" fill="url(#i-flare)"/></g>`
  :`<circle id="i-core-g" cx="16" cy="${c.y}" r="${P.cr}" fill="url(#i-core)"${level=='s'?' stroke="#c9a8ff" stroke-width=".4"':''}/>`;
 const bgEl=bg=='round'?`<rect width="32" height="32" rx="7" fill="${MIDNIGHT}"/>`:bg=='full'?`<rect width="32" height="32" fill="${MIDNIGHT}"/>`:'';
 const tr=scale==1?'':` transform="translate(16 16) scale(${scale}) translate(-16 -16)"`;
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${px}" height="${px}"><title>IDA icon</title><defs>${d}</defs>${bgEl}<g id="icon-mark"${tr}>${base}${b}${o}${coreG}</g></svg>`;
}
// ---- end of the copied generator ----

export const VIEWBOX = '-5.93 -4.815 43.88 43.88';

/** The full approved v2 picture, exactly as the generator writes IDA_logo_HD_vector.svg. */
export function fullSceneSvg() { return svg(true); }

/** Give every id in an SVG fragment a prefix, and every reference to it. */
export function prefixIds(s, p) {
  const ids = [...s.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  for (const id of ids) {
    s = s.split(`url(#${id})`).join(`url(#${p}${id})`).split(`href="#${id}"`).join(`href="#${p}${id}"`).split(` id="${id}"`).join(` id="${p}${id}"`);
  }
  return s;
}

/**
 * The orb for IDA Presence: the animated mark and the still scene, both drawn by the v2 generator with its
 * own seeds and call order (background and projector on seed 20261110, then the six nodes and the core on
 * seed 77001), so every star, vein and ring is where the approved picture has it.
 */
export function presenceOrb() {
  seed = 20261110;
  const bg = background();
  const base = projector();
  seed = 77001;
  const nodes = N.map(node).join('');   // the generator's order: the six nodes, then the core
  const coreG = core();
  const d = defs(true);
  const mark = `<svg id="orb" xmlns="http://www.w3.org/2000/svg" viewBox="${VIEWBOX}" role="img" aria-label="The IDA logo: a core with six product nodes">`
    + `${d}<g id="mark">${coreG}${nodes}</g></svg>`;
  // The backdrop square fades to nothing at its edges (a radial mask), so the scene sits on the page's
  // own dark gradient with no visible box. The projector base is outside the mask (it is the bottom edge).
  const fade = `<radialGradient id="scene-fade" gradientUnits="userSpaceOnUse" cx="16" cy="16.3" r="21.9"><stop offset=".62" stop-color="#fff"/><stop offset=".86" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>`
    + `<mask id="scene-mask" maskUnits="userSpaceOnUse" x="-5.93" y="-4.815" width="43.88" height="43.88"><rect x="-5.93" y="-4.815" width="43.88" height="43.88" fill="url(#scene-fade)"/></mask>`;
  const scene = `<svg id="orb-scene" xmlns="http://www.w3.org/2000/svg" viewBox="${VIEWBOX}" aria-hidden="true" focusable="false">`
    + prefixIds(`${d.replace('</defs>', `${fade}</defs>`)}<g id="scene" mask="url(#scene-mask)">${bg}</g>${base}`, 's-')
    + '</svg>';
  const ic = icon({ level: 's', bg: 'none', px: 30 }).replace('<svg ', '<svg aria-hidden="true" focusable="false" ').replace('<title>IDA icon</title>', '');
  return { mark, scene, icon: ic };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === '--check') {
    const want = fs.readFileSync(args[1], 'utf8');
    const same = fullSceneSvg() === want;
    console.log(same ? `same as ${args[1]} (${want.length} characters)` : `DIFFERENT from ${args[1]}`);
    process.exit(same ? 0 : 1);
  }
  const lib = new URL('../../lib/askIda/', import.meta.url);
  const o = presenceOrb();
  for (const [file, text] of [['ida-orb.svg', o.mark], ['ida-orb-scene.svg', o.scene], ['ida-mark-icon.svg', o.icon]]) {
    fs.writeFileSync(new URL(file, lib), `${text}\n`, 'utf8');
    console.log(`${file}: ${(text.length / 1024).toFixed(1)} KB`);
  }
}
