// scripts/dev/ia-site/seoPages.mjs: the lower half of every Intelligent Analytics page, written for search engines and
// AI search (Brandon approved the plan and the mockup 15 Nov 2026: knowledge-base projects/PLAN_IA_SITE_SEO_AI_SEARCH_2026-11-15.md
// and walks/MOCKUP_IA_SEO_PAGE_2026-11-15.html), and every page's keyword search title and description (plan section 3).
//
// Brandon 15 Nov 2026: "Like business friendly stuff at the top then other sections below it that maybe aren't customer
// friendly but tell Google and LLMs what we do." Then: "the service pages and the extra pages are not SEO design like we
// stated" -> every page but the legal pages, data deletion, the hidden case studies and the 404.
//
// The approved answers to the mockup's questions: industries named only (never a client); "Urbandale, the Des Moines metro,
// across Iowa, and anywhere in the US remotely", no town list; Brandon named with his role (his LinkedIn link waits for the
// address); the quieter look below the top; the keyword titles on every page.
//
// Rules kept: no prices or charges, no email address, "discovery call" (never "free call"), no invented facts (no client
// names, counts, reviews or years), quiet confidence, American spelling, no em dashes. Every fact is from the approved copy
// (projects/IA_SITE_COPY_2026-11-13.md), the engagement pages' live text (engagements.mjs) or the plan. HESTIA lists only
// what is live on production today (the 19 Nov features wait for that release).
//
// Pure data: design.mjs draws it with Website Studio widgets (headings, text, cards, an Accordion with "Mark these as
// questions and answers for search engines (FAQ)" on, a Button group).

export const UPDATED = 'November 2026';
export const PERSON = { name: 'Brandon Sheriff', role: 'founder of Intelligent Analytics' };

/** The posts the pages link to (Bring posts over from WordPress, dev 15 Nov 2026: each at /insights/<slug>/), by their title. */
export const POST_TITLES = Object.freeze({
  'local-seo-rankings-service-business': 'How Local SEO Rankings Actually Work for Service Businesses',
  'local-seo-why-your-smb-is-invisible-online': 'Why Your Small Business Is Invisible Online - And How Local SEO Changes That',
  'google-business-profile-optimization-2026': 'Google Business Profile Optimization in 2026: The Reset Most Local Businesses Missed',
  'what-is-generative-engine-optimization-geo': 'What Is GEO? The Small Business Guide to Generative Engine Optimization',
  'schema-markup-local-business': 'Schema Markup for Service Businesses: What to Add First',
  'internal-linking-small-business-website': 'Internal Linking for a Small Business Website: The Cheapest SEO Fix',
  'website-speed-seo-ranking-impact': "Your Website Speed Is a Ranking Factor. Here's What the Data Actually Says.",
  'ai-search-trust-signals-small-business': "Why AI Search Doesn't Know Who to Trust - And What That Means for Your Business",
  'keyword-research-explained': 'How Keyword Research Actually Works (And How to Do It Without Guessing)',
  'why-your-best-ranking-page-might-not-be-homepage': 'Why Your Best-Ranking Page Might Not Be Your Homepage',
  'seo-content-that-doesnt-sound-like-seo-2026': "SEO Content That Doesn't Sound Like SEO",
  'why-seo-rankings-move-service-business': 'Why Your Search Rankings Move - And What to Do About It',
  'ai-search-business-visibility-2026': "What AI Search Means for Your Business's Online Visibility",
  'speed-to-lead-response-time': 'Speed to Lead: Why the First Response Wins the Job',
  'sales-pipeline-stages-small-business': 'How to Build a Sales Pipeline With Stages That Match How You Sell',
  'referral-program-service-business': 'Referral Program for a Service Business: How to Build One That Runs',
  'lead-capture-form-service-business': 'What a Lead Capture Form Should Actually Do',
  'what-actually-makes-a-lead-sales-ready': 'What Actually Makes a Lead Sales-Ready',
  'email-sequence-service-business': 'The Email Sequence Every Service Business Should Have Running',
  'sms-marketing-for-service-businesses-2026': 'SMS Marketing for Service Businesses: What Actually Gets Replies',
  'customer-acquisition-cost-service-business': 'Customer Acquisition Cost: The Number Most Service Businesses Never Calculate',
  'segment-most-businesses-forget-past-customers': 'The Segment Most Businesses Forget: Past Customers Who Went Quiet',
  'dispatch-scheduling-small-service-business': 'Dispatch and Scheduling for a Small Service Operation',
  'scheduling-multiple-technicians-without-whiteboard': 'Scheduling Multiple Technicians Without the Whiteboard',
  'job-workflow-revenue-leaks-service-business': "How to Build a Job Workflow That Doesn't Leak Revenue",
  'job-workflow-explained': 'How a Job Should Flow: From First Call to Final Payment',
  'quote-to-job-gap-service-business': 'The Quote-to-Job Gap: Where Service Business Revenue Gets Left Behind',
  'customer-portal-service-business': 'How a Customer Portal Changes the Service Relationship',
  'job-briefing-service-technicians': 'Job Briefing for Service Technicians: What They Need Before Arriving',
  'seasonal-service-business-scheduling': 'Getting a Service Business Ready for the Winter Switch',
  'approval-workflow-automation': 'When an Automation Should Ask a Person First',
  'meeting-that-should-have-been-an-automation': 'The Meeting That Should Have Been an Automation',
  'what-an-ai-agent-does-differently-than-automation': 'What an AI Agent Actually Does Differently Than Automation',
  'anatomy-of-one-automated-workflow': 'The Anatomy of One Automated Workflow: From Missed Call to Booked Job',
  'notification-vs-workflow-automation': 'The Difference Between a Notification and a Workflow',
  'automate-before-next-hire-small-business': '5 Things You Should Automate Before Your Next Hire',
  'workflow-automation-small-business': "What Workflow Automation Actually Does for a Small Business (And What It Doesn't)",
  'scope-software-project': 'How to Scope a Custom Software Project on One Page',
  'when-to-build-vs-buy-decision-framework': 'When to Build vs. Buy: A Simple Decision Framework',
  'real-cost-of-good-enough-software': 'The Real Cost of "Good Enough" Software',
  'custom-software-vs-saas-when-to-build': 'When SaaS Stops Working: A Practical Guide to Custom Software vs Off-the-Shelf',
  'same-team-builds-and-implements': 'What Changes When the Same Team Builds and Implements',
  'kpi-dashboards-what-to-actually-track-as-a-small-business': "You're Probably Tracking the Wrong Numbers. Here's How to Fix That.",
  'margin-per-job-service-business': "Margin Per Job: The Number Your Service Business Probably Isn't Tracking",
  'unit-economics-service-business': 'What Unit Economics Actually Means for a Service Business',
  'unit-economics-5-person-service-business-2026': 'Unit Economics for a 5-Person Service Business',
  'break-even-per-job-when-to-say-no': 'Break-Even Per Job: The Number That Tells You When to Say No',
  'labor-utilization-rate-service-business': 'Labor Utilization Rate for a Service Business: The Gap Hiding in Your Margins',
  'what-custom-reporting-actually-means': 'What "Custom Reporting" Actually Means for a Small Business',
  'track-business-expenses-service-business': 'Where Receipts Go to Disappear: Tracking Business Costs Without a Shoebox',
  'plan-software-integration': 'How to Map Your Workflows Before You Connect Two Tools',
  'integration-debt-disconnected-software-stack': 'Integration Debt: The Hidden Cost of a Disconnected Software Stack',
  '8020-of-smb-tech-stack': 'The 80/20 of an SMB Tech Stack',
  'how-to-evaluate-business-tools': 'How to Evaluate Any Business Tool Before You Buy It',
  'what-actually-happens-small-business-gets-hacked': 'What Actually Happens When a Small Business Gets Hacked',
  'document-business-processes-hiring': 'Write It Down Once: Documenting How Your Business Runs Before You Hire',
  'quiet-death-of-annual-strategic-plan': 'The Quiet Death of the Annual Strategic Plan',
  'you-dont-own-your-audience-social-media-attention-economy': "You Don't Own Your Audience, And Social Media Is Counting On That",
  'what-happens-to-trust-when-everyone-has-ai': 'What Happens to Trust When Everyone Has AI',
  'how-to-claim-verify-google-business-listing-2026': 'How to Claim and Verify Your Google Business Listing',
  'how-to-set-up-lead-capture-form': 'How to Set Up a Lead Capture Form That Actually Qualifies Leads',
  'how-to-read-a-custom-report': 'How to Read a Custom Report',
  'how-to-read-unit-economics-dashboard-2026': 'How to Read Your Unit Economics Dashboard',
});

