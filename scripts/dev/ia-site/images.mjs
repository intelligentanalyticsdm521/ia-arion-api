// scripts/dev/ia-site/images.mjs: the locked I6 Intelligent Analytics logo files
// as picture slot values, and the site's head code (tab icon, Manrope, the
// Search Console verification tag).
//
// The Media Library takes PNG, JPEG, WebP and GIF only and stores a PNG, so the
// vector logos go in as data:image/svg+xml picture addresses, which the builder
// allows (Portal src/design/html.ts safeSrc): vector, and they never expire.
// Source: knowledge-base/sales-and-marketing/ia-brand/logo-2026-11 (or --brand <dir>).
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_BRAND_DIR = 'C:/Users/brand/OneDrive/Desktop/Claude Code Session Sync/knowledge-base/sales-and-marketing/ia-brand/logo-2026-11';
export const IDA_BRAND_DIR = 'C:/Users/brand/OneDrive/Desktop/Claude Code Session Sync/knowledge-base/sales-and-marketing/IDA_brand';

const b64 = (buf) => Buffer.from(buf).toString('base64');
const svgUrl = (text) => `data:image/svg+xml;base64,${b64(text)}`;
const svg = (dir, rel) => svgUrl(readFileSync(path.join(dir, rel)));

export function loadImages(dir = DEFAULT_BRAND_DIR) {
  return {
    // Header: the horizontal logo (Core Blue mark and words, the orange dot).
    logo: { src: svg(dir, 'ia-logo-horizontal.svg'), alt: 'Intelligent Analytics', width: 315, height: 41, origin: 'url' },
    // Footer, on Ink: the white horizontal logo.
    logoWhite: { src: svg(dir, 'ia-logo-horizontal-white.svg'), alt: 'Intelligent Analytics', width: 315, height: 41, origin: 'url' },
    // Home's IDA AI section (Brandon 15 Nov 2026, sister company): IDA AI's HD brand logo (the hologram,
    // on its own deep background), never the small favicon mark. IDA_logo_HD_264.webp is the HD logo
    // (IDA_logo_HD_vector_2048.png) at 3x its 88 px size: crisp on any screen at 12 KB, where the
    // 174 KB vector put the page over its weight budget in Website Studio.
    idaLogo: { src: `data:image/webp;base64,${b64(readFileSync(path.join(IDA_BRAND_DIR, 'IDA_logo_HD_264.webp')))}`, alt: 'IDA AI logo', width: 264, height: 264, origin: 'url' },
  };
}

/** Manrope (the headings) and Sora (IDA AI's own heading font, only in Home's IDA AI panel, approved 15 Nov 2026);
 * Manrope (the headings; not in the builder's font list, Studio gap, fix on fix/ia-site-studio-gaps-1113). */
export const MANROPE_HEAD = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@500;600;700;800&family=Sora:wght@600;700;800&display=swap">';

/**
 * Search Console ownership carried over with no DNS change (runbook RUNBOOK_SITE_MIGRATION_2026-11-12.md,
 * site notes for intelligentanalyticsdm.com): the HTML tag method, on the top of every page.
 */
export const SEARCH_CONSOLE_TAG = '<meta name="google-site-verification" content="6AWu-iBnPxeBlR4kRKhn5Zm20TVFJl0vZ71LVN_dUHA" />';

/** The tab icon: Website Studio has no favicon setting, so it is head code (SVG, plus the 32 px PNG for Safari) and the browser bar color. */
export function faviconHead(dir = DEFAULT_BRAND_DIR) {
  return `<link rel="icon" type="image/svg+xml" href="${svg(dir, 'ia-favicon.svg')}">`
    + `<link rel="icon" type="image/png" sizes="32x32" href="data:image/png;base64,${b64(readFileSync(path.join(dir, 'favicon-32.png')))}">`
    + '<meta name="theme-color" content="#0C4A60">';
}

/** Everything that goes in Settings > Publishing > Tracking & scripts > head code. */
export function headCode(dir = DEFAULT_BRAND_DIR) {
  return SEARCH_CONSOLE_TAG + MANROPE_HEAD + faviconHead(dir);
}

/** GA4 measurement ID (Tracking & scripts > Google Analytics), from the live site (inventory, 11 Nov 2026). */
export const GA4 = 'G-280JCFM3EK';

export default { loadImages, headCode, faviconHead, MANROPE_HEAD, SEARCH_CONSOLE_TAG, GA4, DEFAULT_BRAND_DIR };
