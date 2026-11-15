// scripts/dev/ia-site/megaMenus.mjs: the IA site's two mega menus, as approved 15 Nov 2026
// (projects/MOCKUP_IA_SITE_MENUS_2026-11-15.html v2, artifact Cd3tvXHRJ3EcBufuGdBtNE): both two panels,
// groups on the left, the chosen group's links one under another on the right. Build Your Business uses
// the live site's own icons; Services the new icons drawn for the mockup. Generated from the mockup's
// data (scratchpad build_ia_menus_mockup.py); Website Studio's Menu > link > Opens data shape.
// Analytics Audit is left out (recommended answer on the launch answer sheet).

export const SERVICES_MEGA = {
 "label": "Services",
 "link": {
  "href": "/services/"
 },
 "opens": "two",
 "groups": [
  {
   "icon": {
    "name": "ia-g-presence",
    "svg": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"13\" rx=\"2\"/><path d=\"M3 8h18M8 21h8M12 17v4\"/><circle cx=\"16.5\" cy=\"12.5\" r=\"1.6\" fill=\"#EF6C33\" stroke=\"#EF6C33\"/>",
    "viewBox": "0 0 24 24",
    "paint": "stroke"
   },
   "name": "Digital Presence",
   "line": "How people find you, and what they see when they do.",
   "link": {
    "href": "/services/#digital-presence"
   },
   "title": "name",
   "links": [
    {
     "label": "Web Design",
     "line": "Fast, clear sites built to bring in calls.",
     "link": {
      "href": "/services/website-design/"
     },
     "icon": {
      "name": "ia-web",
      "svg": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"15\" rx=\"2\"/><path d=\"M3 8.5h18M6 6.3h.01M8.5 6.3h.01M7 12h6M7 15h4\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Hosting & Care",
     "line": "Hosting, domains, updates and backups handled.",
     "link": {
      "href": "/services/hosting-and-care/"
     },
     "icon": {
      "name": "ia-host",
      "svg": "<rect x=\"4\" y=\"4\" width=\"16\" height=\"6\" rx=\"1.5\"/><rect x=\"4\" y=\"14\" width=\"16\" height=\"6\" rx=\"1.5\"/><path d=\"M7.5 7h.01M7.5 17h.01M11 7h5M11 17h5\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "SEO",
     "line": "Local search that puts you in front of the right people.",
     "link": {
      "href": "/services/#digital-presence"
     },
     "icon": {
      "name": "ia-seo",
      "svg": "<circle cx=\"10.5\" cy=\"10.5\" r=\"6\"/><path d=\"M15 15l5 5M8 12l2-2.5 1.5 1.5 2-3\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "SEM",
     "line": "Google Ads and paid search, tracked to the call.",
     "link": {
      "href": "/services/#digital-presence"
     },
     "icon": {
      "name": "ia-sem",
      "svg": "<rect x=\"3\" y=\"5\" width=\"18\" height=\"12\" rx=\"2\"/><path d=\"M7 13l2.5-5 2.5 5M7.8 11.5h3.4M15 8v5M15 8h1.6a1.5 1.5 0 0 1 0 3H15\"/><path d=\"M9 20h6\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Google Business Profile",
     "line": "Your listing, photos and posts kept current.",
     "link": {
      "href": "/services/#digital-presence"
     },
     "icon": {
      "name": "ia-gbp",
      "svg": "<path d=\"M12 21s-6.5-5.4-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.6 12 21 12 21z\"/><circle cx=\"12\" cy=\"10.5\" r=\"2.3\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Social & Reviews",
     "line": "Posts, reviews and replies, handled.",
     "link": {
      "href": "/services/#digital-presence"
     },
     "icon": {
      "name": "ia-social",
      "svg": "<path d=\"M12 20.5l-1.2-1.1C6.3 15.4 3.5 12.9 3.5 9.8A4.3 4.3 0 0 1 7.8 5.5c1.6 0 3.2.8 4.2 2 1-1.2 2.6-2 4.2-2a4.3 4.3 0 0 1 4.3 4.3c0 3.1-2.8 5.6-7.3 9.6z\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Branding & Design",
     "line": "A logo and brand kit used the same way everywhere.",
     "link": {
      "href": "/services/branding-and-design/"
     },
     "icon": {
      "name": "ia-brand",
      "svg": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><circle cx=\"8.8\" cy=\"10\" r=\"1.2\"/><circle cx=\"12\" cy=\"7.8\" r=\"1.2\"/><circle cx=\"15.2\" cy=\"10\" r=\"1.2\"/><path d=\"M12 20.5c-1.4 0-1.9-.9-1.9-1.8s.9-1.4 1.9-1.4 2.4-.9 2.4-1.8\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    }
   ]
  },
  {
   "icon": {
    "name": "ia-g-marketing",
    "svg": "<path d=\"M4 10v4l11 5V5L4 10z\"/><path d=\"M15 9.5c1.7.3 3 1.3 3 2.5s-1.3 2.2-3 2.5\"/><path d=\"M7 14.5l1.2 4.5h2.3l-1-3.6\"/><circle cx=\"19.5\" cy=\"6\" r=\"1.4\" fill=\"#EF6C33\" stroke=\"#EF6C33\"/>",
    "viewBox": "0 0 24 24",
    "paint": "stroke"
   },
   "name": "Digital Marketing",
   "line": "Leads in, followed up, and turned into customers.",
   "link": {
    "href": "/services/#digital-marketing"
   },
   "title": "name",
   "links": [
    {
     "label": "CRM Setup",
     "line": "Every contact and deal in one place, set up around how you sell.",
     "link": {
      "href": "/services/#digital-marketing"
     },
     "icon": {
      "name": "ia-crm",
      "svg": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"2\"/><circle cx=\"9\" cy=\"10\" r=\"2.3\"/><path d=\"M5.5 16.5c.6-1.9 1.9-2.9 3.5-2.9s2.9 1 3.5 2.9M14.5 9h3.5M14.5 12.5h3.5\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Email & SMS Campaigns",
     "line": "Campaigns and newsletters that go out on time.",
     "link": {
      "href": "/services/#digital-marketing"
     },
     "icon": {
      "name": "ia-mail",
      "svg": "<rect x=\"3\" y=\"5\" width=\"13\" height=\"10\" rx=\"1.5\"/><path d=\"M3.5 6l6 4.5 6-4.5\"/><rect x=\"14\" y=\"11\" width=\"7\" height=\"9\" rx=\"1.5\"/><path d=\"M16.5 17.5h2\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Lead Growth",
     "line": "New leads found, captured and tracked.",
     "link": {
      "href": "/services/#digital-marketing"
     },
     "icon": {
      "name": "ia-leads",
      "svg": "<path d=\"M3 5h18l-7 8v5.5l-4-2V13z\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Automated Follow-up",
     "line": "Every lead followed up, without a sticky note.",
     "link": {
      "href": "/services/#digital-marketing"
     },
     "icon": {
      "name": "ia-journey",
      "svg": "<circle cx=\"5.5\" cy=\"6\" r=\"2\"/><circle cx=\"18.5\" cy=\"18\" r=\"2\"/><path d=\"M7.5 6H15a3 3 0 0 1 0 6H9a3 3 0 0 0 0 6h7.5\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Growth Plans",
     "line": "A marketing plan with the numbers that show it works.",
     "link": {
      "href": "/services/#digital-marketing"
     },
     "icon": {
      "name": "ia-growth",
      "svg": "<path d=\"M4 19h16M5 15l4-4 3 3 6-6.5\"/><path d=\"M14.5 7.5H18V11\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    }
   ]
  },
  {
   "icon": {
    "name": "ia-g-software",
    "svg": "<path d=\"M8 7l-5 5 5 5M16 7l5 5-5 5\"/><path d=\"M12 6.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z\" fill=\"#EF6C33\" stroke=\"#EF6C33\" stroke-width=\"1\"/>",
    "viewBox": "0 0 24 24",
    "paint": "stroke"
   },
   "name": "Custom Software & AI Solutions",
   "line": "Built for the work only you do.",
   "link": {
    "href": "/services/#custom-software-ai"
   },
   "title": "name",
   "links": [
    {
     "label": "Custom Apps",
     "line": "Software built around how your business runs.",
     "link": {
      "href": "/services/custom-software/"
     },
     "icon": {
      "name": "ia-app",
      "svg": "<rect x=\"3\" y=\"3\" width=\"8\" height=\"8\" rx=\"1.5\"/><rect x=\"13\" y=\"3\" width=\"8\" height=\"8\" rx=\"1.5\"/><rect x=\"3\" y=\"13\" width=\"8\" height=\"8\" rx=\"1.5\"/><path d=\"M17 13.5v7M13.5 17h7\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "AI Agents & Assistants",
     "line": "AI that answers, drafts and does the repeat work.",
     "link": {
      "href": "/services/#custom-software-ai"
     },
     "icon": {
      "name": "ia-ai",
      "svg": "<rect x=\"5\" y=\"7\" width=\"14\" height=\"11\" rx=\"3\"/><path d=\"M12 7V4M9.5 12h.01M14.5 12h.01M9.5 15h5M3 12v2M21 12v2\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Automations",
     "line": "Approvals, handoffs and reminders that run themselves.",
     "link": {
      "href": "/services/automations/"
     },
     "icon": {
      "name": "ia-auto",
      "svg": "<path d=\"M4 12a8 8 0 0 1 13.7-5.6L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.7 5.6L4 15.5M4 20v-4.5h4.5\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Integrations",
     "line": "Your tools talking to each other. No retyping.",
     "link": {
      "href": "/services/integrations/"
     },
     "icon": {
      "name": "ia-link",
      "svg": "<path d=\"M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Operations Setup",
     "line": "Jobs, scheduling and online booking.",
     "link": {
      "href": "/services/operations-setup/"
     },
     "icon": {
      "name": "ia-ops",
      "svg": "<rect x=\"3\" y=\"5\" width=\"18\" height=\"16\" rx=\"2\"/><path d=\"M3 10h18M8 3v4M16 3v4M7.5 14h3M7.5 17.5h6\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "IT & Microsoft 365",
     "line": "Email, accounts and Microsoft 365 set up right.",
     "link": {
      "href": "/services/it-services/"
     },
     "icon": {
      "name": "ia-it",
      "svg": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"12\" rx=\"2\"/><path d=\"M8 20h8M12 16v4M9.5 10l1.5 1.5 3.5-3.5\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "HESTIA for Nonprofits",
     "line": "Client records and funder reports in one place.",
     "link": {
      "href": "/services/custom-software/hestia/"
     },
     "icon": {
      "name": "ia-heart",
      "svg": "<path d=\"M12 20.5s-7.5-4.6-7.5-10A4 4 0 0 1 12 8a4 4 0 0 1 7.5 2.5c0 5.4-7.5 10-7.5 10z\"/><path d=\"M9 12.5h1.8l1-2 1.6 4 1-2H15\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    }
   ]
  },
  {
   "icon": {
    "name": "ia-g-data",
    "svg": "<ellipse cx=\"9\" cy=\"6\" rx=\"6\" ry=\"2.5\"/><path d=\"M3 6v10c0 1.4 2.7 2.5 6 2.5M15 6v4\"/><path d=\"M3 11c0 1.4 2.7 2.5 6 2.5\"/><path d=\"M14 20v-4M17.5 20v-7M21 20v-9\" stroke=\"#EF6C33\"/>",
    "viewBox": "0 0 24 24",
    "paint": "stroke"
   },
   "name": "Data Engineering, Analytics & Custom Reporting",
   "line": "Numbers you can trust, and act on.",
   "link": {
    "href": "/services/#data-analytics-reporting"
   },
   "title": "name",
   "links": [
    {
     "label": "Data Engineering",
     "line": "Clean, connected data from every system you use.",
     "link": {
      "href": "/services/#data-analytics-reporting"
     },
     "icon": {
      "name": "ia-pipes",
      "svg": "<circle cx=\"5\" cy=\"6\" r=\"2\"/><circle cx=\"5\" cy=\"18\" r=\"2\"/><rect x=\"15\" y=\"9\" width=\"6\" height=\"6\" rx=\"1.5\"/><path d=\"M7 6h3a2 2 0 0 1 2 2v8a2 2 0 0 0 2 2h0M7 18h3a2 2 0 0 0 2-2M12 12h3\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Analytics & Insights",
     "line": "What's working, what isn't, and why.",
     "link": {
      "href": "/services/#data-analytics-reporting"
     },
     "icon": {
      "name": "ia-insight",
      "svg": "<path d=\"M9 18h6M10 21h4\"/><path d=\"M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Custom Reporting",
     "line": "Dashboards and reports built for the person who reads them.",
     "link": {
      "href": "/services/reporting-and-insights/"
     },
     "icon": {
      "name": "ia-report",
      "svg": "<rect x=\"4\" y=\"3\" width=\"16\" height=\"18\" rx=\"2\"/><path d=\"M8 17v-3M12 17V9M16 17v-5\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    },
    {
     "label": "Data Migration",
     "line": "Records moved out of old systems, checked and complete.",
     "link": {
      "href": "/services/#data-analytics-reporting"
     },
     "icon": {
      "name": "ia-move",
      "svg": "<rect x=\"3\" y=\"5\" width=\"7\" height=\"14\" rx=\"1.5\"/><rect x=\"14\" y=\"5\" width=\"7\" height=\"14\" rx=\"1.5\"/><path d=\"M10 12h4M12.5 10.5L14 12l-1.5 1.5\"/>",
      "viewBox": "0 0 24 24",
      "paint": "stroke"
     }
    }
   ]
  }
 ],
 "openOn": "hover",
 "width": "content",
 "bar": "Not sure which you need? A discovery call sorts it out.",
 "barLabel": "See all services",
 "barLink": {
  "href": "/services/"
 },
 "barButton": true
};

export const BYB_MEGA = {
 "label": "Build Your Business",
 "link": {
  "href": "/build-your-business/"
 },
 "opens": "two",
 "groups": [
  {
   "icon": {
    "name": "ia-t-brand",
    "svg": "<polygon points=\"18,4 30,12 30,24 18,32 6,24 6,12\" fill=\"none\" stroke=\"#0C4A60\" stroke-width=\"1.8\" stroke-linejoin=\"round\"/><polygon points=\"18,4 30,12 18,18 6,12\" fill=\"#0C4A60\" fill-opacity=\".08\"/><line x1=\"6\" y1=\"12\" x2=\"30\" y2=\"12\" stroke=\"#0C4A60\" stroke-width=\"1.4\" stroke-opacity=\".4\"/><line x1=\"18\" y1=\"4\" x2=\"18\" y2=\"18\" stroke=\"#0C4A60\" stroke-width=\"1.4\" stroke-opacity=\".4\"/>",
    "viewBox": "0 0 36 36",
    "paint": "stroke"
   },
   "name": "Build Your Brand",
   "line": "Presence, visibility and growth",
   "link": {
    "href": "/build-your-business/brand/"
   },
   "title": "own",
   "titleText": "Build Your Brand",
   "links": [
    {
     "label": "Website Strategy",
     "line": "Pages, words and flow planned before design starts.",
     "link": {
      "href": "/build-your-business/brand/website-strategy/"
     },
     "icon": {
      "name": "ia-e-website-strategy",
      "svg": "<rect x=\"1\" y=\"3\" width=\"18\" height=\"13\" rx=\"2\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/><path d=\"M1 7h18\" stroke=\"#0C4A60\" stroke-width=\"1.2\" opacity=\".5\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "SEO Strategy",
     "line": "Keywords, content and local search that bring the right people.",
     "link": {
      "href": "/build-your-business/brand/seo-strategy/"
     },
     "icon": {
      "name": "ia-e-seo-strategy",
      "svg": "<circle cx=\"9\" cy=\"9\" r=\"6\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/><path d=\"M14 14l4 4\" stroke=\"#0C4A60\" stroke-width=\"1.5\" stroke-linecap=\"round\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "Lead Generation Strategy",
     "line": "Capture, follow-up and tracking built as one system.",
     "link": {
      "href": "/build-your-business/brand/lead-generation-strategy/"
     },
     "icon": {
      "name": "ia-e-lead-generation-strategy",
      "svg": "<path d=\"M3 4h14l-5 7v5l-4-2v-3z\" stroke=\"#0C4A60\" stroke-width=\"1.5\" stroke-linejoin=\"round\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "Digital Brand Audit",
     "line": "A full look at how you show up online, with fixes in order.",
     "link": {
      "href": "/build-your-business/brand/digital-brand-audit/"
     },
     "icon": {
      "name": "ia-e-digital-brand-audit",
      "svg": "<path d=\"M4 5h12M4 10h8M4 15h10\" stroke=\"#0C4A60\" stroke-width=\"1.4\" stroke-linecap=\"round\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "Pricing",
     "line": "Fixed-price engagements, agreed before we start",
     "link": {
      "href": "/pricing/"
     },
     "icon": {
      "name": "ia-e-pricing",
      "svg": "<path d=\"M10 2l2 6h6.5l-5.2 3.8 2 6L10 14l-5.3 3.8 2-6L1.5 8H8z\" stroke=\"#EF6C33\" stroke-width=\"1.4\" fill=\"none\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    }
   ]
  },
  {
   "icon": {
    "name": "ia-t-foundation",
    "svg": "<rect x=\"4\" y=\"28\" width=\"28\" height=\"3\" rx=\"1.5\" fill=\"#0C4A60\" fill-opacity=\".15\" stroke=\"#0C4A60\" stroke-width=\"1.6\"/><rect x=\"8\" y=\"14\" width=\"5\" height=\"14\" rx=\"1\" fill=\"none\" stroke=\"#0C4A60\" stroke-width=\"1.6\"/><rect x=\"15.5\" y=\"14\" width=\"5\" height=\"14\" rx=\"1\" fill=\"none\" stroke=\"#0C4A60\" stroke-width=\"1.6\"/><rect x=\"23\" y=\"14\" width=\"5\" height=\"14\" rx=\"1\" fill=\"none\" stroke=\"#0C4A60\" stroke-width=\"1.6\"/><path d=\"M4 14 L18 5 L32 14\" fill=\"#0C4A60\" fill-opacity=\".08\" stroke=\"#0C4A60\" stroke-width=\"1.6\" stroke-linejoin=\"round\"/>",
    "viewBox": "0 0 36 36",
    "paint": "stroke"
   },
   "name": "Build Your Foundation",
   "line": "Operations, process and workflows",
   "link": {
    "href": "/build-your-business/foundation/"
   },
   "title": "own",
   "titleText": "Build Your Foundation",
   "links": [
    {
     "label": "Process Mapping",
     "line": "Write down how work really flows, then fix it.",
     "link": {
      "href": "/build-your-business/foundation/process-mapping/"
     },
     "icon": {
      "name": "ia-e-process-mapping",
      "svg": "<rect x=\"1\" y=\"7\" width=\"6\" height=\"6\" rx=\"1.5\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/><rect x=\"13\" y=\"7\" width=\"6\" height=\"6\" rx=\"1.5\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/><path d=\"M7 10h6\" stroke=\"#0C4A60\" stroke-width=\"1.5\" stroke-linecap=\"round\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "Workflow Design",
     "line": "Approvals, handoffs and automations that hold up.",
     "link": {
      "href": "/build-your-business/foundation/workflow-design/"
     },
     "icon": {
      "name": "ia-e-workflow-design",
      "svg": "<circle cx=\"4\" cy=\"4\" r=\"2.5\" stroke=\"#0C4A60\" stroke-width=\"1.4\"/><circle cx=\"16\" cy=\"4\" r=\"2.5\" stroke=\"#0C4A60\" stroke-width=\"1.4\"/><circle cx=\"10\" cy=\"16\" r=\"2.5\" stroke=\"#0C4A60\" stroke-width=\"1.4\"/><path d=\"M6.5 4h7M5 6l5 8M15 6l-5 8\" stroke=\"#0C4A60\" stroke-width=\"1.2\" stroke-opacity=\".5\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "Operations Audit",
     "line": "Find what's broken before it costs you more.",
     "link": {
      "href": "/build-your-business/foundation/operations-audit/"
     },
     "icon": {
      "name": "ia-e-operations-audit",
      "svg": "<path d=\"M4 5h12M4 10h8M4 15h10\" stroke=\"#0C4A60\" stroke-width=\"1.4\" stroke-linecap=\"round\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "Portal Strategy",
     "line": "Plan what customers and your team see and do.",
     "link": {
      "href": "/build-your-business/foundation/portal-strategy/"
     },
     "icon": {
      "name": "ia-e-portal-strategy",
      "svg": "<rect x=\"2\" y=\"2\" width=\"16\" height=\"16\" rx=\"2.5\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/><path d=\"M2 8h16\" stroke=\"#0C4A60\" stroke-width=\"1.2\" opacity=\".4\"/><rect x=\"5\" y=\"11\" width=\"5\" height=\"2\" rx=\"1\" fill=\"#0C4A60\" opacity=\".5\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "Pricing",
     "line": "Fixed-price engagements, agreed before we start",
     "link": {
      "href": "/pricing/"
     },
     "icon": {
      "name": "ia-e-pricing",
      "svg": "<path d=\"M10 2l2 6h6.5l-5.2 3.8 2 6L10 14l-5.3 3.8 2-6L1.5 8H8z\" stroke=\"#EF6C33\" stroke-width=\"1.4\" fill=\"none\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    }
   ]
  },
  {
   "icon": {
    "name": "ia-t-clarity",
    "svg": "<circle cx=\"15\" cy=\"15\" r=\"9\" fill=\"none\" stroke=\"#0C4A60\" stroke-width=\"1.8\"/><line x1=\"22\" y1=\"22\" x2=\"31\" y2=\"31\" stroke=\"#0C4A60\" stroke-width=\"2.2\" stroke-linecap=\"round\"/><path d=\"M10 17 L13 13 L16 15 L19 10\" fill=\"none\" stroke=\"#0C4A60\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>",
    "viewBox": "0 0 36 36",
    "paint": "stroke"
   },
   "name": "Build Your Clarity",
   "line": "Reporting, KPIs and data strategy",
   "link": {
    "href": "/build-your-business/clarity/"
   },
   "title": "own",
   "titleText": "Build Your Clarity",
   "links": [
    {
     "label": "Data Strategy",
     "line": "What to track, where it lives and how to trust it.",
     "link": {
      "href": "/build-your-business/clarity/data-strategy/"
     },
     "icon": {
      "name": "ia-e-data-strategy",
      "svg": "<ellipse cx=\"10\" cy=\"5\" rx=\"7\" ry=\"2.5\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/><path d=\"M3 5v10c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V5\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/><path d=\"M3 10c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5\" stroke=\"#0C4A60\" stroke-width=\"1.2\" opacity=\".5\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "KPI Framework",
     "line": "The few numbers that actually drive your business.",
     "link": {
      "href": "/build-your-business/clarity/kpi-framework/"
     },
     "icon": {
      "name": "ia-e-kpi-framework",
      "svg": "<path d=\"M3 16l4-6 3 3 3-7 3 4\" stroke=\"#0C4A60\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "Reporting Design",
     "line": "Reports built for the person who reads them.",
     "link": {
      "href": "/build-your-business/clarity/reporting-design/"
     },
     "icon": {
      "name": "ia-e-reporting-design",
      "svg": "<rect x=\"2\" y=\"2\" width=\"16\" height=\"16\" rx=\"2\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/><rect x=\"5\" y=\"13\" width=\"3\" height=\"4\" rx=\".5\" fill=\"#0C4A60\" opacity=\".3\"/><rect x=\"9\" y=\"10\" width=\"3\" height=\"7\" rx=\".5\" fill=\"#0C4A60\" opacity=\".5\"/><rect x=\"13\" y=\"7\" width=\"3\" height=\"10\" rx=\".5\" fill=\"#0C4A60\" opacity=\".8\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "Pricing",
     "line": "Fixed-price engagements, agreed before we start",
     "link": {
      "href": "/pricing/"
     },
     "icon": {
      "name": "ia-e-pricing",
      "svg": "<path d=\"M10 2l2 6h6.5l-5.2 3.8 2 6L10 14l-5.3 3.8 2-6L1.5 8H8z\" stroke=\"#EF6C33\" stroke-width=\"1.4\" fill=\"none\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    }
   ]
  },
  {
   "icon": {
    "name": "ia-t-engine",
    "svg": "<circle cx=\"18\" cy=\"18\" r=\"9\" fill=\"none\" stroke=\"#0C4A60\" stroke-width=\"1.8\"/><circle cx=\"18\" cy=\"18\" r=\"4\" fill=\"#0C4A60\" fill-opacity=\".12\" stroke=\"#0C4A60\" stroke-width=\"1.4\"/><rect x=\"16.5\" y=\"4\" width=\"3\" height=\"5\" rx=\"1.5\" fill=\"#0C4A60\"/><rect x=\"16.5\" y=\"27\" width=\"3\" height=\"5\" rx=\"1.5\" fill=\"#0C4A60\"/><rect x=\"4\" y=\"16.5\" width=\"5\" height=\"3\" rx=\"1.5\" fill=\"#0C4A60\"/><rect x=\"27\" y=\"16.5\" width=\"5\" height=\"3\" rx=\"1.5\" fill=\"#0C4A60\"/>",
    "viewBox": "0 0 36 36",
    "paint": "stroke"
   },
   "name": "Build Your Engine",
   "line": "Integrations, automation and tech",
   "link": {
    "href": "/build-your-business/engine/"
   },
   "title": "own",
   "titleText": "Build Your Engine",
   "links": [
    {
     "label": "Tech Stack Assessment",
     "line": "What you pay for, what overlaps, and what to cut.",
     "link": {
      "href": "/build-your-business/engine/tech-stack-assessment/"
     },
     "icon": {
      "name": "ia-e-tech-stack-assessment",
      "svg": "<rect x=\"2\" y=\"2\" width=\"7\" height=\"7\" rx=\"1.5\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/><rect x=\"11\" y=\"2\" width=\"7\" height=\"7\" rx=\"1.5\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/><rect x=\"2\" y=\"11\" width=\"7\" height=\"7\" rx=\"1.5\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/><rect x=\"11\" y=\"11\" width=\"7\" height=\"7\" rx=\"1.5\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "Integration Planning",
     "line": "How your tools should connect, planned before anything is built.",
     "link": {
      "href": "/build-your-business/engine/integration-planning/"
     },
     "icon": {
      "name": "ia-e-integration-planning",
      "svg": "<circle cx=\"5\" cy=\"10\" r=\"3.5\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/><circle cx=\"15\" cy=\"10\" r=\"3.5\" stroke=\"#0C4A60\" stroke-width=\"1.5\"/><path d=\"M8.5 10h3\" stroke=\"#0C4A60\" stroke-width=\"1.5\" stroke-linecap=\"round\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "Automation Strategy",
     "line": "What to automate first, and what to leave to a person.",
     "link": {
      "href": "/build-your-business/engine/automation-strategy/"
     },
     "icon": {
      "name": "ia-e-automation-strategy",
      "svg": "<path d=\"M3 10h3l2.5-6 3 12 2.5-6H17\" stroke=\"#0C4A60\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "Microsoft Solutions",
     "line": "Microsoft 365 set up for how your business works.",
     "link": {
      "href": "/build-your-business/engine/microsoft-solutions/"
     },
     "icon": {
      "name": "ia-e-microsoft-solutions",
      "svg": "<rect x=\"2\" y=\"2\" width=\"7.5\" height=\"7.5\" rx=\"1\" fill=\"#0C4A60\" fill-opacity=\".15\" stroke=\"#0C4A60\" stroke-width=\"1.4\"/><rect x=\"10.5\" y=\"2\" width=\"7.5\" height=\"7.5\" rx=\"1\" fill=\"#0C4A60\" fill-opacity=\".15\" stroke=\"#0C4A60\" stroke-width=\"1.4\"/><rect x=\"2\" y=\"10.5\" width=\"7.5\" height=\"7.5\" rx=\"1\" fill=\"#0C4A60\" fill-opacity=\".15\" stroke=\"#0C4A60\" stroke-width=\"1.4\"/><rect x=\"10.5\" y=\"10.5\" width=\"7.5\" height=\"7.5\" rx=\"1\" fill=\"#0C4A60\" fill-opacity=\".15\" stroke=\"#0C4A60\" stroke-width=\"1.4\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    },
    {
     "label": "Pricing",
     "line": "Fixed-price engagements, agreed before we start",
     "link": {
      "href": "/pricing/"
     },
     "icon": {
      "name": "ia-e-pricing",
      "svg": "<path d=\"M10 2l2 6h6.5l-5.2 3.8 2 6L10 14l-5.3 3.8 2-6L1.5 8H8z\" stroke=\"#EF6C33\" stroke-width=\"1.4\" fill=\"none\"/>",
      "viewBox": "0 0 20 20",
      "paint": "stroke"
     }
    }
   ]
  }
 ],
 "openOn": "hover",
 "width": "content",
 "bar": "Not sure where to start? We'll help you figure it out.",
 "barLabel": "See all four tracks",
 "barLink": {
  "href": "/build-your-business/"
 },
 "barButton": true
};
