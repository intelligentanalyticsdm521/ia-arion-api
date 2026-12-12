// routes/arion/voiceLooks.js — the pictures for IDA's voice calibration look rounds (IDA voice phase 2, 10 Dec 2026).
//
// Brandon, 10 Dec 2026, on the drawn looks: "They look very cheap and clip arty. This cannot be what we put into IDA
// or this will be shit." So the look rounds are made by IDA's REAL makers. Since IA's own visual round the same day
// ("I don't really want to get pigeon holed into a style") the look rounds ask two questions: (a) the picture type,
// (b) the design style around the top picture type. The pictures here are question (a)'s:
//   - your work, abstract, person at work: ARION's own background maker
//     (lib/socialPlan/background.js makeBackground): the business's own Media Library photo that fits first, else
//     gpt-image-2 (metered and audited like every social background); never a made-up before-and-after.
//   - your product (software): the business's OWN screenshots from its Media Library only; never generated.
//   - diagram and words only need no picture; every card (both questions) is ARION's real infographic template
//     ia-info-design, drawn in the Portal by the same code the render page runs (src/render/socialRender.ts).
// Made per ROUND and cached in lumen.voice_calibration.pictures_json (LUMEN migration 375): each round's pictures are
// made from THAT round's own words (its subject, season and place), only when the round is opened, so a spring
// headline never shows a winter photo made for another round, and a blog round never borrows a social round's
// picture (click test 10 Dec 2026: pictures were shared across rounds and channels). A picture is kept with a key of
// the words it was made for; new words (a Re-run) mean new pictures.
//
//   GET  /voice-looks/pictures   what is cached for the current words, with the brand kit (logo inline)
//   POST /voice-looks/pictures   { set: "social" | "blog", round: 0-2, looks?: ["A","B","D"] } make what that round
//                                is missing (needs the look words: LUMEN /ida/voice-style/samples visual)
// Mounted under /arion (the business is req.tenant.tenantId).
import { createHash } from 'node:crypto';
import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import { makeBackground as defaultBackground } from '../../lib/socialPlan/background.js';
import { getBrandKit as defaultBrandKit } from '../../lib/brandKitClient.js';
import { withInlineLogo } from '../../lib/render/kitLogo.js';
import { knowledgeFor as defaultKnowledgeFor } from '../../lib/team/knowledge.js';

/** The look rounds (LUMEN calibration.VISUAL_ROUNDS): 3 at most per set. */
export const LOOK_ROUNDS = 3;
/** The two word sets a look round is drawn under. */
export const LOOK_SETS = Object.freeze(['social', 'blog']);

/**
 * The picture types that need a picture, per business type (LUMEN lib/voice/calibration.js PICTURE_TYPES keys; C
 * diagram and E words only need none), and what each picture shows. `own` = the business's own screenshots only;
 * `kind: 'abstract'` = shapes, gradients, light and data forms, never a scene and never a library photo (click test
 * 10 Dec 2026: "Abstract" came out as a realistic winter road under the photo rules).
 */
export const PICTURE_LOOKS = Object.freeze({
  service: Object.freeze({
    A: { name: 'Your work', idea: 'A real photograph of the finished work itself, close and clear, in natural light: ' },
    B: { name: 'Abstract', kind: 'abstract', idea: 'An abstract composition of soft geometric shapes, gradients, light and flowing lines (no scene), whose colours and mood suggest: ' },
    D: { name: 'Person at work', idea: 'A real photograph of a tradesperson or owner doing the work, seen from the side or behind, face not the subject: ' },
  }),
  software: Object.freeze({
    A: { name: 'Your product', own: true, words: 'screenshot screen app dashboard product' },
    B: { name: 'Abstract tech', kind: 'abstract', idea: 'An abstract image of technology: a soft network of glowing points and lines, gradients and data forms on a dark ground (no screens, no scene), whose mood suggests: ' },
    D: { name: 'Person at work', idea: 'A real photograph of a person at a desk working on a laptop in a calm office, seen from the side, screen not readable: ' },
  }),
});
/** The cache's shape version: 3 = per round, per word set, keyed by the words (v 2's shared pictures are not reused). */
export const PICTURES_VERSION = 3;

const clip = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
/** The words of one look round, or null. PURE. */
export function wordsOf(visual, set, round) {
  const list = Array.isArray(visual?.[set]) ? visual[set] : [];
  return list[round] || null;
}
/** What the round's words say on the card. PURE. */
export function saidOf(w, set) {
  return set === 'blog' ? clip(w?.headline, 140) : clip(`${w?.l1 || ''} ${w?.l2 || ''}`, 160);
}
/** The key of the words a picture is made for: new words, new pictures. PURE. */
export function wordsKey(w) {
  const pick = { s: w?.subject || '', p: w?.picture || '', a: w?.l1 || '', b: w?.l2 || '', h: w?.headline || '' };
  return createHash('sha1').update(JSON.stringify(pick)).digest('hex').slice(0, 12);
}

