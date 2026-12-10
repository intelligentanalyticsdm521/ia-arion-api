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
// Made ONCE per business and cached in lumen.voice_calibration.pictures_json (LUMEN migration 375): two pictures for
// each picture type (rounds 1 and 3, round 2), so a calibration costs a few image calls, not dozens.
//
//   GET  /voice-looks/pictures   what is cached, with the brand kit (logo inline) the templates draw with
//   POST /voice-looks/pictures   make what is missing (needs the look words: LUMEN /ida/voice-style/samples visual)
// Mounted under /arion (the business is req.tenant.tenantId).
import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import { makeBackground as defaultBackground } from '../../lib/socialPlan/background.js';
import { getBrandKit as defaultBrandKit } from '../../lib/brandKitClient.js';
import { withInlineLogo } from '../../lib/render/kitLogo.js';
import { knowledgeFor as defaultKnowledgeFor } from '../../lib/team/knowledge.js';

/** Pictures per picture type: one for rounds 1 and 3, one for round 2 (3 rounds at most, often 2). */
export const PICTURES_PER_LOOK = 2;

/**
 * The picture types that need a picture, per business type (LUMEN lib/voice/calibration.js PICTURE_TYPES keys; C
 * diagram and E words only need none), and what each picture shows. `own` = the business's own screenshots only.
 */
export const PICTURE_LOOKS = Object.freeze({
  service: Object.freeze({
    A: { name: 'Your work', idea: 'A real photograph of the finished work itself, close and clear, in natural light: ' },
    B: { name: 'Abstract', idea: 'A calm abstract image, soft shapes and light in muted colours, no people, no text, suggesting: ' },
    D: { name: 'Person at work', idea: 'A real photograph of a tradesperson or owner doing the work, seen from the side or behind, face not the subject: ' },
  }),
  software: Object.freeze({
    A: { name: 'Your product', own: true, words: 'screenshot screen app dashboard product' },
    B: { name: 'Abstract tech', idea: 'A calm abstract image of technology, like a soft neural network of light points and lines on a dark background, no screens, no people, about: ' },
    D: { name: 'Person at work', idea: 'A real photograph of a person at a desk working on a laptop in a calm office, seen from the side, screen not readable: ' },
  }),
});
/** The cache's shape version: 2 = the picture types (the first look set's pictures are not reused). */
export const PICTURES_VERSION = 2;

/** What each picture is of, from the round's words (LUMEN's picture idea, else the subject). PURE. */
export function pictureIdeas(type, visual) {
  const set = PICTURE_LOOKS[type] || PICTURE_LOOKS.service;
  const rounds = Array.isArray(visual?.social) ? visual.social : [];
  const out = [];
  for (const [look, def] of Object.entries(set)) {
    for (let v = 0; v < PICTURES_PER_LOOK; v += 1) {
      const w = rounds[v] || rounds[0] || {};
      const about = String(w.picture || w.subject || w.l1 || '').trim().slice(0, 300);
      out.push({ look, variant: v, own: !!def.own, idea: def.own ? def.words : `${def.idea}${about}`.trim(), name: def.name });
    }
  }
  return out;
}

