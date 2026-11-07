#!/usr/bin/env node
/**
 * scripts/dev/interview-eval.mjs — the AI website interview against three
 * sample businesses with scripted owner answers (SCOPE_AI_WEBSITE_INTERVIEW
 * 2026-11-06: "Before it is switched on, run the eval script on 3 sample
 * businesses ... and keep the transcripts; if the questions are weak, use
 * claude-sonnet-5-5 and say so").
 *
 * It runs lib/websiteBuilder/interview.js runInterview exactly as POST
 * /interview does (the same prompt, the same strict parse, the same stop
 * rules), with nothing written anywhere: no database, no usage rows. It prints
 * each question, the quick picks, the scripted answer, the summary (and any
 * line dropped as not the owner's), and the tokens and cost.
 *
 *   node scripts/dev/interview-eval.mjs                       # Haiku 5.5, then Sonnet 5.5
 *   node scripts/dev/interview-eval.mjs --model claude-haiku-5-5
 *   DOTENV_CONFIG_PATH=../arion-api/.env node scripts/dev/interview-eval.mjs
 *
 * The key comes from ANTHROPIC_API_KEY (the environment or the .env the repo's
 * other dev scripts read with dotenv). It never falls back to the Key Vault
 * and it is never printed. Without a key nothing is called.
 */
import 'dotenv/config';
import { runInterview, INTERVIEW_MODEL } from '../../lib/websiteBuilder/interview.js';
import { callAnthropic } from '../../lib/websiteBuilder/anthropicClient.js';

export const SAMPLES = [
  {
    id: 'board-games',
    tier: 'standard',
    pages: ['home', 'services', 'about', 'contact'],
    business: {
      name: 'IA Game Lab', industry: 'Online Board Game Software', kind: 'online',
      services: ['board game retail', 'custom board game software'],
      description: 'As a self proclaimed board game nerd I wanted to find a way to add custom details to the board games my friends and I love, so I started making custom pieces, rule add-ons and companion apps.',
      phone: '(712) 249-7509', email: 'hello@iagamelab.com',
    },
    answers: {
      'board game retail': 'I sell new and used board games, mostly strategy and party games. People order from me online and I ship or they pick up locally.',
      'custom board game software': 'Companion apps and printable add-ons for games people already own: score trackers, custom rule cards and 3D printed pieces.',
      shop: 'Yes, I would like people to buy games and add-on kits right on the website.',
      audience: 'Board game groups, game cafes and families who play every week.',
      difference: 'Everything is tested at our own game nights before I sell it.',
      pictures: 'I have photos of the custom pieces and of our game nights.',
      other: 'Not sure, whatever helps people find the games.',
    },
  },
  {
    id: 'lawn-care',
    tier: 'pro',
    pages: ['home', 'services', 'about', 'contact', 'service-area'],
    business: {
      name: 'Summit Lawn Care', industry: 'Lawn care', kind: 'local service',
      services: ['weekly mowing', 'snow removal', 'aeration'],
      description: 'Family-run lawn care in Ankeny.',
      serviceArea: { cities: ['Ankeny', 'Des Moines', 'Altoona'] },
      phone: '515-555-0142', email: 'office@summitlawn.com', hours: { mon: { open: '08:00', close: '17:00' } },
    },
    answers: {
      'weekly mowing': 'Mowing, trimming and blowing off the drive every week from April to October.',
      'snow removal': 'Driveways and sidewalks cleared after 2 inches of snow, for homes and small businesses.',
      aeration: 'Core aeration in spring or fall, often with overseeding.',
      shop: 'No, we do not sell products.',
      audience: 'Homeowners and a few small businesses.',
      difference: 'Same crew every week and we text before we come.',
      pictures: 'Some before and after photos of lawns.',
      other: 'People usually call or text for a free quote.',
    },
  },
  {
    id: 'accountant',
    tier: 'lite',
    pages: ['home', 'services', 'about', 'contact'],
    business: {
      name: 'Rivers Accounting', industry: 'Accounting', kind: 'professional services',
      services: ['tax preparation', 'bookkeeping', 'payroll'],
      description: 'CPA helping small businesses and families.',
      phone: '515-555-0199', email: 'pat@riversaccounting.com',
    },
    answers: {
      'tax preparation': 'Personal and small business returns, federal and Iowa.',
      bookkeeping: 'Monthly bookkeeping in QuickBooks Online for small businesses.',
      payroll: 'Payroll for businesses with up to 25 employees.',
      shop: 'No shop.',
      audience: 'Small business owners and families around Des Moines.',
      difference: 'You talk to me, the CPA, every time.',
      pictures: 'Just a headshot.',
      other: 'Clients book a free 20 minute call first.',
    },
  },
];