/* ── keyword search titles (60 or fewer) and descriptions (155 or fewer), plan section 3, "free call" said as "discovery call" ── */
const D = 'A fixed-price engagement after a discovery call.';
export const SEO_META = Object.freeze({
  home: ['Intelligent Analytics | Des Moines Small Business Consulting', 'Business consultants in Urbandale, Iowa. We set up the website, marketing, operations and reporting a small business runs on, then stay with you.'],
  services: ['Small Business Consulting Services | Intelligent Analytics', 'Websites and SEO, marketing and CRM, operations, automations, custom software, reporting, integrations, IT, hosting and branding. One team in Iowa.'],
  byb: ['Build Your Business: Four Tracks | Intelligent Analytics', 'Four consulting tracks that cover the whole business: Brand, Foundation, Clarity and Engine. Fixed-price engagements after a discovery call.'],
  'svc-web': ['Website Design and SEO, Des Moines | Intelligent Analytics', 'Small business website design and local SEO from Urbandale, Iowa. Planned, written, built and found on Google and AI search. Book a discovery call.'],
  'svc-leads': ['CRM, Marketing and Lead Generation | Intelligent Analytics', 'We set up your CRM, campaigns and lead capture so every lead is answered and tracked. Marketing that runs, from Urbandale, Iowa. Book a discovery call.'],
  'svc-ops': ['Job, Scheduling and Booking Setup | Intelligent Analytics', 'Jobs, scheduling, dispatch and online booking set up for service businesses, from first call to final payment. Book a discovery call.'],
  'svc-auto': ['Business Automation Consulting | Intelligent Analytics', 'We automate the repeat work in your business: follow-ups, reminders, approvals and handoffs, with a person in the loop where it matters.'],
  'svc-code': ['Custom Software for Small Business | Intelligent Analytics', 'Custom web apps, data engineering and reporting built for how your business works. A fixed-price proposal after a discovery call. Urbandale, Iowa.'],
  hestia: ['HESTIA: Nonprofit Client Software | Intelligent Analytics', 'HESTIA keeps the people you serve, the help you give and your funder reports in one place. Set up and supported by Intelligent Analytics in Iowa.'],
  'svc-chart': ['KPI Dashboard Consulting and Reports | Intelligent Analytics', 'Pick the numbers that matter, get your data in one place and read it at a glance. KPI frameworks, dashboards and reports for small businesses.'],
  'svc-link': ['Systems Integration Consulting | Intelligent Analytics', 'We connect the tools you already use so data moves on its own. Keep the software you like and still see everything in one place.'],
  'svc-it': ['Small Business IT and Microsoft 365 | Intelligent Analytics', 'Microsoft 365, business email, domains and user accounts, set up right and kept that way. Small business IT from Urbandale, Iowa.'],
  'svc-host': ['Website Hosting and Care Plans | Intelligent Analytics', 'We host your website, handle the domain, keep it updated and backed up, and help whenever you need a change. A person to call in Urbandale, Iowa.'],
  'svc-brand': ['Small Business Branding and Logos | Intelligent Analytics', "Logo, colors, fonts and a voice that's yours, used the same way on your website, emails, trucks and invoices. Small business branding."],
  'track-brand': ['Brand Track: Marketing Consulting | Intelligent Analytics', 'Website strategy, SEO strategy, lead generation and a digital brand audit for small businesses. Fixed-price engagements after a discovery call.'],
  'track-foundation': ['Foundation: Operations Consulting | Intelligent Analytics', 'Process mapping, workflow design, an operations audit and portal planning for service businesses. Fixed-price engagements after a discovery call.'],
  'track-clarity': ['Clarity Track: Analytics Consulting | Intelligent Analytics', 'Data strategy, a KPI framework and report design so you know which numbers matter and can read them. Fixed-price engagements, discovery call first.'],
  'track-engine': ['Engine Track: Automation Consulting | Intelligent Analytics', 'Tech stack assessment, integration planning, automation strategy and Microsoft 365. Fewer subscriptions, real automation. Discovery call first.'],
  'eng-website-strategy': ['Website Strategy for Small Business | Intelligent Analytics', `Plan the pages, words and flow before design starts, so the site turns visitors into calls. ${D}`],
  'eng-seo-strategy': ['Local SEO Strategy Consulting | Intelligent Analytics', `Keywords, content and local search planned so the right people find you on Google and AI search. ${D}`],
  'eng-lead-generation-strategy': ['Lead Generation Strategy Consulting | Intelligent Analytics', `Capture, follow-up and tracking planned as one system, so leads stop slipping. ${D}`],
  'eng-digital-brand-audit': ['Digital Marketing Audit Services | Intelligent Analytics', `A full look at how you show up online: website, search, reviews and follow-up, with the fixes in order. ${D}`],
  'eng-process-mapping': ['Business Process Mapping Consultant | Intelligent Analytics', `We write down how work really flows through your business, find where it leaks time and money, and fix it. ${D}`],
  'eng-workflow-design': ['Workflow Design Consulting | Intelligent Analytics', `Approvals, handoffs and automations designed so the process becomes the way the business runs. ${D}`],
  'eng-operations-audit': ['Operations Audit for Small Business | Intelligent Analytics', `Find what's slowing the business down before it costs you more, with the fixes in the order that pays off. ${D}`],
  'eng-portal-strategy': ['Customer Portal Strategy and Design | Intelligent Analytics', `Plan what customers and your team see and do in their portals, so people actually use them. ${D}`],
  'eng-data-strategy': ['Data Strategy for Small Business | Intelligent Analytics', `Decide what to track, where it lives and how to trust it, before anyone builds a dashboard. ${D}`],
  'eng-kpi-framework': ['KPI Consulting and KPI Framework | Intelligent Analytics', `The few numbers that actually drive your business, defined and tracked the same way every month. ${D}`],
  'eng-reporting-design': ['Dashboard Design Consulting | Intelligent Analytics', `Reports and dashboards designed for the person who reads them, so they get opened and acted on. ${D}`],
  'eng-tech-stack-assessment': ['Technology Assessment Services | Intelligent Analytics', `What you pay for, what overlaps and what to cut: a plain review of your software and tech. ${D}`],
  'eng-integration-planning': ['Integration Planning Consulting | Intelligent Analytics', `How your tools should connect, planned before anything is built, so data moves on its own. ${D}`],
  'eng-automation-strategy': ['Automation Strategy Consulting | Intelligent Analytics', `What to automate first, what to leave to a person, and how to keep it running. ${D}`],
  'eng-microsoft-solutions': ['Microsoft 365 Consulting | Intelligent Analytics', `Microsoft 365 set up for how your business works: Teams, SharePoint, Power Automate and Power BI. ${D}`],
  how: ['How Business Consulting Works | Intelligent Analytics', 'A discovery call, a written plan and a fixed price, then we set it up and stay with you. How a project with Intelligent Analytics goes, start to finish.'],
  pricing: ['How We Price Our Work | Intelligent Analytics', 'Fixed-price projects, monthly retainers or pay as you go. Every price is agreed in writing after a discovery call, before any work starts.'],
  'case-studies': ['Case Studies | Intelligent Analytics', 'Real work for real clients: what the problem was, what we did and what changed.'],
  about: ['About Intelligent Analytics | Consultants in Urbandale, Iowa', 'Intelligent Analytics is a business consulting firm in Urbandale, Iowa. We help small businesses and nonprofits set up how they run, and keep it running.'],
  nonprofits: ['Nonprofit Consulting and Software | Intelligent Analytics', 'Preferred pricing for nonprofits on consulting and setup, fixed-price projects that fit a grant budget, and HESTIA. Book a discovery call.'],
  insights: ['Articles, How-To and Newsletter | Intelligent Analytics', 'Plain-English articles, how-tos and a monthly newsletter on running a small business: marketing, operations, numbers, automation and software.'],
  articles: ['Articles for Small Business Owners | Intelligent Analytics', 'Articles on marketing, operations, numbers, automation and software for small businesses and nonprofits, from consultants in Urbandale, Iowa.'],
  'how-to': ['How-To Guides | Intelligent Analytics', 'Step-by-step guides for small business owners: pipelines, lead capture, keyword research, workflows and more, plus the IDA AI demo videos.'],
  'intelligence-brief': ['The Intelligence Brief Newsletter | Intelligent Analytics', "One letter a month on what's changing for small businesses and what to do about it. Read every issue in the archive."],
  contact: ['Contact Intelligent Analytics | Book a Discovery Call', 'Book a discovery call or phone 515-200-2100, Monday to Friday, 9 to 5 Central. Intelligent Analytics, business consultants in Urbandale, Iowa.'],
  'privacy-policy': ['Privacy Policy | Intelligent Analytics', 'How Intelligent Analytics handles your information.'],
  terms: ['Terms and Conditions | Intelligent Analytics', 'Terms for working with Intelligent Analytics.'],
  'data-deletion': ['Data Deletion Instructions | Intelligent Analytics', 'How to ask Intelligent Analytics to delete your data.'],
});

/* ── shared lines ─────────────────────────────────────────────────────────── */
const NP = '<a href="/non-profit-commitment/">Our commitment to nonprofits</a>';
/** Where we work (approved answer to the mockup's question 3), with the page's own verb. */
export const whereLine = (doing = 'work with businesses and nonprofits') => `We're in Urbandale, in the Des Moines metro. We ${doing} across Iowa, and anywhere in the US on calls and screen shares. We come on site when it helps.`;
const entity = (does) => `Intelligent Analytics is a business consulting firm in Urbandale, Iowa that ${does} for small businesses and nonprofits.`;
const COST = (what) => [`How much does ${what} cost?`, 'Every project is priced after a discovery call, once we know what you need. You get a fixed price in writing before any work starts.'];
const ENG_COST_LONG = ['How is the price set?', 'The engagement is scoped on a discovery call. You get a fixed-price proposal in writing before any work begins, so you know the number up front.'];
const OUTSIDE = (work) => [`Do you work with businesses outside Des Moines?`, `Yes. We're in Urbandale, Iowa, and most ${work} happens on calls and screen shares, so we work with clients across the country.`];

/** "Who it's for" by area: industries named, never a client (approved answer to question 2). */
const WHO = {
  web: [
    ['Lawn and snow care', "Every season's services on one site, pages for the towns you serve, and booking that follows the season."],
    ['Dental offices', 'Clear services, new-patient information and an easy way to ask for a visit.'],
    ['Agriculture businesses', 'What you offer, explained plainly, and a fast way to reach the right person.'],
    ['Nonprofits', `What you do, who you serve and how people can help, easy to find. ${NP}.`],
    ['Other service businesses', 'Any business whose next customer starts with a search and has outgrown a basic site.'],
  ],
  leads: [
    ['Lawn and snow care', 'Quotes followed up fast, and past customers reminded before each season starts.'],
    ['Dental offices', 'New-patient inquiries answered quickly, and patients who went quiet invited back.'],
    ['Agriculture businesses', 'Inquiries routed to the right person, and repeat buyers kept in touch with.'],
    ['Nonprofits', `Donors, volunteers and supporters kept in one list and followed up with. ${NP}.`],
    ['Other service businesses', 'Any business losing leads to slow follow-up or a spreadsheet of names.'],
  ],
  ops: [
    ['Lawn and snow care', 'Crews, routes and recurring visits scheduled, and the switch between seasons planned ahead.'],
    ['Dental offices', 'Booking, reminders and front desk handoffs that hold up on a busy day.'],
    ['Agriculture businesses', 'Orders, field work and office handoffs that do not depend on one person remembering.'],
    ['Nonprofits', `Intake, case work and handoffs between staff and volunteers, done the same way every time. ${NP}.`],
    ['Other service businesses', 'Any business that has outgrown the whiteboard, sticky notes and five logins.'],
  ],
  auto: [
    ['Lawn and snow care', 'Quote follow-ups, visit reminders and the end-of-job steps done for you.'],
    ['Dental offices', 'Reminders and follow-ups that go out on time without the front desk retyping them.'],
    ['Agriculture businesses', 'Order and delivery updates, approvals and handoffs between the office and the field.'],
    ['Nonprofits', `Volunteer reminders, approvals and report steps that run without manual copying. ${NP}.`],
    ['Other service businesses', 'Any team doing the same steps every day by hand.'],
  ],
  code: [
    ['Service businesses', 'A process specific to you that off-the-shelf software makes you bend around.'],
    ['Agriculture businesses', 'Data from several systems pulled into one place, with reports your team can build.'],
    ['Nonprofits', `HESTIA for the people you serve, the help you give and your funder reports. ${NP}.`],
    ['Teams with a one-of-a-kind problem', 'Work that crosses several systems where nobody owns the gaps.'],
  ],
  chart: [
    ['Lawn and snow care', 'Margin per job and per crew, by season, so you know which work pays.'],
    ['Dental offices', 'The few numbers that show how the office is running, read the same way every month.'],
    ['Agriculture businesses', 'Numbers from several systems brought into one view you can trust.'],
    ['Nonprofits', `The people served, the help given and what your funders ask you to report. ${NP}.`],
    ['Other service businesses', 'Any owner who wants the numbers without opening a spreadsheet.'],
  ],
  link: [
    ['Lawn and snow care', 'Scheduling, billing and follow-up tools connected, so nobody types a customer in twice.'],
    ['Dental offices', 'Office tools connected so the front desk does less copying between screens.'],
    ['Agriculture businesses', 'Office and field systems connected, with the numbers landing in one place.'],
    ['Nonprofits', `Donation, case and email tools connected, with less manual work at report time. ${NP}.`],
    ['Other service businesses', 'Any business whose tools do not talk, so people do the typing.'],
  ],
  it: [
    ['Small offices', 'Email that lands, accounts people can get into, and files everyone can find.'],
    ['Teams in the field', 'Phones and laptops set up with the same accounts and access as the office.'],
    ['Nonprofits', `Staff and volunteer accounts added and removed cleanly as people come and go. ${NP}.`],
    ['Growing businesses', 'User accounts and access handled each time someone joins or leaves.'],
  ],
  host: [
    ['Service businesses', 'A site that stays fast and safe while you run the business.'],
    ['Businesses with a site someone else built', 'We take it over, check it and keep it up to date.'],
    ['Nonprofits', `A site that keeps working between busy seasons, with a person to call. ${NP}.`],
    ['Owners who want changes made', 'A call or a note, and the change is made for you.'],
  ],
  brand: [
    ['Lawn and snow care', 'A look that reads the same on the truck, the yard sign, the invoice and the website.'],
    ['Dental offices', 'A calm, clear look and voice that patients recognize everywhere.'],
    ['Agriculture businesses', 'A brand that says plainly what you do, on paper and online.'],
    ['Nonprofits', `A look and voice that tell your story the same way to donors, volunteers and the people you serve. ${NP}.`],
    ['Other service businesses', 'Any business whose logo, colors and words drift from place to place.'],
  ],
};
WHO.brandTrack = WHO.web;
WHO.foundation = WHO.ops;
WHO.clarity = WHO.chart;
WHO.engine = WHO.link;

