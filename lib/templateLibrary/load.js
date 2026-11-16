/**
 * lib/templateLibrary/load.js - the ARION template and content library, read
 * from the data files in this repo (lib/templateLibrary/data, versioned with
 * the code; SCOPE_ARION_TEMPLATE_CONTENT_LIBRARY_2026-11-11).
 *
 *   data/manifest.json          the library version and its files
 *   data/themes.json            themes: a look plus fonts, buttons and spacing (the site's global settings)
 *   data/common.json            variants every industry shares, written with [[words]]
 *   data/industries/<id>.json   one industry: how it is recognized, its page layouts, its words,
 *                               its service lines and its own variants of every section
 *
 * [[word]] is the INDUSTRY's word (lawn care: [[place]] = "yard"), put in when
 * the library is read, never a business fact; a business fact is {variable}
 * (lib/templateLibrary/fill.js) and is filled per build. An unknown [[word]]
 * or a bad file stops the load: a broken library never builds a website.
 *
 * Read once per process (synchronous, small files) and frozen.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LIBRARY_SCHEMA = 'ia-template-library';
/** The nine sections every industry has (Brandon, 11 Nov 2026: hero, about, services, service areas, why us, process, FAQ, CTA, contact). */
export const SECTION_KINDS = Object.freeze(['hero', 'about', 'services', 'service_areas', 'why_us', 'process', 'faq', 'cta', 'contact']);
/** Pools used only on a service's own page. */
export const SERVICE_PAGE_POOLS = Object.freeze(['service_about', 'service_faq', 'service_cta']);
/** The pages a hero is written for (studioAdapter PAGE_CHOICES, plus a service's own page). */
export const HERO_PAGES = Object.freeze(['home', 'services', 'service', 'about', 'contact', 'service-area', 'reviews', 'blog', 'shop']);
/** The page kinds a layout is given for. */
export const PAGE_KINDS = Object.freeze(['home', 'services', 'service', 'about', 'contact', 'service-area', 'reviews', 'blog', 'shop']);

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(HERE, 'data');

const WORD_RE = /\[\[([a-z_]+)\]\]/g;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw Object.assign(new Error(`Template library file ${path.basename(file)} could not be read: ${e.message}`), { code: 'LIBRARY_BAD_FILE' });
  }
}

/** Put the industry's [[words]] into every string, deeply. Throws on an unknown word. Pure. */
export function expandWords(value, words, where) {
  if (typeof value === 'string') {
    return value.replace(WORD_RE, (_m, w) => {
      if (typeof words[w] !== 'string' || !words[w]) throw Object.assign(new Error(`Template library: [[${w}]] is not a word of ${where}`), { code: 'LIBRARY_UNKNOWN_WORD' });
      return words[w];
    });
  }
  if (Array.isArray(value)) return value.map((v) => expandWords(v, words, where));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expandWords(v, words, where)]));
  return value;
}

/** The industry's pools with the shared ones after them. Pure. */
export function mergePools(own = {}, common = {}) {
  const out = {};
  for (const key of new Set([...Object.keys(own), ...Object.keys(common)])) {
    const a = own[key];
    const b = common[key];
    if (key === 'hero') {
      out.hero = {};
      for (const page of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) out.hero[page] = [...((a || {})[page] || []), ...((b || {})[page] || [])];
    } else {
      out[key] = [...(a || []), ...(b || [])];
    }
  }
  return out;
}

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

function checkIndustry(ind, file) {
  const need = ['id', 'name', 'match', 'words', 'layouts', 'sections', 'service_catalog', 'form_fields', 'cta_label'];
  for (const k of need) if (ind[k] == null) throw Object.assign(new Error(`Template library: ${file} has no ${k}`), { code: 'LIBRARY_BAD_FILE' });
  for (const kind of PAGE_KINDS) {
    if (!Array.isArray(ind.layouts[kind]) || !ind.layouts[kind].length) throw Object.assign(new Error(`Template library: ${file} has no layout for the ${kind} page`), { code: 'LIBRARY_BAD_FILE' });
  }
  const ids = new Set();
  const visit = (list, where) => {
    for (const v of list || []) {
      if (!v || typeof v.id !== 'string') throw Object.assign(new Error(`Template library: a variant in ${file} ${where} has no id`), { code: 'LIBRARY_BAD_FILE' });
      if (ids.has(v.id)) throw Object.assign(new Error(`Template library: variant ${v.id} is in ${file} twice`), { code: 'LIBRARY_BAD_FILE' });
      ids.add(v.id);
    }
  };
  for (const [key, pool] of Object.entries(ind.sections)) {
    if (key === 'hero') for (const [page, list] of Object.entries(pool)) visit(list, `hero.${page}`);
    else visit(pool, key);
  }
}

/**
 * Read the library. Throws when a file is bad (a broken library never builds a site).
 * @param {{ dir?: string }} [opts]
 */
export function readLibrary({ dir = DATA_DIR } = {}) {
  const manifest = readJson(path.join(dir, 'manifest.json'));
  if (manifest.schema !== LIBRARY_SCHEMA || !manifest.version) throw Object.assign(new Error('Template library: the manifest is not a template library'), { code: 'LIBRARY_BAD_FILE' });
  const common = readJson(path.join(dir, manifest.common || 'common.json'));
  const themes = readJson(path.join(dir, manifest.themes || 'themes.json'));
  const industries = [];
  for (const id of manifest.industries || []) {
    const file = `industries/${id}.json`;
    const raw = readJson(path.join(dir, file));
    if (raw.id !== id) throw Object.assign(new Error(`Template library: ${file} says it is ${raw.id}`), { code: 'LIBRARY_BAD_FILE' });
    const words = raw.words || {};
    const { sections: own, ...rest } = raw;
    const sections = expandWords(mergePools(own, common.sections), words, file);
    const ind = { ...expandWords(rest, words, file), sections };
    checkIndustry(ind, file);
    industries.push(ind);
  }
  return deepFreeze({
    schema: LIBRARY_SCHEMA,
    version: String(manifest.version),
    industries,
    themes: Array.isArray(themes.themes) ? themes.themes : [],
  });
}

let cached = null;
/** The library of this build of arion-api (read once). */
export function getLibrary() {
  if (!cached) cached = readLibrary();
  return cached;
}

export default { readLibrary, getLibrary, expandWords, mergePools, SECTION_KINDS, SERVICE_PAGE_POOLS, HERO_PAGES, PAGE_KINDS, LIBRARY_SCHEMA };
