// lib/contentPlan/earlyMonth.js - "You're doing December early" (D-EARLY-MONTH-RUN, 20 Nov 2026).
//
// Brandon (20 Nov): when he plans and writes a month in the chat before the role's own run, "it should say
// you're running this early and it should know not to schedule them again Monday". The scheduled run
// (lib/roles/contentRoles.js planNextMonth, skipPlanned) leaves a month that has rows alone; this says so,
// in one plain line, with the real date of that run on the business's clock.
//
// PURE: no database, no clock of its own.
import { localParts } from '../businessTimeZone.js';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHLY = ['monthly_weekday', 'monthly_day'];

const utc = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const ymd = (dt) => ({ y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() });

/** The day of month a monthly schedule fires in (year, month), or null. PURE. */
function dayIn(y, m, s) {
  if (s.repeat === 'monthly_day') return Math.min(Number(s.monthDay) || 1, 28);
  const wd = DAYS.indexOf(String(s.runDay || '').slice(0, 3).toLowerCase());
  if (wd < 0) return null;
  const nth = String(s.nth || '1');
  if (nth === 'last') {
    const last = utc(y, m + 1, 0);
    return last.getUTCDate() - ((last.getUTCDay() - wd + 7) % 7);
  }
  const first = utc(y, m, 1);
  return 1 + ((wd - first.getUTCDay() + 7) % 7) + 7 * ((Number(nth) || 1) - 1);
}

/**
 * The next time a monthly schedule fires after `now`, on the business's clock: { date: 'YYYY-MM-DD', weekday }, or null
 * (not monthly, or not readable). schedule: { repeat, nth, monthDay, runDay, runTime }.
 */
export function nextMonthlyRun(schedule, tz, now = new Date()) {
  if (!schedule || !MONTHLY.includes(schedule.repeat)) return null;
  const here = localParts(now, tz);
  const [y0, m0] = here.month.split('-').map(Number);
  const t = /(\d{1,2}):(\d{2})/.exec(String(schedule.runTime || ''));
  const runMinutes = t ? Number(t[1]) * 60 + Number(t[2]) : 0;
  const nowMinutes = Number(here.time.slice(0, 2)) * 60 + Number(here.time.slice(3));
  for (let k = 0; k < 3; k += 1) {
    const dt = utc(y0, m0 + k, 1);
    const { y, m } = ymd(dt);
    const d = dayIn(y, m, schedule);
    if (!d) return null;
    const date = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (date > here.date || (date === here.date && runMinutes > nowMinutes)) return { date, weekday: DAYS[utc(y, m, d).getUTCDay()] };
  }
  return null;
}

/** "2026-11-30" -> "Mon, Nov 30". PURE. */
export function runDateWords(date) {
  const [y, m, d] = String(date).split('-').map(Number);
  return `${DAY_NAMES[utc(y, m, d).getUTCDay()]}, ${MONTH_SHORT[m - 1]} ${d}`;
}

/** The month a run on `date` plans (the month after it): 'YYYY-MM'. PURE. */
export function monthPlannedBy(date) {
  const [y, m] = String(date).split('-').map(Number);
  const { y: yy, m: mm } = ymd(utc(y, m + 1, 1));
  return `${yy}-${String(mm).padStart(2, '0')}`;
}

/**
 * The one plain line when the owner has planned `month` before the role's automatic run, or null.
 * "You're doing December early. The automatic run on Mon, Nov 30 will skip December."
 * Only when the month has rows (the run skips a month that has any) and the next run is the one that would plan it.
 */
export function earlyMonthNote({ month, hasRows, schedule, tz, now = new Date() }) {
  if (!hasRows || !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) return null;
  const next = nextMonthlyRun(schedule, tz, now);
  if (!next || monthPlannedBy(next.date) !== month) return null;
  const name = MONTH_LONG[Number(month.slice(5, 7)) - 1];
  return `You're doing ${name} early. The automatic run on ${runDateWords(next.date)} will skip ${name}.`;
}

export default { nextMonthlyRun, runDateWords, monthPlannedBy, earlyMonthNote };
