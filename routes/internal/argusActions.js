// routes/internal/argusActions.js - ARGUS does it: ARION's product service door
// (SCOPE_ARGUS_DOES_IT_2026-11-06 "Product service door for ARGUS"; HH5
// SCOPE_WEBSITE_CHANGES_BY_ARGUS_2026-11-10). The same request, token and
// answer as OLIVER's routes/internalArgusActions.js:
//
//   POST /internal/argus/actions/:name
//   header x-internal-token: <PLATFORM_INTERNAL_TOKEN>
//   body   { tenantId, actor: { ownerUserId, ownerEmail, allowedBy, actionId },
//            idempotencyKey, input }
//   answer { ok, summary, links: [{ label, href }], undo: { kind, data, until } | null, data }
//          a refusal: { ok: false, error, summary, links: [], undo: null, data }
//          with the HTTP status that fits (400, 401, 403, 404, 409, 422, 502, 503)
//
// The actions are lib/websiteBuilder/argusWebsite.js WEBSITE_ACTIONS: they
// PROPOSE website changes and never publish one (Approve is the builder's own
// save). An unknown name is a 404 and nothing is done.
//
// THE RULES, in order, before anything is done:
//   1. the token: PLATFORM_INTERNAL_TOKEN only, constant time (503 not set, 401 wrong)
//   2. the action exists
//   3. the body: a business, the owner's email, and an idempotencyKey for anything that changes
//   4. the website: one of THIS business's sites (tenant_id = @t), never another's
//   5. the plan: ARION owned, and ARGUS_WEBSITE_MIN_TIER for anything that spends
//   6. the key: a repeat answers the stored proposal and asks no model again
// Mounted in index.js before /internal.
import express from 'express';
import crypto from 'node:crypto';
import { platformInternalToken } from '../../lib/platformEnv.js';
import { runWebsiteAction, refuse } from '../../lib/websiteBuilder/argusWebsite.js';
import { runSocialAction } from '../../lib/socialPlan/argusSocial.js';
// The AI hand-off door's blog drafts (16 Nov 2026): website.blog_homes, website.blog_draft (lib/sitePosts/handoffDraft.js).
import { runBlogAction, BLOG_ACTIONS } from '../../lib/sitePosts/handoffDraft.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const argusDoorDeps = { env: process.env, runWebsiteAction, runSocialAction, runBlogAction };
const deps = argusDoorDeps;

/** x-internal-token must be one of PLATFORM_INTERNAL_TOKEN's values (constant time); unset fails closed. */
export function argusTokenGuard(req, res, next) {
  const expected = String(platformInternalToken(deps.env) || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!expected.length) return send(res, refuse(503, 'internal_auth_unconfigured', 'PLATFORM_INTERNAL_TOKEN is not set on ARION.'));
  const provided = Buffer.from(String(req.headers['x-internal-token'] || '').trim());
  const match = provided.length > 0 && expected.some((e) => {
    const b = Buffer.from(e);
    return b.length === provided.length && crypto.timingSafeEqual(provided, b);
  });
  if (!match) return send(res, refuse(401, 'invalid_internal_token', 'The internal token does not match.'));
  return next();
}

/** The body, or the sentence for why it can't be read. PURE (OLIVER's readDoorBody). */
export function readDoorBody(body) {
  const b = body && typeof body === 'object' ? body : {};
  const tenantId = String(b.tenantId || '').trim();
  if (!GUID.test(tenantId)) return { problem: 'Which business? Send tenantId.' };
  const a = b.actor && typeof b.actor === 'object' ? b.actor : {};
  const ownerEmail = String(a.ownerEmail || '').trim();
  if (!/^[^\s@]+@[^\s@]+$/.test(ownerEmail)) return { problem: 'Whose allow is this? Send actor.ownerEmail.' };
  const ownerUserId = GUID.test(String(a.ownerUserId || '')) ? String(a.ownerUserId) : null;
  const key = b.idempotencyKey == null ? '' : String(b.idempotencyKey).trim();
  if (key.length > 200) return { problem: 'The idempotencyKey is too long (200 characters at most).' };
  return {
    tenantId,
    actor: { ownerUserId, ownerEmail, allowedBy: a.allowedBy ? String(a.allowedBy).slice(0, 320) : null, actionId: a.actionId ? String(a.actionId).slice(0, 100) : null },
    key: key || null,
    input: b.input && typeof b.input === 'object' && !Array.isArray(b.input) ? b.input : {},
  };
}

function send(res, out) {
  const { status, ...body } = out;
  return res.status(status || 200).json({
    ok: body.ok === true, ...(body.ok ? {} : { error: body.error }), summary: body.summary,
    links: body.links || [], undo: body.undo ?? null, data: body.data ?? null,
  });
}

export function makeArgusActionsRouter() {
  const router = express.Router();
  router.post('/actions/:name', argusTokenGuard, async (req, res) => {
    const name = String(req.params.name || '');
    const b = readDoorBody(req.body);
    if (b.problem) return send(res, refuse(400, 'bad_request', b.problem));
    try {
      // social.*: IDA runs your social media (lib/socialPlan/argusSocial.js); everything else is the website's.
      if (name.startsWith('social.')) return send(res, await deps.runSocialAction(name, b));
      // website.blog_*: a blog post saved as a DRAFT in Website Studio > Posts (the AI hand-off door, 16 Nov 2026).
      if (Object.prototype.hasOwnProperty.call(BLOG_ACTIONS, name)) return send(res, await deps.runBlogAction(name, b));
      return send(res, await deps.runWebsiteAction(name, b));
    } catch (err) {
      console.error(`[POST /internal/argus/actions/${name}] ${b.tenantId}:`, err?.message || err);
      return send(res, refuse(500, 'action_failed', 'Something went wrong on our side, so this was not finished. Nothing on your website was published.'));
    }
  });
  return router;
}

export default makeArgusActionsRouter();
