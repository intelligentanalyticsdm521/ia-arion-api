// lib/freeSites/gates.js — what a website may carry, checked on the server
// before anything is written to a host (PLAN_IDA_WORK 7.8 and 5.5).
//
// EVERY SITE (found building 5.5): the publish route takes a file map from the
// browser, and nothing refused server code or a host settings file. A file
// named x.php would have run on IA's Hostinger account; a folder's own
// .htaccess could have rewritten the host's rules. incomingProblems() refuses
// both for every website, paid or free. Our own .htaccess files are added
// AFTER this check (lib/sitePublish/transforms.js withStaticHostFiles).
//
// FREE SITES (SCOPE_ARION_CATALOG_2026-11-10, amendments of 10 Nov: "no custom
// code and no downloadable files on Free"):
//   * no Raw HTML block (the Website Studio's "html" widget, compiled as
//     class="ds-raw") and no owner head / body code (Tracking & scripts);
//   * only the file types a web page is made of (pages, styles, scripts the
//     builder writes, pictures, fonts, sound and video): no PDFs, archives,
//     documents or programs, and no link that downloads one;
//   * up to the plan's pages (5) in the design, and at most FREE_MAX_HTML_FILES
//     pages and posts in one publish (an abuse backstop: a hand-made file map
//     cannot publish a thousand spam pages).
// Pure.

/** Server code and host settings: never on any website. */
export const SERVER_CODE_RE = /\.(php\d?|phtml|phar|pht|cgi|fcgi|pl|py|rb|sh|bash|asp|aspx|ashx|asmx|axd|jsp|jspx|cfm|cfc|shtml|shtm|stm|htpasswd|htaccess|htgroup|ini|env|exe|dll|bat|cmd|com|ps1|vbs|wsf|jar|war|so)$/i;
const HOST_FILES = new Set(['.htaccess', '.user.ini', 'web.config', '.htpasswd', 'php.ini']);

/**
 * Every site: a file a website never carries. Returns a sentence, or null.
 * @param {Map<string, Buffer>} files the files as the browser sent them
 */
export function incomingProblems(files) {
  for (const path of files.keys()) {
    const name = String(path).split('/').pop().toLowerCase();
    if (HOST_FILES.has(name) || SERVER_CODE_RE.test(name)) {
      return `"${String(path).slice(0, 80)}" cannot be on a website we host (server code and host settings are not published).`;
    }
  }
  return null;
}

/** The file types a free website is made of. Everything else is a download. */
export const FREE_FILE_TYPES = Object.freeze(new Set([
  'html', 'htm', 'css', 'js', 'mjs', 'json', 'xml', 'txt', 'webmanifest', 'map',
  'ico', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp4', 'webm', 'ogg', 'ogv', 'mp3', 'wav', 'm4a', 'vtt',
]));

/** A link to one of these downloads a file (checked on links, inside and outside the site). */
export const DOWNLOAD_EXT = Object.freeze([
  'pdf', 'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'iso', 'img', 'dmg', 'pkg', 'msi', 'exe', 'apk', 'ipa',
  'deb', 'rpm', 'bin', 'doc', 'docx', 'docm', 'xls', 'xlsx', 'xlsm', 'ppt', 'pptx', 'pptm', 'odt', 'ods', 'odp', 'rtf',
  'epub', 'torrent', 'jar', 'bat', 'cmd', 'scr', 'vbs', 'ps1', 'sh', 'lnk', 'hta', 'reg',
]);
const DOWNLOAD_LINK_RE = new RegExp(`\\bhref\\s*=\\s*["']?[^"'\\s>]*\\.(${DOWNLOAD_EXT.map((e) => e.replace('.', '\\.')).join('|')})(?:[?#][^"'\\s>]*)?["'\\s>]`, 'i');
const DOWNLOAD_ATTR_RE = /<a\b[^>]*\sdownload(?:\s*=|\s|>)/i;
const RAW_HTML_RE = /class\s*=\s*["'][^"']*\bds-raw\b/i;

/** Pages and posts in one free publish: the abuse backstop. */
export const FREE_MAX_HTML_FILES = 200;
export const FREE_PAGE_LIMIT_DEFAULT = 5;

const extOf = (path) => {
  const name = String(path).split('/').pop();
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i + 1).toLowerCase();
};

