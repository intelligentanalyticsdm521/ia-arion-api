// lib/freeSites/lifecycle.js — a free website rests, wakes, is taken down and
// is put back (PLAN_IDA_WORK 7.8 and 5.5; SCOPE_ARION_CATALOG_2026-11-10:
// "free sites sleep after 90 days with no visits and no logins"; "Report this
// site ... with one-click founder takedown").
//
// NOTHING IS EVER DELETED. Every state change keeps the site's files on the
// host and in our store (arion.site_publish_blob); a hold only swaps the
// .htaccess and adds one page (overlay.js withHold). Putting a site back
// publishes its last real release again, byte for byte, with today's badge
// and host rules.
//
//   sleep    active -> sleeping: a free website on the Free plan (no custom
//            domain add-on, a decided plan answer), live for 90 days, with no
//            visit (the page ping), no ARION use by the business
//            (arion.site.owner_seen_at) and no sign-in by anybody in it
//            (platform-api core.users.last_sign_in_at, migration 169) in 90 days.
//   wake     sleeping -> active: the business signed in or used ARION after the
//            site went to sleep (the tick), or it used ARION just now
//            (middleware ownerSeen in routes/freeSites.js), or the owner published.
//   take down  active|sleeping -> taken_down: IDA staff, with a reason; open
//            reports about it are closed as actioned; the owner cannot publish.
//   put back taken_down -> active: IDA staff, with a note; the last real release
//            goes back up (the scan is not run: a person decided).
// Every change is a row on arion.free_site_event with who, when and why.

import sql from 'mssql';
import { publishSite as realPublish } from '../sitePublish/publisher.js';
import * as PS from '../sitePublish/store.js';
import * as FS from './store.js';
import { freeContext as realFreeContext } from './publishRules.js';
import { freePolicy } from './policy.js';
import { getEntitlements } from '../entitlements.js';
import { SLEEP_AFTER_DAYS } from './policy.js';

export const lifeDeps = {
  store: FS,
  publishStore: PS,
  publishSite: (a, d) => realPublish(a, d),
  freeContext: (a) => realFreeContext(a),
  entitlements: (tenantId) => getEntitlements(tenantId),
  getPlatformPool: async () => (await import('../../db/platformPool.js')).getPlatformPool(),
  now: () => Date.now(),
  log: (...m) => console.log('[freeSites]', ...m),
};

/** The newest sign-in of anybody in each business (null where unknown). Reads nothing until migration 169 is applied. */
export const LAST_SIGN_IN_SQL = `IF COL_LENGTH('core.users', 'last_sign_in_at') IS NULL
  SELECT CAST(NULL AS UNIQUEIDENTIFIER) AS tenant_id, CAST(NULL AS DATETIMEOFFSET) AS last_sign_in_at WHERE 1 = 0;
ELSE
  EXEC sp_executesql
    N'SELECT tu.tenant_id, MAX(u.last_sign_in_at) AS last_sign_in_at
        FROM core.tenant_users tu JOIN core.users u ON u.user_id = tu.user_id
       WHERE tu.tenant_id IN (SELECT TRY_CONVERT(UNIQUEIDENTIFIER, value) FROM STRING_SPLIT(@ids, N'',''))
       GROUP BY tu.tenant_id',
    N'@ids NVARCHAR(MAX)', @ids = @ids;`;

export async function lastSignIns(tenantIds, deps = lifeDeps) {
  const ids = [...new Set(tenantIds.map((t) => String(t).toLowerCase()))];
  const out = new Map();
  if (!ids.length) return out;
  const pp = await deps.getPlatformPool();
  const r = await pp.request().input('ids', sql.NVarChar(sql.MAX), ids.join(',')).query(LAST_SIGN_IN_SQL);
  for (const row of r.recordset || []) if (row.tenant_id && row.last_sign_in_at) out.set(String(row.tenant_id).toLowerCase(), new Date(row.last_sign_in_at).getTime());
  return out;
}

const ms = (v) => (v ? new Date(v).getTime() : 0);

/**
 * Publish a free site again from its last real release, with a hold or without.
 * Nothing on the host when it was never published: only the state moves.
 */
export async function republish({ pool, site, hold = null, note, by, skipScan = false }, deps = lifeDeps) {
  const rel = await deps.store.lastContentRelease(pool, site.site_id);
  if (!rel) return { published: false, reason: 'never published' };
  const files = await deps.publishStore.loadFiles(pool, rel.manifest);
  const freeContext = async (a) => {
    const c = await deps.freeContext(a);
    return c && skipScan ? { ...c, skipScan: true } : c;
  };
  const out = await deps.publishSite({ pool, site, env: 'production', files, raw: true, hold, note, by, restoredFrom: rel.release_id }, { freeContext });
  return { published: true, version: out.version, from: rel.version };
}

