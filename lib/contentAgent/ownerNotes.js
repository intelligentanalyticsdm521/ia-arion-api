// lib/contentAgent/ownerNotes.js - what an owner reads beside a draft, in plain words (agent output r4, 9 Dec 2026, Codex r10).
//
// Codex r10 found: a hold that did not count as held, a "Look at this before you approve" note that said what failed but not
// what to do or why, an offer the writer kept that the owner could not check against the offers the business allows, a draft
// written for fall sitting on a December plan piece, and an article that showed a heading with an empty list under it.
// Everything here is PURE (no database, no model): lib/agents/activity.js reads the row and these say it.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const parseJson = (v, d) => { if (v == null || v === '') return d; if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return d; } };

/* ── Empty blocks ──────────────────────────────────────────────────────────── */

const EMPTY_BITS = '(?:\\s|&nbsp;|<br\\s*/?>)*';

/**
 * An article's HTML without the blocks that show nothing: an empty list item, a list with no items, an empty paragraph, and a
 * heading with nothing under it (the next heading is at its level or higher, or the article ends). Repeated until nothing
 * more goes, because taking an empty list out can leave its heading with nothing under it. PURE.
 */
export function dropEmptyBlocksHtml(html) {
  let out = String(html == null ? '' : html);
  if (!out) return out;
  for (let pass = 0; pass < 6; pass++) {
    const before = out;
    out = out
      .replace(new RegExp(`<li\\b[^>]*>${EMPTY_BITS}</li>`, 'gi'), '')
      .replace(new RegExp(`<(ul|ol)\\b[^>]*>${EMPTY_BITS}</\\1>`, 'gi'), '')
      .replace(new RegExp(`<(p|blockquote)\\b[^>]*>${EMPTY_BITS}</\\1>`, 'gi'), '');
    // Headings: [text, whole, level, text, whole, level, ...]
    const parts = out.split(/(<h([1-6])\b[^>]*>[\s\S]*?<\/h\2>)/i);
    const keep = [];
    for (let i = 0; i < parts.length; i += 3) {
      const text = parts[i];
      const whole = parts[i + 1];
      const level = Number(parts[i + 2]);
      keep.push(text);
      if (!whole) continue;
      const under = String(parts[i + 3] ?? '').replace(/<!--[\s\S]*?-->/g, '').trim();
      const nextLevel = parts[i + 5] ? Number(parts[i + 5]) : null;
      const nothingUnder = !under && (nextLevel == null || nextLevel <= level);
      if (!nothingUnder) keep.push(whole);
    }
    out = keep.join('').replace(/\n{3,}/g, '\n\n');
    if (out === before) break;
  }
  return out.trim();
}

/**
 * An article's markdown without the same empty blocks: a list marker with nothing after it, and a heading with nothing under
 * it. Saved this way by the writer, so a draft never keeps them (and an owner's edit loses them). PURE.
 */
