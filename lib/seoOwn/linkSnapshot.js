// lib/seoOwn/linkSnapshot.js — the site's own links, as the latest stored
// backlink check left them (arion.se_ranking_backlink_snapshot, written by the
// weekly Market Monitor backlink check).
//
// The defect (scope section 6, item 1): the Competitors page's "Your Domain
// Trust" card read snapshot.domainTrust, which GET /seo never set, so it was a
// dash on every site, beside a vendor score for each competitor. Until our own
// link strength score ships (run 3: referring domains normalised 0-100 across
// our clients and their competitors, labelled ours), the card shows what we
// actually hold: how many sites link to this one on the latest check, how many
// are new and how many were lost, dated. No check on file is said in words.

import sql from 'mssql';
import { readOwnLinks } from '../seoLinks/read.js';

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));

/**
 * { checkedOn, referringDomains, newDomains, lostDomains } or null when no check is on file.
 * OUR link checks first (run 3, lib/seoLinks/read.js: arion.seo_link_snapshot,
 * with links, the source and our link strength added); the earlier tracker's
 * table only while a site has no check of ours (the side by side month).
 */
export async function readOwnLinkSnapshot(pool, { siteId }) {
  const ours = await readOwnLinks(pool, { siteId });
  if (ours) return ours;
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query(`
      WITH latest AS (
        SELECT MAX(snapshot_date) AS d FROM arion.se_ranking_backlink_snapshot WHERE site_id = @siteId
      )
      SELECT checked_on = l.d,
             referring_domains = COUNT(DISTINCT CASE WHEN b.link_status IN (N'active', N'new') THEN b.referring_domain END),
             new_domains = COUNT(DISTINCT CASE WHEN b.link_status = N'new' THEN b.referring_domain END),
             lost_domains = COUNT(DISTINCT CASE WHEN b.link_status = N'lost' THEN b.referring_domain END)
        FROM latest l
        LEFT JOIN arion.se_ranking_backlink_snapshot b
          ON b.site_id = @siteId AND b.snapshot_date = l.d
       GROUP BY l.d`);
  const row = r.recordset?.[0];
  if (!row || !row.checked_on) return null;
  return {
    checkedOn: ymd(row.checked_on),
    referringDomains: Number(row.referring_domains || 0),
    newDomains: Number(row.new_domains || 0),
    lostDomains: Number(row.lost_domains || 0),
  };
}
