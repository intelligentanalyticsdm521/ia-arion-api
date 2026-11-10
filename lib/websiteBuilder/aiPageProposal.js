/**
 * The two steps around a page-level AI proposal that every caller shares:
 * describing the page to the engine, and turning proposed NEW sections into
 * real section rows the editor can show, preview and save.
 * ---------------------------------------------------------------------------
 * Used by the builder's own route (routes/arion/pages.js POST /pages/:pageId/ai-edit)
 * and by ARGUS's door (lib/websiteBuilder/argusWebsite.js, HH5 10 Nov 2026),
 * so a proposal made by asking ARGUS is built exactly as one made in the
 * builder: there is never a second way of doing it.
 *
 * Nothing here writes anything anywhere.
 */

import {
  reduceToSectionList, applyFields, validateFields, extractFields,
  sectionKindMeta, parseSectionHandle,
} from './sectionSchema.js';
import { buildStarterSection } from './starterSections.js';

/**
 * The page in the engine's own vocabulary: which sections it may touch and
 * what they say now. A section we did not author is described as locked.
 *
 * @param {Array<{ node?: object, fields?: object }>} entries  the editor's list
 *        (incoming body) or reduceToSectionList's rows (read from the site)
 * @returns {Array<{ index:number, kind:string|null, editable:boolean, fields:object|null }>}
 */
export function describeSectionsForAi(entries) {
  return (Array.isArray(entries) ? entries : []).map((entry, i) => {
    const parsed = parseSectionHandle(entry?.node?.settings?._title);
    const kind = parsed?.kind && sectionKindMeta(parsed.kind) ? parsed.kind : null;
    const fields = (kind && entry?.fields && typeof entry.fields === 'object')
      ? entry.fields
      : (kind ? extractFields(entry.node, kind) : null);
    return { index: i, kind, editable: !!kind && !!fields, fields };
  });
}

/**
 * A proposed NEW section needs a real Elementor node before the editor can
 * show it. The server builds it the same way "add a section" does, then
 * applies the proposed copy to it: the Portal never invents Elementor JSON.
 * A proposal that cannot be built is left out.
 *
 * @param {Array<{ kind, label, afterIndex, fields, diff }>} additions  proposePageEdit's
 * @param {object} brand  brandContext
 * @param {function} toPublic  the route's publicSection (the row shape the Portal reads)
 * @returns {Array<{ afterIndex, label, diff, section }>}
 */
export function buildProposedAdditions(additions, brand, toPublic = (e) => e) {
  const out = [];
  for (const add of Array.isArray(additions) ? additions : []) {
    const built = buildStarterSection(add.kind, brand);
    if (!built.ok) continue;
    const base = extractFields(built.node, add.kind);
    const merged = { ...base, ...add.fields };
    const check = validateFields(add.kind, merged);
    if (!check.ok) continue;
    const node = applyFields(built.node, add.kind, merged);
    const [entry] = reduceToSectionList([node]);
    if (!entry?.editable) continue;
    out.push({ afterIndex: add.afterIndex, label: add.label, diff: add.diff, section: toPublic(entry) });
  }
  return out;
}

/** What the proposal store keeps for a page proposal (before / after). PURE. */
export function pageProposalRecord(edits, additions) {
  return {
    before: (edits || []).map((e) => ({ index: e.index, fields: e.before })),
    after: {
      edits: (edits || []).map((e) => ({ index: e.index, fields: e.after })),
      additions: (additions || []).map((a) => ({ afterIndex: a.afterIndex, kind: a.section.kind, fields: a.section.fields })),
    },
  };
}
