// lib/freeSites/retiredAppWorkers.js — free addresses that used to serve one of IDA's own apps.
//
// Life·IQ was the app at lifeiq.idasites.com until 7 Dec 2026, when Brandon moved it to
// app.lifeiq.idasites.com so the Life IQ website (Website Studio) could take lifeiq. Installed copies of
// the app re-check only the app's own service-worker URL (/service-worker.js, scope '/', caches 'tiq-*';
// facts from the TRAIN.IQ Code Base session), so the website publishes a kill-switch at exactly that path:
// it deletes the old app's caches, unregisters itself and reloads every open window, which then loads the
// website. The file is served with Cache-Control: no-cache (lib/sitePublish/transforms.js htaccess).
// A site that publishes its own file at the same path keeps it.

export const RETIRED_APP_WORKERS = Object.freeze({
  lifeiq: Object.freeze({ path: 'service-worker.js', cachePrefixes: Object.freeze(['tiq-']) }),
});

/** The kill-switch script for an old app's service worker. PURE. */
export function killSwitchScript(cachePrefixes) {
  const prefixes = JSON.stringify((cachePrefixes || []).map(String));
  return [
    '// This address used to serve an app that moved. This worker clears the old app and loads the website.',
    "self.addEventListener('install', () => self.skipWaiting());",
    "self.addEventListener('activate', (event) => {",
    '  event.waitUntil((async () => {',
    `    const prefixes = ${prefixes};`,
    '    const names = await caches.keys();',
    '    await Promise.all(names.filter((n) => prefixes.some((p) => n.startsWith(p))).map((n) => caches.delete(n)));',
    '    await self.registration.unregister();',
    "    const windows = await self.clients.matchAll({ type: 'window' });",
    '    await Promise.all(windows.map((c) => c.navigate(c.url).catch(() => null)));',
    '  })());',
    '});',
    '',
  ].join('\n');
}

/**
 * The files a free address adds because it used to serve an app. PURE.
 * @param {string|null|undefined} label the site's free_address
 * @param {Map<string, Buffer>} files the site's files so far
 * @returns {{ files: Map<string, Buffer>, noCache: string[] }}
 */
export function retiredWorkerFiles(label, files) {
  const entry = RETIRED_APP_WORKERS[String(label || '').toLowerCase()];
  if (!entry || (files && files.has(entry.path))) return { files: new Map(), noCache: [] };
  return { files: new Map([[entry.path, Buffer.from(killSwitchScript(entry.cachePrefixes), 'utf8')]]), noCache: [entry.path] };
}
