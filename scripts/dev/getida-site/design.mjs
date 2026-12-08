// scripts/dev/getida-site/design.mjs: the getida.ai marketing website as a
// Website Studio design (schema 'ia-design-site', Portal src/design/schema.ts),
// built from Brandon's approved mockup v4 (knowledge-base/walks/
// MOCKUP_IDA_WEBSITE_v4_2026-11-15.html, approved 15 Nov 2026 with one change:
// "For the platforms list them in two rows of 3 columns so there isn't a bunch
// of white space"). Its "Questions for Brandon" take the mockup's defaults, as
// drawn (he approved the mockup).
//
// Only Website Studio widgets are used, with the widget's own content slots,
// options and Style settings (what a person sets in the builder). The one
// exception is the "Compare all features" table on Pricing: no widget draws
// an expandable table with plus marks and price tooltips, so it is a Raw HTML
// block (the builder's own "html" widget), as the build brief allows. The v4
// IDA AI pricing grid is built from Containers, not Raw HTML.
//
// Pure: buildSite(images) returns the JSON; nothing is written here.
//
// MOTION AND SHIMMER (v4 "Look"): left off for now; Website Studio's style system is getting "ambient
// effects" (another build, 15 Nov 2026). Each mockup effect is marked in this file with
// "AMBIENT EFFECT <code>" where it belongs, to switch on there later. All of them stop for visitors who
// ask their device for less motion (the mockup's prefers-reduced-motion rule).
//   E1 drift    a faint grid drifting behind every dark band (.dark::before, 44 px grid, 30 s)      band()
//   E2 shine    the gradient words shimmer (.grad, 9 s)                                              GRAD
//   E3 float    the hero logo floats (7 s) over a pulsing halo (5.5 s)                               home() hero
//   E4 lift     cards lift on hover; on dark bands they glow (.pcard:hover, .dark .pcard)           card(), glassCard()
//   E5 glow     the Ultraviolet button lifts and glows on hover; the outline one glows Aqua         priBtn(), ghostBtn()
//   E6 hairline the header's bottom line and the footer's top line are Aqua-to-UV gradient lines   header(), footer()
//   E7 fill     the sample usage meter fills from empty (2.2 s)                                      pricing() meter
//   E8 orb      the Ask IDA bubble's orb pulses (4 s): lib/askIda/ask-ida.browser.js, not this design
//   E9 lineglow on dark cards and the IDA AI grid, the colored top line glows (box-shadow 0 0 18px)  glassCard(), the grid

import { termsSections, privacySections, legalHtml, legalChunks, LEGAL_BRANDS } from './legal.mjs';
import { VIDEO_SERIES, ALL_SERIES, videoFiles } from './videos.mjs';
import { PRODUCT_PAGES, LEVEL_NAMES, itemHtml, pathOf, askHref, productJsonLdHtml, GROWTH_MANAGER_LINE } from './product-pages.mjs';

const MID = '#0F1630';
const DEEP = '#0B1020';
const UV = '#8B3DFF';
const AQUA = '#22C3D6';
const ICE = '#B9F5FF';
const LILAC = '#C9A4FF';
const INK = '#0B1020';
const SLATE = '#5A6478';
const MIST = '#EEF1F8';
const LINE = '#E2E6F0';
const BODY2 = '#2A3350';
const ONDARK = '#AEB8D6';
const NAVTXT = '#C9D2EE';
const P = { ARION: '#2D9CDB', SPARK: '#E64A28', OLIVER: '#FEC82C', STELLA: '#C2367F', FORGE: '#27AE7A', ARGUS: '#97CC04' };
// Intelligent Analytics' own look, for the "Our sister company" blocks only (v4): Core Blue, Ink, one
// orange, Sand behind, Manrope (head code loads it; images.mjs FONTS_HEAD).
export const IA_LOOK = { blue: '#0C4A60', ink: '#0B1C24', orange: '#EF6C33', sand: '#F7F4F1', font: "'Manrope', 'Segoe UI', system-ui, sans-serif" };

// Log in and Start free go to the IDA app. Its address is app.getida.ai (Brandon, 13 Nov 2026; it was
// portal.getida.ai). If it is not live on launch day, the launch runs with
// GETIDA_PORTAL_URL=https://portal.intelligentanalyticsdm.com (same app; runbook fallback). The private
// preview for the demo (scripts/getida-site/preview-getida-site.mjs) uses the UAT Portal,
// https://uat-portal.getida.ai (or https://uat-app.getida.ai once renamed), where the demo business lives.
export const PORTAL = String(process.env.GETIDA_PORTAL_URL || 'https://app.getida.ai').replace(/\/+$/, '');
if (!/^https:\/\/(app\.getida\.ai|uat-app\.getida\.ai|portal\.getida\.ai|uat-portal\.getida\.ai|portal\.intelligentanalyticsdm\.com)$/.test(PORTAL)) throw new Error(`GETIDA_PORTAL_URL must be https://app.getida.ai, https://uat-app.getida.ai or https://uat-portal.getida.ai (the private preview), https://portal.getida.ai (the old name) or https://portal.intelligentanalyticsdm.com (got ${PORTAL})`);
// IDA Ultra (proactive: IDA comes to you) is priced and packaged (13 Nov 2026) but not built yet, so the
// site says "coming soon" for it. Set GETIDA_ULTRA_LIVE=1 for the launch build once it is.
export const ULTRA_LIVE = process.env.GETIDA_ULTRA_LIVE === '1';
/**
 * The six product pages (/products/<name>/) go on the site only when switched on: the live getida.ai goes up on 15 Nov
 * 2026 without them, and Brandon reviews them first. buildSite(images, { productPages }) sets it; left out, the
 * environment decides (GETIDA_PRODUCT_PAGES=on), else OFF. OFF is the site exactly as it was before the product pages
 * (header Products one link, Home cards unlinked, Products cards to /pricing/#x, footer Products to /products/); the
 * How-to series anchors and the site's own name for search engines stay in both. The dev seed passes on.
 */
export const productPagesFromEnv = (env = process.env) => String(env.GETIDA_PRODUCT_PAGES || '').toLowerCase() === 'on';
let PRODUCT_PAGES_ON = false;
// The v4 mockup sends Start free to app.getida.ai/start (its page 6, the sign-up page, not built yet:
// the Portal has no /start route, src/App.tsx, 15 Nov 2026). The Portal's real sign-up starts at
// /pricing (/signup redirects there), so that is where it goes.
export const START = `${PORTAL}/pricing`;
/**
 * The theme: Dispatch, Classic, not following the Brand kit. A link and an
 * Outline or Text-only button take the theme's action color, and the site
 * settings cannot change it (gap G3); Dispatch Classic's is indigo on light
 * bands and lavender on dark ones, the nearest to IDA's Ultraviolet.
 * The site has its own Brand kit (Site settings > Brand kit for this site,
 * gap G2, built 12 Nov 2026): IDA's colors and the IDA mark, not Intelligent
 * Analytics' (the business's). Buttons in my brand color stays off so links
 * and outline buttons keep the look Brandon approved.
 */
const THEME = { skin: 'dispatch', scheme: 'light', preset: 'classic', useBrandColors: false };
const HELP = `${PORTAL}/app/help`;
// The sister company (Brandon, 11 Nov 2026): Intelligent Analytics is the consulting agency (consulting
// and custom software); IDA AI is the software. The two sites link to each other.
export const IA_SITE = 'https://intelligentanalyticsdm.com/';
/**
 * The Ask IDA bubble's API on DEV: the review LUMEN (port 4011), which serves IDA AI's nodes mark at /mark.svg.
 * The old voice-demo LUMEN on 4111 has no /mark.svg, so the bubble fell back to the old gradient dot (Brandon,
 * 15 Nov 2026: "Ask IDA is the old dot and not the correct Ask IDA logo"). Production: scripts/getida-site/
 * launch-getida-site.mjs ASK_IDA_DEFAULT (https://demo-api.getida.ai/api/v1/ida-demo).
 */
export const ASK_IDA_DEV_API = 'http://localhost:4011/api/v1/ida-demo';
/** Intelligent Analytics' contact page (the IA site's Talk to us, scripts/dev/ia-site/design.mjs TALK_ITEM). */
export const IA_CONTACT = `${IA_SITE}contact/`;
/** Intelligent Analytics was founded in 2017 (Brandon, 15 Nov 2026: "Intelligent Analytics was founded in 2017 the footer says 2026"). */
export const IA_FOUNDED = 2017;

let n = 0;
const id = (p) => `${p}-${++n}`;
const link = (href) => ({ href });
const pad = (t, r = t, b = t, l = r) => ({ top: t, right: r, bottom: b, left: l });

/* ── widgets ─────────────────────────────────────────────────────────────── */
const w = (type, content = {}, extra = {}) => ({ id: id(type.replace(/[^a-z]/g, '') || 'w'), type, content, ...extra });
const st = (base, more = {}) => ({ style: { base, ...more } });

const heading = (text, { level = 'h2', color = MID, size, weight, spacing, align, phone } = {}) =>
  w('heading', { text }, { options: { level }, style: { base: { color, ...(size ? { fontSize: size } : {}), ...(weight ? { fontWeight: weight } : {}), ...(spacing ? { letterSpacing: spacing } : {}), ...(align ? { align } : {}), fontFamily: 'heading', lineHeight: 1.12 }, ...(phone ? { phone } : {}) } });

const text = (body, base = {}, more = {}) => w('text', { body }, { style: { base: { margin: pad(0), ...base }, ...more } });

const kicker = (words, dark) => text(`<p>${words}</p>`, { color: dark ? AQUA : UV, fontSize: 12, fontWeight: 600, letterSpacing: 1.7, textTransform: 'uppercase' });
const lead = (words, dark, extra = {}) => text(`<p>${words}</p>`, { color: dark ? ONDARK : SLATE, fontSize: 16, ...extra });

// The v4 buttons (.btn.pri, .btn.ghost): Ultraviolet in a gradient with a soft glow; the outline one on
// dark bands has an Aqua edge. AMBIENT EFFECT E5 (hover lift and glow) belongs on both.
const PRI_LOOK = { background: UV, gradient: { from: '#9B55FF', via: UV, to: '#6F2BE0', angle: 135 }, color: '#FFFFFF', border: { width: 1, color: UV }, radius: 10, boxShadow: { x: 0, y: 6, blur: 22, spread: 0, color: 'rgba(139,61,255,.45)' } };
const GHOST_LOOK = { background: 'rgba(255,255,255,.04)', color: '#EAF0FF', border: { width: 1, color: 'rgba(34,195,214,.45)' }, radius: 10 };
const SEC_LOOK = { background: '#FFFFFF', color: MID, border: { width: 1, color: '#D6DCEB' }, radius: 10 };
const button = (label, href, { variant = 'primary', size = 'l', dark = false } = {}) => {
  const look = variant === 'primary' ? PRI_LOOK : dark ? GHOST_LOOK : SEC_LOOK;
  const b = w('button', { label, link: link(href) }, { options: { variant: variant === 'primary' ? 'primary' : 'outline', size }, style: { base: look } });
  return label === 'Start free' && variant === 'primary' ? startGlow(b) : b;
};
const priBtn = (label, href, size = 'l') => button(label, href, { size });
// Every Start free (Brandon, approved 15 Nov 2026, the bold effects mockup effect 5): Ambient effect > Glow pulse with an Aqua
// ring color, the Ultraviolet glow breathing every 2.6 s (Bold, Home's hero and closing band) or softer and slower (Subtle,
// everywhere else, and the header, which every page shares). NO magnetic lean: "it like jumps all around".
const startGlow = (wd, strength = 'subtle') => ({ ...wd, style: { ...wd.style, ambient: { name: 'glow', strength, color: AQUA } } });
const ghostBtn = (label, href, size = 'l') => button(label, href, { variant: 'outline', size, dark: true });
/** Buttons side by side (each its own Button widget, so each keeps its own look). */
const btnRow = (buttons, { center = false } = {}) => group(buttons, { dir: 'row', gap: 10, align: 'center', ...(center ? { justify: 'center' } : {}) });

/** A Container. `phone: true` stacks a row under each other on a phone (Lay out, per device). */
const group = (children, { dir = 'column', gap = 8, align, justify, wrap, style, phone } = {}) =>
  w('group', {}, { options: { direction: dir, gap, ...(align ? { align } : {}), ...(justify ? { justify } : {}), ...(wrap === false ? { wrap: false } : {}), ...(phone ? { 'direction@phone': 'column' } : {}) }, children, ...(style ? { style: { base: style } } : {}) });

/** A filled circle (an uploaded mark is drawn filled; the library's "dot" is a thin ring). */
const DOT = { name: 'dot-filled', svg: '<circle cx="12" cy="12" r="10"/>', viewBox: '0 0 24 24', paint: 'fill' };
const dot = (color, size = 12) => w('icon', { icon: DOT, label: '' }, { options: { size }, style: { base: { color } } });

/** A colored dot beside a name: the Icon box widget, icon on the left, its text line switched off. */
const dotName = (name, color, { size = 17, textColor = MID, iconSize = 12, base = {} } = {}) => w('icon-box', { icon: DOT, title: name, body: '<p>-</p>' }, {
  options: { layout: 'left', iconSize, vAlign: 'middle' },
  style: { base: { gap: 8, ...base }, parts: { icon: { color }, title: { color: textColor, fontSize: size, fontWeight: 800, letterSpacing: size > 14 ? 1 : 0.3 }, text: { hidden: true } } },
});
const pname = (name, color) => dotName(name, color);

const ul = (items, base = {}) => text(`<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>`, { color: BODY2, fontSize: 14, lineHeight: 1.5, ...base });

const soon = (words, dark = false) => text(`<p><strong>${words}</strong></p>`, {
  fontSize: 11, letterSpacing: 0.4, color: dark ? '#EAF0FF' : MID, background: dark ? 'rgba(255,255,255,.06)' : MIST,
  border: { width: 1, color: dark ? 'rgba(255,255,255,.35)' : ONDARK, style: 'dashed' }, radius: 999,
  padding: { top: 2, right: 9, bottom: 2, left: 9 }, alignSelf: 'start', widthMode: 'inline',
});

// No placeholder boxes on the site (Brandon, 15 Nov 2026: "Remove anything where there is a placeholder"). What is
// still needed is on knowledge-base/projects/PLAN_GETIDA_OPEN_PIECES_2026-11-15.md, never a stand-in on a page.

const chip = (name, color, dark) => dotName(name, color, {
  size: dark ? 13 : 12, textColor: dark ? '#FFFFFF' : MID, iconSize: 10,
  base: {
    widthMode: 'inline', gap: 6,
    ...(dark
      ? { background: 'rgba(255,255,255,.07)', border: { width: 1, color: 'rgba(255,255,255,.18)' }, radius: 999, padding: { top: 5, right: 12, bottom: 5, left: 12 } }
      : { background: '#FFFFFF', border: { width: 1, color: LINE }, radius: 999, padding: { top: 2, right: 9, bottom: 2, left: 9 } }),
  },
});

/* ── columns and sections ────────────────────────────────────────────────── */
const col = (widgets, extra = {}) => ({ id: id('c'), widgets, ...extra });
const cardStyle = (topColor, { radius = 16, p = 18 } = {}) => ({
  base: {
    background: '#FFFFFF', border: { width: 1, color: LINE }, radius, padding: pad(p), gap: 8,
    ...(topColor ? { boxShadow: { x: 0, y: 4, blur: 0, spread: 0, color: topColor, inset: true } } : {}),
  },
});
// AMBIENT EFFECT E4 (lift on hover) belongs on card() and glassCard().
// E4 ON (15 Nov 2026): Style > Hover: the card lifts 4 px (0.2 s); the top line stays.
const LIFT = { hover: { transform: { y: -4 } }, transition: 200 };
const card = (widgets, topColor, o) => col(widgets, { style: { ...cardStyle(topColor, o), ...LIFT } });
// Product cards (approved 15 Nov 2026, effect 10): Style > Hover > Spinning gradient border, the card's own color (its top
// line) with Ultraviolet, Aqua and Ice running around it while the pointer is over it; its shadow takes its color.
const SPIN = { hoverSpin: { colors: [UV, AQUA, ICE] } };
const prodCard = (widgets, topColor) => { const c = card(widgets, topColor); c.style = { ...c.style, ...SPIN }; return c; };
/** A card on a dark band (.dark .pcard): faint glass, a soft edge, the colored top line (AMBIENT EFFECT E9: its glow). */
const GLASS = { background: 'rgba(255,255,255,.04)', gradient: { from: 'rgba(255,255,255,.06)', to: 'rgba(255,255,255,.02)', angle: 180 }, border: { width: 1, color: 'rgba(160,170,255,.18)' } };
const glassCard = (widgets, topColor) => col(widgets, { style: { base: {
  ...GLASS, radius: 16, padding: pad(18), gap: 8,
  ...(topColor ? { boxShadow: { x: 0, y: 4, blur: 0, spread: 0, color: topColor, inset: true } } : {}),
}, ...LIFT } });
/** A card's name and line on a dark band: the name in white, the line in Ice. */
const glassHead = (name, line) => [
  heading(name, { level: 'h3', size: 17, weight: 800, spacing: 1, color: '#FFFFFF' }),
  text(`<p>${line}</p>`, { color: ICE, fontSize: 13 }),
];
const glassList = (items) => ul(items, { color: NAVTXT });

/**
 * The four brand pillars (v4 .pill): a numbered tile in an Aqua-to-UV glow, the name, the words. On a dark
 * band they are glass; on a light band, white cards.
 */
const pillar = (num, name, words, dark) => col([
  text(`<p><strong>${num}</strong></p>`, {
    width: 34, widthMode: 'custom', align: 'center', radius: 10, padding: { top: 6, right: 0, bottom: 6, left: 0 }, color: '#FFFFFF', fontSize: 15, fontFamily: 'heading',
    background: UV, gradient: { type: 'radial', kind: 'radial', from: 'rgba(34,195,214,.5)', to: 'rgba(139,61,255,.55)', at: { x: 30, y: 30 } },
    boxShadow: { x: 0, y: 0, blur: 18, spread: 0, color: 'rgba(139,61,255,.45)' },
  }),
  heading(name, { level: 'h3', size: 16, weight: 700, color: dark ? '#FFFFFF' : MID }),
  text(`<p>${words}</p>`, { color: dark ? NAVTXT : BODY2, fontSize: 14 }),
], { style: { base: dark
  ? { ...GLASS, border: { width: 1, color: 'rgba(160,170,255,.2)' }, radius: 16, padding: pad(18), gap: 6 }
  : { background: '#FFFFFF', border: { width: 1, color: LINE }, radius: 16, padding: pad(18), gap: 6 } } });

/** A small uppercase label in Ice on the dark IDA AI pricing band (.subh). */
const subh = (words) => text(`<p>${words}</p>`, { color: ICE, fontSize: 13, fontWeight: 700, letterSpacing: 1.6, textTransform: 'uppercase' });

/* ── Intelligent Analytics, our sister company, in IA's own look (v4) ───── */
const IA_FONT = IA_LOOK.font;
const iaBadge = () => text('<p>Our sister company</p>', {
  color: '#CFE6EE', fontSize: 11, fontWeight: 700, letterSpacing: 1.4, textTransform: 'uppercase', fontFamily: IA_FONT,
  border: { width: 1, color: 'rgba(207,230,238,.45)' }, radius: 999, padding: { top: 6, right: 10, bottom: 6, left: 10 }, widthMode: 'inline', alignSelf: 'start', lineHeight: 1,
});
const iaWordmark = () => group([
  iaFont(heading('Intelligent Analytics', { level: 'p', size: 21, weight: 800, color: '#FFFFFF', spacing: 0.2 })),
  text(`<p>Business consulting since ${IA_FOUNDED} &middot; Urbandale, Iowa</p>`, { color: '#A9CBD7', fontSize: 13, fontWeight: 600, fontFamily: IA_FONT }),
], { gap: 4 });
const iaFont = (wd) => { wd.style.base.fontFamily = IA_FONT; return wd; };
const iaTitle = (words) => iaFont(heading(words, { level: 'h3', size: 23, weight: 800, color: '#FFFFFF' }));
const iaWords = (words) => text(`<p>${words}</p>`, { color: '#D4E4EA', fontSize: 15, lineHeight: 1.6, fontFamily: IA_FONT, maxWidth: 620, maxWidthUnit: 'px' });
const iaButton = () => w('button', { label: 'Visit Intelligent Analytics', link: { href: IA_SITE, newTab: true }, icon: 'arrow-right' }, {
  options: { variant: 'primary', size: 'm', iconPosition: 'after', iconGap: 8, iconSize: 16 },
  style: { base: { background: IA_LOOK.orange, color: IA_LOOK.ink, border: { width: 1, color: IA_LOOK.orange }, radius: 10, fontFamily: IA_FONT, fontWeight: 700, fontSize: 15, padding: { top: 12, right: 20, bottom: 12, left: 20 }, widthMode: 'inline' } },
});
/** The block's panel (.ia): Core Blue to Ink from the top right, a faint orange glow at the bottom left. */
const IA_PANEL = {
  background: IA_LOOK.blue, gradient: { type: 'radial', kind: 'radial', from: '#14607B', via: IA_LOOK.blue, to: IA_LOOK.ink, at: { x: 100, y: 0 } },
  glows: [{ color: 'rgba(239,108,51,.16)', x: 4, y: 96, width: 300, fade: 70 }],
  radius: 18, padding: pad(30, 34),
};
/** The Sand band that holds the block (.iawrap). */
const iaBand = (label, panel) => ({
  id: id('s'), label,
  style: { base: { background: IA_LOOK.sand, padding: { top: 44, bottom: 44, left: 24, right: 24 } }, phone: { padding: { top: 32, bottom: 32, left: 16, right: 16 } } },
  columns: [col([panel])],
});
/** Home: who, why, and the button in one row (on a phone, under each other). */
const iaBlockHome = () => iaBand('Our sister company: Intelligent Analytics', group([
  { ...group([iaBadge(), iaWordmark()], { gap: 8 }), style: { base: { widthMode: 'inline' } } },
  group([iaTitle('Rather have experts set it up with you?'), iaWords('Intelligent Analytics is IDA AI\'s sister company, a business consulting firm. They set up IDA for their clients, run the plan with them, and build custom software when off-the-shelf won\'t do.')], { gap: 8 }),
  iaButton(),
], { dir: 'row', gap: 28, align: 'center', style: IA_PANEL, phone: true }));
/** About: the words and the button beside the two boxes, IDA AI the software and Intelligent Analytics the people. */
const iaBlockAbout = () => {
  const box = (name, words) => group([
    iaFont(heading(name, { level: 'p', size: 15, weight: 800, color: '#FFFFFF' })),
    text(`<p>${words}</p>`, { color: '#D4E4EA', fontSize: 14, fontFamily: IA_FONT }),
  ], { gap: 2, style: { border: { width: 1, color: 'rgba(255,255,255,.18)' }, radius: 12, padding: { top: 12, right: 14, bottom: 12, left: 14 } } });
  const split = group([
    box('IDA AI', 'The software: website, customers, jobs, books, reports and AI in one place.'),
    box('Intelligent Analytics', 'The people: business consulting, setup, and custom builds (FORGE).'),
  ], { dir: 'grid', gap: 12 });
  split.options.columns = 2;
  return iaBand('Our sister company: Intelligent Analytics', group([
    group([iaBadge(), iaWordmark(), iaTitle('Two companies. One team behind your business.'),
      iaWords('IDA AI makes the software. Intelligent Analytics, our sister company, is the consulting firm: hands-on help setting IDA up, a plan run with you, and custom software built for your business.'),
      iaButton()], { gap: 12 }),
    split,
  ], { dir: 'row', gap: 28, align: 'center', style: IA_PANEL, phone: true }));
};
/** The small Core Blue tag (.iachip) on the FORGE card and the ARGUS and FORGE note. */
const iaChip = (words) => w('button', { label: words, link: { href: IA_SITE, newTab: true }, icon: { name: 'ia-dot', svg: '<circle cx="12" cy="12" r="10"/>', viewBox: '0 0 24 24', paint: 'fill' } }, {
  options: { variant: 'primary', size: 'xs', iconPosition: 'before', iconGap: 8, iconSize: 7 },
  style: { base: { background: IA_LOOK.blue, color: '#FFFFFF', border: { width: 1, color: IA_LOOK.blue }, radius: 9, fontFamily: IA_FONT, fontWeight: 700, fontSize: 12.5, padding: { top: 6, right: 11, bottom: 6, left: 11 }, widthMode: 'inline', alignSelf: 'start' } },
});
const stepCard = (num, title, body) => col([
  ...(num ? [text(`<p><strong>${num}</strong></p>`, { color: UV, fontSize: 13, fontFamily: 'heading', fontWeight: 800 })] : []),
  heading(title, { level: 'h3', size: 15, weight: 700 }),
  text(`<p>${body}</p>`, { color: BODY2, fontSize: 14 }),
], { style: { base: { background: '#FFFFFF', border: { width: 1, color: LINE }, radius: 14, padding: pad(16), gap: 4 } } });

