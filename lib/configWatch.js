// lib/configWatch.js - read every app's /health "config" block and tell
// Brandon, once, when one is not ok.
//
// WHY (Brandon, 23 Oct 2026: "This is a massive issue... make sure this doesn't
// happen again"): func-iadm-arion-prod's Key Vault references sat unresolved
// for six months and every reader skipped quietly. Each app now answers
// /health with "config": { ok, missing: [names], unresolved: [names] }
// (lib/configHealth.js and its copies). This reads them all, hourly, rung by
// arion-func's configWatch timer through POST /internal/config-watch/tick.
//
// WHAT COUNTS AS A PROBLEM
//   - a required setting missing, or any setting unresolved, on any app;
//   - an app that does not answer /health with a JSON body twice in a row.
//   An app whose /health has no config block yet (not deployed with it) is
//   noted in the summary, not alerted.
//
// ONE EMAIL PER NEW PROBLEM, ONE WHEN IT IS RESOLVED. Each problem is a row in
// arion.config_watch_problem (migration 099) keyed '<app>|<setting>|<state>',
// with its first-seen time. New problems found in one run go out in ONE email;
// problems no longer seen are closed, and those that had been emailed go out in
// ONE "resolved" email. An app that did not answer this run keeps its config
// problems open (we cannot tell). Through the platform outbox (category
// owner_alerts, source 'platform'; the drain asks the preference gate).
//
// IT DOES NOT NEED KEY VAULT TO ALERT. The apps' addresses and the recipient
// have defaults below (production hostnames from the push/prove scripts); the
// settings CONFIG_WATCH_TARGETS ("name=url,name=url") and CONFIG_WATCH_ALERT_TO
// only override them, and an unusable override is logged [config-health] and
// the default is used. The database is reached by managed identity. If the
// state cannot be read or the email cannot be queued, the run logs
// [config-health] and throws: a failed watch is never a quiet success.
//
// NEVER A VALUE: the /health blocks carry names only, and so does every row,
// log line and email here.

import crypto from 'node:crypto';
import sql from 'mssql';
import { APP, healthBlock, stateOfValue, usableValue } from './configHealth.js';
import { queueNotification } from './notifyQueue.js';
import { houseAgencyTenantId } from './agency.js';

/** Production /health addresses (from the push/prove scripts and the knowledge base). */
export const DEFAULT_TARGETS = Object.freeze([
  { name: 'platform-api', url: 'https://api-platform-iadm-prod-eycxfsf6h8cxd9dh.centralus-01.azurewebsites.net/health' },
  { name: 'lumen-api', url: 'https://app-lumen-api-prod-c6afftekgua4axh9.centralus-01.azurewebsites.net/health' },
  { name: 'arion-api', self: true },
  { name: 'arion-func', url: 'https://func-iadm-arion-prod-fuh2ajd4ame3hac8.centralus-01.azurewebsites.net/api/health' },
  { name: 'iadm-webhooks', url: 'https://iadm-webhooks-prod-fnf6ahd4d9fjaeff.centralus-01.azurewebsites.net/api/health' },
  { name: 'oliver-api', url: 'https://app-oliver-api-prod-eaffhyhqgrgbcfh0.centralus-01.azurewebsites.net/health' },
  { name: 'forge-api', url: 'https://app-forge-api-prod.azurewebsites.net/health' },
]);
/** Consecutive runs without an answer before it is a problem. */
export const NO_ANSWER_AFTER = 2;
const TIMEOUT_MS = 20_000;

const logErr = (m) => console.error(m);

/**
 * "name=url,name=url" -> targets. arion-api itself is always read in-process.
 * An unusable override is logged and the defaults are used.
 */
