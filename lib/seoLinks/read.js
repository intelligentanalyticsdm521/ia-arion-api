// lib/seoLinks/read.js - what the pages read from our link checks
// (arion.seo_link_snapshot and arion.seo_link_strength, migration 083).
// Nothing here buys or writes. Every read is guarded on the table being there
// (OBJECT_ID), so a database without 083 answers "no check yet".
//
//   readStrengths(pool, domains, ids)   our link strength per website (latest day),
//                                       only for websites this site's own link
//                                       checks read (scoped by business and site)
//   withLinkStrength(pool, site, list)  a competitor list with competitor.linkStrength
//                                       filled, plus the site's own (ourLinkStrength)
//   readOwnLinks(pool, { site })        the site's own latest check (the
//                                       Competitors "Sites linking to you" card)
//   readBacklinkWatch(pool, ...)        new and lost linking websites in a window
//                                       (Market Monitor's Backlink Watch)
//   readSiteLinks(pool, { site })       everything for GET /seo/competitors/links
//   readAuditDomain(pool, { site })     the Site Audit "Link strength (ours)" card

import sql from 'mssql';
import { STRENGTH_LABEL, STRENGTH_WORDS, STRENGTH_FORMULA_VERSION } from './strength.js';
import { bareDomain } from './diff.js';
import { feedIntervalDays, nextCheckDay, BING_LINK_DAYS } from './plan.js';

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));
const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

async function has083(pool) {
  const r = await pool.request().query(`/* seoLinks:has083 */
    SELECT ok = CASE WHEN OBJECT_ID('arion.seo_link_snapshot', 'U') IS NOT NULL AND OBJECT_ID('arion.seo_link_strength', 'U') IS NOT NULL THEN 1 ELSE 0 END`);
  return Number(r.recordset?.[0]?.ok) === 1;
}

/**
 * domain -> { strength, referringDomains, links, checkedOn, source } (latest
 * scored day). The score is one comparison across every website we check, but
 * a site is answered only for the websites ITS OWN link checks read (the
 * EXISTS names the business and the site).
 */
export async function readStrengths(pool, domains, { tenantId, siteId } = {}) {
  const list = [...new Set((domains || []).map(bareDomain).filter(Boolean))].slice(0, 200);
  const out = new Map();
  if (!list.length || !tenantId || !siteId || !(await has083(pool))) return out;
  const req = pool.request().input('tenantId', sql.UniqueIdentifier, tenantId).input('siteId', sql.UniqueIdentifier, siteId);
  list.forEach((d, i) => req.input(`d${i}`, sql.NVarChar(253), d));
  const r = await req.query(`/* seoLinks:strengths */
    SELECT domain, checked_for, strength, referring_domains, links, source
      FROM (SELECT s.domain, s.checked_for, s.strength, s.referring_domains, s.links, s.source,
                   ROW_NUMBER() OVER (PARTITION BY s.domain ORDER BY s.checked_for DESC) AS rn
              FROM arion.seo_link_strength s
             WHERE s.domain IN (${list.map((_, i) => `@d${i}`).join(', ')})
               AND EXISTS (SELECT 1 FROM arion.seo_link_snapshot k
                            WHERE k.tenant_id = @tenantId AND k.site_id = @siteId AND k.domain = s.domain)) x
     WHERE rn = 1`);
  for (const row of r.recordset || []) {
    out.set(String(row.domain).toLowerCase(), {
      strength: Number(row.strength), referringDomains: Number(row.referring_domains), links: Number(row.links),
      checkedOn: ymd(row.checked_for), source: row.source,
    });
  }
  return out;
}

/**
 * A competitor list (any shape with domain or url) with our link strength on
 * each: competitor.linkStrength (a number, or null for a dash), plus
 * linkStrengthCheckedOn and referringDomains. Never a vendor's score.
 */
export async function withLinkStrength(pool, site, competitors = []) {
  const domainOf = (c) => bareDomain(c?.domain || c?.url || c?.competitor);
  const own = bareDomain(site?.domain);
  const map = await readStrengths(pool, [own, ...competitors.map(domainOf)], { tenantId: site?.tenant_id, siteId: site?.site_id });
  const ours = map.get(own) || null;
  return {
    competitors: competitors.map((c) => {
      const s = map.get(domainOf(c)) || null;
      return { ...c, linkStrength: s ? s.strength : null, linkStrengthCheckedOn: s ? s.checkedOn : null, referringDomains: s ? s.referringDomains : null };
    }),
    ourLinkStrength: ours ? ours.strength : null,
    ourLinkStrengthCheckedOn: ours ? ours.checkedOn : null,
    linkStrengthLabel: STRENGTH_LABEL,
    linkStrengthFormula: { version: STRENGTH_FORMULA_VERSION, words: STRENGTH_WORDS },
  };
}

/**
 * The site's own latest finished check (the feed's before Bing's):
 * { checkedOn, referringDomains, links, newDomains, lostDomains, diffKnown, source, linkStrength } or null.
 * @param {{ siteId?, site? }} args  the site id, or the site row
 */