// The mockup's dark band (.dark): two radial glows, Ultraviolet top right and Aqua bottom left, over Midnight
// (Style > Background > Glows, gap G7, built 12 Nov 2026).
const DARK_BG = {
  background: MID,
  glows: [
    { color: 'rgba(139,61,255,.34)', x: 82, y: 18, width: 900, height: 460, fade: 62 },
    { color: 'rgba(34,195,214,.16)', x: 10, y: 95, width: 700, height: 400, fade: 60 },
  ],
};
// v4's deeper dark band (.dark.deep): Deep #0B1020 with an Aqua glow top left and a UV glow bottom right.
const DEEP_BG = {
  background: DEEP,
  glows: [
    { color: 'rgba(34,195,214,.14)', x: 15, y: 10, width: 800, height: 420, fade: 60 },
    { color: 'rgba(139,61,255,.28)', x: 90, y: 90, width: 900, height: 500, fade: 62 },
  ],
};
// The mockup's gradient words (.grad): Heading > Highlight these words (gap G5, built 12 Nov 2026). v4 runs
// the gradient Ice, Aqua, UV, Lilac; the Highlight takes three colors, so it is Ice, Aqua, UV.
// AMBIENT EFFECT E2 (the shimmer, 9 s) belongs on every highlight.
// hlLine own (Brandon 15 Nov 2026): the highlighted words ("The tools to grow it.") on a line of their own, one line on a computer.
const GRAD = { hlLook: 'gradient', hlFrom: ICE, hlVia: AQUA, hlTo: UV, hlAngle: 90, hlLine: 'own' };
// E2 ON (15 Nov 2026): Motion effects > Ambient effect = Shimmer, Bold: a glint sweeps through the highlighted words.
const highlight = (wd, words) => ({ ...wd, content: { ...wd.content, highlight: words }, options: { ...wd.options, ...GRAD }, style: { ...wd.style, ambient: { name: 'shimmer', strength: 'bold' } } });
// Approved 15 Nov 2026 (effect 3): Heading > Highlight > Words draw in: the gradient words drawn in once by a bright Ice edge.
const drawIn = (wd) => ({ ...wd, options: { ...wd.options, hlWipe: true } });
// Approved 15 Nov 2026 (effect 1): Ambient effect > Aurora, Ultraviolet, Aqua and Lilac, kept dim behind the words on the
// left. Bold on Home's hero; Subtle (dimmer, slower) on every other page's first band. It takes the band's place for
// Gradient drift (one Ambient effect a section), which it outshines.
const aurora = (s, strength = 'subtle') => { s.style.ambient = { name: 'aurora', strength, colors: [UV, AQUA, LILAC] }; return s; };

/**
 * A band: dark (Midnight, flipped scheme), deep (the darker Midnight of v4), mist, or plain white.
 * AMBIENT EFFECT E1 (the drifting grid) belongs on every dark and deep band.
 */
const band = (label, columns, { tone = 'white', anchor, perRow, perRowPhone, padY = 44, width, align, center } = {}) => ({
  id: id('s'), label, ...(anchor ? { anchor } : {}), ...(width ? { width } : {}),
  ...(perRow ? { perRow } : {}), ...(perRowPhone ? { perRowPhone } : {}),
  ...(tone === 'dark' || tone === 'deep' ? { invert: true } : {}),
  style: {
    base: {
      padding: { top: padY, bottom: padY, left: 24, right: 24 },
      ...(tone === 'dark' ? DARK_BG : tone === 'deep' ? DEEP_BG : tone === 'mist' ? { background: MIST } : { background: '#FFFFFF' }),
      ...(align ? { alignItems: align } : {}), ...(center ? { align: 'center' } : {}),
    },
    phone: { padding: { top: Math.round(padY * 0.8), bottom: Math.round(padY * 0.8), left: 16, right: 16 } },
    // E1 ON (15 Nov 2026): Ambient effect = Gradient drift, Bold, on every dark and deep band (the light moves slowly).
    ...(tone === 'dark' || tone === 'deep' ? { ambient: { name: 'drift', strength: 'bold' } } : {}),
  },
  columns,
});

/** A title block (kicker, heading, lead) over a row of cards: two sections, as the builder stacks them. */
const titleBand = (label, { kicker: k, title, lead: l, tone = 'white', anchor, padBottom = 12, level = 'h2', hl } = {}) => {
  const dark = tone === 'dark' || tone === 'deep';
  const h = heading(title, { level, size: 28, color: dark ? '#FFFFFF' : MID, phone: { fontSize: 22 } });
  const s = band(label, [col([
    ...(k ? [kicker(k, dark)] : []),
    hl ? highlight(h, hl) : h,
    ...(l ? [lead(l, dark)] : []),
  ], { style: { base: { gap: 14 } } })], { tone, anchor });
  s.style.base.padding.bottom = padBottom;
  return s;
};
const cardsBand = (label, columns, { tone = 'white', perRow = 3, perRowPhone = 1, padTop = 8, extra = [] } = {}) => {
  // Every card in a row the same height (Brandon 15 Nov 2026: "Everything in a section should be the same size
  // for cards"); a Website Studio section lines its columns up at the top unless it is set to Stretch.
  const s = band(label, columns, { tone, perRow, perRowPhone, align: 'stretch' });
  s.style.base.padding.top = padTop;
  s.style.base.gap = 14;
  return extra.length ? [s, ...extra] : [s];
};
const trailing = (label, widgets, tone = 'white') => {
  const s = band(label, [col(widgets, { style: { base: { gap: 14 } } })], { tone });
  s.style.base.padding.top = 8;
  return s;
};

/** A page's dark title band; `hl` = the words drawn in the gradient (v4). `extra` = widgets under the lead. */
const pageHeaderBand = (k, title, l, { hl, extra = [] } = {}) => {
  const h = heading(title, { level: 'h1', size: 34, color: '#FFFFFF', phone: { fontSize: 26 } });
  return aurora(band('Page title', [col([
    kicker(k, true),
    hl ? drawIn(highlight(h, hl)) : h,
    lead(l, true),
    ...extra,
  ], { style: { base: { gap: 14 } } })], { tone: 'dark' }));
};

/**
 * The closing band. Every Start free band carries the IDA AI HD logo, centered above its heading (Brandon,
 * 15 Nov 2026: "where we have these types of CTA where it's start free we should put the IDA AI logo at the top
 * for branding"): the hologram nodes with a clear background (images.mjs CTA_FILE), 112 px.
 */
let IMAGES = null;
const ctaLogo = () => (IMAGES?.cta ? [w('image', { image: IMAGES.cta }, { label: 'IDA AI logo', style: { base: { maxWidth: 112, alignSelf: 'center', margin: { top: 0, right: 0, bottom: -4, left: 0 } }, phone: { maxWidth: 88 } } })] : []);
const ctaBand = (title, words, label = 'Start free', href = START, glow = 'subtle') => band('Start free', [col([
  ...(label === 'Start free' ? ctaLogo() : []),
  heading(title, { level: 'h2', size: 32, color: '#FFFFFF', align: 'center', phone: { fontSize: 24 } }),
  ...(words ? [lead(words, true, { align: 'center' })] : []),
  (label === 'Start free' ? (b) => startGlow(b, glow) : (b) => b)({ ...priBtn(label, href), style: { base: { ...PRI_LOOK, alignSelf: 'center' } } }),
], { style: { base: { gap: 14, alignItems: 'center', align: 'center' } } })], { tone: 'dark', center: true, padY: 52 });

/* ── the demo videos ─────────────────────────────────────────────────────── */
// Website Studio's Video widget, Source: Self hosted (Portal src/design/widgets/basic.ts, 15 Nov 2026):
// the site's own .mp4 under /videos/<series>/<file>, its poster picture and its captions file (videos.mjs
// videoFiles). Before it plays only its poster and the start of the file load. Each video is a card: the video over its name.
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const episodeName = (s, e, i) => `${e.seriesTitle || s.title} ${Number(e.file.slice(0, 2)) || i + 1}: ${e.title}`;
const videoCard = (s, e, i, name = episodeName(s, e, i)) => {
  const f = videoFiles([s]).find((x) => x.file === e.file);
  return w('group', {}, {
    label: name,
    options: { direction: 'column', gap: 8 },
    children: [
      // No captions track (Brandon 15 Nov 2026: "they have like the normal caption then they have some huge other
      // caption"): the episodes have their captions burned into the picture, so a second, switched-on track
      // doubled them. The .vtt files stay beside the videos for when a video without burned-in words is added.
      // Preload: Its length (15 Nov 2026, Brandon: "can we preload them so they aren't black screen"): the poster
      // shows the title card, and the player reads only the start of the file (its length), never the video.
      w('video', { source: 'self', file: f.mp4, poster: { src: f.poster, alt: `${name}: video` }, title: name, preload: 'metadata' }, { style: { base: { radius: 10 } } }),
      text(`<p>${esc(name)}</p>`, { color: INK, fontSize: 14, padding: { top: 0, right: 4, bottom: 2, left: 4 } }),
    ],
    style: { base: { background: '#FFFFFF', border: { width: 1, color: LINE }, radius: 14, padding: pad(8) } },
  });
};
/** Cards in a grid: three across, two on a tablet, one column on a phone (the Container's grid). */
const videoGrid = (cards, label) => w('group', {}, { label, options: { direction: 'grid', columns: 3, 'columns@tablet': 2, gap: 14 }, children: cards });
/** Home: the first video of each series. */
const firstVideos = () => videoGrid(VIDEO_SERIES.map((s) => videoCard(s, s.episodes[0], 0)), 'Demo videos (the first of each series)');
/** How-to: each series with its heading and blurb, then every one of its videos. */
// Each series has its own Menu anchor (/how-to/#website-seo ...), so a product page's "Every video" lands on its series.
// 17 Nov 2026: plus Custom software (FORGE, HESTIA) after the six (videos.mjs ALL_SERIES); Home keeps the six.
const everyVideo = () => ALL_SERIES.map((s) => group([
  w('anchor', { name: s.key }, {}),
  heading(s.title, { level: 'h3', size: 17, weight: 700 }),
  text(`<p>${esc(s.blurb)}</p>`, { color: SLATE, fontSize: 14 }),
  videoGrid(s.episodes.map((e, i) => videoCard(s, e, i)), `${s.title}: videos`),
], { gap: 6 }));

/* ── the site's header and footer ───────────────────────────────────────── */
const NAV = [['Home', '/'], ['Products', '/products/'], ['Pricing', '/pricing/'], ['For agencies', '/agencies/'], ['How-to library', '/how-to/'], ['Blog', '/how-to/#blog'], ['About', '/about/']];

function header(img) {
  return [{
    // On a phone: one row, the mark beside "IDA AI", the menu button, Start free (gap G15, built 12 Nov 2026).
    // v4 .nav: Deep to Midnight, top to bottom. AMBIENT EFFECT E6 (the Aqua-to-UV hairline along its bottom)
    // belongs here: a section border is one color, so the line waits for the effects build.
    id: 'site-header', tag: 'header', width: 'full', label: 'Header', invert: true, phoneLayout: 'fit',
    style: { base: { background: MID, gradient: { from: DEEP, to: MID, angle: 180 }, padding: { top: 12, bottom: 12, left: 24, right: 24 }, alignItems: 'center' }, phone: { padding: { top: 10, bottom: 10, left: 16, right: 16 } } },
    columns: [
      col([
        // The 264 px HD logo (v4), with its soft Aqua edge and UV glow (.mark).
        w('site-logo', { image: img.mark, link: link('/') }, { options: { height: 32 }, style: { base: { radius: 9, boxShadow: { x: 0, y: 0, blur: 16, spread: 0, color: 'rgba(139,61,255,.45)' } } } }),
        w('heading', { text: 'IDA AI', link: link('/') }, { options: { level: 'p' }, style: { base: { color: '#FFFFFF', fontSize: 18, fontWeight: 700, letterSpacing: 2.9, fontFamily: 'heading', margin: pad(0) } } }),
      ], { span: 2, flex: { direction: 'row', align: 'center', gap: 8, wrap: false } }),
      // Products opens a list of the six product pages, then All products (Menu > Opens: A list of links, "Under it");
      // with the product pages off, Products is one link (as before).
      col([w('nav-menu', { items: NAV.map(([label, href]) => ({ label, link: link(href), ...(label === 'Products' && PRODUCT_PAGES_ON ? { opens: 'list', children: [...PRODUCT_PAGES.map((p) => ({ label: p.k, link: link(pathOf(p)) })), { label: 'All products', link: link('/products/') }] } : {}) })), label: 'Main' }, {
        options: { align: 'center', pointer: 'underline', breakpoint: 'tablet' },
        style: { base: {}, parts: { links: { color: NAVTXT, fontSize: 14 }, linksHover: { color: '#FFFFFF' }, linkCurrent: { color: '#FFFFFF' }, pointer: { background: AQUA }, toggle: { color: '#FFFFFF' } } },
      })], { span: 7 }),
      col([
        // Hidden on a phone (no room), and a row of the phone menu there (Also show it in the phone menu, G15).
        w('button', { label: 'Log in', link: link(`${PORTAL}/`) }, { options: { variant: 'ghost', size: 's', phoneMenu: true }, style: { base: { color: NAVTXT, background: 'transparent', border: { width: 0, color: 'transparent' } }, hideOn: { phone: true } } }),
        // The header is every page's, so its Start free glows Subtle (Home's bold ones are its hero and closing band).
        startGlow(w('button', { label: 'Start free', link: link(START) }, { options: { variant: 'primary', size: 's' }, style: { base: { ...PRI_LOOK } } })),
      ], { span: 3, flex: { direction: 'row', justify: 'end', align: 'center', gap: 14, wrap: false } }),
    ],
  }];
}

const footLinks = (title, rows, extra = []) => col([
  text(`<p><strong>${title}</strong></p>`, { color: '#FFFFFF', fontSize: 11, letterSpacing: 1.1, textTransform: 'uppercase' }),
  text(`<p>${rows.map(([words, href, small, all]) => `<a href="${href}">${all ? `<strong>${words}</strong>` : words}</a>${small ? ` <small>${small}</small>` : ''}`).join('<br>')}</p>`, { color: ONDARK, fontSize: 13, lineHeight: 2 }),
  ...extra,
], { style: { base: { gap: 6 } } });

function footer(img) {
  return [
    {
      id: 'site-footer', tag: 'footer', width: 'contained', label: 'Footer', invert: true, perRow: 1,
      style: { base: { background: INK, padding: { top: 36, bottom: 10, left: 24, right: 24 }, gap: 18 }, phone: { padding: { top: 28, bottom: 8, left: 16, right: 16 } } },
      columns: [
        // AMBIENT EFFECT E6 (the UV-to-Aqua hairline along the footer's top) belongs here.
        col([
          w('site-logo', { image: img.mark, link: link('/') }, { options: { height: 28 }, style: { base: { radius: 8 } } }),
          w('heading', { text: 'IDA AI', link: link('/') }, { options: { level: 'p' }, style: { base: { color: '#FFFFFF', fontSize: 15, fontWeight: 700, letterSpacing: 2.4, fontFamily: 'heading', margin: pad(0) } } }),
        ], { span: 12, flex: { direction: 'row', align: 'center', gap: 8, wrap: false } }),
        col([heading('The tools to run your business, and the tools to grow it.', { level: 'p', size: 16, weight: 700, color: '#FFFFFF' })], { span: 12 }),
      ],
    },
    {
      id: 'site-footer-links', tag: 'footer', width: 'contained', label: 'Footer links', invert: true, perRow: 5, perRowPhone: 2,
      style: { base: { background: INK, padding: { top: 12, bottom: 18, left: 24, right: 24 }, gap: 18 }, phone: { padding: { top: 8, bottom: 14, left: 16, right: 16 } } },
      columns: [
        // Social links join this column once the accounts exist (PLAN_GETIDA_OPEN_PIECES_2026-11-15).
        footLinks('Connect', [['Log in', `${PORTAL}/`], ['Start free', START], ['Ask IDA', '/#ask-ida']]),
        // Each product opens its own page when the product pages are on, else the Products page (as before).
        footLinks('Products', [['ARION', 'Digital presence'], ['SPARK', 'CRM and marketing'], ['OLIVER', 'Jobs and payments'], ['STELLA', 'Books'], ['ARGUS', 'Automations'], ['FORGE', 'Custom software']].map(([k, small]) => [k, PRODUCT_PAGES_ON ? `/products/${k.toLowerCase()}/` : '/products/', small]).concat([['View all products &rarr;', '/products/', null, 1]])),
        footLinks('Features', [['Website Studio', '/pricing/#arion'], ['Social media', '/pricing/#arion'], ['SEO tools', '/pricing/#seo'], ['CRM', '/pricing/#spark'], ['Email and text campaigns', '/pricing/#spark'], ['Quotes and proposals', '/pricing/#oliver'], ['Invoices and payments', '/pricing/#oliver'], ['Booking pages', '/pricing/#oliver'], ['Customer portal', '/pricing/#oliver'], ['IDA Shop', '/pricing/#arion'], ['Bank sync and reports', '/pricing/#stella']]),
        footLinks('For agencies', [['Resell IDA', '/agencies/'], ['White label', '/agencies/'], ['Become a partner', '/agencies/#partner'], ['See the agency program &rarr;', '/agencies/', null, 1]]),
        footLinks('Company', [['Pricing', '/pricing/'], ['How-to library', '/how-to/'], ['Blog', '/how-to/#blog'], ['About', '/about/'], ['Contact', '/about/#contact'], ['Intelligent Analytics', IA_SITE, 'Our sister company'], ['Terms of Service', '/terms/'], ['Privacy Policy', '/privacy/']]),
      ],
    },
    {
      id: 'site-footer-legal', tag: 'footer', width: 'contained', label: 'Footer legal line', invert: true,
      style: { base: { background: INK, padding: { top: 14, bottom: 22, left: 24, right: 24 }, border: { width: 0, color: INK } }, phone: { padding: { top: 12, bottom: 18, left: 16, right: 16 } } },
      columns: [
        // v4: the sister company in plain words here, the way the Intelligent Analytics footer mentions IDA AI
        // (the Company column above links to it).
        // Intelligent Analytics was founded in 2017: said here, so "2026" reads as IDA AI's copyright only.
        col([text(`<p>&copy; 2026 IDA AI &middot; Sister company of Intelligent Analytics, founded ${IA_FOUNDED}</p>`, { color: ONDARK, fontSize: 13 })], { span: 8 }),
        // Bottom room for the Ask IDA bubble (fixed, bottom right, about 56 px plus its 16 px margin): at the
        // end of the page "Terms · Privacy" sits above it, not under it (found 11 Nov 2026). A margin on
        // the last widget, because the published site ignores a header or footer SECTION's own padding
        // (footer.ds-s wins over the section's style; defect logged 11 Nov 2026).
        col([text('<p><a href="/terms/">Terms</a> &middot; <a href="/privacy/">Privacy</a></p>', { color: ONDARK, fontSize: 13, align: 'right', margin: { top: 0, right: 0, bottom: 72, left: 0 } }, { phone: { align: 'left' } })], { span: 4 }),
      ],
    },
  ];
}

