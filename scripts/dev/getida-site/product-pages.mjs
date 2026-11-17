// scripts/dev/getida-site/product-pages.mjs: the words of the six getida.ai product pages (/products/arion/ ...
// /products/forge/), as data. design.mjs productPage() draws them with Website Studio widgets; the llms.txt
// script (scripts/getida-site/write-getida-llms.mjs) and LUMEN's Ask IDA knowledge read the same words.
//
// Scope: knowledge-base/projects/SCOPE_GETIDA_PRODUCT_PAGES_2026-11-15.md and its AMENDMENT (Brandon, 15 Nov 2026,
// late evening): "the pricing can be separte from the product pages. The pricing page is fine, we just need actual
// product pages describing what each platform intelligence does for the customers in detail so SEO and LLMs can
// understand us and the IDA Basic for websites can answer questions properly." So: NO price, NO plan card, NO plan
// tag ("Pro and up"), NO price answer; each page links "See plans and pricing" to /pricing/#<product>. The middle of
// each page is what that product's Intelligence Layer does, job by job: what it reads, what it answers, what it
// writes or does, and what it asks before acting, with example questions. Layout and words: the mockup
// walks/MOCKUP_GETIDA_PRODUCT_PAGES_2026-11-15.html, prices and plan tags taken out.
//
// Facts only from: design.mjs (PRODUCTS, ARGUS, FORGE, AI_ROWS, IDA_MODELS, LEADS_CARDS, the Home cards),
// rv-platform db/seed/feature_catalog.json (live / coming_soon), knowledge-base scopes-and-research/
// ARGUS_ACTIONS_INVENTORY_2026-11-06.md (what Ask IDA, the roles and the agents do), HESTIA_REVIEW_HANDOFF_2026-11-13.
// A catalog row that is coming_soon is marked { soon: true } and drawn "Coming soon". Nothing here is invented:
// the example questions are things a person can ask that product today (or, where marked, when it opens).
// Words: plain American English; no em dashes; never "tenant", "credits" or "free call".
//
// A list item is a string, or { t, soon: true } for a coming-soon line. Pure data and pure helpers.
import { MANAGER_NAMES } from '../../../lib/team/roles.js';

/** SPARK's manager on getida.ai (17 Nov 2026: IDA Ultra, a Business plan includes it); its name from lib/team/roles.js MANAGER_NAMES. */
export const GROWTH_MANAGER_LINE = Object.freeze({
  page: `${MANAGER_NAMES.spark.name} (IDA Ultra): a plan each month, plus a monthly review`,
  compare: `${MANAGER_NAMES.spark.name} (IDA Ultra): first plan each month, plus a monthly review`,
});


export const ORIGIN = 'https://getida.ai';
/** Intelligent Analytics' booking page (FORGE's next step: "Book a discovery call", never "free"). */
export const IA_BOOKING = 'https://book.getida.ai/intelligent-analytics/';

/** The three IDA AI models as capability levels (design.mjs IDA_MODELS, the Home AI cards), never priced here. */
export const LEVEL_NAMES = ['IDA Basic', 'IDA Advanced', 'IDA Ultra'];

/**
 * Each product page. key = the address (/products/<key>/) and the Pricing tab (/pricing/#<key>); series = its
 * demo videos (videos.mjs); guides = its Help guides (design.mjs GUIDES); ld = its structured data.
 */