/** The tracks' engagements, by page id, for related links. */
const ENG = {
  brand: [['Website Strategy', '/build-your-business/brand/website-strategy/'], ['SEO Strategy', '/build-your-business/brand/seo-strategy/'], ['Lead Generation Strategy', '/build-your-business/brand/lead-generation-strategy/'], ['Digital Brand Audit', '/build-your-business/brand/digital-brand-audit/']],
  foundation: [['Process Mapping', '/build-your-business/foundation/process-mapping/'], ['Workflow Design', '/build-your-business/foundation/workflow-design/'], ['Operations Audit', '/build-your-business/foundation/operations-audit/'], ['Portal Strategy', '/build-your-business/foundation/portal-strategy/']],
  clarity: [['Data Strategy', '/build-your-business/clarity/data-strategy/'], ['KPI Framework', '/build-your-business/clarity/kpi-framework/'], ['Reporting Design', '/build-your-business/clarity/reporting-design/']],
  engine: [['Tech Stack Assessment', '/build-your-business/engine/tech-stack-assessment/'], ['Integration Planning', '/build-your-business/engine/integration-planning/'], ['Automation Strategy', '/build-your-business/engine/automation-strategy/'], ['Microsoft Solutions', '/build-your-business/engine/microsoft-solutions/']],
};
const TRACK_OF = { brand: ['Build Your Brand', '/build-your-business/brand/'], foundation: ['Build Your Foundation', '/build-your-business/foundation/'], clarity: ['Build Your Clarity', '/build-your-business/clarity/'], engine: ['Build Your Engine', '/build-your-business/engine/'] };

/* ── the pages ─────────────────────────────────────────────────────────────
 * Each page: entity (title, lines[], person), included (title, lead, groups), steps (title, items), who (title, lead,
 * items), where (the verb), faq (title, items), related (services: service keys or [label, href]; more: a heading and
 * [label, href] links; posts: slugs).
 */
