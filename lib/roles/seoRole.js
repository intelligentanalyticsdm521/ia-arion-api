// lib/roles/seoRole.js - ARION's SEO role (arion.seo) as a role run
// (lib/roles/runRole.js).
//
// The role is in the catalog as coming soon (platform-api migration 060: state
// planned, catalog availability coming_soon), so no business can switch it on
// and the plan answer refuses it before anything is read. Its playbook (read
// the SEO reports, fix page wording and keywords, seasonal banners; every page
// change always asks) is the SEO in-house build that follows this one in
// Brandon's build order (SCOPE_PLATFORM_AGENTS section 0). Until it is built,
// a flow that reaches it answers plainly and does nothing: never a draft, never
// a spend, never a page change.
export const ROLE_KEY = 'arion.seo';

export const WORDS = Object.freeze({
  comingSoon: "ARION's SEO role is coming soon, so nothing was done. Your pages were not changed.",
  out: () => '',
  nothing: "ARION's SEO role is coming soon, so nothing was done.",
});

export function makeSeoRunner() {
  return {
    roleKey: ROLE_KEY,
    agentKey: 'arion',
    outcomeWord: 'published',
    words: { out: WORDS.out, nothing: WORDS.nothing },
    async job() { return { ok: false, off: true, words: WORDS.comingSoon }; },
    async draft() { return { nothing: WORDS.comingSoon }; },
    async states(_ctx, refs) { return refs.map((ref) => ({ ref, state: 'rejected', result: null })); },
    async publish() { return { ok: true }; },
  };
}

export default { ROLE_KEY, WORDS, makeSeoRunner };
