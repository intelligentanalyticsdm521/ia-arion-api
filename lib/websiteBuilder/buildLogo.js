/**
 * lib/websiteBuilder/buildLogo.js — setup step B, "Your logo" (Brandon's
 * approved mockup, 6 Nov 2026; "pass, show it locked with the upgrade link"):
 *
 *   Upload my logo            every plan. The file goes into the business's
 *                             Media Library and becomes its logo in the Brand
 *                             kit (core.tenants.logo_url, the field Brand kit's
 *                             own upload sets).
 *   I don't have one:         Media Studio's logo editor inside setup, for a
 *   make one here             plan with Creative Studio (Media, Social and
 *                             Canvas Studio: ARION Pro and up, Brandon 6 Nov
 *                             2026, platform-api migration 120). Its Ask ARGUS
 *                             writes words and makes a picture; "Use this logo"
 *                             keeps it the same way as an upload.
 *   Skip for now              the business name as text.
 *
 * WHICH PLAN ANSWER. The catalog's own, for Media Studio's key
 * (my_brand_assets, Pro and up): platform-api decides it per business
 * (GET /internal/entitlements/:tenantId -> features[key].allowed) and the
 * Portal reads the same entry everywhere else. allowed true opens the editor;
 * false shows it locked with what to buy (features[key].needs, "ARION Pro");
 * no answer (platform-api not reached, the plan still being checked) is
 * UNDECIDED and shows it locked too (Brandon: undecided = locked), so nothing
 * Pro is handed out on a guess and nothing is charged.
 *
 * The files and the words go through LUMEN's internal website-build doors
 * (POST /api/v1/internal/website-build/logo | write | pictures, internal
 * token), the same library, writer and image maker every studio uses.
 */

/** Media Studio's catalog key: the logo editor is Media Studio's. */
export const CREATIVE_STUDIO_KEY = 'my_brand_assets';
/** Ask ARGUS in the editor: words (every studio's writer, Standard) and a picture (Image Studio, Pro). */
export const ASK_KEYS = Object.freeze({ write: 'my_brand_write_assist', picture: 'my_brand_image_studio' });
/** The words beside the locked choice when the catalog names nothing. */
// 10 Nov 2026 (SCOPE_ARION_CATALOG_2026-11-10): Media Library is Standard and up.
export const CREATIVE_STUDIO_PLAN = 'ARION Standard';

/** One catalog entry's answer: true | false | null (undecided), with what to buy. Pure. */
export function featureAnswer(payload, key) {
  const entry = payload?.features?.[key];
  const allowed = entry && typeof entry.allowed === 'boolean' ? entry.allowed : null;
  const needs = entry?.needs && String(entry.needs).trim() ? String(entry.needs) : null;
  return { key, allowed, needs };
}

/** Creative Studio for this business, as step B shows it. Pure. */
export function creativeStudioAnswer(payload) {
  const a = featureAnswer(payload, CREATIVE_STUDIO_KEY);
  return { ...a, needs: a.needs || CREATIVE_STUDIO_PLAN };
}

/**
 * What step B and its logo editor are shown: Creative Studio, and the catalog
 * entries Ask ARGUS's gate reads in the editor (the Portal's askGate), so the
 * buttons hold exactly when the server would refuse. Pure.
 */
export function logoAnswers(payload) {
  const features = {};
  for (const key of [CREATIVE_STUDIO_KEY, ASK_KEYS.write, ASK_KEYS.picture]) {
    const { allowed, needs } = featureAnswer(payload, key);
    features[key] = { allowed, needs };
  }
  return { creativeStudio: creativeStudioAnswer(payload), features };
}

/** May setup open (or spend in) the logo editor? Only a decided yes. Pure. */
export const opens = (answer) => answer?.allowed === true;

const LOGO_DATA_URL = /^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/i;
const MAX_BASE64 = 15 * 1024 * 1024 * 4 / 3 + 64;