export const SEO = {
  /* ── 1. Website design and SEO: the approved mockup's copy ── */
  'svc-web': {
    entity: { title: 'Website design and SEO from Intelligent Analytics', person: true, lines: [
      "Intelligent Analytics is a business consulting firm in Urbandale, Iowa that plans, writes, designs and builds websites for small businesses and nonprofits, and sets up the local SEO that helps them get found on Google and in AI search tools such as ChatGPT, Claude, Perplexity and Google's AI Overviews.",
      'Every site is planned before it is designed, written with the owner in their own words, and handed over in a form they can edit themselves. The same team stays on for hosting, changes and SEO if you want us to.',
    ] },
    included: { title: "What's included in a website project", lead: 'A website project with us covers the plan, the words, the build and the setup that gets it found. Here is the full list.', groups: [
      ['The plan', ['A page list: every page the site needs and what each one is for.', 'What each page says, and the one thing a visitor should do next.', 'The search words each page is built around, chosen from what your customers type.']],
      ['The words', ['Copy written with you, in your words.', 'A search title and description for every page.', 'The questions your customers ask, answered on the page.']],
      ['The build', ['Desktop and phone layouts.', 'Fast pages with clear headings.', 'A Book a call or contact button on every page.', 'A site you can edit yourself, or have us edit for you.']],
      ['Getting found', ['Your Google Business Profile set up or cleaned up, matching your site.', 'Service pages and service-area pages.', 'Structured data (schema markup) for your business, your services and your questions.', 'A sitemap and robots file, sent to Google and Bing.']],
      ['Leads', ['Forms and booking that land in your CRM, not a forgotten inbox.', "Every lead's source tracked, so you know which pages bring calls."]],
      ['Launch and after', ['Old addresses that rank are kept; the rest are redirected, one hop each.', 'Search Console and analytics set up in your name.', 'The first weeks watched closely, then a short list of next steps for SEO, in plain words.']],
    ] },
    steps: { title: 'How a website project works, step by step', items: [
      ['A discovery call.', "You tell us about the business, your customers and what the site needs to do. We tell you straight what we'd do."],
      ['The plan and a fixed price.', 'You get the page list, the search words for each page and a fixed price in writing before we start.'],
      ['Words and pictures.', 'We write the pages with you. You send what you have: your logo, photos, the old site. If you are starting fresh, we start fresh with you.'],
      ['Design and build.', 'The first full draft is usually ready in about two weeks. You see it as it comes together and tell us what to change.'],
      ['Launch.', 'We point your domain at the new site, redirect the old addresses, set up Search Console, analytics and your Google Business Profile, and send the sitemap to Google and Bing.'],
      ['The first weeks.', 'We watch what people search for and click, fix what shows up, and hand you a short list of next steps.'],
      ['After that.', "Hosting and care keeps the site fast, safe and up to date, and we're a call away whenever you want a change."],
    ] },
    who: { title: 'Who we build websites for', lead: 'Small businesses and nonprofits that win work when someone nearby searches for what they do.', items: WHO.web },
    where: 'build websites for businesses',
    faq: { title: 'Questions about websites and SEO', items: [
      COST('a small business website'),
      ['Do you build websites for businesses outside Des Moines?', "Yes. We're in Urbandale, Iowa, and most website work happens on calls and screen shares, so we work with clients across the country."],
      ['What is local SEO, and does my business need it?', 'Local SEO is the work that helps your business show up when people nearby search for what you do: your Google Business Profile, your service and service-area pages, and the same name, phone and hours everywhere online. If your customers find you by searching, you need it.'],
      ["How do I get my business to show up in ChatGPT, Claude or Google's AI answers?", "AI search tools answer from pages they can read and trust. Pages that say plainly what you do and where, questions answered in your own words, structured data, and a business profile that matches your site all help. We set those up as part of the site. Nobody can promise a place in an AI answer, and we won't."],
      ['What is GEO (generative engine optimization)?', 'GEO is SEO for AI answers: making your pages easy for tools like ChatGPT and Perplexity to read, trust and quote. <a href="/insights/what-is-generative-engine-optimization-geo/">Read our guide to GEO</a>.'],
      ['How long does SEO take to work?', 'It depends on your market and where you start. We set up Search Console on day one, so you can see searches and clicks as they come in, and we go over the first weeks with you.'],
      ['Can you help with my Google Business Profile?', 'Yes. We set it up or clean it up, and make sure it matches your website.'],
      ['Will a new website hurt my Google rankings?', "It can if old addresses are dropped. We keep the addresses that already rank and redirect the rest, one hop each, so you keep the traffic you've earned."],
      ['Can I update the website myself?', 'Yes. You can edit it yourself, or have us edit it for you.'],
      ['Do you write the content?', 'Yes, with you. We write in your words, and everything on the site is true to your business.'],
      ['Do you host the website too?', 'Yes. Hosting and care covers the domain, hosting, updates and backups, with a person to call.'],
      ['What do I need to get started?', 'A discovery call. If you have a logo, photos or an old site, bring them. If not, we start from where you are.'],
    ] },
    related: { services: ['brand', 'leads', 'host'], more: ['In Build Your Brand', [ENG.brand[0], ENG.brand[1], ENG.brand[3]]], postsTitle: 'Read more on websites and search', posts: ['local-seo-rankings-service-business', 'google-business-profile-optimization-2026', 'what-is-generative-engine-optimization-geo', 'schema-markup-local-business', 'internal-linking-small-business-website', 'website-speed-seo-ranking-impact', 'ai-search-trust-signals-small-business', 'keyword-research-explained'] },
  },

  /* ── 2. Home ── */
  home: {
    entity: { title: 'About Intelligent Analytics', lines: [
      'Intelligent Analytics is a business consulting firm in Urbandale, Iowa, in the Des Moines metro. We work with small businesses and nonprofits on the website, the marketing, the operations, the numbers and the tech underneath, and we stay to keep it running.',
      "Our services are website design and SEO; marketing, CRM and leads; operations setup; automations; custom software; reporting and insights; integrations; IT work; hosting and care; and branding and design. Build Your Business groups the planning work into four tracks: Brand, Foundation, Clarity and Engine.",
      "Our clients run on IDA AI, our sister company's software, and we run the plan with them there.",
    ] },
    where: 'work with businesses and nonprofits',
    faq: { title: 'Questions about working with Intelligent Analytics', items: [
      ['What does Intelligent Analytics do?', 'We are business consultants. We find what is holding the business back, then set up the website, marketing, operations, reporting and tech to fix it, and stay with you after.'],
      ['Where is Intelligent Analytics?', "In Urbandale, Iowa, in the Des Moines metro. Most work happens on calls and screen shares, so we work with clients across the country, and we come on site when it helps."],
      ['Who do you work with?', 'Small businesses and nonprofits: service businesses that have outgrown spreadsheets, nonprofits that report to funders, and teams that need something built that off-the-shelf software will not do.'],
      ['How do I start?', 'Book a discovery call. You tell us what is working and what is not, and you leave with a clear next step.'],
      ['How do you price your work?', 'Projects are fixed price, agreed in writing before we start. Ongoing work is a monthly retainer or pay as you go. <a href="/pricing/">How we price our work</a>.'],
      ['What is IDA AI?', "IDA AI is our sister company's software: your website, customers, jobs, books and reports in one place. It's what we set up for our clients."],
    ] },
    related: { services: ['web', 'leads', 'ops', 'chart'], more: ['Build Your Business', [['Brand', '/build-your-business/brand/'], ['Foundation', '/build-your-business/foundation/'], ['Clarity', '/build-your-business/clarity/'], ['Engine', '/build-your-business/engine/']]], postsTitle: 'Read more', posts: ['same-team-builds-and-implements', 'quiet-death-of-annual-strategic-plan', '8020-of-smb-tech-stack', 'document-business-processes-hiring'] },
  },

  /* ── 3. Integrations ── */
  'svc-link': {
    entity: { title: 'Systems integration consulting from Intelligent Analytics', person: true, lines: [
      entity('plans and builds integrations between the software a business already uses, so data moves on its own'),
      'We map how your work moves first, then connect the tools you keep, move data out of old systems and keep an eye on the connections so they keep running. You keep the software you like and still see everything in one place.',
    ] },
    included: { title: "What's included in an integration project", lead: 'An integration project covers the map, the connections, the move off old systems and the care after.', groups: [
      ['The map', ['How your work and your data move today, step by step.', 'Which tool is the source of truth for each kind of record.', 'What should move on its own, and when.']],
      ['The connections', ['Your tools connected to IDA, where your strategy runs.', 'The tools you like kept, and connected in.', 'Rules for matching records, so the same customer is one customer everywhere.']],
      ['Moving off old systems', ['Data moved out of systems you are leaving, cleaned on the way.', 'Checked with you before you switch.']],
      ['After it is live', ['Connections watched so they keep running smoothly.', 'A heads-up when something needs a person.', 'Changes as your tools change.']],
    ] },
    steps: { title: 'How an integration project works, step by step', items: [
      ['A discovery call.', 'You tell us which tools you use and where people retype data today.'],
      ['The map.', 'We map how data should move between your systems before anything is connected.'],
      ['The plan and a fixed price.', 'You get the list of connections, the order of the work and a fixed price in writing.'],
      ['Connect and test.', 'We connect the tools, move the data and test it with your real records.'],
      ['Switch over.', 'Your team works the new way, and the retyping stops.'],
      ['Keep it running.', 'We watch the connections and fix what breaks, on a monthly retainer or when you call.'],
    ] },
    who: { title: 'Who we connect systems for', lead: 'Small businesses and nonprofits running on several tools that do not talk to each other.', items: WHO.link },
    where: 'connect systems for businesses',
    faq: { title: 'Questions about systems integration', items: [
      ['What is systems integration consulting?', 'It is planning and building the connections between your business software, so a record entered once shows up everywhere it is needed. The consulting part is deciding what should connect, how, and in what order, before anything is built.'],
      COST('an integration project'),
      ['Do I have to switch tools?', 'No. Keep the tools you like. We connect them in, so your numbers still land in one place.'],
      ['Where do we start?', `With a map of how your work moves today. <a href="/insights/plan-software-integration/">Read How to Map Your Workflows Before You Connect Two Tools</a>, or bring it to a discovery call.`],
      ['Can you move data out of an old system?', 'Yes. We move it, clean it on the way and check it with you before you switch.'],
      ['What if a tool has no built-in connection?', 'Most modern business software offers a way in, through an API or an export. We pick the right way to connect each one, and tell you plainly when a connection is not worth building.'],
      ['What happens when a connection breaks?', 'You get a heads-up when something needs a person, and so do we. On a monthly retainer we watch the connections and fix them.'],
      ['How is this different from Integration Planning?', '<a href="/build-your-business/engine/integration-planning/">Integration Planning</a> is the plan on its own, a spec any team can build from. This service is the plan and the build together.'],
      OUTSIDE('integration work'),
      ['Do you build custom integrations?', 'Yes, when the tools need it. See <a href="/services/custom-software/">Custom software</a>.'],
    ] },
    related: { services: ['auto', 'code', 'chart'], more: ['In Build Your Engine', [ENG.engine[1], ENG.engine[0], ENG.engine[2]]], postsTitle: 'Read more on integrations', posts: ['plan-software-integration', 'integration-debt-disconnected-software-stack', '8020-of-smb-tech-stack', 'how-to-evaluate-business-tools'] },
  },
  'eng-integration-planning': {
    entity: { title: 'Integration planning from Intelligent Analytics', lines: [
      entity('plans how a business\'s software should connect, before any integration is built'),
      'Integration Planning is a fixed-price engagement in Build Your Engine. You get every integration listed, the data flow for each, the rules for matching records, error handling, security, and a build brief any development team can work from.',
    ] },
    who: { title: 'Who integration planning is for', lead: 'Businesses and nonprofits whose systems do not talk to each other, before they spend on building connections.', items: WHO.engine },
    where: 'plan integrations for businesses',
    faq: { title: 'Questions about integration planning', items: [
      ['What is integration planning?', 'It is deciding how your tools should connect before anyone builds a connection: what data moves, which way, when, and what happens when something fails.'],
      ['Why plan an integration before building it?', 'An integration built without a plan tends to copy bad data faster, or break the first time a tool changes. The plan settles the business rules first, so the build holds up.'],
      ['How long does integration planning take?', 'Most engagements run two to four weeks, depending on how many systems are involved.'],
      ENG_COST_LONG,
      ['Can you build the integrations after the plan?', 'Yes. See <a href="/services/integrations/">Integrations</a>: we build to the spec we wrote, or you hand it to your own team.'],
    ] },
    related: { services: ['link', 'auto', 'code'], more: ['In Build Your Engine', [ENG.engine[0], ENG.engine[2], ENG.engine[3]]], postsTitle: 'Read more on integrations', posts: ['plan-software-integration', 'integration-debt-disconnected-software-stack', 'how-to-evaluate-business-tools'] },
  },

  /* ── 4. Reporting ── */
  'svc-chart': {
    entity: { title: 'KPI dashboard consulting from Intelligent Analytics', person: true, lines: [
      entity('designs KPI frameworks, dashboards and business reports'),
      'We start with the questions you need answered, pick the few numbers that answer them, clean the data underneath and build reports for each person who reads them. Margin per job, cost to win a customer and the other numbers most service businesses never calculate are part of the work.',
    ] },
    included: { title: "What's included in a reporting project", lead: 'A reporting project covers the questions, the numbers, the data and the dashboards.', groups: [
      ['The questions', ['What you need to know to run the business, by person.', 'Which decisions each number should help you make.']],
      ['The numbers', ['A KPI framework: the handful of numbers that drive your business, not fifty from a template.', 'The exact calculation for each, written down.', 'Margin per job, cost to win a customer and other service business numbers.']],
      ['The data', ['Where each number comes from.', 'Data cleanup, so the numbers can be trusted.', 'Your data brought into one place.']],
      ['The dashboards', ['A dashboard for each person who reads it.', 'Drill-down from the summary to the detail.', 'In the reporting tool you use, including Power BI.']],
      ['After it is live', ['A monthly review of the numbers with you, on a monthly retainer.', 'New reports as your questions change.']],
    ] },
    steps: { title: 'How a reporting project works, step by step', items: [
      ['A discovery call.', 'You tell us what you need to know and where the numbers live today.'],
      ['Questions first.', 'We agree the questions the reports must answer, and who reads each one.'],
      ['The plan and a fixed price.', 'You get the list of numbers and reports and a fixed price in writing.'],
      ['Then data.', 'We find where each number lives, clean what is worth cleaning and bring it into one place.'],
      ['Then the dashboard.', 'Built for the person who reads it, then checked with them.'],
      ['Read it together.', 'We go over the numbers with you, monthly if you want us to.'],
    ] },
    who: { title: 'Who we build reports for', lead: 'Owners and teams who want to steer by their numbers without opening a spreadsheet.', items: WHO.chart },
    where: 'build reports and dashboards for businesses',
    faq: { title: 'Questions about KPIs, dashboards and reports', items: [
      ['What is KPI dashboard consulting?', 'It is choosing the few numbers that drive your business, defining them exactly, and building dashboards your team reads and acts on.'],
      COST('a dashboard or reporting project'),
      ['Which KPIs should a small business track?', 'Fewer than you would think. Most service businesses run well on five to twelve, with different ones shown to different roles. <a href="/insights/kpi-dashboards-what-to-actually-track-as-a-small-business/">Read more on which numbers to track</a>.'],
      ['My data is a mess. Can we still start?', "That's the normal starting point. We find what's worth cleaning and clean that first."],
      ['Do you work with Power BI?', 'Yes. The framework works with any reporting tool, and we build in Power BI when that is what your business runs.'],
      ['What is margin per job, and why track it?', 'It is what a job earns after its own costs. It shows which work pays and which work only keeps you busy. <a href="/insights/margin-per-job-service-business/">Read more on margin per job</a>.'],
      ['Can you review the numbers with us each month?', 'Yes, on a monthly retainer.'],
      ['How is this different from Reporting Design?', '<a href="/build-your-business/clarity/reporting-design/">Reporting Design</a> is the design on its own, a spec any team can build from. This service is the design and the build together.'],
      OUTSIDE('reporting work'),
    ] },
    related: { services: ['code', 'link', 'auto'], more: ['In Build Your Clarity', ENG.clarity], postsTitle: 'Read more on numbers and reporting', posts: ['kpi-dashboards-what-to-actually-track-as-a-small-business', 'margin-per-job-service-business', 'unit-economics-service-business', 'break-even-per-job-when-to-say-no', 'labor-utilization-rate-service-business', 'what-custom-reporting-actually-means'] },
  },
  'eng-reporting-design': {
    entity: { title: 'Dashboard design consulting from Intelligent Analytics', lines: [
      entity('designs dashboards and reports around the person who reads them'),
      'Reporting Design is a fixed-price engagement in Build Your Clarity. You get every dashboard and report matched to its reader, layout specs, where every number comes from, how often each updates, alerts, drill-down and a setup brief for your reporting tool.',
    ] },
    who: { title: 'Who reporting design is for', lead: 'Businesses and nonprofits with data that does not turn into reports anyone reads.', items: WHO.clarity },
    where: 'design reports and dashboards for businesses',
    faq: { title: 'Questions about dashboard design', items: [
      ['What is dashboard design consulting?', 'It is deciding what each dashboard shows, for whom and how often, before anyone builds it, so the reports get opened and acted on.'],
      ['Why do most dashboards go unused?', 'They are built from what the data can show, not from what the reader needs to decide. Designing around the reader fixes that.'],
      ['How long does reporting design take?', 'Most engagements run two to three weeks, depending on how many audiences need their own view.'],
      ENG_COST_LONG,
      ['Can you build the dashboards too?', 'Yes. See <a href="/services/reporting-and-insights/">Reporting and insights</a>: we set them up to the design, or you hand it to your own team.'],
    ] },
    related: { services: ['chart', 'code', 'link'], more: ['In Build Your Clarity', [ENG.clarity[0], ENG.clarity[1]]], postsTitle: 'Read more on reporting', posts: ['what-custom-reporting-actually-means', 'kpi-dashboards-what-to-actually-track-as-a-small-business', 'how-to-read-a-custom-report'] },
  },

  /* ── 5. Nonprofits and HESTIA ── */
  nonprofits: {
    entity: { title: 'Nonprofit consulting from Intelligent Analytics', lines: [
      entity('sets up the website, operations, reporting and software').replace(' for small businesses and nonprofits.', ' for nonprofits, with preferred pricing on our work.'),
      'We help nonprofits track the people they serve, report to funders and run their operations without the spreadsheet scramble. Projects are fixed price, so they fit in a grant budget, and HESTIA is our software for the people you serve, the help you give and your funder reports.',
    ] },
    who: { title: 'Who our nonprofit work is for', lead: 'A 501(c)(3) is a starting point, not a requirement.', items: [
      ['501(c)(3) organizations', 'Charities and service organizations of any size.'],
      ['Fiscally sponsored projects', 'Projects working under a fiscal sponsor may qualify.'],
      ['Community organizations', 'Groups doing community work may qualify.'],
      ['Mission-based social enterprises', 'Businesses built around a mission may qualify.'],
    ] },
    where: 'work with nonprofits',
    faq: { title: 'Questions about nonprofit consulting', items: [
      ['Do you offer nonprofit pricing?', 'Yes. Nonprofits get preferred pricing on our work, decided case by case on a call. There is no standard discount; we look at what you need and what makes sense.'],
      ['Who qualifies for nonprofit pricing?', 'A 501(c)(3) is a starting point, not a requirement. Fiscally sponsored projects, community organizations and mission-based social enterprises may qualify.'],
      ['Can a project fit in a grant budget?', 'Yes. Projects are fixed price, so they fit in a grant budget, and we write a scoped proposal letter for your grant applications.'],
      ['What is HESTIA?', 'HESTIA is our software for nonprofits: one place for the people you serve, the help you give and the reports your funders ask for. <a href="/services/custom-software/hestia/">See HESTIA</a>.'],
      ['What can you help a nonprofit with?', 'The same work we do for businesses: the website, donor and volunteer lists, operations, reporting, automations and the tech underneath.'],
      ['How do we start?', 'Book a discovery call. You get an honest read on what will help your organization most.'],
    ] },
    related: { services: ['code', 'chart', 'web', 'ops'], more: ['For nonprofits', [['HESTIA for nonprofits', '/services/custom-software/hestia/'], ['How we price our work', '/pricing/']]], postsTitle: 'Read more', posts: ['what-custom-reporting-actually-means', 'document-business-processes-hiring', 'how-to-evaluate-business-tools'] },
  },
  hestia: {
    entity: { title: 'HESTIA nonprofit client software from Intelligent Analytics', person: true, lines: [
      'HESTIA is client management software for nonprofits: the people you serve, their case notes, the help you give, your providers and volunteers, and your funders and grant applications, in one place. Intelligent Analytics, a business consulting firm in Urbandale, Iowa, sets it up, moves your records over and supports it.',
    ] },
    included: { title: "What's in HESTIA", lead: 'HESTIA covers the work of a nonprofit that serves people and reports to funders.', groups: [
      ['Clients', ['Client records in one place.', 'Case notes for each person you serve.']],
      ['Help given', ['Assistance awards.', 'The services you provide.']],
      ['People who help', ['Providers.', 'Volunteers.']],
      ['Funders', ['Your funders.', 'Grant applications.']],
      ['Setup and support', ['Set up for how your organization works.', 'Your records moved over and checked with you before you switch.', 'Support from the people who set it up.']],
    ] },
    steps: { title: 'How a HESTIA setup works, step by step', items: [
      ['A discovery call.', 'You tell us who you serve, the help you give and what your funders ask for.'],
      ['The plan and a price.', 'You get the setup plan and the price in writing. Nonprofits get preferred pricing.'],
      ['Set up.', 'We set HESTIA up for how your organization works.'],
      ['Move your records.', 'We move your records over and check them with you before you switch.'],
      ['Train and support.', 'We train your staff and stay a call away.'],
    ] },
    who: { title: 'Who HESTIA is for', lead: 'Nonprofits that have outgrown spreadsheets and report to funders, whatever their size.', items: [
      ['Organizations that serve people', 'One record for each person, with their case notes and the help they received.'],
      ['Organizations that give assistance', 'Awards and services recorded, so reports come from the same place.'],
      ['Organizations with volunteers', 'Providers and volunteers kept with the rest of your work.'],
      ['Organizations with funders', 'Funders and grant applications tracked in one place.'],
    ] },
    where: 'set up HESTIA for nonprofits',
    faq: { title: 'Questions about HESTIA', items: [
      ['What is HESTIA?', 'HESTIA is client management software for nonprofits: clients and case notes, assistance and services, providers and volunteers, funders and grant applications in one place.'],
      ['Is HESTIA case management software?', 'Yes. Each person you serve has one record with their case notes and the help they received.'],
      ['Can you move us from our old system?', 'Yes. We move your records over and check them with you before you switch.'],
      ['How is HESTIA priced?', 'Priced after a call. Nonprofits get preferred pricing.'],
      ['Who sets it up and supports it?', 'Intelligent Analytics, in Urbandale, Iowa. The people who set it up are the people you call.'],
      ['Do we need to be a large nonprofit?', 'No. HESTIA is for any nonprofit that has outgrown spreadsheets, whatever its size.'],
      OUTSIDE('setup work'),
    ] },
    related: { services: ['code', 'chart', 'link'], more: ['For nonprofits', [['Our commitment to nonprofits', '/non-profit-commitment/']]], postsTitle: 'Read more', posts: ['what-custom-reporting-actually-means', 'custom-software-vs-saas-when-to-build', 'real-cost-of-good-enough-software'] },
  },
};

