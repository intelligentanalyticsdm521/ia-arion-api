// lib/websiteBuilder/commentsConfig.js - comments are OFF on every website we
// run, unless the business turns them on, and the platform keeps them off.
//
// Brandon, 11 Nov 2026: "They shouldn't even have comments on at all ... make
// sure our inhouse software has this flagged for turning it off automatically
// and then make sure posts are defaulted to off unless they turn them on."
//
// THE SWITCH lives on arion.site.allow_comments (0 by default; migration 170),
// set from Settings > ARION > Publishing (routes/arion/comments.js). It is the
// business's choice, so it is ours to keep; the IA plugin (2.0.9) holds a copy
// as ia_allow_comments and acts on it:
//   off: WordPress's comment settings closed, every post, page and picture
//        closed, the comment form gone, every save saved closed;
//   on:  WordPress's comment settings open (pings stay closed); a post opens
//        only from its own "Allow comments on this post" switch.
//
// WHERE IT IS PUSHED (POST /comments-config on the site token, pageClient.js)
//   - the switch, when it is saved (source 'setting');
//   - runCommentsConfigTick below: every connected website on the daily visit
//     (/internal/subscription-config-tick, rung by the arion-func timer), so
//     anything WordPress or another plugin turned back on is closed again the
//     same day (source 'daily_check').
// Every push that changed something on the website, and every switch, is
// written to arion.site_comments_log (never deleted).
import sql from 'mssql';
import { pushCommentsConfig } from './pageClient.js';
import { BOOKING_SYNC_SITES_SQL } from '../bookingButtonSync.js';

/** Does the business allow comments on this website? Anything but a real 1/true is no. */
export function allowCommentsOf(site) {
  const v = site?.allow_comments;
  return v === true || v === 1 || v === '1';
}

/** The sentence a post's switch gets while the website has comments off. */
export const COMMENTS_OFF_FOR_SITE_MESSAGE = 'Comments are off for this website. Turn on Allow comments in Settings, ARION, Publishing first.';

/**
 * A post cannot open what the website closed: the refusal for a page settings
 * save that asks for comment_status 'open' on a website with comments off, or
 * null. Pure.
 */
export function postCommentSwitchRefusal(site, payload) {
  if (payload?.comment_status === 'open' && !allowCommentsOf(site)) {
    return { status: 409, code: 'COMMENTS_OFF_FOR_SITE', message: COMMENTS_OFF_FOR_SITE_MESSAGE };
  }
  return null;
}

/** A plugin answer -> one word for the log, the tick summary and the Portal. */
export function outcomeOf(r, allowComments) {
  if (r?.ok) {
    const held = r.data && typeof r.data === 'object' ? r.data : {};
    // The plugin reads the switch back before it answers. If it says it holds
    // the other value, the push did not take.
    if (Object.prototype.hasOwnProperty.call(held, 'allow_comments') && Boolean(held.allow_comments) !== allowComments) return 'not_held';
    if (!allowComments && Number(held.open_items) > 0) return 'not_held';
    return 'ok';
  }
  if (r?.error === 'not_found') return 'plugin_too_old';
  if (r?.error === 'site_not_connected' || r?.error === 'no_domain_for_site') return 'site_not_connected';
  return 'failed';
}

/** What the website had to change, from the plugin's answer. */
export function enforcedOf(r) {
  const e = r?.ok && r.data && typeof r.data === 'object' ? r.data.enforced : null;
  const opened = r?.ok && Array.isArray(r?.data?.settings_opened) ? r.data.settings_opened : [];
  const fixed = Array.isArray(e?.settings_fixed) ? e.settings_fixed.map(String) : opened.map(String);
  const closed = Number(e?.closed) || 0;
  return { changed: fixed.length > 0 || closed > 0, settingsFixed: fixed, closed };
}

