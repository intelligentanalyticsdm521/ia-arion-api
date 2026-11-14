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

/** Recorded but held off the site (series/file). Pure data. */
export const HELD = Object.freeze(['custom-software/01_HESTIA_for_nonprofits']);

/** "2:16" from seconds. Pure. */
export const runtime = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Every file the site needs, as { series, file, mp4, vtt, poster } site paths. Pure. */
export function videoFiles(series = VIDEO_SERIES) {
  return series.flatMap((s) => s.episodes.map((e) => ({
    series: s.key, file: e.file,
    mp4: `${VIDEO_BASE}/${s.key}/${e.file}.mp4`, vtt: `${VIDEO_BASE}/${s.key}/${e.file}.vtt`,
    poster: `${VIDEO_BASE}/${s.key}/${e.file}.jpg`,
  })));
}

const attr = (x) => String(x).replace(/&(?!\w+;)/g, '&amp;').replace(/"/g, '&quot;');

/**
 * The series as one Raw HTML block (the builder's Video widget plays YouTube or Vimeo only, gap noted
 * in LAUNCH_LIST_IDA_2026-11-13). `firstOnly` keeps the first episode of each series (Home).
 * Videos load nothing until played (preload none) and carry captions.
 */
export function videosHtml({ series = VIDEO_SERIES, firstOnly = false } = {}) {
  const css = `<style>
.ida-vid{display:grid;gap:22px;font-family:Inter,'Segoe UI',system-ui,sans-serif}
.ida-vid .s h3{margin:0 0 4px;font:700 17px 'Sora','Segoe UI',sans-serif;color:#0F1630}
.ida-vid .s p.b{margin:0 0 10px;color:#5A6478;font-size:14px}
.ida-vid .row{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
.ida-vid figure{margin:0;background:#fff;border:1px solid #E2E6F0;border-radius:14px;overflow:hidden}
.ida-vid video{display:block;width:100%;aspect-ratio:16/9;background:#0F1630}
.ida-vid figcaption{padding:10px 12px;font-size:14px;color:#0B1020}
.ida-vid figcaption small{display:block;color:#5A6478;font-size:12px;margin-top:2px}
</style>`;
  const fig = (s, e, n) => `<figure><video controls preload="none" playsinline poster="${attr(`${VIDEO_BASE}/${s.key}/${e.file}.jpg`)}" src="${attr(`${VIDEO_BASE}/${s.key}/${e.file}.mp4`)}" title="${attr(`${s.title} ${n}: ${e.title}`)}"><track kind="captions" srclang="en" label="English" src="${attr(`${VIDEO_BASE}/${s.key}/${e.file}.vtt`)}" default></video><figcaption>${s.title} ${n}: ${e.title}</figcaption></figure>`;
  // Home: one row, the first video of each series. How-to: each series with all its videos.
  if (firstOnly) return `${css}<div class="ida-vid"><div class="row">${series.map((s) => fig(s, s.episodes[0], Number(s.episodes[0].file.slice(0, 2)) || 1)).join('')}</div></div>`;
  const body = series.map((s) => {
    return `<div class="s"><h3>${s.title}</h3><p class="b">${s.blurb}</p><div class="row">${s.episodes.map((e) => fig(s, e, Number(e.file.slice(0, 2)) || s.episodes.indexOf(e) + 1)).join('')}</div></div>`;
  }).join('');
  return `${css}<div class="ida-vid">${body}</div>`;
}

export default { VIDEO_BASE, VIDEO_SERIES, HELD, videoFiles, videosHtml, runtime };
