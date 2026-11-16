// scripts/ia-site-cutover/wpBackupPlan.mjs: what wp-backup.mjs does, for ANY website on IA's Hostinger account
// (gap G11, 16 Nov 2026: RII Thursday 19 Nov, then Midwest Ag, then Briarwood). Pure: the arguments in, and the
// host's files through `io` (SFTP in wp-backup.mjs, an in-memory folder in the tests), so every refusal and every
// move is tested without a host.
//
// Safety, the same as the IA cutover (15 Nov): a dry run unless --apply --confirm <the same domain>; nothing is
// ever deleted (a rename on the same disk into a backup folder outside public_html, never served); `after` refuses
// until the new site is published there (its manifest); `restore` never overwrites what public_html has.
//
// Kept in public_html (never moved): .well-known (certificates), staging (the static preview), the new site's own
// files (its manifest), plus --keep names. A kept name with a slash keeps that folder inside a top folder
// (Midwest Ag: --keep wp-content/uploads keeps the PDFs and pictures posts link to; the rest of wp-content moves).

export const DEFAULT_KEEP = Object.freeze(['.well-known', 'staging']);
/** IA's own site (15 Nov 2026): the folders it already had beside WordPress. */
export const SITE_KEEP = Object.freeze({ 'intelligentanalyticsdm.com': ['portal', 'iadm-template-lab', '.private'] });
export const FOLDER_RE = /^wp-legacy-\d{8}$/;
const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const NAME_RE = /^[A-Za-z0-9._-]+$/;

export const USAGE = 'usage: wp-backup.mjs before|after|restore --domain <domain> [--keep a,b/c] [--folder wp-legacy-YYYYMMDD] [--apply --confirm <domain>]';

