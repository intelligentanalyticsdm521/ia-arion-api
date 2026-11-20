// lib/render/kitLogo.js - the brand kit's logo, carried INSIDE a render job.
//
// D-RENDER-LOGO-BROKEN (20 Nov 2026, the first reel made on production for Cold Start Test Co):
// the end screen showed a broken-picture mark where the logo belongs. The render page reads a
// picture with a cross-site fetch (Portal design/ui/exporters.ts toDataUrl); from the render
// server's browser the logo's address does not allow that, so the picture stayed a link and the
// drawing had nothing to show.
//
// So arion reads the logo itself (server to server, no browser rule in the way) and hands it to
// the page as data. A logo that cannot be read, is not a picture, or is too big is LEFT OUT
// (logo_url null): a reel with no logo, never one with a broken mark.

export const MAX_LOGO_BYTES = 1_500_000;
const PICTURE = /^image\/(png|jpeg|jpg|webp|gif|svg\+xml)$/i;

/** The kit with its logo as data (or without a logo). Never throws; never changes the kit it was given. */
export async function withInlineLogo(kit, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  if (!kit || typeof kit !== 'object') return kit ?? null;
  const url = typeof kit.logo_url === 'string' ? kit.logo_url.trim() : '';
  if (!url || url.startsWith('data:')) return kit;
  const without = { ...kit, logo_url: null };
  if (!/^https:\/\//i.test(url)) return without;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return without;
    const type = String(res.headers?.get?.('content-type') || '').split(';')[0].trim();
    if (!PICTURE.test(type)) return without;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_LOGO_BYTES) return without;
    return { ...kit, logo_url: `data:${type};base64,${buf.toString('base64')}` };
  } catch (err) {
    console.warn(`[kit-logo] the logo could not be read, so the picture is made without it: ${err?.message}`);
    return without;
  }
}

export default { MAX_LOGO_BYTES, withInlineLogo };