export function dropEmptyBlocksMd(md) {
  const src = String(md == null ? '' : md).replace(/\r\n?/g, '\n');
  if (!src.trim()) return String(md == null ? '' : md);
  let lines = src.split('\n').filter((l) => !/^\s*(?:[-*+]|\d+[.)])\s*$/.test(l));
  const headLevel = (l) => { const m = /^\s*(#{1,6})\s+\S/.exec(l); return m ? m[1].length : 0; };
  for (let pass = 0; pass < 6; pass++) {
    const out = [];
    let dropped = false;
    for (let i = 0; i < lines.length; i++) {
      const lvl = headLevel(lines[i]);
      if (!lvl) { out.push(lines[i]); continue; }
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const nextLvl = j < lines.length ? headLevel(lines[j]) : 0;
      const nothingUnder = j >= lines.length || (nextLvl > 0 && nextLvl <= lvl);
      if (nothingUnder) { dropped = true; continue; }
      out.push(lines[i]);
    }
    lines = out;
    if (!dropped) break;
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\s+/, '').replace(/\s+$/, '');
}

/* ── Notes ─────────────────────────────────────────────────────────────────── */

const WHERE_WORDS = Object.freeze({
  title: 'the title',
  'first 100 words': 'the first paragraph',
  'a subheading': 'a subheading',
  'meta description': 'the search description',
});

/** "the title, the first paragraph and a subheading". PURE. */
const joinWords = (list) => (list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

/**
 * One keyword_placement flag as a note that says what to look at and why (Codex r10: "The keyword X is not in: a subheading."
 * named neither a fix nor a reason). Anything else a flag carries is its own detail, unchanged. PURE.
 */
export function keywordNoteWords(detail) {
  const m = /^The keyword "(.+)" is not in: (.+?)\.?$/.exec(String(detail || '').trim());
  if (!m) return String(detail || '').trim();
  const where = m[2].split(/,\s*/).map((w) => WHERE_WORDS[w.trim()] || w.trim()).filter(Boolean);
  const phrase = where.length ? joinWords(where) : 'the post';
  return `The search phrase "${m[1]}" is missing from ${phrase}. Search engines and readers use it to see what the post is about, so work it in where it reads naturally, or leave it if you would rather not.`;
}

const QUALITY_ADVICE = Object.freeze({
  too_short: (f) => {
    const m = /^(\d+) words?, below the (\d+)-word floor/.exec(String(f.detail || ''));
    return m ? `It is ${m[1]} words, and a post under ${m[2]} gives search engines little to rank. Add a paragraph, or approve it as it is if short suits.` : 'It is shorter than a blog post should be. Add a paragraph, or approve it as it is if short suits.';
  },
  auto_fail_phrase: (f) => {
    const m = /"([^"]+)"/.exec(String(f.detail || ''));
    return `It uses ${m ? `the stock phrase "${m[1]}"` : 'a stock phrase'}, which reads like every other AI post. Put it in your own words.`;
  },
  excess_exclamation: () => 'It has more than one exclamation point, which is not how you sound. Take most of them out.',
  unsourced_claim: (f) => {
    const m = /"([^"]+)"/.exec(String(f.detail || ''));
    return `It says "${m ? m[1] : 'a claim'}" with no source, and readers (and Google) trust a claim they can check. Name the source or take the claim out.`;
  },
});

/** The failed-check flags a draft carries (not the keyword note, which is a note and not a hold). PURE. */
export function holdFlagsOf(flags) {
  return (Array.isArray(flags) ? flags : []).filter((f) => f && typeof f === 'object' && f.rule !== 'keyword_placement');
}

/**
 * What a quality check found, one sentence each, after the line "This didn't pass my own quality check" (Codex r10: that line
 * alone named nothing to change). PURE.
 */
export function qualityFlagWords(flags) {
  const seen = new Set();
  const out = [];
  for (const f of holdFlagsOf(flags)) {
    const make = QUALITY_ADVICE[String(f.rule || '')];
    const text = make ? make(f) : (typeof f.detail === 'string' && f.detail.trim() ? `${f.detail.trim().replace(/\.$/, '')}.` : '');
    if (text && !seen.has(text)) { seen.add(text); out.push(text); }
  }
  return out.join(' ');
}

/** The reasons a draft waits that are the job's mode or plan, not a check that failed (not a hold). */
export const MODE_REASONS = Object.freeze(['send_me_first', 'always_asks', 'playbook_review', 'agent_not_bought', 'automatic_needs_business', 'plan_unconfirmed', 'not_automatic_stars']);

/* ── The facts a post relies on ────────────────────────────────────────────── */

const textOf = (v) => (v && typeof v === 'object' ? (v.words ?? v.name ?? v.text ?? '') : v);
const listOf = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => String(textOf(x) ?? '').trim()).filter(Boolean);

/**
 * The business facts an owner needs beside a draft to check it: the offers it may use, what it sells, where it works, and
 * which version of the business details is current. `get` reads one answer ((brief, api) => value). PURE.
 */
