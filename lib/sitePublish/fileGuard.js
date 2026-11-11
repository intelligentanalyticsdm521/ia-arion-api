// lib/sitePublish/fileGuard.js — the files a website we host never carries
// (production hotfix 10 Nov 2026, MASTER_DEFECT_REGISTER "publish accepted
// server code").
//
// THE DEFECT: POST /arion/sites/:id/publish takes a file map from the browser,
// and nothing refused server code or a host settings file. A file named x.php
// sent to a static (SFTP) site would have run on IA's Hostinger account; a
// folder's own .htaccess (or .user.ini, web.config, php.ini) could have
// rewritten the host's rules for that folder.
//
// THE RULE, every website, every plan, every target:
//   * server code: a name whose LAST extension is a script the host could run
//     (.php .php3-8 .phtml .phar .pht .cgi .pl .py .sh .asp .aspx .jsp ...);
//     the PHP family (and the other handler-mapped ones) ANYWHERE before the
//     last extension too, because Apache/LiteSpeed map handlers on every
//     extension (x.php.jpg can run as PHP). .pl / .py / .sh / .rb count only
//     as the last extension (.pl is also Polish: strings.pl.json is a page file).
//   * host settings: .htaccess, .htpasswd, any other .ht* file, .user.ini,
//     web.config, php.ini (and php5.ini, ...).
//   * anywhere in the path (folders too), case-insensitive, after the tricks a
//     host or file system undoes: percent-encoding, backslashes, trailing dots
//     and spaces, NTFS ::$DATA, a NUL or ';' cut (x.php%00.jpg, x.asp;.jpg).
//
// OUR OWN .htaccess files (lib/sitePublish/transforms.js withStaticHostFiles:
// '.htaccess' and 'assets/.htaccess') are written by the publisher AFTER the
// caller's files are checked; GENERATED_HOST_FILES names them for the second
// check before upload. Pure.

/** The only host settings files a publish may carry: the ones the publisher writes itself. */
export const GENERATED_HOST_FILES = Object.freeze(['.htaccess', 'assets/.htaccess']);

/** Refused as the last extension. */
const LAST_EXT = new Set([
  'php', 'phps', 'phtml', 'phar', 'pht', 'pgif',
  'cgi', 'fcgi', 'pl', 'pm', 'py', 'pyc', 'rb', 'sh', 'bash',
  'asp', 'aspx', 'ashx', 'asmx', 'asa', 'jsp', 'jspx', 'cfm', 'cfc',
  'shtml', 'shtm', 'stm',
]);
/** Refused anywhere before the last extension too (handler-mapped on every extension). */
const ANY_EXT = new Set([
  'php', 'phps', 'phtml', 'phar', 'pht', 'pgif',
  'cgi', 'fcgi', 'asp', 'aspx', 'ashx', 'asmx', 'asa', 'jsp', 'jspx', 'cfm', 'cfc',
  'shtml', 'shtm',
]);
const PHP_N = /^php\d+$/; // php3 .. php8 and whatever comes next
const HOST_FILES = new Set(['.htaccess', '.htpasswd', '.htgroup', '.htdigest', '.user.ini', 'web.config', 'php.ini']);

function decode(s) {
  let v = String(s);
  for (let i = 0; i < 3; i += 1) {
    if (!/%[0-9a-f]{2}/i.test(v)) break;
    try { v = decodeURIComponent(v); } catch { break; }
  }
  return v;
}

/** The names a host or file system could see for one path segment. */
function namesOf(segment) {
  const seen = new Set();
  const add = (n) => {
    const t = n.replace(/::\$data$/i, '').replace(/[\s.]+$/, '');
    if (t) seen.add(t);
  };
  add(segment);
  add(segment.split('\0')[0]);
  add(segment.split(';')[0]);
  return [...seen];
}

function refusedName(name) {
  if (HOST_FILES.has(name) || name.startsWith('.ht') || /^php\d*\.ini$/.test(name)) return 'host settings';
  const parts = name.split('.');
  const exts = parts.slice(1); // '.php' -> ['php']; 'x.php.jpg' -> ['php', 'jpg']
  if (!exts.length) return null;
  const last = exts[exts.length - 1];
  if (LAST_EXT.has(last) || PHP_N.test(last)) return 'server code';
  if (exts.slice(0, -1).some((e) => ANY_EXT.has(e) || PHP_N.test(e))) return 'server code';
  return null;
}

/**
 * Why a website can never carry this path: 'server code', 'host settings', or
 * null when it may.
 */
export function refusedFile(path) {
  const segments = decode(path).replace(/\\/g, '/').toLowerCase().split('/');
  for (const seg of segments) {
    for (const name of namesOf(seg)) {
      const why = refusedName(name);
      if (why) return why;
    }
  }
  return null;
}

/** The sentence a refused file answers with. */
export function refusalMessage(path, why) {
  return `"${String(path).slice(0, 80)}" cannot be on a website we host: ${why === 'host settings' ? 'host settings files' : 'server code files'} are never published. Remove it and publish again.`;
}

/**
 * The first file in these that a website never carries, as { path, why,
 * message }, or null. `allow` names paths the publisher wrote itself.
 * @param {Map<string, Buffer>|object} files  a Map, or the route's { path: content } object
 * @param {{ allow?: Iterable<string> }} [opts]
 */
export function incomingProblem(files, { allow = [] } = {}) {
  const ok = new Set(allow);
  const paths = files instanceof Map ? files.keys() : Object.keys(files || {});
  for (const path of paths) {
    if (ok.has(path)) continue;
    const why = refusedFile(path);
    if (why) return { path, why, message: refusalMessage(path, why) };
  }
  return null;
}

export default { GENERATED_HOST_FILES, refusedFile, refusalMessage, incomingProblem };
