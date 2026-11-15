// scripts/dev/ia-site/engagements.mjs: the body text of the fifteen engagement pages of the new
// Intelligent Analytics site (/build-your-business/<track>/<engagement>/).
//
// Source: each page's live text on https://intelligentanalyticsdm.com/ia-consulting/build-your-<track>/<slug>/
// (public pages read 14 Nov 2026, live since May 2026), edited to the copy rule
// (knowledge-base/projects/IA_SITE_COPY_2026-11-13.md, 4.5 "Engagement pages") and the voice guide
// (sales-and-marketing/VOICE_GUIDE_IDA_IA_PLATFORMS_2026-11-13.md): no platform product names,
// no "no hourly billing" or "no retainers", "a discovery call" for "Discovery Call", the FAQ kept,
// plain words, American spelling, no em dashes, nothing negative about us.
//
// Each page keeps the live page's sections: the engagement section (its heading, the intro line
// and three paragraphs), Deliverables (What you get), "This engagement is the right fit if" (Who
// it's for), the four questions (FAQ), and the closing question (the call block's title).
// Nothing is added that the live page does not say; claims the live page could not back up
// (client results, a percentage, a tool no longer certain) were left out.
//
// Pure data: design.mjs builds the widgets.

export const ENGAGEMENT_BODY = {
  /* ── Build Your Brand ─────────────────────────────────────────────────── */
  'website-strategy': {
    heading: 'Why website planning comes before design.',
    intro: 'Website Strategy is the planning phase of a website project. It decides whether your new site turns visitors into leads or just looks nice. We map the pages, the content, the path a visitor takes and the SEO foundation before any design or development begins.',
    paras: [
      'Most service business websites fall short because the planning step never happens. A designer is hired, a template is chosen, the copy gets written by whoever has time, and the site launches looking professional without doing much. It looks like a website. It does not work as a marketing system.',
      "Website planning decides what your site is actually for: which pages exist, what each page is supposed to do, who it's written for, which search terms each page targets, and how a visitor moves from the first visit to an inquiry. Get this right and design becomes building to a plan, not guessing.",
      'Every piece of this engagement becomes a brief that the design, copy and development work is built against. You get a clear plan, and the plan gets built.',
    ],
    get: [
      'A site map showing every page and how the pages connect',
      'A page-by-page brief: purpose, main call to action, target search term and key sections',
      'A map of how a visitor moves from the first page to an inquiry',
      'An SEO keyword foundation matched to your services and your market',
      'Brand voice and copy direction',
      'Technical requirements: the site platform, integrations and speed targets',
      'A build plan with the order of the work and the decisions along the way',
    ],
    fit: [
      "You're building a new website for your service business from scratch",
      'Your current site looks fine but brings in almost no leads',
      'You want a clear plan before you commit to design and build costs',
      "A past web project gave you something pretty that didn't bring in work",
    ],
    faq: [
      ['How is website planning different from web design?', 'Design decides what the site looks like. Planning decides what the site is for and what each page has to do. With the plan in place, the design has a clear job to do.'],
      ['Do I need website planning if I already have a site?', "Probably. Many service business websites were built without a plan for SEO, leads or how the content fits together. If your current site doesn't bring in leads, the fix usually starts with deciding what the site is supposed to do, then building to that."],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. Website Strategy usually runs two to three weeks, depending on how complex your business is and how many service lines need a plan.'],
      ['What happens after the engagement?', 'You get a complete planning package any web designer or development team can build from. You can move into the build with us, and we build the site to the plan we just wrote. Or you can take the plan to a partner you already work with. Either path works.'],
    ],
    call: 'Ready to plan your website the right way?',
    close: "Book a discovery call and we'll scope what website planning looks like for your business: a fixed price, set before it starts.",
  },

  'seo-strategy': {
    heading: 'Why a small business needs a real SEO strategy, not a checklist.',
    intro: "SEO Strategy builds a complete small business SEO plan: keyword research, a content plan, an on-page framework, the local SEO foundation, and the measurement that shows it's working. No tricks and no link schemes. A plan you can keep up, built on how search actually works.",
    paras: [
      'Most small business SEO advice is either too general to use (write good content, get backlinks) or harmful, like the thin directory links some agencies still sell. Both leave owners stuck. Some hire someone, some try it themselves, and very few rank.',
      "A real small business SEO strategy starts with what your customers actually search for and what they want when they search it. It maps the content that needs to exist to answer those searches. It sets the on-page structure that shows Google what you're an authority on. It builds the local SEO foundation that captures searches near you. And it includes the measurement that tells you what's working early, before six months have gone by.",
      'This engagement delivers all of that as a written strategy. Whether we do the build or you take it to another partner, you leave with a plan any capable SEO professional can follow.',
    ],
    get: [
      'Keyword research and priorities: search volume, difficulty and intent',
      'A content plan with topic clusters and main pages',
      'An on-page SEO framework: titles, meta descriptions, schema and internal links',
      'The local SEO foundation: Google Business Profile, consistent name, address and phone, citations',
      'An SEO gap analysis against your competitors',
      'A measurement plan and KPI definitions',
      'A roadmap in priority order',
    ],
    fit: [
      "Your site doesn't rank for searches that should be easy wins",
      "A past SEO agency didn't deliver anything you could measure",
      'You want to do SEO well and need to know where to start',
      'You serve a local market and your competitors outrank you',
    ],
    faq: [
      ['How long until I see SEO results from this strategy?', 'Most small business SEO strategies start showing measurable ranking movement in three to six months once the content plan is under way. Local SEO can move faster, sometimes within weeks for less competitive local searches. Promises of much faster results usually rely on shortcuts that can get a site penalized.'],
      ['Do I need to write all the content myself?', 'No. The strategy spells out what content needs to exist and in what form. You can write it yourself, hire a writer, or have us write it as part of the build.'],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. SEO Strategy usually runs two to three weeks, depending on the size of your service area and how complex your business is.'],
      ['What if my industry is very competitive?', 'The strategy is straight with you about what a newer site can win now and what takes years of building authority. The plan goes after the winnable searches first and builds toward the bigger ones.'],
    ],
    call: 'Ready to build an SEO strategy that wins?',
    close: "Book a discovery call and we'll scope what a small business SEO strategy looks like for your business: a fixed price, scoped before it starts.",
  },

  'lead-generation-strategy': {
    heading: 'Why lead generation starts with the system, not the channels.',
    intro: 'Lead Generation Strategy designs your whole inbound system: capture forms, CRM routing, automatic follow-up, lead scoring and source tracking. The result is a repeatable engine, not a campaign that works once and fades.',
    paras: [
      "Most lead generation advice starts with the wrong question: which channels should we run? The channels usually aren't the problem. The problem is what happens after a stranger raises their hand. If you can't capture the lead cleanly, route it to the right person, follow up automatically and track where it came from, every channel you run leaks.",
      'Lead generation consulting builds the system first. We design the capture forms, the CRM routing, the follow-up sequences, the scoring model and the source tracking. With that in place, every channel you turn on has somewhere to land and a real chance to turn into customers.',
      'You leave with a complete working blueprint for inbound lead generation: the kind of system most businesses only build after years of learning, and a lot of money spent, on what should have been planned up front.',
    ],
    get: [
      'A lead capture plan and the layout of your forms',
      'CRM routing rules: who gets each lead, and when',
      'Email and text follow-up sequences',
      'A lead scoring model with thresholds',
      'A source tracking plan, so you know which marketing brought in each lead',
      'Channel recommendations in priority order',
      'A setup brief for your CRM and follow-up tools',
    ],
    fit: [
      "You're getting leads but losing them to slow follow-up",
      "You're spending on ads without knowing which campaigns bring in customers",
      'You want a real pipeline, not a spreadsheet of names',
      'Your sales depend on the owner remembering to call people back',
    ],
    faq: [
      ['Do I need a CRM before this engagement?', 'No. Part of the strategy is deciding which CRM and follow-up tools you need. If you already have a CRM you like, the plan works with it.'],
      ['Will you tell me which channels to run?', 'Yes. The engagement includes channel priorities based on your business, your market and what you already have. But channels come after the system. Without the system underneath, no channel pays off.'],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. Lead Generation Strategy usually runs two to four weeks.'],
      ['What happens after the strategy is delivered?', 'You can do the build yourself, have your own team set it up, or move into the build with us: we set up your CRM, your follow-up and your website to the plan we just wrote.'],
    ],
    call: 'Ready to build a lead generation system that keeps adding up?',
    close: "Book a discovery call and we'll scope what lead generation looks like for your business: the system first, the channels second.",
  },

  'digital-brand-audit': {
    heading: 'Why a digital marketing audit pays for itself before the work starts.',
    intro: "The Digital Brand Audit is a complete digital marketing audit of how you show up today: your website, SEO, content, search visibility, social, brand consistency and the path from visitor to customer. You'll know what's working, what needs fixing and what to fix first.",
    paras: [
      "Most businesses make digital marketing decisions on instinct. The website feels dated, so they rebuild it. SEO hasn't produced results, so they hire an agency. Ads aren't converting, so they switch platforms. Each of those can be the right call or the wrong one, depending on where the real gap is, and it's hard to tell from the inside.",
      "A digital marketing audit replaces gut feel with data. We pull objective numbers on every part of your online presence: site performance, your SEO baseline, content depth, how you compare to competitors, social presence, brand consistency and the path to an inquiry. You finish knowing what needs fixing, what's fine as it is, and where money is going without a return.",
      'The audit is built to pay for itself: it points your next dollar at the biggest gap, before you spend on the wrong fix.',
    ],
    get: [
      'A technical website audit: speed, phones and accessibility',
      'An SEO baseline: rankings, visibility and technical SEO',
      'A content review: depth, freshness and gaps',
      'A competitive benchmark against three competitors',
      'A review of your social presence and brand consistency',
      'A review of the path from visitor to inquiry',
      'A roadmap of fixes in priority order',
    ],
    fit: [
      "You're considering a major website or marketing spend",
      "You feel your online presence isn't working and aren't sure what to fix",
      'You want clarity before committing to a multi-month project',
      "You've made marketing decisions on instinct and want data this time",
    ],
    faq: [
      ['What tools do you use for the audit?', 'A combination of Google Search Console, Google Analytics, PageSpeed Insights, a manual review and a structured competitive analysis. The findings come in one readable report, not a pile of tool exports.'],
      ['How long does the audit take?', 'Usually one to two weeks from kickoff. You get a full written report to keep, with an optional walkthrough call.'],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. The Digital Brand Audit is scoped by how much of an online presence you have today.'],
      ['Will I get specific recommendations or just observations?', 'Specific recommendations, ranked by priority, with the effort each one takes. The audit is built to help you decide what to do next, not just to describe where you are.'],
    ],
    call: 'Ready to know exactly where you stand?',
    close: "Book a discovery call and we'll scope what a digital marketing audit looks like for your business, with clear recommendations you can act on.",
  },

  /* ── Build Your Foundation ────────────────────────────────────────────── */
  'process-mapping': {
    heading: 'Why process mapping comes before software gets set up.',
    intro: 'Process Mapping documents every workflow your business depends on, step by step: every handoff, every decision point and every place work stalls, captured in clear diagrams your whole team can read.',
    paras: [
      "Almost every business runs a little differently than its owner thinks. The process you'd describe on a sales call is the ideal version. The real one, with its workarounds, the habits of long-time employees and the steps that exist only because of a vendor decision years ago, usually stays out of sight until someone writes it down.",
      "Process mapping captures all of it. We interview the people who do the work, watch the handoffs as they happen, and document what's really going on. What you get isn't a theoretical flowchart. It's a working map of your operation.",
      'This is what makes automation projects work. Software setup is built on assumptions about how you work. When those assumptions match reality, the software gets used and makes the work easier. Process mapping is the foundation under every operations project that comes after it.',
    ],
    get: [
      'Maps of how your core workflows run today',
      'Decision guides for the steps that take judgment',
      'Who does what, for each process',
      'Handoff notes between people, teams and tools',
      'The gaps and risks, named',
      'Recommendations for how each process should run',
      'A list of what to automate, in priority order',
    ],
    fit: [
      "You're always onboarding new hires and re-explaining how things work",
      "Your business runs differently when you're out of the office",
      "You're getting ready to grow the team or scale operations",
      "You're getting ready to automate or bring in new software",
    ],
    faq: [
      ['How disruptive is this for my team?', 'Very little. Process mapping is interviews and observation, usually 30 to 60 minutes per person on the team involved. Your team keeps working normally while we document.'],
      ['How much detail do you go into?', "Enough that a new hire could follow the map and do the work. Not so much that we're documenting every keystroke. The goal is a map that's useful in day-to-day work, not one that's academically complete."],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. Process Mapping is scoped by the number of separate workflows we document.'],
      ['What can I do with the maps afterward?', 'Onboard new staff faster, spot what to automate, train teams the same way every time, choose software against real requirements, and keep things steady when someone leaves unexpectedly.'],
    ],
    call: 'Ready to see how your business really runs?',
    close: "Book a discovery call and we'll scope what process mapping looks like for your business: documentation that's useful day to day, not just thorough.",
  },

  'workflow-design': {
    heading: 'How workflow design turns a process into the way the business runs.',
    intro: 'Workflow Design takes your documented processes and turns them into set-up, automated workflows in the software you run on: triggers, stages, automated tasks and notifications. It becomes the operating system your business runs on, day to day.',
    paras: [
      'Many businesses with documented processes never put them to work. The documents sit in a shared drive. The team falls back on memory. Within six months the documentation is out of date and people do the work however they always did.',
      'Business process design translates documented workflows into the actual setup of your operations software: what starts each step, how work moves from stage to stage, which tasks run automatically, who gets notified and who each piece of work is assigned to. The process becomes the software. Following it is the easiest path, not extra effort.',
      'This engagement is where Build Your Foundation moves from plan to practice. By the end, your business runs on the processes you designed rather than the habits that built up over time.',
    ],
    get: [
      'A workflow blueprint for each core process',
      'Stage definitions, with what it takes to enter and leave each stage',
      'Automation logic for triggers and actions',
      'Notification rules by role and by event',
      'Assignment rules by role',
      'Performance measures for each workflow',
      'A setup spec, ready to build in your operations software',
    ],
    fit: [
      'Your processes are documented but nobody follows them consistently',
      "You're moving from spreadsheets and email to real operations software",
      "You're bringing in a job management platform",
      'You have too many manual handoffs and dropped balls',
    ],
    faq: [
      ['Do I need to have my processes documented first?', 'It helps a lot. If they aren\'t, we usually pair this with a <a href="/build-your-business/foundation/process-mapping/">Process Mapping</a> engagement first. If your operation is simple enough, you may be able to document it yourself.'],
      ['Does this work with the software we already use?', "Yes. The design works with most modern CRMs and operations platforms, because they support stage-based workflows, triggers and automated actions. The setup spec isn't tied to one product, so it's adapted to whatever you use."],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. Workflow Design is scoped by the number of workflows and how complex they are.'],
      ['What happens after the design is delivered?', 'You can set up your software from the spec yourself, hire someone to do it, or move into the build with us: we set up your operations software to your design, step by step, with your team.'],
    ],
    call: 'Ready to turn your processes into the way the business runs?',
    close: "Book a discovery call and we'll scope what workflow design looks like for your business: documented processes that run themselves.",
  },

  'operations-audit': {
    heading: 'What an operations assessment looks at, and why it matters.',
    intro: 'The Operations Audit is a full operations assessment that shows where your business is losing time, money and customer trust. From the first inquiry to the final invoice, it finds every leak, every handoff that drops, and every place automation could take over a headache.',
    paras: [
      "Owners rarely see their own operational gaps clearly. The business runs, customers get served and money comes in. But under the surface there's a long list of small losses: the inquiry that took three days to get a reply, the job that ran 40 percent over because nobody wrote down the scope, the invoice that went uncollected for two months, the customer who never came back after one bad experience.",
      'An operations assessment brings all of that to the surface. We trace every operational flow from start to finish, measure time and cost at each step, find the gaps and put a dollar figure on what they cost. You finish with a clear picture of what inefficiency is costing you, and what to fix first.',
      "The assessment is the diagnosis that comes before the treatment. You can't fix what you can't see clearly.",
    ],
    get: [
      'A review of every operational flow, end to end',
      'Time and cost analysis of where work slows down',
      'A technology gap assessment',
      'A review of how your team communicates internally',
      'A customer experience review',
      'A list of fixes in priority order',
      'The expected return for each recommendation',
    ],
    fit: [
      'Your business is growing and you feel more overwhelmed every month',
      'You spend most days working in the business, not on it',
      "You're losing customers to small mistakes that shouldn't happen",
      "You're about to scale and want to fix problems before they multiply",
    ],
    faq: [
      ['How long does the assessment take?', 'Usually two to three weeks of fieldwork plus one week of analysis and reporting. Your team keeps working normally the whole time. We interview, observe and pull data without stopping operations to study them.'],
      ['What kind of recommendations should I expect?', 'A mix of process changes (often free to make), tool adjustments, things to automate and structural changes. Each one is ranked by impact and effort, with a realistic estimate of the return.'],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. The Operations Audit is scoped by how complex your business is and how big the team is.'],
      ['Do you also carry out the recommendations?', 'Yes, if you want us to. You can move from the assessment into the build with us, or take the recommendations to your own team or another partner. Either path works.'],
    ],
    call: 'Ready to see what your operations are really costing you?',
    close: "Book a discovery call and we'll scope what an operations assessment looks like for your business: a clear diagnosis first, then a plan.",
  },

  'portal-strategy': {
    heading: 'Why portal design matters more than portal setup.',
    intro: 'Portal Strategy is customer portal design. It defines what your customer and employee portals need to do, how they should look and what they connect to, before anything gets set up. You get a portal blueprint that makes the build predictable.',
    paras: [
      'A portal is a communication system, not a feature. Designed on purpose, it lets customers get answers without calling and employees get information without asking. Switched on with the default settings and no design, it confuses everyone and gets abandoned within months.',
      'Customer portal design starts with what each audience actually needs to see, do and not see. We define how the information is organized, who can see what, the branding, what the portal connects to, and the measures that show it is working. Then setting it up means building to a clear brief.',
      'For service businesses this matters twice over. Your customer portal is part of your brand. A polished, useful portal shows customers the real operation you run, and sets you apart from competitors who use a default portal.',
    ],
    get: [
      'Customer portal requirements and how the information is organized',
      'Employee portal requirements and how the information is organized',
      'A branding spec for both portals',
      'Features in priority order',
      'Connection points with your CRM and operations software',
      'A setup roadmap with the order of the build',
      'Success measures and an adoption plan',
    ],
    fit: [
      'Your team answers the same customer questions by phone again and again',
      'Your business has ongoing client work, not one-off sales',
      'You want to look more professional than competitors who use default portals',
      "You're bringing in software that includes customer or employee portals",
    ],
    faq: [
      ['How much can a portal be customized?', 'A lot. Most modern portal platforms support custom branding, custom fields, custom layouts and content by role. The design spells out what to customize and how, so the finished portal feels like part of your brand.'],
      ['Do customer portals work on phones?', 'Yes. Modern customer portals are built phone-first. The design covers how the portal works on a phone, because most customers will use it from their phone, not a desktop.'],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. Portal Strategy is scoped by how complex your customer and employee needs are.'],
      ['What happens after the design?', 'The design tells whoever builds the portals exactly what to set up. You can pair Portal Strategy with the setup in a Build Your Foundation engagement, and we build both portals to the design. Or you can hand the design to your own team.'],
    ],
    call: 'Ready to design portals customers and employees actually use?',
    close: "Book a discovery call and we'll scope what customer portal design looks like for your business: portals that get used every day.",
  },

  /* ── Build Your Clarity ───────────────────────────────────────────────── */
  'data-strategy': {
    heading: 'Why a data strategy starts with questions, not technology.',
    intro: "Data Strategy is a business intelligence strategy. It decides what data your business actually needs to track, how to capture it, where it lives and how to make it trustworthy. It's the foundation every dashboard, report and analysis depends on.",
    paras: [
      'The most expensive mistake in business intelligence is buying tools before you know what you need them for. Owners find out six months later, after paying for a platform that makes good-looking dashboards from data that disagrees with what their other systems say, with no clear way to settle the conflicts.',
      'A business intelligence strategy starts before any technology. We list the business questions that need answers, work backward to the data needed to answer them, and design how that data is captured and stored, with quality rules in place. Technology comes after, chosen to fit clear requirements.',
      'You leave with a complete data strategy: what questions your reporting should answer, what data that takes, where each piece comes from, how conflicts between systems get settled, and the setup spec for the tools that hold it all together.',
    ],
    get: [
      'Your business questions, by audience and priority',
      'The data each question needs',
      'A data source map: what comes from where',
      'Data quality rules and checks',
      'Who owns each set of data',
      'Rules for settling conflicts between systems',
      'A setup spec for your reporting tools, with a governance plan',
    ],
    fit: [
      'You have data in several systems that disagree with each other',
      "You want analytics but don't know where to start",
      "You're about to invest in a reporting or BI platform",
      "You've outgrown spreadsheet reporting",
    ],
    faq: [
      ['What if my data is a mess right now?', "That's the normal starting point. The strategy includes cleaning up data quality as part of the plan. We show what needs fixing, rank the fixes by impact and put them in a realistic order. You don't need perfect data to start, just an honest look at the data you have."],
      ['Do I need a particular platform?', "No. The strategy isn't tied to one product. It works with whatever reporting or data platform you choose, now or later."],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. Data Strategy is scoped by the number of systems your data comes from and how complex the questions are.'],
      ['What does it take to keep up?', 'A data strategy includes governance: who owns what, who checks new data sources and how the strategy gets updated. With clear governance, the strategy stays current with little effort.'],
    ],
    call: 'Ready to build a data foundation that answers your questions?',
    close: "Book a discovery call and we'll scope what a business intelligence strategy looks like for your business: questions first, technology second.",
  },

  'kpi-framework': {
    heading: 'Why a KPI framework beats a generic dashboard template.',
    intro: 'KPI Framework finds, defines and puts to work the small set of numbers that actually drive your business, not the fifty metrics from a generic dashboard template. These are numbers your team can see, act on and improve.',
    paras: [
      "Most KPI templates miss for the same reason: they're generic. A construction business, a home services business and a consulting firm run on completely different drivers. Tracking the same fifty metrics across all of them produces fifty distractions and no clarity.",
      "KPI consulting starts with what actually drives your business. We work through your operations, how you make money and how your team is set up, to find the small set of measures, usually five to twelve, that predict and explain how the business is doing. Then we define each one precisely: what it measures, how it's calculated, who owns it, which thresholds matter and what happens when it moves.",
      'What you get is a complete KPI framework your team can put to work. Not a dashboard with everything on it. A dashboard with the right things.',
    ],
    get: [
      'Your KPIs, ranked by business impact',
      'A definitions document with the exact calculation for each one',
      'An owner for each KPI, by role',
      'A reporting rhythm: daily, weekly and monthly views',
      'Alert thresholds, and who gets told when one is crossed',
      'A historical baseline where the data exists',
      'Dashboard setup specs for your reporting tool',
    ],
    fit: [
      'You have plenty of data but no clarity on what drives the business',
      'You inherited dashboards full of vanity metrics nobody acts on',
      "You're scaling and need to decide on data, not gut",
      "You're getting ready to bring in a BI or reporting platform",
    ],
    faq: [
      ['How many KPIs should we have?', "Fewer than you'd think. Most service businesses run well on five to twelve KPIs in total, with different ones shown to different roles. More than that and your team stops looking. Fewer and you miss important signals."],
      ['What if our data is messy?', 'KPI definitions spell out what good data looks like, which often shows where the data has gaps. The engagement may flag data cleanup that needs to happen upstream, and we write that into what you get.'],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. KPI Framework usually runs two to three weeks.'],
      ['Does this work with any dashboard tool?', 'Yes. The framework works with any BI or dashboard tool. It is the spec you hand to whoever builds the dashboards: your own team, another vendor, or us.'],
    ],
    call: 'Ready to track the numbers that matter?',
    close: "Book a discovery call and we'll scope what a KPI framework looks like for your business: fewer numbers, better decisions.",
  },

  'reporting-design': {
    heading: 'How reporting design heads off the most common reporting problem.',
    intro: "Reporting Design is dashboard consulting. We design every report, dashboard and recurring view your business needs, from the owner's overview to the day-to-day detail. It's designed before anything is set up, so the data, the layout and how often it updates are all on purpose.",
    paras: [
      "The most common reporting problem looks the same in every industry. Someone builds dashboards with every metric the data allows, sends them to leadership every week, and within a month nobody opens them. The dashboards exist. They're accurate. They go unused.",
      "Dashboard consulting solves that before it happens. We design every report for the specific people who will read it: what they need to decide, what they care about and what they'll skip. Each dashboard has a job, and the layout, the numbers and the timing all serve that job. Anything that doesn't serve it gets cut.",
      "The result is reporting your team actually uses. The owner's overview answers the questions the owner asks every week. The operations dashboard shows what operations leaders need to act on. The sales view shows what the sales team can move. Different jobs, different dashboards, all on purpose.",
    ],
    get: [
      'A list of every dashboard and report, matched to who reads it',
      'Layout specs for each audience',
      'Where every number comes from',
      'How often each dashboard updates',
      'Alert and notification settings',
      'Drill-down from the summary to the detail',
      'A setup brief for your reporting tool',
    ],
    fit: [
      "You have data but can't turn it into reports anyone reads",
      'You have reports but nobody acts on them',
      "You're getting ready to roll out a BI platform",
      'Several groups in your business need different things from your reports',
    ],
    faq: [
      ['What kinds of reports do you usually design?', "For service businesses: an owner's overview, operations performance, marketing and pipeline, a financial summary, customers and retention, and team productivity. The exact list depends on your business. Generic report categories rarely fit, so we design what your people need."],
      ['Can the reports change later?', "Yes. The setup spec is the starting point, not the limit. Once the dashboards are in use, they grow with what people actually use. The first design makes sure they're useful from day one."],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. Reporting Design is scoped by the number of reporting views your audiences need.'],
      ['Who builds the dashboards after the design?', 'You can build them in any BI tool you use, hand the spec to your own analysts, or move into the build with us, and we set them up to the design.'],
    ],
    call: 'Ready to design dashboards your team will actually use?',
    close: "Book a discovery call and we'll scope what reporting design looks like for your business: reports that serve decisions.",
  },

  /* ── Build Your Engine ────────────────────────────────────────────────── */
  'tech-stack-assessment': {
    heading: 'What a technology assessment shows that owners rarely see.',
    intro: 'The Tech Stack Assessment takes stock of every software tool your business depends on, finds the overlaps and gaps, and recommends a clear path to a connected set of tools. No more six tools doing the work of two.',
    paras: [
      "Most service businesses end up with software they never chose as a set. One tool was added for one problem, another a couple of years later for another, and a third came bundled with a vendor relationship that has since ended. The monthly spend adds up, the tools don't connect, and nobody knows which ones could go without breaking something.",
      'A technology assessment sorts this out. We list every tool, what it does, what it costs, which team uses it, what it connects to and what would happen if it disappeared tomorrow. The findings often surprise owners: the same feature paid for in three subscriptions, gaps in important workflows, and clear chances to consolidate.',
      'You finish with a complete map of the tools you have today, the set you should have, and a plan, in order, to get there: fewer subscriptions, each one earning its place.',
    ],
    get: [
      'A full software list with what each tool does and what it costs',
      'Usage: who uses what, and how often',
      'A capability map showing the overlaps and gaps',
      'A redundancy report with what to consolidate',
      'An integration gap report',
      'The target set of tools',
      'A migration and consolidation roadmap',
    ],
    fit: [
      'You pay for more software subscriptions than you can name',
      "Your tools don't talk to each other and you keep copying data by hand",
      "You're looking at new platforms and want to know what to keep",
      "You suspect you're spending more on software than you should",
    ],
    faq: [
      ['Are your recommendations vendor-neutral?', 'Yes. We recommend what fits your business best, including tools from companies we have no relationship with. The recommendation follows your business, not a product.'],
      ['Will you also negotiate vendor contracts?', 'That part stays with you. The assessment shows what to keep, replace or cut, and we write down the reasons and your leverage so those conversations are easier.'],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. The Tech Stack Assessment is scoped by how many tools you have and how big the team is.'],
      ['How long does the assessment take?', 'Usually one to two weeks. Most of the time goes to interviews with the people who use each tool, plus a quiet review of contracts, invoices and settings.'],
    ],
    call: 'Ready to know what every line item is doing for you?',
    close: "Book a discovery call and we'll scope what a technology assessment looks like for your business: clarity on every tool and every dollar.",
  },

  'integration-planning': {
    heading: 'Why integration planning has to happen before code.',
    intro: "Integration Planning is system integration consulting. We map every flow of data between your business systems and design how they connect before any development happens. It's the blueprint that makes an integration project predictable.",
    paras: [
      'Custom integrations most often go wrong because they were never properly designed. A developer is hired, an API gets connected, data starts flowing, and within months it breaks in ways nobody expected, because nobody mapped the edge cases, the ways it can fail, the rules for changing data along the way, or the security up front. Each fix brings new problems.',
      'System integration consulting heads that off. We map every flow of data that needs to exist, write down what each source and destination needs, define how data is changed between them, spell out how errors are handled and document the security. Development becomes predictable work against a real spec.',
      'If you plan to have a custom integration built, this engagement comes first. The integration plan is the spec the build follows, whether we build it or another team does. The plan works with any vendor you choose.',
    ],
    get: [
      'A list of every integration across your systems',
      'Data flow diagrams for each integration',
      'API requirements, and how each connection signs in',
      'Rules for matching and changing data between systems',
      'Error handling and retry specs',
      'Security and access control',
      'A build brief any development team can work from',
    ],
    fit: [
      "Your business systems don't talk to each other",
      "You're considering custom integration work",
      "A past integration project didn't hold up",
      "You're bringing in several platforms that need to connect",
    ],
    faq: [
      ['Do I need technical staff to take part?', "It helps, but it isn't required. We can work directly with each system's vendor to gather the technical requirements. Your part is helping us understand the business rules; we handle the technical specs."],
      ["Can the plan work with systems you don't control?", 'Yes. Most modern business systems offer APIs or a way to export data. The plan picks the right way to connect each system, whoever built it.'],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. Integration Planning is scoped by the number of systems and how complex the data flows are.'],
      ['What happens after the plan is delivered?', 'You can take it to your own development team or another vendor, or move into the build with us, and we build the integrations to the spec.'],
    ],
    call: 'Ready to design integrations that work?',
    close: "Book a discovery call and we'll scope what integration planning looks like for your business: the design before the code, and no surprises.",
  },

  'automation-strategy': {
    heading: 'How automation strategy heads off the most expensive automation mistake.',
    intro: "Automation Strategy is workflow automation consulting. It finds every manual process in your business that doesn't need to be manual, designs the automation logic, and puts the build in order. It's the plan that makes your software actually run your business.",
    paras: [
      'The most expensive automation mistake is automating the wrong things. Businesses spend thousands on tools, set up dozens of automations, and a year later find they automated processes that should have been redesigned or dropped. The automation works perfectly, doing the wrong thing efficiently.',
      'Workflow automation consulting starts before the build. We list every manual process and decide which to automate, which to redesign and which to drop. Then we design the automation logic, put the work in order by return and by what depends on what, and write the setup spec the build follows.',
      "If you're bringing in automation, this is the engagement that makes the build worth it. The automations that get set up are the ones that should exist.",
    ],
    get: [
      'Your manual processes, ranked by time and frequency',
      'An automation list with a drop, redesign or automate call for each',
      'Trigger and action logic for each automation',
      'A priority order, with what depends on what',
      'The expected return for each automation',
      'A setup spec for your automation tool',
      'A change plan, so your team takes to it',
    ],
    fit: [
      "You're hiring for tasks that shouldn't need a person",
      'Your team spends hours on copy and paste, status updates and email reminders',
      "You're getting ready to roll out an automation platform",
      "You've bought automation tools but haven't automated much yet",
    ],
    faq: [
      ['How complex can the automations be?', 'Anything from simple notifications to multi-step workflows with conditions. Complexity is matched to the return: simple automations that run often almost always beat sophisticated ones that rarely run. The plan reflects that.'],
      ["What if some processes shouldn't be automated?", "That's a normal outcome. Some processes need a person's judgment. Others should be dropped entirely. The engagement is clear about which is which, because automating a bad process makes it worse, not better."],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. Automation Strategy is scoped by the number of processes involved.'],
      ['How does the team handle the change?', 'The plan includes change management: who needs to know what, how to explain the changes, where training is needed, and what happens when an automation needs a person. Adoption is part of the design from the start.'],
    ],
    call: "Ready to automate what's worth automating?",
    close: "Book a discovery call and we'll scope what automation strategy looks like for your business: the right automations, in the right order, for the right reasons.",
  },

  'microsoft-solutions': {
    heading: 'Why an Office 365 small business setup needs a real plan.',
    intro: "Microsoft Solutions is an Office 365 small business setup that configures SharePoint, Teams, Power Automate and Power BI for the way your business actually works. You're already paying for these tools. Let's make them earn it.",
    paras: [
      'Most Office 365 small business setups stop at email. SharePoint gets opened once and left alone because nobody set up the structure. Teams has six channels nobody uses. Power Automate sits idle because nobody knew it was included. Power BI shows the sample reports forever. The business pays for a suite worth thousands of dollars a year and uses a small part of it.',
      'Done properly, an Office 365 setup turns those unused tools into the way your business runs. SharePoint becomes the place your team actually finds documents. Teams becomes how everyone communicates. Power Automate sends the reminders people forget to send. Power BI shows the reports leadership cares about.',
      'The work is setup, structure and discipline, not coding. Most businesses already pay for all of this. It just takes someone building it on purpose.',
    ],
    get: [
      'An audit of your current Microsoft 365 setup',
      'How SharePoint is organized',
      'Teams channels and tabs',
      'Power Automate workflows, set up',
      'Power BI dashboards matched to your KPIs',
      'Permissions and security',
      'User guides and training materials',
    ],
    fit: [
      "You're on Microsoft 365 but barely using it",
      'Your SharePoint is a maze and nobody trusts where files live',
      "You'd rather not add other tools when Microsoft already has one",
      'Your business runs Microsoft first, by policy or preference',
    ],
    faq: [
      ['What Microsoft 365 plan do I need?', 'For a full setup, Business Standard or Business Premium is typical. We can check your current licenses against the recommended setup and tell you exactly what you need. We recommend an upgrade only when it pays off.'],
      ['Do you train our team?', "Yes. The setup includes training materials and live walkthroughs. The engagement isn't finished until your team is using the tools we set up."],
      ['What does this engagement cost?', 'Every engagement is scoped on a discovery call. You get a fixed-price proposal before any work begins. Microsoft Solutions is scoped by team size and how much setup SharePoint, Teams, Power Automate and Power BI need.'],
      ["What if Microsoft doesn't cover everything we need?", "If you're already on Microsoft 365 and its tools fit your team, building on it is often the right path. Where your needs go past what Microsoft covers, such as CRM, operations or deeper reporting, we fill the gaps and connect them, and Microsoft keeps handling collaboration and documents."],
    ],
    call: 'Ready to make Microsoft 365 run more of your business?',
    close: "Book a discovery call and we'll scope what an Office 365 setup looks like for your business: the tools you already pay for, doing real work.",
  },
};

/** The live pages' "Part of Build Your <track>: the ... consulting track." line, per track. */
export const TRACK_LINE = {
  brand: 'the digital presence and SEO consulting track',
  foundation: 'the operations and CRM consulting track',
  clarity: 'the business intelligence and analytics consulting track',
  engine: 'the automation and growth systems consulting track',
};

export default { ENGAGEMENT_BODY, TRACK_LINE };