/* ── the other service pages ── */
Object.assign(SEO, {
  'svc-leads': {
    entity: { title: 'CRM, marketing and lead generation from Intelligent Analytics', person: true, lines: [
      entity('sets up the CRM, campaigns and lead follow-up'),
      'We set up a CRM around how you actually sell, capture leads from your site, calls and forms, run email and text campaigns, and track where every lead came from. If you keep a tool like Mailchimp or Brevo, we connect it in.',
    ] },
    included: { title: "What's included in a CRM and marketing setup", lead: 'A setup covers the pipeline, the capture, the follow-up and the tracking.', groups: [
      ['The pipeline', ['Stages that match how you sell, not a template.', 'Your contacts moved over, cleaned.']],
      ['Lead capture', ['Leads from your site, calls and forms in one place.', 'Who gets each lead, and when.']],
      ['Follow-up', ['Email and text campaigns.', 'Campaigns that win back past customers.', 'A referral program that runs on its own.']],
      ['Tracking', ['Source tracking, so you know which marketing pays.', "The first month's numbers checked with you."]],
    ] },
    steps: { title: 'How a CRM and marketing setup works, step by step', items: [
      ['A discovery call.', 'You tell us how you sell today and where leads slip.'],
      ['Map it.', 'We map how a lead becomes a customer today.'],
      ['The plan and a fixed price.', 'You get the setup plan and a fixed price in writing.'],
      ['Set it up.', 'We set up the CRM and the follow-up, and move your contacts over, cleaned.'],
      ['Train and check.', "We train your team and check the first month's numbers with you."],
      ['Run it, if you want.', 'We can run the campaigns for you on a monthly retainer.'],
    ] },
    who: { title: 'Who we set up CRM and marketing for', lead: 'Businesses and nonprofits that get leads and lose some to slow follow-up.', items: WHO.leads },
    where: 'set up CRM and marketing for businesses',
    faq: { title: 'Questions about CRM, marketing and leads', items: [
      ['What does CRM setup for a small business include?', 'A pipeline with stages that match how you sell, your contacts moved over and cleaned, lead capture from your site, calls and forms, and follow-up that runs on its own.'],
      COST('a CRM and marketing setup'),
      ['Do I have to switch email tools?', 'No. Already on Mailchimp, Brevo or another tool you like? Keep it. We connect it in, so your numbers still land in one place.'],
      ['How fast should a lead get a reply?', 'As fast as you can manage. The first business to respond usually wins the job. <a href="/insights/speed-to-lead-response-time/">Read Speed to Lead</a>.'],
      ['What are sales pipeline stages?', 'The steps a lead moves through on the way to a customer, named the way you sell. <a href="/insights/sales-pipeline-stages-small-business/">Read how to build stages that match how you sell</a>.'],
      ['Can you set up a referral program?', 'Yes, one that runs on its own once it is set up.'],
      ['Can you run the campaigns for us?', 'Yes, on a monthly retainer. See <a href="/pricing/">Pricing</a>.'],
      ['How do I know which marketing pays?', "Source tracking: every lead keeps where it came from, so you see which campaigns bring customers."],
      OUTSIDE('setup work'),
    ] },
    related: { services: ['web', 'auto', 'chart'], more: ['In Build Your Brand', [ENG.brand[2], ENG.brand[3]]], postsTitle: 'Read more on leads and marketing', posts: ['speed-to-lead-response-time', 'sales-pipeline-stages-small-business', 'referral-program-service-business', 'lead-capture-form-service-business', 'what-actually-makes-a-lead-sales-ready', 'email-sequence-service-business', 'sms-marketing-for-service-businesses-2026', 'customer-acquisition-cost-service-business'] },
  },
  'svc-ops': {
    entity: { title: 'Job, scheduling and booking setup from Intelligent Analytics', person: true, lines: [
      entity('sets up job management, scheduling, dispatch and online booking'),
      'We map how a job moves from the first call to the final payment, then set up jobs from quote to completion, scheduling and dispatch for one truck or several, online booking, customer and team portals, and job briefs so the crew knows what they are walking into.',
    ] },
    included: { title: "What's included in an operations setup", lead: 'An operations setup covers the map, the jobs, the schedule, the booking and the portals.', groups: [
      ['The map', ['How a job flows today, step by step.', 'Where it leaks time or money.']],
      ['Jobs', ['Jobs set up from quote to completion.', "Job briefs so the crew knows what they're walking into."]],
      ['Scheduling', ['Scheduling and dispatch for one truck or several.', 'Online booking customers can use.']],
      ['Portals', ['A customer portal.', 'A team portal.']],
      ['Your records', ['Your records moved over.', 'Bookkeeping and invoicing tools in the same place as your jobs and customers.']],
    ] },
    steps: { title: 'How an operations setup works, step by step', items: [
      ['A discovery call.', 'You tell us how your day runs.'],
      ['Process map.', 'What really happens, not the idealized version.'],
      ['The plan and a fixed price.', 'You get the setup plan and a fixed price in writing.'],
      ['Set up and move your data.', 'Jobs, scheduling and booking set up, your records moved over.'],
      ['Train and adjust.', 'We train the team and adjust after the first weeks.'],
    ] },
    who: { title: 'Who we set up operations for', lead: 'Service businesses and nonprofits whose day runs on calls, schedules and handoffs.', items: WHO.ops },
    where: 'set up operations for businesses',
    faq: { title: 'Questions about job, scheduling and booking setup', items: [
      ['What is field service scheduling and dispatch setup?', 'Setting up how jobs get on the calendar, who goes where and when, and how the crew gets what they need before they arrive.'],
      COST('an operations setup'),
      ['Can you work with how we do things now?', 'Yes. We start with how you work and improve the parts that will pay off most.'],
      ['Can customers book online?', 'Yes. Online booking is part of the setup when it fits your work.'],
      ['What is a customer portal?', 'A place where your customers see their jobs, quotes and invoices without calling you. <a href="/insights/customer-portal-service-business/">Read how a customer portal changes the relationship</a>.'],
      ['Do you move our records over?', 'Yes. We move your records over as part of the setup.'],
      ['How long does it take?', "You'll know the timeline before we start. It depends on how many crews, services and records you have."],
      OUTSIDE('setup work'),
    ] },
    related: { services: ['auto', 'link', 'chart'], more: ['In Build Your Foundation', ENG.foundation], postsTitle: 'Read more on operations', posts: ['dispatch-scheduling-small-service-business', 'scheduling-multiple-technicians-without-whiteboard', 'job-workflow-revenue-leaks-service-business', 'job-workflow-explained', 'quote-to-job-gap-service-business', 'customer-portal-service-business', 'job-briefing-service-technicians', 'seasonal-service-business-scheduling'] },
  },
  'svc-auto': {
    entity: { title: 'Business automation consulting from Intelligent Analytics', person: true, lines: [
      entity('finds the repeat work in a business and automates it'),
      'We automate follow-ups on quotes and missed calls, appointment reminders, approvals and handoffs between people, alerts when something needs a person, and reports that send themselves. We automate what saves the most time and costs the least to run first, and keep a person in the loop where judgment matters.',
    ] },
    included: { title: "What's included in an automation project", lead: 'An automation project covers what to automate, the build and the watch after.', groups: [
      ['What to automate', ['The repeat steps your team does every day, listed.', 'Each one ranked by the time it saves.', 'Where a person stays in the loop.']],
      ['The automations', ['Follow-ups on quotes and missed calls.', 'Appointment reminders.', 'Approvals and handoffs between people.', 'Reports that send themselves.']],
      ['After it is live', ['Alerts when something needs a person.', 'A heads-up to you and to us when an automation needs attention.']],
    ] },
    steps: { title: 'How an automation project works, step by step', items: [
      ['A discovery call.', 'You tell us what your team does by hand every day.'],
      ['List and rank.', 'We list the repeat work and rank it by the time it saves.'],
      ['The plan and a fixed price.', 'You get the automations, in order, and a fixed price in writing.'],
      ['Build and test.', 'We build each automation and test it with your real work.'],
      ['Watch it run.', 'You get a heads-up whenever something needs a person.'],
    ] },
    who: { title: 'Who we automate for', lead: 'Businesses and nonprofits where someone does the same steps every day.', items: WHO.auto },
    where: 'automate work for businesses',
    faq: { title: 'Questions about business automation', items: [
      ['What is business automation consulting?', 'It is finding the repeat work in your business, deciding what is worth automating, and building it so it runs the same way every time.'],
      COST('an automation project'),
      ['What should a small business automate first?', 'The steps that happen most often and take the most time: follow-ups, reminders and handoffs. <a href="/insights/automate-before-next-hire-small-business/">Read 5 Things You Should Automate Before Your Next Hire</a>.'],
      ["How do I know it's running?", 'You get a heads-up whenever something needs a person, and so do we.'],
      ['Does a person still check the important steps?', 'Yes. We keep a person in the loop where judgment matters. <a href="/insights/approval-workflow-automation/">Read When an Automation Should Ask a Person First</a>.'],
      ['What is the difference between an automation and an AI agent?', 'An automation follows the steps you set. An AI agent decides some steps on its own. <a href="/insights/what-an-ai-agent-does-differently-than-automation/">Read more on the difference</a>.'],
      ['Should every process be automated?', 'No. Some need a person, and some should be dropped. Automating a bad process makes it worse.'],
      OUTSIDE('automation work'),
    ] },
    related: { services: ['leads', 'link', 'ops'], more: ['In Build Your Engine', [ENG.engine[2], ENG.engine[0]]], postsTitle: 'Read more on automation', posts: ['approval-workflow-automation', 'meeting-that-should-have-been-an-automation', 'what-an-ai-agent-does-differently-than-automation', 'anatomy-of-one-automated-workflow', 'notification-vs-workflow-automation', 'automate-before-next-hire-small-business', 'workflow-automation-small-business'] },
  },
  'svc-code': {
    entity: { title: 'Custom software for small business from Intelligent Analytics', person: true, lines: [
      entity('plans and builds custom software, data engineering and reporting'),
      'We build custom apps for one process done well, on the web or on phones; set up a database of your own with data pulled in from the tools you use and cleaned; and build HESTIA for nonprofits. Every build is one of a kind, planned and built by the same people.',
    ] },
    included: { title: "What's included in a custom software build", lead: 'A build covers the scope, the proposal, the build in stages and the handover.', groups: [
      ['Custom apps', ['Internal tools and customer-facing features.', 'On the web or on phones; we work out which fits on the call.']],
      ['Data engineering and reporting', ['A database of your own.', 'Data pulled in from the tools you use, and cleaned.', 'Reports your team can build themselves.']],
      ['The scope', ['What it does, for whom, and what done looks like, on one page.']],
      ['The build', ['Built in stages you see.', 'Handed over with documentation.']],
    ] },
    steps: { title: 'How a custom software build works, step by step', items: [
      ['A discovery call.', 'You tell us about the work and the gaps.'],
      ['Scope on one page.', 'What it does, for whom, and what done looks like.'],
      ['Fixed-price proposal.', 'Scope, timeline and price in writing.'],
      ['Build in stages you see.', 'You see each stage and tell us what to change.'],
      ['Hand over.', 'We hand it over with documentation and stay a call away.'],
    ] },
    who: { title: 'Who we build custom software for', lead: 'Businesses and nonprofits whose work does not fit the software they can buy.', items: WHO.code },
    where: 'build software for businesses',
    faq: { title: 'Questions about custom software', items: [
      ['When does custom software make sense?', "When your process is specific to you, the tools you tried don't fit, or the work crosses several systems and nobody owns the gaps."],
      COST('custom software'),
      ['Should we build or buy?', `We recommend the best fit for the job, and sometimes that's a tool you can buy today. <a href="/insights/when-to-build-vs-buy-decision-framework/">Read When to Build vs. Buy</a>.`],
      ['How do I scope a project?', `Start on one page. <a href="/insights/scope-software-project/">Read How to Scope a Custom Software Project on One Page</a>, or bring it to a discovery call.`],
      ['Do you build phone apps?', 'Yes, when a phone is where the work happens. We work out web or phone on the call.'],
      ['What is data engineering?', 'Pulling your data out of the tools you use, cleaning it and keeping it in a database of your own, so reports can be trusted.'],
      ['Who builds it?', 'The same people who plan it, so the plan carries straight into the build.'],
      OUTSIDE('software work'),
    ] },
    related: { services: ['link', 'chart', 'auto'], more: ['Custom software', [['HESTIA for nonprofits', '/services/custom-software/hestia/'], ENG.engine[1]]], postsTitle: 'Read more on custom software', posts: ['scope-software-project', 'when-to-build-vs-buy-decision-framework', 'real-cost-of-good-enough-software', 'custom-software-vs-saas-when-to-build', 'same-team-builds-and-implements'] },
  },
  'svc-it': {
    entity: { title: 'Small business IT and Microsoft 365 from Intelligent Analytics', person: true, lines: [
      entity('sets up Microsoft 365, business email, domains and user accounts'),
      'We set up and clean up Microsoft 365 (Teams, SharePoint, Power Automate and Power BI), business email and domains, and user accounts and access when people join or leave. Google Workspace too, when that is what your team prefers.',
    ] },
    included: { title: "What's included in IT work", lead: 'IT work covers the accounts, the email, the files and the access.', groups: [
      ['Microsoft 365', ['Set up, or cleaned up.', 'Teams and SharePoint organized so files are easy to find.', 'Power Automate and Power BI where they help.']],
      ['Email and domains', ['Business email on your own domain.', 'Domains handled.']],
      ['People and access', ['Accounts for people who join.', 'Access removed for people who leave.']],
    ] },
    steps: { title: 'How IT work goes, step by step', items: [
      ['A discovery call.', 'You tell us what is set up today and what gets in the way.'],
      ['A look at what you have.', 'Most IT work starts with what is already there.'],
      ['The plan and a fixed price.', 'You get the list of changes and a fixed price in writing.'],
      ['Set up and clean up.', 'We make the changes and check them with your team.'],
      ['Keep it tidy.', 'We handle new people, departures and changes, on a monthly retainer or when you call.'],
    ] },
    who: { title: 'Who we do IT work for', lead: 'Small teams who want the tech underneath set up right and kept that way.', items: WHO.it },
    where: 'do IT work for businesses',
    faq: { title: 'Questions about small business IT', items: [
      ['What does small business IT setup include?', 'Microsoft 365, business email and domains, and user accounts and access, set up right and kept tidy.'],
      COST('IT work'),
      ['Do you work with Google Workspace too?', 'Yes, if Google Workspace is what your team prefers. We recommend Microsoft 365 and set most clients up there.'],
      ['Can you clean up what we already have?', 'Yes. Most IT work starts with what is already there.'],
      ['Can you set up SharePoint and Teams?', 'Yes, organized so your team knows where files live. See <a href="/build-your-business/engine/microsoft-solutions/">Microsoft Solutions</a> for the full plan.'],
      ['What happens when someone leaves?', 'Their access is removed and their files are kept where the team can find them.'],
      OUTSIDE('IT work'),
    ] },
    related: { services: ['host', 'link', 'auto'], more: ['In Build Your Engine', [ENG.engine[3], ENG.engine[0]]], postsTitle: 'Read more', posts: ['what-actually-happens-small-business-gets-hacked', '8020-of-smb-tech-stack', 'how-to-evaluate-business-tools'] },
  },
  'svc-host': {
    entity: { title: 'Website hosting and care from Intelligent Analytics', person: true, lines: [
      entity('hosts and looks after websites'),
      "We handle the domain, the hosting, the updates and the backups, check that your forms still deliver leads, and we're a call away when you want a change.",
    ] },
    included: { title: "What's included in hosting and care", lead: 'Hosting and care covers the site, the checks and a person to call.', groups: [
      ['Hosting', ['Hosting handled for you.', 'Your domain handled for you.']],
      ['Care', ['Updates and backups.', 'A check that forms still deliver leads.']],
      ['Help', ['A person to call.', 'Quick fixes and changes when you need them.']],
    ] },
    steps: { title: 'How hosting and care works, step by step', items: [
      ['A discovery call.', 'You tell us about the site and who built it.'],
      ['A look at the site.', 'We check what you have, including a site someone else built.'],
      ['Move it, if needed.', 'We move the site and the domain, keeping the addresses that rank.'],
      ['Keep it running.', 'Updates, backups and form checks, done for you.'],
      ['Call when you need a change.', 'A call or a note, and the change is made.'],
    ] },
    who: { title: 'Who we host websites for', lead: "Businesses and nonprofits who don't want to think about their website's hosting.", items: WHO.host },
    where: 'host and look after websites for businesses',
    faq: { title: 'Questions about website hosting and care', items: [
      ['What is a website care plan?', 'Hosting, the domain, updates and backups handled for you, with checks that the site and its forms keep working, and a person to call.'],
      COST('website hosting and care'),
      ['Can you take over a site someone else built?', 'Yes. Start with a call and we will look at what you have.'],
      ['Do you keep backups?', 'Yes. Backups are part of the care.'],
      ['Will moving my site hurt my rankings?', 'Not when it is done right. We keep the addresses that rank and redirect the rest, one hop each.'],
      ['Does site speed matter for SEO?', 'Yes. <a href="/insights/website-speed-seo-ranking-impact/">Read what the data says about website speed</a>.'],
      OUTSIDE('hosting work'),
    ] },
    related: { services: ['web', 'it', 'brand'], more: ['In Build Your Brand', [ENG.brand[3]]], postsTitle: 'Read more', posts: ['website-speed-seo-ranking-impact', 'why-seo-rankings-move-service-business', 'schema-markup-local-business'] },
  },
  'svc-brand': {
    entity: { title: 'Small business branding from Intelligent Analytics', person: true, lines: [
      entity('designs logos, brand kits and brand voice'),
      'We build the pieces of a brand (a logo, a brand kit with colors and fonts, a brand voice and templates for the things you send most) and make sure they are used the same way everywhere: the website, the emails, the invoices and the truck.',
    ] },
    included: { title: "What's included in a branding project", lead: 'A branding project covers the look, the voice and the templates.', groups: [
      ['The look', ['A logo.', 'A brand kit: colors, fonts and how to use them.']],
      ['The voice', ['How you sound in writing.', 'A few lines you can reuse.']],
      ['Templates', ['Templates for the things you send most.', 'The same look on the website, emails and invoices.']],
    ] },
    steps: { title: 'How a branding project works, step by step', items: [
      ['A discovery call.', 'You tell us about the business, your customers and what you have today.'],
      ['The plan and a fixed price.', 'You get the list of pieces and a fixed price in writing.'],
      ['Design.', 'You see the work as it comes together and tell us what to change.'],
      ['The kit.', 'You get the logo files, the brand kit and the templates.'],
      ['Use it everywhere.', 'We help put it on the website, emails and invoices.'],
    ] },
    who: { title: 'Who we brand', lead: 'Businesses and nonprofits whose look and words drift from place to place.', items: WHO.brand },
    where: 'brand businesses',
    faq: { title: 'Questions about branding', items: [
      ['What is a brand kit?', 'Your colors, fonts and logo files, with how to use them, so everyone uses the brand the same way.'],
      COST('a branding project'),
      ['We already have a logo. Can you work with it?', "Usually, yes. We'll show you how to get the most out of it."],
      ['What is brand voice?', 'How you sound in writing: the words you use and the words you never use, written down so anyone can follow it.'],
      ['Can you put the brand on our website?', 'Yes. See <a href="/services/website-design/">Website design and SEO</a>.'],
      OUTSIDE('branding work'),
    ] },
    related: { services: ['web', 'leads', 'host'], more: ['In Build Your Brand', [ENG.brand[3], ENG.brand[0]]], postsTitle: 'Read more', posts: ['seo-content-that-doesnt-sound-like-seo-2026', 'ai-search-trust-signals-small-business', 'you-dont-own-your-audience-social-media-attention-economy'] },
  },
});

