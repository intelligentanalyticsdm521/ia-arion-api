/**
 * lib/websiteBuilder/oliverShop.js — the AI website build's shop products into
 * OLIVER's one shop catalog (SCOPE_AI_WEBSITE_INTERVIEW_2026-11-06, "Shop"):
 * oliver-api POST /internal/shop/products { tenantId, products[] }, the same
 * writer as the owner's own Website > Shop > Products. OLIVER_API_BASE_URL and
 * PLATFORM_INTERNAL_TOKEN, the way the domain checkout reaches OLIVER
 * (lib/websiteBuilder/domainBuy.js billing.checkout).
 *
 * Never throws. Not configured = { ok: false, notConfigured: true, error } in
 * plain words; the build says so and still builds the Shop page.
 */

/**
 * @param {{ tenantId: string, products: Array<{ name, priceCents, description?, imageUrl?, assetId? }> }} a
 * @returns {Promise<{ ok: true, shopKey, created, existing, problems } | { ok: false, error: string, notConfigured?: true }>}
 */
export async function createShopProducts({ tenantId, products }, env = process.env, fetchImpl = fetch) {
  const base = String(env.OLIVER_API_BASE_URL || '').replace(/\/+$/, '');
  const token = String(env.PLATFORM_INTERNAL_TOKEN || '').split(',')[0].trim();
  if (!base || !token) return { ok: false, notConfigured: true, error: 'the shop is not reachable from this server yet' };
  let res;
  try {
    res = await fetchImpl(`${base}/internal/shop/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': token },
      body: JSON.stringify({ tenantId, products }),
      signal: AbortSignal.timeout(30000),
    });
  } catch (e) {
    return { ok: false, error: 'the shop did not answer' };
  }
  const j = await res.json().catch(() => null);
  if (!res.ok) {
    // OLIVER's own sentence when it wrote one for people (403 not in the plan, 400 a bad product); never a status code alone.
    const said = String(j?.message || '').trim();
    return { ok: false, error: said && said.length < 240 ? said.replace(/\.$/, '') : 'the shop could not take them just now' };
  }
  const d = j?.data || {};
  return { ok: true, shopKey: d.shopKey || null, created: d.created || [], existing: d.existing || [], problems: d.problems || [] };
}

export default { createShopProducts };
