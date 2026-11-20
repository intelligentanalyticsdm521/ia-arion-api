// lib/businessTimeZone.js — the clock a BUSINESS keeps, and "tomorrow at
// HH:MM" on that clock.
//
// A DECLARED COPY of the platform rule D-11, owned by oliver-api
// lib/businessDay.js resolveBusinessTimeZone. 13 Nov 2026 (Brandon: "fix the
// time zone default too", "we want to sell this nation wide"): it no longer
// ends on America/Chicago for every business. In order:
//
//   1. oliver.location.timezone for the business's default location
//   2. the business's saved zone (core.business_profile.time_zone)
//   3. the zone of the business's address (core.tenants), else of its
//      location's address (lib/timeZoneFromAddress.js, the one rule)
//   4. DEFAULT_TZ, the named last resort, with a log line
//
// 1 is read on arion's services pool, 2-3 on the platform pool. Change the
// copies together.
//
// NEVER THROWS. A missing table, a NULL or a nonsense zone falls through, and
// the last resort is always usable: a social post scheduled on the platform's
// clock is better than one not scheduled at all. A read that FAILS (a missing
// grant on oliver.location, a missing table) is logged with console.error
// before the fall-through, so it can be seen; it is never silent. Release
// check: arion's production identity needs SELECT on oliver.location
// (CONTRACT_ARGUS_EMPLOYEES_PHASE1 section I.4).

import sql from 'mssql';
import { resolveBusinessZone, zoneFromAddress, LAST_RESORT_TIME_ZONE } from './timeZoneFromAddress.js';

export const DEFAULT_TZ = LAST_RESORT_TIME_ZONE;

export function isValidTimeZone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

/** deps: { getPlatformPool, log } for tests. */
export async function businessTimeZone(pool, tenantId, deps = {}) {
  const log = deps.log || console.warn;
  let location = null;
  try {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .query(`SELECT TOP 1 timezone, region, postal_code, country
                FROM oliver.location
               WHERE tenant_id = @tenantId
               ORDER BY CASE WHEN timezone IS NOT NULL THEN 0 ELSE 1 END, CASE WHEN is_default = 1 THEN 0 ELSE 1 END`);
    location = r.recordset?.[0] || null;
    if (isValidTimeZone(location?.timezone)) return location.timezone;
  } catch (err) {
    console.error(`[business-time-zone] could not read the location time zone for ${tenantId}; trying the business's own: ${err.message}`);
  }
  let saved = null;
  let address = null;
  try {
    let getPool = deps.getPlatformPool;
    if (!getPool) {
      // No platform database configured (a test, a script): nothing to read, and no reason to load the driver.
      if (!process.env.PLATFORM_SQL_SERVER && !process.env.SQL_SERVER) throw new Error('no platform database is configured (PLATFORM_SQL_SERVER)');
      getPool = (await import('../db/platformPool.js')).getPlatformPool;
    }
    const r = await (await getPool()).request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .query(`SELECT TOP 1 bp.time_zone, t.state_province, t.postal_code, t.country_region
                FROM core.tenants t
                LEFT JOIN core.business_profile bp ON bp.tenant_id = t.tenant_id
               WHERE t.tenant_id = @tenantId`);
    const row = r.recordset?.[0];
    if (row) { saved = row.time_zone ?? null; address = { stateProvince: row.state_province, postalCode: row.postal_code, countryRegion: row.country_region }; }
  } catch (err) {
    log(`[business-time-zone] the business's zone and address were not read for ${tenantId}: ${err.message}`);
  }
  const locationAddress = location ? { region: location.region, postal_code: location.postal_code, country: location.country } : null;
  return resolveBusinessZone({ saved, address: zoneFromAddress(address) ? address : locationAddress }, { tenantId, log }).zone;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Fri 9 Oct, 10:00" on the business's clock (24-hour), from an instant. */
export function whenWords(at, tz = DEFAULT_TZ) {
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const zone = isValidTimeZone(tz) ? tz : DEFAULT_TZ;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).formatToParts(d).map((x) => [x.type, x.value]));
  const weekday = DAYS.find((w) => w === p.weekday) || p.weekday;
  return `${weekday} ${Number(p.day)} ${MONTHS[Number(p.month) - 1]}, ${p.hour}:${p.minute}`;
}

