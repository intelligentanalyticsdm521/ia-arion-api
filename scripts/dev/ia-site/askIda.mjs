// scripts/dev/ia-site/askIda.mjs: the Ask IDA chat bubble on the Intelligent Analytics site (Brandon,
// 15 Nov 2026: "for the Intelligent Analytics I completely forgot we need Ask IDA chat on there too").
// Pure: the code that goes in Settings > Publishing > Tracking & scripts > code before </body>.
//
// It is IDA's own chat, the same bubble getida.ai carries (lib/askIda/askIdaWidget.js): IDA AI's look,
// bottom right, IDA Basic, answering from LUMEN's public demo API (/api/v1/ida-demo). What this site adds:
//   * Book a call in place of Start free, everywhere in the chat and under its greeting (this site never
//     says Start free; new clients book a call, the header's own button).
//   * The open chat keeps the top of the screen clear (ASK_IDA_TOP), so it never covers the header and
//     its Book a call. Closed, the bubble sits bottom right, far from the header.
//
// THE LIMIT (found 15 Nov 2026): the demo API takes no business, brand or site to answer about. The bubble
// sends only the question (and a visit id); the visit records the page's origin, which picks the Portal a
// Start free link opens, and nothing else. Its answers are about IDA AI (products, plans, prices: the
// getida.ai copy, LUMEN services/ida/demo/site-answers.json, on the builds that have it) and about the
// made-up demo business. So on this site it answers as IDA AI about IDA AI. Questions about Intelligent
// Analytics' consulting, booking a call or this site's pages get IDA's fixed "I only know this demo
// business" line, or (when its IDA Advanced step runs) a polite no, since its prompt says "Talk only about
// this business and what IDA does" (LUMEN services/ida/demo/answer.js), until the API learns this site's
// copy. The Book a call button is always there under the greeting.
// The API already accepts this site: its CORS list holds intelligentanalyticsdm.com (LUMEN settings
// demo.origins, MARKETING_ORIGINS), and any localhost outside production.

import { askIdaEmbed } from '../../../lib/askIda/askIdaWidget.js';
import { BOOK } from './design.mjs';

/** The local dev LUMEN demo API (the getida.ai dev seed's default too). */
export const ASK_IDA_DEV_API = 'http://localhost:4111/api/v1/ida-demo';

/**
 * px the open chat keeps clear at the top: the header is 14 px + about 40 px (logo, menu, Book a call) +
 * 14 px, about 68 px; 88 leaves room for its shadow line and a little air.
 */
export const ASK_IDA_TOP = 88;

/** The site's next step in the chat: Book a call, the same address as the header button. */
export const ASK_IDA_CTA = Object.freeze({ label: 'Book a call', href: BOOK });

/** The code before </body> for the Intelligent Analytics site. */
export function iaAskIdaBody(api = ASK_IDA_DEV_API) {
  return askIdaEmbed({ api, top: ASK_IDA_TOP, cta: ASK_IDA_CTA });
}

export default { iaAskIdaBody, ASK_IDA_DEV_API, ASK_IDA_TOP, ASK_IDA_CTA };