/**
 * What each picture of ONE round shows, from that round's own words (its picture idea, else its subject) and its
 * headline, so the season, place and subject match. PURE.
 * @returns {Array<{ look, set, round, key, own, kind, name, idea, match }>} `match` = the words a library photo must
 *   share (the subject only, never the look's style words, which matched any photo tagged "work" or "light").
 */
export function pictureIdeas(type, visual, { set = 'social', round = 0, looks = null } = {}) {
  const defs = PICTURE_LOOKS[type] || PICTURE_LOOKS.service;
  const w = wordsOf(visual, set, round);
  if (!w) return [];
  const about = clip(w.picture || w.subject || saidOf(w, set), 300);
  const said = saidOf(w, set);
  const key = wordsKey(w);
  const fit = said ? ` It goes under the words "${said}": match their subject, season, weather and place exactly.` : '';
  const out = [];
  for (const [look, def] of Object.entries(defs)) {
    if (Array.isArray(looks) && !looks.includes(look)) continue;
    const kind = def.kind || 'photo';
    const idea = def.own ? def.words
      : kind === 'abstract' ? `${def.idea}${clip(w.subject || about, 120)}.${said ? ` The colours follow the words "${said}" and their season.` : ''}`
        : `${def.idea}${about}${fit}`;
    out.push({ look, set, round, key, own: !!def.own, kind, name: def.name, idea: idea.trim(), match: def.own ? def.words : `${about} ${clip(w.subject, 60)}` });
  }
  return out;
}

/** The pictures kept for the words as they are now (a picture made for older words is dropped). PURE. */
export function currentPictures(pictures, type, visual) {
  if (!pictures || pictures.v !== PICTURES_VERSION || pictures.businessType !== type) return null;
  const fits = (m) => { const w = wordsOf(visual, m.set, m.round); return !!w && wordsKey(w) === m.key; };
  return { ...pictures, made: (pictures.made || []).filter(fits), missing: (pictures.missing || []).filter(fits) };
}

const parse = (v) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };

async function readRow(pool, tenantId) {
  const r = await pool.request().input('t', sql.NVarChar(100), String(tenantId).toLowerCase())
    .query('SELECT state_json, samples_json, pictures_json FROM lumen.voice_calibration WHERE tenant_id = @t');
  const row = r.recordset?.[0];
  if (!row) return null;
  return { state: parse(row.state_json), samples: parse(row.samples_json) || {}, pictures: parse(row.pictures_json) };
}

async function writePictures(pool, tenantId, pictures, calls) {
  await pool.request()
    .input('t', sql.NVarChar(100), String(tenantId).toLowerCase())
    .input('p', sql.NVarChar(sql.MAX), JSON.stringify(pictures))
    .input('n', sql.Int, calls)
    .query('UPDATE lumen.voice_calibration SET pictures_json = @p, paid_calls = paid_calls + @n, updated_at = SYSDATETIMEOFFSET() WHERE tenant_id = @t');
}