/** The round's picture for a look: rounds 1, 3, 5 use the first, rounds 2, 4 the second. PURE. */
export function variantOfRound(round) {
  return Number(round) % PICTURES_PER_LOOK;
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
  const view = (pictures, kit) => ({ data: { pictures: pictures || null, kit: kit || null, perLook: PICTURES_PER_LOOK } });

  router.get('/voice-looks/pictures', async (req, res) => {
    try {
      const tenantId = req.tenant.tenantId;
      const row = await (deps.readRow || readRow)(await getPool(), tenantId);
      return res.json(view(row?.pictures || null, await kitOf(tenantId)));
    } catch (err) {
      console.error('[voice-looks GET]', err?.message);
      return res.status(500).json({ error: { code: 'voice_looks_read_failed', message: 'The look pictures could not be read just now. Try again.' } });
    }
  });

  router.post('/voice-looks/pictures', async (req, res) => {
    const tenantId = req.tenant.tenantId;
    const key = String(tenantId).toLowerCase();
    if (inflight.has(key)) { try { await inflight.get(key); } catch { /* the first caller reports it */ } }
    let release;
    inflight.set(key, new Promise((r) => { release = r; }));
    try {
      const pool = await getPool();
      const row = await (deps.readRow || readRow)(pool, tenantId);
      if (!row || !row.state?.interview) return res.status(409).json({ error: { code: 'interview_first', message: 'Answer the brand and voice questions first.' } });
      if (!row.samples?.visual) return res.status(409).json({ error: { code: 'words_first', message: 'The words for the looks are written first. Open Social look again.' } });
      const type = row.state.businessType === 'software' ? 'software' : 'service';
      const kit = await kitOf(tenantId);
      const have = row.pictures && row.pictures.businessType === type && row.pictures.v === PICTURES_VERSION ? row.pictures : { v: PICTURES_VERSION, businessType: type, made: [], missing: [], calls: (row.pictures && row.pictures.calls) || 0 };
      const wanted = pictureIdeas(type, row.samples.visual);
      const todo = wanted.filter((w) => !have.made.some((m) => m.look === w.look && m.variant === w.variant));
      if (!todo.length) return res.json(view(have, kit));
      let knowledge = { ok: false };
      try { knowledge = await (deps.knowledgeFor || defaultKnowledgeFor)(tenantId, 'arion.social'); } catch { /* no playbook: no refusal */ }
      const playbookMd = knowledge?.ok ? knowledge.playbookMd || '' : '';
      const business = String(kit?.businessName || '').slice(0, 80);
      const made = [...have.made];
      const missing = [];
      let calls = 0;
      for (const w of todo) {
        if (w.own) {
          // The business's own screenshots only: never generated (the maker's library step, its generator switched off).
          const bg = await (deps.makeBackground || defaultBackground)({
            pool, tenantId, outputId: 'voice-calibration', idea: w.idea, title: '', playbookMd, business, colours: kit?.colours || null,
            deps: { ...(deps.backgroundDeps || {}), meter: async () => ({ ok: false, error: { code: 'own_screens_only', message: 'never generated' } }) },
          }).catch(() => null);
          if (bg?.ok && bg.by === 'library' && bg.buffer && !made.some((m) => m.look === w.look && m.assetId === bg.assetId)) {
            made.push({ look: w.look, variant: w.variant, by: 'library', assetId: bg.assetId || null, data: `data:image/jpeg;base64,${(await (deps.shrink || shrink)(bg.buffer)).toString('base64')}` });
            continue;
          }
          if (!missing.some((m) => m.look === w.look)) missing.push({ look: w.look, why: MISSING_WORDS.own });
          continue;
        }
        const bg = await (deps.makeBackground || defaultBackground)({
          pool, tenantId, outputId: 'voice-calibration', idea: w.idea, title: '', playbookMd, business, colours: kit?.colours || null, deps: deps.backgroundDeps || {},
        }).catch((err) => ({ ok: false, words: err?.message }));
        if (bg?.ok && bg.buffer) {
          if (bg.by === 'ai') calls += 1;
          made.push({ look: w.look, variant: w.variant, by: bg.by, ...(bg.assetId ? { assetId: bg.assetId } : {}), data: `data:image/jpeg;base64,${(await (deps.shrink || shrink)(bg.buffer)).toString('base64')}` });
        } else if (!missing.some((m) => m.look === w.look)) {
          missing.push({ look: w.look, why: /no AI pictures/i.test(String(bg?.words || '')) ? MISSING_WORDS.refused : MISSING_WORDS.failed });
        }
      }
      // A look that could not be made this time is tried again next time (only `made` is kept as done).
      const pictures = { v: PICTURES_VERSION, businessType: type, made, missing, calls: (have.calls || 0) + calls };
      await (deps.writePictures || writePictures)(pool, tenantId, pictures, calls);
      return res.json(view(pictures, kit));
    } catch (err) {
      console.error('[voice-looks POST]', err?.message);
      return res.status(502).json({ error: { code: 'voice_looks_failed', message: 'The look pictures could not be made just now. Try again in a minute.' } });
    } finally {
      inflight.delete(key);
      release();
    }
  });

  return router;
}

export default makeVoiceLooksRouter();