/* ── hubs and company pages ── */
Object.assign(SEO, {
  services: {
    entity: { title: 'Small business consulting services from Intelligent Analytics', lines: [
      entity('sets up the website, marketing, operations, automations, software, reporting, integrations and IT'),
      'One team handles all of it, from the first call to the last fix, so the website, the CRM, the jobs and the reports work together.',
    ] },
    where: 'work with businesses and nonprofits',
    faq: { title: 'Questions about our services', items: [
      ['What services does Intelligent Analytics offer?', 'Website design and SEO; marketing, CRM and leads; operations setup; automations; custom software; reporting and insights; integrations; IT work; hosting and care; and branding and design.'],
      ['Can I hire you for one service?', "Yes. Plenty of clients start with one service."],
      ['How are the services priced?', 'Projects are fixed price, agreed in writing after a discovery call. Ongoing work is a monthly retainer or pay as you go. <a href="/pricing/">How we price our work</a>.'],
      ['What is the difference between a service and Build Your Business?', 'A service is the setup work. <a href="/build-your-business/">Build Your Business</a> is the planning work, in four tracks, that often comes first.'],
      ['Where do you work?', "In Urbandale, Iowa, and with clients across the country on calls and screen shares."],
    ] },
    related: { services: ['web', 'leads', 'ops', 'auto', 'code', 'chart', 'link', 'it', 'host', 'brand'], more: ['Build Your Business', [['See all four tracks', '/build-your-business/']]], postsTitle: 'Read more', posts: ['local-seo-rankings-service-business', 'speed-to-lead-response-time', 'job-workflow-explained', 'kpi-dashboards-what-to-actually-track-as-a-small-business'] },
  },
  byb: {
    entity: { title: 'Small business consulting in four tracks', lines: [
      entity('plans the whole business in four consulting tracks: Brand, Foundation, Clarity and Engine'),
      'Each track is a set of fixed-price engagements. Most engagements run two to four weeks; a full track runs six to twelve weeks, depending on the track. Because we set up what we plan, the plan carries straight into the build.',
    ] },
    who: { title: 'Who the tracks are for', lead: 'Service businesses and nonprofits ready to stop patching things together.', items: [
      ['Build Your Brand', 'For businesses whose website and marketing bring in too few calls.'],
      ['Build Your Foundation', 'For businesses whose operations run on memory and workarounds.'],
      ['Build Your Clarity', "For owners who can't read their numbers, or don't trust them."],
      ['Build Your Engine', 'For businesses with too many tools and too much repeat work.'],
    ] },
    where: 'work with businesses and nonprofits',
    faq: { title: 'Questions about Build Your Business', items: [
      ['What is Build Your Business?', 'Our consulting framework: four tracks that cover the whole business, each a set of fixed-price engagements.'],
      ['Which track should I start with?', "The one that's costing you the most right now. We'll help you pick on a discovery call."],
      ['How long does a track take?', 'Most engagements run two to four weeks. A full track runs six to twelve weeks, depending on the track.'],
      ['How is a track priced?', 'Every engagement has a fixed price, agreed after a discovery call and before anything starts.'],
      ['Do you also build what you plan?', 'Yes. The same team sets it up, so the plan carries straight into the build.'],
    ] },
    related: { services: ['web', 'ops', 'chart', 'auto'], more: ['The four tracks', [TRACK_OF.brand, TRACK_OF.foundation, TRACK_OF.clarity, TRACK_OF.engine]], postsTitle: 'Read more', posts: ['document-business-processes-hiring', 'same-team-builds-and-implements', 'how-to-evaluate-business-tools', 'quiet-death-of-annual-strategic-plan'] },
  },
  how: {
    entity: { title: 'How business consulting works with Intelligent Analytics', lines: [
      entity('starts every project with a discovery call, puts the plan and a fixed price in writing, sets the work up and stays with you'),
      'The people who plan it are the people who build it. We reply within one business day, usually the same day.',
    ] },
    where: 'work with businesses and nonprofits',
    faq: { title: 'Questions about how we work', items: [
      ['What happens on the discovery call?', "You tell us what's working, what isn't and what you've already tried. We ask a lot of questions, and you get a straight read on how we can help."],
      ['What is a fixed-price project?', 'A project with the scope, timeline, deliverables and price written down before any work starts.'],
      ['What is a monthly retainer?', 'Ongoing work, month to month: running the plan with you, reporting reviews, updates and fixes.'],
      ['Do you train our team?', 'Yes. We build it, move your data over, connect the tools you keep and train your team.'],
      ['How fast do you reply?', 'Within one business day, usually the same day.'],
    ] },
    related: { services: ['web', 'leads', 'ops'], more: ['Next', [['How we price our work', '/pricing/'], ['Build Your Business', '/build-your-business/'], ['Contact', '/contact/']]], postsTitle: 'Read more', posts: ['same-team-builds-and-implements', 'quiet-death-of-annual-strategic-plan', 'document-business-processes-hiring'] },
  },
  pricing: {
    entity: { title: 'How Intelligent Analytics prices its work', lines: [
      entity('prices its work three ways: fixed-price projects, monthly retainers and pay as you go'),
      'Every price is agreed in writing after a discovery call, before any work starts. Nonprofits get preferred pricing, set case by case.',
    ] },
    where: 'work with businesses and nonprofits',
    faq: { title: 'Questions about pricing', items: [
      ['How much does a project cost?', 'Every project is priced after a discovery call, once we know what you need. You get a fixed price in writing before any work starts.'],
      ['What is included in a fixed price?', 'The scope, the timeline and the deliverables, written down with the price.'],
      ['Can we work month to month?', 'Yes. Monthly retainers are month to month.'],
      ['What is pay as you go?', 'For one-off help, questions and small fixes, priced after a discovery call.'],
      ['Is the IDA AI software included?', 'Your IDA AI subscription is separate from our work and priced on getida.ai.'],
      ['Do nonprofits get a discount?', 'Nonprofits get preferred pricing, set case by case on a call. <a href="/non-profit-commitment/">Our commitment to nonprofits</a>.'],
    ] },
    related: { services: ['web', 'code', 'chart'], more: ['Next', [['How we work', '/how-we-work/'], ['Build Your Business', '/build-your-business/']]], postsTitle: 'Read more', posts: ['scope-software-project', 'real-cost-of-good-enough-software', 'when-to-build-vs-buy-decision-framework'] },
  },
  about: {
    entity: { title: 'Intelligent Analytics, business consultants in Urbandale, Iowa', person: true, lines: [
      entity('sets up the website, marketing, operations, numbers and tech underneath'),
      "Intelligent Analytics is a small firm on purpose: the person on your first call is the person who plans the work and sees it through. Our sister company, IDA AI, makes the software our clients run on.",
    ] },
    where: 'work with businesses and nonprofits',
    faq: { title: 'Questions about Intelligent Analytics', items: [
      ['Who runs Intelligent Analytics?', 'Brandon Sheriff, the founder. When you call, you talk to the person who will do the work.'],
      ['Where is Intelligent Analytics located?', 'In Urbandale, Iowa, in the Des Moines metro. The office is by appointment only; most work happens on calls and screen shares.'],
      ['What is the connection to IDA AI?', "IDA AI is our sister company. Its software is what we set up for our clients, and we run the plan with them there."],
      ['What do you believe about small business tech?', "Most small businesses don't need more tools. They need the right few, set up properly."],
      ['How do I reach you?', 'Book a discovery call or phone 515-200-2100, Monday to Friday, 9 to 5 Central.'],
    ] },
    related: { services: ['web', 'ops', 'chart'], more: ['More about us', [['How we work', '/how-we-work/'], ['Our commitment to nonprofits', '/non-profit-commitment/'], ['Contact', '/contact/']]], postsTitle: 'Read more', posts: ['same-team-builds-and-implements', 'what-happens-to-trust-when-everyone-has-ai', 'quiet-death-of-annual-strategic-plan'] },
  },
  contact: {
    entity: { title: 'Contact Intelligent Analytics', lines: [
      entity('starts every project with a discovery call'),
      'Phone 515-200-2100, Monday to Friday, 9 AM to 5 PM Central, or book a call online. We reply within one business day, usually the same day.',
    ] },
    where: 'work with businesses and nonprofits',
    faq: { title: 'Questions before you call', items: [
      ['How do I book a discovery call?', 'Use Book a call on this page and pick a time that works, or phone 515-200-2100.'],
      ['What should I bring to the call?', "What's working, what isn't and what you've tried. If you have a website, logins or reports, have them handy."],
      ['What happens after the call?', 'A written plan and a fixed price, if it makes sense to go ahead.'],
      ['Can I visit your office?', 'By appointment only, in Urbandale, Iowa. Most work happens on calls and screen shares.'],
      ['I am already a client. Where do I sign in?', 'Use Sign in on this page.'],
    ] },
    related: { services: ['web', 'leads', 'ops'], more: ['Before you call', [['How we work', '/how-we-work/'], ['How we price our work', '/pricing/'], ['Services', '/services/']]], postsTitle: 'Read more', posts: ['same-team-builds-and-implements', 'how-to-evaluate-business-tools'] },
  },
  insights: {
    entity: { title: 'Insights from Intelligent Analytics', lines: [
      'Insights is where Intelligent Analytics, a business consulting firm in Urbandale, Iowa, writes for small business owners and nonprofits: articles on marketing, operations, numbers, automation and software, step-by-step how-tos, and The Intelligence Brief, one letter a month.',
    ] },
    where: 'work with businesses and nonprofits',
    faq: { title: 'Questions about Insights', items: [
      ['What do you write about?', 'Marketing, operations, numbers, automation and software for small businesses and nonprofits, in plain English.'],
      ['How do I find older posts?', 'Use the page numbers under the posts, or a topic on any post.'],
      ['How do I get The Intelligence Brief?', 'One email a month. <a href="/intelligence-brief/">Read the archive</a>.'],
    ] },
    related: { services: ['web', 'leads', 'chart'], more: ['Sections', [['Articles', '/articles/'], ['How-to', '/how-to/'], ['The Intelligence Brief', '/intelligence-brief/']]], postsTitle: 'Start here', posts: ['local-seo-rankings-service-business', 'speed-to-lead-response-time', 'margin-per-job-service-business', 'workflow-automation-small-business'] },
  },
  articles: {
    entity: { title: 'Articles for small business owners', lines: [
      'Articles from Intelligent Analytics, business consultants in Urbandale, Iowa: marketing, operations, numbers, automation and software for small businesses and nonprofits.',
    ] },
    where: 'work with businesses and nonprofits',
    faq: { title: 'Questions about the articles', items: [
      ['Who writes the articles?', 'Intelligent Analytics, the consultants who do the work.'],
      ['How do I find older articles?', 'Use Older articles under the list, then the page numbers.'],
      ['Can you set up what an article describes?', 'Yes. Each topic has a service page; book a discovery call to start.'],
    ] },
    related: { services: ['web', 'leads', 'ops', 'chart'], more: ['Insights', [['Insights', '/insights/'], ['How-to', '/how-to/'], ['The Intelligence Brief', '/intelligence-brief/']]], postsTitle: 'Popular topics', posts: ['google-business-profile-optimization-2026', 'sales-pipeline-stages-small-business', 'unit-economics-service-business', 'plan-software-integration'] },
  },
  'how-to': {
    entity: { title: 'How-to guides for small business owners', lines: [
      'Step-by-step guides from Intelligent Analytics, business consultants in Urbandale, Iowa, for the work you can do yourself: pipelines, lead capture, keyword research, workflows and more.',
    ] },
    where: 'work with businesses and nonprofits',
    faq: { title: 'Questions about the how-tos', items: [
      ['Who are the how-tos for?', 'Owners and teams who want to do the work themselves.'],
      ['What if I would rather have it done for me?', 'Book a discovery call and we set it up with you.'],
      ['Where are the IDA AI demo videos?', 'On the website of IDA AI, our sister company. See the IDA AI demo series on this page.'],
    ] },
    related: { services: ['web', 'leads', 'auto'], more: ['Insights', [['Insights', '/insights/'], ['Articles', '/articles/'], ['The Intelligence Brief', '/intelligence-brief/']]], postsTitle: 'Popular guides', posts: ['keyword-research-explained', 'sales-pipeline-stages-small-business', 'how-to-set-up-lead-capture-form', 'how-to-claim-verify-google-business-listing-2026'] },
  },
  'intelligence-brief': {
    entity: { title: 'The Intelligence Brief, a newsletter for small businesses', lines: [
      "The Intelligence Brief is a monthly newsletter from Intelligent Analytics, business consultants in Urbandale, Iowa: one letter a month on what's changing for small businesses and what to do about it.",
    ] },
    where: 'work with businesses and nonprofits',
    faq: { title: 'Questions about The Intelligence Brief', items: [
      ['How often does it come out?', 'One letter a month.'],
      ['How do I get it each month?', 'On <a href="/insights/">Insights</a>: one email a month, and you can unsubscribe any time.'],
      ['Can I read past issues?', 'Yes. Every issue is in the archive on this page.'],
    ] },
    related: { services: ['web', 'chart', 'auto'], more: ['Insights', [['Insights', '/insights/'], ['Articles', '/articles/'], ['How-to', '/how-to/']]], postsTitle: 'Read more', posts: ['quiet-death-of-annual-strategic-plan', 'what-happens-to-trust-when-everyone-has-ai', 'ai-search-business-visibility-2026'] },
  },
});

