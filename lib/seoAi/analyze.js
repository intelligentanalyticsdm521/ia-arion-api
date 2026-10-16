// lib/seoAi/analyze.js — one engine's answer, read for one business: the
// answer text, whether the business is named and where, whether its pages are
// cited, how it is spoken of, which competitors are named or cited, and our
// visibility score. Pure: the parser, the finder and the formula together, so
// the runner stores exactly what this answers.

import { parseAnswer, citesAny, sameSite } from './citations.js';
import { findMentions, sentimentOf, brandVariantsOf } from './mentions.js';
import { answerVisibility } from './visibility.js';

/**
 * @param {string} engine  an AI engine key (google_ai_overview, google_ai_mode, chatgpt, gemini, claude)
 * @param {object|null} result  the data feed's result object for the check
 * @param {{ brand: { name?: string|null, domains: string[] }, competitors?: Array<{domain, name?}> }} who
 * @returns {{ shown, answerText, mentioned, position, linked, sentiment, citations, competitorMentions, visibility }}
 */
export function analyzeAnswer(engine, result, who) {
  const parsed = parseAnswer(engine, result);
  const domains = Array.isArray(who?.brand?.domains) ? who.brand.domains : [];
  const found = findMentions(parsed.text || '', who);
  const linked = citesAny(parsed.citations, domains);
  const mentioned = found.brand.mentioned;
  const competitorMentions = found.competitors
    .map((c) => {
      const cited = parsed.citations.some((x) => sameSite(x.domain || x.url, c.domain));
      return { domain: c.domain, name: c.name, mentioned: c.mentioned, cited, count: c.count };
    })
    .filter((c) => c.mentioned || c.cited);
  return {
    shown: parsed.shown,
    answerText: parsed.text,
    mentioned,
    position: found.position,
    linked,
    sentiment: mentioned ? sentimentOf(parsed.text, brandVariantsOf(who?.brand)) || 'neutral' : null,
    citations: parsed.citations,
    competitorMentions,
    visibility: answerVisibility({ mentioned, position: found.position, linked }),
  };
}
