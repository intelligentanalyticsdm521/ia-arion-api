// scripts/dev/getida-site/images.mjs: the IDA logo files as picture slot values,
// the Site icon (Site settings > Site icon), and the site's web fonts and browser
// bar color as head code.
//
// The Media Library takes PNG, JPEG, WebP and GIF only and stores a PNG
// (LUMEN lib/myBrand/imageStudio.js uploadAsset), so the logos go in as data:
// picture addresses, which the builder's picture slot takes (Portal
// src/design/html.ts safeSrc) and which never expire.
// Source: knowledge-base/sales-and-marketing/IDA_brand (or --brand <dir>).
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_BRAND_DIR = 'C:/Users/brand/OneDrive/Desktop/Claude Code Session Sync/knowledge-base/sales-and-marketing/IDA_brand';

const b64 = (buf) => Buffer.from(buf).toString('base64');
const webp = (dir, rel) => `data:image/webp;base64,${b64(readFileSync(path.join(dir, rel)))}`;

/**
 * The approved v4 mockup's logos (knowledge-base/walks/MOCKUP_IDA_WEBSITE_v4_2026-11-15.html, approved
 * 15 Nov 2026), byte for byte:
 *   hero  IDA_logo_HD_900_clear.webp: the HD hologram logo, 900 px, made from the 2048 vector with its dark
 *         background turned clear so it floats on Midnight (taken out of the approved mockup, where it is
 *         the hero picture). It replaces v3's vector with its background faded in code.
 *   mark  IDA_logo_HD_264.webp: the HD logo at 264 px, in the menu, the footer and the Brand kit.
 *   icon  the same 264 px HD logo on About ("The logo").
 */
// v2 (15 Nov 2026): the same art with its outer 80 px feathered to fully clear, so the faint haze no longer shows a square edge on Midnight.
export const HERO_FILE = 'IDA_logo_HD_900_clear_v2.webp';
export const MARK_FILE = 'IDA_logo_HD_264.webp';
/**
 * The Start free bands' logo (Brandon, 15 Nov 2026: "put the IDA AI logo at the top for branding"): the hero's clear
 * HD hologram (IDA_logo_HD_900_clear_v2.webp) brought down to 240 px (Pillow, Lanczos, WebP quality 88), so it floats
 * on the dark band with no square edge and weighs about 34 KB instead of the hero's 313 KB. Shown at 112 px.
 */
export const CTA_FILE = 'IDA_logo_HD_240_clear.webp';

export function loadImages(dir = DEFAULT_BRAND_DIR) {
  const mark = webp(dir, MARK_FILE);
  return {
    mark: { src: mark, alt: 'IDA AI', width: 264, height: 264, origin: 'url' },
    hero: { src: webp(dir, HERO_FILE), alt: 'IDA AI logo', width: 900, height: 900, origin: 'url' },
    icon: { src: mark, alt: 'IDA AI logo', width: 264, height: 264, origin: 'url' },
    cta: { src: webp(dir, CTA_FILE), alt: 'IDA AI', width: 240, height: 240, origin: 'url' },
    siteIcon: siteIcon(dir),
    // The Ask IDA example's icon (the hero, approved 15 Nov 2026): the six-node mark at 48 px, as the bubble draws it.
    orb: { src: `data:image/png;base64,${b64(readFileSync(path.join(dir, 'icons', 'site-icon-nodes', 'site-icon-48.png')))}`, alt: '', width: 48, height: 48, origin: 'url' },
  };
}

/** The Site icon sizes Website Studio publishes (Portal src/design/siteIcon.ts SITE_ICON_SIZES). */
export const SITE_ICON_SIZES = [16, 32, 48, 180, 192, 512];

/**
 * Site settings > Site icon (Brandon, 15 Nov 2026: "IDA AI would obviously be the nodes the IDA Presence
 * piece"): the six-node mark of the HD logo, never the old flat lockup. Drawn from
 * IDA_logo_HD_vector_mark_only_2048.png (cropped to the mark, its faint outer haze left off, and brought
 * down by halves to each size: icons/site-icon-nodes/site-icon-<size>.png,
 * knowledge-base/tools/make-site-icons.mjs). PNG only: the vector carries filters a tab icon cannot
 * draw well. Website Studio publishes favicon.ico, the PNG sizes, apple-touch-icon.png and the
 * manifest from them, and links them on every page.
 */
export function siteIcon(dir = DEFAULT_BRAND_DIR) {
  const png = Object.fromEntries(SITE_ICON_SIZES.map((s) => [String(s), `data:image/png;base64,${b64(readFileSync(path.join(dir, 'icons', 'site-icon-nodes', `site-icon-${s}.png`)))}`]));
  return { src: png['512'], alt: 'IDA AI', png };
}

/** The browser bar color (Midnight). The tab icon is the Site icon now (siteIcon), not head code. */
export const BAR_COLOR = '<meta name="theme-color" content="#0F1630">';

/**
 * Sora (IDA's headings) and Manrope (the "Our sister company" blocks, drawn in Intelligent Analytics'
 * own look, v4): neither is in the builder's font list (gap G4), so they are a web font link.
 */
export const FONTS_HEAD = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@600;700;800&family=Manrope:wght@600;700;800&display=swap">';

/** Everything the site needs in Settings > Tracking & scripts > head code. */
export function headCode() {
  return FONTS_HEAD + BAR_COLOR;
}

export default { loadImages, siteIcon, headCode, BAR_COLOR, FONTS_HEAD, HERO_FILE, MARK_FILE, CTA_FILE, DEFAULT_BRAND_DIR, SITE_ICON_SIZES };
