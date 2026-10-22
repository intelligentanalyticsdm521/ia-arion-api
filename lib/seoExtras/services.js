// lib/seoExtras/services.js - what the business sells, for the SEO pages
// (Competitor content gap: "a gap counts only if the client sells it"; What to
// do next). Read only, never throws. The same three sources the website
// builder's brand context reads (lib/websiteBuilder/brandContext.js), in the
// same order of trust, without its side effects:
//   1. the business profile's services (platform: services_json)
//   2. the OLIVER price list (oliver.service_offering, active rows)
//   3. the ARION onboarding answers (arion.signup_session questionnaire_json.services)

import sql from 'mssql';
import { getBusinessProfile } from '../../db/platformPool.js';

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** The business's services, de-duplicated (case-insensitive), at most 60. */
export async function servicesOf(pool, { tenantId, siteId }, deps = {}) {
  const out = [];
  const seen = new Set();
  const add = (name) => {
    const n = clean(typeof name === 'string' ? name : name?.name);
    if (n.length < 3 || n.length > 120) return;
    const k = n.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push(n);
  };
  try {
    const profile = await (deps.getBusinessProfile || getBusinessProfile)(tenantId);
    let list = profile?.services_json;
    if (typeof list === 'string') list = JSON.parse(list);
    if (Array.isArray(list)) list.forEach(add);
  } catch { /* the next source */ }
  try {
    const r = await pool.request().input('tenantId', sql.UniqueIdentifier, tenantId)
      .query(`IF OBJECT_ID('oliver.service_offering', 'U') IS NOT NULL
                SELECT TOP 60 name FROM oliver.service_offering WHERE tenant_id = @tenantId AND is_active = 1 ORDER BY sort_order, name`);
    (r.recordset || []).forEach((x) => add(x.name));
  } catch { /* the next source */ }
  try {
    const r = await pool.request().input('tenantId', sql.UniqueIdentifier, tenantId).input('siteId', sql.UniqueIdentifier, siteId)
      .query(`SELECT TOP 1 questionnaire_json FROM arion.signup_session WHERE tenant_id = @tenantId AND site_id = @siteId ORDER BY session_pk DESC`);
    const q = JSON.parse(r.recordset?.[0]?.questionnaire_json || '{}');
    if (Array.isArray(q?.services)) q.services.forEach(add);
  } catch { /* none */ }
  return out.slice(0, 60);
}

export default { servicesOf };