export function resolveTargets(env = process.env, log = logErr) {
  const raw = env.CONFIG_WATCH_TARGETS;
  const st = stateOfValue(raw);
  if (st === 'missing') return DEFAULT_TARGETS;
  if (st === 'unresolved') {
    log(`[config-health] ${APP}: CONFIG_WATCH_TARGETS is an unresolved Key Vault reference - the config watch reads the production defaults`);
    return DEFAULT_TARGETS;
  }
  const list = String(raw).split(',').map((p) => p.trim()).filter(Boolean).map((pair) => {
    const i = pair.indexOf('=');
    if (i < 1) return null;
    const name = pair.slice(0, i).trim();
    const url = pair.slice(i + 1).trim();
    return name && /^https?:\/\//i.test(url) ? { name, url } : null;
  });
  if (!list.length || list.some((t) => !t)) {
    log(`[config-health] ${APP}: CONFIG_WATCH_TARGETS is set but could not be read (name=url,name=url) - the config watch reads the production defaults`);
    return DEFAULT_TARGETS;
  }
  return [{ name: 'arion-api', self: true }, ...list.filter((t) => t.name !== 'arion-api')];
}

export function alertTo(env = process.env, log = logErr) {
  const to = usableValue(env.CONFIG_WATCH_ALERT_TO);
  if (to && /^[^@\s]+@[^@\s]+$/.test(to)) return to;
  if (stateOfValue(env.CONFIG_WATCH_ALERT_TO) !== 'missing') {
    log(`[config-health] ${APP}: CONFIG_WATCH_ALERT_TO is ${stateOfValue(env.CONFIG_WATCH_ALERT_TO) === 'unresolved' ? 'an unresolved Key Vault reference' : 'not an email address'} - the platform ops address is used instead`);
  }
  const ops = usableValue(env.PLATFORM_OPS_ALERT_EMAIL) || usableValue(env.SITE_REQUEST_NOTIFY_EMAIL);
  if (ops && /^[^@\s]+@[^@\s]+$/.test(ops)) return ops;
  log(`[config-health] ${APP}: CONFIG_WATCH_ALERT_TO (or PLATFORM_OPS_ALERT_EMAIL) is not set - the config watch cannot email; problems stay in the log and the store, and any still open are emailed once it is set`);
  return null;
}

/** The config block out of a /health body (top level, or inside `data`). Names only. */
export function configOf(body) {
  const c = body && typeof body === 'object' ? (body.config || body.data?.config) : null;
  if (!c || typeof c !== 'object' || typeof c.ok !== 'boolean') return null;
  const names = (a) => (Array.isArray(a) ? a.filter((n) => typeof n === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(n)) : []);
  return { ok: c.ok, missing: names(c.missing), unresolved: names(c.unresolved) };
}

/** Read one app. { answered, config } - config null when the app has no block yet. */
export async function readApp(target, { fetchImpl = globalThis.fetch, env = process.env } = {}) {
  if (target.self) return { answered: true, config: healthBlock(env) };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(target.url, { method: 'GET', headers: { accept: 'application/json' }, signal: controller.signal });
    const body = await res.json().catch(() => null);
    if (!body || typeof body !== 'object') return { answered: false, why: `HTTP ${res.status}, no JSON body` };
    return { answered: true, status: res.status, config: configOf(body) };
  } catch (err) {
    return { answered: false, why: err?.name === 'AbortError' ? 'timed out' : String(err?.message || err).slice(0, 120) };
  } finally {
    clearTimeout(timer);
  }
}

export const problemKey = (app, setting, state) => `${app}|${setting}|${state}`;

