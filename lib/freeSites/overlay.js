// lib/freeSites/overlay.js — what the server adds to a FREE website on its way
// to the host (PLAN_IDA_WORK 7.8 and 5.5):
//
//   the badge        a small "Built with IDA" line at the foot of every page,
//                    linking to sign-up, with "Report this site" beside it
//                    (SCOPE_ARION_CATALOG_2026-11-10: "a small 'Built with IDA'
//                    footer badge linking to sign-up"; "'Report this site' in
//                    the badge"). Off with the custom domain add-on or a paid
//                    plan. ITS LOOK IS APPROVED (MOCKUP_FREE_SITES_2026-11-10
//                    screen 2; owner, 16 Nov 2026: "Badge is fine."): a plain
//                    gray line, Built with IDA · Report this site. badgeHtml()
//                    is the one place it is drawn.
//   the visit ping   one small request per visit, so a site with visitors is
//                    never put to sleep (lib/freeSites/lifecycle.js).
//   the host rules   a Content-Security-Policy on every answer of a static free
//                    site: forms may only send to the site itself and our API,
//                    scripts may only talk to the site and our API (plus the
//                    analytics and shop hosts the builder uses), no plugins,
//                    no framing by other sites. This is the backstop behind
//                    the publish checks: a hand-made page cannot post a
//                    password anywhere else, even if it got past the scan.
//   the hold         a resting or taken-down site keeps every file on the host
//                    (nothing is deleted); its .htaccess answers every address
//                    with one short page (_ida/hold.html, status 503) until it
//                    is woken or put back.
//
// Every addition sits between markers and is taken out before it is put in, so
// the same files can go through here any number of times (a wake, a restore, a
// plan change) and come out right. Pure.

import { IDA_BRAND } from '../brand.js';

export const MARK_OPEN = '<!--ida-free-->';
export const MARK_CLOSE = '<!--/ida-free-->';
export const HT_OPEN = '# IDA free site: begin (written on every publish)';
export const HT_CLOSE = '# IDA free site: end';
export const HOLD_FILE = '_ida/hold.html';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Where the badge and the report link go. FREE_SITE_SIGNUP_URL / FREE_SITE_REPORT_URL override ({label} is filled in). */
export function badgeLinks(label, env = process.env) {
  const portal = String(IDA_BRAND.portalUrl).replace(/\/+$/, '');
  const fill = (u) => String(u).replace(/\{label\}/g, encodeURIComponent(label || ''));
  return {
    signup: fill(env.FREE_SITE_SIGNUP_URL || `${portal}/pricing?platform=arion&ref=idasites`),
    report: fill(env.FREE_SITE_REPORT_URL || `${portal}/report-site?site={label}`),
  };
}

/** The badge (approved look, MOCKUP_FREE_SITES screen 2). */
export function badgeHtml(label, env = process.env) {
  const { signup, report } = badgeLinks(label, env);
  return `<div class="ida-free-badge" style="display:block;clear:both;text-align:center;font:12px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;padding:8px 12px;background:#f5f5f5;color:#555;border-top:1px solid #e3e3e3">`
    + `<a href="${esc(signup)}" target="_blank" rel="noopener" style="color:#333;text-decoration:none">Built with ${esc(IDA_BRAND.platformName)}</a>`
    + `<span aria-hidden="true" style="margin:0 8px">·</span>`
    + `<a href="${esc(report)}" target="_blank" rel="nofollow noopener" style="color:#777">Report this site</a></div>`;
}

/** One ping per visit (per browser tab session). */
export function visitPingHtml(siteId, base) {
  if (!siteId || !base) return '';
  const url = JSON.stringify(`${String(base).replace(/\/+$/, '')}/public/free-sites/visit/${siteId}`);
  return `<script>(function(){try{if(sessionStorage.getItem("ida_v"))return;sessionStorage.setItem("ida_v","1")}catch(e){}try{if(navigator.sendBeacon){navigator.sendBeacon(${url})}else{fetch(${url},{method:"POST",keepalive:true})}}catch(e){}})();</script>`;
}

/** Take our block out of a page (the markers and all between them). */
export function stripPage(html) {
  let out = String(html);
  for (;;) {
    const i = out.indexOf(MARK_OPEN);
    if (i < 0) return out;
    const j = out.indexOf(MARK_CLOSE, i);
    if (j < 0) return out.slice(0, i) + out.slice(i + MARK_OPEN.length);
    out = out.slice(0, i) + out.slice(j + MARK_CLOSE.length);
  }
}

function beforeLast(html, tag, text) {
  const i = html.toLowerCase().lastIndexOf(tag);
  return i < 0 ? html + text : html.slice(0, i) + text + html.slice(i);
}