/** Smaller for the ranking cards (720 wide, JPEG): the cards are a few hundred pixels across. */
async function shrink(buffer) {
  const mod = await import('sharp');
  const sharp = mod.default || mod;
  return sharp(Buffer.from(buffer), { failOn: 'none' }).resize({ width: 720, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
}

export const MISSING_WORDS = Object.freeze({
  own: 'This look uses your own screenshots. Add some to your Media Library (Brand kit) and IDA uses them here.',
  refused: 'Your plan says no AI pictures and none of your own photos fits, so this look shows your brand colour.',
  failed: "This picture couldn't be made just now. Try again in a minute.",
});

export function makeVoiceLooksRouter({ getPool = getServicesPool, deps = {} } = {}) {
  const router = Router();
  const inflight = new Map();

  const kitOf = async (tenantId) => {
    const raw = await (deps.getBrandKit || defaultBrandKit)(tenantId).catch(() => null);
    return (deps.inlineLogo || withInlineLogo)(raw).catch(() => raw);
  };
  const view = (pictures, kit) => ({ data: { pictures: pictures || null, kit: kit || null, rounds: LOOK_ROUNDS } });
  const typeOf = (row) => (row?.state?.businessType === 'software' ? 'software' : 'service');

  router.get('/voice-looks/pictures', async (req, res) => {
    try {
      const tenantId = req.tenant.tenantId;
      const row = await (deps.readRow || readRow)(await getPool(), tenantId);
      return res.json(view(currentPictures(row?.pictures || null, typeOf(row), row?.samples?.visual), await kitOf(tenantId)));
    } catch (err) {
      console.error('[voice-looks GET]', err?.message);
      return res.status(500).json({ error: { code: 'voice_looks_read_failed', message: 'The look pictures could not be read just now. Try again.' } });
    }
  });

  router.post('/voice-looks/pictures', async (req, res) => {
    const tenantId = req.tenant.tenantId;
    const body = req.body || {};
    const set = body.set == null ? 'social' : String(body.set);
    const round = body.round == null ? 0 : Number(body.round);
    if (!LOOK_SETS.includes(set) || !Number.isInteger(round) || round < 0 || round >= LOOK_ROUNDS) {
      return res.status(400).json({ error: { code: 'round_unknown', message: 'That look round is not on this step.' } });
    }
    const looks = Array.isArray(body.looks) ? body.looks.map(String).filter((k) => /^[A-E]$/.test(k)) : null;
    const key = String(tenantId).toLowerCase();
    // One at a time per business, in arrival order (Gate E 12 Dec 2026: with three waiting, two ran together and both
    // paid): each request waits for the one before it and is the next one's wait.
    const prev = inflight.get(key) || Promise.resolve();
    let release;
    const mine = new Promise((r) => { release = r; });
    const tail = prev.then(() => mine, () => mine);
    inflight.set(key, tail);
    await prev.catch(() => {});
    try {
      const pool = await getPool();
      const row = await (deps.readRow || readRow)(pool, tenantId);
      if (!row || !row.state?.interview) return res.status(409).json({ error: { code: 'interview_first', message: 'Answer the brand and voice questions first.' } });
      const visual = row.samples?.visual;
      if (!visual || !wordsOf(visual, set, round)) return res.status(409).json({ error: { code: 'words_first', message: 'The words for the looks are written first. Open Social look again.' } });
      const type = typeOf(row);
      const kit = await kitOf(tenantId);
      const have = currentPictures(row.pictures, type, visual) || { v: PICTURES_VERSION, businessType: type, made: [], missing: [], calls: (row.pictures && row.pictures.calls) || 0 };
      const slot = (a, b) => a.look === b.look && a.set === b.set && a.round === b.round;
      const wanted = pictureIdeas(type, visual, { set, round, looks });
      const todo = wanted.filter((w) => !have.made.some((m) => slot(m, w) && m.key === w.key));
      if (!todo.length) return res.json(view(have, kit));
      let knowledge = { ok: false };
      try { knowledge = await (deps.knowledgeFor || defaultKnowledgeFor)(tenantId, 'arion.social'); } catch { /* no playbook: no refusal */ }
      const playbookMd = knowledge?.ok ? knowledge.playbookMd || '' : '';
      const business = String(kit?.businessName || '').slice(0, 80);
      const made = have.made.filter((m) => !todo.some((w) => slot(m, w)));
      const missing = (have.missing || []).filter((m) => !todo.some((w) => slot(m, w)));
      // One library photo is never two rounds' picture (a photo fits one topic).
      const used = () => new Set(made.map((m) => m.assetId).filter(Boolean).map(String));
      let calls = 0;
      const picture = async (w, bg) => ({ look: w.look, set: w.set, round: w.round, key: w.key, by: bg.by, ...(bg.assetId ? { assetId: String(bg.assetId) } : {}), data: `data:image/jpeg;base64,${(await (deps.shrink || shrink)(bg.buffer)).toString('base64')}` });
      for (const w of todo) {
        if (w.own) {
          // The business's own screenshots only: never generated (the maker's library step, its generator switched off).
          const bg = await (deps.makeBackground || defaultBackground)({
            pool, tenantId, outputId: 'voice-calibration', idea: w.idea, match: w.match, exclude: used(), title: '', playbookMd, business, colours: kit?.colours || null,
            deps: { ...(deps.backgroundDeps || {}), meter: async () => ({ ok: false, error: { code: 'own_screens_only', message: 'never generated' } }) },
          }).catch(() => null);
          if (bg?.ok && bg.by === 'library' && bg.buffer) { made.push(await picture(w, bg)); continue; }
          missing.push({ look: w.look, set: w.set, round: w.round, key: w.key, why: MISSING_WORDS.own });
          continue;
        }
        const bg = await (deps.makeBackground || defaultBackground)({
          pool, tenantId, outputId: 'voice-calibration', idea: w.idea, kind: w.kind, match: w.match, exclude: used(), title: '', playbookMd, business, colours: kit?.colours || null, deps: deps.backgroundDeps || {},
        }).catch((err) => ({ ok: false, words: err?.message }));
        if (bg?.ok && bg.buffer) {
          if (bg.by === 'ai') calls += 1;
          made.push(await picture(w, bg));
        } else {
          missing.push({ look: w.look, set: w.set, round: w.round, key: w.key, why: /no AI pictures/i.test(String(bg?.words || '')) ? MISSING_WORDS.refused : MISSING_WORDS.failed });
        }
      }
      // A picture that could not be made this time is tried again next time (only `made` counts as done).
      const pictures = { v: PICTURES_VERSION, businessType: type, made, missing, calls: (have.calls || 0) + calls };
      await (deps.writePictures || writePictures)(pool, tenantId, pictures, calls);
      return res.json(view(pictures, kit));
    } catch (err) {
      console.error('[voice-looks POST]', err?.message);
      return res.status(502).json({ error: { code: 'voice_looks_failed', message: 'The look pictures could not be made just now. Try again in a minute.' } });
    } finally {
      release();
      if (inflight.get(key) === tail) inflight.delete(key);
    }
  });

  return router;
}

export default makeVoiceLooksRouter();