/** The scripted owner's answer to one question. Pure. */
export function scriptedAnswer(sample, turn) {
  const a = sample.answers;
  const text = turn.text.toLowerCase();
  if (turn.topic === 'service') {
    if (turn.service && a[turn.service]) return a[turn.service];
    const named = Object.keys(a).find((k) => !['shop', 'audience', 'difference', 'pictures', 'other'].includes(k) && text.includes(k));
    if (named) return a[named];
  }
  if (turn.topic !== 'shop' && /\b(get started|start with|sign up|book|reach you|contact you|how do (new )?(customers|clients|people))\b/.test(text)) return a.other;
  return a[turn.topic] || a.other;
}

export async function runSample(sample, model, callModel = callAnthropic) {
  const messages = [];
  const usage = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const lines = [];
  for (let i = 0; i < 8; i++) {
    let last = null;
    const out = await runInterview({ business: sample.business, pages: sample.pages, messages, tier: sample.tier, costUsd: usage.costUsd }, {
      model,
      callModel: async (a) => { const r = await callModel(a); last = r; return r; },
      logUsage: async (u) => { usage.calls += 1; usage.inputTokens += u.inputTokens; usage.outputTokens += u.outputTokens; usage.costUsd += u.costUsd || 0; },
    });
    if (out.error) lines.push(`  (the model's answer was not used: ${out.error}${last?.text ? `; it said: ${String(last.text).slice(0, 160)}` : ''})`);
    const t = out.turn;
    if (t.kind === 'question') {
      const answer = scriptedAnswer(sample, t);
      lines.push(`  Q${out.asked + 1} [${t.topic}${t.service ? `: ${t.service}` : ''}] ${t.text}${t.choices.length ? `  picks: ${t.choices.join(' | ')}` : ''}${t.upsell ? `  UPSELL: ${t.upsell.text}` : ''}`);
      lines.push(`     owner: ${answer}`);
      messages.push({ from: 'argus', text: t.text }, { from: 'owner', text: answer });
      continue;
    }
    lines.push(`  DONE (${t.reason}) after ${out.asked} answer${out.asked === 1 ? '' : 's'}`);
    for (const l of t.summary.lines) lines.push(`   - ${l}`);
    for (const s of t.summary.services) lines.push(`   * ${s.name}: ${s.details}`);
    if (t.summary.shop) lines.push(`   shop: wanted ${t.summary.shop.wanted}, in the plan ${t.summary.shop.allowed}`);
    if (t.summary.notes) lines.push(`   notes: ${t.summary.notes}`);
    if (out.dropped?.length) lines.push(`   dropped as not the owner's: ${out.dropped.map((d) => JSON.stringify(d)).join('; ')}`);
    break;
  }
  lines.push(`  cost: ${usage.calls} calls, ${usage.inputTokens} in / ${usage.outputTokens} out tokens, $${usage.costUsd.toFixed(5)}`);
  return { lines, usage };
}

async function main() {
  const at = process.argv.indexOf('--model');
  const models = at > 0 ? [process.argv[at + 1]] : [INTERVIEW_MODEL, 'claude-sonnet-5-5'];
  if (!String(process.env.ANTHROPIC_API_KEY || '').trim()) {
    console.log('No ANTHROPIC_API_KEY for this script (environment or .env). Nothing was called.');
    return;
  }
  for (const model of models) {
    console.log(`\n==== ${model} ====`);
    let total = 0;
    for (const s of SAMPLES) {
      console.log(`\n${s.business.name} (${s.id}, ARION ${s.tier})`);
      const r = await runSample(s, model);
      console.log(r.lines.join('\n'));
      total += r.usage.costUsd;
    }
    console.log(`\n${model}: $${total.toFixed(5)} for the three interviews`);
  }
}

if (String(process.argv[1] || '').replace(/\\/g, '/').endsWith('scripts/dev/interview-eval.mjs')) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
