// routes/arion/canvasReels.js - the monthly reel allowance for reels an owner makes himself
// in Canvas Studio (Brandon's decision 1, 20 Nov 2026; lib/render/reelAllowance.js).
//
//   GET  /arion/canvas-reels/allowance          { used, limit, left, allowed, words }
//                                               limit null = unlimited (no number is set yet)
//   POST /arion/canvas-reels/made { seconds? }  count one reel; 409 with a plain sentence (and
//                                               nothing counted) when the month's allowance is used up
//
// Canvas Studio asks before it makes the MP4. An IDA-made reel never comes here: it is one
// IDA job on the business's AI usage. Mounted under /arion (the business is req.tenant.tenantId).

import { Router } from 'express';
import { getServicesPool } from '../../db/servicesPool.js';
import { allowance, countReel, planKeyOf } from '../../lib/render/reelAllowance.js';

const WORDS = Object.freeze({ server: 'Something went wrong on our side. Nothing was counted. Try again in a minute.' });
const fail = (res, status, code, message, extra = {}) => res.status(status).json({ error: { code, message, status }, ...extra });

export function makeCanvasReelsRouter({ getPool = getServicesPool, deps = {} } = {}) {
  const router = Router();

  const planOf = async (tenantId) => {
    try {
      const ent = await (deps.getEntitlements || (await import('../../lib/entitlements.js')).getEntitlements)(tenantId);
      return planKeyOf(ent);
    } catch { return null; }
  };

  router.get('/canvas-reels/allowance', async (req, res) => {
    try {
      const tenantId = req.tenant.tenantId;
      const out = await (deps.allowance || allowance)(await getPool(), { tenantId, planKey: await planOf(tenantId), env: deps.env || process.env });
      return res.json(out);
    } catch (err) {
      console.warn(`[canvas-reels] allowance: ${err?.message}`);
      return fail(res, 500, 'SERVER', WORDS.server);
    }
  });

  router.post('/canvas-reels/made', async (req, res) => {
    try {
      const tenantId = req.tenant.tenantId;
      const out = await (deps.countReel || countReel)(await getPool(), {
        tenantId, userId: req.user?.userId || req.user?.id || null, seconds: req.body?.seconds ?? null,
        planKey: await planOf(tenantId), env: deps.env || process.env,
      });
      if (!out.ok) return fail(res, 409, 'REEL_ALLOWANCE_USED', out.words, { used: out.used, limit: out.limit, left: 0 });
      return res.json(out);
    } catch (err) {
      console.warn(`[canvas-reels] made: ${err?.message}`);
      return fail(res, 500, 'SERVER', WORDS.server);
    }
  });

  return router;
}

export default makeCanvasReelsRouter();
