// scripts/dev/getida-site/legal.mjs: the Terms and the Privacy Policy in plain words, one text for
// both brands (LAUNCH_LIST_IDA_2026-11-13 item B).
//
// Brandon, 13 Nov 2026 ("Data terms at relaunch", PLAN_IDA_LAUNCH_2026-11-12): both brands (IDA, and
// the Intelligent Analytics white label) and both sites (getida.ai, intelligentanalyticsdm.com) carry
// the same plain-words data terms: the business owns its data; we never sell it and never share it;
// IDA learns from activity keyed by unique IDs, never names, emails or phone numbers; addresses only
// for location modelling; dental and medical patient details are left out of pooled learning;
// everyone is in by default with an opt-out switch; texting consent is never shared or sold (the
// sentence carriers require, PLAN_AWS_LIMITS_AND_SMS S0); billing follows use; cancel any time.
// No lawyer before launch (his decision, 13 Nov); a lawyer reads it once IDA is scaling.
//
// 16 Nov 2026 (Brandon: "get our terms updated to fix our legality issues and then the other changes for
// our training"; knowledge-base applications-and-legal/TERMS_UPDATE_2026-11-16.md has the change table):
// the customer promises it has the rights to what it puts in (including text made with other AI tools)
// and follows those tools' terms; the business owns its content and IDA gets only the permission it needs
// to run the service; a separate, optional "Help improve IDA" permission, OFF until an owner or admin turns
// it on, lets IDA's own models learn from human-written or human-edited approved writing, de-identified,
// revocable going forward; IDA never trains on outside AI providers' output (their terms forbid it) and
// labels every draft's origin; the AI output disclaimer; the subprocessor list; consultants and agencies.
// Sections carry an `id` where the Portal or another page links to them (legalChunks splits a page there).
//
// Rules: no invented facts (no numbers of days, no addresses, no people), American spelling, no em
// dashes, never "tenant" or "credits". Where a fact is not decided the text says what is true
// without it. Pure: the text is data; legalHtml renders one page's body for Website Studio's Text
// widget, legalMarkdown the same for the knowledge base.

/** The two brands' facts. Each is the brand the person signed up under. */
export const LEGAL_BRANDS = Object.freeze({
  ida: Object.freeze({
    key: 'ida', name: 'IDA AI', product: 'IDA', site: 'getida.ai', siteUrl: 'https://getida.ai',
    who: 'IDA AI makes software that runs a small business in one place: website, marketing, customers, jobs, invoices, payments and books, with AI built in.',
    // IDA AI LLC, an Iowa limited liability company (Certificate of Organization, 13 Nov 2026; Brandon 16 Nov 2026).
    company: 'IDA AI LLC', state: 'Iowa',
    // Who receives the optional "Help improve IDA" permission: the company that makes IDA's models.
    maker: 'IDA AI LLC',
    contact: 'the <a href="/about/#contact">Contact page</a>', contactText: 'the Contact page on getida.ai',
  }),
  ia: Object.freeze({
    key: 'ia', name: 'Intelligent Analytics', product: 'IDA', site: 'intelligentanalyticsdm.com', siteUrl: 'https://intelligentanalyticsdm.com',
    who: 'Intelligent Analytics is a consulting agency. It gives its clients IDA, the software made by its sister company IDA AI, under the Intelligent Analytics name: website, marketing, customers, jobs, invoices, payments and books in one place, with AI built in.',
    company: 'Intelligent Analytics', state: 'Iowa',
    maker: 'IDA AI LLC, the sister company that makes IDA,',
    contact: 'the <a href="/contact/">Contact page</a>', contactText: 'the Contact page on intelligentanalyticsdm.com',
  }),
});

export const UPDATED = 'November 16, 2026';

/** Where the "Help improve IDA" switch is, in the words the app shows (Portal src/components/AccountMenu.tsx). */
export const HELP_IMPROVE_PATH = 'Account menu (top right), then Business settings, then Help improve IDA';

/** The anchor of the "Help improve IDA" section on the Terms page (the Portal's setting links to it). */
export const HELP_IMPROVE_ANCHOR = 'help-improve-ida';