/* ── track pages ── */
const TRACK_SEO = {
  brand: { what: 'plans the website, SEO and lead generation of a small business', topic: 'marketing consulting', svc: ['web', 'leads', 'brand'], posts: ['local-seo-rankings-service-business', 'keyword-research-explained', 'speed-to-lead-response-time', 'lead-capture-form-service-business'],
    faq: [['What is marketing consulting for a small business?', 'Planning the system under your marketing: the website, the search foundation and the follow-up, so every ad, post and email has somewhere to land.'], ['Which engagement should I start with?', 'Usually the Digital Brand Audit or Website Strategy. We help you pick on a discovery call.']] },
  foundation: { what: 'maps and designs how a service business runs, from first call to final payment', topic: 'operations consulting', svc: ['ops', 'auto', 'link'], posts: ['document-business-processes-hiring', 'job-workflow-explained', 'job-workflow-revenue-leaks-service-business', 'customer-portal-service-business'],
    faq: [['What is operations consulting for a small business?', 'Mapping how work really moves through your business, then designing how it should run, before any software is set up.'], ['Which engagement should I start with?', 'Usually Process Mapping or the Operations Audit. We help you pick on a discovery call.']] },
  clarity: { what: 'decides what a business should measure and designs the reports to read it', topic: 'business analytics consulting', svc: ['chart', 'code', 'link'], posts: ['kpi-dashboards-what-to-actually-track-as-a-small-business', 'what-custom-reporting-actually-means', 'unit-economics-service-business', 'margin-per-job-service-business'],
    faq: [['What is business analytics consulting?', 'Deciding which numbers matter, where they come from and how to trust them, then designing reports people read.'], ['Which engagement should I start with?', 'Usually Data Strategy, or the KPI Framework if your data is already in one place.']] },
  engine: { what: 'sorts out the software a business pays for, connects what stays and automates the repeat work', topic: 'technology consulting', svc: ['auto', 'link', 'it'], posts: ['8020-of-smb-tech-stack', 'integration-debt-disconnected-software-stack', 'how-to-evaluate-business-tools', 'automate-before-next-hire-small-business'],
    faq: [['What is technology consulting for a small business?', 'A plain review of your software, then a plan to cut what overlaps, connect what stays and automate what is worth it.'], ['Which engagement should I start with?', 'Usually the Tech Stack Assessment.']] },
};
const TRACK_NAMES = { brand: 'Build Your Brand', foundation: 'Build Your Foundation', clarity: 'Build Your Clarity', engine: 'Build Your Engine' };
const TRACK_HOW_LONG = { brand: 'Two to four weeks per engagement; six to ten weeks for the full track.', foundation: 'Two to four weeks per engagement; six to ten weeks for the full track.', clarity: 'Two to three weeks per engagement; six to eight weeks for the full track.', engine: 'Two to four weeks per engagement; eight to twelve weeks for the full track.' };
const WHO_TRACK = { brand: WHO.brandTrack, foundation: WHO.foundation, clarity: WHO.clarity, engine: WHO.engine };
for (const [k, t] of Object.entries(TRACK_SEO)) {
  SEO[`track-${k}`] = {
    entity: { title: `${t.topic[0].toUpperCase()}${t.topic.slice(1)} in ${TRACK_NAMES[k]}`, lines: [
      entity(t.what),
      `${TRACK_NAMES[k]} is one of the four tracks of Build Your Business: ${ENG[k].map(([n]) => n).join(', ').replace(/, ([^,]+)$/, ' and $1')}. Each engagement is a fixed-price project. ${TRACK_HOW_LONG[k]}`,
    ] },
    who: { title: `Who ${TRACK_NAMES[k]} is for`, lead: 'Small businesses and nonprofits, named by industry, never by client.', items: WHO_TRACK[k] },
    where: `do ${t.topic} for businesses`,
    faq: { title: `Questions about ${t.topic}`, items: [
      ...t.faq,
      ['How long does the track take?', TRACK_HOW_LONG[k]],
      ['How is the track priced?', 'Every engagement has a fixed price, agreed after a discovery call and before anything starts.'],
      ['Can I do one engagement on its own?', 'Yes. Start with one engagement or run the whole track.'],
      OUTSIDE('consulting work'),
    ] },
    related: { services: t.svc, more: [`In ${TRACK_NAMES[k]}`, ENG[k]], postsTitle: 'Read more', posts: t.posts },
  };
}

