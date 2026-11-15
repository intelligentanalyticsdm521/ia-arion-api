// scripts/dev/ia-site/images.mjs: the locked I6 Intelligent Analytics logo files
// as picture slot values, the Site icon (Site settings > Site icon), and the
// site's head code (Manrope, the Search Console verification tag, the browser
// bar color).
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
    // Header: the horizontal logo (Core Blue mark and words, the orange dot), in its SMALL-SIZE cut: the same
    // shape with legs about 30% heavier, so the A's diagonal stays clean at header size (Brandon chose C, 15 Nov 2026).
    logo: { src: svg(dir, 'ia-logo-horizontal-small.svg'), alt: 'Intelligent Analytics', width: 315, height: 41, origin: 'url' },
    // Footer, on Ink: the white horizontal logo, small-size cut too.
    logoWhite: { src: svg(dir, 'ia-logo-horizontal-white-small.svg'), alt: 'Intelligent Analytics', width: 315, height: 41, origin: 'url' },
    // Home's IDA AI section (Brandon 15 Nov 2026, sister company): IDA AI's HD brand logo (the hologram,
    // on its own deep background), never the small favicon mark. IDA_logo_HD_264.webp is the HD logo
    // (IDA_logo_HD_vector_2048.png) at 3x its 88 px size: crisp on any screen at 12 KB, where the
    // 174 KB vector put the page over its weight budget in Website Studio.
    idaLogo: { src: `data:image/webp;base64,${b64(readFileSync(path.join(IDA_BRAND_DIR, 'IDA_logo_HD_264.webp')))}`, alt: 'IDA AI logo', width: 264, height: 264, origin: 'url' },
    siteIcon: siteIcon(dir),
  };
}

/** The Site icon sizes Website Studio publishes (Portal src/design/siteIcon.ts SITE_ICON_SIZES). */
export const SITE_ICON_SIZES = [16, 32, 48, 180, 192, 512];

/**
 * Site settings > Site icon (Brandon, 15 Nov 2026: "for IA it would just be the IA"): the IA mark on
 * Core Blue, never the wordmark. The vector is ia-favicon.svg (Website Studio publishes it as
 * favicon.svg); the PNGs are drawn from that vector at each size (site-icon/site-icon-<size>.png,
 * knowledge-base/tools/make-site-icons.mjs), crisp at 16 and 32 px. Website Studio publishes
 * favicon.ico, the PNG sizes, apple-touch-icon.png and the manifest from them, and links them on every page.
 */
export function siteIcon(dir = DEFAULT_BRAND_DIR) {
  const png = Object.fromEntries(SITE_ICON_SIZES.map((s) => [String(s), `data:image/png;base64,${b64(readFileSync(path.join(dir, 'site-icon', `site-icon-${s}.png`)))}`]));
  return { src: svg(dir, 'ia-favicon.svg'), alt: 'Intelligent Analytics', png };
}

/** Manrope (the headings) and Sora (IDA AI's own heading font, only in Home's IDA AI panel, approved 15 Nov 2026);
 * Manrope (the headings; not in the builder's font list, Studio gap, fix on fix/ia-site-studio-gaps-1113). */
export const MANROPE_HEAD = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@500;600;700;800&family=Sora:wght@600;700;800&display=swap">';

/**
 * Search Console ownership carried over with no DNS change (runbook RUNBOOK_SITE_MIGRATION_2026-11-12.md,
 * site notes for intelligentanalyticsdm.com): the HTML tag method, on the top of every page.
 */
export const SEARCH_CONSOLE_TAG = '<meta name="google-site-verification" content="6AWu-iBnPxeBlR4kRKhn5Zm20TVFJl0vZ71LVN_dUHA" />';

/** The browser bar color (Core Blue). The tab icon is the Site icon now (siteIcon), not head code. */
export const BAR_COLOR = '<meta name="theme-color" content="#0C4A60">';

/** Everything that goes in Settings > Publishing > Tracking & scripts > head code. */
export function headCode() {
  return SEARCH_CONSOLE_TAG + MANROPE_HEAD + BAR_COLOR;
}

/** GA4 measurement ID (Tracking & scripts > Google Analytics), from the live site (inventory, 11 Nov 2026). */
export const GA4 = 'G-280JCFM3EK';

export default { loadImages, siteIcon, headCode, BAR_COLOR, MANROPE_HEAD, SEARCH_CONSOLE_TAG, GA4, DEFAULT_BRAND_DIR, SITE_ICON_SIZES };