/** Brandon's words (16 Nov 2026, AI hand-off mockup Q6), under Help improve IDA: the brand check is the business's own. */
export const BRAND_CHECK_SENTENCE = "Your brand check learns from the posts you mark on or off brand, for your business only. It is not IDA's shared AI and nothing crosses to another business.";

/** The sentence the phone carriers require, word for word in substance (AWS 10DLC review). */
export const SMS_NO_SHARING = 'We never share or sell mobile phone numbers or text message opt-in consent with anyone, including affiliates, for their marketing or promotions. Everything else this policy says about sharing leaves out text message opt-in data and consent: that is never shared with anyone.';

/**
 * The service providers that handle data for us (the subprocessors), as the code used them on 16 Nov
 * 2026: Anthropic writes text (LUMEN aiWriterCore, ARION content agent / aiCopy / GBP reply drafts,
 * oliver drafting); OpenAI makes pictures (LUMEN imageStudio, ARION imageGen) and turns text into numbers
 * for brand-voice checks (LUMEN voiceMonitor embeddings); no Google model is called with a business's
 * content today (the list says Google is added first if that changes); Azure AI Speech speaks IDA's
 * answers; DataForSEO returns rankings and AI-search answers for the keywords and website a business
 * tracks. Legal text names providers (the subprocessor list); no other customer-facing screen does.
 */
export const SUBPROCESSORS = Object.freeze([
  ['Microsoft Azure', 'hosting, databases and file storage; sending email and texts (Azure Communication Services); IDA\'s spoken voice (Azure AI Speech)'],
  ['Amazon Web Services', 'sending email and texts'],
  ['Hostinger', 'hosting the websites you build and publish in IDA'],
  ['Stripe', 'payments and billing'],
  ['Plaid', 'bank connections'],
  ['Anthropic', 'AI that drafts and plans text, such as posts, emails, website copy and replies'],
  ['OpenAI', 'AI that makes pictures, and that compares your drafts with your brand voice'],
  ['DataForSEO', 'search rankings and AI-search results for the keywords and website address you track (it never receives your customers\' details)'],
]);

/** The learning principle (pooled learning from activity: the opt-out kind), stated the same way everywhere. */
export const LEARNING_PRINCIPLE = (b) => [
  `${b.product} learns from how businesses use it, so it gets better at helping yours. It learns from activity, like which follow-up got a reply or which post brought a visit, linked to each person by a unique ID number. It never learns from your customers' names, email addresses or phone numbers.`,
  'To sort incoming messages (for example, a new job request or a question), it also learns from short pieces of the wording of inquiries, with names, email addresses and phone numbers taken out first.',
  'Addresses are used only to understand places (for example, which towns respond to an offer), never to identify a person.',
  'For dental and medical businesses, patient details are left out of this learning entirely.',
  'What it learns is pooled and stripped of anything that identifies you or your customers. Nothing of yours is ever shown to another business; any comparison you see is drawn from groups of at least 10 businesses, never one.',
  `This learning does not use the posts, articles, emails or website pages you write. Training ${b.product}'s own AI on those takes your separate yes (Help improve ${b.product}).`,
];