export const PRODUCT_PAGES = [
  {
    key: 'arion', k: 'ARION', kicker: 'Websites and your whole digital presence',
    seoTitle: 'ARION: website, SEO, social and Google profile | IDA AI',
    description: 'ARION builds and hosts your website, posts to social, tracks SEO and runs your Google profile and reviews. Its Intelligence Layer writes for your OK.',
    h1: 'ARION gets your business found.',
    lead: 'Your website, social posts, SEO and Google profile in one place, built and hosted for you, with IDA AI built in. ARION\'s Intelligence Layer knows your website and how people find you.',
    ask: 'What does ARION do?',
    does: {
      title: 'Everything that gets you found, in one place.',
      groups: [
        ['Your website', ['Website Studio: pages, posts, menus, brand and layout', 'Forms that send leads to SPARK', 'Your own domain and business mailboxes', 'Hosting, SSL and backups; firewall, scans and speed', 'A staging copy to try changes first', 'Change your site by asking IDA']],
        ['Show up in search', ['Site health', 'Google Analytics, Search Console and Bing, with Bing Copilot and IndexNow', 'Audience, content and conversion analytics', 'SEO tools: rank tracking, site audits and competitors', 'AI search tracking: Google AI Overviews and AI Mode, then ChatGPT and Gemini']],
        ['Google profile, listings and reviews', ['Your Google Business Profile: locations, posts, services and performance', 'All your reviews in one place', 'Bing Places and Apple listings', 'More than one location']],
        ['Social media', ['Facebook and Instagram, then LinkedIn, TikTok and YouTube', 'Posts planned and scheduled ahead', { t: 'Comments and messages in one place', soon: true }, 'Approvals before a post goes out']],
        ['Creative Studio', ['Design Studio for posts, flyers and graphics', 'Media Library and your brand voice', 'Image Studio and a background remover', { t: 'AI reels', soon: true }]],
        ['Sell online and see results', [{ t: 'IDA Shop: sell products and take donations on your site, paid through OLIVER Payments', soon: true }, 'Insights: Health, Trends, Reports and Intelligence', 'Analytics reports']],
      ],
    },
    il: {
      lead: 'IDA is the AI inside every product. ARION\'s Intelligence Layer reads your website, your search, social and review numbers, and your Google profile. It answers with the source of each answer, writes in your brand voice when you ask, and nothing goes out until you say so.',
      jobs: [
        { title: 'Your website',
          reads: 'Your pages and posts, your site health and your forms.',
          answers: 'What is on your site, what needs fixing and which pages people visit.',
          does: 'Builds or updates your whole website with AI after a short interview of questions, and changes a page when you ask in plain words.',
          asks: 'It shows the change first. Nothing on your site changes until you save it.',
          q: 'Add our new holiday hours to the Contact page.' },
        { title: 'Search and AI search',
          reads: 'Site health, Google Analytics, Search Console and Bing; with SEO tools, your rankings, site audits, competitors and where you show up in AI search.',
          answers: 'Which pages and keywords moved, what the site audit found, and how you show up in Google AI Overviews.',
          does: [{ t: 'The SEO role: keyword and page fixes for your OK', soon: true }],
          asks: 'Answers only. It never changes a page for search without your OK.',
          q: 'Which of my pages lost search traffic last month?' },
        { title: 'Google profile and reviews',
          reads: 'Your Google Business Profile performance and every review in one place.',
          answers: 'How your profile did, what your reviews say and which ones are waiting for a reply.',
          does: 'The Reviews role writes a reply to each new review in your voice.',
          asks: 'Each reply waits in Needs you; you approve it with one tap, from your phone too.',
          q: 'How did my Google profile do last month?' },
        { title: 'Social media',
          reads: 'Your social accounts, your posts and their numbers.',
          answers: 'Which posts did best and what is scheduled next.',
          does: ['The Social Media role writes and schedules your posts in your brand voice', { t: 'The Social Marketing role: paid social boosts', soon: true }, { t: 'The Search Engine Marketing role', soon: true }],
          asks: 'Posts wait for your OK unless you set the role to Automatic.',
          q: 'Write this month\'s posts.' },
        { title: 'Blog posts',
          reads: 'Your blog, your services and your brand voice.',
          answers: 'What you posted, when, and what has not been covered yet.',
          does: 'The Blog Posts role writes blog posts with pictures on the schedule you set.',
          asks: 'Each post waits in Needs you until you approve it.',
          q: 'Every month, write me 12 blog posts.' },
        { title: 'Creative Studio',
          reads: 'Your brand kit, your Media Library and your brand voice.',
          answers: [{ t: '"Is this on brand?" checks on your own writing', soon: true }],
          does: 'Writes the words for a design and makes a picture for it in Design Studio.',
          asks: 'You place what it writes; nothing is published from Design Studio by itself.',
          q: 'Write a headline for our spring sale flyer.' },
      ],
      levels: [
        ['Answers questions about your site, search, social and reviews, and says where each answer came from', 'Basic insights from ARION\'s Health and Trends', { t: '"Is this on brand?" checks on your own writing', soon: true }, 'Help and how-to answers never use your AI allowance'],
        ['Everything in IDA Basic', 'Writes your blog posts, social posts, review replies and page words in your brand voice', 'Changes your site by asking IDA', 'The ARION agent: Social Media, Blog Posts and Reviews roles', 'Each role is Off, Ask me first or Automatic, and you choose'],
        ['Everything in IDA Advanced', 'A deep review of your digital presence every month, or every two weeks or weekly if you choose', 'Comes to you with what to fix and what to try next: "No blog post in 30 days. Want me to write one?"', 'Acts only if you say so, inside limits it can never cross'],
      ],
    },
    series: 'website-seo',
    guides: ['Build or update your whole website with AI', 'SEO basics: keywords, rankings and Site Audit', 'Blog and social posts in Creative Studio'],
    who: { title: 'Owners who want to be found without becoming a web designer.', words: 'ARION is for a business that wants its website, Google profile, reviews and social posts handled in one place, with one login, and an AI that does the writing when you want it to. Agencies run ARION for their clients under their own brand.' },
    faq: [
      ['What does ARION\'s Intelligence Layer do?', 'It reads your website, search, social and review numbers and answers questions about them with the source of each answer. When you ask, it writes your blog posts, social posts, review replies and page words in your brand voice, and every draft waits for your OK.'],
      ['Can I use my own domain?', 'Yes. ARION puts your website on your own domain, with business mailboxes, hosting, SSL and backups.'],
      ['Do I need SEO tools to show up on Google?', 'ARION checks your site\'s health and connects Google Analytics, Search Console and Bing. SEO tools add rank tracking, site audits and competitors, and the higher levels track how you show up in AI search: Google AI Overviews and AI Mode, then ChatGPT and Gemini.'],
      ['Can IDA write my posts and update my site?', 'Yes. Ask IDA to change a page in plain words and it shows you the change before anything is saved. The ARION agent writes social posts, blog posts and review replies for your OK. The SEO role is coming soon.'],
      ['Will IDA post anything without asking me?', 'Not unless you tell it to. Each agent role is Off, Ask me first or Automatic, and you set it. What it writes waits in Needs you until you approve it, and it never goes past the limits you set.'],
    ],
    cta: { title: 'Get found, starting free.', words: 'Add SPARK, OLIVER and STELLA when you\'re ready.' },
    ld: { sub: 'Website builder, SEO, social media and Google Business Profile', offer: true },
  },
  {
    key: 'spark', k: 'SPARK', kicker: 'CRM, outreach and marketing',
    seoTitle: 'SPARK: CRM, email and text campaigns | IDA AI',
    description: 'SPARK keeps your customer list, sends email and text campaigns, follows up with journeys and tracks deals. Its Intelligence Layer writes for your OK.',
    h1: 'SPARK wins you customers.',
    lead: 'Your customer list, email and text campaigns, journeys that follow up for you, and a sales pipeline, with IDA AI built in. SPARK\'s Intelligence Layer knows your customers and your campaigns.',
    ask: 'What does SPARK do?',
    does: {
      title: 'One customer list, and a steady way to reach it.',
      groups: [
        ['Your customer list', ['Contacts, lists and import', 'Companies, custom fields, lifecycle and merge', 'Segments, auto-tags and routing', 'A 360 view, health score and scoring rules', 'One customer list shared with OLIVER, so nothing is typed twice']],
        ['Capture leads', ['Forms and QR codes', 'Lead sources and visitor tracking', 'Landing pages', 'Leads: verified local businesses for your outreach, landing in your Lead Inbox to accept, reject or assign']],
        ['Email', ['Campaigns and templates, with opens and clicks tracked', 'Your own sending domain', 'Scheduling and deliverability', 'Newsletter Studio', 'Email Studio and A/B tests']],
        ['Texts and conversations', ['Text campaigns', 'A Conversations inbox for website chat and texts', 'Replies to a campaign land in your own email']],
        ['Journeys and automations', ['Starter journeys: win-back and nurture', 'A full journey builder, with workflows, tasks and webhooks', 'Approvals, anomaly alerts and re-score steps']],
        ['Sales', ['Pipelines, deals and a forecast', 'Proposals from the deal, a sales booking page and a call list', 'Rep forecast, win and loss reasons, manager approvals, auto-assign and attribution']],
        ['Referrals and growth', ['Reviews hub and growth scorecard', 'Referral program and referral partners', GROWTH_MANAGER_LINE.page, 'Audiences for your ads', 'NPS surveys and more than one location']],
      ],
    },
    il: {
      lead: 'SPARK\'s Intelligence Layer reads your contacts, campaigns, journeys and deals. It answers with the source of each answer, writes your campaigns in your brand voice when you ask, and nothing is sent until you say so.',
      jobs: [
        { title: 'Your customer list',
          reads: 'Your contacts, lists, lifecycle stages, scores and where each contact came from.',
          answers: 'Who is new, who is going cold, which lists are growing and where your contacts come from.',
          does: 'Scores contacts by what they do, and the health score shows who needs attention.',
          asks: 'Answers and scores only. It never deletes or merges a contact by itself.',
          q: 'How many new contacts came from my website forms this month?' },
        { title: 'Email and text campaigns',
          reads: 'Your campaigns, templates, opens, clicks and replies.',
          answers: 'Who opened, who clicked and which campaign did best.',
          does: ['The AI Writer writes campaign emails, newsletters and texts in your brand voice', 'Campaign suggestions: what to send next', 'The Bulk Marketing role drafts a campaign, and Ask IDA can hand it one from the chat', { t: 'The Promotions role', soon: true }],
          asks: 'A campaign waits in Needs you until you approve it. Nothing is sent without your OK unless you set the role to Automatic.',
          q: 'Who opened last week\'s newsletter?' },
        { title: 'Follow-ups and journeys',
          reads: 'Your journeys, who is in each one and what happened at each step.',
          answers: 'Who is waiting on a follow-up and which journeys bring people back.',
          does: 'Journeys you set up follow up on their own, by your rules: win-back, nurture and your own.',
          asks: 'A journey sends only what you built into it; approval steps hold a send for your OK.',
          q: 'Which contacts finished the win-back journey this month?' },
        { title: 'New leads',
          reads: 'Your Lead Inbox, your search profiles and how each lead was scored.',
          answers: 'Which new leads look hot, warm or cold, and why.',
          does: ['Scores each lead with an IDA scoring model that learns from opens, clicks and replies', 'Builds outreach sequences and call scripts for your follow-up'],
          asks: 'New leads land in your Lead Inbox for you to accept, reject or assign.',
          q: 'Which of this week\'s new leads should I call first?' },
        { title: 'Sales pipeline',
          reads: 'Your pipelines, deals, stages and forecast.',
          answers: 'What is about to close, what stalled and what the forecast says.',
          does: 'The AI deal assistant helps you work each deal.',
          asks: 'You decide what happens to each deal.',
          q: 'Which deals are likely to close this month?' },
      ],
      levels: [
        ['Answers questions about your contacts, campaigns and deals, with the source of each answer', 'Basic insights from SPARK\'s Health and Trends', 'Help and how-to answers never use your AI allowance'],
        ['Everything in IDA Basic', 'Writes campaign emails, newsletters and texts in your brand voice', 'The SPARK agent: the Bulk Marketing role', { t: 'The Promotions role', soon: true }, 'Each role is Off, Ask me first or Automatic, and you choose'],
        ['Everything in IDA Advanced', 'A deep monthly review of your marketing and pipeline', 'Comes to you with what fell through and the next move: "30 leads haven\'t been emailed in two weeks. Want me to start a follow-up?"', 'Acts only if you say so, inside limits it can never cross'],
      ],
    },
    series: 'marketing',
    guides: ['Create and send an email campaign', 'Run your first lead search and work the Lead Inbox'],
    who: { title: 'Businesses that want one customer list and a steady way to reach it.', words: 'SPARK is for a business that wants campaigns, follow-ups that run on their own, and a pipeline that shows what is about to close, all from the same customer list its jobs and invoices use in OLIVER.' },
    faq: [
      ['What does SPARK\'s Intelligence Layer do?', 'It reads your contacts, campaigns, journeys and deals and answers questions about them with the source of each answer. When you ask, it writes campaign emails, newsletters and texts in your brand voice, scores your leads, and every campaign waits for your OK before it is sent.'],
      ['Can I send texts?', 'Yes. SPARK sends text campaigns, and replies land in your Conversations inbox with your website chat. Each business that texts needs its own carrier registration.'],
      ['Does SPARK follow up for me?', 'Yes. Journeys follow up on their own by your rules, from starter win-back and nurture journeys to a full journey builder with workflows, tasks and webhooks.'],
      ['Can I find new leads?', 'Yes. Add Leads to SPARK: verified local businesses for your outreach, scored by IDA, land in your Lead Inbox to accept, reject or assign.'],
      ['Is it the same customer list as OLIVER?', 'Yes. SPARK and OLIVER share one customer list, so nothing is typed twice.'],
      ['Will IDA send a campaign without asking?', 'Not unless you tell it to. Each SPARK agent role is Off, Ask me first or Automatic, and you set it.'],
    ],
    cta: { title: 'Win customers, starting free.', words: 'Start with SPARK, add the rest any time.' },
    ld: { sub: 'CRM, email and text marketing', offer: true },
  },
  {
    key: 'oliver', k: 'OLIVER', kicker: 'Jobs, invoices, payments and booking',
    seoTitle: 'OLIVER: quotes, jobs, invoices and booking | IDA AI',
    description: 'OLIVER sends quotes with e-signature, schedules jobs, invoices and takes card payments. Its Intelligence Layer drafts proposals for your OK.',
    h1: 'OLIVER does the work and gets you paid.',
    lead: 'Quotes and proposals, jobs and scheduling, invoices, payments and booking, with a customer portal and a crew app, and IDA AI built in. OLIVER\'s Intelligence Layer knows your jobs and your invoices.',
    ask: 'What does OLIVER do?',
    does: {
      title: 'From the first quote to the paid invoice.',
      groups: [
        ['Quotes and proposals', ['Proposals with scope, terms, online acceptance and versions', 'E-signature on quotes and invoices', 'A price book of your services', 'Property Maps measurements', 'A public estimate link, and a quote that becomes a job', 'Good / Better / Best options']],
        ['Invoices and payments', ['Invoices with card payment links', 'Deposits and partial payments', 'Automatic payment reminders', 'Coupons, disputes and Stripe payouts', 'Recurring invoices and service plans', 'Contractor payouts']],
        ['Jobs', ['A job board, kanban and archive', 'Templates and checklists, projects, support tickets and service requests', 'Proof of work: notes, photos, signature, rating and checklists', 'Time tracking, job costing and profit']],
        ['Schedule and dispatch', ['Calendar, assigning, job offers and a reschedule queue', 'Auto-assign', 'Dispatch board, territories and routing, response-time targets']],
        ['Customer portal and booking', ['A customer portal on your own domain and colors: jobs, quotes, pay, request work and messages', 'Booking pages: a public link, live times and deposits']],
        ['Crew App, automations and reports', ['Crew App: schedule, job offers, status and photos, notes, clock in and out, messaging', 'Workflow templates, and an invoice made when a job is done', 'Reports, revenue dashboards, team performance and job costing']],
      ],
    },
    il: {
      lead: 'OLIVER\'s Intelligence Layer reads your quotes, jobs, schedule, invoices and payments. It answers with the source of each number, drafts quotes and proposals from your own price book, and nothing goes to a customer until you say so.',
      jobs: [
        { title: 'Money coming in',
          reads: 'Your invoices, payments, deposits and what is overdue.',
          answers: 'Who owes you money, how late each invoice is, and what you invoiced this month.',
          does: 'Lines up a payment reminder for the customer you name.',
          asks: 'It shows the reminder and waits: Allow once, Always allow, Change something or No.',
          q: 'Who owes me money?' },
        { title: 'Quotes and proposals',
          reads: 'Your customers, your price book and your past quotes.',
          answers: 'Which quotes are waiting, which were accepted and which became jobs.',
          does: 'Drafts a quote or a proposal from your price book and the customer you name.',
          asks: 'It shows you the draft before anything is sent.',
          q: 'Make a proposal for Billy Joe for snow removal, and add sidewalk salting.' },
        { title: 'Inquiries and your website chat',
          reads: 'New inquiries from your website forms, chat, email and texts.',
          answers: 'What came in, from whom, and what they asked for.',
          does: ['The Virtual Assistant role answers website chat, email and text inquiries', 'The Customer Outreach role writes to your customers for you', { t: 'AI phone answering and routing', soon: true }],
          asks: 'A reply waits in Needs you unless you set the role to Automatic.',
          q: 'Draft a reply to this morning\'s gutter cleaning inquiry.' },
        { title: 'Schedule and crew',
          reads: 'Your calendar, bookings, job offers and who is assigned.',
          answers: 'What is on the schedule, who is free and what needs rescheduling.',
          does: 'The Scheduling role takes on scheduling work for you.',
          asks: 'Changes to a customer\'s time wait for your OK unless you set the role to Automatic.',
          q: 'What\'s on the schedule tomorrow?' },
        { title: 'How the business is doing',
          reads: 'Revenue, completed jobs, team performance and job costing.',
          answers: 'Which jobs made money, how the team did and how this month compares with last.',
          does: 'Basic insights from OLIVER\'s Health and Trends, and Intelligence across your reports.',
          asks: 'Answers only.',
          q: 'What did I invoice this month?' },
      ],
      levels: [
        ['Answers from your invoices, jobs and bookings, and says where each number came from', 'Basic insights from OLIVER\'s Health and Trends', 'Help and how-to answers never use your AI allowance'],
        ['Everything in IDA Basic', 'Drafts quotes and proposals from your price book and customers, and waits for your OK before sending', 'The OLIVER agent: Virtual Assistant, Customer Outreach and Scheduling roles', { t: 'AI phone answering and routing', soon: true }, 'Each role is Off, Ask me first or Automatic, and you choose'],
        ['Everything in IDA Advanced', 'A deep monthly review of jobs, quotes and cash coming in', 'Comes to you with what to chase and what to change', 'Acts only if you say so, inside limits it can never cross'],
      ],
    },
    series: 'get-paid',
    guides: ['Make a quote or a proposal and send it', 'Send an invoice and get paid'],
    who: { title: 'Service businesses that quote, do the job and send the bill.', words: 'OLIVER is one place from the first quote to the paid invoice, with your crew on their phones and your customers in their own portal. Card sales flow on to STELLA, your books.' },
    faq: [
      ['What does OLIVER\'s Intelligence Layer do?', 'It reads your quotes, jobs, schedule, invoices and payments and answers questions like "Who owes me money?" with the source of each number. When you ask, it drafts quotes and proposals from your price book, and its agent roles answer inquiries and help with scheduling, always waiting for your OK unless you set a role to Automatic.'],
      ['Can customers book online?', 'Yes. Booking pages give you a public link with live times and deposits, and customers can request work from their own portal.'],
      ['Does my crew get an app?', 'Yes. The Crew App has the schedule, job offers, status and photos, notes, clock in and out, and messages with the office.'],
      ['Can IDA write a proposal for me?', 'Yes. IDA drafts it from your price book and the customer you name, and shows it to you before anything goes out.'],
      ['How do payments work?', 'Invoices carry card payment links through Stripe, with deposits, partial payments and automatic reminders. Card sales arrive in STELLA with Stripe\'s fees split out.'],
    ],
    cta: { title: 'Do the work, get paid. Start free.', words: 'Your customer list is shared with SPARK from day one.' },
    ld: { sub: 'Field service: quotes, jobs, invoicing and booking', offer: true },
  },
  {
    key: 'stella', k: 'STELLA', kicker: 'Books and accounting',
    seoTitle: 'STELLA: bookkeeping, bank sync and reports | IDA AI',
    description: 'STELLA imports bank statements or syncs your bank, sorts expenses in an inbox that learns, and runs your reports. Its Intelligence Layer explains them.',
    h1: 'STELLA keeps your books and shows your numbers.',
    lead: 'Bring in your bank statements or sync your bank, clear an expense inbox that learns, and run your reports and month close, with IDA AI built in. STELLA\'s Intelligence Layer knows your books.',
    ask: 'What does STELLA do?',
    does: {
      title: 'Books that stay in order, and numbers you can read.',
      groups: [
        ['Money in', ['Import bank statements by CSV, OFX/QFX or PDF', 'Automatic bank sync', 'Match bank lines to your invoices and payments', 'Card sales from OLIVER arrive with Stripe\'s fees split out']],
        ['An expense inbox that learns', ['New transactions land in the Inbox to sort', 'STELLA learns how you sort them, including what is personal', 'Receipts, mileage and materials']],
        ['Your books', ['Chart of accounts, transactions, vendors and customers', 'Bills: track what you owe and record payments', 'Assets and depreciation, budgets and reconciliation', 'Month close: lock a period when it is done']],
        ['Taxes', ['Sales-tax rates and a sales-tax report', 'Sales-tax and estimated-tax reminders', '1099 e-filing, charged per form']],
        ['Reports and your accountant', ['P&L, Balance Sheet, Cash Flow, AR and AP aging, trial balance and general ledger, cash or accrual', 'Excel and CSV export', 'Budgets, Insights Trends and Insights Intelligence', 'Margin per job and per customer, and allocations', 'Invite your accountant, and hand off a year-end workbook: summary, general ledger, trial balance and transactions']],
        ['Coming', [{ t: 'Bill pay, planned for early 2027', soon: true }, { t: 'The AI bookkeeper agent', soon: true }]],
      ],
    },
    il: {
      lead: 'STELLA\'s Intelligence Layer reads your books: bank lines, transactions, bills and reports. It answers with the source of each number and learns how you sort your expenses, and it never changes your books without your OK.',
      jobs: [
        { title: 'Your numbers',
          reads: 'Your transactions, accounts, budgets and reports.',
          answers: 'What you made, what you spent, how a quarter compares with your plan, and where each number came from.',
          does: 'Basic insights from STELLA\'s Trends and Reports, and Intelligence across them.',
          asks: 'Answers only. If the data isn\'t there, IDA says so instead of guessing.',
          q: 'How did Q4 compare to the plan?' },
        { title: 'The expense Inbox',
          reads: 'New bank lines and how you sorted the ones before them.',
          answers: 'What is still waiting to be sorted.',
          does: 'Learns how you sort transactions, including what is personal, and suggests the same for the next ones.',
          asks: 'You approve each suggestion; nothing is posted to your books without you.',
          q: 'What\'s still waiting in my Inbox?' },
        { title: 'Spending and bills',
          reads: 'Your vendors, bills, receipts, mileage and materials.',
          answers: 'What you owe, to whom, and what you spent on a category.',
          does: 'Keeps your bills and the payments you record in one list.',
          asks: 'Answers only. Paying bills from IDA is planned for early 2027.',
          q: 'What did I spend on materials last month?' },
        { title: 'Month close and your accountant',
          reads: 'Which periods are closed and what is still open.',
          answers: 'Which months are closed, which are still open, and what the year-end workbook holds.',
          does: [{ t: 'The AI bookkeeper agent', soon: true }],
          asks: 'You lock each period yourself.',
          q: 'Which months are still open?' },
      ],
      levels: [
        ['Answers from your books, with the source of each number', 'Basic insights from STELLA\'s Trends and Reports', 'Help and how-to answers never use your AI allowance'],
        ['Everything in IDA Basic', { t: 'The AI bookkeeper agent', soon: true }],
        ['Everything in IDA Advanced', 'A deep monthly review of your numbers: what moved, why, and what to do next', 'Acts only if you say so, inside limits it can never cross'],
      ],
    },
    series: 'your-numbers',
    guides: ['Connect your bank and clear the Inbox', 'Run your financial reports and close the month'],
    who: { title: 'Owners who want clean books without a bookkeeping degree.', words: 'STELLA is for a business that wants its bank lines sorted, its reports ready and its month closed, and an accountant who gets a tidy year-end hand-off.' },
    faq: [
      ['What does STELLA\'s Intelligence Layer do?', 'It reads your books and answers questions like "How did Q4 compare to the plan?" with the source of each number. The expense Inbox learns how you sort transactions, including what is personal, and suggests the same for the next ones for you to approve. The AI bookkeeper agent is coming soon.'],
      ['Do I have to connect my bank?', 'No. You can import bank statements by CSV, OFX/QFX or PDF, or switch on automatic bank sync.'],
      ['Can my accountant get in?', 'Yes. Invite your accountant, and hand off a year-end workbook with a summary, general ledger, trial balance and transactions. Every row says whether its period is closed.'],
      ['Does STELLA pay my bills?', 'Not yet. Today STELLA tracks the bills you owe and records the payments you make. Paying bills from IDA is planned for early 2027.'],
      ['Does STELLA file my taxes?', 'STELLA reminds you of sales-tax and estimated-tax dates and keeps your sales-tax rates. 1099 e-filing is charged per form. Filing tax returns is not offered.'],
      ['Does STELLA run payroll?', 'No. Payroll is not offered today.'],
      // STELLA's features by plan (Brandon 17 Nov 2026), no prices on a product page: the code's gates, as on Pricing.
      ['What does each plan include?', 'Free: real books. Import bank statements, an Inbox that learns your categories, every report, reconcile, bills, 1099 and sales tax, and your accountant. You can switch on automatic bank sync. Standard adds automatic bank and card sync, paid OLIVER invoices and Stripe payouts that land by themselves, recurring and journal entries, period close, assets, budgets, margin per job and per customer, and Insights Trends. Pro adds IDA Advanced, Insights Intelligence and the Document Library. Business adds IDA Ultra and the AI bookkeeper agent, both coming soon. Pricing has the full list.'],
    ],
    cta: { title: 'Know your numbers. Start free.', words: 'Bring in a bank statement and see your books today.' },
    ld: { sub: 'Bookkeeping and accounting', offer: true },
  },
  {
    key: 'argus', k: 'ARGUS', kicker: 'Workflows, webhooks and your outside apps',
    seoTitle: 'ARGUS: automations, agents and alerts | IDA AI',
    description: 'ARGUS runs the routine work across your IDA products: workflows, automations and agents that ask before they act, and a watch on what needs you.',
    h1: 'ARGUS makes sure nothing gets dropped.',
    lead: 'ARGUS runs the routine for you and connects your outside apps, so IDA and your products can reach them. ARGUS\'s Intelligence Layer knows your workflows, and you decide what it may do.',
    ask: 'What does ARGUS do?',
    does: {
      title: 'The routine work, run for you.',
      groups: [
        ['Workflows and automations', ['One flow builder for journeys and automations across your products', 'Start from something that happens, wait, check a condition, then take a step', 'Workflow templates, ready to use; runs are never counted', 'Steps that need no product: business hours, notify me, start another workflow', 'Webhook connections in and out']],
        ['Your outside apps', ['The accounts your products connect: Google, Bing, Stripe and your lead sources', { t: 'Outside apps such as QuickBooks, Google Sheets or another website', soon: true }]],
        ['Agents', ['One page per agent: ARION, SPARK, OLIVER and ARGUS', { t: 'The STELLA agent', soon: true }, 'Each role is Off, Ask me first or Automatic', 'Needs you, History and What I know on every role', 'Undo what an agent changed']],
        ['Your watchdog', ['Health and Trends across all your products', 'Automations: every setting that runs on its own, in one list', 'Needs you: everything waiting for your OK']],
      ],
    },
    il: {
      lead: 'ARGUS is where IDA works. Its Intelligence Layer reads what happens across every product you have, answers what happened and what needs you, and runs the agents and workflows you set up. It asks before anything is sent, posted or charged, unless you tell it otherwise.',
      jobs: [
        { title: 'Ask IDA',
          reads: 'Your question, and the products you have.',
          answers: 'It sends the work to the right product and shows what it used: invoices, customers, posts or reports.',
          does: 'Lines up the work in that product: a post, a blog draft, a campaign draft or a reply to an inquiry.',
          asks: 'It waits for your OK: Allow once, Always allow, Change something or No.',
          q: 'Write a post about our spring cleanup special.' },
        { title: 'Agents',
          reads: 'Each role\'s settings, its History and What I know about your business.',
          answers: 'What each agent did, what it is waiting on and why.',
          does: ['Runs the agent roles you switch on, on the schedule you set', 'Suggests changes, for example a better day to post, and waits for your OK', { t: 'The Research role', soon: true }],
          asks: 'Each role is Off, Ask me first or Automatic, and IDA never sets that for you. What it writes waits in Needs you.',
          q: 'What did my agents do this week?' },
        { title: 'Undo',
          reads: 'Every change an agent made to your settings and pages.',
          answers: 'What changed, when, and which role changed it.',
          does: 'Undoes a change an agent made to your settings or pages.',
          asks: 'Anything already sent or charged can\'t be taken back, which is why Ask me first is there.',
          q: 'What did the blog role change yesterday?' },
        { title: 'Your watchdog',
          reads: 'Health and Trends across every product you have.',
          answers: 'What happened and what needs you, across the whole business.',
          does: 'Keeps everything waiting for your OK in one Needs you list.',
          asks: 'Answers only.',
          q: 'What needs me today?' },
        { title: 'Workflows',
          reads: 'Your workflows, their runs and their outcomes.',
          answers: 'Which workflows ran, what each one did and where one stopped.',
          does: 'AI steps inside the flows you build, using your IDA AI allowance, never a separate ARGUS charge.',
          asks: 'A workflow does only the steps you put in it; an approval step holds it for your OK.',
          q: 'Did the invoice workflow run for last week\'s jobs?' },
      ],
      levels: [
        ['Answers what happened and what needs you, across every product', 'Shows what each answer used', 'Help and how-to answers never use your AI allowance'],
        ['Everything in IDA Basic', 'Runs the agents you set up; agents suggest changes and wait for your OK', 'Writes the work Ask IDA lines up: posts, blog drafts, campaign drafts and replies'],
        ['Everything in IDA Advanced', 'Your AI consultant across the whole business: a deep review every month, or every two weeks or weekly', 'Comes to you with what to fix and what to try next', 'Acts only if you say so, inside limits it can never cross'],
      ],
    },
    series: 'automations',
    guides: ['Ask IDA to do it', 'What IDA may do'],
    who: { title: 'Owners who are tired of being the reminder system.', words: 'ARGUS is for the business owner who keeps catching the follow-up, the invoice, the post and the thing that slipped. It runs the routine and asks before anything goes out.' },
    faq: [
      ['What does ARGUS\'s Intelligence Layer do?', 'It reads what happens across every product you have and answers what happened and what needs you. It runs the agents and workflows you set up, shows what each answer used, and waits for your OK before anything is sent, posted or charged, unless you tell it otherwise.'],
      ['Do I buy ARGUS separately?', 'Usually not. ARGUS comes with every IDA account, and your plans on the other products include ARGUS at the same level.'],
      ['Will automations act without me?', 'Only if you say so. Each agent role is Off, Ask me first or Automatic, and IDA never sets that for you.'],
      ['Can I undo what an agent did?', 'Changes an agent makes to your settings and pages can be undone. Anything already sent or charged can\'t be taken back, which is why Ask me first is there.'],
      ['What can a workflow do?', 'Start from something that happens in any product, wait, check a condition, and take a step: send, create a task, start another workflow or notify you. Webhook connections let another system start a workflow, or a workflow call another system.'],
      ['How is ARGUS different from Ask IDA?', 'Ask IDA is the chat you talk to. ARGUS is what runs the workflows and agents behind it.'],
    ],
    cta: { title: 'Stop being the reminder system.', words: 'ARGUS comes with every IDA account.' },
    ld: { sub: 'Workflow automation and AI agents', offer: true },
  },
  {
    key: 'forge', k: 'FORGE', kicker: 'Custom software, built for you',
    seoTitle: 'FORGE: custom software and HESTIA for nonprofits | IDA AI',
    description: 'FORGE builds software for your work with our sister company Intelligent Analytics: HESTIA for Nonprofits, Custom Data Solutions and IDA Visual Analytics.',
    h1: 'FORGE builds the software your work needs.',
    lead: 'Each FORGE line is its own software, built and supported with our sister company Intelligent Analytics on the same platform as IDA: HESTIA for Nonprofits, Custom Data Solutions, and IDA Visual Analytics (coming soon).',
    ask: 'What does FORGE do?',
    does: {
      title: 'Software for the work off-the-shelf tools don\'t fit.',
      groups: [
        ['HESTIA for Nonprofits', ['Clients and case management', 'Assistance and services', 'Providers and volunteers', 'Funders and grant applications']],
        ['HESTIA: on the way', [{ t: 'Donations, campaigns, funds, pledges and recurring gifts', soon: true }, { t: 'Donor acknowledgements and reports', soon: true }, { t: 'Organization setup: roles, intake requests, documents and board review', soon: true }]],
        ['Custom Data Solutions', ['Your own database, your outside apps connected through ARGUS, and the reports you need', 'Built for you: data setup, then data care that keeps it running', { t: 'FORGE Database: run it yourself', soon: true }]],
        ['IDA Visual Analytics', [{ t: 'Dashboards you build across every IDA product and your outside data', soon: true }, { t: 'Click a chart to filter the rest, click again for the detail', soon: true }, { t: 'Your whole team included; every product\'s Insights stays free', soon: true }]],
      ],
    },
    il: {
      lead: 'Said plainly: IDA\'s answers inside FORGE software are not built yet. What is planned is marked Coming soon, and this page will say more when it ships.',
      jobs: [
        { title: 'Inside HESTIA',
          reads: [{ t: 'Your clients, assistance, services, volunteers and grants', soon: true }],
          answers: [{ t: 'Questions about your programs and your funders', soon: true }],
          does: 'Every HESTIA list can be imported, bulk added and exported today.',
          asks: 'Nothing in HESTIA is done by AI today.',
          q: null },
        { title: 'IDA Visual Analytics',
          reads: [{ t: 'Your IDA data, and your outside data from a FORGE Database', soon: true }],
          answers: [{ t: 'Ask IDA for a chart', soon: true }],
          does: [{ t: 'Dashboards emailed on a schedule', soon: true }],
          asks: null,
          q: null },
      ],
      levels: null,
    },
    // 17 Nov 2026: the approved HESTIA demo (Custom software 4) on Watch it work, with one plain line of what it shows.
    series: 'custom-software',
    // 17 Nov 2026 (Brandon: "Forge hestia video is approved"): plus Starting Out 1, Getting to know HESTIA, beside it.
    videos: [
      { file: '04_HESTIA_demo', line: 'A day in HESTIA, FORGE\'s software for nonprofits: a new client and her program, an award for board review, a gift, the grants and reports due, and Ask IDA.' },
      { file: '01_Getting_to_know_HESTIA', line: 'A first look at HESTIA: the six sections, finding anyone, where your clients, donors, grants and reports live, and asking IDA.' },
    ],
    guides: [],
    who: { title: 'Organizations whose work doesn\'t fit off-the-shelf software.', words: 'FORGE starts with nonprofits that run programs, serve clients and report to funders, and with businesses that need their numbers in one place.' },
    faq: [
      ['What is HESTIA?', 'HESTIA is FORGE\'s software for nonprofits: clients and case management, assistance, services, providers, volunteers, funders and grant applications. Fundraising and reports are coming soon.'],
      ['What are Custom Data Solutions?', 'Your own database, your outside apps connected through ARGUS, and the reports you need, set up for you and then kept running. A FORGE Database you run yourself is coming soon.'],
      ['Does IDA work inside FORGE software?', 'Not yet. IDA\'s answers inside HESTIA and IDA Visual Analytics are coming soon.'],
      ['Can I bring my data from another system?', 'Yes. Lists can be imported or bulk added, and every list can be exported.'],
      ['Who builds FORGE software?', 'Our sister company, Intelligent Analytics, on the same platform as IDA.'],
    ],
    cta: { title: 'Need software built for your work?', words: 'Talk it through with Intelligent Analytics, our sister company.', label: 'Book a discovery call', href: IA_BOOKING },
    ld: { sub: 'Custom software; nonprofit case management', offer: false },
  },
];