/** The state store, over arion.config_watch_problem. */
export function createStore(pool) {
  return {
    async openRows() {
      const r = await pool.request().query(`
        SELECT problem_id, problem_key, app, setting_name, state, first_seen_at, misses, alerted_at
        FROM arion.config_watch_problem WHERE resolved_at IS NULL`);
      return r.recordset;
    },
    async insert(p, now) {
      await pool.request()
        .input('k', sql.NVarChar(300), p.key).input('app', sql.NVarChar(60), p.app)
        .input('s', sql.NVarChar(200), p.setting).input('st', sql.NVarChar(20), p.state)
        .input('now', sql.DateTimeOffset, now)
        .query(`INSERT INTO arion.config_watch_problem (problem_key, app, setting_name, state, first_seen_at, last_seen_at, misses)
                VALUES (@k, @app, @s, @st, @now, @now, 1)`);
    },
    async seen(id, now) {
      await pool.request().input('id', sql.BigInt, id).input('now', sql.DateTimeOffset, now)
        .query('UPDATE arion.config_watch_problem SET last_seen_at = @now, misses = misses + 1 WHERE problem_id = @id');
    },
    async resolve(id, now) {
      await pool.request().input('id', sql.BigInt, id).input('now', sql.DateTimeOffset, now)
        .query('UPDATE arion.config_watch_problem SET resolved_at = @now WHERE problem_id = @id AND resolved_at IS NULL');
    },
    async markAlerted(ids, now) {
      for (const id of ids) {
        await pool.request().input('id', sql.BigInt, id).input('now', sql.DateTimeOffset, now)
          .query('UPDATE arion.config_watch_problem SET alerted_at = @now WHERE problem_id = @id');
      }
    },
    async resolvedToTell() {
      const r = await pool.request().query(`
        SELECT problem_id, problem_key, app, setting_name, state, first_seen_at, resolved_at
        FROM arion.config_watch_problem
        WHERE resolved_at IS NOT NULL AND alerted_at IS NOT NULL AND resolved_alerted_at IS NULL`);
      return r.recordset;
    },
    async markResolvedAlerted(ids, now) {
      for (const id of ids) {
        await pool.request().input('id', sql.BigInt, id).input('now', sql.DateTimeOffset, now)
          .query('UPDATE arion.config_watch_problem SET resolved_alerted_at = @now WHERE problem_id = @id');
      }
    },
  };
}