/** The Content-Security-Policy of a free site. `base` is our API's address. */
export function freeCsp({ base = '', env = process.env } = {}) {
  const api = String(base || '').replace(/\/+$/, '');
  const extra = String(env.FREE_SITE_CSP_CONNECT || '').split(/[\s,]+/).filter((h) => /^https:\/\/[A-Za-z0-9.*-]+$/.test(h));
  const frames = ['https://app.getida.ai', 'https://portal.intelligentanalyticsdm.com', ...String(env.FREE_SITE_FRAME_ANCESTORS || '').split(/[\s,]+/).filter((h) => /^https:\/\/[A-Za-z0-9.*-]+(:\d+)?$/.test(h))];
  const shop = [env.OLIVER_PUBLIC_API_URL, env.OLIVER_API_BASE_URL].map((u) => String(u || '').replace(/\/+$/, '')).filter((u) => /^https:\/\/[^\s"']+$/.test(u));
  const connect = ["'self'", api, ...shop, ...extra, 'https://www.google-analytics.com', 'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.facebook.com'].filter(Boolean);
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://connect.facebook.net",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' https:",
    "worker-src 'self' blob:",
    'frame-src https://www.youtube-nocookie.com https://player.vimeo.com https://maps.google.com https://www.google.com https://w.soundcloud.com',
    `connect-src ${[...new Set(connect)].join(' ')}`,
    `form-action 'self'${api ? ` ${api}` : ''} https://duckduckgo.com`,
    "base-uri 'self'",
    "object-src 'none'",
    `frame-ancestors 'self' ${[...new Set(frames)].join(' ')}`,
  ].join('; ');
}

/** The free block in a static site's .htaccess. */
export function htaccessBlock(o = {}) {
  return [
    HT_OPEN,
    '<IfModule mod_headers.c>',
    `  Header always set Content-Security-Policy "${freeCsp(o).replace(/"/g, '')}"`,
    '  Header always set Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=()"',
    '</IfModule>',
    HT_CLOSE,
  ].join('\n');
}

/** Take the free block out of an .htaccess. */
export function stripHtaccess(text) {
  const s = String(text);
  const i = s.indexOf(HT_OPEN);
  if (i < 0) return s;
  const j = s.indexOf(HT_CLOSE, i);
  const end = j < 0 ? s.length : j + HT_CLOSE.length;
  return (s.slice(0, i) + s.slice(end)).replace(/\n{3,}/g, '\n\n');
}

/**
 * A free site's files as they go live. Pure.
 * @param {Map<string, Buffer>} files      the site (after the publisher's own transforms)
 * @param {{ badge: boolean, ping: boolean, siteId: string, label: string, base: string, env?: object }} o
 */
export function withFreeOverlay(files, { badge, ping, siteId, label, base, env = process.env }) {
  const block = `${badge ? badgeHtml(label, env) : ''}${ping ? visitPingHtml(siteId, base) : ''}`;
  const out = new Map();
  for (const [path, buf] of files) {
    if (path === HOLD_FILE) continue; // a hold is put on by withHold, never carried over
    if (/\.html?$/i.test(path)) {
      const html = stripPage(buf.toString('utf8'));
      out.set(path, Buffer.from(block ? beforeLast(html, '</body>', `${MARK_OPEN}${block}${MARK_CLOSE}`) : html, 'utf8'));
      continue;
    }
    if (path === '.htaccess') {
      const ht = stripHtaccess(buf.toString('utf8')).replace(/\s+$/, '');
      out.set(path, Buffer.from(`${ht}\n${htaccessBlock({ base, env })}\n`, 'utf8'));
      continue;
    }
    out.set(path, buf);
  }
  return out;
}

/** The words on the hold page (approved, MOCKUP_FREE_SITES screen 5). */
export function holdHtml(kind) {
  const portal = String(IDA_BRAND.portalUrl).replace(/\/+$/, '');
  const name = esc(IDA_BRAND.platformName);
  const [title, line] = kind === 'taken_down'
    ? ['This website is not available', `This free website was taken offline because it broke the rules for free websites on ${name}. If it is yours, contact ${name} support.`]
    : ['This website is resting', `This free website has had no visitors for a while, so it is resting. If it is yours, sign in to ${name} and it wakes up within the hour.`];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>`
    + `<body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:64px auto;padding:0 16px;color:#222"><h1 style="font-size:22px">${title}</h1><p>${line}</p>`
    + `${kind === 'taken_down' ? '' : `<p><a href="${esc(portal)}">Sign in to ${name}</a></p>`}</body></html>`;
}

/** The .htaccess of a held site: every address answers with the hold page. */
export function holdHtaccess() {
  return [
    '# IDA free site on hold (resting or taken down). Written by ARION; the site\'s files are kept.',
    'Options -Indexes',
    `ErrorDocument 503 /${HOLD_FILE}`,
    '<Files ".ia-manifest.json">',
    '  Require all denied',
    '</Files>',
    '<IfModule mod_rewrite.c>',
    '  RewriteEngine On',
    '  RewriteCond %{REQUEST_URI} !/_ida/hold\\.html$',
    '  RewriteRule ^ - [R=503,L]',
    '</IfModule>',
    '<IfModule mod_headers.c>',
    '  Header always set X-Robots-Tag "noindex"',
    '  Header always set Cache-Control "no-store"',
    '  Header always set Content-Security-Policy "default-src \'none\'; style-src \'unsafe-inline\'; frame-ancestors \'none\'"',
    '</IfModule>',
    '',
  ].join('\n');
}

/**
 * Put a site on hold: every file kept, the hold page added, the .htaccess
 * replaced. Pure.
 * @param {'sleeping'|'taken_down'} kind
 */
export function withHold(files, kind) {
  const out = new Map(files);
  out.set(HOLD_FILE, Buffer.from(holdHtml(kind), 'utf8'));
  out.set('.htaccess', Buffer.from(holdHtaccess(), 'utf8'));
  return out;
}

/** Is this release's manifest a hold? */
export function isHoldManifest(manifest) {
  return !!(manifest && typeof manifest === 'object' && Object.prototype.hasOwnProperty.call(manifest, HOLD_FILE));
}

export default { withFreeOverlay, withHold, isHoldManifest, badgeHtml, badgeLinks, visitPingHtml, freeCsp, htaccessBlock, stripPage, stripHtaccess, holdHtml, holdHtaccess, HOLD_FILE };