/* ── pages ───────────────────────────────────────────────────────────────── */
const page = (pid, title, slug, sections, { description, noindex, seoTitle } = {}) => ({
  schema: 'ia-design', version: 1, mode: 'website', id: pid, title,
  meta: { title: seoTitle || (title === 'Home' ? 'IDA AI: your business, run with AI' : `${title} | IDA AI`), ...(slug !== null ? { slug } : {}), ...(description ? { description } : {}), ...(noindex ? { noindex: true } : {}) },
  theme: THEME,
  sections,
});

/** The six products, two rows of three (Brandon, 15 Nov 2026: "two rows of 3 columns so there isn't a bunch of white space"). */
export const PLATFORM_KEYS = ['ARION', 'SPARK', 'OLIVER', 'STELLA', 'ARGUS', 'FORGE'];
const PLATFORMS_PER_ROW = 3;
/** The product chips in two rows of three (Ask IDA band), on every screen. */
const chipGrid = (dark) => w('group', {}, {
  label: 'Products, two rows of three',
  options: { direction: 'grid', columns: PLATFORMS_PER_ROW, 'columns@tablet': PLATFORMS_PER_ROW, 'columns@phone': PLATFORMS_PER_ROW, gap: 8 },
  children: PLATFORM_KEYS.map((k) => chip(k, P[k], dark)),
});

/** v4 hero proof chips (.proof): a glowing Aqua dot beside a few words. */
const proofChip = (words) => {
  const c = dotName(words, AQUA, {
    size: 12.5, textColor: '#DDE5FF', iconSize: 7,
    base: { widthMode: 'inline', gap: 7, background: 'rgba(255,255,255,.05)', border: { width: 1, color: 'rgba(34,195,214,.32)' }, radius: 999, padding: { top: 5, right: 12, bottom: 5, left: 12 } },
  });
  c.style.parts.title = { ...c.style.parts.title, fontWeight: 600, letterSpacing: 0 };
  return c;
};

/** The IDA logo's six lines (the approved mockup's 900 px picture: start, end, light color, how early it starts), in %. */
const SIG = [[450, 192, 450, 327, '#4FC3F7', 0], [656, 293, 537, 369, '#FF5A2E', 0.25], [656, 559, 537, 482, '#FFC21A', 0.1], [450, 653, 450, 526, '#FF3FA4', 0.3], [244, 558, 364, 482, '#25E39A', 0.15], [244, 292, 364, 369, '#C6F21A', 0.05]];
const pc = (v) => Math.round((v / 9) * 1000) / 1000;
export const SIGNALS = SIG.map(([x0, y0, x1, y1, color, delay]) => ({ x0: pc(x0), y0: pc(y0), x1: pc(x1), y1: pc(y1), color, ...(delay ? { delay } : {}) }));
const wordByWord = (wd) => ({ ...wd, style: { ...wd.style, animation: { name: 'words', trigger: 'load', duration: 600 } } });
/** The Ask IDA example (approved 15 Nov 2026, effect 4): the mockup's question, answer, Used line and buttons; a sample, and it says so. */
const askExample = (img) => w('ask-example', {
  title: 'Ask IDA', ...(img.orb ? { icon: img.orb } : {}), level: 'IDA Basic', sample: 'Sample business',
  question: 'Who owes me money?', answer: 'Three customers owe you $4,180. The oldest is Billy Joe, 34 days late. Want me to send him a reminder?',
  used: [{ words: 'Invoices \u203A Unpaid' }, { words: 'Customers \u203A Billy Joe' }], buttons: [{ label: 'Allow once' }, { label: 'Change something' }, { label: 'No' }],
}, {
  label: 'Ask IDA example',
  options: { loop: true, pause: 6.5 },
  style: {
    base: { background: 'rgba(255,255,255,.97)', color: INK, radius: 16, padding: pad(12), border: { width: 1, color: 'rgba(139,61,255,.45)' }, boxShadow: { x: 0, y: 18, blur: 50, spread: 0, color: 'rgba(139,61,255,.35)' }, maxWidth: 440, alignSelf: 'center' },
    parts: {
      header: { color: MID },
      level: { background: 'rgba(139,61,255,.1)', border: { width: 1, color: 'rgba(139,61,255,.35)' }, color: '#5B21B6' },
      sample: { background: '#FFFFFF', border: { width: 1, color: LINE, style: 'dashed' }, color: SLATE },
      question: { background: UV, color: '#FFFFFF' },
      answer: { background: MIST, color: INK },
      used: { color: SLATE },
      button: { background: '#FFFFFF', border: { width: 1, color: '#C3CADB' }, color: MID },
      first: { background: UV, border: { width: 1, color: UV }, color: '#FFFFFF' },
    },
  },
});

function home(img) {
  const hero = band('Hero', [
    col([
      kicker('IDA AI &middot; Intelligence, Data &amp; Agents', true),
      // Approved 15 Nov 2026 (effect 3): Entrance effect > Word by word, once when the page opens, then the gradient words draw in.
      wordByWord(drawIn(highlight(heading('The tools to run your business. The tools to grow it.', { level: 'h1', size: 54, color: '#FFFFFF', weight: 800, spacing: -1.2, phone: { fontSize: 34 } }), 'The tools to grow it.'))),
      lead('Website, customers, jobs, invoices, books and reports in one place, with AI built into every plan, Free included. IDA works like a sharp colleague: it reads your numbers, tells you where each answer came from, and asks before anything goes out.', true, { fontSize: 17 }),
      group(['Your data stays yours', 'Answers show their source', 'Asks before it acts'].map(proofChip), { dir: 'row', gap: 8, align: 'center' }),
      btnRow([startGlow(priBtn('Start free', START), 'bold'), ghostBtn('See how it works', '/#how-it-works')]),
      text('<p>Every Free plan is $0 a month and comes with IDA Basic. Start with one product, add the rest any time.</p>', { color: '#94A0BD', fontSize: 13 }),
    ], { span: 6, style: { base: { gap: 18 } } }),
    // The HD hologram logo, large, its background clear so it floats on Midnight (v4). A soft UV and Aqua
    // halo sits behind it (.holo::before). AMBIENT EFFECT E3 belongs here: the logo floats (7 s) and the
    // halo pulses (5.5 s).
    // E3 ON (15 Nov 2026): the logo floats (Ambient effect = Float, Bold, 7 s). The halo pulse is NOT the Glow pulse
    // effect: that pulses a box shadow, which drew a rectangle around the column (clicked on dev 15 Nov).
    // Approved 15 Nov 2026 (effect 2): Image > Signal paths: lights travel the logo's six lines into its core, which flares
    // and sends a ring (the mockup's coordinates on its 900 px picture, in %). Effect 4: the Ask IDA example under it.
    col([
      w('image', { image: img.hero, signals: SIGNALS }, { options: { sigX: 50, sigY: 47.222, sigFlare: ICE, sigGlow: UV }, style: { base: { maxWidth: 500, alignSelf: 'center' }, phone: { maxWidth: 300 }, ambient: { name: 'float', strength: 'bold' } } }),
      askExample(img),
    ], { span: 6, style: { base: {
      alignItems: 'center', gap: 16,
      // The halo fades out inside its box (radius x fade < half the box), so no square edge shows on Midnight.
      glows: [{ color: 'rgba(139,61,255,.5)', x: 50, y: 50, width: 320, fade: 70 }, { color: 'rgba(34,195,214,.16)', x: 50, y: 50, width: 350, fade: 70 }],
    } } }),
  ], { tone: 'dark', align: 'center', padY: 48 });
  hero.style.base.padding.bottom = 56;
  aurora(hero, 'bold');

  // The three AI models (15 Nov 2026 decisions): Basic reads and answers; Advanced writes and runs agents you
  // schedule; Ultra (coming soon) adds deep analysis on the most capable models and comes to you.
  const aiCards = [
    glassCard([...glassHead('IDA Basic', 'On every plan, Free included'), glassList(['Reads your data and your content', 'Answers like "What did I invoice this month?"', 'Basic insights: "Why are my Q3 numbers down?"', '"Is this on brand?" checks on your own writing (soon)', 'Answers when you ask, on IDA\'s own <a href="/#intelligence-layer">Intelligence Layer</a>'])], AQUA),
    glassCard([...glassHead('IDA Advanced', 'Included on Pro, or from $29 a month'), glassList(['Everything in Basic', 'Writes your posts, emails, pages and proposals', 'Agents you schedule: "Every month, write me 12 blog posts."', 'Agents suggest what to change, and wait for your OK'])], UV),
    glassCard([...glassHead('IDA Ultra', 'Included on Business'), glassList(['Everything in Advanced', 'Deep analysis on the most capable AI models', 'Comes to you with what to fix and what to try next', 'Your full AI consultant: a deep review every month, or every two weeks or weekly if you choose', 'Acts on its own only if you say so, inside hard limits it can never cross']), ...(ULTRA_LIVE ? [] : [soon('Coming soon', true)])], LILAC),
  ];

  const prodCards = [
    ['ARION', 'Get found', ['Website built and hosted for you', 'Social posts, SEO and your Google profile', 'Review replies in your voice']],
    ['SPARK', 'Win customers', ['Your customer list and pipeline', 'Email and text campaigns', 'Journeys that follow up for you']],
    ['OLIVER', 'Do the work, get paid', ['Quotes and proposals', 'Jobs and scheduling', 'Invoices, payments and booking']],
    ['STELLA', 'Know your numbers', ['Bank feeds and an expense inbox', 'Books that stay in order', 'Reports and month close']],
    ['ARGUS', 'Never drop the ball', ['Workflows that run the routine', 'Webhooks that connect your other systems', 'You decide what it may do']],
    ['FORGE', 'Built for you', ['HESTIA for Nonprofits', 'Custom Data Solutions', 'IDA Visual Analytics (coming soon)']],
  ].map(([k, s, items]) => prodCard([pname(k, P[k]), text(`<p>${s}</p>`, { color: SLATE, fontSize: 13 }), ul(items), ...(PRODUCT_PAGES_ON ? [seeLink(k)] : [])], P[k]));

  const levelChip = text('<p><strong>IDA Advanced</strong></p>', { fontSize: 12, color: '#5B21B6', background: 'rgba(139,61,255,.1)', border: { width: 1, color: 'rgba(139,61,255,.35)' }, radius: 999, padding: { top: 2, right: 9, bottom: 2, left: 9 }, widthMode: 'inline' });
  const usedLine = text('<p><strong>Used:</strong> Customers &rsaquo; Billy Joe &middot; Services &rsaquo; Snow removal, Sidewalk salting</p>', {
    color: SLATE, fontSize: 12, padding: { top: 7, right: 0, bottom: 0, left: 0 },
    boxShadow: { x: 0, y: 1, blur: 0, spread: 0, color: '#C3CADB', inset: true },
  });
  const ask = band('Ask IDA', [
    col([
      kicker('Ask IDA', true),
      heading('Ask once. IDA knows who to call.', { level: 'h2', size: 30, color: '#FFFFFF', phone: { fontSize: 22 } }),
      lead('Say what you need in plain words. IDA sends the work to the right product, tells you what it used, and waits for your OK before anything goes out.', true),
      chipGrid(true),
    ], { span: 6, style: { base: { gap: 12 } } }),
    col([group([
      text('<p>Make a proposal for Billy Joe for snow removal, and add sidewalk salting.</p>', { background: UV, color: '#FFFFFF', radius: 14, padding: { top: 9, right: 12, bottom: 9, left: 12 }, alignSelf: 'end', maxWidth: 88, maxWidthUnit: '%', fontSize: 14 }),
      group([
        group([text('<p>IDA sent this to</p>', { color: SLATE, fontSize: 12 }), chip('OLIVER', P.OLIVER, false), levelChip], { dir: 'row', gap: 6, align: 'center' }),
        text('<p>Found Billy Joe in your customers. I drafted a proposal for snow removal plus sidewalk salting, priced from your services. Want me to send it?</p>', { color: INK, fontSize: 14 }),
        // "Shows its work" (v4): what the answer used.
        usedLine,
        w('buttons', { items: [['Allow once', 'primary'], ['Always allow', 'outline'], ['Change something', 'outline'], ['No', 'outline']].map(([label, variant]) => ({ label, link: link('#ask-ida'), variant })) }, { options: { size: 'xs', gap: 6 } }),
      ], { gap: 8, style: { background: MIST, radius: 14, padding: { top: 10, right: 12, bottom: 10, left: 12 } } }),
    ], { gap: 10, style: { background: '#FFFFFF', radius: 16, padding: pad(16), boxShadow: { x: 0, y: 18, blur: 60, spread: 0, color: 'rgba(139,61,255,.3)' } } })], { span: 6 }),
  ], { tone: 'dark', anchor: 'ask-ida', align: 'center' });
  ask.style.base.gap = 22;

  // Why owners trust it (v4): the four brand pillars replace "You stay in charge", then the honest line. The
  // customer stories box (a placeholder) and its stand-alone Coming soon chip are gone (Brandon, 15 Nov 2026); real
  // quotes are on the open-pieces plan.
  const trustEnd = trailing('Honest line', [
    text('<p>Honest about what is live: if a feature isn\'t ready, this site says so.</p>', { color: NAVTXT, fontSize: 14 }),
  ], 'deep');

  // What an Intelligence Layer is (Brandon, 15 Nov 2026: "we should describe what an Intelligence Layer is. We mention
  // it a few times and we should explain it"), right under the AI models, where the words are first used. From the
  // product: each product has its own Intelligence Layer (IL), IDA's own AI, built in house; IDA Basic runs on it
  // alone, on every plan; Advanced and Ultra add the most capable outside models (memory project_ida_ai_brand_strategy).
  const ilCards = [
    glassCard([...glassHead('One expert per job', 'Built into every product'), text('<p>ARION\'s knows your website and how you are found. SPARK\'s knows your customers and campaigns. OLIVER\'s knows your jobs and invoices, STELLA\'s your books, ARGUS\'s your workflows.</p>', { color: NAVTXT, fontSize: 14 })], AQUA),
    glassCard([...glassHead('Works from your data', 'Answers with their source'), text('<p>It reads your own records: invoices, bookings, customers, posts and numbers. Every answer says where it came from, and if the data isn\'t there, IDA says so instead of guessing.</p>', { color: NAVTXT, fontSize: 14 })], UV),
    glassCard([...glassHead('Ours, on every plan', 'Free included'), text('<p>IDA AI builds and runs its Intelligence Layers itself, so IDA Basic answers on every plan. IDA Advanced and IDA Ultra add the most capable AI models on top, for writing and deep analysis.</p>', { color: NAVTXT, fontSize: 14 })], LILAC),
  ];

  return page('home', 'Home', null, [
    hero,
    titleBand('AI on every plan', { kicker: 'AI on every plan', title: 'Three AI models. Every plan starts with one.', lead: 'IDA is the AI inside every product. IDA Basic comes with every plan. Step up to IDA Advanced when you want it to write and work on a schedule, and to IDA Ultra when you want an AI consultant that brings you the next move.', tone: 'deep' }),
    ...cardsBand('IDA AI models', aiCards, { tone: 'deep', padTop: 8, extra: [trailing('See IDA AI pricing', [ghostBtn('See IDA AI pricing', '/pricing/#ida-pricing', 'm')], 'deep')] }),
    titleBand('What is an Intelligence Layer', { kicker: 'What is an Intelligence Layer?', title: 'Every product has its own Intelligence Layer.', lead: 'An Intelligence Layer is IDA\'s own AI for one part of your business. Each one knows its job inside out, and together they cover the whole business, so when you ask IDA anything, the right one answers.', tone: 'dark', anchor: 'intelligence-layer' }),
    ...cardsBand('Intelligence Layer cards', ilCards, { tone: 'dark', padTop: 8 }),
    titleBand('Six products', { kicker: 'One place, six products', title: 'Everything your business runs on. One login.' }),
    ...cardsBand('Product cards', prodCards, { perRow: PLATFORMS_PER_ROW }),
    ask,
    titleBand('Four steps', { kicker: 'Start today', title: 'Up and running in four steps', tone: 'mist', anchor: 'how-it-works' }),
    ...cardsBand('Steps', [
      stepCard('01', 'Pick your products', 'Start with one, add the rest any time.'),
      stepCard('02', 'Finish setup in minutes', 'Your business, your brand, your website.'),
      stepCard('03', 'Ask IDA', '"Write this month\'s posts." "Who owes me money?"'),
      stepCard('04', 'Watch the how-to', 'Every screen has a guide and a video.'),
    ], { tone: 'mist', perRow: 4, perRowPhone: 1 }),
    // The demo videos (built 15 Nov 2026 after v3; v4 does not draw them, and they stay).
    // 17 Nov 2026: no "made up for the demo" line (Brandon 17 Nov: "We don't need to include lines about this isn't a real company").
    titleBand('Watch IDA work', { kicker: 'Watch IDA work', title: 'A couple of minutes each. See IDA run a business.', lead: 'Short videos, one series per job.', tone: 'mist', anchor: 'videos' }),
    trailing('Videos', [firstVideos(), text('<p><a href="/how-to/#videos">See every video &rarr;</a></p>', { color: UV, fontSize: 14 })], 'mist'),
    titleBand('Trust', { kicker: 'Why owners trust it', title: 'Bold about the work. Careful with your business.', tone: 'deep' }),
    ...cardsBand('Pillars', [
      pillar('1', 'In your control', 'Your data stays yours. IDA asks before it sends, posts or charges anything, unless you tell it otherwise, and never past the hard limits you set.', true),
      pillar('2', 'Shows its work', 'Every answer says where it came from: your invoices, your bookings, your customers. If IDA doesn\'t know, it says so instead of guessing.', true),
      pillar('3', 'One place', 'Website, customers, jobs, books, reports and AI together. One login and one customer list, so nothing is typed twice.', true),
      pillar('4', 'A helpful colleague', 'IDA talks like a sharp coworker: plain words, a straight answer, and the next step. No jargon, no hype.', true),
    ], { tone: 'deep', perRow: 4, perRowPhone: 1, extra: [trustEnd] }),
    iaBlockHome(),
    ctaBand('Start free today.', '$0 a month on every product\'s Free plan, with IDA Basic included. Upgrade only when you need more.', 'Start free', START, 'bold'),
  ], { seoTitle: 'IDA AI: the tools to run your business and grow it', description: 'Website, customers, jobs, invoices, books and reports in one place, with AI on every plan. IDA shows its sources and asks before it acts. Start free.' });
}

/** A product card's "See ARION" link: the product's own page (SCOPE_GETIDA_PRODUCT_PAGES_2026-11-15, question 2). */
const seeLink = (k, label = `See ${k}`) => w('button', { label, link: link(`/products/${k.toLowerCase()}/`) }, { options: { variant: 'ghost', size: 's' }, style: { base: { color: UV, padding: pad(0), margin: { top: 'auto' } } } });

function products() {
  const cards = [
    ['ARION', 'Your website and your whole digital presence', ['Website Studio: your site built and hosted for you', 'Social media: plan, schedule and post', 'SEO tools, rankings and site health', 'Google Business Profile and reviews in one place', 'Creative Studio for designs, images and media'], 'See ARION', '/pricing/#arion'],
    ['SPARK', 'CRM, outreach and marketing', ['Contacts, lists and a sales pipeline', 'Email and text campaigns', 'Journeys that follow up for you', 'Forms, QR codes and landing pages', 'B2B lead search and a growth plan'], 'See SPARK', '/pricing/#spark'],
    ['OLIVER', 'Jobs, invoices, payments and booking', ['Quotes and proposals with e-signature', 'Jobs, scheduling and dispatch', 'Invoices, payments and reminders', 'Booking pages and a customer portal', 'A crew app for the field'], 'See OLIVER', '/pricing/#oliver'],
    ['STELLA', 'Books and accounting', ['Bank statements in, or automatic bank sync', 'An expense inbox that learns', 'Books that stay in order', 'Reports, month close and a pack for your accountant'], 'See STELLA', '/pricing/#stella', 'Bill pay: planned for early 2027'],
    // ARGUS and FORGE as priced on Pricing (the pricing v5 mockup, knowledge-base walks/MOCKUP_GETIDA_PRICING_v5_2026-11-15).
    ['ARGUS', 'Workflows, webhooks and your outside apps', ['Workflows that run the routine work, from templates or your own', 'Webhook connections in and out', 'Outside apps like QuickBooks and Google Sheets (coming soon)', 'A health watch over your whole business', 'Free with every account, Standard $19.99 a month; Pro and Business come with any product\'s Pro or Business plan'], 'See ARGUS pricing', '/pricing/#argus'],
    ['FORGE', 'Software built for you, on the same platform', ['HESTIA for Nonprofits, from $175 a month', 'Custom Data Solutions: data setup from $2,500, data care from $299 a month', 'IDA Visual Analytics, from $49.99 a month (coming soon)'], 'See FORGE pricing', '/pricing/#forge', null, true],
  ].map(([k, s, items, more, href, soonWords, ia]) => prodCard([
    pname(k, P[k]), text(`<p>${s}</p>`, { color: SLATE, fontSize: 13 }), ul(items),
    ...(soonWords ? [soon(soonWords)] : []),
    // FORGE: the small Core Blue tag, the sister company in its own look (v4).
    ...(ia ? [iaChip('Built with our sister company Intelligent Analytics')] : []),
    // With the product pages on, "See ARION" opens the product's page and plans stay one click away under it (the
    // product pages carry no price); off, the card goes to its Pricing tab as before.
    ...(PRODUCT_PAGES_ON
      ? [seeLink(k), text(`<p><a href="/pricing/#${k.toLowerCase()}">See plans and pricing</a></p>`, { color: SLATE, fontSize: 13 })]
      : [w('button', { label: more, link: link(href) }, { options: { variant: 'ghost', size: 's' }, style: { base: { color: UV, padding: pad(0), margin: { top: 'auto' } } } })]),
  ], P[k]));
  return page('products', 'Products', 'products', [
    // Brandon, 15 Nov 2026: "No one gives a fuck that each one is it's own color and IDA is in the middle. They care
    // about what this does": each product's Intelligence Layer does its own job, and together they run the business.
    pageHeaderBand('Products', 'Six products. One place.', 'Each product has its own <a href="/#intelligence-layer">Intelligence Layer</a>, an expert in one part of your business: ARION gets you found, SPARK wins customers, OLIVER runs the jobs and gets you paid, STELLA keeps your books, ARGUS runs the routine and FORGE builds what only you need. They work together on one customer list, so a booking becomes a job, an invoice and a line in your books without anyone typing it twice. You stay in control: IDA shows its work and asks before anything goes out.', { hl: 'One place.' }),
    ...cardsBand('Product cards', cards, { padTop: 44, perRow: PLATFORMS_PER_ROW }),
    ctaBand('Start with one. Add the rest any time.'),
  ], { seoTitle: 'Products: website, CRM, jobs, books and AI | IDA AI', description: 'ARION, SPARK, OLIVER, STELLA, ARGUS and FORGE: six products, each with its own Intelligence Layer, working together on every part of your business in one place.' });
}