/** WordPress's five comment settings, as an owner would say them. */
export const SETTING_WORDS = Object.freeze({
  default_comment_status: 'comments on new posts',
  default_ping_status: 'pings on new posts',
  default_pingback_flag: 'pingbacks to other websites',
  comments_notify: 'emails about new comments',
  moderation_notify: 'emails about comments waiting',
});

/** The sentence a log row carries. */
export function detailOf({ source, allowComments, outcome, enforced, domain, byLabel }) {
  const where = domain || 'this website';
  if (outcome === 'plugin_too_old') return `${where} runs an older version of our website plugin that cannot take the comments setting yet; it updates itself.`;
  if (outcome === 'site_not_connected') return `${where} is not connected, so the comments setting could not reach it.`;
  if (outcome === 'failed' || outcome === 'not_held') return `${where} did not take the comments setting (${outcome}).`;
  const parts = [];
  if (source === 'setting') parts.push(`Comments turned ${allowComments ? 'on' : 'off'} for ${where}${byLabel ? ` by ${byLabel}` : ''}.`);
  if (enforced.settingsFixed.length) {
    // In the owner's words, never the option names (clicked 11 Nov 2026: the
    // log read "default_comment_status, comments_notify" on the Portal).
    const words = enforced.settingsFixed.map((k) => SETTING_WORDS[k] || 'another comment setting');
    parts.push(allowComments
      ? `Comment settings turned on: ${words.join(', ')}.`
      : `Comment settings put back to off: ${words.join(', ')}.`);
  }
  if (enforced.closed) parts.push(`${enforced.closed} post${enforced.closed === 1 ? '' : 's'}, page${enforced.closed === 1 ? '' : 's'} or picture${enforced.closed === 1 ? '' : 's'} closed to comments.`);
  if (!parts.length) parts.push(`Comments ${allowComments ? 'on' : 'off'} on ${where}; nothing needed changing.`);
  return parts.join(' ');
}

/** One row in arion.site_comments_log. Never throws: a log that fails is said in the server log. */
export async function writeCommentsLog(pool, row) {
  try {
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, row.tenantId)
      .input('siteId', sql.UniqueIdentifier, row.siteId)
      .input('source', sql.NVarChar(20), row.source)
      .input('outcome', sql.NVarChar(30), row.outcome)
      .input('allow', sql.Bit, row.allowComments ? 1 : 0)
      .input('fixed', sql.NVarChar(400), row.settingsFixed?.length ? row.settingsFixed.join(',').slice(0, 400) : null)
      .input('closed', sql.Int, Number(row.closed) || 0)
      .input('detail', sql.NVarChar(1000), String(row.detail || '').slice(0, 1000) || null)
      .input('byLabel', sql.NVarChar(400), row.byLabel || null)
      .input('byUserId', sql.UniqueIdentifier, row.byUserId || null)
      .query(`
        INSERT INTO arion.site_comments_log
          (tenant_id, site_id, source, outcome, allow_comments, settings_fixed, closed_count, detail_plain, by_label, by_user_id)
        VALUES (@tenantId, @siteId, @source, @outcome, @allow, @fixed, @closed, @detail, @byLabel, @byUserId)`);
    return true;
  } catch (err) {
    console.warn(`[commentsConfig] could not log for site ${row.siteId}: ${err?.message}`);
    return false;
  }
}

/**
 * Push one website's switch and log what happened. Never throws.
 *
 * Logged: always for the switch (source 'setting'); for the daily check only
 * when the website had to change something, or did not take it.
 *
 * @param {object} pool  the services pool
 * @param {object} site  the full arion.site row (the token and the switch live on it)
 * @param {object} [opts] { source, byLabel, byUserId, push, log, timeoutMs }
 */