/** The first problem with an uploaded or made logo, or null. Pure. */
export function logoProblem(data) {
  const s = String(data || '');
  if (!s) return 'Pick your logo file first.';
  if (!LOGO_DATA_URL.test(s)) return 'Use a PNG, JPG or SVG file.';
  if (s.length > MAX_BASE64) return 'That file is too big (15 MB at most).';
  return null;
}

function lumenDoor(env) {
  const base = String(env.LUMEN_API_BASE_URL || env.SPARK_API_BASE_URL || '').replace(/\/+$/, '');
  const token = env.LUMEN_INTERNAL_SERVICE_TOKEN || env.LUMEN_EMAIL_INTERNAL_TOKEN || env.LUMEN_WALKTHROUGH_SEED_TOKEN || '';
  return base && token ? { base, token } : null;
}

/** One call to LUMEN's internal website-build door. Throws with words people can read. */
async function lumen(path, body, { env = process.env, fetchImpl = globalThis.fetch, timeoutMs = 60_000 } = {}) {
  const door = lumenDoor(env);
  if (!door) throw Object.assign(new Error('The Media Library cannot be reached right now. Try again in a minute.'), { status: 503, code: 'LUMEN_NOT_CONFIGURED' });
  let res;
  try {
    res = await fetchImpl(`${door.base}/api/v1/internal/website-build${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': door.token },
      body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw Object.assign(new Error('The Media Library cannot be reached right now. Try again in a minute.'), { status: 503, code: 'LUMEN_UNREACHABLE' });
  }
  const j = await res.json().catch(() => null);
  if (!res.ok) {
    const e = j?.error;
    throw Object.assign(new Error((typeof e === 'object' && e?.message) || 'That did not work. Try again.'), { status: res.status, code: (typeof e === 'object' && e?.code) || 'LUMEN_FAILED' });
  }
  return j?.data ?? j;
}

/** Keep the logo in the Media Library; answers { assetId, url (keepable), previewUrl }. */
export function keepLogo(tenantId, { data, filename }, opts) {
  return lumen('/logo', { tenantId, data, filename: filename || 'logo' }, opts);
}

/** Ask ARGUS words: three options. */
export async function writeWords(tenantId, { prompt, current }, opts) {
  const d = await lumen('/write', { tenantId, prompt, current_text: current || undefined }, opts);
  return (d?.options || []).map((o) => String(o).trim()).filter(Boolean);
}

/** Ask ARGUS a picture (a picture mark): one, square, kept in the Media Library. */
export async function makePicture(tenantId, { prompt }, opts) {
  const d = await lumen('/pictures', { tenantId, pictures: [{ slot: 'logo-mark', prompt: String(prompt || '').slice(0, 1000), size: '1024x1024' }] }, { timeoutMs: 180_000, ...opts });
  const p = (d?.pictures || [])[0];
  if (!p?.url) throw Object.assign(new Error(p?.error || 'No picture came back. Try again.'), { status: 502, code: 'NO_PICTURE' });
  // The library's address expires in an hour and the logo is drawn to a file
  // later (LUMEN draws an SVG with sharp, which fetches nothing): the picture
  // rides in the logo as its own bytes. A picture that cannot be read keeps its address.
  return { src: await inlined(p.url, opts), assetId: p.assetId || null, alt: String(prompt || '').slice(0, 120) };
}

/** A picture's bytes as a data URL, or the address when it cannot be read. */
async function inlined(url, { fetchImpl = globalThis.fetch } = {}) {
  try {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
    if (!r.ok) return url;
    const type = (r.headers?.get?.('content-type') || 'image/png').split(';')[0];
    if (!/^image\//.test(type)) return url;
    const buf = Buffer.from(await r.arrayBuffer());
    return `data:${type};base64,${buf.toString('base64')}`;
  } catch {
    return url;
  }
}

export default { CREATIVE_STUDIO_KEY, ASK_KEYS, featureAnswer, creativeStudioAnswer, logoAnswers, opens, logoProblem, keepLogo, writeWords, makePicture };