export function businessFactsOf(brief, get) {
  if (!brief || typeof get !== 'function') return null;
  const area = get(brief, 'serviceArea');
  const towns = Array.isArray(area) ? listOf(area) : listOf(area?.cities);
  return {
    version: Number(brief.version) || null,
    saved_at: brief.saved_at || null,
    offers: listOf(get(brief, 'offersAllowed')),
    services: listOf(get(brief, 'services')),
    area: towns.length ? towns : listOf(area?.note),
  };
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The allowed offers a draft's words use, as the owner reads it: "Kept: Free spring yard check, one of your allowed offers." PURE. */
export function offersKeptWords(text, offers) {
  const hay = ` ${norm(text)} `;
  const used = listOf(offers).filter((o) => norm(o) && hay.includes(` ${norm(o)} `));
  if (!used.length) return null;
  return `Kept: ${used.join(', ')}, ${used.length === 1 ? 'one of your allowed offers' : 'your allowed offers'}.`;
}

/* ── Season ────────────────────────────────────────────────────────────────── */

const SEASON_OF_MONTH = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'fall', 'fall', 'fall', 'winter'];
const SEASON_WORDS = Object.freeze({
  fall: /\b(?:fall|autumn|september|october|november)\b/gi,
  winter: /\b(?:winter(?:iz\w*)?|december|january|february)\b/gi,
  spring: /\b(?:spring|march|april)\b/gi,
  summer: /\b(?:summer|june|july|august)\b/gi,
});

/** The season of a month (1-12) in the northern hemisphere: December is winter, March spring. null for no month. PURE. */
export function seasonOfMonth(month) {
  const m = Number(month);
  return Number.isInteger(m) && m >= 1 && m <= 12 ? SEASON_OF_MONTH[m - 1] : null;
}

/** The season of a day written "YYYY-MM-DD..." (the business's own clock, as todayWords gives it). null when it has no date. PURE. */
export function seasonOfDay(day) {
  const m = String(day || '').match(/^\d{4}-(\d{2})-\d{2}/);
  return m ? seasonOfMonth(Number(m[1])) : null;
}

/** Counts of the words that name each season (and its months). A "spring yard check" is an offer's name, not a season. PURE. */
export function seasonCounts(text) {
  const t = String(text || '').replace(/\bspring\s+yard\s+check\b/gi, ' ');
  return Object.fromEntries(Object.entries(SEASON_WORDS).map(([k, re]) => [k, (t.match(re) || []).length]));
}

/** The season a text is written for: the one it names most, when it names one clearly (at least 3 times). PURE. */
export function seasonOfText(text) {
  const counts = seasonCounts(text);
  const [top, topN] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return topN >= 3 ? { season: top, counts } : null;
}

/**
 * A draft written for one season sitting on a plan piece for another: "Written for fall; this piece is planned for December.
 * Rewrite or keep." null when they agree, the piece has no date, or the words name no season clearly. The other season has to
 * lead the planned one clearly (half as many again, and two more), so a December piece that looks back at fall is not flagged.
 * `month` is 1-12, the month on the business's own clock. PURE.
 */
export function seasonNoteFor(text, month) {
  const m = Number(month);
  if (!Number.isInteger(m) || m < 1 || m > 12) return null;
  const read = seasonOfText(text);
  if (!read) return null;
  const planned = SEASON_OF_MONTH[m - 1];
  if (read.season === planned) return null;
  const mine = read.counts[planned] || 0;
  const theirs = read.counts[read.season];
  if (theirs < mine * 1.5 || theirs < mine + 2) return null;
  return `Written for ${read.season}; this piece is planned for ${MONTHS[m - 1]}. Rewrite or keep.`;
}

export default { dropEmptyBlocksHtml, dropEmptyBlocksMd, keywordNoteWords, qualityFlagWords, holdFlagsOf, MODE_REASONS, businessFactsOf, offersKeptWords, seasonNoteFor, seasonOfText, seasonCounts, seasonOfMonth, seasonOfDay };