/* ── the six product pages (SCOPE_GETIDA_PRODUCT_PAGES_2026-11-15 and its AMENDMENT): /products/<key>/, parent
 * Products, in the product's color. Words in product-pages.mjs; no price, plan card or plan tag here. Parts: Hero,
 * What it does for you, What its Intelligence Layer does (job by job, then IDA Basic / Advanced / Ultra as levels),
 * Watch it work, Who it's for, Questions (Accordion, FAQ on, with the structured data's Raw HTML block), Start free. ── */
const listOf = (v) => [].concat(v ?? []).map(itemHtml).join('; ');
/** "Ask IDA about ARION": opens the site's Ask IDA bubble with the page's question asked (#ask=..., ask-ida.browser.js). */
const askBtn = (p) => ghostBtn(`Ask IDA about ${p.k}`, askHref(p));
// No arrow: Ask IDA's site knowledge reads an arrow as the word "to" (LUMEN siteKnowledge.js).
const plansLink = (p, dark) => text(`<p><a href="/pricing/#${p.key}">See plans and pricing</a></p>`, { color: dark ? ICE : UV, fontSize: 14 });
/** One job of the Intelligence Layer on the deep band: what it reads, answers, does, asks first, and an example question. */
const jobCard = (j, color) => glassCard([
  heading(j.title, { level: 'h3', size: 17, weight: 800, spacing: 0.3, color: '#FFFFFF' }),
  ...[['Reads', j.reads], ['Answers', j.answers], ['Does', j.does], ['Asks first', j.asks]].filter(([, v]) => v)
    .map(([label, v]) => text(`<p><strong>${label}:</strong> ${listOf(v)}</p>`, { color: NAVTXT, fontSize: 14 })),
  ...(j.q ? [text(`<p>Ask: &quot;${esc(j.q)}&quot;</p>`, { color: ICE, fontSize: 13.5, fontWeight: 600 })] : []),
], color);

function productPage(p) {
  const c = P[p.k];
  const forge = p.key === 'forge';
  const [nextLabel, nextHref] = p.cta.label ? [p.cta.label, p.cta.href] : ['Start free', START];
  const h1 = heading(p.h1, { level: 'h1', size: 44, color: '#FFFFFF', weight: 800, spacing: -0.8, phone: { fontSize: 30 } });
  const hero = aurora(band('Hero', [col([
    w('breadcrumbs', { items: [{ label: 'Home', link: link('/') }, { label: 'Products', link: link('/products/') }, { label: p.k, link: link(pathOf(p)) }] }, { style: { base: { color: ONDARK, fontSize: 13 } } }),
    dotName(p.k, c, { textColor: '#FFFFFF', size: 16 }),
    kicker(p.kicker, true),
    h1,
    lead(p.lead, true, { fontSize: 17, maxWidth: 760, maxWidthUnit: 'px' }),
    ...(forge ? [iaChip('Built with our sister company Intelligent Analytics')] : []),
    btnRow([priBtn(nextLabel, nextHref), askBtn(p)]),
    plansLink(p, true),
  ], { style: { base: { gap: 16 } } })], { tone: 'dark', padY: 48 }));

  const does = [
    titleBand('What it does', { kicker: `What ${p.k} does for you`, title: p.does.title }),
    ...cardsBand('What it does cards', p.does.groups.map(([t, items]) => card([heading(t, { level: 'h3', size: 16, weight: 700 }), ul(items.map(itemHtml))], c)), { perRow: 3, extra: [trailing('See plans and pricing', [plansLink(p, false)])] }),
  ];

  const il = [
    titleBand('Intelligence Layer', { kicker: `${p.k}'s Intelligence Layer`, title: `What ${p.k}'s Intelligence Layer does for you`, lead: p.il.lead, tone: 'deep', anchor: 'intelligence-layer' }),
    ...cardsBand('Intelligence Layer jobs', p.il.jobs.map((j) => jobCard(j, c)), { tone: 'deep', perRow: p.il.jobs.length === 4 || p.il.jobs.length === 2 ? 2 : 3 }),
  ];
  if (p.il.levels) {
    const colors = [AQUA, UV, LILAC];
    il.push(
      titleBand('IDA AI levels', { kicker: 'IDA AI levels', title: `IDA Basic, Advanced and Ultra in ${p.k}`, lead: 'The same AI at three levels: IDA Basic reads and answers, IDA Advanced also writes and runs agents, and IDA Ultra comes to you.', tone: 'deep' }),
      ...cardsBand('IDA AI levels cards', p.il.levels.map((lines, i) => glassCard([
        heading(LEVEL_NAMES[i], { level: 'h3', size: 17, weight: 800, spacing: 1, color: '#FFFFFF' }),
        glassList(lines.map(itemHtml)),
        ...(i === 2 && !ULTRA_LIVE ? [soon('Coming soon', true)] : []),
      ], colors[i])), { tone: 'deep', extra: [trailing('Which plans include each level', [ghostBtn('See plans and pricing', `/pricing/#${p.key}`, 'm')], 'deep')] }),
    );
  }

  const s = ALL_SERIES.find((x) => x.key === p.series);
  const guides = p.guides.length ? [text(`<p><strong>Step-by-step guides in IDA's Help:</strong> ${p.guides.map((g) => `<a href="${HELP}">${g}</a>`).join(' &middot; ')}</p>`, { color: INK, fontSize: 14 })] : [];
  // FORGE (17 Nov 2026, Brandon: the HESTIA demo "can go on FORGE's product page with the demos"): the one video
  // (product-pages.mjs `video`), its card at a readable width, one plain line of what it shows, then See every IDA video.
  // 17 Nov 2026: plus Starting Out 1 (approved): two or more videos are cards two across, each with its own plain line.
  const picks = (p.videos || []).map((v) => ({ v, e: s ? s.episodes.find((x) => x.file === v.file) : null })).filter((x) => x.e);
  const one = picks.length === 1 ? picks[0].e : null;
  const several = picks.length > 1 ? picks : null;
  const watch = [
    titleBand('Watch it work', { kicker: 'Watch it work', title: `Watch ${p.k} work`, lead: s && !one && !several ? 'A couple of minutes each.' : null, tone: 'mist', anchor: 'videos' }),
    trailing('Videos', several
      ? [w('group', {}, { label: `${p.k}: videos`, options: { direction: 'grid', columns: 2, gap: 14 }, children: several.map(({ v, e }) => {
          const card = videoCard(s, e, 0, e.name);
          card.children.push(text(`<p>${esc(v.line)}</p>`, { color: BODY2, fontSize: 14, padding: { top: 0, right: 4, bottom: 4, left: 4 } }));
          return card;
        }) }),
        text('<p><a href="/how-to/#videos">See every IDA video &rarr;</a></p>', { color: UV, fontSize: 14 })]
      : one
      ? [(() => { const card = videoCard(s, one, 0, one.name); card.style.base.maxWidth = 760; card.style.base.maxWidthUnit = 'px'; return card; })(),
        text(`<p>${esc(picks[0].v.line)}</p>`, { color: BODY2, fontSize: 15, maxWidth: 760, maxWidthUnit: 'px' }),
        text('<p><a href="/how-to/#videos">See every IDA video &rarr;</a></p>', { color: UV, fontSize: 14 })]
      : s
      ? [videoGrid(s.episodes.map((e, i) => videoCard(s, e, i)), `${s.title}: videos`), ...guides, text(`<p><a href="/how-to/#${s.key}">Every ${esc(s.title)} video &rarr;</a></p>`, { color: UV, fontSize: 14 })]
      : [text('<p>FORGE videos are coming soon. <a href="/how-to/#videos">See every IDA video &rarr;</a></p>', { color: BODY2, fontSize: 14 })], 'mist'),
  ];

  const who = band('Who it\'s for', [col([
    kicker('Who it\'s for', false),
    heading(p.who.title, { level: 'h2', size: 26, phone: { fontSize: 21 } }),
    text(`<p>${p.who.words}</p>`, { color: BODY2, fontSize: 16, maxWidth: 760, maxWidthUnit: 'px' }),
  ], { style: { base: { gap: 12 } } })]);

  // The questions: an Accordion with "Mark these as questions and answers for search engines (FAQ)" on (FAQPage
  // JSON-LD), then the page's SoftwareApplication + BreadcrumbList JSON-LD in one Raw HTML block (not seen by visitors).
  const faq = [
    titleBand('Questions', { kicker: 'Questions', title: `${p.k} questions, answered`, anchor: 'questions' }),
    trailing('Questions', [
      w('accordion', { items: p.faq.map(([q, a]) => ({ title: q, body: `<p>${a}</p>` })) }, {
        label: `${p.k} questions`, options: { oneOpen: true, faq: true },
        style: { base: { maxWidth: 860 }, parts: { item: { background: '#FFFFFF', border: { width: 1, color: LINE }, radius: 12 }, title: { color: MID, fontSize: 15 }, content: { color: BODY2, fontSize: 15 } } },
      }),
      w('html', { code: productJsonLdHtml(p) }, { label: 'Structured data for search engines' }),
    ]),
  ];

  const cta = ctaBand(p.cta.title, p.cta.words, nextLabel, nextHref);
  const ctaCol = cta.columns[0].widgets;
  const btn = ctaCol.pop();
  ctaCol.push(btnRow([btn, askBtn(p)], { center: true }));

  const pg = page(`product-${p.key}`, p.k, `products/${p.key}`, [hero, ...does, ...il, ...watch, who, ...faq, cta], { seoTitle: p.seoTitle, description: p.description });
  pg.meta.parent = 'products';
  return pg;
}

/* ── pricing: copied from the v4 mockup's data (the four catalog scopes of 10 Nov 2026, IDA Shop $9.99;
 * IDA AI as decided 15 Nov 2026, PLAN_IDA_USAGE_MODEL section 9) ── */
const TIERS = ['Free', 'Standard', 'Pro', 'Business'];
/** The plan keys of the four plans, in order (the link's plan=). */
const PLAN_KEYS = ['free', 'standard', 'pro', 'business'];

/**
 * Every price on Pricing, [a month, a year] (Brandon, 15 Nov 2026: "we have an about 10% off when you pay yearly
 * ... so you can see the price differences between the monthly price and the annual price per month"). The yearly
 * prices are the real ones where they exist, read 15 Nov 2026 from the IDA sign-up catalog (the Stripe prices sign-up
 * charges): oliver-api GET /signup/catalog (OLIVER, STELLA, SPARK volumes, Pro / Business and Leads, HESTIA) and
 * arion-api GET /onboarding/checkout/catalog (ARION, SEO Essentials and Growth). ARGUS and SEO Authority have no
 * price in the catalog at these amounts: 12 x monthly less 10%, to the cent below. The SPARK rows are the approved
 * table (SCOPE_SPARK_PLANS_SIGNUP_2026-11-12, section 1); the catalog answers the same.
 * The getida.ai seed reads the catalog again each time it runs (catalog-prices.mjs) and builds the site from what
 * it answers, so the site says what sign-up charges.
 */