/** The offset (minutes, local minus UTC) of `tz` at instant `at`. */
function offsetMinutes(tz, at) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - at.getTime()) / 60000);
}

/**
 * Tomorrow at `hhmm` ("10:00") on the business's clock, as an ISO instant.
 * `now` is injectable for tests.
 */
export function nextDayAt(tz, hhmm = '10:00', now = new Date()) {
  const zone = isValidTimeZone(tz) ? tz : DEFAULT_TZ;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  const hour = m ? Math.min(23, Number(m[1])) : 10;
  const minute = m ? Math.min(59, Number(m[2])) : 0;
  const local = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  // Wall-clock tomorrow at hh:mm, then corrected by the zone's offset at that moment.
  const wall = Date.UTC(+local.year, +local.month - 1, +local.day + 1, hour, minute, 0);
  let guess = new Date(wall - offsetMinutes(zone, new Date(wall)) * 60000);
  guess = new Date(wall - offsetMinutes(zone, guess) * 60000);
  return guess.toISOString();
}

/**
 * A wall-clock moment on the business's clock ('2026-11-03', '10:00') as an
 * ISO instant, or null when either part is not a real date or time. PURE.
 */
export function localToUtc(tz, ymd, hhmm = '10:00') {
  const zone = isValidTimeZone(tz) ? tz : DEFAULT_TZ;
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  const t = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  if (!d || !t) return null;
  const [y, mo, da] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const [h, mi] = [Number(t[1]), Number(t[2])];
  if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23 || mi > 59) return null;
  const wall = Date.UTC(y, mo - 1, da, h, mi, 0);
  const check = new Date(wall);
  if (check.getUTCDate() !== da || check.getUTCMonth() !== mo - 1) return null; // 31 Feb
  let guess = new Date(wall - offsetMinutes(zone, new Date(wall)) * 60000);
  guess = new Date(wall - offsetMinutes(zone, guess) * 60000);
  return guess.toISOString();
}

/** The date, time and weekday ('mon'..'sun') of an instant on the business's clock. PURE. */
export function localParts(at, tz = DEFAULT_TZ) {
  const zone = isValidTimeZone(tz) ? tz : DEFAULT_TZ;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, weekday: String(p.weekday).slice(0, 3).toLowerCase(), month: `${p.year}-${p.month}`, hour: Number(p.hour) };
}

const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * An instant's DAY in words on the business's clock (20 Nov 2026: the server
 * runs on UTC, so a site that went down at 6:30 PM in Iowa, a report made that
 * evening or a setting changed then read as the next day). PURE; null for
 * nothing or nonsense. A zone Intl does not know is the last resort, never UTC.
 *   'mdy'  "November 19, 2026"   'dmy'  "19 November 2026"   'dmyShort'  "19 Nov 2026"
 */
export function dayWordsIn(at, tz = DEFAULT_TZ, style = 'mdy') {
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const [y, m, day] = localParts(d, tz).date.split('-').map(Number);
  if (style === 'dmy') return `${day} ${LONG_MONTHS[m - 1]} ${y}`;
  if (style === 'dmyShort') return `${day} ${MONTHS[m - 1]} ${y}`;
  return `${LONG_MONTHS[m - 1]} ${day}, ${y}`;
}

/** An instant as a day and a clock time on the business's clock, with the zone: "November 19, 2026 at 6:30 PM CST". PURE. */
export function momentWordsIn(at, tz = DEFAULT_TZ) {
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const zone = isValidTimeZone(tz) ? tz : DEFAULT_TZ;
  const time = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(d);
  return `${dayWordsIn(d, zone)} at ${time}`;
}

export default { DEFAULT_TZ, isValidTimeZone, businessTimeZone, nextDayAt, whenWords, localToUtc, localParts, dayWordsIn, momentWordsIn };
