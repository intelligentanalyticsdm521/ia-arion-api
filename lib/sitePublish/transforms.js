// lib/sitePublish/transforms.js — what the server adds to the compiled pages on
// the way out, so every target publishes the same thing:
//
//   * Tracking & scripts (Settings > ARION): Google Analytics 4, the Meta pixel,
//     and the owner's own head / end-of-body code, into every page (a tab icon
//     in head code is left out where the page has its own Site icon).
//   * .htaccess for static hosting (LiteSpeed reads Apache's file): one-year
//     immutable caching for the hashed files under assets/, revalidation for
//     pages, our 404 page, the redirects, and the manifest kept private.
//
// The compiler (the Design Builder's, src/design/compile.ts in the Portal) is
// never changed here: these are additions to its output. Pure.

const GA4_RE = /^G-[A-Z0-9]{4,20}$/;
const PIXEL_RE = /^\d{6,20}$/;
const MAX_CUSTOM = 20_000;

/**
 * Settings > ARION > Tracking & scripts, checked. Throws with a plain sentence.
 * @returns {{ ga4: string|null, metaPixel: string|null, headHtml: string, bodyHtml: string }}
 */
export function normalizeTracking(raw = {}) {
  const ga4 = String(raw.ga4 || '').trim().toUpperCase() || null;
  const metaPixel = String(raw.metaPixel || '').trim() || null;
  const headHtml = String(raw.headHtml || '');
  const bodyHtml = String(raw.bodyHtml || '');
  if (ga4 && !GA4_RE.test(ga4)) throw Object.assign(new Error('A Google Analytics measurement ID looks like G-XXXXXXXXXX.'), { code: 'BAD_GA4' });
  if (metaPixel && !PIXEL_RE.test(metaPixel)) throw Object.assign(new Error('A Meta pixel ID is a number of 6 to 20 digits.'), { code: 'BAD_PIXEL' });
  if (headHtml.length > MAX_CUSTOM || bodyHtml.length > MAX_CUSTOM) throw Object.assign(new Error('Each block of your own code can be at most 20,000 characters.'), { code: 'TOO_LONG' });
  return { ga4, metaPixel, headHtml, bodyHtml };
}

/**
 * Our own visits are not the website's visits (D-INSIGHTS-INTERNAL-TRAFFIC, 20 Nov 2026). The analytics
 * snippet (Google Analytics + the Meta pixel) is wrapped in one check that decides, in the visitor's browser,
 * whether to count this visit. It does NOT count when:
 *   - the page is not on the live website: localhost / *.localhost / *.test / 127.x (the dev preview), or a
 *     host named staging.* (the staging preview) - and a staging publish carries no analytics at all (env);
 *   - the browser is driven by automation (navigator.webdriver is true: headless checks, test runs);
 *   - the owner asked to leave this browser out ("Exclude this browser from my stats": the Portal opens the
 *     live site once with ?ia_exclude=1, which sets the first-party key ia_exclude=1 in localStorage on the
 *     site's own domain; ?ia_exclude=0 turns it off again).
 * Nothing is sent to Google at all for those visits, so no Google Analytics admin filter is needed.
 */
export const EXCLUDE_KEY = 'ia_exclude';
export function analyticsGuard(body) {
  return `(function(){try{var w=window,l=location,h=l.hostname,k='${EXCLUDE_KEY}';try{if(/[?&]ia_exclude=1(&|#|$)/.test(l.search))w.localStorage.setItem(k,'1');else if(/[?&]ia_exclude=0(&|#|$)/.test(l.search))w.localStorage.removeItem(k)}catch(e){}`
    + `if(navigator.webdriver||h==='[::1]'||/^(localhost|127[.])|[.](localhost|test)$|^staging[.]/i.test(h))return;`
    + `try{if(w.localStorage.getItem(k)==='1')return}catch(e){}`
    + `${body}}catch(e){}})();`;
}

