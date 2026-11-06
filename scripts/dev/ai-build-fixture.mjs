// scripts/dev/ai-build-fixture.mjs — writes the site the AI website builder
// makes from every emitter's documented example (no model, no database), for
// the Portal's test that Website Studio reads and compiles it
// (Portal test/fixtures/ai-build-site.json, test/ai-website-build.test.mjs).
//   node scripts/dev/ai-build-fixture.mjs > ../aw-portal/test/fixtures/ai-build-site.json
import { getEmitter } from '../../lib/websiteBuilder/emitterRegistry.js';
import { buildStudioSite, pagePlan, PAGE_BLOCKS } from '../../lib/websiteBuilder/studioAdapter.js';
import { suggestAccents } from '../../lib/websiteBuilder/looks.js';

const colors = { primary: '#14532D', secondary: '#F59E0B', accent: '#65A30D' };
const plan = pagePlan({ services: ['Deep Plant Cleaning', 'Warehouse Floor Care', 'Office Janitorial'], picked: ['home', 'services', 'about', 'contact', 'reviews', 'service-area', 'blog'] });
const blocksByPage = {};
for (const p of plan) blocksByPage[p.id] = (PAGE_BLOCKS[p.kind] || []).map((kind) => ({ kind, block: getEmitter(kind).validate(getEmitter(kind).example).data }));
// The gallery has no page of its own; it rides on Home here so the fixture has every emitter.
blocksByPage.home.push({ kind: 'gallery', block: getEmitter('gallery').validate(getEmitter('gallery').example).data });
const site = buildStudioSite({
  name: 'Cedar Ridge', lookId: process.argv[2] || 'bold', colors, accents: suggestAccents(colors), plan, blocksByPage,
  contact: { phone: '(319) 555-0142', email: 'hello@cedarridge.example', address: '115 16th Ave SW, Cedar Rapids, IA', hours: 'Mon to Fri, 8am to 5pm' },
  social: [{ network: 'facebook', href: 'https://facebook.com/cedarridge' }], serviceArea: { kind: 'list', cities: ['Cedar Rapids', 'Iowa City'] },
  siteId: 'fixture', tagline: 'Industrial cleaning, overnight',
});
process.stdout.write(`${JSON.stringify(site, null, 1)}\n`);