/** The Terms of Service, as sections. `id` = the section's anchor on the page. */
export function termsSections(b) {
  return [
    { h: 'The short version', items: [
      `Your business's data is yours. We never sell it and never share it.`,
      `${b.product} learns from activity, never from your customers' names, emails or phone numbers. You can switch that off.`,
      `${b.product} never trains its own AI on your writing unless you turn on Help improve ${b.product}. It is off until you do.`,
      'You promise that what you put in is yours to use, including text you wrote with other AI tools.',
      'AI can get things wrong. Read what it writes before it goes out; you are responsible for what you publish.',
      'You pay for your plan each month and for the extra usage you choose. Cancel any time.',
      `Nothing is sent, posted or charged in your name until you say yes, or until you choose to let ${b.product} do it on its own.`,
    ] },
    { h: 'Who we are', ps: [
      `${b.who} In these terms "we" is ${b.company}, and "you" is the business that signs up. By creating an account or using ${b.product}, you agree to them.`,
    ] },
    { h: 'Your account', ps: [
      'You need to be 18 or older and signing up for a business. Keep your details true and up to date. You are responsible for the people you invite to your account and for what they do in it, and for keeping your sign-in safe. Tell us at once if you think someone got in who should not have.',
    ] },
    { id: 'your-content', h: 'Your content and your rights to it', ps: [
      `You promise that you own, or have permission to use, everything you and your team put into ${b.product}: text, pictures, logos, videos, customer lists and files. That includes text or pictures you made with other AI tools, such as a chatbot, before bringing them in. Using them in ${b.product} must not break anyone else's rights, such as copyright, trademark or privacy.`,
      `If you use other AI tools to make content you bring into ${b.product}, following those tools' terms is up to you. Some AI tools limit how their output may be used; ${b.product} cannot check that for you.`,
      'If someone tells us that content in your account breaks their rights, we may ask you about it and may take it down while it is sorted out.',
    ] },
    { id: 'your-data', h: 'Your data is yours', ps: [
      `Everything you and your team put into the software belongs to you: your customers, messages, quotes, invoices, books, website content, files and settings. The drafts ${b.product} writes for you belong to you too, as between you and us (AI can write similar words for someone else, so others may end up with similar text).`,
      `You give us the permission we need to run the service for you: to store, copy, process, show and send your content only to run the software for you, publish what you tell it to publish, keep it safe, support you, and learn from activity as "How ${b.product} gets smarter" says. This permission is not ownership, and it ends when your content is deleted, except for records the law makes us keep. You can ask for a copy of your data at any time (Account menu, Data &amp; Privacy).`,
      'We never sell your data. We never share your real business data with anyone, except the service providers that run parts of the software for us (named in the Privacy Policy), and only so they can do that job.',
    ] },
    { id: 'how-ida-learns', h: `How ${b.product} gets smarter`, ps: LEARNING_PRINCIPLE(b), items: [
      `Everyone who signs up is included by default. To opt out, tick "Opt out: don't use my data to make ${b.product} smarter" when you review your information at sign-up, or switch it off any time under Settings, then IDA. If you opt out, nothing of yours goes into the pooled learning; IDA still learns your own business, for you alone. Nothing else about your account changes.`,
      'Businesses that were customers before these terms are told before their data is used this way.',
    ] },
    { id: HELP_IMPROVE_ANCHOR, h: `Help improve ${b.product} (optional, off unless you turn it on)`, ps: [
      `${b.product} is building its own AI, so that more of its writing is done by ${b.product} itself. You can help by letting it learn from your business's writing. This is a separate permission from everything above, and it is off until an owner or admin of your business turns it on, under ${HELP_IMPROVE_PATH}. A consultant or agency working in your account cannot turn it on for you.`,
      `When it is on, you give ${b.maker} a non-exclusive, royalty-free permission to use your business's posts, articles, emails and website text, together with how they did (for example visits, replies and engagement), to train and improve ${b.product}'s own AI models. Only text a person on your team wrote, or edited and approved, is used. Names, email addresses, phone numbers and other details that identify you, your team or your customers are taken out first.`,
    ], items: [
      'Never used: text an outside AI wrote that nobody changed, and text that was pasted in from somewhere else as one block, because we cannot tell who wrote it.',
      `Never shown to anyone as yours. ${b.product}'s AI learns ways of writing from many businesses; it is not given your business's facts, prices or customers, and it does not hand your words to another business.`,
      'Never sold.',
      'You can turn it off at any time in the same place. From then on, nothing new of yours is used, and your content is left out of every training run that starts after you turn it off. An AI model already trained cannot unlearn, so models trained while it was on keep what they learned.',
      'The switch shows who turned it on or off and when, and we keep that record.',
      // Brandon, 16 Nov 2026 (AI hand-off mockup, question 6), word for word.
      BRAND_CHECK_SENTENCE,
    ] },
    { id: 'ai-providers', h: `The AI behind ${b.product}`, ps: [
      `Some of ${b.product}'s AI work is done by AI models from outside providers (named in the Privacy Policy). They receive only what a task needs, and under our business agreements with them they do not train their models on your data.`,
      `Their terms do not allow their models' output to be used to build competing AI, so ${b.product} never trains its own models on text those providers wrote. ${b.product} labels every AI draft with where it came from (an outside model, ${b.product}'s own engine, or a person), and only words a person wrote, or edited and approved, can ever be used under Help improve ${b.product}.`,
      `Using ${b.product}'s AI features also means following the providers' usage rules, which come down to the Fair use list below: nothing illegal, harmful, deceptive or abusive.`,
    ] },
    { id: 'ai-work', h: 'AI work and your approval', ps: [
      `${b.product} drafts posts, emails, quotes, website pages and other work and asks before anything is sent, posted or charged, unless you choose to let a piece of work run on its own. You are responsible for what you approve and for what you choose to let run.`,
      `${b.product} is built to write from what you have told it and not to invent facts about your business, such as prices, reviews, results, quotes from people, licenses or awards. Where something is missing, it leaves it out or asks you. Even so, AI can get things wrong and can sound sure when it is wrong, so do not rely on a fact in AI output without checking it. Read what it writes before it goes out, as you would anyone's work.`,
      'You are responsible for what you publish or send, including that it is true, that reviews and testimonials are real, and that it follows the law and the rules of the sites you post to. AI output is not legal, tax, medical or financial advice.',
    ] },
    { id: 'consultants', h: 'Consultants and agencies in your account', ps: [
      `You can let a consultant or agency, such as Intelligent Analytics, work in your ${b.product} account for you. They act for your business and on your instructions, and what they do in your account is treated as done by your business, the same as your own team. Changes they make are marked with their agency's name, so you can see who did what.`,
      `Some things only your business can decide: a consultant or agency cannot turn on Help improve ${b.product} for you. You can end their access at any time. An agency that offers ${b.product} to its own clients has its own agreement with us, and each client's data still belongs to that client.`,
    ] },
    { h: 'Plans, usage and billing', ps: [
      'Plans are billed monthly in advance, through Stripe, at the prices on the Pricing page when you sign up. Some things are billed by use: extra AI usage beyond what your plan includes (the data plans), extra contacts, emails or texts past your plan, postcards, and payment fees on payments you take. You only pay for usage you choose, and the price is shown before you buy. Taxes are added where the law requires.',
      'If we change a price, we tell you by email and in the app before it applies to you. Your current price stays until then.',
    ] },
    { h: 'Cancel any time', ps: [
      'You can cancel a plan, or anything you added to it, at any time in the app (Settings, then Plan &amp; Pricing). It stays on until the end of the month you have paid for, and is not billed again. We do not refund part of a month unless the law requires it. Ask for a copy of your data before you go; after you cancel we keep it for a short time in case you come back, then delete it, except records the law makes us keep, such as billing records.',
    ] },
    { h: 'Texting and email', ps: [
      'Only send texts and marketing emails to people who agreed to get them from your business, and honor STOP and unsubscribe at once (the software does this for you). Each business that texts is registered with the phone carriers under its own name. Do not use purchased lists. We may pause sending that breaks these rules or the carriers\' rules, to protect you and everyone else on the platform.',
      SMS_NO_SHARING,
    ] },
    { id: 'fair-use', h: 'Fair use', items: [
      'No spam, scams, or anything illegal, hateful or misleading.',
      'No fake reviews or testimonials, no pretending to be another person or business, and nothing made to fool people about who wrote it or what is real.',
      'No using the AI to harm or harass anyone, to make sexual content involving minors, to help make weapons or malware, or to make decisions about people\'s jobs, loans, housing or health without a person reviewing them.',
      `No trying to get around the AI's safety limits, and no using ${b.product} to build a competing AI or to copy the AI providers' models.`,
      'No use from a country under U.S. trade sanctions, or by anyone on a U.S. restricted list.',
      'No breaking into, overloading or copying the software, or reselling it without an agreement with us (agencies: see Consultants and agencies in your account).',
      'Content you publish must be yours to publish.',
    ] },
    { h: 'The service', ps: [
      'We work to keep the software running and your data safe, but no service is perfect, and we provide it as it is. To the extent the law allows, we are not responsible for lost profits or indirect losses, and our total responsibility to you is limited to what you paid us in the 12 months before the problem.',
      'You are responsible for claims that come from content you put in or publish, or from using the software against these terms, and you agree to cover our costs from those claims.',
      'We may change or improve features. If we remove something you pay for, we tell you first.',
    ] },
    { h: 'Changes to these terms', ps: [
      `If we change these terms in a way that matters, we tell you by email and in the app before the change applies. Using the software after that means you accept the new terms. A change to these terms never turns Help improve ${b.product} on for you.`,
    ] },
    { h: 'The law and questions', ps: [
      `These terms are governed by the laws of the State of ${b.state}. Questions about them: ask ${b.product} in the app, or reach us through ${b.contact}.`,
    ] },
  ];
}