/** env: 'production' (default) or 'staging'. A staging preview is never counted. */
export function trackingHead(t, { env = 'production' } = {}) {
  const parts = [];
  const counted = env !== 'staging';
  if (t.ga4 && counted) {
    parts.push(`<script>${analyticsGuard(`var s=document.createElement('script');s.async=true;s.src='https://www.googletagmanager.com/gtag/js?id=${t.ga4}';document.head.appendChild(s);w.dataLayer=w.dataLayer||[];w.gtag=function(){w.dataLayer.push(arguments)};w.gtag('js',new Date());w.gtag('config','${t.ga4}');`)}</script>`);
  }
  if (t.metaPixel && counted) {
    parts.push(`<script>${analyticsGuard(`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${t.metaPixel}');fbq('track','PageView');`)}</script>`);
  }
  if (t.headHtml) parts.push(t.headHtml);
  return parts.join('');
}

/** Put text before the LAST closing tag (a page's own scripts can mention </head> in a string). */
function beforeLast(html, tag, text) {
  if (!text) return html;
  const i = html.toLowerCase().lastIndexOf(tag);
  return i < 0 ? html + text : html.slice(0, i) + text + html.slice(i);
}

/** The rel words of every <link> in some markup ("shortcut icon" -> ['shortcut', 'icon']). */
function relsOf(tag) {
  const m = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
  return String(m ? (m[1] ?? m[2] ?? m[3]) : '').toLowerCase().split(/\s+/).filter(Boolean);
}

const TAB_ICON_RELS = new Set(['icon', 'apple-touch-icon', 'apple-touch-icon-precomposed']);

/**
 * The page's own Site icon wins (Website Studio > Site settings > Site icon, 15 Nov 2026): when the
 * page's <head> already links a tab icon, head code's tab icon links (icon, shortcut icon,
 * apple-touch-icon) are left out, and its manifest when the page has one, so a page never has two.
 */
export function withoutDuplicateIcons(code, html) {
  if (!code || !/<link\b/i.test(code)) return code;
  const end = html.toLowerCase().indexOf('</head>');
  const pageRels = new Set((end < 0 ? '' : html.slice(0, end)).match(/<link\b[^>]*>/gi)?.flatMap(relsOf) ?? []);
  const pageHasIcon = [...TAB_ICON_RELS].some((r) => pageRels.has(r));
  const pageHasManifest = pageRels.has('manifest');
  if (!pageHasIcon && !pageHasManifest) return code;
  return code.replace(/<link\b[^>]*>/gi, (tag) => {
    const rels = relsOf(tag);
    if (pageHasIcon && rels.some((r) => TAB_ICON_RELS.has(r))) return '';
    if (pageHasManifest && rels.includes('manifest')) return '';
    return tag;
  });
}

/** Tracking & scripts into one page. */
export function injectTracking(html, tracking, o = {}) {
  if (!tracking) return html;
  let out = beforeLast(html, '</head>', withoutDuplicateIcons(trackingHead(tracking, o), html));
  out = beforeLast(out, '</body>', tracking.bodyHtml || '');
  return out;
}

/** Apply the page transforms to every .html file. @param {Map<string, Buffer>} files */
export function transformPages(files, { tracking = null, extra = [], env = 'production' } = {}) {
  const out = new Map();
  for (const [path, buf] of files) {
    if (!path.endsWith('.html')) { out.set(path, buf); continue; }
    let html = buf.toString('utf8');
    html = injectTracking(html, tracking, { env });
    for (const fn of extra) html = fn(html, path);
    out.set(path, Buffer.from(html, 'utf8'));
  }
  return out;
}

/** A redirect's two sides, checked: a site path, and a site path or an https address. */
export function checkRedirect(r) {
  const from = String(r?.from || '').trim();
  const to = String(r?.to || '').trim();
  if (!/^\/[A-Za-z0-9._~\-/]*$/.test(from) || from === '/') return null;
  if (!(/^\/[A-Za-z0-9._~\-/?=&#%]*$/.test(to) || /^https:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9._~\-/?=&#%]*)?$/.test(to))) return null;
  const code = Number(r?.code) === 302 ? 302 : 301;
  return { from, to, code };
}

function escRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, (c) => `\\${c}`);
}

/**
 * The .htaccess a static site carries (LiteSpeed and Apache both read it).
 * @param {{ has404?: boolean, redirects?: {from:string,to:string,code?:number}[] }} o
 */
export function htaccess({ has404 = false, redirects = [], staging = false, noCacheFiles = [] } = {}) {
  const lines = [
    '# Published by ARION. This file is written again on every publish.',
    'Options -Indexes',
    'DirectoryIndex index.html',
  ];
  if (has404) lines.push('ErrorDocument 404 /404.html');
  lines.push(
    '<Files ".ia-manifest.json">',
    '  Require all denied',
    '</Files>',
    '<IfModule mod_headers.c>',
    '  <FilesMatch "\\.(html|xml|txt)$">',
    '    Header set Cache-Control "public, max-age=0, must-revalidate"',
    '  </FilesMatch>',
    '  <FilesMatch "\\.(png|jpe?g|webp|avif|gif|svg|ico|woff2?)$">',
    '    Header set Cache-Control "public, max-age=604800"',
    '  </FilesMatch>',
    // A retired app's service worker (lib/freeSites/retiredAppWorkers.js): browsers must re-check it every time.
    ...noCacheFiles.flatMap((f) => [`  <Files "${String(f).replace(/[^A-Za-z0-9._-]/g, '')}">`, '    Header set Cache-Control "no-cache"', '  </Files>']),
    '  Header always set X-Content-Type-Options "nosniff"',
    '  Header always set Referrer-Policy "strict-origin-when-cross-origin"',
    ...(staging ? ['  Header always set X-Robots-Tag "noindex, nofollow"'] : []),
    '</IfModule>',
  );
  const ok = (redirects || []).map(checkRedirect).filter(Boolean);
  if (ok.length) {
    lines.push('<IfModule mod_rewrite.c>', '  RewriteEngine On');
    for (const r of ok) {
      const from = escRegex(r.from.replace(/^\//, '').replace(/\/$/, ''));
      lines.push(`  RewriteRule ^${from}/?$ ${r.to} [R=${r.code},L]`);
    }
    lines.push('</IfModule>');
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Staging is never in search engines (piece 6): robots.txt says keep out, no
 * sitemap, and every page says noindex (a link to staging found somewhere must
 * not put a copy of the website in search results).
 */
export const STAGING_ROBOTS = 'User-agent: *\nDisallow: /\n';
export function forStaging(files) {
  const out = new Map();
  for (const [path, buf] of files) {
    if (path === 'sitemap.xml' || path === 'robots.txt') continue;
    if (!path.endsWith('.html')) { out.set(path, buf); continue; }
    // Its forms work but keep nothing (routes/publicForms.js): staging messages are not real inquiries.
    const html = buf.toString('utf8').replace(FORM_OPEN_RE, (tag) => `${tag}<input type="hidden" name="ia_env" value="staging">`);
    out.set(path, Buffer.from(beforeLast(html, '</head>', '<meta name="robots" content="noindex, nofollow">'), 'utf8'));
  }
  out.set('robots.txt', Buffer.from(STAGING_ROBOTS, 'utf8'));
  return out;
}

/**
 * The website's own 404 page (piece 6). The builder compiles it at /404/ with
 * links relative to there; the host serves it at whatever address was not
 * found, so it gets <base href="/"> (every link resolves from the site's root),
 * noindex, and, when our API's address is known, a beacon that tells us which
 * address someone could not find (routes/publicSite404.js). Served as 404.html
 * (the .htaccess ErrorDocument); /404/ itself is not a page.
 */
export function withNotFoundPage(files, { siteId = null, base = '' } = {}) {
  const src = files.get('404.html') || files.get('404/index.html');
  if (!src) return files;
  let html = src.toString('utf8');
  const head = /<head\b[^>]*>/i.exec(html);
  const extra = '<base href="/"><meta name="robots" content="noindex">';
  html = head ? html.slice(0, head.index + head[0].length) + extra + html.slice(head.index + head[0].length) : extra + html;
  if (siteId && base) {
    const url = JSON.stringify(`${base}/public/site-404/${siteId}`);
    html = beforeLast(html, '</body>', `<script>(function(){try{var b=JSON.stringify({path:location.pathname,ref:document.referrer||""});if(navigator.sendBeacon){navigator.sendBeacon(${url},new Blob([b],{type:"text/plain"}))}else{fetch(${url},{method:"POST",body:b,keepalive:true,headers:{"Content-Type":"text/plain"}})}}catch(e){}})();</script>`);
  }
  const out = new Map(files);
  out.delete('404/index.html');
  out.set('404.html', Buffer.from(html, 'utf8'));
  return out;
}

/** The hashed files under assets/ never change at the same name: cache them for a year. */
export const ASSETS_HTACCESS = [
  '# Published by ARION: file names under assets/ carry their content hash.',
  '<IfModule mod_headers.c>',
  '  Header set Cache-Control "public, max-age=31536000, immutable"',
  '</IfModule>',
  '',
].join('\n');

/** The server files a static target adds to the site. @param {Map<string, Buffer>} files */
export function withStaticHostFiles(files, { redirects = [], staging = false, noCacheFiles = [] } = {}) {
  const out = new Map(files);
  out.set('.htaccess', Buffer.from(htaccess({ has404: files.has('404.html'), redirects, staging, noCacheFiles }), 'utf8'));
  if ([...files.keys()].some((p) => p.startsWith('assets/'))) out.set('assets/.htaccess', Buffer.from(ASSETS_HTACCESS, 'utf8'));
  return out;
}


/* ── Forms on a published site (piece 4) ────────────────────────────────── */

export const ALTCHA_WIDGET_FILE = 'assets/altcha-3.3.0.min.js';

const FORM_OPEN_RE = /<form\b[^>]*\bclass="[^"]*\bds-form\b[^"]*"[^>]*>/gi;

/**
 * Every Design Builder form (class ds-form) on a page posts to our API and
 * carries the guard: our signed time stamp (filled from our stamp route when
 * the page opens, because pages are cached), the ALTCHA robot check (its
 * challenge from our API, solved in the background), and the flag that says
 * the check was on the form. The trap field is the compiler's own (_hp).
 * Pure: the same page in, the same page out.
 */
export function guardForms(html, { siteId, base }) {
  if (!/class="[^"]*\bds-form\b/.test(html) || !siteId || !base) return html;
  const action = `${base}/public/forms/site/${siteId}`;
  let out = html.replace(FORM_OPEN_RE, (tag) => tag.replace(/\baction="[^"]*"/i, `action="${action}"`));
  const widget = `<input type="hidden" name="ia_ts" value=""><input type="hidden" name="ia_altcha" value="1"><altcha-widget challenge="${base}/public/forms/challenge?scope=site:${siteId}" auto="onload" display="invisible" hidefooter hidelogo name="altcha"></altcha-widget>`;
  out = out.replace(/(<form\b[^>]*\bclass="[^"]*\bds-form\b[^"]*"[^>]*>)([\s\S]*?)(<\/form>)/gi, (m, open, body, close) => (body.includes('name="ia_altcha"') ? m : `${open}${body}${widget}${close}`));
  const script = `<script type="module" src="/${ALTCHA_WIDGET_FILE}"></script><script>fetch(${JSON.stringify(`${base}/public/forms/site/${siteId}/stamp`)},{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){document.querySelectorAll("form.ds-form input[name=ia_ts]").forEach(function(i){i.value=j.stamp||""})}).catch(function(){});document.querySelectorAll("form.ds-form").forEach(function(f){f.addEventListener("reset",function(){f.querySelectorAll("altcha-widget").forEach(function(w){try{w.reset();w.verify()}catch(e){}})})});</script>`;
  return beforeLast(out, '</body>', script);
}

/** The guard on every page with a form, and the widget's file beside them. @param {Map<string, Buffer>} files */
export function withFormGuard(files, { siteId, base, widget }) {
  let any = false;
  const out = new Map();
  for (const [path, buf] of files) {
    if (!path.endsWith('.html')) { out.set(path, buf); continue; }
    const html = buf.toString('utf8');
    const next = guardForms(html, { siteId, base });
    if (next !== html) any = true;
    out.set(path, next === html ? buf : Buffer.from(next, 'utf8'));
  }
  if (any && widget) out.set(ALTCHA_WIDGET_FILE, widget);
  return out;
}

/**
 * The website chat bubble on a Website Studio static site (SCOPE_ASK_YOUR_BUSINESS_2026-11-15,
 * Phase 1: "Website Studio sites get the bubble on publish when the switch is on (no paste)").
 * The SAME one line the Lead sources page offers to paste (LUMEN routes/chat.js snippetFor),
 * before </body> on every page. Left alone: a page that already carries the chat (the owner
 * pasted the line into Tracking & scripts) and a page with IDA's own Ask IDA bubble (two bubbles
 * in one corner). The fallback link (shown when the chat cannot be reached) is the site's own
 * contact page when it has one. Pure.
 */
export function chatBubbleTag({ siteId, base, fallback = null }) {
  const b = String(base || '').replace(/\/+$/, '');
  const attr = (v) => String(v).replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[c]));
  return `<script async src="${attr(b)}/api/v1/chat-widget.js" data-api="${attr(b)}" data-site="${attr(siteId)}"${fallback ? ` data-fallback="${attr(fallback)}"` : ''}></script>`;
}

export function withChatBubble(files, { siteId, base }) {
  if (!siteId || !/^https?:\/\//i.test(String(base || ''))) return files;
  const fallback = files.has('contact/index.html') ? '/contact/' : null;
  const tag = chatBubbleTag({ siteId, base, fallback });
  const out = new Map();
  for (const [path, buf] of files) {
    if (!path.endsWith('.html')) { out.set(path, buf); continue; }
    const html = buf.toString('utf8');
    if (html.includes('/api/v1/chat-widget.js') || html.includes('/api/v1/ida-demo') || !/<\/body>/i.test(html)) { out.set(path, buf); continue; }
    out.set(path, Buffer.from(beforeLast(html, '</body>', tag), 'utf8'));
  }
  return out;
}

export default { normalizeTracking, trackingHead, withoutDuplicateIcons, injectTracking, transformPages, checkRedirect, htaccess, withStaticHostFiles, ASSETS_HTACCESS, guardForms, withFormGuard, ALTCHA_WIDGET_FILE, forStaging, STAGING_ROBOTS, withNotFoundPage, withChatBubble, chatBubbleTag };