/**
 * Free plan: what in these files the plan does not have. Every problem, each
 * a sentence (the screen lists them).
 * @param {Map<string, Buffer>} files
 * @returns {string[]}
 */
export function freeFileProblems(files) {
  const problems = [];
  let html = 0;
  const downloads = [];
  const rawPages = [];
  const linkPages = [];
  for (const [path, buf] of files) {
    if (path === '.htaccess' || path.endsWith('/.htaccess')) continue; // ours (added after incomingProblems)
    const ext = extOf(path);
    if (!FREE_FILE_TYPES.has(ext)) { downloads.push(path); continue; }
    if (ext !== 'html' && ext !== 'htm') continue;
    html += 1;
    const text = buf.toString('utf8');
    if (RAW_HTML_RE.test(text)) rawPages.push(path);
    if (DOWNLOAD_ATTR_RE.test(text) || DOWNLOAD_LINK_RE.test(text)) linkPages.push(path);
  }
  if (rawPages.length) problems.push(`Raw HTML blocks are not on the Free plan (${list(rawPages)}). Remove them, or upgrade to use your own code.`);
  if (downloads.length) problems.push(`Files to download are not on the Free plan (${list(downloads)}).`);
  if (linkPages.length) problems.push(`Links that download a file are not on the Free plan (${list(linkPages)}).`);
  if (html > FREE_MAX_HTML_FILES) problems.push(`A free website can publish at most ${FREE_MAX_HTML_FILES} pages and posts at once.`);
  return problems;
}

function list(paths) {
  const shown = paths.slice(0, 3).map((p) => (p === 'index.html' ? 'home page' : p.replace(/\/?index\.html$/, '') || p));
  return paths.length > 3 ? `${shown.join(', ')} and ${paths.length - 3} more` : shown.join(', ');
}

/** Does a Website Studio design (schema ia-design-site) hold a Raw HTML block? Walks the whole JSON. Pure. */
export function designHasRawHtml(design) {
  const seen = new Set();
  const walk = (v) => {
    if (!v || typeof v !== 'object' || seen.has(v)) return false;
    seen.add(v);
    if (!Array.isArray(v) && v.type === 'html' && (v.content !== undefined || v.id !== undefined)) return true;
    for (const x of Array.isArray(v) ? v : Object.values(v)) if (walk(x)) return true;
    return false;
  };
  return walk(design);
}

/** Pages in a design JSON text, or null when it is not one. Pure. */
export function designPageCount(text) {
  try {
    const d = typeof text === 'string' ? JSON.parse(text) : text;
    return Array.isArray(d?.pages) ? d.pages.length : null;
  } catch { return null; }
}

/**
 * The AI builder's page plan cut to the plan's pages: the required ones (home,
 * contact) first, then the rest in their order; a service's own page goes
 * before any top page is dropped. Order and menu position are kept. Pure.
 */
export function capPagePlan(plan, limit = FREE_PAGE_LIMIT_DEFAULT) {
  if (!Array.isArray(plan) || plan.length <= limit) return plan;
  const required = new Set(['home', 'contact']);
  const keep = new Set();
  for (const p of plan) if (required.has(p.id) && keep.size < limit) keep.add(p.id);
  for (const p of plan) if (!p.parent && !keep.has(p.id) && keep.size < limit) keep.add(p.id);
  for (const p of plan) if (p.parent && keep.has(p.parent) && !keep.has(p.id) && keep.size < limit) keep.add(p.id);
  return plan.filter((p) => keep.has(p.id));
}

export default { incomingProblems, freeFileProblems, designHasRawHtml, designPageCount, capPagePlan, SERVER_CODE_RE, FREE_FILE_TYPES, DOWNLOAD_EXT, FREE_MAX_HTML_FILES, FREE_PAGE_LIMIT_DEFAULT };