export async function readOwnLinks(pool, { siteId, site } = {}) {
  const id = siteId || site?.site_id;
  if (!id || !(await has083(pool))) return null;
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, id)
    .query(`/* seoLinks:own_latest */
      SELECT TOP 1 tenant_id, domain, source, checked_for, referring_domains, links, new_referring_domains, lost_referring_domains
        FROM arion.seo_link_snapshot
       WHERE site_id = @siteId AND is_own = 1 AND referring_domains IS NOT NULL
       ORDER BY CASE WHEN source = N'feed' THEN 0 ELSE 1 END, checked_for DESC`);
  const row = r.recordset?.[0];
  if (!row) return null;
  const own = String(row.domain).toLowerCase();
  const strength = (await readStrengths(pool, [own], { tenantId: row.tenant_id, siteId: id })).get(own) || null;
  return {
    checkedOn: ymd(row.checked_for),
    referringDomains: Number(row.referring_domains),
    links: row.links == null ? null : Number(row.links),
    // null when not knowable (a first check has nothing to compare with; a cut
    // list cannot say what was lost): the card says so instead of printing 0.
    newDomains: row.new_referring_domains == null ? null : Number(row.new_referring_domains),
    lostDomains: row.lost_referring_domains == null ? null : Number(row.lost_referring_domains),
    diffKnown: row.new_referring_domains != null,
    source: row.source,
    linkStrength: strength ? strength.strength : null,
    dataSource: 'ours',
  };
}

/**
 * Market Monitor's Backlink Watch from our checks of the site's own domain:
 * { new: [...], lost: [...], totals } in the shape the page reads, or null when
 * no check of ours is on file (the caller then reads the earlier table).
 */
export async function readBacklinkWatch(pool, { site, windowDays = 30 }) {
  if (!site?.site_id || !(await has083(pool))) return null;
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, site.site_id)
    .query(`/* seoLinks:watch */
      SELECT source, checked_for, referring_domains, new_domains_json, lost_domains_json
        FROM arion.seo_link_snapshot
       WHERE site_id = @siteId AND is_own = 1 AND referring_domains IS NOT NULL
       ORDER BY checked_for DESC`);
  const rows = r.recordset || [];
  if (!rows.length) return null;
  // One source for the whole window: the feed's when it has checked the site, else Bing's.
  const source = rows.some((x) => x.source === 'feed') ? 'feed' : 'bing';
  const mine = rows.filter((x) => x.source === source);
  const cutoff = new Date(Date.now() - windowDays * 86400000).toISOString().slice(0, 10);
  const inWindow = mine.filter((x) => ymd(x.checked_for) >= cutoff);
  const toRow = (day) => (x) => ({
    referringDomain: x.domain, targetUrl: null, anchorText: null, domainAuthority: null,
    links: x.links ?? null, firstSeen: x.firstSeen || null, lastSeen: null, snapshotDate: day,
  });
  const fresh = [];
  const lost = [];
  for (const x of inWindow) {
    const day = ymd(x.checked_for);
    fresh.push(...(parse(x.new_domains_json) || []).map(toRow(day)));
    lost.push(...(parse(x.lost_domains_json) || []).map(toRow(day)));
  }
  return {
    new: fresh,
    lost,
    totals: { active: Number(mine[0].referring_domains || 0), newThisPeriod: fresh.length, lostThisPeriod: lost.length },
    source,
    lastCheckedOn: ymd(mine[0].checked_for),
    dataSource: 'ours',
  };
}

/** Everything the links panel reads for one site. */
export async function readSiteLinks(pool, { site }) {
  const base = {
    linkStrengthLabel: STRENGTH_LABEL,
    linkStrengthFormula: { version: STRENGTH_FORMULA_VERSION, words: STRENGTH_WORDS },
    feedCadenceDays: feedIntervalDays(site?.seo_addon_tier),
    bingCadenceDays: BING_LINK_DAYS,
    websites: [],
    dataSource: 'ours',
  };
  if (!(await has083(pool))) return base;
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, site.site_id)
    .query(`/* seoLinks:site_latest */
      SELECT domain, is_own, source, checked_for, referring_domains, links, new_referring_domains, lost_referring_domains, domains_complete
        FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY domain, source ORDER BY checked_for DESC) AS rn
                FROM arion.seo_link_snapshot
               WHERE site_id = @siteId AND referring_domains IS NOT NULL) x
       WHERE rn = 1
       ORDER BY is_own DESC, domain`);
  const rows = r.recordset || [];
  const strengths = await readStrengths(pool, rows.map((x) => x.domain), { tenantId: site.tenant_id, siteId: site.site_id });
  const today = new Date().toISOString().slice(0, 10);
  base.websites = rows.map((x) => {
    const s = strengths.get(String(x.domain).toLowerCase()) || null;
    const days = x.source === 'feed' ? base.feedCadenceDays : BING_LINK_DAYS;
    return {
      domain: x.domain,
      isOwn: x.is_own === true || Number(x.is_own) === 1,
      source: x.source,
      checkedOn: ymd(x.checked_for),
      referringDomains: Number(x.referring_domains),
      links: x.links == null ? null : Number(x.links),
      newReferringDomains: x.new_referring_domains == null ? null : Number(x.new_referring_domains),
      lostReferringDomains: x.lost_referring_domains == null ? null : Number(x.lost_referring_domains),
      wholeList: x.domains_complete === true || Number(x.domains_complete) === 1,
      linkStrength: s ? s.strength : null,
      nextCheckOn: nextCheckDay(ymd(x.checked_for), days, today),
    };
  });
  return base;
}

/** The Site Audit's domain card: our link strength and counts, or null (the card hides). */
export async function readAuditDomain(pool, { site }) {
  const own = await readOwnLinks(pool, { siteId: site?.site_id });
  if (!own) return null;
  return {
    linkStrength: own.linkStrength,
    linkStrengthLabel: STRENGTH_LABEL,
    referringDomains: own.referringDomains,
    backlinks: own.links,
    checkedOn: own.checkedOn,
    source: own.source,
    domainTrust: null,
    pagesInGoogle: null,
    expirationDate: null,
  };
}

export default { readStrengths, withLinkStrength, readOwnLinks, readBacklinkWatch, readSiteLinks, readAuditDomain };
