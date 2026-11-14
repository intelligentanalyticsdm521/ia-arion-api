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
// Rules: no invented facts (no numbers of days, no addresses, no people), American spelling, no em
// dashes, never "tenant" or "credits". Where a fact is not decided the text says what is true
// without it. Pure: the text is data; legalHtml renders one page's body for Website Studio's Text
// widget, legalMarkdown the same for the knowledge base.

/** The two brands' facts. Each is the brand the person signed up under. */
export const LEGAL_BRANDS = Object.freeze({
  ida: Object.freeze({
    key: 'ida', name: 'IDA AI', product: 'IDA', site: 'getida.ai', siteUrl: 'https://getida.ai',
    who: 'IDA AI makes software that runs a small business in one place: website, marketing, customers, jobs, invoices, payments and books, with AI built in.',
    // The company: IDA AI LLC is being formed (Brandon, 13 Nov 2026). Until it exists the name is the brand.
    company: 'IDA AI', state: 'Iowa',
    contact: 'the <a href="/about/#contact">Contact page</a>', contactText: 'the Contact page on getida.ai',
  }),
  ia: Object.freeze({
    key: 'ia', name: 'Intelligent Analytics', product: 'IDA', site: 'intelligentanalyticsdm.com', siteUrl: 'https://intelligentanalyticsdm.com',
    who: 'Intelligent Analytics is a consulting agency. It gives its clients IDA, the software made by its sister company IDA AI, under the Intelligent Analytics name: website, marketing, customers, jobs, invoices, payments and books in one place, with AI built in.',
    company: 'Intelligent Analytics', state: 'Iowa',
    contact: 'the <a href="/contact/">Contact page</a>', contactText: 'the Contact page on intelligentanalyticsdm.com',
  }),
});

export const UPDATED = 'November 13, 2026';

/** The sentence the phone carriers require, word for word in substance (AWS 10DLC review). */
export const SMS_NO_SHARING = 'We never share or sell mobile phone numbers or text message opt-in consent with anyone, including affiliates, for their marketing or promotions. Everything else this policy says about sharing leaves out text message opt-in data and consent: that is never shared with anyone.';

/** The learning principle, stated the same way everywhere. */
export const LEARNING_PRINCIPLE = (b) => [
  `${b.product} learns from how businesses use it, so it gets better at helping yours. It learns from activity, like which follow-up got a reply or which post brought a visit, linked to each person by a unique ID number. It never learns from your customers' names, email addresses or phone numbers.`,
  'Addresses are used only to understand places (for example, which towns respond to an offer), never to identify a person.',
  'For dental and medical businesses, patient details are left out of this learning entirely.',
  'What it learns is pooled and stripped of anything that identifies you or your customers. Nothing of yours is ever shown to another business; any comparison you see is drawn from groups of at least 10 businesses, never one.',
];

