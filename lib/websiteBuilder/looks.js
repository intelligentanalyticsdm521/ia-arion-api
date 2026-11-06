/**
 * lib/websiteBuilder/looks.js — the four looks a new website can have, and the
 * color math behind them (Brandon's approved mockup "AI website in minutes",
 * 6 Nov 2026, step C: "Every look uses YOUR brand colors and fonts ... Bold
 * adds accent colors worked out from your brand colors ... No brand:
 * suggested colors").
 *
 * A LOOK is a style named for how it looks, like the IA Plugin Posts section
 * styles (Simple / Classic / Bold). It is the Website Studio theme the site is
 * written on (skin, scheme, preset: Portal src/design/themes.ts) plus how the
 * builder lays the sections out (where the brand color fills a band, where
 * the page stays light). The Studio's three presets are renamed into this set
 * (simple = Modern, classic = Classic, bold = Bold); Minimal is the simple
 * preset on the dark scheme. The skin stays Signal: with useBrandColors the
 * brand kit's colors drive every button, link and band, so the palette only
 * sets the neutral page colors.
 *
 * PURE: no I/O, no Date, no random. Every function here is tested
 * (test/websiteBuilder-looks.test.js).
 */

/** The looks, in the order step C shows them. */
export const LOOKS = Object.freeze([
  Object.freeze({
    id: 'classic', name: 'Classic', studioPreset: 'classic',
    theme: Object.freeze({ skin: 'signal', scheme: 'light', preset: 'classic', useBrandColors: true }),
    blurb: 'Your main color across the top of each page, soft corners.',
    accents: 0,
  }),
  Object.freeze({
    id: 'bold', name: 'Bold', studioPreset: 'bold',
    theme: Object.freeze({ skin: 'signal', scheme: 'light', preset: 'bold', useBrandColors: true }),
    blurb: 'Big color bands, square buttons, plus two accent colors.',
    accents: 2,
  }),
  Object.freeze({
    id: 'modern', name: 'Modern', studioPreset: 'simple',
    theme: Object.freeze({ skin: 'signal', scheme: 'light', preset: 'simple', useBrandColors: true }),
    blurb: 'Light, lots of space, your color on buttons and links.',
    accents: 0,
  }),
  Object.freeze({
    id: 'minimal', name: 'Minimal', studioPreset: 'simple',
    theme: Object.freeze({ skin: 'signal', scheme: 'dark', preset: 'simple', useBrandColors: true }),
    blurb: 'Dark pages with your color as the one bright thing.',
    accents: 0,
  }),
]);

export const LOOK_IDS = Object.freeze(LOOKS.map((l) => l.id));

export function lookFor(id) {
  return LOOKS.find((l) => l.id === id) || LOOKS[0];
}

/** The look a Studio theme reads as ("Theme: Signal · light · classic" becomes "Classic"). */
export function lookOfTheme(theme) {
  const t = theme || {};
  if (t.preset === 'bold') return 'bold';
  if (t.preset === 'classic') return 'classic';
  return t.scheme === 'dark' ? 'minimal' : 'modern';
}

/* ── Color math ─────────────────────────────────────────────────────────── */

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