async function move(pool, site, { from, to, kind, reason, by, hold, note, skipScan = false }, deps) {
  const moved = await deps.store.setState(pool, { siteId: site.site_id, from, to });
  if (!moved) return { ok: false, reason: `the website is not ${from.replace('_', ' ')} any more` };
  const next = { ...site, free_state: to };
  try {
    const pub = await republish({ pool, site: next, hold, note, by, skipScan }, deps);
    await deps.store.recordEvent(pool, { siteId: site.site_id, tenantId: site.tenant_id, kind, reason, by, detail: { from, to, ...pub } });
    return { ok: true, state: to, ...pub };
  } catch (e) {
    // The host did not take it: the state goes back, so what the database says is what the website shows.
    await deps.store.setState(pool, { siteId: site.site_id, from: to, to: from }).catch(() => false);
    deps.log(`${kind} of ${site.site_id} failed and was undone: ${e.message}`);
    return { ok: false, reason: e.message, code: e.code || null };
  }
}

/** Put a resting site back up. */
export function wake(pool, site, { by = 'owner sign-in', reason = 'the business signed in' } = {}, deps = lifeDeps) {
  return move(pool, site, { from: 'sleeping', to: 'active', kind: 'woke', reason, by, hold: null, note: 'Woke up (free website)' }, deps);
}

/** Let a quiet site rest. */
export function sleep(pool, site, { by = 'system', reason } = {}, deps = lifeDeps) {
  return move(pool, site, { from: 'active', to: 'sleeping', kind: 'slept', reason, by, hold: 'sleeping', note: 'Resting: no visits and no sign-in for 90 days' }, deps);
}

/** IDA staff: take a free website offline. */
export async function takeDown(pool, site, { by, reason }, deps = lifeDeps) {
  if (!reason || String(reason).trim().length < 3) return { ok: false, reason: 'Say why the website is taken down.' };
  const from = site.free_state === 'sleeping' ? 'sleeping' : 'active';
  if (site.free_state === 'taken_down') return { ok: false, reason: 'The website is already taken down.' };
  const out = await move(pool, site, { from, to: 'taken_down', kind: 'taken_down', reason, by, hold: 'taken_down', note: 'Taken down by IDA' }, deps);
  if (out.ok) out.reportsClosed = await deps.store.closeReports(pool, { siteId: site.site_id, label: site.free_address, status: 'actioned', by, note: `Taken down: ${reason}` }).catch(() => 0);
  return out;
}

/** IDA staff: put a taken-down website back. */
export function restore(pool, site, { by, note }, deps = lifeDeps) {
  if (site.free_state !== 'taken_down') return Promise.resolve({ ok: false, reason: 'The website is not taken down.' });
  return move(pool, site, { from: 'taken_down', to: 'active', kind: 'restored', reason: note || 'put back by IDA', by, hold: null, note: 'Put back by IDA', skipScan: true }, deps);
}

/**
 * The scheduled check (POST /internal/free-sites/tick): quiet sites rest,
 * resting sites whose business came back wake. At most `maxSleeps` holds a run
 * (each is a publish to the host).
 */
export async function tick(pool, { days = SLEEP_AFTER_DAYS, maxSleeps = 25, dryRun = false } = {}, deps = lifeDeps) {
  const now = deps.now();
  const cutoff = now - days * 24 * 60 * 60 * 1000;
  const out = { slept: [], woke: [], kept: [], failed: [], dryRun };
  let signIns = new Map();
  const candidates = await deps.store.sleepCandidates(pool, { days, limit: 200 });
  const sleeping = await deps.store.sleepingSites(pool);
  try {
    signIns = await lastSignIns([...candidates, ...sleeping].map((s) => s.tenant_id), deps);
  } catch (e) {
    // Without the sign-in answer nobody is put to sleep this run; waking still uses ARION use.
    deps.log(`sign-ins not read (${e.message}); nobody is put to sleep this run`);
    signIns = null;
  }
  for (const site of sleeping) {
    const seen = Math.max(ms(site.owner_seen_at), signIns?.get(String(site.tenant_id).toLowerCase()) || 0);
    if (seen && seen > ms(site.free_state_at)) {
      if (dryRun) { out.woke.push(site.site_id); continue; }
      const r = await wake(pool, site, {}, deps);
      (r.ok ? out.woke : out.failed).push(r.ok ? site.site_id : { siteId: site.site_id, reason: r.reason });
    }
  }
  if (!signIns) return out;
  for (const site of candidates) {
    if (out.slept.length >= maxSleeps) break;
    const signedIn = signIns.get(String(site.tenant_id).toLowerCase()) || 0;
    if (signedIn > cutoff) { out.kept.push({ siteId: site.site_id, why: 'signed in' }); continue; }
    let payload = null;
    try { payload = await deps.entitlements(site.tenant_id); } catch { payload = null; }
    const policy = freePolicy(site, payload);
    if (!policy || !policy.sleeps) { out.kept.push({ siteId: site.site_id, why: policy ? 'custom domain or plan not read' : 'not free' }); continue; }
    if (dryRun) { out.slept.push(site.site_id); continue; }
    const r = await sleep(pool, site, { reason: `no visits since ${site.last_visit_at ? new Date(site.last_visit_at).toISOString().slice(0, 10) : 'it went live'} and no sign-in for ${days} days` }, deps);
    (r.ok ? out.slept : out.failed).push(r.ok ? site.site_id : { siteId: site.site_id, reason: r.reason });
  }
  return out;
}

export default { tick, wake, sleep, takeDown, restore, republish, lastSignIns, LAST_SIGN_IN_SQL };
