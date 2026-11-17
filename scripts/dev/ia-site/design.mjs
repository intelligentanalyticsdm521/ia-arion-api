// scripts/dev/ia-site/design.mjs: the new Intelligent Analytics website as a
// Website Studio design (schema 'ia-design-site', Portal src/design/schema.ts).
//
// Source, approved by Brandon 13 Nov 2026 ("For the site this looks good", with
// his tone and menu edits applied):
//   copy    knowledge-base/projects/IA_SITE_COPY_2026-11-13.md
//   design  knowledge-base/walks/MOCKUP_IA_SITE_2026-11-13.html
//   logo    knowledge-base/sales-and-marketing/ia-brand/logo-2026-11 (locked I6)
//
// Only Website Studio widgets are used, with each widget's own content slots,
// options and Style settings (what a person sets in the builder). No Raw HTML
// block anywhere: where the builder cannot draw a piece of the mockup, the
// closest proper widget is used and the difference is a Studio gap in
// knowledge-base/projects/BUILD_IA_SITE_2026-11-13.md.
//
// Facts Brandon still has to fill or confirm (copy section 7) are shown on the
// page as highlighted "[Brandon: ...]" text, exactly where the mockup shows them.
//
// Pure: buildSite(images) returns the JSON; nothing is written here.

import { ENGAGEMENT_BODY, TRACK_LINE } from './engagements.mjs';
import { SERVICES_MEGA, BYB_MEGA } from './megaMenus.mjs';
import { termsSections, privacySections, LEGAL_BRANDS, UPDATED as LEGAL_UPDATED } from '../getida-site/legal.mjs';
import { VIDEO_SERIES } from '../getida-site/videos.mjs';
import { SEO, SEO_META, POST_TITLES, UPDATED, PERSON, whereLine } from './seoPages.mjs';

/* ── brand ───────────────────────────────────────────────────────────────── */
export const BLUE = '#0C4A60';
export const BLUE2 = '#28667C';
export const ORANGE = '#EF6C33';
export const INK = '#0B1C24';
const SAND = '#F7F4F1';
const MIST = '#EEF4F6';
const LINE = '#E1DDDB';
const MUTED = '#4F5D63';
const WHITE = '#FFFFFF';
const ON_DARK = 'rgba(255,255,255,.78)';

// Brandon 15 Nov 2026: new clients book on IDA's booking host (book.intelligentanalyticsdm.com is retired).
export const BOOK = 'https://book.getida.ai/intelligent-analytics/';
export const IDA = 'https://getida.ai/';
export const PHONE = '515-200-2100';
// No email address anywhere on the site (Brandon 15 Nov 2026: spam). People book a call or phone.
const SIGN_IN = 'https://portal.intelligentanalyticsdm.com/';
const SOCIAL = {
  linkedin: 'https://www.linkedin.com/company/intelligent-analytics-dm',
  facebook: 'https://www.facebook.com/Intelligent.AnalyticsDm',
  instagram: 'https://www.instagram.com/intelligent.analytics',
};

/** Signal, light, classic: its action color is Core Blue; the site's own Brand kit (settings.brand) is IA's. */
const THEME = { skin: 'signal', scheme: 'light', preset: 'classic', useBrandColors: true };
export const HEADING_FONT = "'Manrope', sans-serif";
export const BODY_FONT = "'Inter', sans-serif";

/** A fact Brandon fills or confirms, shown highlighted where the mockup shows it. */
export const fill = (words) => `<mark>[Brandon: ${words}]</mark>`;

let n = 0;
const id = (p) => `${p}-${++n}`;
const link = (href) => ({ href });
const pad = (t, r = t, b = t, l = r) => ({ top: t, right: r, bottom: b, left: l });

