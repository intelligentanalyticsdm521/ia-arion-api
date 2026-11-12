// scripts/dev/getida-site/images.mjs: the IDA logo files as picture slot values,
// and the site's tab icon as head code.
//
// The Media Library takes PNG, JPEG, WebP and GIF only and stores a PNG
// (LUMEN lib/myBrand/imageStudio.js uploadAsset), so the vector logos cannot go
// through it. The builder's picture slot takes a data:image/svg+xml address
// (Portal src/design/html.ts safeSrc), which keeps them vector and never
// expires. Source: knowledge-base/sales-and-marketing/IDA_brand (or --brand <dir>).
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_BRAND_DIR = 'C:/Users/brand/OneDrive/Desktop/Claude Code Session Sync/knowledge-base/sales-and-marketing/IDA_brand';

const b64 = (buf) => Buffer.from(buf).toString('base64');
const svgUrl = (text) => `data:image/svg+xml;base64,${b64(text)}`;
const svg = (dir, rel) => svgUrl(readFileSync(path.join(dir, rel)));

// The HD logo's square background (gap G6): the mockup blends the logo into the dark hero (screen
// blend, round fade), which the Image widget cannot do. So the logo's own background gradient is
// turned into a round fade: the same deep blue in the middle, clear at the edge. The hero band then
// shows through and there is no dark square. Only the picture changes; the logo file is untouched.
const HD_BG_FADE = '<radialGradient id="bg" gradientUnits="userSpaceOnUse" cx="16" cy="16.5" r="22">'
  + '<stop offset="0" stop-color="#06206a" stop-opacity="0.9"/><stop offset="0.3" stop-color="#031440" stop-opacity="0.55"/>'
  + '<stop offset="0.62" stop-color="#020f2c" stop-opacity="0.18"/><stop offset="1" stop-color="#010813" stop-opacity="0"/></radialGradient>';

/** The HD hologram logo with its square background faded to clear. Throws when the file's background is not where it was. */
export function heroLogoSvg(text) {
  const src = String(text);
  const out = src.replace(/<radialGradient id="bg"[^>]*>[\s\S]*?<\/radialGradient>/, HD_BG_FADE);
  if (out === src) throw new Error('IDA_logo_HD_vector.svg: its background gradient (id "bg") was not found; check the logo file.');
  return out;
}

export function loadImages(dir = DEFAULT_BRAND_DIR) {
  return {
    // The menu and footer icon (the mockup's .mark): the approved icon on Midnight.
    mark: { src: svg(dir, 'icons/favicon.svg'), alt: 'IDA AI', width: 32, height: 32, origin: 'url' },
    // The HD hologram logo in the Home hero, its background faded to clear (G6).
    hero: { src: svgUrl(heroLogoSvg(readFileSync(path.join(dir, 'IDA_logo_HD_vector.svg'), 'utf8'))), alt: 'IDA logo', width: 2048, height: 2048, origin: 'url' },
    // The detailed icon on About ("The logo").
    icon: { src: svg(dir, 'icons/icon-detailed.svg'), alt: 'IDA icon', width: 512, height: 512, origin: 'url' },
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

/** Sora (headings; not in the builder's font list, gap G4) as a web font link. */
export const SORA_HEAD = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@600;700;800&display=swap">';

/** Everything the site needs in Settings > Tracking & scripts > head code. */
export function headCode(dir = DEFAULT_BRAND_DIR) {
  return SORA_HEAD + faviconHead(dir);
}

export default { loadImages, faviconHead, headCode, heroLogoSvg, SORA_HEAD, DEFAULT_BRAND_DIR };