export function normHex(v) {
  const m = HEX.exec(String(v || '').trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return `#${h.toUpperCase()}`;
}

export function hexToRgb(hex) {
  const h = normHex(hex);
  if (!h) return null;
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
}

export function rgbToHex([r, g, b]) {
  return `#${[r, g, b].map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/** [h 0-360, s 0-1, l 0-1] */
export function hexToHsl(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((n) => n / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

export function hslToHex([h, s, l]) {
  const hh = (((h % 360) + 360) % 360) / 360;
  if (s === 0) return rgbToHex([l * 255, l * 255, l * 255]);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return rgbToHex([f(hh + 1 / 3) * 255, f(hh) * 255, f(hh - 1 / 3) * 255]);
}

function channel(c) {
  const x = c / 255;
  return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1-21; null for something that is not a color. */
export function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  if (la == null || lb == null) return null;
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** The shortest way round the color wheel between two hues, 0-180. */
export function hueDistance(a, b) {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

/** A color reads as a color (not grey, not near white or black). */
function isChromatic(hsl) {
  return !!hsl && hsl[1] >= 0.15 && hsl[2] > 0.08 && hsl[2] < 0.94;
}

/** An accent stays in the brand's family: within this many degrees of a brand hue (analogous). */
export const ACCENT_MAX_HUE_TURN = 35;
/** ...but is not a brand color again: at least this far round, or this much lighter or darker. */
export const ACCENT_MIN_HUE_DISTANCE = 12;
export const ACCENT_MIN_LIGHTNESS_STEP = 0.1;
/** An accent fills buttons and bands with white words on it: at least 3:1 (WCAG large text and UI parts). */
export const ACCENT_MIN_CONTRAST_ON_WHITE = 3;

/** Darken (keeping hue and saturation) until white words read on it. Pure. */
function readableOnWhite(h, sat, l0) {
  let l = l0;
  let hex = hslToHex([h, sat, l]);
  while (contrast(hex, '#FFFFFF') < ACCENT_MIN_CONTRAST_ON_WHITE && l > 0.12) {
    l -= 0.02;
    hex = hslToHex([h, sat, l]);
  }
  return { hex, l };
}

/**
 * Accent colors worked out from the brand colors, for a look that needs more
 * colors than the business has (Bold). They stay in the brand's FAMILY
 * (Brandon, 6 Nov 2026, on Summit's green and gold coming out magenta and
 * purple): a neighbour of each brand hue (an analogous turn of at most
 * ACCENT_MAX_HUE_TURN degrees, never the complement), darkened until white
 * words read on it, and never a brand color again. A business whose colors
 * are greys gets a deep slate and a deeper one. Deterministic.
 *
 * Rule: for the main color, then the second, then the accent color: try
 * turns of +25, -25, +15, -15 degrees with the color's own saturation (at
 * least 55%), darkened for white words; keep the first that is apart from
 * every brand color and from the accent already chosen (ACCENT_MIN_HUE_DISTANCE
 * round, or ACCENT_MIN_LIGHTNESS_STEP lighter or darker).
 *
 * @param {{primary?: string, secondary?: string, accent?: string}} colors
 * @param {number} [count=2]
 * @returns {string[]} hex colors
 */
export function suggestAccents(colors = {}, count = 2) {
  const brand = [colors.primary, colors.secondary, colors.accent].map(normHex).filter(Boolean);
  const brandHsl = brand.map(hexToHsl);
  const sources = brandHsl.filter(isChromatic);
  const apart = (hsl, others) => others.every((o) => hueDistance(o[0], hsl[0]) >= ACCENT_MIN_HUE_DISTANCE || Math.abs(o[2] - hsl[2]) >= ACCENT_MIN_LIGHTNESS_STEP || o[1] < 0.15);
  const out = [];
  const chosen = [];
  for (const src of sources) {
    if (out.length >= count) break;
    const sat = Math.min(0.72, Math.max(0.5, src[1]));
    // Yellows darken to olive: from a yellow, turn toward amber first.
    const turns = src[0] >= 35 && src[0] <= 75 ? [-25, -15, -35, 25, 15, 35] : [25, -25, 15, -15, 35, -35];
    for (const turn of turns) {
      const h = (src[0] + turn + 360) % 360;
      const { hex } = readableOnWhite(h, sat, Math.min(0.42, Math.max(0.3, src[2])));
      const hsl = hexToHsl(hex);
      if (!apart(hsl, brandHsl) || !apart(hsl, chosen) || brand.includes(hex)) continue;
      out.push(hex);
      chosen.push(hsl);
      break;
    }
  }
  // Greys, or one brand color only: deep shades of the main color's family (a slate when it has none).
  const base = sources[0] || [215, 0.25, 0.3];
  for (const l0 of [0.24, 0.16, 0.32, 0.4]) {
    if (out.length >= count) break;
    const { hex } = readableOnWhite(base[0], Math.max(0.25, Math.min(0.6, base[1])), l0);
    const hsl = hexToHsl(hex);
    if (!apart(hsl, brandHsl) || !apart(hsl, chosen) || out.includes(hex)) continue;
    out.push(hex);
    chosen.push(hsl);
  }
  return out;
}

/* ── No brand yet: suggested colors and fonts for the kind of business ──── */

/**
 * Suggested brand colors and fonts by the kind of business (matched on the
 * business kind key or words in what the business does). Fonts are names in
 * the brand kit's catalog (platform-api lib/brandKit.js FONT_CATALOG).
 */
export const SUGGESTED_BRANDS = Object.freeze([
  { match: /lawn|landscap|garden|tree|snow|outdoor|farm|nursery/i, colors: { primary: '#14532D', secondary: '#F59E0B', accent: '#65A30D' }, fonts: { heading: 'Oswald', body: 'Inter' }, label: 'outdoor work' },
  { match: /plumb|hvac|heat|cool|electric|roof|contract|construct|remodel|handyman|paint|trades_field_service/i, colors: { primary: '#1E3A8A', secondary: '#F97316', accent: '#0EA5E9' }, fonts: { heading: 'Montserrat', body: 'Open Sans' }, label: 'trades' },
  { match: /clean|maid|janitor|pressure|wash/i, colors: { primary: '#0E7490', secondary: '#22C55E', accent: '#38BDF8' }, fonts: { heading: 'Poppins', body: 'Inter' }, label: 'cleaning' },
  { match: /clinic|dental|dentist|health|medical|therap|chiro|vet|clinic_practice/i, colors: { primary: '#0F766E', secondary: '#38BDF8', accent: '#A7F3D0' }, fonts: { heading: 'Lato', body: 'Open Sans' }, label: 'a clinic or practice' },
  { match: /\blaw\b|lawyer|attorney|legal|account|\btax|financ|insur|consult|professional_services/i, colors: { primary: '#1F2937', secondary: '#B45309', accent: '#64748B' }, fonts: { heading: 'Playfair Display', body: 'Source Sans Pro' }, label: 'professional services' },
  { match: /restaurant|cafe|coffee|bakery|food|catering|bar|retail|shop|boutique|retail_food_hospitality/i, colors: { primary: '#9A3412', secondary: '#FBBF24', accent: '#15803D' }, fonts: { heading: 'Playfair Display', body: 'Lato' }, label: 'food, retail or hospitality' },
  { match: /nonprofit|non-profit|charity|church|ministry|foundation/i, colors: { primary: '#6D28D9', secondary: '#F59E0B', accent: '#10B981' }, fonts: { heading: 'Merriweather', body: 'Open Sans' }, label: 'a non-profit' },
  { match: /software|saas|app|tech|software_product/i, colors: { primary: '#4F46E5', secondary: '#06B6D4', accent: '#F43F5E' }, fonts: { heading: 'Poppins', body: 'Inter' }, label: 'a software company' },
]);

export const FALLBACK_BRAND = Object.freeze({ colors: { primary: '#1D4ED8', secondary: '#F59E0B', accent: '#0F766E' }, fonts: { heading: 'Montserrat', body: 'Inter' }, label: 'a local business' });

/** Suggested colors and fonts for a business with no brand yet. */
export function suggestBrandFor({ businessKind = '', industry = '', description = '' } = {}) {
  const words = `${businessKind} ${industry} ${description}`;
  const hit = SUGGESTED_BRANDS.find((b) => b.match.test(words)) || FALLBACK_BRAND;
  return {
    colors: { ...hit.colors, text: '#111827', background: '#FFFFFF' },
    fonts: { ...hit.fonts },
    because: hit.label,
  };
}

/** The neutral kit colors (platform-api NEUTRAL_BRAND_KIT): a business with these has not picked a brand. */
const NEUTRAL = ['#0F172A', '#475569', '#334155'];

/** Has this business picked brand colors? (A kit whose sources say default, or that is the neutral kit, has not.) */
export function hasBrandColors(kit) {
  if (!kit || !kit.colours) return false;
  const src = kit.sources || {};
  if (src.primary === 'default' || src.colours === 'default') return false;
  const c = [kit.colours.primary, kit.colours.secondary, kit.colours.accent].map(normHex);
  return !(c[0] === NEUTRAL[0] && c[1] === NEUTRAL[1] && c[2] === NEUTRAL[2]);
}

/**
 * Website Studio > Site settings > Colors for a new site: the brand colors by
 * name, then the look's accents. Each is a global color the whole site can
 * pick ("@g1" .. "@g8"), so changing one later changes every use.
 */
export function globalColorsFor(colors, accents = []) {
  const out = [];
  const add = (name, value) => { const v = normHex(value); if (v) out.push({ token: `@g${out.length + 1}`, name, value: v }); };
  add('Main color', colors?.primary);
  add('Second color', colors?.secondary);
  add('Accent', colors?.accent);
  accents.slice(0, 3).forEach((a, i) => add(`Accent ${i + 2}`, a));
  return out;
}

/**
 * Everything step C shows for one business: each look with the colors it
 * is drawn in, Bold with its suggested accents.
 */
export function looksFor(colors) {
  const accents = suggestAccents(colors, 2);
  return LOOKS.map((l) => ({
    id: l.id, name: l.name, blurb: l.blurb, theme: l.theme,
    colors: { primary: normHex(colors?.primary), secondary: normHex(colors?.secondary), accent: normHex(colors?.accent) },
    accents: l.accents ? accents.slice(0, l.accents) : [],
  }));
}

/** The look suggested for a kind of business ("Suggested for lawn care"). */
export function suggestedLook({ businessKind = '', industry = '' } = {}) {
  const w = `${businessKind} ${industry}`;
  if (/software|tech|app|saas|studio|design|software_product/i.test(w)) return 'modern';
  if (/\blaw\b|lawyer|attorney|legal|account|consult|financ|professional_services/i.test(w)) return 'minimal';
  if (/restaurant|retail|shop|food|bar|event|retail_food_hospitality/i.test(w)) return 'bold';
  return 'classic';
}

export default { LOOKS, LOOK_IDS, lookFor, lookOfTheme, suggestAccents, suggestBrandFor, hasBrandColors, globalColorsFor, looksFor, suggestedLook, contrast, hueDistance, hexToHsl, hslToHex, normHex };