/** The Privacy Policy, as sections. */
export function privacySections(b) {
  return [
    { h: 'The short version', items: [
      'We never sell your data, and never share it except with the services that run the software for us.',
      `${b.product} learns from activity linked to unique ID numbers, never from names, emails or phone numbers. You can switch that off.`,
      `${b.product} trains its own AI on your writing only if you turn on Help improve ${b.product}. It is off until you do.`,
      'Patient details of dental and medical businesses are never part of that learning.',
      'Mobile numbers and texting consent are never shared or sold.',
    ] },
    { h: 'What we collect', items: [
      'About you and your team: names, email addresses, phone numbers and sign-in details.',
      'About your business: its name, address, plans and settings.',
      'What you put in the software: your customers and their details, messages, quotes, jobs, invoices, books, website content and files. You own all of it; we hold it for you.',
      `Where your writing came from: for each AI draft and post, whether an outside AI, ${b.product}'s own engine or a person wrote it, whether a person changed it, and whether the words were typed or pasted in. This is how outside AI text and pasted text are kept out of ${b.product}'s own training.`,
      'How the software is used: pages opened, features used, errors, and the device and browser, so we can fix and improve it.',
      'Payments: card details go straight to Stripe; we never see or store a full card number. Bank connections go through Plaid; we never see your bank sign-in.',
    ] },
    { h: 'How we use it', items: [
      'To run the software for you, keep it safe, bill you, and help you when you ask.',
      `To make ${b.product} smarter, as the next section says, unless you opt out.`,
      `To train ${b.product}'s own AI on your writing, only when you have turned on Help improve ${b.product}.`,
      'To tell you about your account and, if you agree, about new features. You can unsubscribe from marketing email at any time.',
    ] },
    { id: 'how-ida-learns', h: `How ${b.product} learns`, ps: LEARNING_PRINCIPLE(b), items: [
      `Everyone is included by default. Opt out at sign-up ("Opt out: don't use my data to make ${b.product} smarter") or any time under Settings, then IDA. Opted out, nothing of yours goes into the pooled learning; IDA still learns your own business, for you alone.`,
    ] },
    { id: HELP_IMPROVE_ANCHOR, h: `Help improve ${b.product}`, ps: [
      `Off unless an owner or admin turns it on (${HELP_IMPROVE_PATH}). When it is on, the posts, articles, emails and website text a person on your team wrote, or edited and approved, and how they did, may be used to train ${b.product}'s own AI, with names, email addresses, phone numbers and other identifying details taken out first. Outside AI text nobody changed and text pasted in as one block are never used. Turn it off any time: nothing new is used, and your content is left out of every training run that starts after that. The Terms of Service say this in full.`,
      BRAND_CHECK_SENTENCE,
    ] },
    { id: 'subprocessors', h: 'Who we share it with', ps: [
      'We never sell your data or your customers\' data, and never share it with anyone for their own use. The only companies that handle it are the ones that run parts of the software for us, and only to do that job:',
    ], items: SUBPROCESSORS.map(([who, what]) => `${who}: ${what}.`) },
    { id: 'ai-providers', h: 'More about AI providers', ps: [
      `The AI providers receive only what a task needs (for example, the facts about your business a post needs), through our paid business accounts. Under those agreements they do not train their models on what we send them. If ${b.product} starts using another AI provider with your data, we add it to this list first.`,
      'We share information when the law requires it, for example a valid court order, and to protect people from harm.',
      SMS_NO_SHARING,
    ] },
    { h: 'Your customers', ps: [
      'For your customers\' details, your business is in charge and we work for you: we store and use them only to run the software for your business. If one of your customers asks to see or delete their details, you can do it in the app, or ask us to help.',
    ] },
    { h: 'Consultants and agencies', ps: [
      'If you let a consultant or agency work in your account, they can see and change what your team can, to do the work you ask for. Their changes are marked with their agency\'s name.',
    ] },
    { h: 'Keeping it safe and how long we keep it', ps: [
      'Your data is stored in the United States, sent over encrypted connections, and only the people who need it to support you can reach it. We keep your data while your account is open. After you cancel, we keep it for a short time in case you come back, then delete it, except records the law makes us keep, such as billing records.',
    ] },
    { h: 'Your choices', items: [
      'See, correct or download your data, or ask us to delete it (Account menu, Data &amp; Privacy).',
      `Opt out of helping ${b.product} learn (Settings, then IDA).`,
      `Turn Help improve ${b.product} on or off (${HELP_IMPROVE_PATH}).`,
      'Unsubscribe from our marketing email with the link in any of them.',
    ] },
    { h: 'Our website', ps: [
      `${b.site} may use cookies to count visits and see which pages help. The Ask IDA chat on the website keeps a visit number so it can answer you; it is not linked to who you are.`,
    ] },
    { h: 'Children', ps: [
      'The software is for businesses and is not meant for anyone under 18. We do not knowingly collect information from children.',
    ] },
    { h: 'Changes and questions', ps: [
      `If we change this policy in a way that matters, we tell you by email and in the app before it applies. Questions: ask ${b.product} in the app, or reach us through ${b.contact}.`,
    ] },
  ];
}