const STATE_WORDS = {
  missing: 'is missing',
  unresolved: 'is an unresolved Key Vault reference (the app cannot read the vault: check its managed identity has get on kv-iadm-prod)',
  no_answer: `did not answer /health ${NO_ANSWER_AFTER} times in a row`,
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const iso = (d) => new Date(d).toISOString();

/** The two emails. Pure. */
export function renderNew(rows) {
  const lines = rows.map((r) => `${r.app}: ${r.setting_name === '(health)' ? 'the app' : r.setting_name} ${STATE_WORDS[r.state]} - first seen ${iso(r.first_seen_at)}`);
  const n = rows.length;
  return {
    subject: `Config problem on ${[...new Set(rows.map((r) => r.app))].join(', ')}: ${n} setting${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} attention`,
    text: `${lines.join('\n')}\n\nWhile a required setting is missing or unresolved, the code that needs it skips (each skip is logged [config-health]). You get one email per new problem and one when it is resolved. Sent by arion-api's config watch.`,
    html: `<p>${lines.map(esc).join('<br>')}</p><p>While a required setting is missing or unresolved, the code that needs it skips (each skip is logged [config-health]). You get one email per new problem and one when it is resolved. Sent by arion-api's config watch.</p>`,
  };
}
export function renderResolved(rows) {
  const lines = rows.map((r) => `${r.app}: ${r.setting_name === '(health)' ? 'the app answers /health again' : `${r.setting_name} is fine now`} (first seen ${iso(r.first_seen_at)}, resolved ${iso(r.resolved_at)})`);
  return {
    subject: `Config resolved: ${rows.length} problem${rows.length === 1 ? '' : 's'} on ${[...new Set(rows.map((r) => r.app))].join(', ')}`,
    text: `${lines.join('\n')}\n\nSent by arion-api's config watch.`,
    html: `<p>${lines.map(esc).join('<br>')}</p><p>Sent by arion-api's config watch.</p>`,
  };
}

const digest = (rows) => crypto.createHash('sha256').update(rows.map((r) => `${r.problem_id}`).sort().join(',')).digest('hex').slice(0, 32);

/**
 * One run.
 * @param {object} deps { pool, store, env, fetchImpl, queue, now, log }
 * @returns summary (names and counts only)
 */
export async function runConfigWatch(deps = {}) {
  const env = deps.env || process.env;
  const log = deps.log || logErr;
  const now = deps.now ? deps.now() : new Date();
  const store = deps.store || createStore(deps.pool);
  const queue = deps.queue || queueNotification;
  const targets = resolveTargets(env, log);
  const to = alertTo(env, log);

  // 1. Read every app.
  const reads = await Promise.all(targets.map(async (t) => ({ t, r: await readApp(t, { fetchImpl: deps.fetchImpl, env }) })));
  const current = new Map(); // key -> problem
  const silentApps = new Set();
  const noBlock = [];
  for (const { t, r } of reads) {
    if (!r.answered) {
      silentApps.add(t.name);
      const k = problemKey(t.name, '(health)', 'no_answer');
      current.set(k, { key: k, app: t.name, setting: '(health)', state: 'no_answer', why: r.why });
      continue;
    }
    if (!r.config) { noBlock.push(t.name); continue; }
    for (const s of r.config.missing) { const k = problemKey(t.name, s, 'missing'); current.set(k, { key: k, app: t.name, setting: s, state: 'missing' }); }
    for (const s of r.config.unresolved) { const k = problemKey(t.name, s, 'unresolved'); current.set(k, { key: k, app: t.name, setting: s, state: 'unresolved' }); }
  }
  for (const p of current.values()) {
    log(`[config-health] ${APP}: config watch: ${p.app} ${p.setting === '(health)' ? `did not answer /health (${p.why})` : `${p.setting} ${p.state}`}`);
  }

  // 2. Bring the store up to date.
  const open = await store.openRows();
  const openByKey = new Map(open.map((r) => [r.problem_key, r]));
  for (const p of current.values()) {
    const row = openByKey.get(p.key);
    if (row) await store.seen(row.problem_id, now);
    else await store.insert(p, now);
  }
  let resolved = 0;
  for (const row of open) {
    if (current.has(row.problem_key)) continue;
    // An app that did not answer keeps its config problems open: we cannot tell.
    if (row.state !== 'no_answer' && silentApps.has(row.app)) continue;
    await store.resolve(row.problem_id, now);
    resolved += 1;
  }

  // 3. One email for the new problems.
  const nowOpen = await store.openRows();
  const toTell = nowOpen.filter((r) => !r.alerted_at && (r.state !== 'no_answer' || Number(r.misses) >= NO_ANSWER_AFTER));
  let newAlerted = 0;
  if (toTell.length && to) {
    const m = renderNew(toTell);
    const out = await queue({
      pool: deps.pool, tenantId: houseAgencyTenantId(env), to, categoryKey: 'owner_alerts', ruleKey: 'config_watch',
      subject: m.subject, bodyHtml: m.html, bodyText: m.text, sourceProduct: 'platform', sourceEntityType: 'config_watch',
      dedupeKey: `once:config-watch:new:${digest(toTell)}`,
    });
    await store.markAlerted(toTell.map((r) => r.problem_id), now);
    newAlerted = toTell.length;
    log(`[config-health] ${APP}: config watch emailed ${to} about ${toTell.length} new problem(s) (${out?.status || 'queued'})`);
  }

  // 4. One email for the resolved ones that had been told.
  const fixed = await store.resolvedToTell();
  let resolvedAlerted = 0;
  if (fixed.length && to) {
    const m = renderResolved(fixed);
    await queue({
      pool: deps.pool, tenantId: houseAgencyTenantId(env), to, categoryKey: 'owner_alerts', ruleKey: 'config_watch',
      subject: m.subject, bodyHtml: m.html, bodyText: m.text, sourceProduct: 'platform', sourceEntityType: 'config_watch',
      dedupeKey: `once:config-watch:resolved:${digest(fixed)}`,
    });
    await store.markResolvedAlerted(fixed.map((r) => r.problem_id), now);
    resolvedAlerted = fixed.length;
  }

  return {
    checked: targets.length,
    answered: targets.length - silentApps.size,
    noConfigBlock: noBlock,
    open: nowOpen.length,
    newAlerted,
    resolved,
    resolvedAlerted,
    problems: [...current.values()].map((p) => ({ app: p.app, setting: p.setting, state: p.state })),
    more: false,
  };
}

export default { runConfigWatch, resolveTargets, alertTo, configOf, readApp, createStore, renderNew, renderResolved, DEFAULT_TARGETS };
