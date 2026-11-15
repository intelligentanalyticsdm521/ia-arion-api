// scripts/dev/getida-site/design.mjs: the getida.ai marketing website as a
// Website Studio design (schema 'ia-design-site', Portal src/design/schema.ts),
// built from Brandon's approved mockup v3 (knowledge-base/walks/
// MOCKUP_IDA_WEBSITE_v2_2026-11-10.html, reviewed 10 Nov 2026).
//
// Only Website Studio widgets are used, with the widget's own content slots,
// options and Style settings (what a person sets in the builder). The one
// exception is the "Compare all features" table on Pricing: no widget draws
// an expandable table with plus marks and price tooltips, so it is a Raw HTML
// block (the builder's own "html" widget), as the build brief allows.
//
// Pure: buildSite(images) returns the JSON; nothing is written here.

import { termsSections, privacySections, legalHtml, LEGAL_BRANDS } from './legal.mjs';
import { VIDEO_SERIES, videoFiles } from './videos.mjs';

const MID = '#0F1630';
const UV = '#8B3DFF';
const AQUA = '#22C3D6';
const INK = '#0B1020';
const SLATE = '#5A6478';
const MIST = '#EEF1F8';
const LINE = '#E2E6F0';
const BODY2 = '#2A3350';
const ONDARK = '#AEB8D6';
const NAVTXT = '#C9D2EE';
const P = { ARION: '#2D9CDB', SPARK: '#E64A28', OLIVER: '#FEC82C', STELLA: '#C2367F', FORGE: '#27AE7A', ARGUS: '#97CC04' };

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
// The mockup sends Start free to portal.getida.ai/start (its page 6, not built yet); today the
// Portal's sign-up starts at /pricing (/signup redirects there), so that is where it goes.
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
const IA_LINK = `<a href="${IA_SITE}">Intelligent Analytics</a>`;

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

const button = (label, href, { variant = 'primary', size = 'l', dark = false } = {}) => {
  const look = variant === 'primary' ? { background: UV, color: '#FFFFFF', border: { width: 1, color: UV }, radius: 10 }
    : dark ? { background: 'transparent', color: '#EAF0FF', border: { width: 1, color: 'rgba(255,255,255,.28)' }, radius: 10 }
      : { background: '#FFFFFF', color: MID, border: { width: 1, color: '#D6DCEB' }, radius: 10 };
  return w('button', { label, link: link(href) }, { options: { variant: variant === 'primary' ? 'primary' : 'outline', size }, style: { base: look } });
};

const group = (children, { dir = 'column', gap = 8, align, justify, wrap, style } = {}) =>
  w('group', {}, { options: { direction: dir, gap, ...(align ? { align } : {}), ...(justify ? { justify } : {}), ...(wrap === false ? { wrap: false } : {}) }, children, ...(style ? { style: { base: style } } : {}) });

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

const soon = (words) => text(`<p><strong>${words}</strong></p>`, {
  fontSize: 11, color: MID, background: MIST, border: { width: 1, color: ONDARK, style: 'dashed' }, radius: 999,
  padding: { top: 2, right: 9, bottom: 2, left: 9 }, alignSelf: 'start', widthMode: 'inline',
});

const placeholder = (title, words, dark = false) => text(`<p><strong>${title}</strong> ${words}</p>`, dark
  ? { color: NAVTXT, background: 'rgba(255,255,255,.04)', border: { width: 1, color: 'rgba(255,255,255,.3)', style: 'dashed' }, radius: 12, padding: pad(14), fontSize: 14 }
  : { color: SLATE, background: '#F5F7FC', border: { width: 1, color: ONDARK, style: 'dashed' }, radius: 12, padding: pad(14), fontSize: 14 });

const note = (html) => text(html, { color: SLATE, background: MIST, radius: 12, padding: pad(14), fontSize: 14, border: { width: 1, color: LINE } });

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
const card = (widgets, topColor, o) => col(widgets, { style: cardStyle(topColor, o) });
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
// The mockup's gradient words (.grad): Heading > Highlight these words (gap G5, built 12 Nov 2026).
const GRAD = { hlLook: 'gradient', hlFrom: '#B9F5FF', hlVia: AQUA, hlTo: UV, hlAngle: 90 };
const highlight = (wd, words) => ({ ...wd, content: { ...wd.content, highlight: words }, options: { ...wd.options, ...GRAD } });

/** A band: dark (Midnight, flipped scheme), mist, or plain white. */
const band = (label, columns, { tone = 'white', anchor, perRow, perRowPhone, padY = 44, width, align, center } = {}) => ({
  id: id('s'), label, ...(anchor ? { anchor } : {}), ...(width ? { width } : {}),
  ...(perRow ? { perRow } : {}), ...(perRowPhone ? { perRowPhone } : {}),
  ...(tone === 'dark' ? { invert: true } : {}),
  style: {
    base: {
      padding: { top: padY, bottom: padY, left: 24, right: 24 },
      ...(tone === 'dark' ? DARK_BG : tone === 'mist' ? { background: MIST } : { background: '#FFFFFF' }),
      ...(align ? { alignItems: align } : {}), ...(center ? { align: 'center' } : {}),
    },
    phone: { padding: { top: Math.round(padY * 0.8), bottom: Math.round(padY * 0.8), left: 16, right: 16 } },
  },
  columns,
});

/** A title block (kicker, heading, lead) over a row of cards: two sections, as the builder stacks them. */
const titleBand = (label, { kicker: k, title, lead: l, tone = 'white', anchor, padBottom = 12, level = 'h2' } = {}) => {
  const dark = tone === 'dark';
  const s = band(label, [col([
    ...(k ? [kicker(k, dark)] : []),
    heading(title, { level, size: 28, color: dark ? '#FFFFFF' : MID, phone: { fontSize: 22 } }),
    ...(l ? [lead(l, dark)] : []),
  ], { style: { base: { gap: 14 } } })], { tone, anchor });
  s.style.base.padding.bottom = padBottom;
  return s;
};
const cardsBand = (label, columns, { tone = 'white', perRow = 3, perRowPhone = 1, padTop = 8, extra = [] } = {}) => {
  const s = band(label, columns, { tone, perRow, perRowPhone });
  s.style.base.padding.top = padTop;
  s.style.base.gap = 14;
  return extra.length ? [s, ...extra] : [s];
};
const trailing = (label, widgets, tone = 'white') => {
  const s = band(label, [col(widgets, { style: { base: { gap: 14 } } })], { tone });
  s.style.base.padding.top = 8;
  return s;
};

const pageHeaderBand = (k, title, l) => band('Page title', [col([
  kicker(k, true),
  heading(title, { level: 'h1', size: 30, color: '#FFFFFF', phone: { fontSize: 24 } }),
  lead(l, true),
], { style: { base: { gap: 14 } } })], { tone: 'dark' });

const ctaBand = (title, words, label = 'Start free') => band('Start free', [col([
  heading(title, { level: 'h2', size: 30, color: '#FFFFFF', align: 'center', phone: { fontSize: 24 } }),
  ...(words ? [lead(words, true, { align: 'center' })] : []),
  w('buttons', { items: [{ label, link: link(START), variant: 'primary' }] }, { options: { size: 'l', align: 'center' }, style: { base: { align: 'center' } } }),
], { style: { base: { gap: 14, alignItems: 'center', align: 'center' } } })], { tone: 'dark', center: true });