const esc = (s) => String(s);

/** One page's body as HTML for the Text widget (<h2>, <p>, <ul>). */
export function legalHtml(sections, { updated = UPDATED } = {}) {
  let h = `<p><em>Last updated ${updated}.</em></p>`;
  for (const s of sections) {
    h += `<h2>${esc(s.h)}</h2>`;
    for (const p of s.ps || []) h += `<p>${esc(p)}</p>`;
    if (s.items?.length) h += `<ul>${s.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  }
  return h;
}

/**
 * A page's sections in runs, each starting at a section with an `id`, so the site can put an anchor
 * (Website Studio's Anchor widget) before it: getida.ai/terms/#help-improve-ida. Pure.
 */
export function legalChunks(sections) {
  const out = [];
  for (const s of sections) {
    if (s.id || !out.length) out.push({ id: s.id || null, sections: [s] });
    else out[out.length - 1].sections.push(s);
  }
  return out;
}

/** The same as Markdown (the knowledge base copy, and the Intelligent Analytics site's wording). */
export function legalMarkdown(title, sections, { updated = UPDATED } = {}) {
  const md = (s) => String(s).replace(/<a href="([^"]+)">([^<]+)<\/a>/g, '[$2]($1)').replace(/&amp;/g, '&');
  const out = [`## ${title}`, '', `_Last updated ${updated}._`, ''];
  for (const s of sections) {
    out.push(`### ${md(s.h)}`, '');
    for (const p of s.ps || []) out.push(md(p), '');
    for (const x of s.items || []) out.push(`- ${md(x)}`);
    if (s.items?.length) out.push('');
  }
  return out.join('\n');
}

/** Every word a person reads, for the rule checks. */
export function legalWords(sections) {
  return sections.flatMap((s) => [s.h, ...(s.ps || []), ...(s.items || [])]).join('\n');
}

// node scripts/dev/getida-site/legal.mjs --brand ia|ida   prints both pages as Markdown.
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('getida-site/legal.mjs')) {
  const i = process.argv.indexOf('--brand');
  const b = LEGAL_BRANDS[(i >= 0 ? process.argv[i + 1] : 'ida') || 'ida'] || LEGAL_BRANDS.ida;
  process.stdout.write(`${legalMarkdown(`Terms of Service (${b.name})`, termsSections(b))}\n${legalMarkdown(`Privacy Policy (${b.name})`, privacySections(b))}\n`);
}

export default { LEGAL_BRANDS, UPDATED, BRAND_CHECK_SENTENCE, HELP_IMPROVE_PATH, HELP_IMPROVE_ANCHOR, SMS_NO_SHARING, SUBPROCESSORS, LEARNING_PRINCIPLE, termsSections, privacySections, legalHtml, legalMarkdown, legalWords, legalChunks };
