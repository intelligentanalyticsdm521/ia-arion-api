// lib/sitePublish/shopContext.js - the shop a Website Studio site sells from, for the server compile
// (D-SCHEDULED-PUBLISH-HAS-NO-SHOP, found 26 Nov 2026).
//
// The Portal's Shop, Product, Cart button and Donate widgets learn which shop they sell from from a module
// value the Studio sets in the browser (design/shopContext, loaded from OLIVER: useShopContextLoader). A
// publish made on a schedule has no browser, so arion-api reads the same facts itself:
//   shop key + gift name  oliver.shop_settings of the business (same database; arion already reads oliver.* for
//                         booking pages and services), the name the way OLIVER's GET /shop/status says it
//                         (gift name, else the business's name: core.tenants.full_name here; OLIVER's own preferred
//                         business name lives in the platform database, which a scheduled publish does not open, and
//                         the Donate widget says "the cause" when there is no name at all)
//   public address        OLIVER_PUBLIC_API_URL, else OLIVER_API_BASE_URL (https, as freeSites/overlay reads it)
//   products              GET <address>/public/shop/<key>, the read the Studio makes, so the page carries the
//                         products for visitors without scripts; best effort (the page's own script reads them
//                         when it loads)
// A business with no shop (no row, no key) or no public address: null, and the widgets keep their "opening
// soon" words, which is true.
//
// Never throws on the products read. A failed settings read throws to the caller, which publishes without a shop
// and says so (serverCompile.compileForSchedule).

import sql from 'mssql';

const SHOP_KEY = /^shp_[a-f0-9]{20}$/;

/** The public OLIVER address, https only, no trailing slash; '' when the environment names none. PURE. */
export function publicBase(env = process.env) {
  for (const u of [env.OLIVER_PUBLIC_API_URL, env.OLIVER_API_BASE_URL]) {
    const v = String(u || '').trim().replace(/\/+$/, '');
    if (/^https:\/\/[^\s"'<>]+$/.test(v)) return v;
  }
  return '';
}

/**
 * @returns {Promise<{ shopKey: string, apiBase: string, orgName: string|null, products: object[]|null } | null>}
 */
export async function shopFor(pool, tenantId, { env = process.env, fetchImpl = fetch } = {}) {
  const r = await pool.request().input('t', sql.UniqueIdentifier, tenantId).query(
    `SELECT TOP 1 s.shop_key, s.donation_org_name,
            NULLIF(t.full_name, '') AS business_name
       FROM oliver.shop_settings s
       LEFT JOIN core.tenants t ON t.tenant_id = s.tenant_id
      WHERE s.tenant_id = @t`);
  const row = r.recordset?.[0];
  const key = String(row?.shop_key || '');
  const apiBase = publicBase(env);
  if (!SHOP_KEY.test(key) || !apiBase) return null;
  let products = null;
  try {
    const res = await fetchImpl(`${apiBase}/public/shop/${key}`, { signal: AbortSignal.timeout(8000) });
    if (res?.ok) {
      const j = await res.json();
      if (Array.isArray(j?.data?.products)) products = j.data.products;
    }
  } catch { /* the page's own script reads the products when it loads */ }
  return { shopKey: key, apiBase, orgName: String(row.donation_org_name || '').trim() || row.business_name || null, products };
}

export default { publicBase, shopFor };
