// lib/siteMigration/runner.js — one import run, start to finish: read the
// website, convert every page and the header and footer, copy the pictures
// into the Media Library, put it all into the STAGING design, add the
// redirects for addresses that changed, remember what came over, and write
// the report. Never writes to the old website, never to production.
//
// deps (everything that touches the world, so the run is tested without it):
//   read(url, { accept })          a page of the old site (fetcher.getUrl, same site only)
//   pluginGet(path) | null         the IA plugin's GET routes on that site
//   fetchPicture(url), upload(...) the pictures
//   store                          lib/siteMigration/store.js on the pool
//   design: { get(env), put(text, { syncedFrom }), markStaging(), check(design) -> text }
//   redirect(from, to)             ARION SEO > Redirects (addAuto)
//   now()                          ISO time
//   pauseMs                        between pages (politeness)

import { discover, keyOf } from './discover.js';
import { convertPage, convertChrome, popupOf } from './convert.js';
import { planPaths, pageIdFor, mergeImport, emptySite, HEADER_ID, FOOTER_ID, HEADER_KEY, FOOTER_KEY } from './assemble.js';
import { picturesIn, rewritePictures, copyPictures } from './media.js';
import { sameSite, pause } from './fetcher.js';
import { headFacts, parseHtml } from './htmlTree.js';
import { barePath, widgetCount } from './build.js';

export const MAX_SHEETS_PER_PAGE = 12;

/** The report's words for a page that came over with nothing on it (D-IMPORTER-ATOMIC-EMPTY). */
export const EMPTY_PAGE_WHY = 'Nothing on this page could be read into Website Studio widgets (0 widgets), so it was not brought over. Build it by hand, or tell IA so the importer can be fixed.';
export const emptyPartWhy = (kind) => `Your old site has a ${kind}, but nothing in it could be read into Website Studio widgets (0 widgets), so it was not brought over.`;

/** The stylesheets a page uses, read once per run (cache: Map(url -> text|null)). */
export async function sheetsFor(facts, pageUrl, origin, deps, cache) {
  const out = [];
  for (const s of facts.styles.slice(0, 40)) {
    if (out.length >= MAX_SHEETS_PER_PAGE) break;
    if (s.text) { out.push({ text: s.media && s.media !== 'all' ? `@media ${s.media}{${s.text}}` : s.text, base: pageUrl }); continue; }
    let href;
    try { href = new URL(s.href, pageUrl).href; } catch { continue; }
    if (!sameSite(href, origin)) continue;
    if (!cache.has(href)) {
      const r = await deps.read(href, { accept: 'text/css' });
      cache.set(href, r.status === 200 && r.text ? r.text : null);
    }
    const text = cache.get(href);
    if (text) out.push({ text: s.media && s.media !== 'all' ? `@media ${s.media}{${text}}` : text, base: href });
  }
  return out;
}

const STATUS_OF = { added: 'imported', updated: 'imported', unchanged: 'imported', kept_yours: 'kept', removed_by_you: 'kept', address_taken: 'kept' };

