// routes/publicForms.js — what a website's own pages call without a site
// token: the robot check's challenge, a fresh signed time stamp, and the form
// post of a STATIC site (SCOPE_ARION_REDESIGN step 5, piece 4: "Forms on static
// sites post to our API").
//
//   GET  /public/forms/challenge?scope=          an ALTCHA challenge (no key set: 204)
//   GET  /public/forms/site/:siteId/stamp        { stamp } signed for that site (cached pages)
//   POST /public/forms/site/:siteId              the form post (urlencoded, multipart or JSON)
//
// THE CHECKS ARE NOT DUPLICATED HERE. A static form's post is handed to the
// same POST /forms/submit the IA plugin uses (routes/submit.js: the spam
// verdict of lib/formSpamGuard.js, the shared rules, the trap, the stamp, the
// robot check, the rates, the content, the owner's marks; then SPARK, the
// inbox, flows), with the site's own token attached server side, the way the
// plugin attaches it. This file only translates the browser's form into that
// request and the answer back into a page or JSON.
//
// Mounted in index.js BEFORE the Portal's CORS rule: a website on any domain
// may call these, and nothing here reads or writes anything of a business
// beyond the one site the address names.

import express, { Router } from 'express';
import sql from 'mssql';
import { issueChallenge } from '../lib/formRobotCheck.js';
import { signStamp, TRAP_FIELDS, STAMP_FIELD, ALTCHA_FIELD, ALTCHA_SHOWN_FIELD } from '../lib/formSpamRules.mjs';

/** Test seam: production never changes these. */
export const publicFormDeps = {
  getPool: async () => (await import('../db/servicesPool.js')).getServicesPool(),
  submit: async (req, res, next) => (await import('./submit.js')).default(req, res, next),
  issueChallenge,
  now: () => Date.now(),
};

const SITE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function openCors(req, res, next) {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Accept');
  res.set('Vary', 'Origin');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
}

/** Multipart text fields (a FormData post); files are ignored. */
export function parseMultipart(raw, contentType) {
  const fields = {};
  const boundary = /boundary=("?)([^";]+)\1/.exec(String(contentType || ''))?.[2];
  if (!boundary) return fields;
  for (const part of raw.split(`--${boundary}`)) {
    const head = part.indexOf('\r\n\r\n');
    if (head < 0) continue;
    const headers = part.slice(0, head);
    if (/filename="/i.test(headers)) continue;
    const name = /name="([^"]+)"/i.exec(headers)?.[1];
    if (!name) continue;
    fields[name] = part.slice(head + 4).replace(/\r\n$/, '');
  }
  return fields;
}

function multipart(req, res, next) {
  if (!/multipart\/form-data/i.test(String(req.headers['content-type'] || ''))) return next();
  let size = 0;
  const chunks = [];
  req.on('data', (c) => { size += c.length; if (size > 200_000) { req.destroy(); } else chunks.push(c); });
  req.on('end', () => { req.body = parseMultipart(Buffer.concat(chunks).toString('utf8'), req.headers['content-type']); next(); });
  req.on('error', next);
}

/**
 * The browser's form, as POST /forms/submit takes it: our underscore fields
 * (_form, _page, _purpose, _hp, _t) become the form id, the trap and nothing
 * else; the guard fields ride as they are; every other field is an answer.
 */
export function toSubmission(siteId, body = {}) {
  const fields = {};
  const guard = {};
  for (const [k, v] of Object.entries(body || {})) {
    const val = Array.isArray(v) ? v.join(', ') : String(v ?? '');
    if (k === '_hp') guard[TRAP_FIELDS[0]] = val;
    else if ([...TRAP_FIELDS, STAMP_FIELD, ALTCHA_FIELD, ALTCHA_SHOWN_FIELD, 'cf-turnstile-response', 'ia_turnstile'].includes(k)) guard[k] = val;
    else if (!k.startsWith('_')) fields[k.slice(0, 100)] = val.slice(0, 5000);
  }
  const formId = String(body._form || 'website-form').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 100) || 'website-form';
  const purpose = String(body._purpose || '').toLowerCase();
  return {
    site_id: siteId,
    form_id: formId,
    form_type: ['contact', 'quote', 'newsletter', 'booking'].includes(purpose) ? purpose : undefined,
    fields,
    ...guard,
  };
}

/** Where a plain (no-script) post goes back to: a path on the website itself, never elsewhere. */
export function backTo(page) {
  const p = String(page || '/');
  return /^\/[A-Za-z0-9._~\-/]*$/.test(p) && !p.startsWith('//') ? p : '/';
}