/** Plain words of a list item. */
export const itemText = (x) => (typeof x === 'string' ? x : x.t);
/** The words of a list item with its Coming soon mark, as page HTML. */
export const itemHtml = (x) => (typeof x === 'string' ? x : `${x.t} <strong>(Coming soon)</strong>`);
/** A page's address. */
export const pathOf = (p) => `/products/${p.key}/`;
/** The "Ask IDA about X" button's link: the bubble opens with the question asked (lib/askIda/ask-ida.browser.js). */
export const askHref = (p) => `#ask=${encodeURIComponent(p.ask)}`;

/** The page's SoftwareApplication + BreadcrumbList JSON-LD (one Raw HTML block). Offer = the real Free plan, $0. */
export function productJsonLd(p) {
  const url = `${ORIGIN}${pathOf(p)}`;
  const app = {
    '@type': 'SoftwareApplication', '@id': `${url}#app`, name: p.k, alternateName: `${p.k} by IDA AI`,
    applicationCategory: 'BusinessApplication', applicationSubCategory: p.ld.sub, operatingSystem: 'Web', url,
    description: p.description, publisher: { '@type': 'Organization', name: 'IDA AI', url: `${ORIGIN}/` },
    ...(p.ld.offer ? { offers: { '@type': 'Offer', name: `${p.k} Free`, price: '0', priceCurrency: 'USD', url: `${ORIGIN}/pricing/#${p.key}` } } : {}),
  };
  const crumbs = { '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: `${ORIGIN}/` },
    { '@type': 'ListItem', position: 2, name: 'Products', item: `${ORIGIN}/products/` },
    { '@type': 'ListItem', position: 3, name: p.k, item: url },
  ] };
  return { '@context': 'https://schema.org', '@graph': [app, crumbs] };
}
/** The Raw HTML widget's code: one script block (no "<" inside the JSON, so it cannot close the tag). */
export const productJsonLdHtml = (p) => `<script type="application/ld+json">${JSON.stringify(productJsonLd(p)).replace(/</g, '\\u003c')}</script>`;

export default { PRODUCT_PAGES, ORIGIN, IA_BOOKING, LEVEL_NAMES, itemText, itemHtml, pathOf, askHref, productJsonLd, productJsonLdHtml };