/** The report a run leaves. Pure. */
export function buildReport({ found, pages, chrome, outcomes, planned, media, popups, redirectsAdded, posts, stagingCreated, sizeBytes, address }) {
  const byKey = new Map(outcomes.map((o) => [o.key, o]));
  const rows = found.pages.map((p) => {
    const conv = pages.get(p.key);
    const o = byKey.get(p.key);
    const base = { key: p.key, title: conv?.title || p.title || p.key, oldPath: p.key === '/' ? '/' : `${p.key}${/\.[a-z0-9]+$/i.test(p.key) ? '' : '/'}`, newPath: planned.paths.get(p.key) || null };
    if (!conv || conv.error) return { ...base, status: 'not_imported', why: conv?.error || 'It could not be read.' };
    // A page that came to 0 widgets is never "imported" (it was not put into Staging either).
    if (!conv.widgets) return { ...base, status: 'not_imported', why: EMPTY_PAGE_WHY, widgets: 0, builder: conv.builder, lost: conv.lost || [], htmlParts: [], forms: [] };
    const html = conv.htmlParts || [];
    const status = o ? STATUS_OF[o.status] : 'not_imported';
    return {
      ...base, pageId: conv.pageId, status: status === 'imported' && html.length ? 'imported_html' : status,
      change: o?.status || null, why: o?.why || null, canReplace: status === 'kept',
      htmlParts: html, lost: conv.lost || [], builder: conv.builder, forms: conv.forms || [], widgets: conv.widgets,
    };
  });
  const part = (kind, key, id) => {
    const c = chrome[`${kind}Ctx`];
    if (!chrome[kind]) return chrome[`${kind}Empty`] ? { status: 'not_imported', why: emptyPartWhy(kind), widgets: 0 } : { status: 'none' };
    const o = byKey.get(key);
    const status = o ? STATUS_OF[o.status] : 'imported';
    return { pageId: id, status: status === 'imported' && c?.htmlParts.length ? 'imported_html' : status, change: o?.status || null, why: o?.why || null, canReplace: status === 'kept', htmlParts: c?.htmlParts || [], widgets: widgetCount(chrome[kind]) };
  };
  const forms = rows.flatMap((r) => (r.forms || []).map((f) => ({ ...f, page: r.title })))
    .concat(['header', 'footer'].flatMap((k) => (chrome[`${k}Ctx`]?.forms || []).map((f) => ({ ...f, page: k === 'header' ? 'Header' : 'Footer' }))));
  const menus = [chrome.headerCtx, chrome.footerCtx, ...[...pages.values()].map((p) => p.ctx)].filter(Boolean).flatMap((c) => c.menusUsed || []);
  const count = (s) => rows.filter((r) => r.status === s).length;
  return {
    address,
    kind: found.kind,
    summary: {
      pages: rows.length, imported: count('imported'), importedHtml: count('imported_html'), kept: count('kept'), notImported: count('not_imported'),
      empty: rows.filter((r) => r.why === EMPTY_PAGE_WHY).length,
      morePages: found.more ? Math.max(0, (found.total || 0) - rows.length) : 0,
    },
    pages: rows,
    header: part('header', HEADER_KEY, HEADER_ID),
    footer: part('footer', FOOTER_KEY, FOOTER_ID),
    menus,
    forms,
    popups: popups.map((p) => ({ id: p.id, title: p.title || null, words: p.words, pages: p.pages, conditions: p.conditions || null, html: p.html })),
    media: { copied: media.copied, reused: media.reused, failed: media.failed.length, elsewhere: media.elsewhere.length, failedList: media.failed.slice(0, 50) },
    redirects: redirectsAdded,
    posts,
    stagingCreated,
    designBytes: sizeBytes,
  };
}

/**
 * Run it. job: { site, address, origin, overwrite: string[], by }.
 * Returns the report (and has written it).
 */