async function siteRow(siteId) {
  const pool = await publicFormDeps.getPool();
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query('SELECT site_id, tenant_id, domain, site_token_raw FROM arion.site WHERE site_id = @siteId');
  return r.recordset[0] || null;
}

function sitePage(res, status, title, line, back) {
  res.status(status).type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;max-width:560px;margin:48px auto;padding:0 16px"><h1 style="font-size:22px">${title}</h1><p>${line}</p>${back ? `<p><a href="${back}">Back to the website</a></p>` : ''}</body></html>`);
}

const router = Router();
router.use(openCors);

router.get('/challenge', async (req, res) => {
  try {
    const ch = await publicFormDeps.issueChallenge({ nowMs: publicFormDeps.now(), scope: req.query.scope ? String(req.query.scope) : null });
    res.set('Cache-Control', 'no-store');
    if (!ch) return res.sendStatus(204);
    res.json(ch);
  } catch (e) {
    console.error('[public/forms/challenge]', e);
    res.status(500).json({ error: 'challenge_failed' });
  }
});

router.get('/site/:siteId/stamp', async (req, res) => {
  if (!SITE_ID_RE.test(req.params.siteId)) return res.status(404).json({ error: 'not_found' });
  try {
    const site = await siteRow(req.params.siteId);
    res.set('Cache-Control', 'no-store');
    if (!site) return res.status(404).json({ error: 'not_found' });
    // No token on the site: no stamp, and the form is simply not judged on one.
    if (!site.site_token_raw) return res.json({ stamp: '' });
    res.json({ stamp: signStamp(site.site_token_raw, String(site.site_id).toLowerCase(), Math.floor(publicFormDeps.now() / 1000)) });
  } catch (e) {
    console.error('[public/forms/stamp]', e);
    res.status(500).json({ error: 'stamp_failed' });
  }
});

router.post('/site/:siteId', express.urlencoded({ extended: false, limit: '200kb' }), express.json({ limit: '200kb' }), multipart, async (req, res, next) => {
  const wantsJson = /json/i.test(String(req.headers.accept || ''));
  const back = backTo(req.body?._page);
  if (!SITE_ID_RE.test(req.params.siteId)) return wantsJson ? res.status(404).json({ error: 'not_found' }) : sitePage(res, 404, 'Not found', 'This form is not connected to a website we know.', null);
  let site;
  try { site = await siteRow(req.params.siteId); } catch (e) { return next(e); }
  if (!site || !site.site_token_raw) {
    return wantsJson ? res.status(404).json({ error: 'not_found' }) : sitePage(res, 404, 'Not found', 'This form is not connected to a website we know.', null);
  }

  // A form on the STAGING copy of the website (the publish marks it, transforms.js
  // forStaging) works, but nothing is kept or sent: staging is for trying things,
  // and its messages must not land in the inbox or the spam counts as real ones.
  // The mark can only stop a message being kept, never send one anywhere.
  if (String(req.body?.ia_env || '') === 'staging') {
    if (wantsJson) return res.json({ ok: true, staging: true });
    return res.redirect(303, `${back}${back.includes('?') ? '&' : '?'}sent=1&staging=1`);
  }

  // Hand the post to POST /forms/submit with the site's own token, as the plugin does. The mark (a property set
  // here, never a header a browser could send) says it came from a static site's own form, which has no form
  // plugin to email the owner (lib/formOwnerNotice.js, gap G6).
  req.staticSiteForm = { page: back };
  req.body = toSubmission(String(site.site_id), req.body);
  req.headers['x-arion-site-token'] = site.site_token_raw;
  req.headers['x-site-id'] = String(site.site_id);
  delete req.headers.authorization;
  req.url = '/forms/submit';
  const json = res.json.bind(res);
  res.json = (body) => {
    if (wantsJson) {
      // The website's script needs to know it went; a robot is never told which check.
      const ok = res.statusCode < 400;
      return json(ok ? { ok: true } : { ok: false, error: res.statusCode === 429 ? 'too_many' : 'not_sent' });
    }
    if (res.statusCode < 400) { res.redirect(303, `${back}${back.includes('?') ? '&' : '?'}sent=1`); return res; }
    sitePage(res, res.statusCode, 'That did not send', 'Please try again in a moment, or call us.', back);
    return res;
  };
  return publicFormDeps.submit(req, res, next);
});

export default router;