export const PRICE_BOOK = {
  ARION: { free: [0, 0], standard: [49.99, 539.89], pro: [99.99, 1079.89], business: [199.99, 2159.89] },
  // Business $279.99 a month, $3,023.89 a year for OLIVER and STELLA (Brandon, pricing v12.75 FINAL, 18 Nov 2026; was
  // $199.99). The Stripe Prices were made and switched on 17 Nov 2026 (oliver-api scripts/_stage_plan_prices_v12_75.mjs),
  // so the sign-up catalog answers these amounts.
  OLIVER: { free: [0, 0], standard: [49.99, 539.89], pro: [99.99, 1079.89], business: [279.99, 3023.89] },
  STELLA: { free: [0, 0], standard: [49.99, 539.89], pro: [99.99, 1079.89], business: [279.99, 3023.89] },
  ARGUS: { free: [0, 0], standard: [19.99, 215.89], pro: [49.99, 539.89], business: [99.99, 1079.89] },
  HESTIA: { standard: [175, 1890], pro: [275, 2970], premium: [395, 4266] },
  SEO: { essentials: [49.99, 539.89], growth: [99.99, 1079.89], authority: [149.99, 1619.89] },
  SPARK: {
    // [step, emails a month, contacts, texts a month (Pro and up), a month, a year]
    volumes: [['5k', 5000, 1000, 100, 19.99, 215.89], ['10k', 10000, 2500, 150, 29.99, 323.89], ['15k', 15000, 5000, 200, 39.99, 431.89],
      ['25k', 25000, 10000, 300, 59.99, 647.89], ['50k', 50000, 20000, 500, 89.99, 971.89], ['100k', 100000, 40000, 1000, 129.99, 1403.89],
      ['150k', 150000, 60000, 1500, 169.99, 1835.89], ['250k', 250000, 100000, 2500, 229.99, 2483.89], ['350k', 350000, 140000, 3500, 299.99, 3239.89],
      ['500k', 500000, 200000, 5000, 399.99, 4319.89]],
    tiers: { standard: [0, 0], pro: [49.99, 539.89], business: [99.99, 1079.89] },
    leads: { essentials: [49.99, 539.89], growth: [99.99, 1079.89], authority: [149.99, 1619.89] },
  },
};
/** The price book this build uses (buildSite's prices, else PRICE_BOOK) and where its prices came from. */
let PRICES_NOW = PRICE_BOOK;
let BOOK_SOURCE = 'Approved prices, the IDA sign-up catalog of 15 Nov 2026';
/** "$49.99", "$1,079.89", "$0", "$1,890" (whole dollars without cents): the Plan calculator's own format. */
export const money = (x) => {
  const c = Math.round(Math.abs(x) * 100);
  return `${x < 0 ? '-' : ''}$${(c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
};
/** A yearly price a month: the yearly price / 12, to the cent. */
export const perMonth = (y) => Math.round((y / 12) * 100) / 100;
/** The yearly words on a card: "a month, billed $539.89 a year" (a $0 plan: "a month"). */
const yearWords = (y) => (y ? `a month, billed ${money(y)} a year` : 'a month');
/** Where a Start button goes: sign-up with the product, plan and period it reads (Portal SignupPage readParams). */
export const startHref = (platform, plan, billing, more = '') => `${START}?platform=${platform}${plan ? `&plan=${plan}` : ''}${more}&billing=${billing}`;
/** Sign-up's own key for each product's free plan (OLIVER Free is the OLIVER Payments plan, lite). */
const FREE_KEY = { OLIVER: 'lite' };
const planKey = (k, j) => (j === 0 ? (FREE_KEY[k] ?? 'free') : PLAN_KEYS[j]);
/** A compare table's column heads for a product on the four plans: name, the monthly words, the yearly words. */
const headsFor = (k, notes = []) => TIERS.map((nm, j) => {
  const [m, y] = PRICES_NOW[k][PLAN_KEYS[j]];
  if (j === 0) return [nm, money(m)];
  if (notes[j]) return [nm, `${money(m)}, ${notes[j]}`, `${money(perMonth(y))} a month billed yearly, ${notes[j]}`];
  return [nm, `${money(m)} a month`, `${money(perMonth(y))} a month, billed yearly`];
});

/**
 * The Monthly / Yearly switch for one tab: Website Studio's Plan calculator with Layout = Switch only. Every switch
 * on the page is one switch: it turns every Price table with a yearly price, and SPARK's calculator, to that period.
 */
const cycleSwitch = (label) => w('plan-calculator', { monthWords: 'Monthly', yearWords: 'Yearly, save 10%' }, {
  label: `${label}: Monthly or Yearly`,
  options: { layout: 'switch' },
  style: { base: {}, parts: {
    switch: { background: '#FFFFFF', border: { width: 1, color: '#D6DCEB' }, radius: 999 },
    switchOn: { background: MID, color: '#FFFFFF' },
  } },
});
const ADV = '+Switch on IDA Advanced for your whole business any time, from $29/mo (Advanced Lite).';
const ULT = ULTRA_LIVE ? '+IDA Ultra for your whole business, from $149/mo (Ultra Standard).' : '+Coming soon. IDA Ultra for your whole business, from $149/mo (Ultra Standard).';
/**
 * What each plan includes in IDA AI (v4): its model and its usage level, the last line of every plan card.
 * The highest plan on any product sets both. Until Ultra opens, Business reads "IDA Ultra (coming soon),
 * Standard usage" (the mockup's default for its question 1).
 */
export const AI_LINES = ['IDA Basic, Free usage', 'IDA Basic, Free usage', 'IDA Advanced, Lite usage', ULTRA_LIVE ? 'IDA Ultra, Standard usage' : 'IDA Ultra (coming soon), Standard usage'];
/** The compare table's AI rows (v4): each model, then the usage level each plan includes ('~' cells). */
const AI_ROWS = () => [
  ['IDA Basic: reads your data and content, answers and basic insights', 'Answers when you ask, on IDA\'s own Intelligence Layer.', 'Y', 'Y', 'Y', 'Y'],
  ['IDA Advanced: writes your content, runs agents you schedule', null, ADV, ADV, 'Y', 'Y'],
  ['IDA Ultra: deep analysis, comes to you, your full AI consultant', 'Monthly deep review by default; every two weeks or weekly if you choose.', ULT, ULT, ULT, ULTRA_LIVE ? 'Y' : 'soon'],
  ['AI usage included', 'One monthly allowance for your whole business. Your highest plan on any product sets it.', '~Free', '~Free', '~Lite', '~Standard'],
];
const STORE = 'Add 100 GB to any plan for $4.99/mo.';
const SEOT = '+Add SEO tools any time, from $49.99/mo. See the three levels below.';
const SHOP = '+Add to Free or Standard any time for $9.99/mo.';
const MBX = '+Add to any plan for $5/mo each. Limits apply.';
const BOOK = '+Add to Free or Standard any time for $14.99/mo.';
const USERS = '+Add to Standard, Pro or Business any time for $15/mo each.';
/**
 * IDA as your manager (approved by Brandon 16 Nov 2026, MOCKUP_IDA_MANAGER_BY_PLAN_2026-11-16 section 6 and
 * question 14): one compare row per product, Business only. HELD FOR THE RELEASE BRANDON OKs (it ships with the
 * managers: platform-api 191/192, LUMEN 340).
 */
export const MANAGER_ROW = 'IDA as your manager: a plan you build with IDA, run every week';
const AI = (agent, agentTip, manager = 'Y') => ['AI', [
  ...AI_ROWS(),
  [MANAGER_ROW, 'One week card with Approve the week; once a month IDA proposes changes to the plan.', '-', '-', '-', manager],
  [agent, null, '-', '-', `+${agentTip}`, 'Y']]];

export const PRODUCTS = [
  { k: 'ARION', c: P.ARION, tag: 'Websites and your whole digital presence',
    lim: ['1 website on a free IDA address', '1 website on your own domain', '1 website with staging', '3 websites'],
    // 8 Dec 2026 (Brandon's ARION Free decisions, platform-api 216): no Google profile line on Free (F1, Google
    // Business Profile is Standard and up); Creative Studio (Social Hub, Canvas Studio, Media Studio) from Pro (F2);
    // Insights Overview, Trends and Reports from Standard (F3). arion-api lib/pricing.js ARION_PLANS says the same.
    f: [['Website Studio builder, up to 5 pages', 'Forms that feed your customer list', 'Hosting, SSL and basic backups', AI_LINES[0]],
      ['Your own domain and a business mailbox', 'Full Google Business Profile and reviews', 'Google Analytics and Search Console', 'Insights: Overview, Trends and Reports', 'Brand voice', AI_LINES[1]],
      ['Change your site by asking IDA', 'Creative Studio: Social Hub, Canvas Studio and Media Studio', 'Facebook, Instagram, LinkedIn, TikTok and YouTube', 'Image Studio and AI reels', 'IDA Shop included', AI_LINES[2]],
      ['Multiple locations', 'Several accounts per network, approvals', 'Analytics reports', 'ARION agent included: IDA runs your digital presence plan', AI_LINES[3]]],
    t: [['Website', [
      ['Website Studio builder: pages, posts, menus, brand and layout', null, 'Up to 5 pages', 'Y', 'Y', 'Y'],
      ['Websites', null, '1', '1', '1', '3'],
      ['Another website', 'One more website with its own domain, on any paid plan.', '-', '+Add any time for $29.99/mo each.', '+Add any time for $24.99/mo each.', '+Add more any time for $19.99/mo each.'],
      ['Forms that send leads to SPARK', null, 'Y', 'Y', 'Y', 'Y'],
      ['Your own domain, no "Built with IDA" badge', null, '+Add to Free any time for $9.99/mo. Includes your first business mailbox.', 'Y', 'Y', 'Y'],
      ['Business mailboxes', 'Add more mailboxes to any plan for $5/mo each. Starter mailboxes; size limits apply.', 'With your own domain: 1', '1', '3', '10'],
      ['Staging site', 'A copy of your live site to try changes before you publish.', '-', '-', 'Y', 'Y'],
      ['Change your site by asking IDA', null, '-', '-', 'Y', 'Y']]],
    ['Hosting and security', [
      ['Hosting, SSL and backups', null, 'Basic', 'Full', 'Full', 'Full'],
      ['Firewall, vulnerability scans and speed', null, '-', 'Y', 'Y', 'Y'],
      ['Storage', STORE, '1 GB', '10 GB', '50 GB', '200 GB']]],
    ['Search and analytics', [
      ['Site health', null, 'Y', 'Y', 'Y', 'Y'],
      ['Google Analytics, Search Console and Bing', null, '-', 'Y', 'Y', 'Y'],
      ['Audience, content and conversion analytics', null, '-', '-', 'Y', 'Y'],
      ['Analytics reports', null, '-', '-', '-', 'Y'],
      ['SEO tools: rank tracking, site audits, competitors', null, '-', SEOT, SEOT, SEOT]]],
    ['Google profile, listings and reviews', [
      ['Full Google Business Profile: locations, posts, services, performance', null, '-', 'Y', 'Y', 'Y'],
      ['Reviews in one place', null, '-', 'Y', 'Y', 'Y'],
      ['Bing Places and Apple listings', null, '-', '-', 'Y', 'Y'],
      ['Multiple locations', null, '-', '-', '-', 'Y']]],
    ['Social media', [
      ['Networks', null, '-', '-', 'Facebook, Instagram, LinkedIn, TikTok, YouTube', 'Several accounts per network'],
      ['Scheduling', null, '-', '-', '90 days ahead', 'Unlimited'],
      ['Comments and messages', null, '-', '-', 'Y', 'Y'],
      ['Approvals and CSV export', null, '-', '-', '-', 'Y'],
      ['Social analytics', null, '-', '-', '90 days', '90 days']]],
    ['Creative Studio', [
      ['Social Hub, Canvas Studio and Media Studio', null, '-', '-', 'Y', 'Y'],
      ['Brand voice', null, '-', 'Y', 'Y', 'Y'],
      ['Image Studio, background remover, AI reels', null, '-', '-', 'Y', 'Y']]],
    ['Sell online', [
      ['IDA Shop', 'Sell products and take donations on your website. Payments run through OLIVER Payments.', SHOP, SHOP, 'Y', 'Y']]],
    AI('ARION agent: SEO, Social, Blog, Reviews', 'Add to Pro any time for $10/mo.'),
    ['Insights', [
      ['Overview, Trends and Reports', null, '-', 'Y', 'Y', 'Y'],
      ['Intelligence', null, '-', '-', 'Y', 'Y']]]],
    n: ['Free sites live on a free IDA address with a small "Built with IDA" badge, and sleep after 90 days with no visits and no logins.',
      'Buy and manage a domain through IDA: the registration cost plus $5 a year.'],
    seo: true },
  // SPARK (Brandon, 15 Nov 2026: "the spark pricing is still not updated correctly with the slider and the leads"):
  // the approved 12 Nov picker (SCOPE_SPARK_PLANS_SIGNUP_2026-11-12): Free, the volume slider, Standard / Pro /
  // Business on top for features only, the Leads cards with none picked, drawn by the Plan calculator widget
  // (sparkCalculator below). The compare table is the pricing v5 mockup's, every pre-v5 row kept (Gate D) but the
  // per-plan contacts and emails rows, dropped by the 12 Nov approval (the slider sets them).
  { k: 'SPARK', c: P.SPARK, tag: 'CRM, outreach and marketing', calc: true,
    intro: 'Your customer list, email and text campaigns, and journeys that follow up for you. Start free, or pick how much you send and the features you want. Change either any time.',
    t: [['How much you send', [
      ['Contacts and emails a month', 'Paid plans: the slider sets both, from 1,000 contacts and 5,000 emails to 200,000 contacts and 500,000 emails.', '500 and 1,000', 'From the slider', 'From the slider', 'From the slider'],
      ['Texts a month included', 'Each business that texts needs its own carrier registration.', '-', '+Switch on texting for Standard after sign-up: $30 per 1,000 texts, plus carrier registration at cost.', 'From the slider', 'From the slider']]],
    ['CRM', [
      ['Contacts, lists and import', null, 'Y', 'Y', 'Y', 'Y'],
      ['Companies, custom fields, lifecycle, merge', null, '-', 'Y', 'Y', 'Y'],
      ['Segments, auto-tag, routing', null, '-', '-', 'Y', 'Y'],
      ['360 view, health score, scoring rules', null, '-', '-', '-', 'Y']]],
    ['Capture', [
      ['Forms and QR codes', null, 'Y', 'Y', 'Y', 'Y'],
      ['Lead sources and visitor tracking', null, '-', 'Y', 'Y', 'Y'],
      ['Landing pages', null, '-', '-', 'Y', 'Y']]],
    ['Email', [
      ['Campaigns and templates', null, 'Y', 'Y', 'Y', 'Y'],
      ['Opens and clicks tracked', null, 'Y', 'Y', 'Y', 'Y'],
      ['Your own sending domain', 'Free sends from a shared IDA sender with a "Sent with IDA" line.', '+Add to Free any time for $9.99/mo. Includes a mailbox and removes the "Sent with IDA" line.', 'Y', 'Y', 'Y'],
      ['More senders and mailboxes (sales@, admin@)', null, MBX, MBX, MBX, MBX],
      ['Scheduling and deliverability', null, '-', 'Y', 'Y', 'Y'],
      ['Newsletter Studio', null, '+Add to Free any time for $9.99/mo.', 'Y', 'Y', 'Y'],
      ['Email Studio and A/B tests', null, '-', '-', 'Y', 'Y']]],
    ['Replies and inbox', [
      ['Replies', 'On every plan, a reply to a campaign lands in your own email.', 'Your own email', 'Your own email', 'Your own email', 'Your own email'],
      ['Conversations inbox', null, '-', 'Website chat', 'Website chat and texts', 'Website chat and texts']]],
    ['Journeys and automations', [
      ['Journeys', null, '-', 'Starter: win-back, nurture', 'Full journey builder', 'Full journey builder'],
      ['Workflows, tasks and webhooks', null, '-', '-', 'Y', 'Y'],
      ['Approvals, anomaly alerts, re-score steps', null, '-', '-', '-', 'Y']]],
    ['Sales', [
      ['Pipelines, deals and forecast', null, '-', '-', '5 pipelines', 'Unlimited'],
      ['Proposals from the deal, sales booking page, call list', null, '-', '-', 'Y', 'Y'],
      ['Rep forecast, win/loss, manager approvals, auto-assign, attribution', null, '-', '-', '-', 'Y'],
      ['AI deal assistant', null, '-', '-', '-', 'Y']]],
    ['Referrals and growth', [
      ['Reviews hub', null, '-', 'Y', 'Y', 'Y'],
      ['Growth scorecard', null, '-', 'Y', 'Y', 'Y'],
      ['Referral program and referral partners', null, '-', '-', 'Y', 'Y'],
      // 17 Nov 2026 (Brandon): the managers are IDA Ultra only (a Business plan includes it); SPARK's is the Growth Manager
      // (lib/team/roles.js MANAGER_NAMES; was "Growth Strategist", platform-api 193 dropped).
      [`${GROWTH_MANAGER_LINE.compare}`, null, '-', '-', '-', 'Y'],
      ['Audiences for your ads', null, '-', '-', 'Y', 'Y'],
      ['NPS surveys', null, '-', '-', '-', 'Y'],
      ['Multiple locations', null, '-', '-', '-', 'Y']]],
    ['Leads', [
      ['Leads packages: Essentials, Growth, Authority', 'Stops at your monthly number; never charged past it.', '+From $49.99/mo. See the Leads cards above.', '+From $49.99/mo. See the Leads cards above.', '+From $49.99/mo. See the Leads cards above.', '+From $49.99/mo. See the Leads cards above.']]],
    AI('SPARK agent: Bulk Marketing, Promotions', 'Add to Pro any time for $10/mo.')],
    n: ['Going past your amount: extra contacts $2 per 1,000 and extra emails $1 per 1,000 a month, coming soon. Until then, sends past your amount wait for next month or a bigger volume, and new contacts past your amount wait for a bigger volume.',
      'Texts on Standard: $30 per 1,000, plus carrier registration at cost.',
      'Leads: one-time leads $1.50 each (at least 10).',
      'Direct mail postcards: $1.29 each.'] },
  { k: 'OLIVER', c: P.OLIVER, tag: 'Jobs, invoices, payments and booking',
    lim: ['1 user', '1 user', '5 users', '10 users'],
    f: [['Invoices with card payments', 'Proposals with e-signature', 'Automatic payment reminders', 'Customer list, shared with SPARK', AI_LINES[0]],
      ['Unlimited jobs and a job board', 'Calendar and scheduling', 'Customer portal on your own domain', 'Recurring invoices', AI_LINES[1]],
      ['Service plans: recurring jobs and billing', 'Crew App and time tracking', 'Booking pages included', 'Automations and auto-invoice', AI_LINES[2]],
      ['Dispatch board, territories and routing', 'Job costing and profit', 'Contractor payouts', 'Card payments at Stripe\'s own rate, no IDA fee', 'OLIVER agent included: IDA runs your office week', AI_LINES[3]]],
    t: [['Invoices and payments', [
      ['Invoices with card payment links', null, 'Y', 'Y', 'Y', 'Y'],
      ['Deposits and partial payments', null, 'Y', 'Y', 'Y', 'Y'],
      ['Automatic payment reminders', null, 'Y', 'Y', 'Y', 'Y'],
      ['Coupons, disputes, Stripe payouts', null, 'Y', 'Y', 'Y', 'Y'],
      // Pricing v12.75 (Brandon, 18 Nov 2026): the ALL-IN rate per card payment, Stripe's 2.9% + 30c inside, no caps
      // (oliver-api lib/iaFee.js allInFee). test/getida-pricing-v12-75.test.mjs pins these to it.
      ['Card payment rate, in all', 'Per card payment, Stripe\'s processing included. No cap.', '3.25% + 45¢', '2.99% + 40¢', '2.9% + 40¢', '2.9% + 30¢, Stripe\'s own rate, no IDA fee'],
      ['Document designs', null, '1', '3', '10', 'Unlimited'],
      ['Recurring invoices', null, '-', 'Y', 'Y', 'Y'],
      ['Service plans: recurring jobs and billing', null, '-', '-', 'Y', 'Y'],
      ['Contractor payouts', null, '-', '-', '-', 'Y']]],
    ['Quotes and proposals', [
      ['Price book items', null, '25', '100', '500', 'Unlimited'],
      ['Proposals: scope, terms, online acceptance, versions', null, 'Y', 'Y', 'Y', 'Y'],
      ['E-signature on quotes and invoices', null, 'Y', 'Y', 'Y', 'Y'],
      ['Property Maps measurements a month', null, '10', '50', '50', '50'],
      ['Public estimate link', null, '-', 'Y', 'Y', 'Y'],
      ['A quote becomes a job', 'On Pro it happens by itself when the customer accepts.', '-', 'Y', 'Y', 'Y'],
      ['Good / Better / Best options', null, '-', '-', 'Y', 'Y']]],
    ['Customers', [
      ['Customer list, import and history, shared with SPARK', null, 'Y', 'Y', 'Y', 'Y']]],
    ['Jobs', [
      ['Unlimited jobs, job board, kanban, archive', null, '-', 'Y', 'Y', 'Y'],
      ['Templates and checklists, projects, support tickets, service requests', null, '-', 'Y', 'Y', 'Y'],
      ['Recurring jobs', null, '-', 'You approve each', 'Automatic', 'Automatic'],
      ['Proof of work', null, '-', 'Notes', 'Photos, signature, rating, checklists', 'Photos, signature, rating, checklists'],
      ['Time tracking', null, '-', '-', 'Y', 'Y'],
      ['Job costing and profit', null, '-', '-', '-', 'Y']]],
    ['Schedule and dispatch', [
      ['Calendar, assigning, job offers, reschedule queue', null, '-', 'Y', 'Y', 'Y'],
      ['Auto-assign', null, '-', '-', 'Y', 'Y'],
      ['Dispatch board, territories and routing, response-time targets', null, '-', '-', '-', 'Y']]],
    ['Customer portal', [
      ['Jobs, quotes, pay, request work, messaging', null, '-', 'Y', 'Y', 'Y'],
      ['Your own domain and brand colors', null, '-', 'Y', 'Y', 'Y'],
      ['Rescheduling', null, '-', 'By request', 'Instant', 'Instant'],
      ['Book from the portal', null, '-', 'You confirm', 'Live times', 'Live times'],
      ['No "Powered by" line', null, '-', '-', 'Y', 'Y']]],
    ['Booking', [
      ['Booking pages: public link, live times, deposits', null, BOOK, BOOK, 'Y', 'Y']]],
    ['Crew App', [
      ['Schedule, job offers, status and photos, notes, clock in and out, messaging', null, '-', '-', 'Y', 'Y'],
      ['First-come job broadcast', null, '-', '-', '-', 'Y']]],
    ['Automations', [
      ['Workflow templates', null, '-', 'Y', 'Y', 'Y'],
      ['Automations, auto-invoice on completion', null, '-', '-', 'Y', 'Y'],
      ['Build your own rules', null, '-', '-', '-', 'Y']]],
    ['AI', [
      ...AI_ROWS(),
      [MANAGER_ROW, 'One week card with Approve the week; once a month IDA proposes changes to the plan.', '-', '-', '-', 'Y'],
      ['OLIVER agent: Virtual Assistant, Customer Outreach, Scheduling', null, '-', '-', '+Add to Pro any time: $10/mo for the first agent, $5/mo for each one after.', 'Y'],
      ['AI phone answering and routing', null, '-', '-', 'soon', 'soon']]],
    ['Reports and insights', [
      ['Reports', null, 'Basic, 30 days', 'Full', 'Full', 'Full'],
      ['Insights Health', null, 'Y', 'Y', 'Y', 'Y'],
      ['Revenue dashboards', null, '-', 'Y', 'Y', 'Y'],
      ['Team performance, Insights Intelligence', null, '-', '-', 'Y', 'Y'],
      ['Job costing reports', null, '-', '-', '-', 'Y']]],
    ['Team and storage', [
      ['Users included', null, '1', '1', '5', '10'],
      ['More users', null, '-', USERS, USERS, USERS],
      ['Storage', STORE, '1 GB', '10 GB', '50 GB', '200 GB'],
      ['Team page', null, '-', 'Y', 'Y', 'Y'],
      ['Roles and permissions, approvals, audit log, multiple locations', null, '-', '-', '-', 'Y']]],
    ['Connections', [
      ['Shared customers with SPARK', null, 'Y', 'Y', 'Y', 'Y'],
      ['Website forms become inquiries; feed to STELLA', null, '-', 'Y', 'Y', 'Y'],
      ['Website bookings become jobs', null, '-', '-', 'Y', 'Y'],
      ['Connect your AI', null, '-', '-', 'soon', 'soon']]]],
    n: ['Card payment rates are all-in: Stripe\'s own 2.9% + 30¢ is inside, and there is no cap. Business pays Stripe\'s own rate, with no IDA fee. Card payments only for now.',
      'More Property Maps measurements: $4.99 per 25.'] },
  // STELLA's features by plan (Brandon 17 Nov 2026: "Make sure STELLA features we discussed today are added as well so
  // they see what's included"; SCOPE_STELLA_TIERS_VS_QUICKBOOKS_2026-11-18 Q1 hybrid and Q2 approved: Free is real books
  // with statement import and bank sync as the $9.99 add-on, Standard keeps itself up to date, Pro and Business are the
  // premium AI plans). Every row is what the code gates today (platform-api db/seed/feature_catalog.json, production):
  // a Standard row is min_tier standard, a Pro row min_tier pro, a soon cell is coming soon in the code. Questions 3 to 11
  // are open, so nothing here moves a feature between plans, names a user count or names QuickBooks.
  { k: 'STELLA', c: P.STELLA, tag: 'Books and accounting',
    lim: ['Import your bank statements', 'Automatic bank sync', 'Automatic bank sync', 'Automatic bank sync'],
    f: [['Bank statements in by CSV, OFX/QFX or PDF', 'Switch on automatic bank sync for $9.99/mo', 'Inbox that learns your categories', 'Every report, reconcile, bills and 1099', 'Sales-tax and estimated-tax reminders', AI_LINES[0]],
      ['Automatic bank and card sync', 'Paid invoices and Stripe payouts land by themselves', 'Recurring and journal entries, period close', 'Assets, budgets and budget vs actual', 'Margin per job and per customer, Insights Trends', AI_LINES[1]],
      ['Insights Intelligence', 'Document Library', 'AI bookkeeper agent: $10/mo (coming soon)', AI_LINES[2]],
      ['AI bookkeeper included: IDA closes your books each month (coming soon)', 'Unlimited free bill pay transfers (early 2027)', 'More than one business in one login (coming soon)', AI_LINES[3]]],
    t: [['Bank data', [
      ['Import bank statements (CSV, OFX/QFX or PDF)', null, 'Y', 'Y', 'Y', 'Y'],
      ['Automatic bank sync', 'Your bank and card lines come in by themselves.', '+Add to Free any time for $9.99/mo.', 'Y', 'Y', 'Y'],
      ['Choose which accounts are in your books', null, 'Y', 'Y', 'Y', 'Y'],
      ['Stripe payouts land as gross, fees and net', null, '-', 'Y', 'Y', 'Y']]],
    ['Your books', [
      ['Inbox that learns your categories, including what is personal', 'You approve each suggestion; nothing posts without you.', 'Y', 'Y', 'Y', 'Y'],
      ['Transactions, tags and chart of accounts', null, 'Y', 'Y', 'Y', 'Y'],
      ['Bank reconciliation with auto-match', null, 'Y', 'Y', 'Y', 'Y'],
      ['Receipts, mileage and materials, personal card tracking', null, 'Y', 'Y', 'Y', 'Y'],
      ['Recurring entries', null, '-', 'Y', 'Y', 'Y'],
      ['Journal entries', null, '-', 'Y', 'Y', 'Y'],
      ['Period close and audit log', null, '-', 'Y', 'Y', 'Y'],
      ['Assets and depreciation', null, '-', 'Y', 'Y', 'Y']]],
    ['Bills and vendors', [
      ['Vendors and customers, W-9 and 1099 flag', null, 'Y', 'Y', 'Y', 'Y'],
      ['Bills: what you owe, record a payment', null, 'Y', 'Y', 'Y', 'Y'],
      ['Pay bills from STELLA: bank transfer, card or check', 'Planned for early 2027. Fees are in the notes below.', 'soon', 'soon', 'soon', 'soon']]],
    ['Invoices (with OLIVER, one customer list)', [
      ['Paid OLIVER invoices land in your books by themselves', null, '-', 'Y', 'Y', 'Y']]],
    ['Reports and insights', [
      ['P&L, Balance Sheet, Cash Flow, AR and AP aging, trial balance, general ledger', 'Cash or accrual basis, on every plan.', 'Y', 'Y', 'Y', 'Y'],
      ['Accountant pack, Excel and CSV export', null, 'Y', 'Y', 'Y', 'Y'],
      ['Budgets and budget vs actual', null, '-', 'Y', 'Y', 'Y'],
      ['Margin per job and per customer, allocations', 'Job margins use your OLIVER jobs.', '-', 'Y', 'Y', 'Y'],
      ['Insights Trends', null, '-', 'Y', 'Y', 'Y'],
      ['Insights Intelligence', null, '-', '-', 'Y', 'Y'],
      ['Document Library', null, '-', '-', 'Y', 'Y']]],
    ['Taxes', [
      ['Sales-tax rates and a sales-tax report', null, 'Y', 'Y', 'Y', 'Y'],
      ['Sales-tax and estimated-tax reminders', null, 'Y', 'Y', 'Y', 'Y'],
      ['1099 worksheet and a PDF for each vendor', null, 'Y', 'Y', 'Y', 'Y']]],
    ['Your accountant', [
      ['Invite your accountant or bookkeeper', null, 'Y', 'Y', 'Y', 'Y']]],
    ['AI', [
      ...AI_ROWS(),
      [MANAGER_ROW, 'One week card with Approve the week; once a month IDA proposes changes to the plan.', '-', '-', '-', 'soon'],
      ['AI bookkeeper agent', 'Coming soon.', '-', '-', 'soon', 'soon']]]],
    n: ['Automatic bank sync on Free: $9.99 a month for each bank login, every account behind that login.',
      '1099 e-filing: charged per form. Ask us for the price.',
      'Bill pay is planned for early 2027: 5 free bank transfers a month, then $0.50 each (unlimited free on Business); card-funded payments 2.9%; instant or same day 1%, capped; paper check $1.50.'] },
];

export const SEO = [['Essentials', '$49.99', null, ['Track up to 25 keywords', '3 competitors tracked', 'Site audit every 30 days', 'Weekly rank checks', 'Google desktop and mobile, plus Bing']],
  ['Growth', '$99.99', 'Everything in Essentials, plus:', ['Track up to 60 keywords', '5 competitors tracked', 'Site audit every 14 days', 'Daily rank checks', 'Backlink monitoring', 'AI search tracking: Google AI Overviews and AI Mode']],
  ['Authority', '$149.99', 'Everything in Growth, plus:', ['Track up to 150 keywords', '10 competitors tracked', 'Site audit every 7 days', 'Link-building strategy', 'AI search tracking adds ChatGPT and Gemini', 'Market Monitor: daily competitor tracking and page-change alerts']]];

const escAttr = (x) => String(x).replace(/&(?!\w+;)/g, '&amp;').replace(/"/g, '&quot;');
function cell(v) {
  if (v === 'Y') return '<span class="yes" role="img" aria-label="Included"></span>';
  if (v === '-') return '<span class="no" role="img" aria-label="Not on this plan"></span>';
  if (v === 'soon') return '<span class="sooncell">Coming soon</span>';
  if (v.charAt(0) === '~') return `<span class="lvcell">${v.slice(1)}</span>`;
  if (v.charAt(0) === '+') return `<button type="button" class="addm" data-tip="${escAttr(v.slice(1))}" aria-label="Available: ${escAttr(v.slice(1))}">+</button>`;
  return v;
}

/** The compare table's look and its tooltip and phone plan picker (one copy per page). */
export const CMP_STYLE = `<style>
.ida-cmp{display:flex;flex-direction:column;gap:10px;font-family:Inter,'Segoe UI',system-ui,sans-serif;color:#2A3350}
.ida-cmp summary{cursor:pointer;color:${UV};font:600 15px Inter,'Segoe UI',sans-serif;text-decoration:underline;text-underline-offset:3px;list-style:none;padding:6px 0}
.ida-cmp summary::-webkit-details-marker{display:none}
.ida-cmp summary span{color:${SLATE};font-size:13px;font-weight:400;text-decoration:none;margin-left:12px;display:inline-block}
.ida-cmp details[open] summary .o{display:none}.ida-cmp details:not([open]) summary .c{display:none}
.ida-cmp .in{display:flex;flex-direction:column;gap:10px;margin-top:8px}
.ida-cmp .legend{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:13px;color:${SLATE};align-items:center}
.ida-cmp .legend>span{display:inline-flex;align-items:center;gap:6px}
.ida-cmp .ppick{display:none;gap:6px}
.ida-cmp .ppick button{flex:1;min-width:0;border:1px solid #D6DCEB;background:#fff;color:${MID};border-radius:8px;padding:7px 2px;font:600 12px Inter,sans-serif;cursor:pointer}
.ida-cmp .ppick button[aria-pressed="true"]{background:${MID};color:#fff;border-color:${MID}}
.ida-cmp table{width:100%;border-collapse:separate;border-spacing:0;border:1px solid ${LINE};border-radius:14px;overflow:hidden;background:#fff;font-size:13.5px;table-layout:fixed}
.ida-cmp th,.ida-cmp td{padding:9px 10px;border-top:1px solid ${LINE};text-align:center;vertical-align:middle;color:#2A3350;overflow-wrap:anywhere}
.ida-cmp thead th{border-top:0;background:${MID};color:#fff;font:700 13px 'Sora','Segoe UI',sans-serif}
.ida-cmp thead th small{display:block;font:500 12px Inter,sans-serif;color:${ONDARK}}
.ida-cmp thead th small.cy{display:grid}.ida-cmp small.cy>span{grid-area:1/1}.ida-cmp .cy-y{visibility:hidden}
html[data-ds-cycle=year] .ida-cmp .cy-m{visibility:hidden}html[data-ds-cycle=year] .ida-cmp .cy-y{visibility:visible}
.ida-cmp th:first-child,.ida-cmp td:first-child{text-align:left;width:36%}
.ida-cmp tr.g th{background:${MIST};text-align:left;font:600 11px Inter,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:${SLATE}}
.ida-cmp td:first-child{color:${INK}}
.ida-cmp .yes{display:inline-block;width:18px;height:18px;border-radius:50%;background:${UV};position:relative;vertical-align:middle}
.ida-cmp .yes::after{content:"";position:absolute;left:6px;top:3px;width:4px;height:8px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}
.ida-cmp .no{display:inline-block;width:12px;height:2px;border-radius:2px;background:#C3CADB;vertical-align:middle}
.ida-cmp .addm,.ida-cmp .info{display:inline-grid;place-items:center;border-radius:50%;cursor:pointer;padding:0;vertical-align:middle;font-family:Inter,sans-serif;line-height:1}
.ida-cmp .addm{width:20px;height:20px;border:2px solid ${UV};background:#fff;color:${UV};font-weight:700;font-size:15px}
.ida-cmp .info{width:16px;height:16px;border:1px solid ${ONDARK};background:#fff;color:${SLATE};font-weight:600;font-size:11px;font-style:italic;margin-left:6px}
.ida-cmp .addm:focus-visible,.ida-cmp .info:focus-visible,.ida-cmp summary:focus-visible{outline:2px solid ${AQUA};outline-offset:2px}
.ida-cmp .sooncell{font-size:11px;font-weight:700;border-radius:999px;padding:2px 8px;background:${MIST};color:${MID};border:1px dashed ${ONDARK};white-space:nowrap}
.ida-cmp .lvcell{font-size:12.5px;font-weight:600;color:#5B21B6}
.ida-cmp .foots{margin:0;padding-left:18px;font-size:13px;color:${SLATE};display:flex;flex-direction:column;gap:3px}
#ida-tip{position:fixed;z-index:50;max-width:260px;background:${MID};color:#fff;font:500 13px/1.4 Inter,sans-serif;border-radius:10px;padding:8px 11px;box-shadow:0 10px 28px rgba(15,22,48,.35);pointer-events:none}
#ida-tip[hidden]{display:none}
@media (max-width:700px){
.ida-cmp .ppick{display:flex}
.ida-cmp th.p,.ida-cmp td.p{display:none}
.ida-cmp table[data-p="0"] .p0,.ida-cmp table[data-p="1"] .p1,.ida-cmp table[data-p="2"] .p2,.ida-cmp table[data-p="3"] .p3{display:table-cell}
.ida-cmp th:first-child,.ida-cmp td:first-child{width:58%}
}
</style>
<script>
(function(){
  if (window.__idaCmp) return; window.__idaCmp = 1;
  var tip = document.createElement('div'); tip.id = 'ida-tip'; tip.hidden = true; tip.setAttribute('role', 'tooltip');
  document.addEventListener('DOMContentLoaded', function(){
    document.body.appendChild(tip);
    var mq = window.matchMedia('(max-width:700px)');
    function span(){ [].forEach.call(document.querySelectorAll('.ida-cmp tr.g th'), function(x){ x.colSpan = mq.matches ? 2 : 5; }); }
    span(); if (mq.addEventListener) mq.addEventListener('change', span);
    [].forEach.call(document.querySelectorAll('.ida-cmp'), function(box){
      var tb = box.querySelector('table');
      [].forEach.call(box.querySelectorAll('.ppick button'), function(b, j, all){
        b.addEventListener('click', function(){ tb.setAttribute('data-p', j); [].forEach.call(all, function(x, m){ x.setAttribute('aria-pressed', m === j); }); });
      });
    });
  });
  function show(el){
    tip.textContent = el.getAttribute('data-tip'); tip.hidden = false;
    var r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, vw = document.documentElement.clientWidth;
    var x = Math.max(8, Math.min(vw - w - 8, r.left + r.width / 2 - w / 2)), y = r.top - h - 8; if (y < 8) y = r.bottom + 8;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  function hide(){ tip.hidden = true; }
  function tgt(e){ return e.target && e.target.closest ? e.target.closest('.ida-cmp [data-tip]') : null; }
  document.addEventListener('mouseover', function(e){ var el = tgt(e); if (el) show(el); });
  document.addEventListener('mouseout', function(e){ if (tgt(e)) hide(); });
  document.addEventListener('focusin', function(e){ var el = tgt(e); if (el) show(el); });
  document.addEventListener('focusout', hide);
  document.addEventListener('click', function(e){ var el = tgt(e); if (el) show(el); else hide(); });
  window.addEventListener('scroll', hide, true);
})();
</script>`;

/** One product's "Compare all features" block: a closed disclosure with the full table and the notes. */
export function compareHtml(p, withStyle) {
  // heads: each column's plan name and price line; the four main products use the shared plans and prices.
  // heads: each column's plan name, its price words, and (Monthly or Yearly) its yearly words, drawn in the same spot.
  const heads = p.heads ?? headsFor(p.k, p.headNotes);
  const prWords = (pr, yr) => (yr && yr !== pr ? `<small class="cy"><span class="cy-m">${pr}</span><span class="cy-y">${yr}</span></small>` : `<small>${pr}</small>`);
  let h = `<table data-p="2"><thead><tr><th>${p.k} features</th>${heads.map(([nm, pr, yr], j) => `<th class="p p${j}">${nm}${prWords(pr, yr)}</th>`).join('')}</tr></thead><tbody>`;
  for (const g of p.t) {
    h += `<tr class="g"><th colspan="5">${g[0]}</th></tr>`;
    for (const r of g[1]) {
      h += `<tr><td>${r[0]}${r[1] ? `<button type="button" class="info" data-tip="${escAttr(r[1])}" aria-label="More about this">i</button>` : ''}</td>${[2, 3, 4, 5].map((c, j) => `<td class="p p${j}">${cell(r[c])}</td>`).join('')}</tr>`;
    }
  }
  h += '</tbody></table>';
  return `${withStyle ? CMP_STYLE : ''}<div class="ida-cmp"><details><summary><span class="o">Compare all ${p.k} features</span><span class="c">Hide the full list of ${p.k} features</span><span>Every feature, plan by plan.</span></summary><div class="in">`
    + '<div class="legend"><span><span class="yes"></span>Included</span><span><span class="addm" style="cursor:default">+</span>Switch it on for this plan (hover or tap for the price)</span><span><span class="no"></span>Not on this plan</span></div>'
    + `<div class="ppick" role="group" aria-label="Plan to show">${heads.map(([nm], j) => `<button type="button" aria-pressed="${j === 2}">${nm}</button>`).join('')}</div>`
    + h + `<ul class="foots">${p.n.map((x) => `<li>${x}</li>`).join('')}</ul></div></details></div>`;
}

function planCard(p, j) {
  const tiers = p.tiers ?? TIERS;
  const feats = [...(j > 0 && !p.noplus ? [`Everything in ${tiers[j - 1]}, plus:`] : []), ...p.f[j]];
  const [m, y] = PRICES_NOW[p.k][PLAN_KEYS[j]];
  const platform = p.k.toLowerCase();
  return col([tierCard({
    name: tiers[j], sub: p.lim[j], price: money(m), feats, button: j === 0 ? 'Start free' : `Choose ${p.choose ?? ''}${tiers[j]}`, pop: j === 2,
    href: startHref(platform, planKey(p.k, j), 'monthly'), yearPrice: money(perMonth(y)), yearPeriod: yearWords(y), yearHref: startHref(platform, planKey(p.k, j), 'annual'),
  })]);
}

/**
 * One plan card (the Price table widget) in Pricing's card look; `pop` = the highlighted one. `yearPrice` (with
 * `yearPeriod` and `yearHref`) is what it shows while the tab's switch is on Yearly.
 */
function tierCard({ name, sub, price, period = 'a month', feats, button, href = START, pop = false, yearPrice, yearPeriod, yearHref }) {
  return w('price-table', {
    name, ...(sub ? { subtitle: sub.replace(/&middot;/g, '·') } : {}), price, period,
    features: feats.map((t) => ({ text: t })), button, link: link(href),
    ...(yearPrice ? { yearPrice, yearPeriod: yearPeriod ?? period, ...(yearHref ? { yearLink: link(yearHref) } : {}) } : {}),
  }, {
    style: {
      base: { background: '#FFFFFF', radius: 16, border: { width: pop ? 2 : 1, color: pop ? UV : LINE }, ...(pop ? { boxShadow: { x: 0, y: 10, blur: 30, spread: 0, color: 'rgba(139,61,255,.14)' } } : {}), padding: pad(18) },
      parts: {
        name: { color: MID, fontSize: 15 }, subtitle: { color: MID, fontSize: 13, background: MIST, radius: 10, padding: { top: 8, right: 10, bottom: 8, left: 10 }, fontWeight: 700 },
        price: { color: MID, fontSize: 30 }, period: { color: SLATE, fontSize: 13 }, features: { color: BODY2, fontSize: 14 }, checks: { color: UV },
        button: pop ? { background: UV, color: '#FFFFFF', border: { width: 1, color: UV }, radius: 10 } : { background: '#FFFFFF', color: MID, border: { width: 1, color: '#D6DCEB' }, radius: 10 },
        ribbon: { background: UV, color: '#FFFFFF' },
      },
    },
  });
}

/** A Container widget with a CSS id (an anchor a link can open, /pricing/#arion). */
const anchored = (g, cssId) => ({ ...g, style: { ...(g.style ?? {}), cssId } });

/** One product's tab: its name and line, the four plan cards, Compare all features, and (ARION) the SEO levels. */
/** A tab's first row: the product's dot, name and line, and its Monthly / Yearly switch on the right. */
const headRow = (p) => group([
  group([dotName(p.k, p.c, { size: 16 }), text(`<p>${p.tag}</p>`, { color: SLATE, fontSize: 14 })], { dir: 'row', align: 'center', gap: 10 }),
  cycleSwitch(p.k),
], { dir: 'row', align: 'center', justify: 'between', gap: 10 });

function productPanel(p, i) {
  if (p.lines) return forgePanel(p);
  if (p.calc) return sparkPanel(p, i);
  const cards = group([0, 1, 2, 3].map((j) => planCard(p, j).widgets[0]), { dir: 'grid', gap: 14 });
  cards.options.columns = 4;
  cards.options['columns@tablet'] = 2;
  cards.options['columns@phone'] = 1;
  const kids = [
    headRow(p),
    ...(p.intro ? [text(`<p>${p.intro}</p>`, { color: SLATE, fontSize: 14, maxWidth: 820, maxWidthUnit: 'px' })] : []),
    cards,
    w('html', { code: compareHtml(p, i === 0) }, { label: `Compare all ${p.k} features` }),
  ];
  if (p.seo) {
    const seoCards = group(SEO.map(([nm, , plus, items], j) => {
      const [m, y] = PRICES_NOW.SEO[nm.toLowerCase()];
      const seoHref = (billing) => startHref('arion', null, billing, `&seo=${nm.toLowerCase()}`);
      return w('price-table', {
        name: `SEO ${nm}`, price: money(m), period: 'a month', features: [...(plus ? [plus] : []), ...items].map((t) => ({ text: t })),
        button: `Add SEO ${nm}`, link: link(seoHref('monthly')), yearPrice: money(perMonth(y)), yearPeriod: yearWords(y), yearLink: link(seoHref('annual')),
      }, { style: { base: { background: '#FFFFFF', radius: 16, border: { width: j === 1 ? 2 : 1, color: j === 1 ? UV : LINE }, padding: pad(18) },
      parts: { name: { color: MID, fontSize: 15 }, price: { color: MID, fontSize: 30 }, period: { color: SLATE, fontSize: 13 }, features: { color: BODY2, fontSize: 14 }, checks: { color: UV },
        button: j === 1 ? { background: UV, color: '#FFFFFF', border: { width: 1, color: UV }, radius: 10 } : { background: '#FFFFFF', color: MID, border: { width: 1, color: '#D6DCEB' }, radius: 10 }, ribbon: { background: UV, color: '#FFFFFF' } } } });
    }), { dir: 'grid', gap: 14 });
    seoCards.options.columns = 3;
    kids.push(anchored(group([
      kicker('Power up your search', false),
      heading('Want to rank higher? Switch on SEO tools.', { level: 'h3', size: 18 }),
      text('<p>Three levels that sit on top of ARION Standard, Pro or Business. Pick the one that fits and move up when you are ready.</p>', { color: SLATE, fontSize: 14 }),
      seoCards,
    ], { gap: 10, style: { background: MIST, radius: 16, padding: pad(20) } }), 'seo'));
  }
  return anchored(group(kids, { gap: 14 }), p.k.toLowerCase());
}

/* ── SPARK: the approved picker as Website Studio's Plan calculator ── */
/** The Leads cards (the approved 12 Nov cards, the Portal's lines in the v5 mockup's plain words), none picked. */
const LEADS_CARDS = [
  { key: 'essentials', name: 'Leads Essentials', inc: 50, sections: [['Lead Generation', ['1 search profile (category + location)', 'Search across the major business directories', 'Contact enrichment', 'IDA custom scoring model', 'Added to your SPARK contacts with tags', 'Lead inbox: accept, reject, assign', 'Basic funnel tracking']], ['SPARK Enhancements', ['Your whole contact list scored when you start', '2 ready-made follow-up sequences (email and text)', 'Lead source attribution dashboard']]] },
  { key: 'growth', name: 'Leads Growth', inc: 100, ribbon: 'Most popular', sections: [['Lead Generation', ['3 search profiles, more than one category', 'More contact detail: job title, profile, phone', 'Hot, warm and cold confidence', 'Territory routing and a do-not-contact list', 'Monthly lead performance digest']], ['SPARK Enhancements', ['AI outreach sequence builder', 'Lead scoring that learns from opens, clicks and replies', 'A/B tests for sequences', 'Ad audience sync to your ad accounts']]] },
  { key: 'authority', name: 'Leads Authority', inc: 150, sections: [['Lead Generation', ['Unlimited search profiles', 'Full contact detail', 'Your scoring model tuned every quarter', 'Competitor domain monitoring: 3 domains a month', 'Quarterly strategy session (30 min)']], ['SPARK Enhancements', ['Sales Pipeline via OLIVER Workflows', 'Call campaign builder: AI scripts and follow-up', 'Revenue attribution dashboard', 'STELLA audience intelligence', 'API and webhook sync']]] },
];
/** The plan cards on top of the volume (the approved catalog lines, short form), features only. */
export const SPARK_TIER_CARDS = [
  { key: 'standard', name: 'Standard', a3: false, lines: ['Everything in Free', 'Your own sending domain', 'Companies, custom fields, lifecycle and merge', 'Lead sources and visitor tracking', 'Scheduled sends and deliverability', 'Newsletter Studio', 'Conversations inbox for website chat', 'Starter journeys: win-back and nurture', 'Reviews hub and growth scorecard'], no: ['Texts: switch them on after sign-up'] },
  { key: 'pro', name: 'Pro', a3: true, lines: ['Everything in Standard', 'Texting, with texts in your inbox', 'Segments, auto-tags and routing', 'Landing pages, Email Studio, A/B tests', 'Full journey builder, workflows, tasks, webhooks', 'Sales pipeline, deals, forecast, proposals', 'Booking page and call list', 'Referral program and partners', 'Audiences for your ads'], no: [] },
  { key: 'business', name: 'Business', a3: true, lines: ['Everything in Pro', '360 view, health score, scoring rules', 'Journey approvals and alerts', 'Unlimited pipelines, win/loss, manager approvals', 'AI deal assistant, auto-assign, attribution', 'NPS surveys', 'More than one location', 'SPARK agent included: IDA runs your Growth plan every week'], no: [] },
];
export const SPARK_FREE_CARD = {
  lines: ['500 contacts and 1,000 emails a month', 'Contacts, lists and import', 'Forms and QR codes', 'Email campaigns and templates', 'Opens and clicks tracked', 'Replies go straight to your own email'],
  no: ['No inbox and no texts', 'Sent from a shared IDA sender with a "Sent with IDA" line'],
};
const SPARK_LINK = `${START}?platform=spark&plan={plan}&volume={step}&leads={extra}&billing={billing}`;
const SPARK_FREE_LINK = `${START}?platform=spark&plan=free&leads={extra}&billing={billing}`;

/** The SPARK picker: Website Studio's Plan calculator, its prices from the book (the IDA sign-up catalog). */
function sparkCalculator() {
  const S = PRICES_NOW.SPARK;
  const tierAi = { standard: AI_LINES[1], pro: AI_LINES[2], business: AI_LINES[3] };
  return w('plan-calculator', {
    product: 'SPARK', showCycle: false,
    showFree: true, freeName: 'Free', freePrice: '$0', freePer: 'forever, no card',
    freeLines: SPARK_FREE_CARD.lines.join('\n'), freeNo: SPARK_FREE_CARD.no.join('\n'), freeAi: AI_LINES[0],
    freeSide: 'Your own domain or Newsletter Studio: $9.99 a month each.', freeLine: 'SPARK Free: 500 contacts, 1,000 emails a month',
    stepsTitle: '1. How much you send',
    amount1: 'emails a month', short1: 'emails', amount2: 'contacts', short2: 'contacts', amount3: 'texts a month', short3: 'texts', amount3Off: 'texts a month, with Pro or Business',
    steps: S.volumes.map(([key, a1, a2, a3, monthly, yearly]) => ({ key, label: key, a1, a2, a3, monthly, yearly })),
    stepLine: 'Volume {step}',
    plansTitle: '2. Which features',
    plans: SPARK_TIER_CARDS.map((t) => ({ key: t.key, name: t.name, monthly: S.tiers[t.key][0], yearly: S.tiers[t.key][1], lines: t.lines.join('\n'), no: t.no.join('\n'), ai: tierAi[t.key], a3: t.a3 })),
    startPlan: 'pro', planLine: 'Features: {plan}',
    extrasTitle: 'Leads (optional)',
    extrasIntro: 'Verified local businesses for your outreach, on any SPARK plan, Free included. Stops at your monthly number; never charged past it.',
    extras: LEADS_CARDS.map((L) => ({ key: L.key, kicker: L.name.split(' ')[1], name: L.name, monthly: S.leads[L.key][0], yearly: S.leads[L.key][1], included: `${L.inc} leads a month`, ribbon: L.ribbon ?? '', lines: L.sections.map(([h, ls]) => [`# ${h}`, ...ls].join('\n')).join('\n') })),
    addWords: 'Add to SPARK', addedWords: 'Added to SPARK',
    extrasNote: 'Need more in a month? Buy one-time leads at $1.50 each (at least 10). They are used after your monthly leads and do not reset each month.',
    button: 'Start with SPARK {plan}', link: link(SPARK_LINK),
    freeButton: 'Start SPARK Free', freeExtraButton: 'Continue to sign up', freeLink: link(SPARK_FREE_LINK),
    note: 'You\'ll see the full price on the payment page before anything is charged.', freeNote: 'No card needed. Move to a paid plan any time.',
    source: BOOK_SOURCE,
  }, {
    label: 'SPARK plan calculator',
    options: { layout: 'calculator', accent: P.SPARK },
    style: { base: {}, parts: {
      card: { background: '#FFFFFF', border: { width: 2, color: LINE }, radius: 16, padding: pad(16) },
      cardPicked: { border: { width: 2, color: P.SPARK }, boxShadow: { x: 0, y: 8, blur: 26, spread: 0, color: 'rgba(230,74,40,.16)' } },
      name: { color: SLATE, fontSize: 12 },
      price: { color: MID, fontSize: 26 },
      features: { color: BODY2, fontSize: 13.5 },
      ai: { color: '#5B21B6' },
      step: { color: MID, fontSize: 15 },
      slider: { background: '#FFFFFF', radius: 16, padding: { top: 16, right: 18, bottom: 16, left: 18 } },
      amounts: { background: MIST, radius: 10 },
      ribbon: { background: P.SPARK, color: '#FFFFFF' },
      total: { background: MID, color: '#FFFFFF', radius: 16, padding: { top: 16, right: 18, bottom: 16, left: 18 }, boxShadow: { x: 0, y: 18, blur: 44, spread: 0, color: 'rgba(15,22,48,.25)' } },
      button: { ...PRI_LOOK, padding: { top: 13, right: 24, bottom: 13, left: 24 } },
    } },
  });
}

/** The SPARK tab: its name, line and switch, the picker, then Compare all SPARK features. */
function sparkPanel(p, i) {
  const [tm, ty] = PRICES_NOW.SPARK.tiers.pro;
  const [bm, by] = PRICES_NOW.SPARK.tiers.business;
  const vols = PRICES_NOW.SPARK.volumes;
  const heads = [['Free', '$0'], ['Standard', '+$0 on your volume'], ['Pro', `+${money(tm)} a month`, `+${money(perMonth(ty))} a month, billed yearly`], ['Business', `+${money(bm)} a month`, `+${money(perMonth(by))} a month, billed yearly`]];
  const notes = [`Volume (the slider): ${money(vols[0][4])} a month for ${vols[0][0]} up to ${money(vols[vols.length - 1][4])} for ${vols[vols.length - 1][0]}. Yearly is 10% off. No setup fee.`, ...p.n];
  return anchored(group([
    headRow(p),
    text(`<p>${p.intro}</p>`, { color: SLATE, fontSize: 14, maxWidth: 820, maxWidthUnit: 'px' }),
    sparkCalculator(),
    w('html', { code: compareHtml({ ...p, heads, n: notes }, i === 0) }, { label: `Compare all ${p.k} features` }),
  ], { gap: 14 }), p.k.toLowerCase());
}

/* ── ARGUS and FORGE (Brandon, 15 Nov 2026: "the ARGUS and FORGE pricing pieces are still missing and you have the
 * placeholders for them"). Numbers and words copied from the pricing v5 mockup and its scope (knowledge-base
 * walks/MOCKUP_GETIDA_PRICING_v5_2026-11-15.html, projects/SCOPE_GETIDA_PRICING_v5_2026-11-15.md), its
 * recommendations taken as drawn: ARGUS Q4 and Q5, FORGE Q6 to Q12 (IT Solutions off Pricing). "free call" is
 * "discovery call" (Brandon, 15 Nov 2026: calls are not always free). ── */
const SOON = ' (coming soon)';
const EXTRA_APP = '+$15/mo each.';
export const ARGUS = {
  k: 'ARGUS', c: P.ARGUS, tag: 'Workflows, webhooks and your outside apps',
  intro: 'ARGUS runs the routine for you and connects your outside apps, so IDA and your products can reach them. Your highest plan on any product already includes ARGUS at the same level.',
  choose: 'ARGUS ',
  lim: ['With every IDA account', '3 workflows switched on', '10 workflows switched on &middot; Included with any Pro plan', '50 workflows switched on &middot; Included with any Business plan'],
  f: [['Workflow templates, ready to use', 'Automations: every setting that runs on its own, in one list', 'Needs you: everything waiting for your OK', 'A health watch over your whole business', 'The accounts your products connect: Google, Bing, Stripe and your lead sources'],
    ['Build your own workflows in the Workflow Builder', 'Steps that need no product: business hours, notify me, start another workflow', `1 outside app${SOON}`, 'No task counting'],
    [`3 outside apps${SOON}`, 'ARGUS agent: switch it on for $10/mo'],
    ['Webhook connections: another system starts a workflow, or a workflow calls another system', `10 outside apps${SOON}`, 'ARGUS agent included']],
  headNotes: [null, null, 'or with any Pro plan', 'or with any Business plan'],
  t: [['Workflows', [
    ['Workflow templates', null, 'Y', 'Y', 'Y', 'Y'],
    ['Workflows switched on at once', null, '-', '3', '10', '50'],
    ['Steps that need no product (business hours, notify me, start another workflow)', null, '-', 'Y', 'Y', 'Y'],
    ['Needs you and History', null, 'Y', 'Y', 'Y', 'Y'],
    ['Task or run counting', 'Runs are not counted. Fair use applies.', 'None', 'None', 'None', 'None']]],
  ['Automations and health', [
    ['Automations list', null, 'Y', 'Y', 'Y', 'Y'],
    ['Health watch, Trends and Intelligence', null, 'Y', 'Y', 'Y', 'Y']]],
  ['Connections', [
    ['Accounts your products connect: Google, Bing, Stripe, lead sources', null, 'Y', 'Y', 'Y', 'Y'],
    ['Outside apps (QuickBooks, Google Sheets, an outside website)', 'Coming soon. Each connection is kept in sync and watched for you.', '-', '1', '3', '10'],
    ['Another outside app', null, '-', EXTRA_APP, EXTRA_APP, EXTRA_APP],
    ['Webhook connections in and out', null, '-', '-', '-', 'Y'],
    ['SPARK event webhooks and delivery log', 'Part of SPARK Pro and Business.', '-', '-', 'With SPARK Pro', 'With SPARK Business']]],
  ['AI', [
    ['ARGUS agent', null, '-', '-', '+Add to Pro any time for $10/mo.', 'Y'],
    ['AI steps in a workflow', 'Use your IDA AI allowance, never an ARGUS charge.', 'Y', 'Y', 'Y', 'Y']]]],
  n: ['Pro and Business are included with any product\'s Pro or Business plan, the same way workflows are today.'],
};

/** FORGE: each line is its own software with its own price; each card group is { title?, soon?, cards, pop, note? }. */
const talk = '/about/#contact';
export const FORGE = {
  k: 'FORGE', c: P.FORGE, tag: 'Software built for you, on the same platform',
  intro: 'Each FORGE line is its own software with its own price. Built and supported with our sister company, Intelligent Analytics.',
  lines: [
    { id: 'hestia', kicker: 'For nonprofits', name: 'HESTIA for Nonprofits', cycle: 'HESTIA', book: 'HESTIA',
      words: 'Case management, volunteers, funders, grants and fundraising in one place. One price for your whole organization.',
      groups: [{ pop: 0, button: 'Talk to us', href: talk, note: 'More staff users: $15 a month each.', cards: [
        { n: 'Standard', key: 'standard', lim: '5 staff users, volunteers free', f: ['Clients and case notes', 'Assistance awards and services', 'Providers and volunteers', 'Funders and grant applications'] },
        { n: 'Pro', key: 'pro', lim: '10 staff users, volunteers free', plus: 'Everything in Standard, plus:', f: ['Fundraising: people and donations', 'Campaigns, funds and pledges', 'Recurring gifts and IRS-rule acknowledgements', 'Donations on your website with IDA Shop'] },
        { n: 'Premium', key: 'premium', lim: '25 staff users, volunteers free', plus: 'Everything in Pro, plus:', f: [`A client intake portal${SOON}`, `Volunteer self-service${SOON}`, `Referrals between agencies${SOON}`, `More than one program, finer user roles${SOON}`] },
      ] }] },
    { id: 'data', kicker: 'Your numbers in one place', name: 'Custom Data Solutions',
      words: 'Your own database, your outside apps connected through ARGUS, and the reports you actually need. Run it yourself, or have it built and kept running for you.',
      groups: [
        { title: 'FORGE Database', soon: true, pop: 1, button: 'Tell me when it is ready', href: talk, note: 'A busy hour is an hour your database is awake and working. More busy hours $1.75 each; more storage $0.40 a GB a month.', cards: [
          { n: 'Starter', p: '$19', lim: '2 GB, 10 busy hours a month', f: ['Tables from a template or your spreadsheet', 'A spreadsheet-style grid with history and undo', 'Forms that add rows', 'Saved views, reports, Excel and CSV export'] },
          { n: 'Standard', p: '$79', lim: '10 GB, 40 busy hours a month', plus: 'Everything in Starter, plus:', f: ['Your IDA data copied in for reporting', 'Read-only SQL for the one person who knows it'] },
          { n: 'Pro', p: '$299', lim: '32 GB, 160 busy hours a month', plus: 'Everything in Standard, plus:', f: ['Change data with SQL, for an admin', 'Connect Excel and Power BI directly'] },
        ] },
        { title: 'Built for you', pop: -1, button: 'Book a discovery call', href: IA_CONTACT, cards: [
          { n: 'Data setup', p: 'from $2,500', per: 'one time', f: ['We agree the 5 to 10 questions your numbers must answer', 'Your outside apps connected and cleaned', 'One customer list, one definition of revenue', 'Your first five reports, then a handover'] },
          { n: 'Data care', p: 'from $299', f: ['Connections watched and fixed', 'New reports as your questions change', 'A monthly review of what the numbers say'] },
        ] },
      ] },
    { id: 'visual-analytics', kicker: 'Your own dashboards', name: 'IDA Visual Analytics', soon: true,
      words: 'Dashboards you build yourself, across every IDA product and your outside data. Click a chart to filter the rest; click again for the detail. Your whole team included. Every product\'s Insights stays free; this is for the dashboards that are yours.',
      groups: [{ pop: 1, button: 'Tell me when it is ready', href: talk, cards: [
        { n: 'Standard', p: '$49.99', lim: 'Up to 10 dashboards', f: ['Dashboards on your IDA data, every product you have', 'Filters, slicers and click-to-drill', 'Your whole team can view', 'A dashboard emailed on a schedule'] },
        { n: 'Pro', p: '$149.99', lim: 'Unlimited dashboards', plus: 'Everything in Standard, plus:', f: ['Your outside data, from your FORGE Database', 'Ask IDA for a chart (uses your IDA AI allowance)', 'Read-only share links'] },
        { n: 'Business', p: '$399.99', lim: 'Unlimited dashboards', plus: 'Everything in Pro, plus:', f: ['Embed a dashboard on your website', 'Your brand on every dashboard', 'Who sees which rows, per team member'] },
      ] }] },
  ],
};

/** The FORGE tab: its name and line, the sister company's tag, then each line in a Mist panel (as the SEO levels). */
function forgePanel(p) {
  // A line with a book (HESTIA) takes its prices from it, a month and a year; the others are project or coming-soon
  // prices that do not change with the switch ("from $2,500").
  const cardGrid = (g, L) => {
    const grid = group(g.cards.map((c, j) => {
      const [m, y] = L.book ? PRICES_NOW[L.book][c.key] : [null, null];
      return tierCard({
        name: c.n, sub: c.lim, price: L.book ? money(m) : c.p, period: c.per ?? 'a month',
        feats: [...(c.plus ? [c.plus] : []), ...c.f], button: g.button, href: g.href, pop: j === g.pop,
        ...(L.book ? { yearPrice: money(perMonth(y)), yearPeriod: yearWords(y) } : {}),
      });
    }), { dir: 'grid', gap: 14 });
    grid.options.columns = 3;
    grid.options['columns@tablet'] = g.cards.length === 2 ? 2 : 1;
    grid.options['columns@phone'] = 1;
    return grid;
  };
  const subTitle = (words, isSoon) => (isSoon ? group([heading(words, { level: 'h4', size: 15, weight: 700 }), soon('Coming soon')], { dir: 'row', gap: 10, align: 'center' }) : heading(words, { level: 'h4', size: 15, weight: 700 }));
  const lineBox = (L) => anchored(group([
    kicker(L.kicker, false),
    L.soon ? group([heading(L.name, { level: 'h3', size: 18 }), soon('Coming soon')], { dir: 'row', gap: 10, align: 'center' })
      : L.cycle ? group([heading(L.name, { level: 'h3', size: 18 }), cycleSwitch(L.cycle)], { dir: 'row', gap: 10, align: 'center', justify: 'between' })
        : heading(L.name, { level: 'h3', size: 18 }),
    text(`<p>${L.words}</p>`, { color: SLATE, fontSize: 14 }),
    ...L.groups.flatMap((g) => [
      ...(g.title ? [subTitle(g.title, g.soon)] : []),
      cardGrid(g, L),
      ...(g.note ? [text(`<p>${g.note}</p>`, { color: SLATE, fontSize: 13 })] : []),
    ]),
  ], { gap: 10, style: { background: MIST, radius: 16, padding: pad(20) } }), L.id);
  // FORGE's switch sits on HESTIA, the one FORGE line with a monthly and a yearly price.
  return anchored(group([
    group([dotName(p.k, p.c, { size: 16 }), text(`<p>${p.tag}</p>`, { color: SLATE, fontSize: 14 })], { dir: 'row', align: 'center', gap: 10 }),
    text(`<p>${p.intro}</p>`, { color: SLATE, fontSize: 14, maxWidth: 820, maxWidthUnit: 'px' }),
    iaChip('Custom builds with our sister company Intelligent Analytics'),
    ...p.lines.map(lineBox),
  ], { gap: 14 }), p.k.toLowerCase());
}

/* ── the IDA AI pricing grid (v4, decided 15 Nov 2026): models across, usage levels down ── */
/**
 * Each level is described by what it fits, never by units (no points, no tokens). Free and Advanced Lite carry
 * the plan's own examples; the others are said as "times" the room of a smaller level (the mockup's default
 * for its question 2). Prices are a month, for the whole business. A null cell = not offered.
 */
export const IDA_MODELS = [
  { name: 'IDA Basic', line: 'Reads and answers. On every plan.', color: AQUA },
  { name: 'IDA Advanced', line: 'Writes, and runs agents you schedule.', color: UV },
  { name: 'IDA Ultra', line: 'Deep analysis. Comes to you.', color: LILAC, soon: !ULTRA_LIVE },
];
export const IDA_LEVELS = [
  { name: 'Free', fits: 'About 100 questions and 10 insights a month.', cells: [{ price: '$0', inc: 'Free and Standard plans' }, null, null] },
  { name: 'Lite', fits: '5 times the room of Free.', cells: [{ price: '$5' }, { price: '$29', inc: 'Pro plans', fit: 'Fits about 12 blog posts with images, plus about 20 conversations, a month.' }, null] },
  { name: 'Standard', fits: 'Twice the room of Lite.', cells: [{ price: '$10' }, { price: '$49' }, { price: '$149', inc: 'Business plans' }] },
  { name: 'Extra', fits: '4 times the room of Lite.', cells: [{ price: '$19' }, { price: '$79' }, { price: '$179' }] },
  { name: 'Max', fits: '10 times the room of Lite.', cells: [{ price: '$39' }, { price: '$119' }, { price: '$219' }] },
];
/** What the plans include (the grid's "Included on" cells, said in words). */
export const IDA_INCLUDED = [
  ['Free and Standard plans', 'IDA Basic, Free usage'],
  ['Pro plans', 'IDA Advanced, Lite usage'],
  ['Business plans', ULTRA_LIVE ? 'IDA Ultra, Standard usage' : 'IDA Ultra (coming soon), Standard usage'],
];

const GRID_LINE = 'rgba(160,170,255,.14)';
/** One cell of the grid: a Container with the grid's top line (none on the heading row). */
const gridCell = (kids, { head = false, topColor, label } = {}) => ({
  ...group(kids, { gap: 3, style: {
    padding: pad(14),
    ...(head ? { background: 'rgba(255,255,255,.04)' } : {}),
    // The heading row: each model's color as a 3 px top line (AMBIENT EFFECT E9: its glow). Other rows: the grid line.
    ...(topColor ? { boxShadow: { x: 0, y: 3, blur: 0, spread: 0, color: topColor, inset: true } } : head ? {} : { boxShadow: { x: 0, y: 1, blur: 0, spread: 0, color: GRID_LINE, inset: true } }),
  } }),
  ...(label ? { label } : {}),
});
const levelHead = (L) => [heading(L.name, { level: 'p', size: 15, weight: 700, color: '#FFFFFF' }), text(`<p>${L.fits}</p>`, { color: ONDARK, fontSize: 12.5 })];
const modelHead = (m) => [
  heading(m.name, { level: 'p', size: 17, weight: 800, color: '#FFFFFF' }),
  text(`<p>${m.line}</p>`, { color: ONDARK, fontSize: 12.5 }),
  ...(m.soon ? [text('<p><strong>Coming soon</strong></p>', { color: '#E4D3FF', fontSize: 10.5, letterSpacing: 0.5, textTransform: 'uppercase', border: { width: 1, color: 'rgba(228,211,255,.7)', style: 'dashed' }, radius: 999, padding: { top: 1, right: 8, bottom: 1, left: 8 }, widthMode: 'inline', margin: { top: 6, right: 0, bottom: 0, left: 0 } })] : []),
];
/** A price cell: the price and "a month", then "Included on ..." (Ice-to-Aqua pill) and what it fits. */
const priceCell = (c, ultra) => (c ? [
  group([(() => { const h = heading(c.price, { level: 'p', size: 24, weight: 800, color: ultra ? '#E4D3FF' : '#FFFFFF' }); h.style.base.widthMode = 'inline'; return h; })(), text('<p>a month</p>', { color: ONDARK, fontSize: 12, padding: { top: 0, right: 0, bottom: 3, left: 0 }, widthMode: 'inline' })], { dir: 'row', gap: 5, align: 'end', wrap: false }),
  ...(c.inc ? [text(`<p><strong>Included on ${c.inc}</strong></p>`, { color: DEEP, fontSize: 11, letterSpacing: 0.3, background: AQUA, gradient: { from: ICE, to: AQUA, angle: 90 }, radius: 999, padding: { top: 2, right: 9, bottom: 2, left: 9 }, widthMode: 'inline', margin: { top: 6, right: 0, bottom: 0, left: 0 } })] : []),
  ...(c.fit ? [text(`<p>${c.fit}</p>`, { color: ICE, fontSize: 12.5, margin: { top: 6, right: 0, bottom: 0, left: 0 } })] : []),
] : [text('<p>Not offered</p>', { color: '#6F7A99', fontSize: 13 })]);

/** Wide screens: the grid as Containers, four across (the level, then the three models). Hidden on a phone. */
function idaGridWide() {
  const cells = [
    gridCell([heading('Usage level', { level: 'p', size: 17, weight: 800, color: '#FFFFFF' }), text('<p>Sized by what it fits</p>', { color: ONDARK, fontSize: 12.5 })], { head: true }),
    ...IDA_MODELS.map((m) => gridCell(modelHead(m), { head: true, topColor: m.color })),
    ...IDA_LEVELS.flatMap((L) => [gridCell(levelHead(L)), ...L.cells.map((c, j) => gridCell(priceCell(c, j === 2), { label: `${L.name} on ${IDA_MODELS[j].name}` }))]),
  ];
  const g = w('group', {}, {
    label: 'IDA AI grid: models across, levels down',
    options: { direction: 'grid', columns: 4, 'columns@tablet': 4, gap: 0 },
    children: cells,
    style: {
      base: { background: 'rgba(11,16,32,.55)', border: { width: 1, color: 'rgba(160,170,255,.25)' }, radius: 16, boxShadow: { x: 0, y: 20, blur: 60, spread: 0, color: 'rgba(0,0,0,.35)' } },
      hideOn: { phone: true },
    },
  });
  return g;
}

/** A phone: one model at a time, picked with tabs (the mockup's model picker), each level a row. */
function idaGridPhone() {
  const panels = IDA_MODELS.map((m, j) => {
    const rows = IDA_LEVELS.map((L) => {
      const r = w('group', {}, { options: { direction: 'grid', columns: 2, 'columns@phone': 2, gap: 10 }, children: [group(levelHead(L), { gap: 2 }), group(priceCell(L.cells[j], j === 2), { gap: 3 })] });
      r.style = { base: { padding: { top: 12, right: 12, bottom: 12, left: 12 }, boxShadow: { x: 0, y: 1, blur: 0, spread: 0, color: GRID_LINE, inset: true } } };
      return r;
    });
    return group([group(modelHead(m), { gap: 3, style: { padding: pad(12), background: 'rgba(255,255,255,.04)', boxShadow: { x: 0, y: 3, blur: 0, spread: 0, color: m.color, inset: true } } }), ...rows], { gap: 0, style: { background: 'rgba(11,16,32,.55)', border: { width: 1, color: 'rgba(160,170,255,.25)' }, radius: 16 } });
  });
  return w('tabs', { items: IDA_MODELS.map((m, j) => ({ title: m.name.replace('IDA ', ''), panel: panels[j].id })) }, {
    label: 'IDA AI grid on a phone: one model at a time',
    options: { align: 'stretch' },
    children: panels,
    style: {
      base: {},
      hideOn: { desktop: true, tablet: true },
      parts: {
        tablist: { gap: 6, border: { width: 0, color: 'transparent' }, margin: { top: 0, right: 0, bottom: 12, left: 0 } },
        tab: { background: 'rgba(255,255,255,.04)', color: '#EAF0FF', border: { width: 1, color: 'rgba(255,255,255,.25)' }, radius: 8, padding: { top: 8, right: 2, bottom: 8, left: 2 }, fontWeight: 600, fontSize: 12.5 },
        tabActive: { background: UV, color: '#FFFFFF', border: { width: 1, color: UV } },
      },
    },
  });
}

/** The sample meter (v4 .meter): how the app shows this month's AI usage. Its numbers and date are a sample. */
function sampleMeter() {
  return col([
    text('<p><strong>Illustration &middot; sample, not real data</strong></p>', { color: SLATE, fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', border: { width: 1, color: ONDARK, style: 'dashed' }, radius: 999, padding: { top: 2, right: 9, bottom: 2, left: 9 }, widthMode: 'inline', alignSelf: 'start' }),
    group([heading('AI usage this month', { level: 'p', size: 15, weight: 700 }), text('<p>IDA Advanced &middot; Lite</p>', { color: SLATE, fontSize: 12.5 })], { dir: 'row', justify: 'between', align: 'center', gap: 8 }),
    // AMBIENT EFFECT E7 (the bar fills from empty, 2.2 s) belongs here.
    w('progress-bar', { label: 'AI usage this month (sample): 84% used', value: 84, showValue: false }, {
      label: 'Sample meter, 84% used',
      style: { base: {}, parts: {
        label: { hidden: true },
        track: { height: 12, radius: 999, background: '#E9ECF5' },
        bar: { background: UV, gradient: { from: AQUA, via: UV, to: '#E4572E', angle: 90 }, boxShadow: { x: 0, y: 0, blur: 12, spread: 0, color: 'rgba(139,61,255,.5)' } },
      } },
    }),
    group([text('<p>84% used</p>', { color: SLATE, fontSize: 12.5 }), text('<p>16% left this month</p>', { color: SLATE, fontSize: 12.5 })], { dir: 'row', justify: 'between', gap: 8 }),
    w('alert', { title: '', body: '<p>You\'re getting close to your monthly limit. At this rate you\'ll run out on November 27.</p>' }, {
      options: { kind: 'warning' },
      style: { base: { background: '#FFF6EC', border: { width: 1, color: '#F6D2A8' }, radius: 10, color: '#5A3A12', fontSize: 13.5, padding: { top: 10, right: 12, bottom: 10, left: 12 } } },
    }),
  ], { span: 7, style: { base: { background: '#FFFFFF', radius: 16, padding: { top: 16, right: 18, bottom: 16, left: 18 }, gap: 10, boxShadow: { x: 0, y: 18, blur: 50, spread: 0, color: 'rgba(0,0,0,.35)' } } } });
}

function pricing() {
  // One product at a time, picked with tabs (the mockup's product tabs; gap G10, built 12 Nov 2026: a Tabs
  // widget whose tabs hold widgets). /pricing/#arion, #spark, #oliver, #stella, #argus, #forge and #seo open their tab.
  const tabbed = [...PRODUCTS, ARGUS, FORGE];
  const panels = tabbed.map((p, i) => productPanel(p, i));
  const tabs = w('tabs', { items: tabbed.map((p, i) => ({ title: p.k, panel: panels[i].id })) }, {
    label: 'Product tabs',
    children: panels,
    style: {
      base: {},
      parts: {
        tablist: { gap: 8, border: { width: 0, color: 'transparent' }, margin: { top: 0, right: 0, bottom: 18, left: 0 } },
        tab: { background: '#FFFFFF', color: MID, border: { width: 1, color: '#D6DCEB' }, radius: 999, padding: { top: 8, right: 16, bottom: 8, left: 16 }, fontFamily: 'heading', fontWeight: 700, fontSize: 13, letterSpacing: 0.8 },
        tabActive: { background: MID, color: '#FFFFFF', border: { width: 1, color: MID }, boxShadow: { x: 0, y: 0, blur: 0, spread: 3, color: 'rgba(139,61,255,.2)' } },
      },
    },
  });
  // ARGUS and FORGE have their own tabs with their prices (Brandon, 15 Nov 2026: "the ARGUS and FORGE pricing pieces
  // are still missing"), in place of v4's placeholder box at #argus-forge.
  const plans = band('Plans by product', [col([tabs], { style: { base: { gap: 18 } } })]);
  plans.style.base.padding.top = 24;

  // The two discounts (v4 .save).
  const save = (bold, words) => text(`<p><strong>${bold}</strong> ${words}</p>`, { color: '#EAF0FF', fontSize: 13, fontWeight: 600, background: 'rgba(34,195,214,.12)', border: { width: 1, color: 'rgba(34,195,214,.45)' }, radius: 999, padding: { top: 5, right: 12, bottom: 5, left: 12 }, widthMode: 'inline' });
  const discounts = group([save('5% off', 'with two or more products, automatically'), save('10% off', 'when you pay yearly')], { dir: 'row', gap: 8, align: 'center' });

  // IDA AI pricing (v4, replaces v3's IDA level cards and the data-plan ladder).
  const incl = w('group', {}, {
    label: 'What your plans include',
    options: { direction: 'grid', columns: 3, gap: 12 },
    children: IDA_INCLUDED.map(([who, what]) => group([heading(who, { level: 'p', size: 15, weight: 700, color: '#FFFFFF' }), text(`<p>${what}</p>`, { color: NAVTXT, fontSize: 14 })], { gap: 3, style: { background: 'rgba(255,255,255,.05)', border: { width: 1, color: 'rgba(160,170,255,.22)' }, radius: 14, padding: { top: 14, right: 16, bottom: 14, left: 16 } } })),
  });
  const idaBand = band('IDA AI pricing', [col([
    kicker('IDA AI pricing', true),
    heading('Your AI model, at the level you use.', { level: 'h2', size: 30, color: '#FFFFFF', phone: { fontSize: 22 } }),
    lead('One AI allowance for your whole business, shared by every product and everyone on your team. Your plans already include a model and a level. Step up either one when you want more.', true),
    subh('What your plans include'),
    incl,
    lead('Your highest plan on any product sets both. Example: ARION Pro with SPARK Free gives your whole business IDA Advanced with Lite usage.', true, { fontSize: 14 }),
    subh('Every model, every level, a month'),
    idaGridWide(),
    idaGridPhone(),
    ul(['IDA Basic runs on IDA\'s own <a href="/#intelligence-layer">Intelligence Layers</a>, the AI built into every product.', 'Help and how-to answers never use your allowance.','What a level fits depends on the model: Basic reads and answers, Advanced and Ultra also write, and Ultra\'s deep analysis comes out of the same allowance.', 'Prices are a month, for your whole business.'], { color: ONDARK, fontSize: 13 }),
  ], { style: { base: { gap: 16 } } })], { tone: 'deep', anchor: 'ida-pricing' });
  idaBand.style.base.padding.bottom = 16;
  const meterBand = band('Sample usage meter', [
    col([
      subh('No points, no tokens, no math'),
      heading('One meter, and a heads-up before you run low.', { level: 'h3', size: 22, color: '#FFFFFF', phone: { fontSize: 19 } }),
      lead('You never count anything. The app shows how much of this month\'s AI usage is gone, and when you\'re getting close it tells you the day you\'ll run out at your current pace.', true, { fontSize: 15 }),
    ], { span: 5, style: { base: { gap: 10 } } }),
    sampleMeter(),
  ], { tone: 'deep', align: 'center' });
  meterBand.style.base.padding.top = 16;
  meterBand.style.base.gap = 22;

  return page('pricing', 'Pricing', 'pricing', [
    // v5 (15 Nov 2026): "Four plans on every product" is no longer true (SPARK, ARGUS, FORGE).
    pageHeaderBand('Pricing', 'Start free. Pay for what you use. AI on every plan.', 'ARION, OLIVER and STELLA each have four plans, from Free. SPARK is priced by how much you send, plus the features you want. ARGUS comes with your plans, and FORGE is software built for you. Pay monthly or yearly.', { hl: 'AI on every plan.', extra: [discounts] }),
    plans,
    idaBand,
    meterBand,
    ctaBand('Every product starts free.'),
  ], { seoTitle: 'Pricing: start free, pay monthly or yearly | IDA AI', description: 'Start free, pay for what you use: ARION, OLIVER and STELLA from Free, SPARK by how much you send, plus ARGUS and FORGE. Pay yearly to save 10%.' });
}

function agencies() {
  const hero = band('Hero', [col([
    kicker('For agencies', true),
    drawIn(highlight(heading('Sell IDA as your own software.', { level: 'h1', size: 48, color: '#FFFFFF', weight: 800, spacing: -1, phone: { fontSize: 32 } }), 'your own software.')),
    lead('Resell the whole platform under your name. Your logo, your colors, your address, your prices. Your clients log in to your brand, and you keep the relationship.', true, { fontSize: 17 }),
    btnRow([priBtn('Become a partner', '#partner'), ghostBtn('See how white label works', '#white-label')]),
  ], { style: { base: { gap: 18 } } })], { tone: 'dark', padY: 48 });
  hero.style.base.padding.bottom = 56;
  aurora(hero);
  return page('agencies', 'For agencies', 'agencies', [
    hero,
    titleBand('Two ways', { kicker: 'Two ways to work with us', title: 'Resell it, or make it yours', anchor: 'white-label' }),
    ...cardsBand('Agency cards', [
      card([heading('Resell IDA', { level: 'h3', size: 17, weight: 800, spacing: 1 }), text('<p>Sell IDA to your clients and run it for them</p>', { color: SLATE, fontSize: 13 }), ul(['Set up and manage every client from one agency login', 'Switch into a client\'s account to do the work', 'Sell your own services on top: SEO, ads, content'])], UV),
      card([heading('White label', { level: 'h3', size: 17, weight: 800, spacing: 1 }), text('<p>Your brand on everything the client sees</p>', { color: SLATE, fontSize: 13 }), ul(['Your name, logo and colors in the app', 'Your own address for the app and for client sites', 'Emails and documents carry your brand'])], AQUA),
      card([heading('You keep the relationship', { level: 'h3', size: 17, weight: 800, spacing: 1 }), text('<p>Your clients stay your clients</p>', { color: SLATE, fontSize: 13 }), ul(['You set the price and send the bill', 'Ask IDA works for your team and your clients', 'The how-to library is there for both of you'])], MID),
    ]),
    titleBand('How it works', { title: 'How it works', tone: 'mist' }),
    ...cardsBand('Agency steps', [
      stepCard('01', 'Apply', 'Tell us about your agency.'),
      stepCard('02', 'Brand it', 'Add your logo, colors and address.'),
      stepCard('03', 'Add clients', 'Create each client and pick their products.'),
      stepCard('04', 'Run and grow', 'Do the work, or let IDA draft it for your OK.'),
    ], { tone: 'mist', perRow: 4 }),
    // v4: the wording recorded when the site was built (wholesale prices are not shown), in the "Do it" look.
    trailing('Agency pricing', [text('<p><strong>Agency pricing.</strong> Partner prices and terms are set with each agency. <a href="/about/#contact">Talk to us.</a></p>', { color: INK, fontSize: 14, background: MIST, radius: 10, padding: { top: 12, right: 14, bottom: 12, left: 14 }, boxShadow: { x: 4, y: 0, blur: 0, spread: 0, color: UV, inset: true } })], 'mist'),
    (() => { const c = ctaBand('Put your name on it.', null, 'Become a partner', '/about/#contact'); c.anchor = 'partner'; return c; })(),
  ], { seoTitle: 'For agencies: resell IDA under your own brand | IDA AI', description: 'Resell IDA under your own brand: your logo, colors, address and prices. Your clients log in to your brand and you keep the relationship.' });
}

function about(img) {
  return page('about', 'About', 'about', [
    // Brandon, 15 Nov 2026: "No one cares about the logo. The about page is about how we wanted to start a smarter way
    // to do business with all your tools in one place." The story leads; the logo section is gone.
    pageHeaderBand('About IDA AI', 'A smarter way to do business.', 'We started IDA AI to put all your tools in one place: your website, customers, jobs, invoices, books and reports, with an AI inside that knows how they fit together.', { hl: 'smarter way' }),
    (() => {
      const s = band('Why we started', [
        col([
          heading('Why we started IDA AI', { level: 'h2', size: 26, phone: { fontSize: 21 } }),
          text('<p>Most owners run their business on a pile of separate tools: one for the website, one for customers and email, one for quotes and invoices, one for the books. Each has its own login and its own bill, and none of them talk to each other, so the owner ends up being the glue.</p>', { color: BODY2, fontSize: 16 }),
          text('<p>We wanted a smarter way to do business. Every tool in one place, sharing one customer list and one set of numbers, with IDA, the AI inside, doing the busywork and asking before it acts. IDA stands for Intelligence, Data &amp; Agents.</p>', { color: BODY2, fontSize: 16 }),
          text('<p><a href="/products/">See the six products</a></p>', { color: INK, fontSize: 15 }),
        ], { span: 12, style: { base: { gap: 12, maxWidth: 760 } } }),
      ]);
      s.style.base.gap = 22;
      return s;
    })(),
    // v4: the four brand pillars replace "What we believe".
    titleBand('What we stand for', { title: 'What we stand for' }),
    ...cardsBand('Pillars', [
      pillar('1', 'In your control', 'Your data stays yours. IDA asks before it acts unless you say otherwise, and always inside hard limits.', false),
      pillar('2', 'Shows its work', 'Every answer says where it came from. Bold, and never made up.', false),
      pillar('3', 'One place', 'Website, customers, jobs, books, reports and AI together. Fewer logins, less juggling.', false),
      pillar('4', 'A helpful colleague', 'Warm, direct and specific. Not a robot, and not a hype machine.', false),
    ], { perRow: 4, perRowPhone: 1 }),
    // Our story and the contact details were placeholders (gone, Brandon 15 Nov 2026; on the open-pieces plan). The
    // #contact anchor stays (Contact, Talk to us and Become a partner open it) with the two ways to reach us today.
    trailing('Contact', [
      w('anchor', { name: 'contact' }, {}),
      heading('Talk to us', { level: 'h2', size: 22 }),
      text(`<p>Ask IDA in the chat at the bottom right of any page, or reach the team through our sister company, <a href="${IA_CONTACT}">Intelligent Analytics</a>.</p>`, { color: BODY2, fontSize: 15 }),
    ]),
    // v4: Intelligent Analytics, our sister company, in its own look (it replaces v3's note).
    iaBlockAbout(),
  ], { seoTitle: 'About IDA AI: a smarter way to do business', description: 'We started IDA AI for a smarter way to do business: your website, customers, jobs, books and AI in one place, instead of tools that never talk.' });
}

const GUIDES = [
  ['Your first login: find your way around', 'Getting started &middot; video'], ['Build or update your whole website with AI', 'ARION'],
  ['SEO basics: keywords, rankings and Site Audit', 'ARION'], ['Blog and social posts in Creative Studio', 'ARION'],
  ['Create and send an email campaign', 'SPARK'], ['Run your first lead search and work the Lead Inbox', 'SPARK'],
  ['Make a quote or a proposal and send it', 'OLIVER'], ['Send an invoice and get paid', 'OLIVER'],
  ['Connect your bank and clear the Inbox', 'STELLA'], ['Run your financial reports and close the month', 'STELLA'],
  ['Ask IDA to do it', 'IDA'], ['What IDA may do', 'IDA'],
];

function howTo() {
  const guideCards = GUIDES.map(([t, s]) => col([text(`<p><a href="${HELP}">${t}</a></p>`, { color: INK, fontSize: 14 }), text(`<p>${s}</p>`, { color: SLATE, fontSize: 13 })], {
    style: { base: { background: '#FFFFFF', border: { width: 1, color: LINE }, radius: 10, padding: { top: 10, right: 12, bottom: 10, left: 12 }, gap: 2 } },
  }));
  const post = band('Launch post', [
    col([
      kicker('Blog &middot; launch post', false),
      heading('Every review you don\'t answer is a job you hand to the competitor', { level: 'h2', size: 26, phone: { fontSize: 21 } }),
      text('<p>People read your replies before they call. A fast, personal answer to every review, good or bad, tells them you show up. Most owners mean to reply and never get to it.</p>', { color: BODY2, fontSize: 15 }),
      text('<p>In IDA you don\'t have to. ARION writes a reply to each new Google review in your voice, and you approve it with one tap from your phone.</p>', { color: BODY2, fontSize: 15 }),
      text(`<p><strong>Do it in IDA:</strong> turn on Review replies in ARION, then read the 3-minute how-to "ARION basics: your Digital Presence". <a href="${START}">Start free</a></p>`, { color: INK, fontSize: 14, background: MIST, radius: 10, padding: { top: 12, right: 14, bottom: 12, left: 14 }, boxShadow: { x: 4, y: 0, blur: 0, spread: 0, color: UV, inset: true } }),
    ], { span: 8, style: { base: { gap: 10 } } }),
    col([
      text('<p><strong>In this post</strong></p><p>Why replies win jobs</p><p>What to say to a bad review</p><p>Do it in IDA</p>', { color: INK, fontSize: 14, lineHeight: 1.9 }),
      button('Start free', START, { size: 's' }),
    ], { span: 4, style: { base: { background: '#FFFFFF', border: { width: 1, color: LINE }, radius: 12, padding: pad(14), gap: 8, alignSelf: 'start' } } }),
  ], { tone: 'mist', anchor: 'blog' });
  post.style.base.gap = 22;
  return page('how-to', 'How-to library', 'how-to', [
    // No Aurora here: this title band is white, and even dimmed evenly the light took its Ultraviolet kicker to 4.15:1 (under 4.5:1).
    titleBand('How-to library', { kicker: 'How-to library', title: 'The same guides you see inside IDA\'s Help', lead: 'Step by step, with a video for each.', level: 'h1' }),
    ...cardsBand('Guides', guideCards, { perRow: 3, perRowPhone: 1, extra: [trailing('Guide count', [text('<p>Showing 12 of the 35 guides. Every guide is in IDA\'s Help once you log in. New to IDA? <a href="/products/">See what each product does</a>.</p>', { color: SLATE, fontSize: 13 })])] }),
    // 17 Nov 2026: no "made up" line on How-to (Brandon 17 Nov: never say the demo business is made up).
    titleBand('Video series', { kicker: 'Videos', title: 'Watch IDA work, one series at a time', lead: 'Each video is a couple of minutes, with captions.', anchor: 'videos' }),
    (() => { const s = trailing('Every video', everyVideo()); s.columns[0].style.base.gap = 28; return s; })(),
    post,
  ], { seoTitle: 'How-to library: step-by-step guides and videos | IDA AI', description: 'Step-by-step guides for IDA, with a video for each: websites, SEO, email campaigns, quotes, invoices, bank feeds and Ask IDA.' });
}

// Terms and Privacy in plain words (LAUNCH_LIST_IDA_2026-11-13 item B; text in legal.mjs, shared with
// the Intelligent Analytics site). Real text, so the pages are indexed and in the sitemap.
// 16 Nov 2026: a section with an id gets an Anchor before it (getida.ai/terms/#help-improve-ida, linked from the
// Portal's IDA Learning page, getida.ai/terms/#ida-learning since 16 Nov); the first run carries the Last updated line, as before.
const legalBodies = (sections) => legalChunks(sections).flatMap((c, i) => [
  // 16 Nov 2026 (IDA Learning): a section's older anchors (#help-improve-ida, #how-ida-learns) land on it too.
  ...(c.id ? [w('anchor', { name: c.id }, {}), ...(c.aliases || []).map((a) => w('anchor', { name: a }, {}))] : []),
  text(i === 0 ? legalHtml(c.sections) : legalHtml(c.sections).replace(/^<p><em>Last updated [^<]*<\/em><\/p>/, ''), { color: BODY2, fontSize: 15, lineHeight: 1.6, maxWidth: 820 }),
]);
const legal = (pid, title, slug, lead, sections) => page(pid, title, slug, [
  pageHeaderBand('Legal', title, lead),
  trailing(title, legalBodies(sections)),
], { seoTitle: pid === 'privacy' ? 'Privacy Policy: your data is yours | IDA AI' : 'Terms of Service in plain words | IDA AI', description: pid === 'privacy' ? 'How IDA AI handles your data: it is yours, we never sell or share it, and IDA learns from activity, never from names, emails or phone numbers.' : 'The terms for using IDA AI, in plain words: your data is yours, you pay for your plan and the usage you choose, and you can cancel any time.' });

/**
 * The whole site. `images` = { mark, hero, icon, cta } image slot values (images.mjs loadImages); cta = the Start free
 * bands' logo. `prices` = the price book to use (catalog-prices.mjs readCatalogPrices), else PRICE_BOOK; `source` = the
 * words saying where it came from (the SPARK calculator keeps them, not shown on the page).
 */
export function buildSite(images, { prices, source, productPages = productPagesFromEnv() } = {}) {
  n = 0;
  PRODUCT_PAGES_ON = productPages === true || productPages === 'on';
  IMAGES = images;
  PRICES_NOW = prices ?? PRICE_BOOK;
  BOOK_SOURCE = source ?? 'Approved prices, the IDA sign-up catalog of 15 Nov 2026';
  return {
    schema: 'ia-design-site', version: 1, id: 'getida-ai', name: 'getida.ai', lang: 'en', origin: 'https://getida.ai',
    theme: THEME,
    header: header(images), footer: footer(images),
    pages: [home(images), products(), ...(PRODUCT_PAGES_ON ? PRODUCT_PAGES.map(productPage) : []), pricing(), agencies(), about(images), howTo(), legal('terms', 'Terms of Service', 'terms', 'The agreement for using IDA, in plain words.', termsSections(LEGAL_BRANDS.ida)), legal('privacy', 'Privacy Policy', 'privacy', 'Your data is yours. Here is how we look after it.', privacySections(LEGAL_BRANDS.ida))],
    settings: {
      // This website's own Brand kit (gap G2): IDA's colors and the IDA mark on getida.ai only.
      // name: the name this site goes by for search engines (lib/sitePublish/structuredData.js siteIdentity): the home
      // page's structured data says IDA AI, not Intelligent Analytics, the business the site is filed under.
      brand: { name: 'IDA AI', primary: UV, secondary: AQUA, accent: AQUA, text: INK, background: '#FFFFFF', logo: { src: images.mark.src, alt: images.mark.alt || 'IDA AI' } },
      // Site settings > Site icon: IDA's six-node mark (images.mjs siteIcon), on every page's browser tab.
      ...(images.siteIcon ? { icon: images.siteIcon } : {}),
      colors: [
        { token: '@g1', name: 'Midnight', value: MID }, { token: '@g2', name: 'Ultraviolet', value: UV }, { token: '@g3', name: 'Aqua', value: AQUA },
        { token: '@g4', name: 'Ink', value: INK }, { token: '@g5', name: 'Slate', value: SLATE }, { token: '@g6', name: 'Mist', value: MIST },
        { token: '@g7', name: 'Line', value: LINE }, { token: '@g8', name: 'Soft text on dark', value: ONDARK },
      ],
      typography: { heading: "'Sora', 'Segoe UI', system-ui, sans-serif", body: "'Inter', sans-serif", baseSize: 15 },
      buttons: { radius: 10, weight: 600, caps: false, background: UV, color: '#FFFFFF', hoverBackground: '#7A2EEA' },
      layout: { contentWidth: 1160, columnGap: 14 },
    },
  };
}

export default { buildSite, PRODUCTS, SEO, compareHtml, CMP_STYLE, PORTAL, START, IA_SITE };