/* ── the demo videos ─────────────────────────────────────────────────────── */
// Website Studio's Video widget, Source: Self hosted (Portal src/design/widgets/basic.ts, 15 Nov 2026):
// the site's own .mp4 under /videos/<series>/<file>, its poster picture and its captions file (videos.mjs
// videoFiles). Nothing loads until it is played. Each video is a card: the video over its name.
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const episodeName = (s, e, i) => `${s.title} ${Number(e.file.slice(0, 2)) || i + 1}: ${e.title}`;
const videoCard = (s, e, i) => {
  const f = videoFiles([s]).find((x) => x.file === e.file);
  const name = episodeName(s, e, i);
  return w('group', {}, {
    label: name,
    options: { direction: 'column', gap: 8 },
    children: [
      w('video', { source: 'self', file: f.mp4, poster: { src: f.poster, alt: `${name}: video` }, captions: f.vtt, title: name }, { style: { base: { radius: 10 } } }),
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
const everyVideo = () => VIDEO_SERIES.map((s) => group([
  heading(s.title, { level: 'h3', size: 17, weight: 700 }),
  text(`<p>${esc(s.blurb)}</p>`, { color: SLATE, fontSize: 14 }),
  videoGrid(s.episodes.map((e, i) => videoCard(s, e, i)), `${s.title}: videos`),
], { gap: 6 }));

/* ── the site's header and footer ───────────────────────────────────────── */
const NAV = [['Home', '/'], ['Products', '/products/'], ['Pricing', '/pricing/'], ['For agencies', '/agencies/'], ['How-to library', '/how-to/'], ['Blog', '/how-to/#blog'], ['About', '/about/']];

function header(img) {
  return [{
    // On a phone: one row, the mark beside "IDA AI", the menu button, Start free (gap G15, built 12 Nov 2026).
    id: 'site-header', tag: 'header', width: 'full', label: 'Header', invert: true, phoneLayout: 'fit',
    style: { base: { background: MID, padding: { top: 12, bottom: 12, left: 24, right: 24 }, alignItems: 'center' }, phone: { padding: { top: 10, bottom: 10, left: 16, right: 16 } } },
    columns: [
      col([
        w('site-logo', { image: img.mark, link: link('/') }, { options: { height: 30 } }),
        w('heading', { text: 'IDA AI', link: link('/') }, { options: { level: 'p' }, style: { base: { color: '#FFFFFF', fontSize: 18, fontWeight: 700, letterSpacing: 2.9, fontFamily: 'heading', margin: pad(0) } } }),
      ], { span: 2, flex: { direction: 'row', align: 'center', gap: 8, wrap: false } }),
      col([w('nav-menu', { items: NAV.map(([label, href]) => ({ label, link: link(href) })), label: 'Main' }, {
        options: { align: 'center', pointer: 'underline', breakpoint: 'tablet' },
        style: { base: {}, parts: { links: { color: NAVTXT, fontSize: 14 }, linksHover: { color: '#FFFFFF' }, linkCurrent: { color: '#FFFFFF' }, pointer: { background: AQUA }, toggle: { color: '#FFFFFF' } } },
      })], { span: 7 }),
      col([
        // Hidden on a phone (no room), and a row of the phone menu there (Also show it in the phone menu, G15).
        w('button', { label: 'Log in', link: link(`${PORTAL}/`) }, { options: { variant: 'ghost', size: 's', phoneMenu: true }, style: { base: { color: NAVTXT, background: 'transparent', border: { width: 0, color: 'transparent' } }, hideOn: { phone: true } } }),
        w('button', { label: 'Start free', link: link(START) }, { options: { variant: 'primary', size: 's' }, style: { base: { background: UV, color: '#FFFFFF', radius: 10 } } }),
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
        col([
          w('site-logo', { image: img.mark, link: link('/') }, { options: { height: 26 } }),
          w('heading', { text: 'IDA AI', link: link('/') }, { options: { level: 'p' }, style: { base: { color: '#FFFFFF', fontSize: 15, fontWeight: 700, letterSpacing: 2.4, fontFamily: 'heading', margin: pad(0) } } }),
        ], { span: 12, flex: { direction: 'row', align: 'center', gap: 8, wrap: false } }),
        col([heading('One login. One customer list. Everything in one place.', { level: 'p', size: 16, weight: 700, color: '#FFFFFF' })], { span: 12 }),
      ],
    },
    {
      id: 'site-footer-links', tag: 'footer', width: 'contained', label: 'Footer links', invert: true, perRow: 5, perRowPhone: 2,
      style: { base: { background: INK, padding: { top: 12, bottom: 18, left: 24, right: 24 }, gap: 18 }, phone: { padding: { top: 8, bottom: 14, left: 16, right: 16 } } },
      columns: [
        footLinks('Connect', [['Log in', `${PORTAL}/`], ['Start free', START], ['Ask IDA', '/#ask-ida']], [
          text('<p>Placeholder: social links, once the accounts exist</p>', { color: '#94A0BD', fontSize: 12, border: { width: 1, color: 'rgba(255,255,255,.3)', style: 'dashed' }, radius: 8, padding: { top: 6, right: 8, bottom: 6, left: 8 } }),
        ]),
        footLinks('Products', [['ARION', '/products/', 'Digital presence'], ['SPARK', '/products/', 'CRM and marketing'], ['OLIVER', '/products/', 'Jobs and payments'], ['STELLA', '/products/', 'Books'], ['ARGUS', '/products/', 'Automations'], ['FORGE', '/products/', 'Custom software'], ['View all products &rarr;', '/products/', null, 1]]),
        footLinks('Features', [['Website Studio', '/pricing/#arion'], ['Social media', '/pricing/#arion'], ['SEO tools', '/pricing/#seo'], ['CRM', '/pricing/#spark'], ['Email and text campaigns', '/pricing/#spark'], ['Quotes and proposals', '/pricing/#oliver'], ['Invoices and payments', '/pricing/#oliver'], ['Booking pages', '/pricing/#oliver'], ['Customer portal', '/pricing/#oliver'], ['IDA Shop', '/pricing/#arion'], ['Bank sync and reports', '/pricing/#stella']]),
        footLinks('For agencies', [['Resell IDA', '/agencies/'], ['White label', '/agencies/'], ['Become a partner', '/agencies/#partner'], ['See the agency program &rarr;', '/agencies/', null, 1]]),
        footLinks('Company', [['Pricing', '/pricing/'], ['How-to library', '/how-to/'], ['Blog', '/how-to/#blog'], ['About', '/about/'], ['Contact', '/about/#contact'], ['Intelligent Analytics', IA_SITE, 'Our sister company'], ['Terms of Service', '/terms/'], ['Privacy Policy', '/privacy/']]),
      ],
    },
    {
      id: 'site-footer-legal', tag: 'footer', width: 'contained', label: 'Footer legal line', invert: true,
      style: { base: { background: INK, padding: { top: 14, bottom: 22, left: 24, right: 24 }, border: { width: 0, color: INK } }, phone: { padding: { top: 12, bottom: 18, left: 16, right: 16 } } },
      columns: [
        col([text(`<p>&copy; 2026 IDA AI &middot; A sister company of ${IA_LINK}, the consulting agency &middot; [Contact placeholder: city, email and phone]</p>`, { color: ONDARK, fontSize: 13 })], { span: 8 }),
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

function home(img) {
  const hero = band('Hero', [
    col([
      kicker('IDA AI', true),
      highlight(heading('Your business, run with AI.', { level: 'h1', size: 50, color: '#FFFFFF', weight: 800, phone: { fontSize: 34 } }), 'run with AI.'),
      lead('Everything you need to run your business in one place: website, marketing, jobs, invoices and books. No more juggling separate tools. AI is built into every plan, Free included.', true, { fontSize: 17 }),
      w('buttons', { items: [{ label: 'Start free', link: link(START), variant: 'primary' }, { label: 'See how it works', link: link('/#how-it-works'), variant: 'outline' }] }, {
        options: { size: 'l', gap: 10 }, style: { base: {}, parts: {} },
      }),
      text('<p>Every Free plan is $0 a month and comes with IDA Basic. Start with one product, add the rest any time.</p>', { color: '#94A0BD', fontSize: 13 }),
    ], { span: 7, style: { base: { gap: 18 } } }),
    col([w('image', { image: img.hero }, { style: { base: { maxWidth: 460, radius: 9999, alignSelf: 'center' }, phone: { maxWidth: 300 } } })], { span: 5, style: { base: { alignItems: 'center' } } }),
  ], { tone: 'dark', align: 'center', padY: 48 });
  hero.style.base.padding.top = 40;

  const aiCards = [
    card([heading('IDA Basic', { level: 'h3', size: 17, weight: 800, spacing: 1 }), text('<p>On every plan, Free included</p>', { color: SLATE, fontSize: 13 }),
      ul(['Answers "what is an email campaign, and how do I set one up?"', 'Walks you through every screen, step by step', 'Finds the insights in your own numbers', 'Runs the tools you already have'])], AQUA),
    card([heading('IDA Advanced', { level: 'h3', size: 17, weight: 800, spacing: 1 }), text('<p>Included on Pro. Add it to Free or Standard for $29 a month.</p>', { color: SLATE, fontSize: 13 }),
      ul(['You ask, IDA writes: posts, emails and proposals', 'Plans your marketing and checks the results', 'Does the work across products, then asks for your OK', 'Uses the most capable AI models for the hard jobs'])], UV),
    card([heading('IDA Ultra', { level: 'h3', size: 17, weight: 800, spacing: 1 }), text(`<p>${ULTRA_LIVE ? 'Included on Business. Add it to any plan for $149 a month.' : 'Coming soon: included on Business, $149 a month on any other plan.'}</p>`, { color: SLATE, fontSize: 13 }),
      ul(['IDA comes to you: "No blog post in 30 days. Want me to write one?"', 'A monthly plan and report, with ideas each week', 'Does the work for your OK, like Advanced']), ...(ULTRA_LIVE ? [] : [soon('Coming soon')])], MID),
  ];

  const prodCards = [
    ['ARION', 'Get found', ['Website built and hosted for you', 'Social posts, SEO and your Google profile', 'Review replies in your voice']],
    ['SPARK', 'Win customers', ['Your customer list and pipeline', 'Email and text campaigns', 'Journeys that follow up for you']],
    ['OLIVER', 'Do the work, get paid', ['Quotes and proposals', 'Jobs and scheduling', 'Invoices, payments and booking']],
    ['STELLA', 'Know your numbers', ['Bank feeds and an expense inbox', 'Books that stay in order', 'Reports and month close']],
    ['ARGUS', 'Never drop the ball', ['Automations that run the routine', 'A watchdog over your business', 'You decide what it may do']],
    ['FORGE', 'Built for you', ['Custom software when you need it', 'HESTIA for non-profits', 'IT Solutions']],
  ].map(([k, s, items]) => card([pname(k, P[k]), text(`<p>${s}</p>`, { color: SLATE, fontSize: 13 }), ul(items)], P[k]));

  const pill = (words, on) => text(`<p><strong>${words}</strong></p>`, {
    fontSize: 12, color: on ? '#FFFFFF' : MID, background: on ? UV : '#FFFFFF', border: { width: 1, color: on ? UV : '#C3CADB' }, radius: 8,
    padding: { top: 5, right: 10, bottom: 5, left: 10 }, widthMode: 'inline',
  });
  const ask = band('Ask IDA', [
    col([
      kicker('Ask IDA', true),
      heading('Ask it once. It knows who to call.', { level: 'h2', size: 28, color: '#FFFFFF', phone: { fontSize: 22 } }),
      lead('IDA is the AI that runs across your whole business. Say what you need in plain words; IDA sends the work to the right product and shows you the result before it goes anywhere.', true),
      w('group', {}, { options: { direction: 'grid', columns: 6, 'columns@tablet': 3, 'columns@phone': 3, gap: 8 }, children: ['ARION', 'SPARK', 'OLIVER', 'STELLA', 'ARGUS', 'FORGE'].map((k) => chip(k, P[k], true)) }),
    ], { span: 6, style: { base: { gap: 12 } } }),
    col([group([
      text('<p>Make a proposal for Billy Joe for snow removal, and add sidewalk salting.</p>', { background: UV, color: '#FFFFFF', radius: 14, padding: { top: 9, right: 12, bottom: 9, left: 12 }, alignSelf: 'end', maxWidth: 88, maxWidthUnit: '%', fontSize: 14 }),
      group([
        text('<p>IDA sent this to</p>', { color: SLATE, fontSize: 12 }),
        chip('OLIVER', P.OLIVER, false),
        text('<p>I found Billy Joe in your customers. Proposal drafted: snow removal plus sidewalk salting, priced from your services. Send it?</p>', { color: INK, fontSize: 14 }),
        w('buttons', { items: [['Allow once', 'primary'], ['Always allow', 'outline'], ['Change something', 'outline'], ['No', 'outline']].map(([label, variant]) => ({ label, link: link('#ask-ida'), variant })) }, { options: { size: 'xs', gap: 6 } }),
      ], { gap: 8, style: { background: MIST, radius: 14, padding: { top: 10, right: 12, bottom: 10, left: 12 } } }),
    ], { gap: 10, style: { background: '#FFFFFF', radius: 16, padding: pad(16), boxShadow: { x: 0, y: 18, blur: 50, spread: 0, color: 'rgba(0,0,0,.35)' } } })], { span: 6 }),
  ], { tone: 'dark', anchor: 'ask-ida', align: 'center' });
  ask.style.base.gap = 22;

  return page('home', 'Home', null, [
    hero,
    titleBand('AI on every plan', { kicker: 'AI on every plan', title: 'Pick how much AI you want. Every plan starts with it.', lead: 'IDA is the AI inside every product. It comes in levels, so you start free and step up when your business needs more. Your highest plan sets your level.', tone: 'dark' }),
    ...cardsBand('IDA levels', aiCards, { tone: 'dark', padTop: 8 }),
    titleBand('Six products', { kicker: 'One place, six products', title: 'Everything a small business runs on' }),
    ...cardsBand('Product cards', prodCards),
    ask,
    titleBand('Four steps', { kicker: 'Start today', title: 'Up and running in four steps', tone: 'mist', anchor: 'how-it-works' }),
    ...cardsBand('Steps', [
      stepCard('01', 'Pick your products', 'Start with one, add the rest any time.'),
      stepCard('02', 'Finish setup in minutes', 'Your business, your brand, your website.'),
      stepCard('03', 'Ask IDA', '"Write this month\'s posts." "Who owes me money?"'),
      stepCard('04', 'Watch the how-to', 'Every screen has a guide and a video.'),
    ], { tone: 'mist', perRow: 4, perRowPhone: 1 }),
    titleBand('Trust', { kicker: 'Why owners trust it', title: 'You stay in charge' }),
    ...cardsBand('Trust cards', [
      stepCard(null, 'Your OK comes first', 'IDA drafts the work and asks before anything is sent, posted or charged.'),
      stepCard(null, 'One login, one customer list', 'Every product shares the same customers, so nothing is typed twice.'),
      stepCard(null, 'Honest about what is live', 'If a feature is not ready, the site says "coming soon".'),
    ]),
    titleBand('Watch IDA work', { kicker: 'Watch IDA work', title: 'A couple of minutes each. See IDA run a business.', lead: 'Short videos, one series per job. Every business in them is made up for the demo.', tone: 'mist', anchor: 'videos' }),
    trailing('Videos', [firstVideos(), text('<p><a href="/how-to/#videos">See every video &rarr;</a></p>', { color: UV, fontSize: 14 })], 'mist'),
    trailing('Customer stories', [placeholder('Placeholder: customer stories.', 'Real quotes from real customers go here once we have them, with their permission. Nothing is shown until then.')]),
    ctaBand('Start free today.', '$0 a month on every product\'s Free plan. Upgrade only when you need more.'),
  ], { seoTitle: 'IDA AI: your business, run with AI', description: 'IDA AI runs your website, marketing, jobs, invoices and books in one place, with AI on every plan. Start free.' });
}

function products() {
  const cards = [
    ['ARION', 'Your website and your whole digital presence', ['Website Studio: your site built and hosted for you', 'Social media: plan, schedule and post', 'SEO tools, rankings and site health', 'Google Business Profile and reviews in one place', 'Creative Studio for designs, images and media'], 'See ARION', '/pricing/#arion'],
    ['SPARK', 'CRM, outreach and marketing', ['Contacts, lists and a sales pipeline', 'Email and text campaigns', 'Journeys that follow up for you', 'Forms, QR codes and landing pages', 'B2B lead search and a growth plan'], 'See SPARK', '/pricing/#spark'],
    ['OLIVER', 'Jobs, invoices, payments and booking', ['Quotes and proposals with e-signature', 'Jobs, scheduling and dispatch', 'Invoices, payments and reminders', 'Booking pages and a customer portal', 'A crew app for the field'], 'See OLIVER', '/pricing/#oliver'],
    ['STELLA', 'Books and accounting', ['Bank statements in, or automatic bank sync', 'An expense inbox that learns', 'Books that stay in order', 'Reports, month close and a pack for your accountant'], 'See STELLA', '/pricing/#stella', 'Bill pay: planned for early 2027'],
    ['ARGUS', 'Automations and your watchdog', ['Automations that run the routine work', 'Agents that work inside each product', 'Watches for things that need you', 'You set what it may do, and what needs your OK'], 'See ARGUS', '/pricing/#argus-forge'],
    ['FORGE', 'Custom software, built for you', ['Custom software on the same platform', 'HESTIA for non-profits', 'IT Solutions'], 'Talk to us about FORGE', '/about/#contact', null, `<p>Custom builds are done with our sister company, ${IA_LINK}, the consulting agency.</p>`],
  ].map(([k, s, items, more, href, soonWords, extra]) => card([
    pname(k, P[k]), text(`<p>${s}</p>`, { color: SLATE, fontSize: 13 }), ul(items),
    ...(soonWords ? [soon(soonWords)] : []),
    ...(extra ? [text(extra, { color: SLATE, fontSize: 13 })] : []),
    w('button', { label: more, link: link(href) }, { options: { variant: 'ghost', size: 's' }, style: { base: { color: UV, padding: pad(0), margin: { top: 'auto' } } } }),
  ], P[k]));
  return page('products', 'Products', 'products', [
    pageHeaderBand('Products', 'Everything in one place. Run with AI.', 'Each product does its own job well and has its own color. IDA sits in the middle and sends every request to the right one.'),
    ...cardsBand('Product cards', cards, { padTop: 44 }),
    ctaBand('Start with one. Add the rest any time.'),
  ], { seoTitle: 'Products: website, CRM, jobs, books and AI | IDA AI', description: 'ARION, SPARK, OLIVER, STELLA, ARGUS and FORGE: six products in one place, with IDA in the middle sending every request to the right one.' });
}

/* ── pricing: copied from the mockup's data (the four catalog scopes of 10 Nov 2026, IDA Shop $9.99) ── */
const PRICES = ['$0', '$49.99', '$99.99', '$199.99'];
const TIERS = ['Free', 'Standard', 'Pro', 'Business'];
const ADV = '+Add IDA Advanced to Free or Standard any time for $29/mo. Includes the Lite data plan.';
const ULT = '+Add IDA Ultra to Free, Standard or Pro any time for $149/mo. Includes the Standard data plan.';
const ULTRA_ROW = () => (ULTRA_LIVE
  ? ['IDA Ultra: comes to you with a monthly plan and weekly ideas', null, ULT, ULT, ULT, 'Y']
  : ['IDA Ultra: comes to you with a monthly plan and weekly ideas', 'Coming soon: included on Business, $149/mo on any other plan.', 'soon', 'soon', 'soon', 'soon']);
const BIZ_AI = ULTRA_LIVE ? 'IDA Ultra and the Standard data plan' : 'IDA Advanced and the Standard data plan (IDA Ultra when it opens)';
const DATA_ROW = ['Data plan included, shared by every product', 'Your highest plan sets it. Need more? Standard $29, Extra $59 or Max $149 a month.', 'Free', 'Free', 'Lite', 'Standard'];
const STORE = 'Add 100 GB to any plan for $4.99/mo.';
const SEOT = '+Add SEO tools any time, from $49.99/mo. See the three levels below.';
const SHOP = '+Add to Free or Standard any time for $9.99/mo.';
const MBX = '+Add to any plan for $5/mo each. Limits apply.';
const BOOK = '+Add to Free or Standard any time for $14.99/mo.';
const USERS = '+Add to Standard, Pro or Business any time for $15/mo each.';
const AI = (agent, agentTip) => ['AI', [
  ['IDA Basic: answers, guided steps and insights', null, 'Y', 'Y', 'Y', 'Y'],
  ['IDA Advanced: writes, plans and does the work for your OK', null, ADV, ADV, 'Y', 'Y'],
  ULTRA_ROW(),
  DATA_ROW,
  [agent, null, '-', '-', `+${agentTip}`, 'Y']]];

export const PRODUCTS = [
  { k: 'ARION', c: P.ARION, tag: 'Websites and your whole digital presence',
    lim: ['1 website on a free IDA address', '1 website on your own domain', '1 website with staging', '3 websites'],
    f: [['Website Studio builder, up to 5 pages', 'Forms that feed your customer list', 'Google profile: connect and view', 'Social: 1 network, 10 posts a month', 'Design Studio', 'IDA Basic and the Free data plan'],
      ['Your own domain and a business mailbox', 'Full Google Business Profile and reviews', 'Facebook and Instagram, 30 days ahead', 'Google Analytics and Search Console', 'Media Library and brand voice', 'IDA Basic and the Free data plan'],
      ['Change your site by asking IDA', 'X, LinkedIn, TikTok and YouTube', 'Image Studio and AI reels', 'IDA Shop included', 'IDA Advanced and the Lite data plan'],
      ['Multiple locations', 'Several accounts per network, approvals', 'Analytics reports', 'ARION agent included', BIZ_AI]],
    t: [['Website', [
      ['Website Studio builder: pages, posts, menus, brand and layout', null, 'Up to 5 pages', 'Y', 'Y', 'Y'],
      ['Websites', null, '1', '1', '1', '3'],
      ['Another website', null, '-', '-', '-', '+Add to Business any time for $29.99/mo each.'],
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
      ['Google profile: connect and view', null, 'Y', 'Y', 'Y', 'Y'],
      ['Full Google Business Profile: locations, posts, services, performance', null, '-', 'Y', 'Y', 'Y'],
      ['Reviews in one place', null, '-', 'Y', 'Y', 'Y'],
      ['Bing Places and Apple listings', null, '-', '-', 'Y', 'Y'],
      ['Multiple locations', null, '-', '-', '-', 'Y']]],
    ['Social media', [
      ['Networks', null, '1 network', 'Facebook and Instagram', 'Adds X, LinkedIn, TikTok, YouTube', 'Several accounts per network'],
      ['Scheduling', null, '10 posts a month', '30 days ahead', '90 days ahead', 'Unlimited'],
      ['Comments and messages', null, '-', '-', 'Y', 'Y'],
      ['Approvals and CSV export', null, '-', '-', '-', 'Y'],
      ['Social analytics', null, '-', '30 days', '90 days', '90 days']]],
    ['Creative Studio', [
      ['Design Studio', null, 'Y', 'Y', 'Y', 'Y'],
      ['Media Library and brand voice', null, '-', 'Y', 'Y', 'Y'],
      ['Image Studio, background remover, AI reels', null, '-', '-', 'Y', 'Y']]],
    ['Sell online', [
      ['IDA Shop', 'Sell products and take donations on your website. Payments run through OLIVER Payments.', SHOP, SHOP, 'Y', 'Y']]],
    AI('ARION agent: SEO, Social, Blog, Reviews', 'Add to Pro any time for $10/mo.'),
    ['Insights', [
      ['Health, Trends and Reports', null, 'Y', 'Y', 'Y', 'Y'],
      ['Intelligence', null, '-', '-', 'Y', 'Y']]]],
    n: ['Free sites live on a free IDA address with a small "Built with IDA" badge, and sleep after 90 days with no visits and no logins.',
      'Buy and manage a domain through IDA: the registration cost plus $5 a year.'],
    seo: true },
  { k: 'SPARK', c: P.SPARK, tag: 'CRM, outreach and marketing',
    lim: ['500 contacts &middot; 1,000 emails a month', '2,500 contacts &middot; 10,000 emails a month', '10,000 contacts &middot; 50,000 emails a month', '25,000 contacts &middot; 150,000 emails a month'],
    f: [['Contacts, lists and import', 'Email campaigns and templates', 'Forms and QR codes', 'Conversations inbox', 'IDA Basic and the Free data plan'],
      ['Your own sending domain', 'Newsletter Studio', 'Starter journeys that follow up for you', 'Reviews hub and growth scorecard', 'IDA Basic and the Free data plan'],
      ['Full journey builder and workflows', 'Sales pipelines, deals and forecast', 'Landing pages and A/B tests', '500 texts a month', 'IDA Advanced and the Lite data plan'],
      ['Unlimited pipelines and rep forecast', 'Health scores and scoring rules', 'NPS surveys', '1,500 texts a month', 'SPARK agent included', BIZ_AI]],
    t: [['CRM', [
      ['Contacts included', null, '500', '2,500', '10,000', '25,000'],
      ['Contacts, lists and import', null, 'Y', 'Y', 'Y', 'Y'],
      ['Companies, custom fields, lifecycle, merge', null, '-', 'Y', 'Y', 'Y'],
      ['Segments, auto-tag, routing', null, '-', '-', 'Y', 'Y'],
      ['360 view, health score, scoring rules', null, '-', '-', '-', 'Y']]],
    ['Capture', [
      ['Forms and QR codes', null, 'Y', 'Y', 'Y', 'Y'],
      ['Lead sources and visitor tracking', null, '-', 'Y', 'Y', 'Y'],
      ['Landing pages', null, '-', '-', 'Y', 'Y']]],
    ['Email', [
      ['Emails a month included', null, '1,000', '10,000', '50,000', '150,000'],
      ['Campaigns and templates', null, 'Y', 'Y', 'Y', 'Y'],
      ['Your own sending domain', 'Free sends from a shared IDA sender with a "Sent with IDA" line.', '+Add to Free any time for $9.99/mo. Includes a mailbox and removes the "Sent with IDA" line.', 'Y', 'Y', 'Y'],
      ['More senders and mailboxes (sales@, admin@)', null, MBX, MBX, MBX, MBX],
      ['Scheduling and deliverability', null, '-', 'Y', 'Y', 'Y'],
      ['Newsletter Studio', null, '+Add to Free any time for $9.99/mo.', 'Y', 'Y', 'Y'],
      ['Email Studio and A/B tests', null, '-', '-', 'Y', 'Y']]],
    ['Texting and inbox', [
      ['Texts a month included', 'Each business that texts needs its own carrier registration.', '-', '+Switch on texting for Standard any time. You pay only for the texts you send; see the notes below.', '500', '1,500'],
      ['Conversations inbox', null, 'Email', 'Email and chat', 'Email, chat and texts', 'Email, chat and texts']]],
    ['Journeys and automations', [
      ['Journeys', null, '-', 'Starter: win-back, nurture', 'Full journey builder', 'Full journey builder'],
      ['Workflows, tasks and webhooks', null, '-', '-', 'Y', 'Y'],
      ['Approvals, anomaly alerts, re-score steps', null, '-', '-', '-', 'Y']]],
    ['Sales', [
      ['Pipelines, deals and forecast', null, '-', '-', '5 pipelines', 'Unlimited'],
      ['Proposals from the deal, sales booking page, call list', null, '-', '-', 'Y', 'Y'],
      ['Rep forecast, win/loss, manager approvals, auto-assign, attribution', null, '-', '-', '-', 'Y'],
      ['AI deal assistant', null, '-', '-', '-', 'Y']]],
    ['Referrals and loyalty', [
      ['Reviews hub', null, '-', 'Y', 'Y', 'Y'],
      ['Referral program and referral partners', null, '-', '-', 'Y', 'Y'],
      ['NPS surveys', null, '-', '-', '-', 'Y']]],
    ['Growth', [
      ['Growth scorecard', null, '-', 'Y', 'Y', 'Y'],
      ['Growth Strategist: first plan each month, plus a monthly review', null, '-', '-', 'Y', 'Y'],
      ['Multiple locations', null, '-', '-', '-', 'Y']]],
    AI('SPARK agent: Bulk Marketing, Promotions', 'Add to Pro any time for $10/mo.')],
    n: ['Need more room? Extra contacts are $2 per 1,000 a month and extra emails are $1 per 1,000, on any plan. No forced jump to a bigger plan.',
      'Texts: $30 per 1,000, plus carrier registration at cost.',
      'Leads: $1.50 each (minimum 10), or 50 for $49.99, 100 for $99.99, 150 for $149.99.',
      'Direct mail postcards: $1.29 each.'] },
  { k: 'OLIVER', c: P.OLIVER, tag: 'Jobs, invoices, payments and booking',
    lim: ['1 user', '1 user', '5 users', '10 users'],
    f: [['Invoices with card and bank payments', 'Proposals with e-signature', 'Automatic payment reminders', 'Customer list, shared with SPARK', 'IDA Basic and the Free data plan'],
      ['Unlimited jobs and a job board', 'Calendar and scheduling', 'Customer portal on your own domain', 'Recurring invoices', 'IDA Basic and the Free data plan'],
      ['Service plans: recurring jobs and billing', 'Crew App and time tracking', 'Booking pages included', 'Automations and auto-invoice', 'IDA Advanced and the Lite data plan'],
      ['Dispatch board, territories and routing', 'Job costing and profit', 'Contractor payouts', 'No IDA payment fee', 'OLIVER agent included', BIZ_AI]],
    t: [['Invoices and payments', [
      ['Invoices with card and bank links', null, 'Y', 'Y', 'Y', 'Y'],
      ['Deposits and partial payments', null, 'Y', 'Y', 'Y', 'Y'],
      ['Automatic payment reminders', null, 'Y', 'Y', 'Y', 'Y'],
      ['Coupons, disputes, Stripe payouts', null, 'Y', 'Y', 'Y', 'Y'],
      ['IDA payment fee', 'Charged per payment, on top of Stripe\'s own processing fee.', '0.75% + 15c, max $4', '0.5% + 10c, max $3', '15c', 'None'],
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
      ['IDA Basic: answers, guided steps and insights', null, 'Y', 'Y', 'Y', 'Y'],
      ['IDA Advanced: writes, plans and does the work for your OK', null, ADV, ADV, 'Y', 'Y'],
      ULTRA_ROW(),
      DATA_ROW,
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
    n: ['The IDA payment fee is on top of Stripe\'s own processing fee. Business pays no IDA fee.',
      'More Property Maps measurements: $4.99 per 25.'] },
  { k: 'STELLA', c: P.STELLA, tag: 'Books and accounting',
    lim: ['Import your bank statements', 'Automatic bank sync', 'Automatic bank sync', 'Automatic bank sync'],
    f: [['Bank statements in by CSV or PDF', 'Sales-tax and estimated-tax reminders', 'IDA Basic and the Free data plan'],
      ['Automatic bank sync', 'Sales-tax and estimated-tax reminders', 'IDA Basic and the Free data plan'],
      ['Automatic bank sync', 'Sales-tax and estimated-tax reminders', 'IDA Advanced and the Lite data plan'],
      ['Automatic bank sync', 'Sales-tax and estimated-tax reminders', 'AI bookkeeper agent included', BIZ_AI]],
    noplus: true,
    t: [['Bank data', [
      ['Import bank statements (CSV or PDF)', null, 'Y', 'Y', 'Y', 'Y'],
      ['Automatic bank sync', null, '+Add to Free any time for $9.99/mo.', 'Y', 'Y', 'Y']]],
    ['Taxes', [
      ['Sales-tax and estimated-tax reminders', null, 'Y', 'Y', 'Y', 'Y']]],
    AI('AI bookkeeper agent', 'Add to Pro any time for $10/mo.')],
    n: ['1099 e-filing: charged per form. Ask us for the price.',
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
  let h = `<table data-p="2"><thead><tr><th>${p.k} features</th>${TIERS.map((nm, j) => `<th class="p p${j}">${nm}<small>${PRICES[j]} a month</small></th>`).join('')}</tr></thead><tbody>`;
  for (const g of p.t) {
    h += `<tr class="g"><th colspan="5">${g[0]}</th></tr>`;
    for (const r of g[1]) {
      h += `<tr><td>${r[0]}${r[1] ? `<button type="button" class="info" data-tip="${escAttr(r[1])}" aria-label="More about this">i</button>` : ''}</td>${[2, 3, 4, 5].map((c, j) => `<td class="p p${j}">${cell(r[c])}</td>`).join('')}</tr>`;
    }
  }
  h += '</tbody></table>';
  return `${withStyle ? CMP_STYLE : ''}<div class="ida-cmp"><details><summary><span class="o">Compare all ${p.k} features</span><span class="c">Hide the full list of ${p.k} features</span><span>Every feature, plan by plan.</span></summary><div class="in">`
    + '<div class="legend"><span><span class="yes"></span>Included</span><span><span class="addm" style="cursor:default">+</span>Switch it on for this plan (hover or tap for the price)</span><span><span class="no"></span>Not on this plan</span></div>'
    + `<div class="ppick" role="group" aria-label="Plan to show">${TIERS.map((nm, j) => `<button type="button" aria-pressed="${j === 2}">${nm}</button>`).join('')}</div>`
    + h + `<ul class="foots">${p.n.map((x) => `<li>${x}</li>`).join('')}</ul></div></details></div>`;
}

function planCard(p, j) {
  const pop = j === 2;
  const feats = [...(j > 0 && !p.noplus ? [`Everything in ${TIERS[j - 1]}, plus:`] : []), ...p.f[j]];
  return col([w('price-table', {
    name: TIERS[j], subtitle: p.lim[j].replace(/&middot;/g, '·'), price: PRICES[j], period: 'a month',
    features: feats.map((t) => ({ text: t })), button: j === 0 ? 'Start free' : `Choose ${TIERS[j]}`, link: link(START),
    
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
  })]);
}

/** A Container widget with a CSS id (an anchor a link can open, /pricing/#arion). */
const anchored = (g, cssId) => ({ ...g, style: { ...(g.style ?? {}), cssId } });

/** One product's tab: its name and line, the four plan cards, Compare all features, and (ARION) the SEO levels. */
function productPanel(p, i) {
  const cards = group([0, 1, 2, 3].map((j) => planCard(p, j).widgets[0]), { dir: 'grid', gap: 14 });
  cards.options.columns = 4;
  cards.options['columns@tablet'] = 2;
  cards.options['columns@phone'] = 1;
  const kids = [
    group([dotName(p.k, p.c, { size: 16 }), text(`<p>${p.tag}</p>`, { color: SLATE, fontSize: 14 })], { dir: 'row', align: 'center', gap: 10 }),
    cards,
    w('html', { code: compareHtml(p, i === 0) }, { label: `Compare all ${p.k} features` }),
  ];
  if (p.seo) {
    const seoCards = group(SEO.map(([nm, price, plus, items], j) => w('price-table', {
      name: `SEO ${nm}`, price, period: 'a month', features: [...(plus ? [plus] : []), ...items].map((t) => ({ text: t })),
      button: `Add SEO ${nm}`, link: link(START),
    }, { style: { base: { background: '#FFFFFF', radius: 16, border: { width: j === 1 ? 2 : 1, color: j === 1 ? UV : LINE }, padding: pad(18) },
      parts: { name: { color: MID, fontSize: 15 }, price: { color: MID, fontSize: 30 }, period: { color: SLATE, fontSize: 13 }, features: { color: BODY2, fontSize: 14 }, checks: { color: UV },
        button: j === 1 ? { background: UV, color: '#FFFFFF', border: { width: 1, color: UV }, radius: 10 } : { background: '#FFFFFF', color: MID, border: { width: 1, color: '#D6DCEB' }, radius: 10 }, ribbon: { background: UV, color: '#FFFFFF' } } } })), { dir: 'grid', gap: 14 });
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

function pricing() {
  // One product at a time, picked with tabs (the mockup's product tabs; gap G10, built 12 Nov 2026: a Tabs
  // widget whose tabs hold widgets). /pricing/#arion, #spark, #oliver, #stella and #seo open their tab.
  const panels = PRODUCTS.map((p, i) => productPanel(p, i));
  const tabs = w('tabs', { items: PRODUCTS.map((p, i) => ({ title: p.k, panel: panels[i].id })) }, {
    children: panels,
    style: {
      base: {},
      parts: {
        tablist: { gap: 8, border: { width: 0, color: 'transparent' }, margin: { top: 0, right: 0, bottom: 18, left: 0 } },
        tab: { background: '#FFFFFF', color: MID, border: { width: 1, color: '#D6DCEB' }, radius: 999, padding: { top: 8, right: 16, bottom: 8, left: 16 }, fontFamily: 'heading', fontWeight: 700, fontSize: 13, letterSpacing: 0.8 },
        tabActive: { background: MID, color: '#FFFFFF', border: { width: 1, color: MID } },
      },
    },
  });
  const plans = band('Plans by product', [col([tabs])]);
  plans.style.base.padding.top = 24;
  plans.style.base.padding.bottom = 12;
  const sections = [
    pageHeaderBand('Pricing', 'Simple plans. The same four on every product.', 'Free $0, Standard $49.99, Pro $99.99 and Business $199.99 a month, per product. Pick a product to see its plans. Start free and move up when you are ready.'),
    plans,
  ];
  // IDA's levels and the data plans (Brandon, 13 Nov 2026): Free and Standard -> IDA Basic + Free data;
  // Pro -> IDA Advanced + Lite; Business -> IDA Ultra + Standard; the highest plan sets both; upgrades
  // $29 (Advanced, includes Lite) and $149 (Ultra, includes Standard); more usage Standard $29, Extra
  // $59, Max $149 a month. Prices match platform-api's catalog and oliver-api's price script.
  const priceCard = (name, price, period, line, items, { pop = false, soonWords = null } = {}) => w('price-table', {
    name, subtitle: line, price, period, features: items.map((t) => ({ text: t })), button: 'Start free', link: link(START),
  }, { style: { base: { background: '#FFFFFF', radius: 16, border: { width: pop ? 2 : 1, color: pop ? UV : LINE }, padding: pad(18) },
    parts: { name: { color: MID, fontSize: 15 }, subtitle: { color: MID, fontSize: 13, background: MIST, radius: 10, padding: { top: 8, right: 10, bottom: 8, left: 10 }, fontWeight: 700 },
      price: { color: MID, fontSize: 30 }, period: { color: SLATE, fontSize: 13 }, features: { color: BODY2, fontSize: 14 }, checks: { color: UV },
      button: pop ? { background: UV, color: '#FFFFFF', border: { width: 1, color: UV }, radius: 10 } : { background: '#FFFFFF', color: MID, border: { width: 1, color: '#D6DCEB' }, radius: 10 } } } });
  const idaCards = group([
    priceCard('IDA Basic', '$0', 'on every plan', 'Free and Standard plans', ['Answers from your own business data', 'Walks you through every screen', 'Finds the insights in your numbers', 'Includes the Free data plan']),
    priceCard('IDA Advanced', '$29', 'a month on Free or Standard', 'Included on Pro', ['You ask, IDA writes and does the work', 'Posts, emails, proposals and plans', 'Asks for your OK before anything goes out', 'Includes the Lite data plan'], { pop: true }),
    priceCard('IDA Ultra', '$149', ULTRA_LIVE ? 'a month on Free, Standard or Pro' : 'a month, coming soon', 'Included on Business', ['IDA comes to you with ideas and the work', 'A monthly plan and report, ideas each week', 'Reviews monthly; weekly if you choose', 'Includes the Standard data plan']),
  ], { dir: 'grid', gap: 14 });
  idaCards.options.columns = 3; idaCards.options['columns@tablet'] = 3; idaCards.options['columns@phone'] = 1;
  const idaBand = band('IDA levels', [col([
    kicker('AI on every plan', false),
    heading('IDA comes with every plan. Step up when you want more.', { level: 'h2', size: 26, phone: { fontSize: 21 } }),
    lead('Your highest plan on any product sets your IDA level and your data plan. On a lower plan, add the level you want on its own.', false),
    idaCards,
    ...(ULTRA_LIVE ? [] : [text('<p>IDA Ultra is coming soon. Until it opens, Business plans have IDA Advanced with the Standard data plan.</p>', { color: SLATE, fontSize: 13 })]),
  ], { style: { base: { gap: 14 } } })], { tone: 'mist', anchor: 'ida' });
  const dataRows = [
    ['Free', '$0', 'with your plan', 'With Free and Standard plans', '1x usage each month'],
    ['Lite', '$0', 'with your plan', 'With Pro plans, or IDA Advanced', '1.5x usage each month'],
    ['Standard', '$29', 'a month', 'Included with Business, or IDA Ultra', '3x usage each month'],
    ['Extra', '$59', 'a month', 'For busy months and bigger teams', '6x usage each month'],
    ['Max', '$149', 'a month', 'For heavy AI work across products', '15x usage each month'],
  ];
  const dataCards = group(dataRows.map(([nm, price, period, who, size], j) => priceCard(nm, price, period, who, [size, j < 2 ? 'Comes with your plan' : 'Add it any time, cancel any time'], { pop: j === 2 })), { dir: 'grid', gap: 12 });
  dataCards.options.columns = 5; dataCards.options['columns@tablet'] = 3; dataCards.options['columns@phone'] = 1;
  const dataBand = band('Data plans', [col([
    kicker('Data plans', false),
    heading('How much AI work IDA does each month.', { level: 'h2', size: 26, phone: { fontSize: 21 } }),
    lead('One data plan is shared by every product you have. When a month runs out, work waits until the next month or until you add more; nothing is ever charged without your OK.', false),
    dataCards,
  ], { style: { base: { gap: 14 } } })], { anchor: 'data-plans' });
  const argus = band('ARGUS and FORGE', [col([note(`<p><strong>ARGUS and FORGE.</strong> ARGUS agents live inside each product: included on Business, and Pro can switch one on for $10 a month. FORGE is quoted per project: <a href="/about/#contact">talk to us</a>. Custom builds are done with our sister company, ${IA_LINK}.</p>`)])], { anchor: 'argus-forge' });
  argus.style.base.padding.top = 24;
  sections.push(idaBand, dataBand, argus, ctaBand('Every product starts free.'));
  return page('pricing', 'Pricing', 'pricing', sections, { seoTitle: 'Pricing: Free, Standard, Pro and Business plans | IDA AI', description: 'Free, Standard $49.99, Pro $99.99 and Business $199.99 a month, per product. AI on every plan, and every feature compared plan by plan.' });
}

function agencies() {
  const hero = band('Hero', [col([
    kicker('For agencies', true),
    highlight(heading('Sell IDA as your own software.', { level: 'h1', size: 46, color: '#FFFFFF', weight: 800, phone: { fontSize: 32 } }), 'your own software.'),
    lead('Resell the whole platform under your name. Your logo, your colors, your address, your prices. Your clients log in to your brand, and you keep the relationship.', true, { fontSize: 17 }),
    w('buttons', { items: [{ label: 'Become a partner', link: link('#partner'), variant: 'primary' }, { label: 'See how white label works', link: link('#white-label'), variant: 'outline' }] }, { options: { size: 'l', gap: 10 } }),
  ], { style: { base: { gap: 18 } } })], { tone: 'dark', padY: 48 });
  return page('agencies', 'For agencies', 'agencies', [
    hero,
    titleBand('Two ways', { kicker: 'Two ways to work with us', title: 'Resell it, or make it yours', anchor: 'white-label' }),
    ...cardsBand('Agency cards', [
      card([heading('Resell IDA', { level: 'h3', size: 17, weight: 800, spacing: 1 }), text('<p>Sell IDA to your clients and run it for them</p>', { color: SLATE, fontSize: 13 }), ul(['Set up and manage every client from one agency login', 'Switch into a client\'s account to do the work', 'Sell your own services on top: SEO, ads, content'])], UV),
      card([heading('White label', { level: 'h3', size: 17, weight: 800, spacing: 1 }), text('<p>Your brand on everything the client sees</p>', { color: SLATE, fontSize: 13 }), ul(['Your name, logo and colors in the Portal', 'Your own address for the Portal and for client sites', 'Emails and documents carry your brand'])], AQUA),
      card([heading('You keep the relationship', { level: 'h3', size: 17, weight: 800, spacing: 1 }), text('<p>Your clients stay your clients</p>', { color: SLATE, fontSize: 13 }), ul(['You set the price and send the bill', 'Ask IDA works for your team and your clients', 'The how-to library is there for both of you'])], MID),
    ]),
    titleBand('How it works', { title: 'How it works', tone: 'mist' }),
    ...cardsBand('Agency steps', [
      stepCard('01', 'Apply', 'Tell us about your agency.'),
      stepCard('02', 'Brand it', 'Add your logo, colors and address.'),
      stepCard('03', 'Add clients', 'Create each client and pick their products.'),
      stepCard('04', 'Run and grow', 'Do the work, or let IDA draft it for your OK.'),
    ], { tone: 'mist', perRow: 4 }),
    trailing('Agency pricing', [note('<p><strong>Agency pricing.</strong> Partner prices and terms are set with each agency. <a href="/about/#contact">Talk to us</a>.</p>')], 'mist'),
    (() => { const c = ctaBand('Put your name on it.', null, 'Become a partner'); c.anchor = 'partner'; c.columns[0].widgets[1].content.items[0].link = link('/about/#contact'); return c; })(),
  ], { seoTitle: 'For agencies: resell IDA under your own brand | IDA AI', description: 'Resell IDA under your own brand: your logo, colors, address and prices. Your clients log in to your brand and you keep the relationship.' });
}

function about(img) {
  return page('about', 'About', 'about', [
    pageHeaderBand('About IDA', 'Calm intelligence you can trust with your whole business.', 'IDA stands for Intelligence, Data &amp; Agents. It is one place that runs the whole business, with an AI that knows which part to call, built for owners who are tired of juggling tools.'),
    titleBand('Beliefs', { title: 'What we believe' }),
    ...cardsBand('Belief cards', [
      stepCard(null, 'Intelligent, not cold', 'The AI does the busywork and explains itself in plain words.'),
      stepCard(null, 'Trustworthy with your money and customers', 'Nothing goes out without your OK, and you choose what IDA may do on its own.'),
      stepCard(null, 'Modern, never gimmicky', 'A step ahead, and honest about what is live and what is coming soon.'),
    ]),
    titleBand('The logo', { title: 'The logo' }),
    (() => {
      const s = band('Logo story', [
        col([text('<p>The bright center is IDA. The six colors around it are the <a href="/products/">products</a>: ARION, SPARK, OLIVER, STELLA, FORGE and ARGUS. Every line runs back to the center, because every request does too.</p>', { color: BODY2, fontSize: 15 })], { span: 6 }),
        col([w('image', { image: img.icon }, { style: { base: { maxWidth: 200, radius: 44, alignSelf: 'center' } } })], { span: 6, style: { base: { alignItems: 'center' } } }),
      ], { align: 'center' });
      s.style.base.padding.top = 8; s.style.base.gap = 22;
      return s;
    })(),
    trailing('Sister company', [note(`<p><strong>Our sister company.</strong> IDA AI makes the software. ${IA_LINK} is our sister company and the consulting agency: hands-on help and custom software built for your business. <a href="${IA_SITE}">Visit Intelligent Analytics</a></p>`)]),
    trailing('Our story and contact', [
      placeholder('Placeholder: our story.', 'Who built IDA, why, and where the company is based. Your words go here; nothing is invented.'),
      w('anchor', { name: 'contact' }, {}),
      placeholder('Placeholder: contact.', 'Email, phone and address once chosen. The same details fill the footer line.'),
    ]),
  ], { seoTitle: 'About IDA: Intelligence, Data and Agents | IDA AI', description: 'IDA stands for Intelligence, Data & Agents: one place that runs the whole business, with an AI that knows which part to call.' });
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
    titleBand('How-to library', { kicker: 'How-to library', title: 'The same guides you see inside IDA\'s Help', lead: 'Step by step, with a video for each.', level: 'h1' }),
    ...cardsBand('Guides', guideCards, { perRow: 3, perRowPhone: 1, extra: [trailing('Guide count', [text('<p>Showing 12 of the 35 guides. Every guide is in IDA\'s Help once you log in.</p>', { color: SLATE, fontSize: 13 })])] }),
    titleBand('Video series', { kicker: 'Videos', title: 'Watch IDA work, one series at a time', lead: 'Each video is a couple of minutes, with captions. Every business in them is made up for the demo.', anchor: 'videos' }),
    (() => { const s = trailing('Every video', everyVideo()); s.columns[0].style.base.gap = 28; return s; })(),
    post,
  ], { seoTitle: 'How-to library: step-by-step guides and videos | IDA AI', description: 'Step-by-step guides for IDA, with a video for each: websites, SEO, email campaigns, quotes, invoices, bank feeds and Ask IDA.' });
}

// Terms and Privacy in plain words (LAUNCH_LIST_IDA_2026-11-13 item B; text in legal.mjs, shared with
// the Intelligent Analytics site). Real text, so the pages are indexed and in the sitemap.
const legalBody = (sections) => text(legalHtml(sections), { color: BODY2, fontSize: 15, lineHeight: 1.6, maxWidth: 820 });
const legal = (pid, title, slug, lead, sections) => page(pid, title, slug, [
  pageHeaderBand('Legal', title, lead),
  trailing(title, [legalBody(sections)]),
], { seoTitle: pid === 'privacy' ? 'Privacy Policy: your data is yours | IDA AI' : 'Terms of Service in plain words | IDA AI', description: pid === 'privacy' ? 'How IDA AI handles your data: it is yours, we never sell or share it, and IDA learns from activity, never from names, emails or phone numbers.' : 'The terms for using IDA AI, in plain words: your data is yours, you pay for your plan and the usage you choose, and you can cancel any time.' });

/** The whole site. `images` = { mark, hero, icon } image slot values (src as data:image/svg+xml). */
export function buildSite(images) {
  n = 0;
  return {
    schema: 'ia-design-site', version: 1, id: 'getida-ai', name: 'getida.ai', lang: 'en', origin: 'https://getida.ai',
    theme: THEME,
    header: header(images), footer: footer(images),
    pages: [home(images), products(), pricing(), agencies(), about(images), howTo(), legal('terms', 'Terms of Service', 'terms', 'The agreement for using IDA, in plain words.', termsSections(LEGAL_BRANDS.ida)), legal('privacy', 'Privacy Policy', 'privacy', 'Your data is yours. Here is how we look after it.', privacySections(LEGAL_BRANDS.ida))],
    settings: {
      // This website's own Brand kit (gap G2): IDA's colors and the IDA mark on getida.ai only.
      brand: { primary: UV, secondary: AQUA, accent: AQUA, text: INK, background: '#FFFFFF', logo: { src: images.mark.src, alt: images.mark.alt || 'IDA AI' } },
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