/** The Terms of Service, as sections. */
export function termsSections(b) {
  return [
    { h: 'The short version', items: [
      `Your business's data is yours. We never sell it and never share it.`,
      `${b.product} learns from activity, never from your customers' names, emails or phone numbers. You can switch that off.`,
      'You pay for your plan each month and for the extra usage you choose. Cancel any time.',
      `Nothing is sent, posted or charged in your name until you say yes, or until you choose to let ${b.product} do it on its own.`,
    ] },
    { h: 'Who we are', ps: [
      `${b.who} In these terms "we" is ${b.company}, and "you" is the business that signs up. By creating an account or using ${b.product}, you agree to them.`,
    ] },
    { h: 'Your account', ps: [
      'You need to be 18 or older and signing up for a business. Keep your details true and up to date. You are responsible for the people you invite to your account and for what they do in it, and for keeping your sign-in safe. Tell us at once if you think someone got in who should not have.',
    ] },
    { h: 'Your data is yours', ps: [
      'Everything you and your team put into the software belongs to you: your customers, messages, quotes, invoices, books, website content, files and settings. You give us permission to store and use it only to run the service for you, to keep it safe, to support you, and to make the software smarter as the next section says. You can ask for a copy of your data at any time (Account menu, Data &amp; Privacy).',
      'We never sell your data. We never share your real business data with anyone, except the service providers that run parts of the software for us (named in the Privacy Policy), and only so they can do that job.',
    ] },
    { h: `How ${b.product} gets smarter`, ps: LEARNING_PRINCIPLE(b), items: [
      `Everyone who signs up is included by default. To opt out, tick "Opt out: don't use my data to make ${b.product} smarter" when you review your information at sign-up, or switch it off any time under Settings, then IDA. If you opt out, nothing of yours goes into the pooled learning; IDA still learns your own business, for you alone. Nothing else about your account changes.`,
      'Businesses that were customers before these terms are told before their data is used this way.',
    ] },
    { h: 'AI work and your approval', ps: [
      `${b.product} drafts posts, emails, quotes and other work and asks before anything is sent, posted or charged, unless you choose to let a piece of work run on its own. You are responsible for what you approve and for what you choose to let run. AI can get things wrong: read what it writes before it goes out, as you would anyone's work.`,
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
    { h: 'Fair use', items: [
      'No spam, scams, or anything illegal, hateful or misleading.',
      'No breaking into, overloading or copying the software, or reselling it without an agreement with us (agencies: see For agencies).',
      'Content you publish must be yours to publish.',
    ] },
    { h: 'The service', ps: [
      'We work to keep the software running and your data safe, but no service is perfect, and we provide it as it is. To the extent the law allows, we are not responsible for lost profits or indirect losses, and our total responsibility to you is limited to what you paid us in the 12 months before the problem.',
      'We may change or improve features. If we remove something you pay for, we tell you first.',
    ] },
    { h: 'Changes to these terms', ps: [
      'If we change these terms in a way that matters, we tell you by email and in the app before the change applies. Using the software after that means you accept the new terms.',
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
      'Patient details of dental and medical businesses are never part of that learning.',
      'Mobile numbers and texting consent are never shared or sold.',
    ] },
    { h: 'What we collect', items: [
      'About you and your team: names, email addresses, phone numbers and sign-in details.',
      'About your business: its name, address, plans and settings.',
      'What you put in the software: your customers and their details, messages, quotes, jobs, invoices, books, website content and files. You own all of it; we hold it for you.',
      'How the software is used: pages opened, features used, errors, and the device and browser, so we can fix and improve it.',
      'Payments: card details go straight to Stripe; we never see or store a full card number. Bank connections go through Plaid; we never see your bank sign-in.',
    ] },
    { h: 'How we use it', items: [
      'To run the software for you, keep it safe, bill you, and help you when you ask.',
      `To make ${b.product} smarter, as the next section says, unless you opt out.`,
      'To tell you about your account and, if you agree, about new features. You can unsubscribe from marketing email at any time.',
    ] },
    { h: `How ${b.product} learns`, ps: LEARNING_PRINCIPLE(b), items: [
      `Everyone is included by default. Opt out at sign-up ("Opt out: don't use my data to make ${b.product} smarter") or any time under Settings, then IDA. Opted out, nothing of yours goes into the pooled learning; IDA still learns your own business, for you alone.`,
    ] },
    { h: 'Who we share it with', ps: [
      'We never sell your data or your customers\' data, and never share it with anyone for their own use. The only companies that handle it are the ones that run parts of the software for us, and only to do that job: Microsoft Azure (hosting and storage), Amazon Web Services and Azure Communication Services (sending your email and texts), Stripe (payments), Plaid (bank connections), and the AI model providers that do IDA Advanced work (Anthropic, OpenAI and Google), which receive only what a task needs.',
      'We share information when the law requires it, for example a valid court order, and to protect people from harm.',
      SMS_NO_SHARING,
    ] },
    { h: 'Your customers', ps: [
      'For your customers\' details, your business is in charge and we work for you: we store and use them only to run the software for your business. If one of your customers asks to see or delete their details, you can do it in the app, or ask us to help.',
    ] },
    { h: 'Keeping it safe and how long we keep it', ps: [
      'Your data is stored in the United States, sent over encrypted connections, and only the people who need it to support you can reach it. We keep your data while your account is open. After you cancel, we keep it for a short time in case you come back, then delete it, except records the law makes us keep, such as billing records.',
    ] },
    { h: 'Your choices', items: [
      'See, correct or download your data, or ask us to delete it (Account menu, Data &amp; Privacy).',
      `Opt out of helping ${b.product} learn (Settings, then IDA).`,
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

export default { LEGAL_BRANDS, UPDATED, SMS_NO_SHARING, LEARNING_PRINCIPLE, termsSections, privacySections, legalHtml, legalMarkdown, legalWords };