/** Today as YYYYMMDD on Central time (the backup folder's date). */
export function todayStamp(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}`;
}

const valueOf = (args, flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };

/** The command line as a plan, or an Error starting "REFUSED:". */
export function parseArgs(argv) {
  const args = [...argv];
  // The phase may come first or after the options (the runbooks write "--domain <d> before").
  const phase = args.find((a) => ['before', 'after', 'restore'].includes(a));
  if (!['before', 'after', 'restore'].includes(phase)) throw new Error(`REFUSED: ${USAGE}`);
  const domain = String(valueOf(args, '--domain') || '').trim().toLowerCase();
  if (!domain) throw new Error(`REFUSED: --domain is required (no website is assumed). ${USAGE}`);
  if (!DOMAIN_RE.test(domain)) throw new Error(`REFUSED: "${domain}" is not a domain`);
  const apply = args.includes('--apply');
  const confirm = String(valueOf(args, '--confirm') || '').trim().toLowerCase();
  if (apply && confirm !== domain) throw new Error(`REFUSED: --apply needs --confirm ${domain}`);
  const folder = valueOf(args, '--folder');
  if (folder !== undefined && !FOLDER_RE.test(folder)) throw new Error('REFUSED: --folder must look like wp-legacy-20261119');
  const extra = String(valueOf(args, '--keep') || '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const k of extra) {
    const segs = k.split('/');
    if (segs.length > 2 || segs.some((s) => !NAME_RE.test(s) || s === '.' || s === '..')) throw new Error(`REFUSED: --keep "${k}" must be a folder name or one folder inside one (wp-content/uploads)`);
  }
  const keep = [...new Set([...DEFAULT_KEEP, ...(SITE_KEEP[domain] || []), ...extra])];
  return { phase, domain, apply, folder: folder || null, keep };
}

/** Top-level names kept whole, and nested keeps by their top folder: { whole: Set, inside: Map(top -> Set(child)) }. */
export function keepSets(keep) {
  const whole = new Set();
  const inside = new Map();
  for (const k of keep) {
    const [top, child] = k.split('/');
    if (child) { if (!inside.has(top)) inside.set(top, new Set()); inside.get(top).add(child); } else whole.add(top);
  }
  return { whole, inside };
}

/**
 * Which backup folder: --folder when given; `before` makes today's; `after` and `restore` use today's when it is
 * there, else the only wp-legacy-* folder, and refuse when there is none or more than one (name it with --folder).
 */
export function pickFolder({ phase, folder, existing, today }) {
  if (folder) return folder;
  const mine = `wp-legacy-${today}`;
  if (phase === 'before') return mine;
  const found = existing.filter((n) => FOLDER_RE.test(n)).sort();
  if (found.includes(mine)) return mine;
  if (found.length === 1) return found[0];
  if (!found.length) throw new Error(`REFUSED: no wp-legacy-* backup folder here. ${phase === 'after' ? 'Run before first.' : 'Nothing to restore.'}`);
  throw new Error(`REFUSED: more than one backup folder (${found.join(', ')}); name one with --folder`);
}

/**
 * Run one phase. io: { user, list(dir) -> names, isDir(path) -> bool|null (null = missing), readFile(path) -> Buffer,
 * writeFile(path, buf), rename(from, to), mkdir(path), log(line) }. Returns { folder, moved: [], skipped: [] }.
 * Writes only when plan.apply.
 */
export async function runPhase(plan, io, { today = todayStamp(), manifestFile = '.ia-manifest.json' } = {}) {
  const { phase, domain, apply } = plan;
  const base = `/home/${io.user}/domains/${domain}`;
  const root = `${base}/public_html`;
  const say = (s) => io.log((apply ? '' : '[dry run] ') + s);
  if ((await io.isDir(root)) !== true) throw new Error(`REFUSED: ${root} is not on this Hostinger account (is ${domain} hosted there?)`);
  const folder = pickFolder({ phase, folder: plan.folder, existing: await io.list(base), today });
  const bak = `${base}/${folder}`;
  const out = { folder, bak, moved: [], skipped: [] };
  io.log(`website ${domain}; backup folder ${bak}`);
  const ensure = async (dir) => { if ((await io.isDir(dir)) === null) { say(`create ${dir}`); if (apply) await io.mkdir(dir); } };

  if (phase === 'before') {
    await ensure(bak);
    const src = `${root}/.htaccess`;
    if ((await io.isDir(src)) === null) io.log('no .htaccess in public_html');
    else {
      const buf = await io.readFile(src);
      const t = buf.toString('utf8');
      if (/DirectoryIndex index\.html/.test(t) && !/WordPress/i.test(t)) io.log('public_html/.htaccess is already the new site\'s; nothing to copy');
      else { say(`copy .htaccess (${buf.length} bytes) -> ${bak}/.htaccess.wordpress`); if (apply) await io.writeFile(`${bak}/.htaccess.wordpress`, buf); }
    }
    io.log(`public_html today: ${(await io.list(root)).join(' ')}`);
    return out;
  }

  if (phase === 'after') {
    if ((await io.isDir(bak)) === null) throw new Error(`REFUSED: ${bak} is missing. Run before first.`);
    if ((await io.isDir(`${root}/${manifestFile}`)) === null) throw new Error('REFUSED: the new site is not published here yet (no manifest). Press Publish now first.');
    const man = JSON.parse((await io.readFile(`${root}/${manifestFile}`)).toString('utf8'));
    const ours = new Set(Object.keys(man.files || {}).map((p) => p.split('/')[0]));
    ours.add(manifestFile);
    const { whole, inside } = keepSets(plan.keep);
    io.log(`new site version ${man.version}: ${ours.size} top-level names kept`);
    const moveOne = async (rel) => {
      const to = `${bak}/${rel}`;
      if ((await io.isDir(to)) !== null) { io.log(`SKIP ${rel}: already in the backup`); out.skipped.push(rel); return; }
      say(`move ${rel}`);
      if (apply) await io.rename(`${root}/${rel}`, to);
      out.moved.push(rel);
    };
    for (const n of await io.list(root)) {
      if (whole.has(n) || ours.has(n)) continue;
      // A folder with something kept inside it: it stays, and everything else in it moves.
      if (inside.has(n) && (await io.isDir(`${root}/${n}`)) === true) {
        await ensure(`${bak}/${n}`);
        for (const c of await io.list(`${root}/${n}`)) if (!inside.get(n).has(c)) await moveOne(`${n}/${c}`);
        continue;
      }
      await moveOne(n);
    }
    io.log(`${out.moved.length} items ${apply ? 'moved' : 'to move'}; kept: ${plan.keep.join(', ')} + the new site's files`);
    return out;
  }

  // restore: everything in the backup goes back where it was; a folder public_html still has (wp-content with its
  // kept uploads) gets its own items back; nothing public_html has is overwritten.
  if ((await io.isDir(bak)) === null) throw new Error(`REFUSED: ${bak} is missing`);
  const back = async (rel, depth) => {
    for (const n of await io.list(`${bak}${rel}`)) {
      if (!rel && n === '.htaccess.wordpress') continue;
      const r = `${rel}/${n}`;
      const there = await io.isDir(`${root}${r}`);
      if (there === null) { say(`restore ${r.slice(1)}`); if (apply) await io.rename(`${bak}${r}`, `${root}${r}`); out.moved.push(r.slice(1)); continue; }
      if (there === true && depth === 0 && (await io.isDir(`${bak}${r}`)) === true) { await back(r, 1); continue; }
      io.log(`SKIP ${r.slice(1)}: public_html already has it`); out.skipped.push(r.slice(1));
    }
  };
  await back('', 0);
  if ((await io.isDir(`${bak}/.htaccess.wordpress`)) !== null) { say('restore .htaccess from .htaccess.wordpress'); if (apply) await io.writeFile(`${root}/.htaccess`, await io.readFile(`${bak}/.htaccess.wordpress`)); }
  return out;
}

export default { parseArgs, pickFolder, keepSets, runPhase, todayStamp, DEFAULT_KEEP, SITE_KEEP, USAGE };
