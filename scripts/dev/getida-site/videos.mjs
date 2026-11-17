// scripts/dev/getida-site/videos.mjs: the demo video series on getida.ai (LAUNCH_LIST_IDA_2026-11-13 item A).
//
// The videos are knowledge-base/sales-and-marketing/demo-videos/series/<series>/<NN_Name>.mp4 with a
// .vtt caption file beside each (recorded 13 Nov 2026, the v4 intro Brandon approved). Hosting: SELF-
// HOSTED on the site (the plan while Brandon decides; YouTube copies stay optional): the files sit
// at getida.ai/videos/<series>/<file>, uploaded once by scripts/getida-site/upload-getida-videos.mjs
// into the site's public folder. A Website Studio publish (swap) only removes files that an earlier
// release published, so uploaded videos survive every publish.
//
// This list is what the site shows, in the order of the approved series plan (Meet IDA, Website &
// SEO, Marketing, Get paid, Your numbers). A series episode that is not recorded yet is simply not
// listed; the upload script refuses a listed file that is missing and names any recorded episode
// not listed yet. No running times here: the series is still being re-recorded, the player shows them.
// 14 Nov 2026 (Brandon approved the v5 batch on the locked HD v2 orb: "keep rolling on demo videos"):
// every approved episode plus the new ones (Marketing 3 Journeys, Your numbers 3 Q4 plan vs actual,
// Automations 2), and a POSTER picture per video (<NN_Name>.jpg beside the .mp4, the opening card with
// the title: maker posters.sh), so a video shows its title card, not black, until it is played.
// HELD: recorded episodes the site must NOT list yet (Custom software 1, HESTIA: re-recorded after
// HESTIA's new UI ships, Brandon 14 Nov); the upload script does not name them as missing from the list.
// 15 Nov 2026: the site draws them with Website Studio's Video widget, Source: Self hosted (design.mjs
// videoCard), in place of the Raw HTML block this file used to write.
// Pure data.

export const VIDEO_BASE = '/videos';

export const VIDEO_SERIES = Object.freeze([
  { key: 'meet-ida', title: 'Meet IDA', blurb: 'What IDA is, how you talk to it, and what it does for you.', episodes: [
    { file: '01_Ask_IDA', title: 'Ask IDA' },
    { file: '02_Talking_to_IDA', title: 'Talking to IDA' },
    { file: '03_What_IDA_does_for_you', title: 'What IDA does for you' },
  ] },
  { key: 'website-seo', title: 'Website & SEO', blurb: 'ARION builds your website and helps it get found.', episodes: [
    { file: '01_Website_in_minutes', title: 'A website built in minutes' },
    { file: '02_Blog_page_with_IDA', title: 'Your blog page with IDA' },
    { file: '03_SEO_basics', title: 'SEO basics' },
  ] },
  { key: 'marketing', title: 'Marketing', blurb: 'SPARK sends your campaigns and follows up for you.', episodes: [
    { file: '01_Your_first_campaign', title: 'Your first campaign' },
    { file: '02_Leads', title: 'Leads' },
    { file: '03_Journeys', title: 'Journeys' },
  ] },
  { key: 'get-paid', title: 'Get paid', blurb: 'OLIVER sends the invoice and chases what is owed.', episodes: [
    { file: '01_Quotes_to_invoices', title: 'Quotes to invoices' },
    { file: '02_Who_owes_me_money', title: 'Who owes me money' },
  ] },
  { key: 'your-numbers', title: 'Your numbers', blurb: 'STELLA and Insights show how the business is doing.', episodes: [
    { file: '01_Your_books', title: 'Your books' },
    { file: '02_Insights', title: 'Insights' },
    { file: '03_Q4_plan_vs_actual', title: 'Q4: the plan vs what happened' },
  ] },
  { key: 'automations', title: 'Automations', blurb: 'ARGUS runs the work that happens on its own, by your rules.', episodes: [
    { file: '01_What_IDA_may_do', title: 'What IDA may do' },
    { file: '02_The_invoice_makes_itself', title: 'The invoice makes itself' },
  ] },
]);

/**
 * 17 Nov 2026 (Brandon: the HESTIA demo videos "can go on FORGE's product page with the demos"): Custom software 4,
 * HESTIA (a day at Lantern Hill, approved 15 Nov), on the FORGE page's Watch it work and in the How-to list. Kept out
 * of VIDEO_SERIES so Home's "first of each series" row and the Intelligent Analytics site's series cards stay as they are.
 * `name` is the card's words on the FORGE page. Pure data.
 */
// 17 Nov 2026 (Brandon: "Forge hestia video is approved"): Starting Out 1, Getting to know HESTIA (Nonprofits: Starting
// Out), beside it on FORGE's Watch it work and in How-to's Custom software row. Its files stay in their own series
// folder (`dir`: videos/nonprofit-starting-out/...), and its card says its own series (`seriesTitle`), so the
// Custom software 4 card keeps its words.
export const CUSTOM_SOFTWARE = Object.freeze({ key: 'custom-software', title: 'Custom software', blurb: 'FORGE builds software for the way you work, like HESTIA for nonprofits.', episodes: [
  { file: '04_HESTIA_demo', title: 'HESTIA, a day at Lantern Hill', name: 'HESTIA: a day at Lantern Hill' },
  { file: '01_Getting_to_know_HESTIA', title: 'Getting to know HESTIA', name: 'Starting Out 1: Getting to know HESTIA', seriesTitle: 'Starting Out', dir: 'nonprofit-starting-out' },
] });

/** Every series the site lists: How-to's video list, the upload. Pure data. */
export const ALL_SERIES = Object.freeze([...VIDEO_SERIES, CUSTOM_SOFTWARE]);

/** Recorded but held off the site (series/file). Pure data. */
export const HELD = Object.freeze(['custom-software/01_HESTIA_for_nonprofits']);

/** "2:16" from seconds. Pure. */
export const runtime = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Every file the site needs, as { series, file, mp4, vtt, poster } site paths (`series` = its folder: the episode's
 * own `dir` when it lives in another series' folder, else the series key). Pure. */
export function videoFiles(series = ALL_SERIES) {
  return series.flatMap((s) => s.episodes.map((e) => {
    const dir = e.dir || s.key;
    return {
      series: dir, file: e.file,
      mp4: `${VIDEO_BASE}/${dir}/${e.file}.mp4`, vtt: `${VIDEO_BASE}/${dir}/${e.file}.vtt`,
      poster: `${VIDEO_BASE}/${dir}/${e.file}.jpg`,
    };
  }));
}

export default { VIDEO_BASE, VIDEO_SERIES, CUSTOM_SOFTWARE, ALL_SERIES, HELD, videoFiles, runtime };
