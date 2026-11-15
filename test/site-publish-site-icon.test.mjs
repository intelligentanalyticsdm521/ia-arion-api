// test/site-publish-site-icon.test.mjs — Website Studio's Site icon on the way out (Portal
// src/design/siteIcon.ts; Brandon, 15 Nov 2026: "put the logos in the favicon ... standard for all
// of our websites"). The icon files are more files in the publish map: the route takes their bytes
// as { base64 }, the file guard lets them through, the publisher writes them; and a tab icon in
// Tracking & scripts head code is left out of a page that has its own, so a page never has two.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as M from '../lib/sitePublish/manifest.js';
import * as T from '../lib/sitePublish/transforms.js';
import { incomingProblem, refusedFile } from '../lib/sitePublish/fileGuard.js';
import { publishFolder } from '../lib/sitePublish/targets/folder.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000100000001008020000009091683600000000', 'hex');
const ICO = Buffer.from('000001000100101000000100200000000000160000000000', 'hex');
const ICON_FILES = {
  'favicon.ico': { base64: ICO.toString('base64') },
  'favicon-16x16.png': { base64: PNG.toString('base64') },
  'favicon-32x32.png': { base64: PNG.toString('base64') },
  'favicon-48x48.png': { base64: PNG.toString('base64') },
  'apple-touch-icon.png': { base64: PNG.toString('base64') },
  'android-chrome-192x192.png': { base64: PNG.toString('base64') },
  'android-chrome-512x512.png': { base64: PNG.toString('base64') },
  'site.webmanifest': '{"name":"Intelligent Analytics","icons":[]}',
  'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
};
/** The head Website Studio writes for a page with a Site icon (compile.ts, siteIconHead). */
const SITE_ICON_HEAD = '<link rel="icon" href="favicon.ico" sizes="any"><link rel="icon" type="image/svg+xml" href="favicon.svg"><link rel="icon" type="image/png" sizes="32x32" href="favicon-32x32.png"><link rel="apple-touch-icon" href="apple-touch-icon.png"><link rel="manifest" href="site.webmanifest">';
const pageWith = (headExtra) => `<!doctype html><html><head><title>x</title>${headExtra}</head><body><main>Hi</main></body></html>`;
/** IA's head code before the Site icon (scripts/dev/ia-site/images.mjs): Search Console, fonts, the tab icon, the bar color. */
const HEAD_CODE = '<meta name="google-site-verification" content="abc" /><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope"><link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,AAA"><link rel="icon" type="image/png" sizes="32x32" href="data:image/png;base64,BBB"><meta name="theme-color" content="#0C4A60">';
const count = (html, re) => (html.match(re) || []).length;

test('the icon files go through the route\'s file map, as bytes', () => {
  const map = M.toBuffers(ICON_FILES);
  assert.deepEqual(map.get('favicon.ico'), ICO);
  assert.deepEqual(map.get('apple-touch-icon.png'), PNG);
  assert.equal(map.get('site.webmanifest').toString('utf8'), ICON_FILES['site.webmanifest']);
  assert.equal(M.buildManifest(map)['favicon-32x32.png'].size, PNG.length);
});

test('the file guard lets every icon file through', () => {
  for (const p of Object.keys(ICON_FILES)) assert.equal(refusedFile(p), null, p);
  assert.equal(incomingProblem(ICON_FILES), null);
  assert.equal(incomingProblem(M.toBuffers(ICON_FILES)), null);
});

test('a page with its own Site icon: head code\'s tab icon is left out, everything else in head code stays', () => {
  const out = T.injectTracking(pageWith(SITE_ICON_HEAD), { ga4: 'G-ABC1234', headHtml: HEAD_CODE, bodyHtml: '' });
  const head = out.slice(0, out.indexOf('</head>'));
  assert.equal(count(head, /rel="icon"/g), 3, 'the Site icon\'s three icon links only');
  assert.doesNotMatch(head, /data:image\/(svg\+xml|png);base64,(AAA|BBB)/, 'no head code icon');
  assert.match(head, /google-site-verification/);
  assert.match(head, /rel="preconnect"/);
  assert.match(head, /rel="stylesheet" href="https:\/\/fonts\.googleapis\.com/);
  assert.match(head, /<meta name="theme-color" content="#0C4A60">/);
  assert.match(head, /googletagmanager\.com\/gtag\/js\?id=G-ABC1234/);
});

test('a page with no Site icon keeps head code\'s tab icon, byte for byte as before', () => {
  const page = pageWith('');
  const t = { ga4: null, headHtml: HEAD_CODE, bodyHtml: '' };
  assert.equal(T.injectTracking(page, t), page.replace('</head>', `${HEAD_CODE}</head>`));
  assert.equal(T.withoutDuplicateIcons(HEAD_CODE, page), HEAD_CODE);
});

test('every way of writing a tab icon is left out; a manifest only when the page has its own', () => {
  const code = '<link rel="shortcut icon" href="/x.ico"><LINK REL=icon href=/y.png><link rel=\'apple-touch-icon\' href="/t.png"><link rel="apple-touch-icon-precomposed" href="/p.png"><link rel="manifest" href="/m.json"><link rel="canonical" href="/c">';
  assert.equal(T.withoutDuplicateIcons(code, pageWith(SITE_ICON_HEAD)), '<link rel="canonical" href="/c">');
  assert.equal(T.withoutDuplicateIcons(code, pageWith('<link rel="icon" href="favicon.ico">')), '<link rel="manifest" href="/m.json"><link rel="canonical" href="/c">');
  // An icon named only in the page's body (a widget's markup) is not the page's tab icon.
  const bodyOnly = '<!doctype html><html><head><title>x</title></head><body><link rel="icon" href="z"></body></html>';
  assert.equal(T.withoutDuplicateIcons(code, bodyOnly), code);
});

test('transformPages over a whole publish: each page has one set of icon links, the pictures are not touched', () => {
  const map = M.toBuffers({ 'index.html': pageWith(SITE_ICON_HEAD), 'about/index.html': pageWith(SITE_ICON_HEAD.replace(/href="/g, 'href="../')), ...ICON_FILES });
  const out = T.transformPages(map, { tracking: { ga4: null, headHtml: HEAD_CODE, bodyHtml: '' } });
  for (const p of ['index.html', 'about/index.html']) assert.equal(count(out.get(p).toString('utf8'), /rel="icon"/g), 3, p);
  assert.deepEqual(out.get('favicon.ico'), ICO);
  assert.deepEqual(out.get('android-chrome-512x512.png'), PNG);
});

test('the dev folder target writes the icon files as bytes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'site-icon-'));
  try {
    const files = M.toBuffers({ 'index.html': pageWith(SITE_ICON_HEAD), ...ICON_FILES });
    const r = await publishFolder({ files, manifest: M.buildManifest(files), previous: null, version: 1, config: { root_path: 'site-icon-test' }, env: { SITE_PUBLISH_FOLDER: root } });
    const live = r.dir;
    assert.deepEqual(fs.readFileSync(path.join(live, 'favicon.ico')), ICO);
    assert.deepEqual(fs.readFileSync(path.join(live, 'apple-touch-icon.png')), PNG);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
