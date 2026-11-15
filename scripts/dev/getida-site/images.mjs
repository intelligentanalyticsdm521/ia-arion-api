// scripts/dev/getida-site/images.mjs: the IDA logo files as picture slot values,
// and the site's tab icon and web fonts as head code.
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
const svg = (dir, rel) => `data:image/svg+xml;base64,${b64(readFileSync(path.join(dir, rel)))}`;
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

export function loadImages(dir = DEFAULT_BRAND_DIR) {
  const mark = webp(dir, MARK_FILE);
  return {
    mark: { src: mark, alt: 'IDA AI', width: 264, height: 264, origin: 'url' },
    hero: { src: webp(dir, HERO_FILE), alt: 'IDA AI logo', width: 900, height: 900, origin: 'url' },
    icon: { src: mark, alt: 'IDA AI logo', width: 264, height: 264, origin: 'url' },
  };
}

/**
 * The tab icon. Website Studio has no favicon setting and publishes no favicon file, so the icon goes
 * in Settings > Tracking & scripts > head code: the approved icon as SVG (Chrome, Edge, Firefox) and
 * the 32 px PNG (Safari), plus the browser bar color (Midnight).
 */
export function faviconHead(dir = DEFAULT_BRAND_DIR) {
  return `<link rel="icon" type="image/svg+xml" href="${svg(dir, 'icons/favicon.svg')}">`
    + `<link rel="icon" type="image/png" sizes="32x32" href="data:image/png;base64,${b64(readFileSync(path.join(dir, 'icons/favicon-32.png')))}">`
    + '<meta name="theme-color" content="#0F1630">';
}

/**
 * Sora (IDA's headings) and Manrope (the "Our sister company" blocks, drawn in Intelligent Analytics'
 * own look, v4): neither is in the builder's font list (gap G4), so they are a web font link.
 */
export const FONTS_HEAD = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@600;700;800&family=Manrope:wght@600;700;800&display=swap">';

/** Everything the site needs in Settings > Tracking & scripts > head code. */
export function headCode(dir = DEFAULT_BRAND_DIR) {
  return FONTS_HEAD + faviconHead(dir);
}

export default { loadImages, faviconHead, headCode, FONTS_HEAD, HERO_FILE, MARK_FILE, DEFAULT_BRAND_DIR };