export async function runMigration(job, deps) {
  const { site, origin } = job;
  const prog = async (p, kind) => { try { await deps.store.setProgress(p, kind); } catch { /* progress is best effort */ } };
  await prog({ phase: 'reading', done: 0, total: 0, words: 'Finding your pages' });
  const found = await discover(origin, { read: deps.read, pluginGet: deps.pluginGet || null, delayMs: deps.pauseMs ?? 250 });
  await prog({ phase: 'pages', done: 0, total: found.pages.length, words: `Found ${found.pages.length} pages` }, found.kind);

  // Where the import lands: staging; else a copy of production (as Staging > Create makes); else a new design.
  const [staging, production] = await Promise.all([deps.design.get('staging'), deps.design.get('production')]);
  const parse = (row) => { try { return row ? JSON.parse(row.design_json) : null; } catch { return null; } };
  let base = parse(staging);
  const fromProduction = !base && !!production;
  if (!base) base = parse(production) || emptySite({ id: `site-${String(site.site_id).slice(0, 8)}`, name: site.name || null });

  const tracking = await deps.store.trackedPages();
  const ownedIds = new Set([...tracking.values()].map((t) => t.pageId));
  const taken = new Set((base.pages || []).filter((p) => !ownedIds.has(p.id) && p.meta?.slug).map((p) => String(p.meta.slug).replace(/^\/+|\/+$/g, '')));
  const keys = found.pages.map((p) => p.key);
  const planned = planPaths(keys, taken);
  const pathMap = new Map(keys.map((k) => [barePath(k), planned.paths.get(k)]));
  const idOf = (k) => tracking.get(k)?.pageId || pageIdFor(k);

  // Through the plugin: the theme builder's documents (header, footer, pop-ups), read only.
  let library = null;
  if (deps.pluginGet) {
    const lib = await deps.pluginGet('/site/library');
    if (lib.ok && Array.isArray(lib.data?.documents)) library = lib.data.documents;
  }
  const cssCache = new Map();
  const converted = new Map();
  const popups = new Map();
  let chrome = { header: null, footer: null };
  let siteName = null;
  let n = 0;
  for (const p of found.pages) {
    n++;
    await prog({ phase: 'pages', done: n - 1, total: found.pages.length, words: `Reading ${p.key}` });
    try {
      const r = (found.cache && found.cache.get(p.url)) || await deps.read(p.url, { accept: 'text/html' });
      if (r.status !== 200 || !r.text) { converted.set(p.key, { error: r.status ? `The page answered ${r.status}.` : `The page did not answer (${r.error || 'no answer'}).` }); continue; }
      const dom = parseHtml(r.text);
      const facts = headFacts(dom);
      if (!siteName) siteName = (facts.ogSiteName || '').trim() || null;
      const sheets = await sheetsFor(facts, r.url || p.url, origin, deps, cssCache);
      let elementorData = null;
      if (deps.pluginGet && p.wpId) {
        const s = await deps.pluginGet(`/pages/${p.wpId}/sections`);
        if (s.ok && Array.isArray(s.data?.elementor_data)) elementorData = s.data.elementor_data;
      }
      const parentKey = p.parentKey;
      const out = convertPage({
        origin, key: p.key, url: p.url, title: p.title, dom, elementorData, sheets, pathMap, menus: found.menus, siteName,
        pageId: idOf(p.key), slug: planned.slugs.get(p.key) || undefined, parentId: parentKey ? idOf(parentKey) : undefined, theme: base.theme,
      });
      converted.set(p.key, {
        pageId: out.doc.id, title: out.doc.title, doc: out.doc, ctx: out.ctx, builder: out.builder, widgets: widgetCount(out.doc.sections),
        htmlParts: out.ctx.htmlParts, lost: out.ctx.lost, forms: out.ctx.forms,
      });
      for (const pop of out.popups) {
        const had = popups.get(pop.id);
        if (had) had.pages.push(p.key); else popups.set(pop.id, { ...pop, pages: [p.key] });
      }
      if (p.key === '/') chrome = convertChrome({ dom, docs: out.docs, origin, sheets, pathMap, menus: found.menus, siteName, library });
    } catch (e) {
      converted.set(p.key, { error: `It could not be converted (${String(e.message || e).slice(0, 160)}).` });
    }
    if (deps.pauseMs !== 0) await pause(deps.pauseMs ?? 250);
  }

  // Every pop-up the site has (the library's), not only the ones a page showed.
  for (const d of (library || []).filter((x) => x.kind === 'popup')) {
    const p = popupOf(d);
    const had = popups.get(p.id);
    popups.set(p.id, { ...(had || { pages: [] }), ...p, html: had?.html });
  }

  // Pictures into the Media Library, then every use pointed at the copy.
  const urls = new Set();
  for (const c of converted.values()) if (c.doc) { picturesIn(c.doc, urls); for (const u of c.ctx.pictures) urls.add(u); }
  for (const k of ['header', 'footer']) if (chrome[k]) { picturesIn(chrome[k], urls); for (const u of chrome[`${k}Ctx`].pictures) urls.add(u); }
  await prog({ phase: 'pictures', done: 0, total: urls.size, words: `Copying ${urls.size} pictures into your Media Library` });
  const known = await deps.store.knownMedia();
  const media = await copyPictures(urls, origin, {
    known, fetchPicture: deps.fetchPicture, upload: deps.upload, remember: (u, row) => deps.store.rememberMedia(u, row),
    progress: (done, total) => { if (done % 5 === 0) prog({ phase: 'pictures', done, total, words: 'Copying pictures into your Media Library' }); },
  });
  for (const c of converted.values()) if (c.doc) c.doc = rewritePictures(c.doc, media.moved);
  for (const k of ['header', 'footer']) if (chrome[k]) chrome[k] = rewritePictures(chrome[k], media.moved);

  await prog({ phase: 'saving', done: 0, total: 1, words: 'Putting the pages into Staging' });
  const overwrite = new Set(job.overwrite || []);
  const now = deps.now();
  // Only pages that came over with something on them go into Staging: an empty one never replaces anything.
  const imported = found.pages.filter((p) => converted.get(p.key)?.doc && converted.get(p.key).widgets > 0).map((p) => ({ key: p.key, doc: converted.get(p.key).doc }));
  const merged = mergeImport({ base, pages: imported, parts: { header: chrome.header, footer: chrome.footer }, tracking, overwrite, now });
  if (!merged.design.name || merged.design.name === 'Website') merged.design.name = siteName || merged.design.name;
  const text = deps.design.check(merged.design);
  await deps.design.put(text, { syncedFrom: fromProduction ? production.updated_at : undefined });
  const stagingCreated = !staging;
  await deps.design.markStaging();

  // Redirects for the addresses that changed, for the pages that are in the design now.
  const placed = new Set(merged.outcomes.filter((o) => ['added', 'updated', 'unchanged'].includes(o.status)).map((o) => o.key));
  const redirectsAdded = [];
  for (const r of planned.redirects) {
    if (!placed.has(r.from)) continue;
    try { if (await deps.redirect(r.from, r.to)) redirectsAdded.push(r); } catch { /* one redirect never stops the import */ }
  }
  await deps.store.trackPages(merged.track.map((t) => ({ ...t, newPath: planned.paths.get(t.key) || null })));

  const report = buildReport({
    found, pages: converted, chrome, outcomes: merged.outcomes, planned, media, popups: [...popups.values()], redirectsAdded,
    posts: found.postsFound == null ? null : { found: found.postsFound }, stagingCreated, sizeBytes: Buffer.byteLength(text, 'utf8'), address: origin,
  });
  return report;
}

export { keyOf };
export default { runMigration, buildReport, sheetsFor };
