// scripts/dev/ia-site/askIda.mjs: the Ask IDA chat bubble on the Intelligent Analytics site (Brandon,
// 15 Nov 2026: "for the Intelligent Analytics I completely forgot we need Ask IDA chat on there too").
// Pure: the code that goes in Settings > Publishing > Tracking & scripts > code before </body>.
//
// It is IDA's own chat, the same bubble getida.ai carries (lib/askIda/askIdaWidget.js): IDA AI's look and
// mark, bottom right, IDA Basic, answering from LUMEN's public demo API (/api/v1/ida-demo). What this site adds:
//   * site 'intelligentanalyticsdm.com', sent with every call: LUMEN answers as IDA AI on Intelligent
//     Analytics' behalf, from this site's own pages (LUMEN services/ida/demo/site-knowledge/
//     intelligentanalyticsdm.com.json, generated from design.mjs), its booking link and its phone. Never a
//     price ("priced after a discovery call" and Book a call), never an email address, no made-up demo business.
//   * Its own greeting (ASK_IDA_GREETING), quiet, no hype.
//   * Book a call in place of Start free, everywhere in the chat and under its greeting (this site never
//     says Start free; new clients book a call, the header's own button).
//   * The open chat keeps the top of the screen clear (ASK_IDA_TOP), so it never covers the header and
//     its Book a call. Closed, the bubble sits bottom right, far from the header.
// The API accepts this site: its CORS list holds intelligentanalyticsdm.com (LUMEN settings demo.origins,
// MARKETING_ORIGINS), and any localhost outside production.
// When this site's words change: re-run LUMEN scripts/demo/build-site-knowledge.mjs and commit its JSON.

import { askIdaEmbed } from '../../../lib/askIda/askIdaWidget.js';
import { BOOK } from './design.mjs';

/** The local dev LUMEN demo API (the getida.ai dev seed's default too). */
// The review LUMEN (4011) serves the site key and IDA AI's mark; the old voice-demo LUMEN on 4111 has neither (15 Nov 2026).
export const ASK_IDA_DEV_API = 'http://localhost:4011/api/v1/ida-demo';

/**
 * The public Ask IDA API both marketing sites call in production: demo-api.getida.ai, the same address as
 * getida.ai's launch (scripts/getida-site/launch-getida-site.mjs ASK_IDA_DEFAULT). It is a custom name on
 * the LUMEN app that hosts the public demo (app-lumen-api-uat: knowledge-base/projects/
 * SCOPE_UAT_ENVIRONMENT_2026-11-11.md "DNS names", RUNBOOK_GETIDA_GO_LIVE_2026-11-10.md), so a LUMEN change
 * to Ask IDA reaches the sites when it is deployed there.
 */
export const ASK_IDA_PUBLIC_API = 'https://demo-api.getida.ai/api/v1/ida-demo';

/** The site key LUMEN answers for (LUMEN services/ida/demo/sites.js). */
export const ASK_IDA_SITE = 'intelligentanalyticsdm.com';

/** The chat's first line on this site (the brief, 15 Nov 2026). */
export const ASK_IDA_GREETING = "Hi, I'm IDA. Ask me about Intelligent Analytics' services or booking a discovery call.";

/**
 * px the open chat keeps clear at the top: the header is 14 px + about 40 px (logo, menu, Book a call) +
 * 14 px, about 68 px; 88 leaves room for its shadow line and a little air.
 */
export const ASK_IDA_TOP = 88;

/** The site's next step in the chat: Book a call, the same address as the header button. */
export const ASK_IDA_CTA = Object.freeze({ label: 'Book a call', href: BOOK });

/** The code before </body> for the Intelligent Analytics site. */
export function iaAskIdaBody(api = ASK_IDA_DEV_API) {
  // No Aqua ring: the IA site's approved effects are the quiet set (1, 2, 4, 5, 6); the ring is getida.ai's bold effect 12.
  return askIdaEmbed({ api, top: ASK_IDA_TOP, cta: ASK_IDA_CTA, site: ASK_IDA_SITE, greeting: ASK_IDA_GREETING, ring: false });
}

export default { iaAskIdaBody, ASK_IDA_DEV_API, ASK_IDA_PUBLIC_API, ASK_IDA_SITE, ASK_IDA_GREETING, ASK_IDA_TOP, ASK_IDA_CTA };