/* ── engagement pages (the two in the top five are above) ── */
const ENG_SEO = {
  'website-strategy': { track: 'brand', name: 'website strategy', does: 'plans websites before design starts', svc: ['web', 'brand', 'leads'], posts: ['why-your-best-ranking-page-might-not-be-homepage', 'internal-linking-small-business-website', 'keyword-research-explained'],
    faq: [['What is website strategy consulting?', 'Deciding what the site is for, which pages it needs and what each page has to do, before anyone designs it.'], ['How long does website strategy take?', 'Usually two to three weeks, depending on how many service lines need a plan.'], ['Can you build the site from the plan?', 'Yes. See <a href="/services/website-design/">Website design and SEO</a>.']] },
  'seo-strategy': { track: 'brand', name: 'local SEO strategy', does: 'plans keywords, content and local search', svc: ['web', 'brand', 'host'], posts: ['local-seo-rankings-service-business', 'keyword-research-explained', 'google-business-profile-optimization-2026'],
    faq: [['What is a local SEO strategy?', 'A plan for how nearby customers find you: the searches to win, the pages and content to build, and your Google Business Profile.'], ['Does the strategy cover AI search?', 'Yes. Pages that say plainly what you do and where, and questions answered in your own words, help in Google and in AI answers. Nobody can promise a place in either.'], ['Can you carry out the strategy?', 'Yes. See <a href="/services/website-design/">Website design and SEO</a>.']] },
  'lead-generation-strategy': { track: 'brand', name: 'lead generation strategy', does: 'plans lead capture, follow-up and tracking as one system', svc: ['leads', 'web', 'auto'], posts: ['speed-to-lead-response-time', 'what-actually-makes-a-lead-sales-ready', 'lead-capture-form-service-business'],
    faq: [['What is a lead generation strategy?', 'A plan for how leads are captured, who follows up and when, and how you track which marketing brought each one.'], ['How long does it take?', 'Usually two to four weeks.'], ['Can you set up the CRM afterward?', 'Yes. See <a href="/services/marketing-crm-leads/">Marketing, CRM and leads</a>.']] },
  'digital-brand-audit': { track: 'brand', name: 'digital marketing audit', does: 'audits how businesses show up online', svc: ['web', 'leads', 'brand'], posts: ['local-seo-why-your-smb-is-invisible-online', 'website-speed-seo-ranking-impact', 'ai-search-trust-signals-small-business'],
    faq: [['What is a digital marketing audit?', 'A full look at your website, search visibility, content, competitors and the path from visitor to inquiry, with the fixes ranked by priority.'], ['How long does the audit take?', 'Usually one to two weeks from kickoff.'], ['Can you fix what the audit finds?', 'Yes, if you want us to. See <a href="/services/website-design/">Website design and SEO</a>.']] },
  'process-mapping': { track: 'foundation', name: 'business process mapping', does: 'maps how work really flows through a business', svc: ['ops', 'auto', 'link'], posts: ['document-business-processes-hiring', 'job-workflow-explained', 'job-workflow-revenue-leaks-service-business'],
    faq: [['What does a process mapping consultant do?', 'Interviews the people who do the work, writes down how it really flows, and names the gaps and risks.'], ['How long does process mapping take?', 'It depends on how many workflows we document. You know the scope before we start.'], ['What comes after the maps?', '<a href="/build-your-business/foundation/workflow-design/">Workflow Design</a>, or the setup in <a href="/services/operations-setup/">Operations setup</a>.']] },
  'workflow-design': { track: 'foundation', name: 'workflow design', does: 'designs approvals, handoffs and automations', svc: ['ops', 'auto', 'link'], posts: ['approval-workflow-automation', 'notification-vs-workflow-automation', 'anatomy-of-one-automated-workflow'],
    faq: [['What is workflow design consulting?', 'Designing each stage of a process, what moves work from one stage to the next, and who is told when, so it can be set up in your software.'], ['Is workflow design tied to one software product?', "No. The setup spec isn't tied to one product."], ['Can you set it up afterward?', 'Yes. See <a href="/services/operations-setup/">Operations setup</a> and <a href="/services/automations/">Automations</a>.']] },
  'operations-audit': { track: 'foundation', name: 'operations audit', does: 'reviews how a business operates, end to end', svc: ['ops', 'auto', 'chart'], posts: ['quote-to-job-gap-service-business', 'job-workflow-revenue-leaks-service-business', 'meeting-that-should-have-been-an-automation'],
    faq: [['What is an operations audit?', 'A review of every operational flow, where work slows down, the technology gaps and the customer experience, with fixes ranked by impact and effort.'], ['Will it disrupt my team?', 'Very little. We interview, observe and pull data while your team keeps working.'], ['Can you carry out the fixes?', 'Yes, if you want us to. See <a href="/services/operations-setup/">Operations setup</a>.']] },
  'portal-strategy': { track: 'foundation', name: 'customer portal strategy', does: 'plans customer and employee portals', svc: ['ops', 'web', 'link'], posts: ['customer-portal-service-business', 'job-workflow-explained', 'how-to-evaluate-business-tools'],
    faq: [['What is customer portal strategy?', 'Planning what customers and your team see and do in their portals, so people actually use them.'], ['Do portals work on phones?', 'Yes. The plan covers how the portal works on a phone, where most customers will use it.'], ['Can you set up the portals?', 'Yes. See <a href="/services/operations-setup/">Operations setup</a>.']] },
  'data-strategy': { track: 'clarity', name: 'data strategy', does: 'decides what a business tracks, where it lives and how to trust it', svc: ['chart', 'code', 'link'], posts: ['what-custom-reporting-actually-means', 'kpi-dashboards-what-to-actually-track-as-a-small-business', 'integration-debt-disconnected-software-stack'],
    faq: [['What is a data strategy for a small business?', 'A plan that starts with the questions you need answered, then maps the data each one needs, where it comes from and who owns it.'], ['Do I need a data strategy before a dashboard?', 'It helps. A dashboard built before deciding what to measure gets opened once a week and quietly dies.'], ['Can you build the reports afterward?', 'Yes. See <a href="/services/reporting-and-insights/">Reporting and insights</a>.']] },
  'kpi-framework': { track: 'clarity', name: 'KPI consulting', does: 'defines the few numbers that drive a business', svc: ['chart', 'code', 'auto'], posts: ['kpi-dashboards-what-to-actually-track-as-a-small-business', 'margin-per-job-service-business', 'labor-utilization-rate-service-business'],
    faq: [['What is KPI consulting?', 'Choosing the few numbers that drive your business, writing down exactly how each is calculated, and deciding who owns each one.'], ['Which KPIs matter for a service business?', 'Margin per job, cost to win a customer and labor use are common, but the list depends on your business.'], ['Can you build the dashboards?', 'Yes. See <a href="/services/reporting-and-insights/">Reporting and insights</a>.']] },
  'tech-stack-assessment': { track: 'engine', name: 'technology assessment', does: 'reviews the software a business pays for', svc: ['link', 'it', 'auto'], posts: ['8020-of-smb-tech-stack', 'how-to-evaluate-business-tools', 'real-cost-of-good-enough-software'],
    faq: [['What are technology assessment services?', 'A plain review of every tool you pay for: what it does, who uses it, what overlaps, and what to keep, replace or cut.'], ['Will it cut our software spending?', 'Most assessments end with cutting, not adding, but the result depends on what you have.'], ['Can you carry out the changes?', 'Yes. See <a href="/services/integrations/">Integrations</a> and <a href="/services/it-services/">IT work</a>.']] },
  'automation-strategy': { track: 'engine', name: 'automation strategy', does: 'decides what to automate first and what to leave to a person', svc: ['auto', 'link', 'ops'], posts: ['automate-before-next-hire-small-business', 'workflow-automation-small-business', 'what-an-ai-agent-does-differently-than-automation'],
    faq: [['What is automation strategy consulting?', 'Ranking your manual work by time and frequency, deciding what to drop, redesign or automate, and planning the order.'], ['Should we automate before hiring?', 'Often, yes, for tasks that should not need a person. <a href="/insights/automate-before-next-hire-small-business/">Read 5 Things You Should Automate Before Your Next Hire</a>.'], ['Can you build the automations?', 'Yes. See <a href="/services/automations/">Automations</a>.']] },
  'microsoft-solutions': { track: 'engine', name: 'Microsoft 365 consulting', does: 'plans and sets up Microsoft 365', svc: ['it', 'auto', 'chart'], posts: ['8020-of-smb-tech-stack', 'what-actually-happens-small-business-gets-hacked', 'how-to-evaluate-business-tools'],
    faq: [['What is Microsoft 365 consulting?', 'Planning and setting up Teams, SharePoint, Power Automate and Power BI for how your business works, with permissions, security and training.'], ['Can you fix a messy SharePoint?', 'Yes. How SharePoint is organized is part of the work, so your team trusts where files live.'], ['Do you also handle day-to-day IT?', 'Yes. See <a href="/services/it-services/">IT work</a>.']] },
};
for (const [slug, e] of Object.entries(ENG_SEO)) {
  const engName = ENG[e.track].find(([, h]) => h.endsWith(`/${slug}/`))[0];
  SEO[`eng-${slug}`] = {
    entity: { title: `${e.name[0].toUpperCase()}${e.name.slice(1)} from Intelligent Analytics`, lines: [
      entity(e.does),
      `${engName} is a fixed-price engagement in ${TRACK_NAMES[e.track]}, one of the four tracks of Build Your Business. You keep everything we write down, and because we set up what we plan, the plan carries straight into the build.`,
    ] },
    who: { title: `Who ${e.name} is for`, lead: 'Small businesses and nonprofits, named by industry, never by client.', items: WHO_TRACK[e.track] },
    where: `do ${e.name} for businesses`,
    faq: { title: `Questions about ${e.name}`, items: [...e.faq, ENG_COST_LONG, OUTSIDE('consulting work')] },
    related: { services: e.svc, more: [`In ${TRACK_NAMES[e.track]}`, ENG[e.track].filter(([, h]) => !h.endsWith(`/${slug}/`))], postsTitle: 'Read more', posts: e.posts },
  };
}

/** The pages in scope (every page but the legal pages, data deletion and the hidden case studies). */
export const SEO_PAGES = Object.freeze(Object.keys(SEO));
export default { SEO, SEO_META, SEO_PAGES, POST_TITLES, UPDATED, PERSON, whereLine };
