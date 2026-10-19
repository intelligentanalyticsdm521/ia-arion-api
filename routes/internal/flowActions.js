// routes/internal/flowActions.js — the door platform-api's flow engine uses for
// ARION's steps (flow engine phase 3).
//
//   POST /internal/flow-actions/run-role          (platform agents phase B)
//   POST /internal/flow-actions/ask-web-writer    (the same role run, older name)
//   POST /internal/flow-actions/ask-review-replies (the same role run, older name)
//   POST /internal/flow-actions/publish-post
//   POST /internal/flow-actions/send-inquiry-to-spark
//   POST /internal/flow-actions/read-form-field
//   POST /internal/flow-actions/read-review-stars
//   POST /internal/flow-actions/read-record       a start's record fields (the Power
//                                                 Automate model, phase 2, 19 Oct 2026)
//   GET  /internal/flow-actions/content           ARION's latest posts, read only
//                                                 (lib/contentList.js): how the
//                                                 platform's other services read
//                                                 ARION's posts (LUMEN's ARGUS
//                                                 Research), behind the same token
//
// Body and answer: lib/flowActions.js. Mounted in index.js before /internal.
//
// THE TOKEN. platform-api sends x-internal-token = PLATFORM_INTERNAL_TOKEN
// (lib/flows/actions.js there) to every product's flow routes, so this door
// checks that value (lib/platformEnv.js platformInternalToken), not arion's
// own ARION_INGEST_KEY (which the arion-func timers send to /internal/*).
// Unset: 503, every call refused (an absence-based guard must fail closed).
// Wrong or missing: 401. Compared in constant time.
import express from 'express';
import crypto from 'node:crypto';
import { getServicesPool } from '../../db/servicesPool.js';
import { platformInternalToken } from '../../lib/platformEnv.js';
import { makeFlowActionHandlers, WORDS } from '../../lib/flowActions.js';
import { contentList } from '../../lib/contentList.js';

function sameSecret(given, expected) {
  const a = Buffer.from(String(given || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

/** The guard: PLATFORM_INTERNAL_TOKEN, fail closed. */
export function flowActionGuard(env = process.env) {
  return (req, res, next) => {
    const expected = platformInternalToken(env);
    if (!expected) {
      return res.status(503).json({ ok: false, error: 'not_configured', message: 'PLATFORM_INTERNAL_TOKEN is not set on arion-api, so flow steps are refused until it is.', retry: true });
    }
    if (!sameSecret(req.headers['x-internal-token'], expected)) {
      return res.status(401).json({ ok: false, error: 'unauthorized', message: 'This door needs the platform internal token.', retry: false });
    }
    next();
  };
}

/**
 * @param {object} [deps]  { env, getPool, ...lib/flowActions.js handler deps }
 */
export function makeFlowActionsRouter(deps = {}) {
  const env = deps.env || process.env;
  const router = express.Router();
  const handlers = makeFlowActionHandlers({ getPool: getServicesPool, ...deps, env });
  router.use(flowActionGuard(env));
  router.get('/content', async (req, res) => {
    try {
      const out = await contentList({ getPool: deps.getPool || getServicesPool, query: req.query || {} });
      res.status(out.status).json(out.body);
    } catch (err) {
      console.error('[flow-actions content]', err);
      res.status(500).json({ ok: false, error: 'read_failed', message: "ARION's posts could not be read just now.", retry: true });
    }
  });
  for (const [name, handler] of Object.entries(handlers)) {
    router.post(`/${name}`, async (req, res) => {
      try {
        const out = await handler(req.body || {});
        res.status(out.status).json(out.body);
      } catch (err) {
        console.error(`[flow-actions ${name}]`, err);
        res.status(500).json({ ok: false, error: 'action_failed', message: WORDS.crashed, retry: true });
      }
    });
  }
  return router;
}

export default makeFlowActionsRouter();