export async function pushSiteCommentsConfig(pool, site, opts = {}) {
  const source = opts.source || 'setting';
  const push = opts.push || pushCommentsConfig;
  const log = opts.log || ((m) => console.log(m));
  const allowComments = allowCommentsOf(site);
  let r;
  try {
    r = await push(site, { allowComments, source }, { timeoutMs: opts.timeoutMs });
  } catch (err) {
    r = { ok: false, error: err?.message || 'push_threw' };
  }
  const outcome = outcomeOf(r, allowComments);
  const enforced = enforcedOf(r);
  const label = site?.domain || site?.site_id || 'site';
  const detail = detailOf({ source, allowComments, outcome, enforced, domain: site?.domain, byLabel: opts.byLabel });

  const worthLogging = source === 'setting' || enforced.changed || outcome === 'failed' || outcome === 'not_held';
  let logged = false;
  if (worthLogging && pool) {
    logged = await writeCommentsLog(pool, {
      tenantId: site.tenant_id, siteId: site.site_id, source, outcome, allowComments,
      settingsFixed: enforced.settingsFixed, closed: enforced.closed, detail,
      byLabel: opts.byLabel || null, byUserId: opts.byUserId || null,
    });
  }
  if (enforced.changed && source !== 'setting') log(`[commentsConfig] ${label}: ${detail}`);
  if (outcome !== 'ok' && outcome !== 'plugin_too_old' && outcome !== 'site_not_connected') {
    log(`[commentsConfig] ${label}: push ${outcome} (${r?.error || r?.status || 'no answer'})`);
  }
  return {
    pushed: outcome === 'ok',
    outcome,
    allowComments,
    enforced,
    logged,
    detail,
    site: r?.ok ? r.data : null,
    ...(outcome === 'ok' ? {} : { error: String(r?.message || r?.error || r?.status || outcome) }),
  };
}

/**
 * The daily visit: every connected website gets its switch again. Off, the
 * website closes whatever came back on; the platform logs it. Never throws for
 * one site.
 */
export async function runCommentsConfigTick(pool, log = () => {}, deps = {}) {
  const summary = { sites: 0, ok: 0, comments_on: 0, enforced: 0, closed: 0, settings_fixed: 0, old_plugin: 0, not_connected: 0, failed: 0 };
  const sites = (await pool.request().query(BOOKING_SYNC_SITES_SQL)).recordset || [];
  summary.sites = sites.length;
  for (const site of sites) {
    try {
      const r = await pushSiteCommentsConfig(pool, site, { ...deps, source: 'daily_check', log });
      if (r.outcome === 'ok') {
        summary.ok += 1;
        if (r.allowComments) summary.comments_on += 1;
        if (r.enforced.changed) {
          summary.enforced += 1;
          summary.closed += r.enforced.closed;
          summary.settings_fixed += r.enforced.settingsFixed.length;
        }
      } else if (r.outcome === 'plugin_too_old') summary.old_plugin += 1;
      else if (r.outcome === 'site_not_connected') summary.not_connected += 1;
      else summary.failed += 1;
    } catch (err) {
      summary.failed += 1;
      log(`[commentsConfig] ${site.domain || site.site_id}: ${err?.message}`);
    }
  }
  return summary;
}

/** The last few log rows for one website, newest first. */
export async function recentCommentsLog(pool, { tenantId, siteId, limit = 5 }) {
  try {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('limit', sql.Int, limit)
      .query(`
        SELECT TOP (@limit) source, outcome, allow_comments, settings_fixed, closed_count, detail_plain, by_label, happened_at
          FROM arion.site_comments_log
         WHERE tenant_id = @tenantId AND site_id = @siteId
         ORDER BY happened_at DESC, log_id DESC`);
    return r.recordset || [];
  } catch (err) {
    console.warn(`[commentsConfig] could not read the log for site ${siteId}: ${err?.message}`);
    return [];
  }
}

export default {
  allowCommentsOf, outcomeOf, enforcedOf, detailOf, writeCommentsLog,
  pushSiteCommentsConfig, runCommentsConfigTick, recentCommentsLog,
};
