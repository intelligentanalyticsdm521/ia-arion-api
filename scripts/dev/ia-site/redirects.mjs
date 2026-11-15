// scripts/dev/ia-site/redirects.mjs: the redirect map for the new Intelligent Analytics site
// (knowledge-base/projects/IA_SITE_COPY_2026-11-13.md section 6, which supersedes the 11 Nov
// inventory's targets; the two Rank Math redirects from the runbook's site notes). Entered in
// SEO > Redirects & 404s; a static publish writes them into the site's .htaccess.
//
// Rows marked [Brandon decides] use the copy's recommended target until he answers.

const TRACKS = { brand: ['website-strategy', 'seo-strategy', 'lead-generation-strategy', 'digital-brand-audit'], foundation: ['process-mapping', 'workflow-design', 'operations-audit', 'portal-strategy'], clarity: ['data-strategy', 'kpi-framework', 'reporting-design'], engine: ['tech-stack-assessment', 'integration-planning', 'automation-strategy', 'microsoft-solutions'] };

const r = (from, to, note) => ({ from, to, code: 301, ...(note ? { note } : {}) });

export const REDIRECTS = [
  // Rank Math (runbook site notes): both kept.
  r('/book-a-call', 'https://book.getida.ai/intelligent-analytics/'),
  // /sharethelove went to /spreadthelove, which has no page on the old site either (404 on the live
  // site, in no sitemap, 14 Nov 2026). Both go to the home page, temporarily (302), until Brandon names
  // a target or approves a page: no chain, nothing invented.
  { from: '/sharethelove', to: '/', code: 302, note: '[Brandon: a target or a page for /spreadthelove]' },
  { from: '/spreadthelove', to: '/', code: 302, note: '[Brandon: a target or a page for /spreadthelove]' },
  // Consulting hub and tracks: prefix swap to Build Your Business, one hop.
  r('/ia-consulting/', '/build-your-business/'),
  ...Object.entries(TRACKS).flatMap(([t, engs]) => [
    r(`/ia-consulting/build-your-${t}/`, `/build-your-business/${t}/`),
    ...engs.map((e) => r(`/ia-consulting/build-your-${t}/${e}/`, `/build-your-business/${t}/${e}/`)),
  ]),
  // One pricing page for all three ways to work (/pricing/ itself is a real page now).
  r('/ia-consulting/pricing-consulting/', '/pricing/'),
  r('/ia-consulting/pricing/', '/pricing/'),
  r('/get-started/', '/contact/'),
  // A post links to /blog/, which is a 404 on the live site too (15 Nov 2026). It goes to the posts' landing page;
  // entered before Bring posts over from WordPress, so the import points that link straight at /insights/.
  r('/blog/', '/insights/'),
  // FORGE: IDA's product; IA does one-of-a-kind builds.
  r('/platforms/forge/', 'https://getida.ai/products/#forge', '[Brandon decides]'),
  r('/platforms/forge/forge-pricing/', 'https://getida.ai/pricing/#forge', '[Brandon decides]'),
  r('/platforms/forge/custom-apps/', '/services/custom-software/'),
  r('/platforms/forge/integrations/', '/services/integrations/'),
  // The software pages go to getida.ai (11 Nov inventory, unchanged by the copy).
  r('/platforms/', 'https://getida.ai/products/'),
  r('/platforms/arion-pricing/', 'https://getida.ai/pricing/#arion'),
  ...[
    ['argus', ['argus-pricing', 'automation-engine', 'system-orchestration']],
    ['arion', ['arion-pricing', 'hosting', 'lead-capture', 'seo-tools', 'website-builder']],
    ['oliver', ['customer-portals', 'employee-portals', 'oliver-pricing', 'payments-invoicing', 'workflows']],
    ['spark', ['crm', 'email-sms-marketing', 'lead-generation', 'spark-pricing']],
    ['stella', ['anomaly-detection', 'business-reporting', 'database-management', 'kpi-dashboards', 'stella-pricing']],
  ].flatMap(([prod, subs]) => [
    r(`/platforms/${prod}/`, `https://getida.ai/products/#${prod}`),
    ...subs.map((s) => r(`/platforms/${prod}/${s}/`, s.endsWith('-pricing') ? `https://getida.ai/pricing/#${prod}` : `https://getida.ai/products/#${prod}`)),
  ]),
].map(({ note, ...x }) => x);

export default { REDIRECTS };