/* ── icons (the mockup's own line drawings, as uploaded SVG icons) ─────────── */
const ic = (name, svg) => ({ name, svg, viewBox: '0 0 24 24', paint: 'stroke' });
export const ICONS = {
  web: ic('ia-web', '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01"/>'),
  leads: ic('ia-leads', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14.8c1.6.8 2.6 2.6 3 5.2"/>'),
  ops: ic('ia-ops', '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M7.5 14h3M7.5 17.5h6"/>'),
  auto: ic('ia-auto', '<path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.7 5.6L4 15.5M4 20v-4.5h4.5"/>'),
  code: ic('ia-code', '<path d="M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>'),
  chart: ic('ia-chart', '<path d="M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6"/>'),
  link: ic('ia-link', '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  it: ic('ia-it', '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  host: ic('ia-host', '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>'),
  brand: ic('ia-brand', '<circle cx="12" cy="12" r="9"/><circle cx="8.5" cy="10" r="1.3"/><circle cx="12" cy="7.5" r="1.3"/><circle cx="15.5" cy="10" r="1.3"/><path d="M12 21c-1.5 0-2-1-2-2s1-1.5 2-1.5 2.5-1 2.5-2"/>'),
};
/** A filled dot (the eyebrow and trust-line marks). */
const DOT = { name: 'ia-dot', svg: '<circle cx="12" cy="12" r="10"/>', viewBox: '0 0 24 24', paint: 'fill' };
/** The ticks list's ring. */
const RING = { name: 'ia-ring', svg: '<circle cx="12" cy="12" r="7"/>', viewBox: '0 0 24 24', paint: 'stroke' };

/* ── the site's facts ───────────────────────────────────────────────────── */
export const SERVICES = [
  { key: 'web', slug: 'services/website-design', name: 'Website design and SEO', line: 'A site that loads fast, reads clearly and gets found.', bullets: ['Design and build', 'Local SEO and Google Business Profile', 'Content that sounds like you'] },
  { key: 'leads', slug: 'services/marketing-crm-leads', name: 'Marketing, CRM and leads', line: 'Every lead captured, followed up and tracked.', bullets: ['CRM set up around how you sell', 'Email and text campaigns', 'Lead capture and follow-up'] },
  { key: 'ops', slug: 'services/operations-setup', name: 'Operations setup', line: 'Jobs, scheduling and booking that run without the whiteboard.', bullets: ['Jobs from quote to paid', 'Scheduling and online booking', 'Customer and team portals'] },
  { key: 'auto', slug: 'services/automations', name: 'Automations', line: 'The repeat work done for you, every time.', bullets: ['Follow-ups and reminders', 'Approvals and handoffs', 'Alerts when something needs a person'] },
  { key: 'code', slug: 'services/custom-software', name: 'Custom software', line: 'Built for the work only you do.', bullets: ['Custom apps', 'Data engineering and reporting', 'HESTIA for nonprofits'] },
  { key: 'chart', slug: 'services/reporting-and-insights', name: 'Reporting and insights', line: "The few numbers that tell you how you're doing.", bullets: ['KPI framework', 'Dashboards and reports', 'Clean data underneath'] },
  { key: 'link', slug: 'services/integrations', name: 'Integrations', line: 'Your tools talking to each other. No retyping.', bullets: ['Connect the tools you keep', 'Move data from old systems', 'One place for your numbers'] },
  { key: 'it', slug: 'services/it-services', name: 'IT work', line: 'Email, accounts and the tech underneath, set up right.', bullets: ['Microsoft 365 set up and cleaned up', 'Domains and business email'] },
  { key: 'host', slug: 'services/hosting-and-care', name: 'Hosting and care', line: 'Your site kept fast, safe and up to date.', bullets: ['Hosting and domains handled', 'Updates and backups', 'Quick fixes and changes when you need them'] },
  { key: 'brand', slug: 'services/branding-and-design', name: 'Branding and design', line: "A look that's yours, used the same way everywhere.", bullets: ['Logo and brand kit', 'Colors, fonts and voice'] },
];
const svc = (key) => SERVICES.find((s) => s.key === key);
const p = (slug) => `/${slug}/`;
/**
 * The blog posts' landing page: Website > Posts > Bring posts over from WordPress puts every post at
 * /insights/<post>/ (the platform keeps a post under its landing page), and each old root address
 * (/<post>/) redirects there (link audit 15 Nov 2026). The posts the pages link to, by their WordPress slug.
 */
export const POSTS_LANDING = 'insights';
export const post = (slug) => `/${POSTS_LANDING}/${slug}/`;
export const LINKED_POSTS = Object.freeze(['when-to-build-vs-buy-decision-framework', 'scope-software-project', 'plan-software-integration']);

export const TRACKS = [
  {
    key: 'brand', name: 'Build Your Brand', short: 'Brand', tag: 'Presence, visibility and growth', homeTag: 'Presence and growth', line: 'How customers find you and decide to call.',
    why: 'Your brand is more than a logo. We help you show up online in a way that brings the right customers and turns them into calls.',
    color: ORANGE,
    engagements: [
      ['website-strategy', 'Website Strategy', 'Pages, words and flow planned before design starts.'],
      ['seo-strategy', 'SEO Strategy', 'Keywords, content and local search that bring the right people.'],
      ['lead-generation-strategy', 'Lead Generation Strategy', 'Capture, follow-up and tracking built as one system.'],
      ['digital-brand-audit', 'Digital Brand Audit', 'A full look at how you show up online, with fixes in order.'],
    ],
    page: {
      seoTitle: 'Brand Track: Marketing Consulting | Intelligent Analytics',
      meta: 'Website strategy, SEO strategy, lead generation and a digital brand audit for small businesses. Fixed-price engagements after a discovery call.',
      sub: 'Build the system under your marketing first, so every ad, post and email has somewhere to land.',
      first: "Most marketing jumps straight to tactics. They work for a month, then the energy runs out and you're back to referrals. We build the website, the search foundation and the follow-up first. Then the tactics add up.",
      faq: [['How is this different from a marketing agency?', "An agency runs tactics every month. This builds the system under them, once. If you want us to run the tactics too, that's a monthly retainer."], ['How long?', 'Two to four weeks per engagement; six to ten weeks for the full track.']],
      service: 'web',
    },
  },
  {
    key: 'foundation', name: 'Build Your Foundation', short: 'Foundation', tag: 'Operations and process', megaTag: 'Operations, process and workflows', homeTag: 'Operations and process', line: 'How work moves from first call to final payment.',
    why: "Chaos doesn't scale. We map how work really moves through your business, then design the version that runs smoothly.",
    color: BLUE,
    engagements: [
      ['process-mapping', 'Process Mapping', 'Write down how work really flows, then fix it.'],
      ['workflow-design', 'Workflow Design', 'Approvals, handoffs and automations that hold up.'],
      ['operations-audit', 'Operations Audit', "Find what's broken before it costs you more."],
      ['portal-strategy', 'Portal Strategy', 'Plan what customers and your team see and do.'],
    ],
    page: {
      seoTitle: 'Foundation Track: Process Consulting | Intelligent Analytics',
      meta: 'Process mapping, workflow design, an operations audit and portal planning for service businesses. Fixed-price engagements after a discovery call.',
      sub: 'Map how your operation really works, then design how it should, before anyone configures software.',
      first: 'Most businesses buy software first and figure out how they run later. Six months on, half of it is ignored and the team works around it. We flip the order: map it, design it, then set it up.',
      faq: [['Can we skip straight to setup?', "You can. Planning first is what gets software fully used, so we'll recommend it and show you why."], ['How long does it take?', 'Two to four weeks per engagement; six to ten weeks for the full track.']],
      service: 'ops',
    },
  },
  {
    key: 'clarity', name: 'Build Your Clarity', short: 'Clarity', tag: 'Data, reporting and KPIs', megaTag: 'Reporting, KPIs and data strategy', homeTag: 'Data and reporting', line: "The numbers that tell you what's working.",
    why: "If you can't read your numbers, you can't steer. We help you measure what matters and act on it.",
    color: BLUE2,
    engagements: [
      ['data-strategy', 'Data Strategy', 'What to track, where it lives and how to trust it.'],
      ['kpi-framework', 'KPI Framework', 'The few numbers that actually drive your business.'],
      ['reporting-design', 'Reporting Design', 'Reports built for the person who reads them.'],
    ],
    page: {
      seoTitle: 'Clarity Track: Analytics Consulting | Intelligent Analytics',
      meta: 'Data strategy, a KPI framework and report design so you know which numbers matter and can read them. Fixed-price engagements after a discovery call.',
      sub: 'Decide what to measure before anyone builds a dashboard.',
      first: 'The expensive mistake is buying a dashboard before deciding what to measure. It gets opened once a week, nobody acts on it, and it quietly dies. We start with the questions you need answered.',
      faq: [['My data is a mess.', "That's the normal starting point."], ['How long?', 'Two to three weeks per engagement; six to eight weeks for the full track.']],
      service: 'chart',
    },
  },
  {
    key: 'engine', name: 'Build Your Engine', short: 'Engine', tag: 'Integrations, automation and tech', homeTag: 'Tech and automation', line: 'The tools and automation that do the repeat work.',
    why: 'Your tech should work for you, not the other way around. We sort out your tools, connect them and automate the repeat work.',
    color: INK,
    engagements: [
      ['tech-stack-assessment', 'Tech Stack Assessment', 'What you pay for, what overlaps, and what to cut.'],
      ['integration-planning', 'Integration Planning', 'How your tools should connect, planned before anything is built.'],
      ['automation-strategy', 'Automation Strategy', 'What to automate first, and what to leave to a person.'],
      ['microsoft-solutions', 'Microsoft Solutions', 'Microsoft 365 set up for how your business works.'],
    ],
    page: {
      seoTitle: 'Engine Track: Automation Consulting | Intelligent Analytics',
      meta: 'Tech stack assessment, integration planning, automation strategy and Microsoft 365. Fewer subscriptions, real automation. Fixed price after a discovery call.',
      sub: 'Fewer tools, properly connected, doing the repeat work for you.',
      first: "Tools pile up one vendor pitch at a time. Soon you've got eight that overlap and nobody can say what the software costs each month. We sort out what you have, connect what stays and automate what's worth it.",
      faq: [['Will you tell me to buy more software?', 'Usually less. Most assessments end with cutting, not adding.'], ['How long?', 'Two to four weeks per engagement; eight to twelve weeks for the full track.']],
      service: 'auto',
    },
  },
];
const trackUrl = (t) => `/build-your-business/${t.key}/`;
const engUrl = (t, slug) => (slug ? `/build-your-business/${t.key}/${slug}/` : trackUrl(t));

/* ── widgets ─────────────────────────────────────────────────────────────── */
const w = (type, content = {}, extra = {}) => ({ id: id(type.replace(/[^a-z]/g, '') || 'w'), type, content, ...extra });

const heading = (words, { level = 'h2', size = 36, color = INK, weight = 800, phone, align, href, hl, hlFirst = BLUE, hlOwn = true, hlDraw = false, spacing = -0.5, lineHeight = 1.15 } = {}) => {
  const out = w('heading', { text: words, ...(href ? { link: link(href) } : {}), ...(hl ? { highlight: hl } : {}) }, {
    // "Intelligent Analytics." in the brand's two colors (Brandon 15 Nov 2026): Intelligent in Core Blue (white on a
    // dark background), Analytics in Action Orange; on its own line, one line on a computer (sleeker).
    // Underline draws in (Portal 52b1cdda): the orange line under "Analytics." on the Home hero (Brandon approved 15 Nov 2026).
    options: { level, ...(hl ? { hlLook: 'split', hlFrom: hlFirst, hlTo: ORANGE, ...(hlOwn ? { hlLine: 'own' } : {}), ...(hlDraw ? { hlDraw: true } : {}) } : {}) },
    style: { base: { color, fontSize: size, fontWeight: weight, fontFamily: 'heading', lineHeight, letterSpacing: spacing, margin: pad(0), ...(align ? { align } : {}) }, ...(phone ? { phone: { fontSize: phone } } : {}) },
  });
  return out;
};
const h3 = (words, o = {}) => heading(words, { level: 'h3', size: 20, weight: 700, spacing: 0, lineHeight: 1.25, ...o });

/** Text. A line holding a link gets Style > Decoration: None (the mockup's links, .link, are never underlined). */
const text = (body, base = {}, more = {}) => w('text', { body }, { style: { base: { margin: pad(0), ...(/<a\s/.test(body) ? { textDecoration: 'none' } : {}), ...base }, ...more } });
const para = (words, base = {}) => text(`<p>${words}</p>`, { color: MUTED, fontSize: 16, lineHeight: 1.6, ...base });
const lead = (words, base = {}) => text(`<p>${words}</p>`, { color: MUTED, fontSize: 20, lineHeight: 1.55, ...base }, { phone: { fontSize: 18 } });
/** A bold blue text link with an arrow (the mockup's .link). */
const arrowLink = (words, href, base = {}) => w('button', { label: words, link: link(href), icon: 'arrow-right' }, {
  options: { variant: 'ghost', size: 'm', iconPosition: 'after', iconGap: 6, iconSize: 16 },
  style: { base: { color: BLUE, background: 'transparent', padding: pad(0), fontFamily: 'heading', fontWeight: 700, fontSize: 16, margin: pad(0), ...base } },
});

/** The eyebrow: an orange dot and small capitals (an Icon list of one line). */
const eyebrow = (words, { color = BLUE2 } = {}) => w('icon-list', { items: [{ text: words, icon: DOT }] }, {
  options: { iconSize: 8, gap: 0 },
  // Letter spacing on the list itself (the words inherit it), so a phone can tighten it: the hero's
  // "BUSINESS CONSULTING · URBANDALE, IOWA" stays on one line at 375 px, as the mockup.
  style: { base: { margin: pad(0), letterSpacing: 1.56 }, phone: { letterSpacing: 1.3 }, parts: { icon: { color: ORANGE }, text: { color, fontSize: 13, fontWeight: 700, textTransform: 'uppercase', fontFamily: 'heading' } } },
});

/** "[Brandon: ...]" typed in a line becomes the highlighted mark. */
const marked = (t) => String(t).replace(/\[Brandon: ([^\]]+)\]/g, (m) => `<mark>${m}</mark>`);
/** Ticks: a ring before each line (Icon list). A list holding a Brandon question is a Text list, so the question shows highlighted. */
const ticks = (items, base = {}) => (items.some((t) => /\[Brandon:|<mark>/.test(t))
  ? text(`<ul>${items.map((t) => `<li>${/<mark>/.test(t) ? t : marked(t)}</li>`).join('')}</ul>`, { color: INK, fontSize: base.fontSize || 16, lineHeight: 1.6, ...base })
  : w('icon-list', { items: items.map((t) => ({ text: t, icon: RING })) }, {
  options: { iconSize: 16, gap: 10 },
  style: { base: { margin: pad(0), ...base }, parts: { icon: { color: BLUE }, text: { color: INK, fontSize: base.fontSize || 16 } } },
}));
/** Ticks whose lines start with a bold lead-in: a Text list (the Icon list keeps its words plain). */
const richTicks = (items) => text(`<ul>${items.map(([b, rest]) => `<li><strong>${b}</strong> ${rest}</li>`).join('')}</ul>`, { color: INK, fontSize: 16, lineHeight: 1.6 });

const BTN_BASE = { radius: 10, fontFamily: 'heading', fontWeight: 700, fontSize: 16 };
const button = (label, href, look = 'primary', size = 'l') => {
  const looks = {
    primary: { background: ORANGE, color: INK, border: { width: 2, color: ORANGE } },
    ghost: { background: 'transparent', color: BLUE, border: { width: 2, color: BLUE } },
    lineWhite: { background: 'transparent', color: WHITE, border: { width: 2, color: 'rgba(255,255,255,.6)' } },
  };
  return w('button', { label, link: link(href) }, {
    options: { variant: look === 'primary' ? 'primary' : 'outline', size },
    style: {
      base: { ...BTN_BASE, ...looks[look], ...(size === 's' ? { fontSize: 14, radius: 8 } : {}) }, hover: look === 'primary' ? { background: '#F27F4C', color: INK } : {},
      // Button sheen (approved 15 Nov 2026, mockup effect 5): every orange Book a call button, a light across it every 7 s.
      ...(look === 'primary' ? { ambient: { name: 'sheen', strength: 'subtle' } } : {}),
    },
  });
};
/** Buttons side by side: the Button group, Filled (Site settings: orange, Ink words) and Outline (Core Blue). */
const BOOK_ITEM = { label: 'Book a call', link: link(BOOK), variant: 'primary' };
const TALK_ITEM = { label: 'Talk to us', link: link('/contact/'), variant: 'outline' };
const buttons = (items, { stackPhone = true } = {}) => items.map((it) => {
  const b = button(it.label, it.link.href, it.variant === 'outline' ? 'ghost' : 'primary');
  if (stackPhone) b.style.phone = { widthMode: 'full', align: 'center' };
  return b;
});
/**
 * A column whose widgets flow in a wrapping row (Container: Side by side, Wrap): every widget is set to
 * Width Full except the buttons, so the buttons sit side by side and everything else keeps its own line.
 */
const flowCol = (widgets, extra = {}, gap = 20) => col(widgets.map((x) => (x.type === 'button' ? x : { ...x, style: { ...x.style, base: { ...x.style?.base, widthMode: 'full' } } })), {
  ...extra, flex: { direction: 'row', wrap: true, align: 'center', gap },
});

const group = (children, { dir = 'column', gap = 8, cols, style, phone, tablet, align } = {}) => w('group', {}, {
  options: { direction: dir, gap, ...(cols ? { columns: cols } : {}), ...(align ? { align } : {}), ...(phone || {}), ...(tablet || {}) },
  children,
  ...(style ? { style: { base: style } } : {}),
});

/** Side by side, no wrapping, lined up at the top: a number beside its words, a label beside its value. */
const rowBox = (children, { gap = 12, phoneColumn = false, phoneGap, style, align = 'start', wrap = false } = {}) => w('group', {}, {
  options: { direction: 'row', gap, align, wrap, ...(phoneColumn ? { 'direction@phone': 'column' } : {}), ...(phoneGap != null ? { 'gap@phone': phoneGap } : {}) },
  children,
  ...(style ? { style: { base: style } } : {}),
});
const inline = (x) => ({ ...x, style: { ...x.style, base: { ...x.style?.base, widthMode: 'inline' } } });
/**
 * Ambient effects (Website Studio > Advanced > Motion effects > Ambient effect; Portal 93174fc0, 52b1cdda). Brandon 15 Nov
 * 2026: IA gets "still cool effects to showcase but not as bold and braggy" (quiet confidence), so IA uses Subtle
 * only. His pick from MOCKUP_IA_SUBTLE_EFFECTS_2026-11-15 (v4): "1,2,4,5,6. I like the button sheen":
 *   1 Moving light on the Home hero (behind the headline) and the call block that closes every page;
 *   2 the "Analytics." underline draws in (Heading > Highlight > Underline draws in);
 *   4 Ring on the first-call card's numbers 1 to 4, Start after 0, 1.5, 3, 4.5 s (they glow in turn);
 *   5 Sheen on every orange (primary) button;
 *   6 cards lift on hover (Style > Hover): service tiles rise 8 px, the first-call card's shadow deepens.
 * Not approved: float (3), fade up (7), breathing dot (8). IDA AI's own panel keeps its glow and drift.
 * Every motion effect stops for visitors who ask for reduced motion.
 */
const ambient = (x, name, strength = 'subtle') => ({ ...x, style: { ...x.style, ambient: { name, strength } } });
/** An ambient effect that waits its turn (Start after, s) in a color: the first-call card's rings. */
const ambientTurn = (x, name, delay, color) => ({ ...x, style: { ...x.style, ambient: { name, strength: 'subtle', ...(delay ? { delay } : {}), ...(color ? { color } : {}) } } });

/* ── sections ────────────────────────────────────────────────────────────── */
const col = (widgets, extra = {}) => ({ id: id('c'), widgets, ...extra });
const SEC_PAD = { top: 88, bottom: 88, left: 32, right: 32 };
const SEC_PAD_PHONE = { top: 56, bottom: 56, left: 16, right: 16 };

/** A band (the mockup's .section): white, sand or mist. */
const band = (label, columns, { bg = WHITE, top = 88, bottom = 88, perRow, perRowPhone, gap, anchor, align, phoneTop, phoneBottom } = {}) => ({
  id: id('s'), label, ...(anchor ? { anchor } : {}), ...(perRow ? { perRow } : {}), ...(perRowPhone ? { perRowPhone } : {}),
  style: {
    base: { background: bg, padding: { ...SEC_PAD, top, bottom }, ...(gap != null ? { gap } : {}), ...(align ? { alignItems: align } : perRow ? { alignItems: 'stretch' } : {}) },
    phone: { padding: { ...SEC_PAD_PHONE, top: phoneTop ?? Math.min(56, top), bottom: phoneBottom ?? Math.min(56, bottom) } },
  },
  columns,
});

/** The section head (.sec-head): eyebrow, heading and an optional lead line. */
const secHead = (eb, title, l, { maxWidth = 760 } = {}) => col([
  ...(eb ? [eyebrow(eb)] : []),
  heading(title, { size: 36, phone: 28 }),
  ...(l ? [lead(l)] : []),
].map((x) => ({ ...x, style: { ...x.style, base: { ...x.style?.base, maxWidth, maxWidthUnit: 'px' } } })), { style: { base: { gap: 12 } } });

/** A card (.card / .tile): white, a thin line, rounded. `edge` paints a 4 px top or left stripe. */
const cardStyle = ({ edge, edgeColor = BLUE, p = 24, bg = WHITE, border = true } = {}) => ({
  base: {
    background: bg, radius: 14, padding: pad(p), gap: 8,
    ...(border ? { border: { width: 1, color: LINE } } : {}),
    ...(edge === 'top' ? { boxShadow: { x: 0, y: 4, blur: 0, spread: 0, color: edgeColor, inset: true } } : {}),
    ...(edge === 'left' ? { boxShadow: { x: 4, y: 0, blur: 0, spread: 0, color: edgeColor, inset: true } } : {}),
  },
});
/**
 * Every card lifts on hover (approved 15 Nov 2026, effect 6, on every card of every page, Brandon 15 Nov): the Style > Hover
 * Home's service tiles use (rise 8 px, deeper shadow, Core Blue line, over .25 s). A card with a colored stripe keeps its
 * stripe under the pointer (one shadow per box: the stripe stays, the lift and the line still show).
 */
const cardHover = ({ edge, edgeColor = BLUE } = {}) => (edge ? { ...TILE_HOVER, boxShadow: cardStyle({ edge, edgeColor }).base.boxShadow } : { ...TILE_HOVER });
const card = (widgets, o = {}) => col(widgets, { style: { ...cardStyle(o), hover: cardHover(o), transition: 250 } });

/**
 * The card lift (approved 15 Nov 2026, effect 6): it rises 8 px, its shadow deepens and its line turns Core Blue, over .25 s.
 * Service tiles, every whole-card link (engagements, demo series) and every card (Brandon 15 Nov: on every page).
 */
const TILE_HOVER = { border: { width: 1, color: BLUE }, transform: { y: -8 }, boxShadow: { x: 0, y: 18, blur: 36, spread: 0, color: 'rgba(11,28,36,.14)' } };
/**
 * A card that is a link (.tile, .eng a): an Icon box with a Link, so the whole card is clickable
 * (Studio, 14 Nov 2026). The card's look is on the Icon box itself. `icon` null hides the icon.
 */
const linkCard = ({ icon, title, body, href, p: padPx = 20, titleSize = 17, textSize = 14, radius = 14, hover = TILE_HOVER, transition = 250 }) => w('icon-box', { icon: icon || 'dot', title, body: `<p>${body}</p>`, link: link(href) }, {
  options: { layout: 'top', iconSize: 22 },
  style: {
    base: { background: WHITE, border: { width: 1, color: LINE }, radius, padding: pad(padPx), gap: 6, margin: pad(0) },
    hover, transition,
    parts: {
      icon: icon ? { color: BLUE, background: MIST, radius: 10, padding: pad(9), width: 40, height: 40, margin: { top: 0, right: 0, bottom: 8, left: 0 } } : { hidden: true },
      title: { color: INK, fontSize: titleSize, fontWeight: 700, fontFamily: 'heading', lineHeight: 1.25, margin: pad(0) },
      text: { color: MUTED, fontSize: textSize, lineHeight: 1.5 },
    },
  },
});
/** The service tile: icon on a mist square, name, one line; the whole tile links to the service. */
const serviceIcon = (key) => w('icon', { icon: ICONS[key], label: '' }, { options: { size: 22, view: 'stacked', shape: 'square' }, style: { base: { color: BLUE, background: MIST, radius: 10, padding: pad(9) } } });
const tile = (s) => col([linkCard({ icon: ICONS[s.key], title: s.name, body: s.line, href: p(s.slug) })]);

/** A numbered step (.step). */
const numberDot = (num, { bg = BLUE, color = WHITE, size = 34 } = {}) => text(`<p><strong>${num}</strong></p>`, {
  background: bg, color, radius: 999, width: size, widthMode: 'custom', align: 'center', fontFamily: 'heading', fontSize: size === 34 ? 15 : 14, lineHeight: size === 34 ? 1.47 : 1.43, padding: pad(6, 0),
});
/**
 * A numbered step. Steps glow in turn (approved 15 Nov 2026, effect 4, on every numbered-step list, Brandon 15 Nov): an
 * orange Ring over each number, Start after 0, 1.5, 3, 4.5 s, as on Home's first-call card (a fifth step starts again at 0).
 */
const step = (num, title, body) => card([ambientTurn(numberDot(num), 'ring', ((num - 1) % 4) * 1.5, ORANGE), h3(title, { size: 18 }), para(body, { fontSize: 15 })]);
const stepsBand = (label, eb, title, list, { bg = MIST, perRow = 4, link: l } = {}) => [
  band(`${label} title`, [secHead(eb, title)], { bg, bottom: 0 }),
  band(label, list.map(([t, b], i) => step(i + 1, t, b)), { bg, top: 40, bottom: l ? 0 : 88, perRow, gap: 20 }),
  ...(l ? [band(`${label} link`, [col([arrowLink(l[0], l[1])])], { bg, top: 28 })] : []),
];

/** The IDA line box (.ida): text on the left, the getida.ai link on the right, a blue left stripe. A section of its own, inside the content width. */
const idaBox = (title, body, linkWords = 'See IDA at getida.ai', href = IDA, { bg = WHITE, top = 0, bottom = 88 } = {}) => ({
  id: id('s'), label: title,
  style: {
    base: { background: bg, padding: { top, bottom, left: 32, right: 32 } },
    phone: { padding: { top: Math.min(top, 40), bottom: Math.min(bottom, 56), left: 16, right: 16 } },
  },
  columns: [col([
    group([
      group([h3(title, { size: 22 }), para(body)], { gap: 8 }),
      arrowLink(linkWords, href, { alignSelf: 'center' }),
    ], { dir: 'row', gap: 32, align: 'center', phone: { 'direction@phone': 'column' }, style: {
      background: WHITE, border: { width: 1, color: LINE }, radius: 14, padding: pad(28, 32),
      boxShadow: { x: 4, y: 0, blur: 0, spread: 0, color: BLUE, inset: true },
    } }),
  ])],
});

/**
 * Home's IDA AI section IN IDA AI'S OWN BRAND (approved 15 Nov 2026, projects/MOCKUP_IA_IDA_SECTION_AND_BRANDS_2026-11-15.html,
 * artifact WcZQM5kTdVN8vJcABojTpi): the page around it stays Intelligent Analytics; this panel is a guest in IDA's look,
 * so it reads as a different company on purpose. Midnight with a UV glow, the HD hologram logo, the "IDA AI" wordmark
 * in Sora (letter-spaced, as on getida.ai), Aqua eyebrow, IDA's UV pill button. Colors and font from getida.ai's design.
 */
const IDA_UV = '#8B3DFF';
const IDA_AQUA = '#22C3D6';
const IDA_MID = '#0F1630';
const IDA_NIGHT = '#0B1020';
const IDA_ONDARK = '#AEB8D6';
const SORA = "'Sora', 'Segoe UI', system-ui, sans-serif";
/** A heading in IDA AI's font (the site's heading() sets Manrope). */
const idaHeading = (words, o) => { const h = heading(words, o); h.style.base.fontFamily = SORA; return h; };
const idaSister = (img) => ({
  id: id('s'), label: 'IDA AI, our sister company',
  style: { base: { background: WHITE, padding: { top: 0, bottom: 24, left: 32, right: 32 } }, phone: { padding: { top: 0, bottom: 24, left: 16, right: 16 } } },
  columns: [col([
    // The logo block and the button keep their own width (Inline); only the words grow, so the row holds
    // together from a phone to an ultra-wide screen (Brandon's 15 Nov screenshots at about 1900 px).
    ambient(group([
      inline(group([
        ambient(w('image', { image: img.idaLogo, link: link(IDA) }, { style: { base: { width: 88, widthMode: 'custom', radius: 20, margin: pad(0), boxShadow: { x: 0, y: 10, blur: 30, spread: 0, color: 'rgba(139,61,255,.35)' } } } }), 'glow'),
        inline(group([
          text('<p>Our sister company</p>', { color: IDA_AQUA, fontSize: 11, fontWeight: 700, letterSpacing: 1.6, textTransform: 'uppercase', fontFamily: SORA }),
          idaHeading('IDA AI', { level: 'p', size: 20, weight: 700, spacing: 2.9, color: WHITE, lineHeight: 1.2 }),
        ], { gap: 6 })),
      ], { dir: 'row', gap: 16, align: 'center' })),
      group([
        idaHeading('The tools to run your business, and the tools to grow it.', { level: 'h3', size: 23, weight: 700, spacing: 0, color: WHITE, lineHeight: 1.25 }),
        para("IDA AI is the software from our sister company: your website, customers, jobs, books and reports in one place, with AI that answers questions about your business. It's what we set up for our clients, and where we run your plan with you.", { color: IDA_ONDARK, maxWidth: 600, maxWidthUnit: 'px' }),
      ], { gap: 8 }),
      inline(w('button', { label: 'See IDA AI', link: link(IDA), icon: 'arrow-right' }, {
        options: { variant: 'primary', size: 'm', iconPosition: 'after', iconGap: 8, iconSize: 16 },
        style: { base: { background: IDA_UV, color: WHITE, radius: 999, fontFamily: SORA, fontWeight: 700, fontSize: 15, border: { width: 2, color: IDA_UV }, boxShadow: { x: 0, y: 8, blur: 24, spread: 0, color: 'rgba(139,61,255,.4)' } }, hover: { background: '#9B57FF', color: WHITE } },
      })),
    ], { dir: 'row', gap: 30, align: 'center', phone: { 'direction@phone': 'column' }, style: {
      background: IDA_MID, radius: 18, padding: pad(30, 34),
      gradient: { from: '#1B1F5A', to: IDA_NIGHT, angle: 135 },
      glows: [{ color: 'rgba(139,61,255,.35)', x: 96, y: 0, width: 360, fade: 70 }],
    } }), 'drift'),
  ])],
});

/**
 * Moving light (approved 15 Nov 2026, effect 1) on EVERY page's hero (Brandon 15 Nov: "not all the Heroes and pages of
 * the subtle quite confidence effects"): the mockup's three lights (.hero .glow: light blue, Core Blue, orange) behind the
 * headline, the same settings as Home's hero, with Ambient effect Moving light, Subtle.
 */
export const HERO_GLOWS = Object.freeze([
  { color: 'rgba(171,223,241,.85)', x: 22, y: 38, width: 460, height: 320, fade: 68 },
  { color: 'rgba(12,74,96,.22)', x: 40, y: 60, width: 420, height: 300, fade: 70 },
  { color: 'rgba(239,108,51,.32)', x: 52, y: 88, width: 360, height: 260, fade: 70 },
]);
export const HERO_LIGHT = Object.freeze({ name: 'light', strength: 'subtle' });
const withHeroLight = (sec) => { sec.style.base.glows = HERO_GLOWS.map((g) => ({ ...g })); sec.style.ambient = { ...HERO_LIGHT }; return sec; };

/** The call block (.call): a Core Blue box inside the content width, closing every page. */
const callBlock = ({ title = "Let's talk about your business.", words = "Book a discovery call. Tell us what's working and what isn't. We'll tell you straight what we'd do and what it would cost. You'll leave with a clear next step." } = {}) => ({
  id: id('s'), label: 'Call block', anchor: undefined,
  // Moving light (approved 15 Nov 2026, effect 1): the mockup's orange light (320 x 240 at 85% 80% of a layer inset -30%)
  // at the same place on Studio's layer (inset -15%): 93% 87%.
  style: {
    ambient: { name: 'light', strength: 'subtle' },
    base: {
      background: BLUE, radius: 20, maxWidth: 1096, maxWidthUnit: 'px', padding: pad(56), margin: { top: 0, bottom: 88, left: 'auto', right: 'auto' }, alignItems: 'center',
      glows: [{ color: 'rgba(239,108,51,.40)', x: 93, y: 87, width: 320, height: 240, fade: 70 }],
    },
    tablet: { margin: { top: 0, bottom: 72, left: 32, right: 32 }, padding: pad(40) },
    phone: { margin: { top: 0, bottom: 56, left: 16, right: 16 }, padding: pad(32, 22), radius: 16 },
  },
  columns: [
    col([
      heading(title, { size: 34, color: WHITE, phone: 28 }),
      para(words, { color: 'rgba(255,255,255,.85)', fontSize: 17, maxWidth: 620, maxWidthUnit: 'px' }),
      para(`Or call ${PHONE}, Monday to Friday, 9 to 5 Central.`, { color: 'rgba(255,255,255,.7)', fontSize: 14 }),
    ], { span: 8, style: { base: { gap: 12 } } }),
    col([button('Book a call', BOOK), button('Talk to us', '/contact/', 'lineWhite')].map((b) => ({ ...b, style: { ...b.style, phone: { widthMode: 'full' } } })), { span: 4, flex: { direction: 'row', justify: 'end', align: 'center', gap: 12, wrap: true } }),
  ],
});

/** Breadcrumbs (.crumbs): each link in Blue 2 (an Icon list's link takes its words' color), the slashes and this page muted. */
const crumbsRow = (crumbs) => rowBox(crumbs.flatMap(([t, h], i) => [
  ...(i ? [inline(text('<p>/</p>', { color: MUTED, fontSize: 13 }))] : []),
  inline(h ? linkList([[t, h]], { color: BLUE2, size: 13 }) : text(`<p>${t}</p>`, { color: MUTED, fontSize: 13 })),
]), { gap: 6, align: 'center', wrap: true });

/** The page hero for inner pages (.phero): sand, breadcrumbs, eyebrow, H1, lead, buttons. */
const pageHero = ({ crumbs, eb, title, sub, btns = [BOOK_ITEM, TALK_ITEM] }) => withHeroLight(band('Page title', [flowCol([
  ...(crumbs ? [crumbsRow(crumbs)] : []),
  ...(eb ? [eyebrow(eb)] : []),
  heading(title, { level: 'h1', size: 48, phone: 34, spacing: -1 }),
  lead(sub),
  ...(btns.length ? buttons(btns) : []),
], { style: { base: { maxWidth: 820, maxWidthUnit: 'px' } } }, 16)], { bg: SAND, top: 72, bottom: 64, phoneTop: 44, phoneBottom: 40 }));

/** Two columns: main words and a side box (.two / .aside). */
const aside = (widgets, { bg = SAND, border = false } = {}) => col(widgets, { span: 5, style: { base: { background: bg, radius: 14, padding: pad(28), gap: 12, ...(border ? { border: { width: 1, color: LINE } } : {}) }, phone: { padding: pad(22) } } });

// search: whether this list is the page's FAQ for search engines. A page carries ONE FAQ block for Google (two are a
// Search Console error): on pages with the lower "Questions about ..." FAQ, the upper "Straight answers." list stays
// visible but unmarked (15 Nov 2026).
const faqList = (items, { search = true } = {}) => w('accordion', { items: items.map(([q, a]) => ({ title: q, body: `<p>${a}</p>` })) }, {
  options: { openFirst: true, icon: 'plus', faq: search, oneOpen: false },
  style: {
    base: { margin: pad(0) },
    parts: {
      item: { border: { width: 0, color: LINE }, boxShadow: { x: 0, y: -1, blur: 0, spread: 0, color: LINE, inset: true }, padding: pad(18, 0), background: 'transparent' },
      title: { fontFamily: 'heading', fontWeight: 700, fontSize: 18, color: INK, background: 'transparent', padding: pad(0) },
      icon: { color: ORANGE, fontSize: 22 },
      content: { color: MUTED, padding: { top: 10, right: 0, bottom: 0, left: 0 }, textDecoration: 'none' },
    },
  },
});

/** Related services as outline chips (a Button group). */
const chips = (list) => w('buttons', { items: list.map(([label, href]) => ({ label, link: link(href), variant: 'outline' })) }, {
  options: { size: 's', gap: 10 },
  style: { base: { margin: pad(0) } },
});

const statement = (label, title, body, { bg = WHITE } = {}) => band(label, [
  col([heading(title, { size: 34, phone: 28 })]),
  col([para(body, { fontSize: 18 })]),
], { bg, gap: 56 });

/* ── header and footer ──────────────────────────────────────────────────── */
export const NAV = [
  ['Services', '/services/'],
  ['Build Your Business', '/build-your-business/', [...TRACKS.map((t) => [t.name, trackUrl(t)]), ['See all four tracks', '/build-your-business/']]],
  ['Pricing', '/pricing/'],
  // Brandon 15 Nov 2026: "The About could contain a small menu for Our Commitment To Non-Profits | How We Work |
  // About Us" (the nonprofit commitment back in the menu as good PR, without crowding the bar).
  ['About', '/about/', [['Our commitment to nonprofits', '/non-profit-commitment/'], ['How we work', '/how-we-work/'], ['About us', '/about/']]],
  ['Insights', '/insights/'],
];

function header(img) {
  return [{
    id: 'site-header', tag: 'header', width: 'contained', label: 'Header',
    style: {
      base: { background: WHITE, padding: { top: 14, bottom: 14, left: 32, right: 32 }, alignItems: 'center', boxShadow: { x: 0, y: -1, blur: 0, spread: 0, color: LINE, inset: true } },
      phone: { padding: { top: 0, bottom: 0, left: 12, right: 12 } },
    },
    columns: [
      // 38 px tall (was 30) with the small-size cut: the A's legs about 4.8 px, a clean diagonal (Brandon chose C, 15 Nov 2026).
      col([w('site-logo', { image: img.logo, link: link('/') }, { options: { height: 38 }, style: { base: { width: 292, widthMode: 'custom', margin: pad(0) }, phone: { maxWidth: 168, maxWidthUnit: 'px' } } })], { span: 3 }),
      col([
        w('nav-menu', {
          // Services and Build Your Business open the approved two-panel mega menus (megaMenus.mjs); the rest are plain links.
          items: NAV.map(([label, href, kids]) => (label === 'Services' ? SERVICES_MEGA : label === 'Build Your Business' ? BYB_MEGA : { label, link: link(href), ...(kids ? { children: kids.map(([l2, h2]) => ({ label: l2, link: link(h2) })) } : {}) })),
          label: 'Main',
        }, {
          // Phone menu Drill-down, full screen, header buttons at the bottom (Brandon approved the phone menu styles 15 Nov 2026:
          // "for Intelligent Analytics I'd go with Drill-down style"); 14 px between links so the bar fits one line.
          options: { align: 'end', pointer: 'underline', indicator: 'chevron', breakpoint: 'tablet', phoneMenu: 'button', phoneStyle: 'drill', phoneOpens: 'screen', phoneButtons: true, space: 14 },
          style: {
            base: { margin: pad(0) },
            parts: {
              links: { color: INK, fontSize: 15, fontWeight: 600, fontFamily: 'heading' },
              linksHover: { color: INK },
              linkCurrent: { color: INK },
              pointer: { background: ORANGE },
              dropdown: { radius: 12, padding: pad(10, 0) },
              dropLinks: { color: INK, fontSize: 15, fontWeight: 500 },
            },
          },
        }),
        // The phone number beside the menu (on wide screens); the phone menu's Call button reads it.
        w('phone-hours', { phone: PHONE, hours: '', email: '' }, { style: { base: { color: BLUE, fontWeight: 700, fontSize: 14, fontFamily: 'heading', margin: pad(0) }, hideOn: { tablet: true } } }),
        button('Book a call', BOOK, 'primary', 's'),
        // A row of the phone menu only: Contact (the mockup's phone menu lists it; the desktop menu does not).
        w('button', { label: 'Contact', link: link('/contact/') }, { options: { variant: 'ghost', size: 's', phoneMenu: true }, style: { base: { color: INK }, hideOn: { desktop: true, tablet: true, phone: true } } }),
      // span 10 (logo 2 + 10 = the full 12): with Nonprofits added the menu needs the room, or Insights wraps to a second line at 1428 px.
      ], { span: 9, flex: { direction: 'row', justify: 'end', align: 'center', gap: 18, wrap: false } }),
    ],
  }];
}

const footHead = (words) => text(`<p><strong>${words}</strong></p>`, { color: WHITE, fontSize: 14, letterSpacing: 0.8, textTransform: 'uppercase', fontFamily: 'heading' });
/** Links in a list with no marks (an Icon list whose icons are hidden: its links take the list's own color). */
const NO_ICON = { name: 'ia-none', svg: '<g/>', viewBox: '0 0 24 24', paint: 'fill' };
const linkList = (rows, { color = ON_DARK, size = 14, inline = false, gap = 8, underline = false, weight } = {}) => w('icon-list', { items: rows.map(([words, href]) => ({ text: words, icon: NO_ICON, ...(href ? { link: link(href) } : {}) })) }, {
  options: { inline, iconSize: 8, gap },
  style: { base: { margin: pad(0) }, parts: { icon: { hidden: true }, text: { color, fontSize: size, lineHeight: 1.5, ...(weight ? { fontWeight: weight } : {}), ...(underline ? { textDecoration: 'underline' } : {}) } } },
});
const footLinks = (title, rows, extra = []) => col([
  footHead(title),
  linkList(rows),
  ...extra,
], { style: { base: { gap: 12 } } });

function footer(img) {
  const FOOT_PAD = (top, bottom) => ({ base: { background: INK, color: ON_DARK, padding: { top, bottom, left: 32, right: 32 } }, phone: { padding: { top: Math.min(top, 40), bottom, left: 16, right: 16 } } });
  return [
    {
      id: 'site-footer', tag: 'footer', width: 'contained', label: 'Footer', perRow: 5, perRowPhone: 2,
      style: { ...FOOT_PAD(64, 40), base: { ...FOOT_PAD(64, 40).base, gap: 32 } },
      columns: [
        col([
          w('site-logo', { image: img.logoWhite, link: link('/') }, { options: { height: 28 }, style: { base: { width: 220, widthMode: 'custom', margin: pad(0) } } }),
          heading('Build your business with Intelligent Analytics.', { level: 'p', size: 17, weight: 700, color: WHITE, spacing: 0, lineHeight: 1.35, hl: 'Intelligent Analytics.', hlFirst: WHITE, hlOwn: false }),
        ], { style: { base: { gap: 16 } } }),
        footLinks('Services', SERVICES.map((s) => [s.name, p(s.slug)])),
        footLinks('Build Your Business', [...TRACKS.map((t) => [t.short, trackUrl(t)]), ['How we work', '/how-we-work/'], ['Pricing', '/pricing/']]),
        footLinks('Company', [['About', '/about/'], ['Nonprofits', '/non-profit-commitment/'], ['Insights', '/insights/'], ['Contact', '/contact/']]),
        footLinks('Talk to us', [[PHONE, `tel:${PHONE.replace(/-/g, '')}`], ['Monday to Friday, 9 to 5 Central'], ['Urbandale, Iowa. Working with clients across the country.']], [button('Book a call', BOOK, 'primary', 's')]),
      ],
    },
    {
      id: 'site-footer-ida', tag: 'footer', width: 'contained', label: 'Footer IDA line',
      style: FOOT_PAD(20, 20),
      columns: [col([
        text("<p>IDA AI is our sister company. We run our clients' businesses on it every day.</p>", { color: ON_DARK, fontSize: 14 }),
        linkList([['Visit getida.ai', IDA]], { color: WHITE, underline: true, weight: 600 }),
      ], { flex: { direction: 'row', wrap: true, align: 'center', gap: 8 }, style: { base: { padding: { top: 20, right: 0, bottom: 0, left: 0 }, boxShadow: { x: 0, y: 1, blur: 0, spread: 0, color: 'rgba(255,255,255,.12)', inset: true } } } })],
    },
    {
      id: 'site-footer-legal', tag: 'footer', width: 'contained', label: 'Footer legal line',
      style: FOOT_PAD(0, 28),
      columns: [
        col([text(`<p>&copy; 2026 Intelligent Analytics</p>`, { color: ON_DARK, fontSize: 13, padding: { top: 18, right: 0, bottom: 0, left: 0 } })], { span: 4 }),
        col([linkList([['Client sign in', SIGN_IN], ['Privacy', '/privacy-policy/'], ['Terms', '/terms-and-conditions/'], ['Data deletion', '/data-deletion/'], ['LinkedIn', SOCIAL.linkedin], ['Facebook', SOCIAL.facebook], ['Instagram', SOCIAL.instagram]], { size: 13, inline: true, gap: 20 })], { span: 8, style: { base: { alignItems: 'end', padding: { top: 18, right: 0, bottom: 0, left: 0 } } } }),
      ],
    },
  ];
}

/* ── pages ───────────────────────────────────────────────────────────────── */
/**
 * A page. Its search title and description are the keyword map's (seoPages.mjs SEO_META, plan section 3; Brandon approved
 * "keyword titles on every page" 15 Nov 2026). Its lower half for search engines and AI search (seoSections) goes below
 * the approved top, before the call block that closes the page.
 */
/**
 * Website Studio search builds (MOCKUP_IA_SEO_PAGE_2026-11-15, approved 15 Nov 2026). B2, This page > Page >
 * Structured data: the ten service pages are a Service of Intelligent Analytics, served in the Des Moines metro, Iowa
 * and the United States (the mockup's search data line); About and Contact say what they are. B3, Site settings >
 * Business details for search: the phone, hours, Urbandale, Iowa and the area served the site shows; no email (the
 * site shows none: D-SD-EMAIL); no social profiles until Brandon gives the real ones (plan question 4). B1, About this
 * business, for AI tools: the approved About search description.
 */
export const AREA_SERVED = 'Des Moines metro, Iowa, United States';
const searchKind = (pid) => (pid.startsWith('svc-') ? { kind: 'service', area: AREA_SERVED } : pid === 'about' ? { kind: 'about' } : pid === 'contact' ? { kind: 'contact' } : null);
export const SEARCH_SETTINGS = {
  about: 'Intelligent Analytics is a business consulting firm in Urbandale, Iowa. We help small businesses and nonprofits set up how they run, and keep it running.',
  business: {
    phone: PHONE, city: 'Urbandale', state: 'Iowa', areaServed: AREA_SERVED,
    hours: [{ days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], opens: '09:00', closes: '17:00' }],
  },
};

const page = (pid, title, slug, sections, { seoTitle, description, noindex } = {}) => {
  const list = sections.flat().filter(Boolean);
  const lower = seoSections(pid);
  if (lower.length) {
    const at = list.map((x) => x.label).lastIndexOf('Call block');
    list.splice(at >= 0 ? at : list.length, 0, ...lower);
  }
  const [t, d] = SEO_META[pid] || [];
  return {
    schema: 'ia-design', version: 1, mode: 'website', id: pid, title,
    meta: { title: t || seoTitle || `${title} | Intelligent Analytics`, ...(slug ? { slug } : {}), ...((d || description) ? { description: d || description } : {}), ...(noindex ? { noindex: true } : {}), ...(searchKind(pid) ? { schema: searchKind(pid) } : {}) },
    theme: THEME,
    sections: list,
  };
};

/* ── the lower half, for search engines and AI search ──────────────────────
 * The approved pattern (projects/PLAN_IA_SITE_SEO_AI_SEARCH_2026-11-15.md section 2, walks/MOCKUP_IA_SEO_PAGE_2026-11-15.html):
 * the entity sentence, what's included, step by step, who it's for, where we work, the long FAQ (Accordion > "Mark these as
 * questions and answers for search engines (FAQ)" on), related services and reading (the imported posts at
 * /insights/<post>/), and the updated date. The quieter look (approved question 6): smaller headings, sand and white bands,
 * one small Book a call link. One H2 per section, worded as what it answers; the first line under it is the answer.
 */
export const DETAIL = 'Detail: ';
const svcLink = (k) => (Array.isArray(k) ? k : [svc(k).name, p(svc(k).slug)]);
const lowH2 = (words) => heading(words, { size: 28, phone: 24 });
const lowCol = (widgets, max = 820) => col(widgets, { style: { base: { gap: 14, maxWidth: max, maxWidthUnit: 'px' } } });
function seoSections(pid) {
  const x = SEO[pid];
  if (!x) return [];
  // Each group is one or two bands that share a color (a title band and its cards); groups alternate sand and white,
  // ending on white above the call block.
  const groups = [];
  const one = (label, columns, o = {}) => [label, columns, o];
  groups.push([one(`${DETAIL}about`, [lowCol([lowH2(x.entity.title), ...x.entity.lines.map((l) => para(l, { fontSize: 17 })),
    ...(x.entity.person ? [para(`When you call, you talk to the person who will do the work: <strong>${PERSON.name}</strong>, ${PERSON.role}.`, { fontSize: 16 })] : [])])])]);
  if (x.included) groups.push([
    one(`${DETAIL}what's included title`, [lowCol([lowH2(x.included.title), para(x.included.lead)])], { bottom: 0 }),
    one(`${DETAIL}what's included`, x.included.groups.map(([h, items]) => card([h3(h, { size: 17 }), ticks(items, { fontSize: 15 })], { p: 22 })), { perRow: 3, gap: 20, top: 32 }),
  ]);
  if (x.steps) groups.push([one(`${DETAIL}step by step`, [lowCol([lowH2(x.steps.title), text(`<ol>${x.steps.items.map(([b, t]) => `<li><strong>${b}</strong> ${t}</li>`).join('')}</ol>`, { color: INK, fontSize: 16, lineHeight: 1.7 })])])]);
  if (x.who) groups.push([
    one(`${DETAIL}who it's for title`, [lowCol([lowH2(x.who.title), para(x.who.lead)])], { bottom: 0 }),
    one(`${DETAIL}who it's for`, x.who.items.map(([h, b]) => card([h3(h, { size: 17 }), para(b, { fontSize: 15 })], { p: 22 })), { perRow: 3, gap: 20, top: 32 }),
  ]);
  groups.push([one(`${DETAIL}where we work`, [lowCol([lowH2('Where we work'), para(whereLine(x.where), { fontSize: 17 }),
    para(`Call <a href="tel:5152002100">${PHONE}</a>, Monday to Friday, 9 to 5 Central, or <a href="${BOOK}"><strong>book a call &rarr;</strong></a>`, { fontSize: 15 })])])]);
  groups.push([one(`${DETAIL}questions`, [lowCol([lowH2(x.faq.title), faqList(x.faq.items)])])]);
  const r = x.related;
  groups.push([
    one(`${DETAIL}related services and reading title`, [lowCol([lowH2('Related services and reading')])], { bottom: 0 }),
    one(`${DETAIL}related services and reading`, [
      col([h3('Services', { size: 18 }), chips(r.services.map(svcLink)), ...(r.more ? [h3(r.more[0], { size: 18 }), chips(r.more[1])] : [])], { span: 5, style: { base: { gap: 12 } } }),
      col([h3(r.postsTitle || 'Read more', { size: 18 }), text(`<ul>${r.posts.map((s) => `<li><a href="${post(s)}">${POST_TITLES[s]}</a></li>`).join('')}</ul>`, { color: INK, fontSize: 15, lineHeight: 1.6 }),
        para(`Page updated ${UPDATED}.`, { fontSize: 13 })], { span: 7, style: { base: { gap: 12 } } }),
    ], { gap: 48, align: 'start', top: 28, bottom: 88 }),
  ]);
  const bands = groups.flatMap((g, i) => {
    const bg = (groups.length - 1 - i) % 2 ? SAND : WHITE;
    return g.map(([label, columns, o]) => band(label, columns, { bg, top: 64, bottom: 64, ...o }));
  });
  // The lower half starts under a thin line, so it reads as the detail after the short version.
  bands[0].style.base.boxShadow = { x: 0, y: 1, blur: 0, spread: 0, color: LINE, inset: true };
  return bands;
}

function home(img) {
  const heroCard = col([
    h3('What we cover on the first call', { size: 18 }),
    para('All about your business.', { fontSize: 14, margin: { top: 0, right: 0, bottom: 10, left: 0 } }),
    ...[["What's working", 'So we build on it.'], ["What isn't", 'Where time and money leak out.'], ["What you've tried", 'So we start from where you are.'], ["What we'd do first", 'A clear plan you can act on.']].map(([b, t], i) => rowBox([
      // Steps glow in turn (approved 15 Nov 2026, effect 4): an orange Ring over each number, 1.5 s apart.
      ambientTurn(numberDot(i + 1, { bg: MIST, color: BLUE, size: 32 }), 'ring', i * 1.5, ORANGE),
      group([heading(b, { level: 'p', size: 15, weight: 700, spacing: 0, lineHeight: 1.45 }), para(t, { fontSize: 15, lineHeight: 1.45 })], { gap: 0 }),
    ])),
  ], { span: 5, style: {
    base: { background: WHITE, border: { width: 1, color: LINE }, radius: 18, padding: pad(28), gap: 12, boxShadow: { x: 0, y: 20, blur: 50, spread: 0, color: 'rgba(11,28,36,.08)' } }, phone: { padding: pad(22) },
    // Effect 6 on the first-call card: only its shadow deepens under the pointer (no Float: not approved).
    hover: { boxShadow: { x: 0, y: 26, blur: 60, spread: 0, color: 'rgba(11,28,36,.13)' } }, transition: 250,
  } });

  const hero = band('Hero', [
    flowCol([
      eyebrow('Business consulting · Urbandale, Iowa'),
      // 52 px: "Build your business with" needs 635 px at 56 and the column has 607, so it broke into 3 lines (clicked 15 Nov).
      heading('Build your business with Intelligent Analytics.', { level: 'h1', size: 52, phone: 38, hl: 'Intelligent Analytics.', hlDraw: true, spacing: -1.4, lineHeight: 1.1 }),
      lead("We're business consultants. We sit down with you, find what's holding the business back, and set up the website, marketing, operations and numbers to fix it. One team, start to finish.", { maxWidth: 600, maxWidthUnit: 'px' }),
      ...buttons([BOOK_ITEM, { label: 'See what we do', link: link('/services/'), variant: 'outline' }]),
      w('icon-list', { items: ['Discovery call first', 'Fixed-price projects', 'Clients across the country'].map((t) => ({ text: t, icon: DOT })) }, {
        options: { inline: true, iconSize: 6, gap: 18 },
        style: { base: { margin: pad(0) }, parts: { icon: { color: ORANGE }, text: { color: MUTED, fontSize: 14 } } },
      }),
    ], { span: 7 }),
    heroCard,
  ], { bg: SAND, top: 84, bottom: 88, align: 'center', gap: 56, phoneTop: 44, phoneBottom: 52 });
  hero.style.base.gradient = { from: WHITE, to: SAND, angle: 180 };
  // Moving light (approved 15 Nov 2026, effect 1): the mockup's three lights (.hero .glow), behind the headline.
  hero.style.base.glows = HERO_GLOWS.map((g) => ({ ...g }));
  hero.style.ambient = { ...HERO_LIGHT };

  const tracks = TRACKS.map((t) => card([
    text(`<p>${t.homeTag}</p>`, { color: BLUE2, fontSize: 12, fontWeight: 600, letterSpacing: 1, textTransform: 'uppercase' }),
    h3(t.short, { href: trackUrl(t) }),
    para(t.line, { fontSize: 15 }),
  ], { edge: 'top', edgeColor: t.color }));

  const who = [
    ['Service businesses', 'That have outgrown spreadsheets, sticky notes and five logins.'],
    ['Nonprofits', 'That need to track the people they serve and report to funders. <a href="/non-profit-commitment/"><strong>Our commitment &rarr;</strong></a>'],
    ['Teams with a one-of-a-kind problem', "That need something built that off-the-shelf software won't do."],
  ].map(([t, b]) => card([h3(t), para(b, { fontSize: 15 })], { edge: 'left', edgeColor: ORANGE }));

  return page('home', 'Home', null, [
    hero,
    statement('Not more tools', "Most small businesses don't need more tools.", "They need the right few, set up properly, by someone who understands how the business actually runs. That's the work we do. We look at the whole picture first, then fix things in the order that pays off."),
    band('What we do title', [secHead('What we do', 'From your website to your reports. One team.')], { bg: SAND, bottom: 0 }),
    band('What we do', SERVICES.map(tile), { bg: SAND, top: 40, bottom: 0, perRow: 5, perRowPhone: 2, gap: 20 }),
    band('What we do link', [col([arrowLink('See all services', '/services/')])], { bg: SAND, top: 28 }),
    band('Build Your Business title', [secHead('Build Your Business', 'Four tracks that cover the whole business.', 'Start with the one that hurts most, or run all four.')], { bottom: 0 }),
    band('Build Your Business', tracks, { top: 40, bottom: 0, perRow: 4, gap: 20 }),
    band('Build Your Business link', [col([arrowLink('How the four tracks work', '/build-your-business/')])], { top: 28 }),
    stepsBand('How we work', 'How we work', 'Straight talk, a fixed price, and a team that sees it through.', [
      ['Talk to us', "A discovery call. You tell us what's going on."],
      ['Get a plan and a price', 'Projects are fixed price, agreed before we start.'],
      ['We set it up', 'We build it, move your data over and train your team.'],
      ['We stay with you', 'A monthly retainer, or call us when you need us.'],
    ], { link: ['More on how we work', '/how-we-work/'] }),
    band('Who we work with title', [secHead('Who we work with', 'Businesses that are ready to stop patching things together.')], { bottom: 0 }),
    band('Who we work with', who, { top: 40, bottom: 40, perRow: 3, gap: 20 }),
    idaSister(img),
    callBlock(),
  ], {
    seoTitle: 'Small Business Consulting in Iowa | Intelligent Analytics',
    description: 'Business consulting for small businesses and nonprofits. We set up your website, marketing, operations and reporting, then keep it running. Urbandale, Iowa.',
  });
}

const KEEP_TOOLS = () => 'Already on Mailchimp, Brevo or another tool you like? Keep it. We connect it into IDA, so your numbers still land in one place.';
const IDA_LINE = "IDA AI is our sister company's software. We run our clients' businesses on it every day.";
const BOOKKEEPING = 'Because you run on IDA, your bookkeeping and invoicing tools live in the same place as your jobs and customers.';

/** A service card on the hub (the approved card: icon, name, one line, ticks, Learn more). */
const serviceCard = (s) => card([
  serviceIcon(s.key),
  h3(s.name, { href: p(s.slug) }),
  para(s.line, { fontSize: 15 }),
  ticks(s.bullets, { fontSize: 14, margin: { top: 6, right: 0, bottom: 8, left: 0 } }),
  arrowLink('Learn more', p(s.slug), { fontSize: 15 }),
]);
const menuIcon = (icon) => w('icon', { icon, label: '' }, { options: { size: 22, view: 'stacked', shape: 'square' }, style: { base: { color: BLUE, background: MIST, radius: 10, padding: pad(9) } } });
/** A service the menu lists without a page of its own (SEO, CRM Setup, ...): the same card, no link. A menu link with its own page outside the ten (HESTIA) keeps Learn more. */
const menuCard = (l, href) => card([
  menuIcon(l.icon),
  h3(l.label, href ? { href } : {}),
  para(l.line, { fontSize: 15 }),
  ...(href ? [arrowLink('Learn more', href, { fontSize: 15 })] : []),
]);
/**
 * The hub's four groups, as the Services mega menu groups them (megaMenus.mjs, approved 15 Nov 2026): each a
 * section at the anchor the menu's group link and "All of" link open (#digital-presence, #digital-marketing,
 * #custom-software-ai, #data-analytics-reporting). A menu link to one of the ten service pages shows that
 * service's card; Marketing, CRM and leads (a page the menu has no row for) leads Digital Marketing, so every
 * one of the ten pages keeps its card on the hub.
 */
export const HUB_GROUP_EXTRA = Object.freeze({ 'digital-marketing': ['leads'] });
function hubGroups() {
  return SERVICES_MEGA.groups.flatMap((g, i) => {
    const anchor = String(g.link.href).split('#')[1];
    const seen = new Set();
    const cards = [];
    for (const key of HUB_GROUP_EXTRA[anchor] || []) { seen.add(key); cards.push(serviceCard(svc(key))); }
    for (const l of g.links) {
      const href = String(l.link.href);
      const s = SERVICES.find((x) => p(x.slug) === href);
      if (s) { if (!seen.has(s.key)) { seen.add(s.key); cards.push(serviceCard(s)); } continue; }
      cards.push(menuCard(l, href.includes('#') ? null : href));
    }
    const bg = i % 2 ? SAND : WHITE;
    return [
      band(`${g.name} title`, [secHead(null, g.name, g.line)], { bg, anchor, bottom: 0 }),
      band(g.name, cards, { bg, top: 40, perRow: 3, gap: 20 }),
    ];
  });
}

function servicesHub() {
  return page('services', 'Services', 'services', [
    pageHero({ eb: 'Services', title: 'Everything a small business runs on, set up by one team.', sub: 'Pick one service or bring us the whole business. Either way you work with the same people from the first call to the last fix.' }),
    ...hubGroups(),
    statement('How the services fit together', 'How the services fit together.', "Most of our work touches more than one of these. A new website is only worth it if the leads land in your CRM and somebody follows up. That's why we look at the whole business on the first call, then do the work in the order that pays off first.", { bg: SAND }),
    idaBox('Where it runs', `${IDA_LINE} ${KEEP_TOOLS()}`, undefined, undefined, { top: 88 }),
    callBlock(),
  ], {
    seoTitle: 'Business Consulting Services | Intelligent Analytics',
    description: 'Websites and SEO, marketing and CRM, operations, automations, custom software, reporting, integrations, IT, hosting and branding. One team. Book a discovery call.',
  });
}

/**
 * A service page, the Website design frame (mockup page "Website design"):
 * hero, What we do with a side box, How it goes, Questions with Goes well with, call block.
 */
function servicePage(s, o) {
  const related = o.related.map((k) => (k.startsWith('track:') ? (() => { const t = TRACKS.find((x) => x.key === k.slice(6)); return [t.name, trackUrl(t)]; })() : [svc(k).name, p(svc(k).slug)]));
  const whatSide = o.get ? aside([h3('What you get', { size: 18 }), ticks(o.get, { fontSize: 15 }), ...buttons([BOOK_ITEM], { stackPhone: false })]) : null;
  const extras = (o.extras || []).map((x) => (x.kind === 'ida' ? idaBox(x.title, x.body, x.linkWords, x.href, { top: 0 }) : band(x.title, [col([
    ...(x.eb ? [eyebrow(x.eb)] : []), heading(x.title, { size: 30, phone: 26 }), ...(x.body ? [para(x.body, { fontSize: 17 })] : []), ...(x.list ? [ticks(x.list)] : []), ...(x.links || []).map(([t, h]) => arrowLink(t, h)),
  ], { style: { base: { gap: 14, maxWidth: 820, maxWidthUnit: 'px' } } })], { bg: x.bg || WHITE, top: x.top ?? 0 })));
  return page(`svc-${s.key}`, s.name, s.slug, [
    pageHero({ crumbs: [['Services', '/services/'], [s.name]], eb: o.eb || s.name, title: o.h1, sub: o.sub }),
    band('What we do', [
      col([eyebrow('What we do'), heading(o.whatTitle || 'What we do.', { size: 36, phone: 28, margin: undefined }), o.rich ? richTicks(o.what) : ticks(o.what)], { span: 7, style: { base: { gap: 16 } } }),
      whatSide || aside([h3('Where to start', { size: 18 }), para('A discovery call. We look at what you have, tell you what we would do first and what it would cost.', { fontSize: 15 }), ...buttons([BOOK_ITEM], { stackPhone: false })]),
    ], { gap: 48, align: 'start' }),
    ...extras,
    ...(o.steps ? stepsBand('How it goes', 'How it goes', o.stepsTitle || 'How it goes.', o.steps, { perRow: o.steps.length === 3 ? 3 : 4 }) : []),
    band('Questions', [
      col([eyebrow('Questions'), heading('Straight answers.', { size: 36, phone: 28 }), faqList(o.faq, { search: false })], { span: 7, style: { base: { gap: 14 } } }),
      aside([
        h3('Goes well with', { size: 18 }), chips(related),
        ...(o.track ? [h3('Part of a track', { size: 18, margin: undefined }), text(`<p>${o.track[0]} <a href="${o.track[1]}"><strong>${o.track[2]} &rarr;</strong></a></p>`, { color: MUTED, fontSize: 15 })] : []),
      ], { bg: WHITE, border: true }),
    ], { gap: 48, align: 'start', top: o.steps ? 88 : 0 }),
    callBlock(o.call ? { title: o.call } : {}),
  ], { seoTitle: o.seoTitle, description: o.meta });
}

function servicePages() {
  return [
    servicePage(svc('web'), {
      eb: 'Services · Websites and SEO', h1: 'A website that gets found and gets you calls.', sub: 'Your website has one job: turn a stranger into a phone call. We design it, write it with you, build it and get it found, then keep it working.',
      whatTitle: 'Planned, written, built and found.', rich: true,
      what: [
        ['Plan the site before we design it.', 'The pages, what each one says, and what you want a visitor to do next.'],
        ['Design and build it, desktop and phone.', 'Fast pages, clear words, a button on every page.'],
        ['Write the copy with you, in your words.', 'Clear, specific and true to your business.'],
        ['Local SEO.', 'Your Google Business Profile, service-area pages, and the basics search engines and AI search look for.'],
        ['Lead capture.', 'Forms and booking that land in your CRM, not a forgotten inbox.'],
        ['Moving an old site.', "We keep the addresses that already rank and redirect the rest, so you keep the traffic you've earned."],
      ],
      get: ['A site you can edit yourself, or have us edit for you.', 'Search Console and analytics set up in your name.', 'A short list of what to do next for SEO, in plain words.'],
      stepsTitle: 'Four steps, and you see it the whole way.',
      steps: [['Talk to us', 'A discovery call about your business, your customers and what the site needs to do.'], ['Plan and price', 'You get the page list, the plan and a fixed price before we start.'], ['Design, write and build', 'You see it as it comes together and tell us what to change.'], ['Launch and get found', 'We set up search, analytics and your Google Business Profile, then watch the first weeks closely.']],
      faq: [
        ['How long does a website take?', "Most websites take two to four weeks. The first full draft is usually ready in about two weeks, which leaves time for your changes. A larger site or a move from an old site can take longer. You'll know the timeline before we start."],
        ['Can I keep my current site?', "Sometimes the right answer is to fix what you have. We'll tell you on the call."],
        ['Will I own it?', 'Yes. Your domain, your words and your design are yours. If you ever leave, we hand it all over.'],
        ['Do you do SEO without a new website?', "Yes. Start with a call and we'll look at what you have."],
      ],
      related: ['brand', 'leads', 'host'], track: ['Website Strategy and SEO Strategy are engagements in', '/build-your-business/brand/', 'Build Your Brand'],
      call: "Let's talk about your website.",
      seoTitle: 'Small Business Websites and SEO | Intelligent Analytics', meta: 'Small business website design and local SEO. A fast, clear site that gets found, captures leads and sends them where they get answered. Book a discovery call.',
    }),
    servicePage(svc('leads'), {
      h1: 'Every lead answered. Every customer remembered.', sub: "Most businesses don't have a lead problem. They have a follow-up problem. We set up the CRM, the campaigns and the follow-up so nothing slips.",
      what: ['A CRM set up around how you actually sell: stages that match your process, not a template', 'Lead capture from your site, calls and forms', 'Email and text campaigns, including the ones that win back past customers', 'A referral program that runs on its own', 'Source tracking so you know which marketing pays'],
      extras: [{ kind: 'ida', title: 'Keep the tools you like', body: KEEP_TOOLS(), linkWords: 'See Integrations', href: '/services/integrations/' }],
      steps: [['Talk to us', 'A discovery call about how you sell today.'], ['Map it', 'We map how a lead becomes a customer today.'], ['Set it up', 'We set it up and move your contacts over, cleaned.'], ['Train and check', "We train your team and check the first month's numbers with you."]],
      faq: [['Do I have to switch email tools?', KEEP_TOOLS()], ['Can you run the campaigns for us?', 'Yes, on a monthly retainer. See <a href="/pricing/">Pricing</a>.']],
      related: ['web', 'auto', 'chart'],
      seoTitle: 'Marketing, CRM and Lead Generation | Intelligent Analytics', meta: 'We set up your CRM, campaigns and lead capture so every lead is answered and tracked. Small business marketing that runs. Book a discovery call.',
    }),
    servicePage(svc('ops'), {
      h1: 'Run the day without the whiteboard.', sub: 'We map how work moves from the first call to the final payment, then set up the jobs, scheduling and booking to match.',
      what: ['Map how a job flows today and where it leaks time or money', 'Jobs set up from quote to completion', 'Scheduling and dispatch for one truck or several', 'Online booking customers can use', 'Customer and team portals', "Job briefs so the crew knows what they're walking into"],
      extras: [{ kind: 'ida', title: 'Bookkeeping in the same place', body: BOOKKEEPING, linkWords: 'See IDA at getida.ai', href: IDA }],
      steps: [['Talk to us', 'A discovery call about how your day runs.'], ['Process map', 'What really happens, not the idealized version.'], ['Set up and move your data', 'Jobs, scheduling and booking set up, your records moved over.'], ['Train and adjust', 'We train the team and adjust after the first weeks.']],
      faq: [['Can you work with how we do things now?', 'Yes. We start with how you work and improve the parts that will pay off most.']],
      related: ['auto', 'link', 'track:foundation'],
      seoTitle: 'Job, Scheduling and Booking Setup | Intelligent Analytics', meta: 'Jobs, scheduling, dispatch and online booking set up for service businesses, from first call to final payment. Book a discovery call with Intelligent Analytics.',
    }),
    servicePage(svc('auto'), {
      h1: 'Let the repeat work run itself.', sub: "If someone on your team does the same thing every day, it can probably be automated. We find those steps, decide what's worth automating, and build it so it runs the same way every time.",
      what: ['Follow-ups on quotes and missed calls', 'Appointment reminders', 'Approvals and handoffs between people', 'Alerts when something needs a person to look', 'Reports that send themselves'],
      extras: [{ title: 'How we decide', body: 'We automate what saves the most time and costs the least to run first, and keep a person in the loop where judgment matters.', bg: WHITE }],
      faq: [["How do I know it's running?", 'You get a heads-up whenever something needs a person, and so do we.']],
      related: ['leads', 'link', 'track:engine'],
      seoTitle: 'Business Automation Services | Intelligent Analytics', meta: 'We automate the repeat work in your business: follow-ups, reminders, approvals and handoffs, with a person in the loop where it matters. Book a discovery call.',
    }),
    servicePage(svc('code'), {
      h1: 'Software built for the work only you do.', sub: 'When off-the-shelf software makes you bend to it, we build what fits. Every build is one of a kind, planned and built by the same people.',
      whatTitle: 'When custom makes sense.',
      what: ['Your process is specific to you', "The tools you tried don't fit", 'The work crosses several systems and nobody owns the gaps'],
      extras: [
        { title: 'What we build', eb: 'What we build', bg: SAND, top: 88, list: [`Custom apps: internal tools and customer-facing features for one process done well, on the web or on phones; we work out which fits on the call.`, 'Data engineering and reporting: a database of your own, data pulled in from the tools you use and cleaned, and reports your team can build themselves.', 'HESTIA for nonprofits: one place for the people you serve, the help you give and the reports funders ask for.'], links: [['HESTIA for nonprofits', '/services/custom-software/hestia/']] },
        { title: 'Build or buy', top: 88, body: "We recommend the best fit for the job, and sometimes that's a tool you can buy today.", links: [['Read: When to Build vs. Buy', post('when-to-build-vs-buy-decision-framework')]] },
      ],
      steps: [['Talk to us', 'A discovery call about the work and the gaps.'], ['Scope on one page', 'What it does, for whom, and what done looks like.'], ['Fixed-price proposal', 'Scope, timeline and price in writing.'], ['Build in stages you see', 'Then we hand it over with documentation.']],
      stepsTitle: 'How a build goes.',
      faq: [['How do I scope a project?', `Start on one page. Read <a href="${post('scope-software-project')}">How to Scope a Custom Software Project on One Page</a>, or bring it to a discovery call.`]],
      related: ['link', 'chart', 'auto'],
      seoTitle: 'Custom Software for Small Business | Intelligent Analytics', meta: 'Custom apps, data engineering and reporting built for how your business works. Fixed-price proposals after a discovery call. Urbandale, Iowa.',
    }),
    servicePage(svc('chart'), {
      h1: 'Know your numbers without opening a spreadsheet.', sub: "Most dashboards get opened twice and forgotten. We start with the questions you need answered, pick the few numbers that answer them, and build reports your team will actually read.",
      what: ['KPI framework: the handful of numbers that drive your business, not fifty from a template', 'Dashboards for each person who reads them', 'Margin per job, cost to win a customer, and the other numbers most service businesses never calculate', 'Data cleanup so the numbers can be trusted'],
      steps: [['Questions first', 'What you need to know to run the business.'], ['Then data', 'Where the numbers live and how to trust them.'], ['Then the dashboard', 'Built for the person who reads it.']],
      faq: [['My data is a mess. Can we still start?', "That's the normal starting point. We find what's worth cleaning and clean that first."], ['Can you review the numbers with us each month?', 'Yes, on a monthly retainer.']],
      related: ['code', 'track:clarity'],
      seoTitle: 'KPI Dashboards and Business Reports | Intelligent Analytics', meta: 'Pick the numbers that matter, get your data in one place and read it at a glance. KPI frameworks, dashboards and reports for small businesses.',
    }),
    servicePage(svc('link'), {
      h1: 'Keep the tools you like. Stop retyping.', sub: "When your tools don't talk, people do the typing. We map how data should move, then connect it so it moves on its own.",
      what: ['Map your workflows before connecting anything', 'Connect your tools to IDA, where your strategy runs', 'Move data out of old systems', 'Keep an eye on the connections so they keep running smoothly'],
      extras: [
        { kind: 'ida', title: 'Keep the tools you like', body: KEEP_TOOLS(), linkWords: 'Read: How to map your workflows', href: post('plan-software-integration') },
      ],
      faq: [['Do I have to switch tools?', KEEP_TOOLS()], ['Where do we start?', `With a map of how your work moves today. Read <a href="${post('plan-software-integration')}">How to Map Your Workflows Before You Connect Two Tools</a>, or bring it to a discovery call.`]],
      related: ['auto', 'code', 'track:engine'],
      seoTitle: 'Business Software Integrations | Intelligent Analytics', meta: 'We connect the tools you already use so data moves on its own. Keep the software you like and still see everything in one place. Book a discovery call.',
    }),
    servicePage(svc('it'), {
      h1: 'The tech underneath, set up right.', sub: 'Email that lands, accounts your team can actually get into, and files where everyone can find them. We set up the tech underneath your business and keep it tidy.',
      what: ['Microsoft 365 set up and cleaned up: Teams, SharePoint, Power Automate, Power BI', 'Business email and domains', 'User accounts and access when people join or leave'],
      faq: [['Do you work with Google Workspace too?', 'Yes, if Google Workspace is what your team prefers. We recommend Microsoft 365 and set most clients up there.'], ['Can you clean up what we already have?', 'Yes. Most IT work starts with what is already there.']],
      related: ['host', 'link'],
      seoTitle: 'Small Business IT Services | Intelligent Analytics', meta: 'Microsoft 365, business email, domains and the tech underneath your business, set up right and kept that way. Book a discovery call with Intelligent Analytics.',
    }),
    servicePage(svc('host'), {
      h1: 'Your site, kept fast, safe and up to date.', sub: "You shouldn't have to think about your website's hosting. We handle the domain, the hosting, the updates and the backups, and we're a call away.",
      whatTitle: "What's in it.",
      what: ['Hosting and domain handled for you', 'Updates and backups', 'A check that forms still deliver leads', 'A person to call'],
      faq: [['Can you take over a site someone else built?', 'Yes. Start with a call and we will look at what you have.']],
      related: ['web', 'it'],
      seoTitle: 'Website Hosting and Care Plans | Intelligent Analytics', meta: 'We host your website, handle the domain, and keep it updated and backed up. Book a discovery call.',
    }),
    servicePage(svc('brand'), {
      h1: "A look that's yours, used the same way everywhere.", sub: "A brand isn't a logo. It's how you show up every time: the website, the emails, the invoices, the truck. We build the pieces and make sure they match.",
      what: ['Logo', 'Brand kit: colors, fonts and how to use them', 'Brand voice: how you sound in writing', 'Templates for the things you send most'],
      faq: [['We already have a logo. Can you work with it?', "Usually, yes. We'll show you how to get the most out of it."]],
      related: ['web', 'leads'],
      seoTitle: 'Small Business Branding and Logos | Intelligent Analytics', meta: "Logo, colors, fonts and a voice that's yours, used the same way on your website, emails, trucks and invoices. Small business branding. Book a discovery call.",
    }),
  ];
}

function hestia() {
  return page('hestia', 'HESTIA for nonprofits', 'services/custom-software/hestia', [
    pageHero({ crumbs: [['Services', '/services/'], ['Custom software', '/services/custom-software/'], ['HESTIA']], eb: 'Custom software · Nonprofits', title: 'HESTIA: one place for the people you serve.', sub: 'Client records, the help you give, and the reports your funders and board ask for, without the spreadsheet scramble. We set it up, move your records over and support it.', btns: [{ label: 'Talk to us about HESTIA', link: link(BOOK), variant: 'primary' }] }),
    band('Who it is for', [
      col([eyebrow('Who it is for'), heading('Nonprofits that have outgrown spreadsheets and report to funders.', { size: 30, phone: 26 }), para('Any nonprofit, whatever its size.')], { span: 7, style: { base: { gap: 14 } } }),
      aside([h3('Moving from your old system', { size: 18 }), para('We move your records over and check them with you before you switch.', { fontSize: 15 }), h3('Pricing', { size: 18 }), para('Priced after a call. Nonprofits get preferred pricing.', { fontSize: 15 }), arrowLink('Our commitment to nonprofits', '/non-profit-commitment/', { fontSize: 15 })]),
    ], { gap: 48, align: 'start' }),
    callBlock({ title: 'Talk to us about HESTIA.' }),
  ], { seoTitle: 'HESTIA: Software for Nonprofits | Intelligent Analytics', description: 'HESTIA keeps the people you serve, the help you give and your funder reports in one place. Set up and supported by Intelligent Analytics.' });
}

/** One track block of the Build Your Business hub (.tblock). */
const trackBlock = (t, i, { first } = {}) => {
  const s = band(t.name, [
    col([
      text(`<p><strong>TRACK ${i + 1}</strong></p>`, { color: ORANGE, fontSize: 14, letterSpacing: 1.4, fontFamily: 'heading' }),
      h3(t.name, { size: 28, href: trackUrl(t) }),
      text(`<p>${t.tag}</p>`, { color: BLUE2, fontSize: 13, fontWeight: 600, letterSpacing: 1, textTransform: 'uppercase' }),
      para(t.why),
      arrowLink('See the track', trackUrl(t), { margin: { top: 6, right: 0, bottom: 0, left: 0 } }),
    ], { span: 5, style: { base: { gap: 8 } } }),
    col([engGrid(t)], { span: 7 }),
  ], { top: first ? 88 : 40, bottom: 40, gap: 40, align: 'start' });
  if (!first) s.style.base.boxShadow = { x: 0, y: 1, blur: 0, spread: 0, color: LINE, inset: true };
  return s;
};
const engGrid = (t) => group(t.engagements.map(([slug, name, line]) => linkCard({ icon: null, title: name, body: line, href: engUrl(t, slug), p: 16, titleSize: 16, radius: 12 })), { dir: 'grid', cols: 2, gap: 12 });

function byb() {
  const how = [
    ['Fixed price, scoped on a discovery call', 'Each engagement is a project with a fixed number, agreed before anything starts.'],
    ['Weeks, not months', 'Most engagements run two to four weeks. A full track runs six to twelve weeks, depending on the track.'],
    ['The plan actually gets built', 'You keep everything we write down. And because we set up what we plan, the plan carries straight into the build.'],
    ['Then we run it with you', "When the plan is in place, we run it with you in IDA AI, our sister company's software."],
  ].map(([t, b]) => card([h3(t), para(b, { fontSize: 15 })]));
  return page('byb', 'Build Your Business', 'build-your-business', [
    pageHero({ eb: 'Build Your Business', title: 'Four tracks. The whole business.', sub: 'Every business we work with needs the same four things: a brand that brings in work, a foundation that runs, numbers you can trust and an engine that does the repeat work. Start with the one that hurts most, or run all four.', btns: [BOOK_ITEM, { label: 'How we work', link: link('/how-we-work/'), variant: 'outline' }] }),
    ...TRACKS.map((t, i) => trackBlock(t, i, { first: i === 0 })),
    band('How the tracks work title', [secHead('How the tracks work', 'One engagement or the whole track.')], { bg: SAND, top: 88, bottom: 0 }),
    band('How the tracks work', how, { bg: SAND, top: 40, bottom: 28, perRow: 2, gap: 20 }),
    idaBox('What it costs', 'Every engagement has a fixed price, agreed after a discovery call and before anything starts.', 'See pricing', '/pricing/', { bg: SAND, bottom: 88 }),
    statement('Not sure where to start', 'Not sure where to start?', "That's what the first call is for. Most people start with the track that's costing them the most right now. We'll help you pick."),
    callBlock(),
  ], { seoTitle: 'Build Your Business: Four Tracks | Intelligent Analytics', description: 'Four consulting tracks that cover the whole business: Brand, Foundation, Clarity and Engine. Fixed-price engagements after a discovery call.' });
}

function trackPage(t, i) {
  const pg = t.page;
  const s = svc(pg.service);
  return page(`track-${t.key}`, t.name, `build-your-business/${t.key}`, [
    pageHero({ crumbs: [['Build Your Business', '/build-your-business/'], [t.name]], eb: `Track ${i + 1} · ${t.tag}`, title: `${t.name}.`, sub: pg.sub }),
    statement('Why this comes first', 'Why this comes first.', pg.first),
    band('Engagements title', [secHead('The engagements', `${t.engagements.length} engagements in ${t.name}.`)], { bg: SAND, bottom: 0 }),
    band('Engagements', [col([engGrid(t)])], { bg: SAND, top: 40 }),
    band('How long and what it costs', [
      col([eyebrow('How long and what it costs'), heading('Fixed price, agreed before we start.', { size: 30, phone: 26 }), para(`${pg.faq.find(([q]) => /How long/.test(q))?.[1] || ''} Every engagement has a fixed price, agreed after a discovery call and before anything starts.`), arrowLink('See pricing', '/pricing/')], { span: 7, style: { base: { gap: 14 } } }),
      aside([h3('The service that builds it', { size: 18 }), para(`When the plan is ready, ${s.name[0].toLowerCase()}${s.name.slice(1)} is how we set it up.`, { fontSize: 15 }), arrowLink(s.name, p(s.slug), { fontSize: 15 })]),
    ], { gap: 48, align: 'start' }),
    band('Questions', [col([eyebrow('Questions'), heading('Straight answers.', { size: 36, phone: 28 }), faqList(pg.faq, { search: false })], { style: { base: { gap: 14, maxWidth: 820, maxWidthUnit: 'px' } } })], { top: 0 }),
    callBlock(),
  ], { seoTitle: pg.seoTitle, description: pg.meta });
}

/**
 * The engagement pages keep their live body text (live since May 2026), edited to the new voice
 * (copy 4.5; the words are in engagements.mjs). The live page's sections, in its order: the engagement
 * (heading, intro, three paragraphs) beside What's next; Deliverables (What you get) and "the right fit
 * if" (Who it's for) side by side; the four questions (FAQ schema) beside the "Part of the track" line;
 * the closing question and line as the call block.
 */
function engagementPages() {
  const out = [];
  for (const t of TRACKS) {
    const real = t.engagements.filter(([slug]) => slug);
    real.forEach(([slug, name, line], i) => {
      const next = real[i + 1];
      const b = ENGAGEMENT_BODY[slug];
      if (!b) throw new Error(`no body text for the engagement page ${slug}`);
      const title = `${name} | ${t.name} | Intelligent Analytics`;
      out.push(page(`eng-${slug}`, name, `build-your-business/${t.key}/${slug}`, [
        pageHero({ crumbs: [['Build Your Business', '/build-your-business/'], [t.name, trackUrl(t)], [name]], eb: t.name, title: name, sub: line }),
        band('What this is', [
          col([eyebrow('What this is'), heading(b.heading, { size: 30, phone: 26 }), para(b.intro, { color: INK, fontSize: 18 }), ...b.paras.map((x) => para(x))], { span: 7, style: { base: { gap: 14 } } }),
          aside([
            h3("What's next", { size: 18 }),
            ...(next ? [para('The next engagement in the track:', { fontSize: 15 }), arrowLink(next[1], engUrl(t, next[0]), { fontSize: 15 })] : [para('The last engagement in the track. See the whole track:', { fontSize: 15 }), arrowLink(t.name, trackUrl(t), { fontSize: 15 })]),
            para('The service that builds it:', { fontSize: 15 }), arrowLink(svc(t.page.service).name, p(svc(t.page.service).slug), { fontSize: 15 }),
          ]),
        ], { gap: 48, align: 'start' }),
        band('What you get', [
          card([eyebrow('What you get'), h3('Deliverables', { size: 22 }), ticks(b.get, { fontSize: 15 })], { p: 28 }),
          card([eyebrow("Who it's for"), h3('This engagement is the right fit if...', { size: 22 }), ticks(b.fit, { fontSize: 15 })], { p: 28 }),
        ], { bg: SAND, perRow: 2, gap: 20 }),
        band('Questions', [
          col([eyebrow('Questions'), heading('Straight answers.', { size: 36, phone: 28 }), faqList(b.faq, { search: false })], { span: 7, style: { base: { gap: 14 } } }),
          aside([
            h3('Part of a track', { size: 18 }),
            para(`Part of ${t.name}, ${TRACK_LINE[t.key]}.`, { fontSize: 15 }),
            arrowLink(`All ${t.name} engagements`, trackUrl(t), { fontSize: 15 }),
          ], { bg: WHITE, border: true }),
        ], { gap: 48, align: 'start' }),
        callBlock({ title: b.call, words: `${b.close} You'll leave with a clear next step.` }),
      ], { seoTitle: title.length > 60 ? `${name} | Intelligent Analytics` : title, description: `${line} A fixed-price engagement after a discovery call.` }));
    });
  }
  return out;
}

function howWeWork() {
  const steps = [
    ['Talk to us', `A discovery call. You tell us what's working, what isn't and what you've already tried. We ask a lot of questions. You get a straight read on how we can help.`],
    ['Get a plan and a price', "We write down what we'd do, in what order, and what it costs. Projects get a fixed price with the scope, timeline and deliverables spelled out before any work starts."],
    ['We set it up', "We build it, move your data over, connect the tools you're keeping and train your team. You see it as it comes together."],
    ['We stay with you', 'Most clients keep us on a monthly retainer to run the plan with them. Some call us when they need us and pay by the hour. Your choice.'],
  ];
  const count = [
    ['Straight answers', 'We recommend what pays off for you, and we tell you why.'],
    ['A fixed price on projects', 'You know the number before we start.'],
    ['One team', 'The people who plan it are the people who build it, so the plan carries straight through.'],
    ['Plain words', "You'll understand what we're doing and why."],
    ['Quick replies', 'Within one business day, usually the same day.'],
    ['From anywhere', "We're in Urbandale, Iowa, and work with clients across the country. We come on site when it helps."],
  ].map(([t, b]) => card([h3(t), para(b, { fontSize: 15 })]));
  return page('how', 'How we work', 'how-we-work', [
    pageHero({ eb: 'How we work', title: 'Straight talk, a fixed price, and a team that sees it through.', sub: "Here's exactly what happens when you work with us, from the first call to the day you stop thinking about it.", btns: [BOOK_ITEM] }),
    band('Four steps', steps.map(([t, b], i) => step(i + 1, t, b)), { perRow: 2, gap: 20 }),
    band('What you can count on title', [secHead('What you can count on', 'The way we do business.')], { bg: SAND, bottom: 0 }),
    band('What you can count on', count, { bg: SAND, top: 40, perRow: 3, gap: 20 }),
    idaBox('Where your business runs', `${IDA_LINE} Your website, customers, jobs and reports live in one place, and that's where we run your strategy with you. Your bookkeeping and invoicing tools are in there too. Already on Mailchimp, Brevo or another tool you like? Keep it. We connect it into IDA, so your numbers still land in one place.`, undefined, undefined, { top: 88, bottom: 48 }),
    band('Questions', [col([eyebrow('Questions'), heading('Before you call.', { size: 36, phone: 28 }), faqList([
      ['What if I only need one thing?', "That's fine. Plenty of clients start with one service."],
      ['Do you work with nonprofits?', 'Yes, with preferred pricing set case by case on a call. <a href="/non-profit-commitment/"><strong>Our commitment to nonprofits &rarr;</strong></a>'],
    ], { search: false })], { style: { base: { gap: 14, maxWidth: 820, maxWidthUnit: 'px' } } })], { top: 0 }),
    callBlock(),
  ], { seoTitle: 'How We Work | Intelligent Analytics', description: 'A discovery call, a written plan and a fixed price, then we set it up and stay with you. How a project with Intelligent Analytics goes, start to finish.' });
}

function pricing() {
  const way = (title, sub, lines) => card([h3(title, { size: 22 }), text(`<p>${sub}</p>`, { color: BLUE2, fontSize: 13, fontWeight: 600, letterSpacing: 1, textTransform: 'uppercase' }), ...lines.map((l) => para(l, { fontSize: 15 }))], { edge: 'top', edgeColor: ORANGE });
  return page('pricing', 'Pricing', 'pricing', [
    pageHero({ eb: 'Pricing', title: 'Three ways to work with us.', sub: "We talk first. Once we know what you need, you get a price in writing before any work starts." }),
    band('Three ways', [
      way('Projects', 'Fixed price', ['For a defined piece of work: a new website, a CRM setup, a Build Your Business engagement.', 'Scope, timeline, deliverables and price in writing before we start.']),
      way('Monthly retainers', 'Ongoing', ['For businesses that want us running the plan with them: marketing, reporting reviews, updates and fixes, the next improvement.', 'Month to month. Priced after a discovery call.']),
      way('Pay as you go', 'As needed', ['For one-off help, questions and small fixes.', 'Priced after a discovery call.']),
    ], { perRow: 3, gap: 20 }),
    idaBox('Software', `Your business runs on IDA AI, from our sister company. Your IDA AI subscription is separate from our work and priced on getida.ai. ${KEEP_TOOLS()}`, 'See IDA pricing', 'https://getida.ai/pricing/', { bottom: 24 }),
    idaBox('Nonprofits', "Preferred pricing, set case by case on a call. No standard discount; we look at what you need and what makes sense.", 'Our commitment to nonprofits', '/non-profit-commitment/'),
    callBlock(),
  ], { seoTitle: 'How We Price Our Work | Intelligent Analytics', description: 'Three ways to work with Intelligent Analytics: fixed-price projects, monthly retainers and pay-as-you-go help. Every price is agreed on a call before work starts.' });
}

function caseStudies() {
  return page('case-studies', 'Case studies', 'case-studies', [
    pageHero({ eb: 'Case studies', title: 'Real work for real clients.', sub: 'What the problem was, what we did, and what changed.', btns: [BOOK_ITEM] }),
    band('Coming', [col([para("Case studies are coming. In the meantime, book a call and we'll talk through work like yours.", { fontSize: 18 })], { style: { base: { gap: 14, maxWidth: 820, maxWidthUnit: 'px' } } })]),
    callBlock(),
  ], { seoTitle: 'Case Studies | Intelligent Analytics', description: 'Real work for real clients: what the problem was, what we did and what changed.', noindex: true });
}

function about() {
  const beliefs = [
    "Most small businesses don't need more tools. They need the right few, set up properly.",
    'Tell people the truth. On the first call you get an honest read on what will help most.',
    'Plan it and build it with the same team, so the plan becomes the build.',
    'Fixed prices on projects, so you can budget for it.',
  ];
  return page('about', 'About', 'about', [
    pageHero({ eb: 'About', title: "We're business consultants. We help you build the business.", sub: 'Intelligent Analytics is a consulting firm in Urbandale, Iowa. We work with small businesses and nonprofits on the website, the marketing, the operations, the numbers and the tech underneath, and we stay to keep it running.' }),
    band('Who you will work with', [
      col([eyebrow("Who you'll work with"), heading('When you call, you talk to the person who will do the work.', { size: 30, phone: 26 }), para('Intelligent Analytics is a small firm on purpose. The person on your first call is the person who plans the work and sees it through.')], { span: 7, style: { base: { gap: 14 } } }),
      aside([h3('What we believe', { size: 18 }), ticks(beliefs, { fontSize: 15 })]),
    ], { gap: 48, align: 'start' }),
    band('Who we work with', [
      card([h3('Service businesses'), para('That have outgrown spreadsheets, sticky notes and five logins.', { fontSize: 15 })], { edge: 'left', edgeColor: ORANGE }),
      card([h3('Nonprofits'), para('That need to track the people they serve and report to funders. <a href="/non-profit-commitment/"><strong>Our commitment &rarr;</strong></a>', { fontSize: 15 })], { edge: 'left', edgeColor: ORANGE }),
      card([h3('Teams that need custom software'), para("That need something built that off-the-shelf software won't do.", { fontSize: 15 })], { edge: 'left', edgeColor: ORANGE }),
    ], { bg: SAND, perRow: 3, gap: 20 }),
    idaBox('The software we run on', IDA_LINE, undefined, undefined, { top: 88, bottom: 24 }),
    callBlock(),
  ], { seoTitle: 'About Intelligent Analytics | Consultants in Urbandale, Iowa', description: 'Intelligent Analytics is a business consulting firm in Urbandale, Iowa. We help small businesses and nonprofits set up how they run, and stay to keep it running.' });
}

function nonprofits() {
  const blocks = [
    ['How pricing works', 'Preferred pricing on our work, decided case by case on a call. There is no standard discount; we look at what you need and what makes sense.'],
    ['Who qualifies', 'A 501(c)(3) is a starting point, not a requirement. Fiscally sponsored projects, community organizations and mission-based social enterprises may qualify.'],
    ['Grant budgets', 'Projects are fixed price, so they fit in a grant budget. We write a scoped proposal letter for your grant applications.'],
    ['HESTIA', 'One place for the people you serve, the help you give and the reports your funders ask for. <a href="/services/custom-software/hestia/"><strong>See HESTIA &rarr;</strong></a>'],
    ['Straight answers', 'An honest read on what will help your organization most.'],
  ].map(([t, b]) => card([h3(t), para(b, { fontSize: 15 })]));
  return page('nonprofits', 'Our commitment to nonprofits', 'non-profit-commitment', [
    pageHero({ eb: 'Nonprofits', title: "Good help shouldn't be priced out of reach.", sub: 'Nonprofits often have the hardest operations problems and the smallest budgets. We offer preferred pricing on our work, decided case by case on a call.', btns: [{ label: 'Talk to us', link: link(BOOK), variant: 'primary' }] }),
    band('Our commitment', blocks, { perRow: 3, gap: 20 }),
    callBlock({ title: "Let's talk about your organization." }),
  ], { seoTitle: 'Nonprofit Consulting and Software | Intelligent Analytics', description: 'Preferred pricing for nonprofits on consulting and setup. Fixed-price projects you can put in a grant budget. Book a discovery call with Intelligent Analytics.' });
}

/**
 * How-to's IDA AI demo series (Brandon 15 Nov 2026, T16-4: link out). One card per series, an Icon box with
 * a play icon (the site's whole-card link), its title and one line, linking to the series on getida.ai.
 * The series list is getida.ai's own (getida-site/videos.mjs). An Icon box, not the poster: getida.ai is not
 * live yet, so its poster files cannot be referenced, and embedding six posters would make the page heavy.
 */
export const DEMO_SERIES_URL = 'https://getida.ai/how-to/#videos';
/**
 * Each series' one line on this site. getida.ai's blurbs name IDA's products (ARION, SPARK, ...), which this
 * site never does (its copy rule), so the line is said without them. A new series on getida.ai with no line
 * here falls back to getida.ai's blurb, and the copy-rule test then names it.
 */
export const DEMO_SERIES_LINES = Object.freeze({
  'meet-ida': 'What IDA is, how you talk to it, and what it does for you.',
  'website-seo': 'Your website, built for you and helped to get found.',
  marketing: 'Your campaigns sent, and the follow-up done for you.',
  'get-paid': 'The invoice sent, and what is owed chased.',
  'your-numbers': 'Your books and reports: how the business is doing.',
  automations: 'The work that happens on its own, by your rules.',
});
const demoSeries = () => [
  band('IDA AI demo series title', [secHead('Videos', 'IDA AI demo series', 'Short videos of the software we set up for our clients. The series lives on the website of IDA AI, our sister company.')], { bg: SAND, bottom: 0 }),
  band('IDA AI demo series', VIDEO_SERIES.map((s) => col([linkCard({ icon: 'play', title: s.title, body: DEMO_SERIES_LINES[s.key] ?? s.blurb, href: DEMO_SERIES_URL })])), { bg: SAND, top: 40, perRow: 3, perRowPhone: 1, gap: 20 }),
];

// The site's own posts, filled at publish (Website Studio's Posts widget, "Fill from: latest"). The blog posts come over
// from WordPress at cutover with Website > Posts > Bring posts over from WordPress, onto the Insights landing page
// (/insights/<post>/; each old address redirects). Fill from: latest (every post), or a WordPress category or tag
// (How-to: the How-To & Resources category; the Brief: the "newsletter" tag all seven issues carry, one of them
// filed under Newsletter rather than The Intelligence Brief). `count` is Posts shown (6 when not set).
const postsList = (source = 'latest', count) => w('posts', { source, posts: [] }, { ...(count ? { options: { count } } : {}), style: { base: { margin: pad(0) } } });
/**
 * Every post reachable from the lists (15 Nov 2026: the three lists showed the 6 newest of 95 and nothing linked to
 * pages 2 to 8). The Posts widget's look with page numbers (Look: Signal, card grid; Pagination > More posts: Page
 * numbers): on Insights, the posts' landing page, 12 a page with numbers to /insights/page/2/ to the last (publish draws
 * those pages in the same look). Page numbers work only on the landing page and on category and tag pages (only those
 * get /page/N/ addresses), so Articles shows the newest 12 with "Older articles" to /insights/page/2/, and How-to shows
 * all its guides with "Every how-to guide" to its category page (which pages on). Your site's colors; no featured post,
 * filter bar or heading band (the page has its own); author and tags off (as the cards before).
 */
const POSTS_LOOK = Object.freeze({
  post_skin: 'signal', use_site_colors: true, image_mode: 'featured_image', columns: 3, posts_per_page: 12,
  show_featured: false, filter_bar: false, show_hero: false, show_subscribe: false, show_stats: false, show_footer_cta: false,
  show_author: false, show_tags: false, show_view_count: false, pagination_type: 'numbers',
});
export const POSTS_PAGED = Object.freeze({
  insights: { source: 'latest', options: { ...POSTS_LOOK } },
  articles: { source: 'latest', options: { ...POSTS_LOOK, pagination_type: 'none', archive_link: `/${POSTS_LANDING}/page/2/`, archive_label: 'Older articles' } },
  'how-to': { source: 'category:how-to-resources', options: { ...POSTS_LOOK, posts_per_page: 24, pagination_type: 'none', archive_link: '/category/how-to-resources/', archive_label: 'Every how-to guide' } },
});
const pagedPosts = (key) => w('posts', { source: POSTS_PAGED[key].source, posts: [] }, { options: { ...POSTS_PAGED[key].options }, style: { base: { margin: pad(0) } } });
function insights() {
  const tiles = [
    ['Articles', '/articles/', 'Straight talk on marketing, operations, numbers and tech.'],
    ['How-to', '/how-to/', 'Step-by-step help for the work you can do yourself.'],
    ['Newsletter', '/intelligence-brief/', `The Intelligence Brief. One letter a month.`],
  ].map(([t, h, b]) => card([h3(t, { href: h }), para(b, { fontSize: 15 }), arrowLink(`Open ${t}`, h, { fontSize: 15 })], { edge: 'top', edgeColor: BLUE }));
  return [
    page('insights', 'Insights', 'insights', [
      pageHero({ eb: 'Insights', title: 'Insights.', sub: 'Plain-English reading on running a small business. No fluff.', btns: [] }),
      band('Sections', tiles, { perRow: 3, gap: 20 }),
      band('Newest posts', [col([eyebrow('Newest posts'), para(`Filter by topic: Operations and Admin; CRM and Marketing; SEO and Digital Presence; Business Finance and Unit Economics; Automation and Orchestration; Custom Software and Integrations; Build Your Business; Brandon's Take.`, { fontSize: 15, maxWidth: 820, maxWidthUnit: 'px' }), pagedPosts('insights')], { style: { base: { gap: 12 } } })], { bg: SAND }),
      band('Newsletter sign-up', [col([h3('Get The Intelligence Brief.', { size: 24 }), para('One email a month. Unsubscribe any time.')], { style: { base: { gap: 10, maxWidth: 820, maxWidthUnit: 'px' } } })]),
      callBlock(),
    ], { seoTitle: 'Articles, How-To and Newsletter | Intelligent Analytics', description: 'Plain-English articles, how-tos and a monthly newsletter on running a small business: marketing, operations, numbers, automation and software.' }),
    page('articles', 'Articles', 'articles', [
      pageHero({ crumbs: [['Insights', '/insights/'], ['Articles']], eb: 'Insights', title: 'Articles', sub: 'Straight talk on running a small business.', btns: [] }),
      band('Posts', [col([pagedPosts('articles')])]),
      callBlock(),
    ], { seoTitle: 'Articles | Intelligent Analytics', description: 'Articles on marketing, operations, numbers, automation and software for small businesses and nonprofits.' }),
    page('how-to', 'How-to', 'how-to', [
      pageHero({ crumbs: [['Insights', '/insights/'], ['How-to']], eb: 'Insights', title: 'How-to', sub: 'Step-by-step help for the work you can do yourself.', btns: [] }),
      band('Posts', [col([pagedPosts('how-to')])]),
      ...demoSeries(),
      callBlock(),
    ], { seoTitle: 'How-To Guides | Intelligent Analytics', description: 'Step-by-step guides for small business owners: pipelines, lead capture, keyword research, workflows and more.' }),
    page('intelligence-brief', 'The Intelligence Brief', 'intelligence-brief', [
      pageHero({ crumbs: [['Insights', '/insights/'], ['The Intelligence Brief']], eb: 'Newsletter', title: 'The Intelligence Brief', sub: `One letter a month on what's changing for small businesses and what to do about it.`, btns: [] }),
      band('Issues', [col([eyebrow('Archive'), para('Issues 001 to 007, April to October 2026.'), postsList('tag:newsletter-issue', 12)], { style: { base: { gap: 12, maxWidth: 820, maxWidthUnit: 'px' } } })]),
      callBlock(),
    ], { seoTitle: 'The Intelligence Brief | Intelligent Analytics', description: "One letter a month on what's changing for small businesses and what to do about it, from Intelligent Analytics." }),
  ];
}

function contact() {
  const row = (label, value) => rowBox([
    text(`<p>${label}</p>`, { color: MUTED, fontSize: 15, fontWeight: 600, fontFamily: 'heading', width: 110, widthMode: 'custom' }),
    text(`<p>${value}</p>`, { color: INK, fontSize: 15 }),
  ], { phoneColumn: true, phoneGap: 2, style: { padding: pad(12, 0), boxShadow: { x: 0, y: -1, blur: 0, spread: 0, color: LINE, inset: true } } });
  return page('contact', 'Contact', 'contact', [
    pageHero({ eb: 'Contact', title: 'Talk to us.', sub: "The fastest way to start is a discovery call. Tell us what's going on and we'll tell you straight what we'd do.", btns: [] }),
    band('Contact', [
      col([
        group([
          eyebrow('Book a call', { color: WHITE }),
          heading('Pick a time that works.', { size: 30, color: WHITE, phone: 26 }),
          para("We'll ask what's working, what isn't and what you've tried. You'll leave with a clear next step.", { color: 'rgba(255,255,255,.85)' }),
          ...buttons([BOOK_ITEM]),
        ], { gap: 12, style: { background: BLUE, radius: 18, padding: pad(36) } }),
      ], { span: 7, style: { base: { gap: 24 } } }),
      col([
        group([
          row('Phone', `<a href="tel:5152002100">${PHONE}</a>`),
          row('Hours', 'Monday to Friday, 9 AM to 5 PM Central'),
          row('Replies', 'Within one business day, usually the same day'),
          row('Where', `Urbandale, Iowa. By appointment only. Most work happens on calls and screen shares; we come on site when it helps.`),
        ], { gap: 0 }),
        group([
          h3('What happens next', { size: 20 }),
          ticks(['We reply within one business day.', 'A discovery call to understand the business.', 'A written plan and a fixed price, if it makes sense to go ahead.'], { fontSize: 15 }),
        ], { gap: 12, style: { background: SAND, radius: 14, padding: pad(24) } }),
        para(`Already a client? <a href="${SIGN_IN}"><strong>Sign in &rarr;</strong></a>`, { fontSize: 15 }),
      ], { span: 5, style: { base: { gap: 24 } } }),
    ], { gap: 28, align: 'start' }),
  ], { seoTitle: 'Contact Intelligent Analytics | Book a Discovery Call', description: 'Book a discovery call or phone Intelligent Analytics in Urbandale, Iowa. We reply within one business day, usually the same day.' });
}

/**
 * Legal pages (Brandon's answers, 15 Nov 2026). Privacy and Terms: the Intelligent Analytics wording written
 * 13 Nov (knowledge-base projects/LEGAL_TERMS_PRIVACY_IDA_AND_IA_2026-11-13.md, source getida-site/legal.mjs,
 * one text for both brands so they never drift). Data deletion: the live page's instructions word for word
 * (a Meta or Google app may have this address registered), read from intelligentanalyticsdm.com 15 Nov 2026.
 * Built from Studio widgets only (headings, paragraphs, lists).
 */
const legalBlocks = (sections, updated) => [
  para(`<em>Last updated ${updated}.</em>`, { fontSize: 15 }),
  ...sections.flatMap((sec) => [
    // 16 Nov 2026: an Anchor before a section with an id (/terms-and-conditions/#help-improve-ida).
    ...(sec.id ? [w('anchor', { name: sec.id }, {}), ...(sec.aliases || []).map((a) => w('anchor', { name: a }, {}))] : []),
    heading(sec.h, { level: 'h2', size: 24, phone: 22, spacing: -0.2 }),
    ...(sec.ps || []).map((x) => para(x)),
    ...(sec.items?.length ? [text(`<ul>${sec.items.map((x) => `<li>${x}</li>`).join('')}</ul>`, { color: MUTED, fontSize: 16, lineHeight: 1.6 })] : []),
  ]),
];
const DATA_DELETION = [
  { ps: ['Intelligent Analytics connects to Facebook, Instagram and LinkedIn on behalf of our clients so that we can publish content to, and read performance data from, the business accounts those clients authorize.'] },
  { h: 'How to request deletion of your data', ps: ['Ask your account manager at Intelligent Analytics for a Data Deletion Request, or call 515-200-2100, and tell us:'], items: ['Your full name', 'The email address associated with your Intelligent Analytics account', 'The Facebook Page, Instagram Business account or LinkedIn Page you connected', 'Whether you want the connection removed only, or all stored data deleted'] },
  { h: 'What we do', items: ['We acknowledge your request within 2 business days.', 'We revoke the access tokens for the connected accounts on receipt.', 'We delete the stored data within 30 days and email you a confirmation.'] },
  { h: 'You can also disconnect yourself at any time', ps: ['Sign in at portal.intelligentanalyticsdm.com and use the Disconnect button on the connected account under Social Channels. Disconnecting revokes and deletes the stored access token immediately.', "To remove Intelligent Analytics' access from Facebook's side: Facebook > Settings & privacy > Settings > Apps and websites > Intelligent Analytics Social > Remove."] },
];
function legal(pid, title, slug, body, description, { noindex } = {}) {
  const blocks = pid === 'data-deletion'
    ? [...DATA_DELETION.flatMap((sec) => [
        ...(sec.h ? [heading(sec.h, { level: 'h2', size: 24, phone: 22, spacing: -0.2 })] : []),
        ...(sec.ps || []).map((x) => para(x)),
        ...(sec.items?.length ? [text(`<ul>${sec.items.map((x) => `<li>${x}</li>`).join('')}</ul>`, { color: MUTED, fontSize: 16, lineHeight: 1.6 })] : []),
      ]), para('Effective date: September 4, 2026', { fontSize: 15 })]
    : legalBlocks(pid === 'terms' ? termsSections(LEGAL_BRANDS.ia) : privacySections(LEGAL_BRANDS.ia), LEGAL_UPDATED);
  return page(pid, title, slug, [
    pageHero({ eb: 'Intelligent Analytics', title, sub: body, btns: [] }),
    band('Body', [col(blocks, { style: { base: { maxWidth: 820, maxWidthUnit: 'px', gap: 12 } } })], { top: 56 }),
  ], { seoTitle: `${title} | Intelligent Analytics`, description, noindex });
}

/* ── the site ────────────────────────────────────────────────────────────── */
export function buildSite(images) {
  n = 0;
  const pages = [
    home(images), servicesHub(), ...servicePages(), hestia(), byb(), ...TRACKS.map(trackPage), ...engagementPages(),
    howWeWork(), pricing(), caseStudies(), about(), nonprofits(), ...insights(), contact(),
    legal('privacy-policy', 'Privacy Policy', 'privacy-policy', 'How Intelligent Analytics handles your information.', 'How Intelligent Analytics handles your information.'),
    legal('terms', 'Terms and Conditions', 'terms-and-conditions', 'Terms for working with Intelligent Analytics.', 'Terms for working with Intelligent Analytics.'),
    legal('data-deletion', 'Data Deletion Instructions', 'data-deletion', 'How to ask Intelligent Analytics to delete your data.', 'How to ask Intelligent Analytics to delete your data.'),
  ];
  return {
    schema: 'ia-design-site', version: 1, id: 'intelligentanalyticsdm-com', name: 'Intelligent Analytics', lang: 'en', origin: 'https://intelligentanalyticsdm.com',
    theme: THEME,
    header: header(images), footer: footer(images),
    pages,
    settings: {
      // This website's own Brand kit (Site settings > Brand kit for this site): IA's colors and the locked I6 logo.
      brand: { primary: BLUE, secondary: BLUE2, accent: ORANGE, text: INK, background: WHITE, logo: { src: images.logo.src, alt: 'Intelligent Analytics' } },
      // Site settings > Site icon: the IA mark (images.mjs siteIcon), on every page's browser tab.
      ...(images.siteIcon ? { icon: images.siteIcon } : {}),
      colors: [
        { token: '@g1', name: 'Core Blue', value: BLUE }, { token: '@g2', name: 'Action Orange', value: ORANGE }, { token: '@g3', name: 'Ink', value: INK },
        { token: '@g4', name: 'Blue 2', value: BLUE2 }, { token: '@g5', name: 'Sand', value: SAND }, { token: '@g6', name: 'Mist', value: MIST },
        { token: '@g7', name: 'Line', value: LINE }, { token: '@g8', name: 'Muted text', value: MUTED },
      ],
      typography: { heading: HEADING_FONT, body: BODY_FONT, baseSize: 16 },
      buttons: { radius: 10, weight: 700, caps: false },
      layout: { contentWidth: 1096, columnGap: 20 },
      // Search engines and AI tools (studio builds B1 and B3).
      search: SEARCH_SETTINGS,
    },
  };
}

export default { buildSite, SERVICES, TRACKS, NAV, BOOK, IDA, PHONE };
