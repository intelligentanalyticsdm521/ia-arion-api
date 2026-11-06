// lib/siteType.js — a website's type, set explicitly wherever a site row is
// made (AI website in minutes, Brandon's approved mockup, 6 Nov 2026: "Fast
// website (static) is first and recommended, and the choice is saved on the
// site so Publish, Pages and Settings all agree"). arion.site.publish_mode
// (migration 090): 'static' (Fast website) or 'wordpress' (WordPress (PHP)).
// An empty value still reads as WordPress (lib/sitePublish/publisher.js
// modeOf), for the sites made before this; no new row is made empty.

export const SITE_TYPES = Object.freeze(['static', 'wordpress']);

/** The type a choice means. Anything that is not WordPress is a Fast website (the recommended one). */
export function siteTypeOf(choice) {
  const c = String(choice || '').trim().toLowerCase();
  return ['wordpress', 'wp', 'php', 'new_wordpress', 'existing_wordpress'].includes(c) ? 'wordpress' : 'static';
}

export default { SITE_TYPES, siteTypeOf };
