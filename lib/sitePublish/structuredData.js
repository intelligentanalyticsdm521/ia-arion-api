// lib/sitePublish/structuredData.js — structured data (schema.org JSON-LD) on a
// published website (SCOPE_ARION_REDESIGN step 5, piece 6, in place of Rank
// Math's schema): what search engines read to show the business and its posts.
//
//   home page   WebSite + the business (LocalBusiness when we know where it
//               works, else Organization): name, address of the website,
//               logo, description, the area it serves; or the site's own name
//               and logo when it sets them (siteIdentity). Website Studio >
//               Site settings > Business details for search (studio build B3,
//               settings.search.business) adds the phone, opening hours, city
//               and state (never a street), the area served and the social
//               profiles; the email only when "Show our email to search
//               engines" is on. The email and the phone are written only when
//               a page of the site itself shows them (siteShows).
//   each post   BlogPosting (headline, dates, picture, author, publisher) and
//               BreadcrumbList (home > landing page > post)
//
// Only facts we hold (lib/websiteBuilder/brandContext.js, the posts on the
// platform); a field we do not know is left out, never guessed. Pure.

const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)));
const abs = (origin, src) => (!src ? undefined : /^https?:\/\//i.test(src) ? src : `${origin}${src.startsWith('/') ? '' : '/'}${src}`);

/** One <script type="application/ld+json">, safe to put in a page (no </script> inside). */
export function jsonLdTag(obj) {
  return `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
}

export function businessNode(origin, brand = {}) {
  const name = brand.business_name_status === 'not_set' ? '' : String(brand.business_name || '').trim();
  if (!name) return null;
  return clean({
    '@type': brand.location ? 'LocalBusiness' : 'Organization',
    '@id': `${origin}/#business`,
    name,
    url: `${origin}/`,
    logo: abs(origin, brand.logo_url),
    image: abs(origin, brand.logo_url),
    description: brand.description || brand.tagline || undefined,
    // Only an address the business chose to show (15 Nov 2026: the IA site shows no email anywhere, and its home
    // page data would have carried it): Business details for search > Show our email to search engines (B3).
    email: brand.email_public === true ? (brand.email || undefined) : undefined,
    telephone: brand.telephone || undefined,
    address: brand.locality || brand.region ? clean({ '@type': 'PostalAddress', addressLocality: brand.locality || undefined, addressRegion: brand.region || undefined, addressCountry: brand.country || undefined }) : undefined,
    areaServed: brand.area_served || brand.location || undefined,
    openingHoursSpecification: Array.isArray(brand.hours) && brand.hours.length
      ? brand.hours.map((h) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: h.days.map((d) => `https://schema.org/${d}`), opens: h.opens, closes: h.closes }))
      : undefined,
    sameAs: Array.isArray(brand.same_as) && brand.same_as.length ? brand.same_as : undefined,
  });
}

/* ── Business details for search (Website Studio build B3, 16 Nov 2026) ───────────────────────────────────── */

export const DAYS = Object.freeze(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const line = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/**
 * Site settings > Business details for search, as the design saved it (settings.search.business), cleaned: only a
 * phone with 7 to 15 digits, hours with real days and HH:MM times, https profile links, short words. null when the
 * site has none. Never a street address: the setting has no field for one. PURE.
 * @param {object|string|null} design  the saved Website Studio design (object or its JSON)
 */
export function searchDetails(design) {
  let d = design;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return null; } }
  const b = d && typeof d === 'object' ? d.settings?.search?.business : null;
  if (!b || typeof b !== 'object') return null;
  const phone = line(b.phone, 40);
  const digits = phone.replace(/\D/g, '');
  const hours = (Array.isArray(b.hours) ? b.hours : []).map((h) => ({
    days: (Array.isArray(h?.days) ? h.days : []).filter((x) => DAYS.includes(x)),
    opens: TIME.test(String(h?.opens || '')) ? h.opens : '',
    closes: TIME.test(String(h?.closes || '')) ? h.closes : '',
  })).filter((h) => h.days.length && h.opens && h.closes).slice(0, 14);
  const sameAs = [...new Set((Array.isArray(b.sameAs) ? b.sameAs : []).map((u) => line(u, 300)).filter((u) => /^https:\/\/[^\s"<>]+$/i.test(u)))].slice(0, 12);
  return {
    phone: digits.length >= 7 && digits.length <= 15 ? phone : '',
    hours,
    areaServed: line(b.areaServed, 200),
    city: line(b.city, 80),
    state: line(b.state, 80),
    country: line(b.country, 80),
    sameAs,
    showEmail: b.showEmail === true,
  };
}

/** The business with the site's business details for search laid over it. No details = the brand, unchanged. PURE. */
export function brandWithSearchDetails(brand = {}, details = null) {
  if (!details) return brand;
  return {
    ...brand,
    telephone: details.phone || undefined,
    hours: details.hours,
    area_served: details.areaServed || undefined,
    locality: details.city || undefined,
    region: details.state || undefined,
    country: details.city || details.state ? (details.country || undefined) : undefined,
    same_as: details.sameAs,
    email_public: details.showEmail,
  };
}

/** Every page's words and links, for siteShows. */
function pagesText(files) {
  let all = '';
  for (const [p, b] of files || []) if (/\.html?$/i.test(p)) all += `\n${b.toString('utf8')}`;
  return all;
}

/**
 * Does a page of the website itself show this email or phone? Search data never says what the site does not
 * (D-SD-EMAIL, 15 Nov 2026: the IA site shows no email, and its home page data would have published it). A phone
 * counts in any common writing (515-200-2100, (515) 200-2100, 515.200.2100, tel:+15152002100). PURE.
 */
export function siteShows(files, { email = '', phone = '' } = {}) {
  const text = pagesText(files);
  const out = { email: false, phone: false };
  const e = String(email || '').trim().toLowerCase();
  if (e && text.toLowerCase().includes(e)) out.email = true;
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length >= 7) {
    const local = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
    const body = [...local].map((c, i) => (i ? `[\\s().\\-]{0,2}${c}` : `\\(?${c}`)).join('');
    out.phone = new RegExp(`(?<!\\d)(?:\\+?1[\\s.\\-]?)?${body}(?!\\d)`).test(text);
  }
  return out;
}

/** The brand with the email and the phone taken out unless a page of the site shows them. PURE. */
export function onlyWhatTheSiteShows(brand = {}, files = null) {
  const shows = siteShows(files, { email: brand.email_public === true ? brand.email : '', phone: brand.telephone });
  const out = { ...brand };
  if (!shows.email) out.email_public = false;
  if (!shows.phone) delete out.telephone;
  return out;
}

/**
 * A website for ANOTHER brand of the business (Add a website: who 'brand', brand 'family' or 'new') speaks for that
 * brand, not the business that owns it: getida.ai is IDA AI's site, filed under Intelligent Analytics, and must not
 * tell search engines its home page is Intelligent Analytics (found 15 Nov 2026). Its name is the site's own name;
 * the business's address, area, email and description are left out (they are the owner's, not the brand's). PURE.
 */
export function brandForSite(brand = {}, addChoice = null) {
  const other = addChoice && addChoice.who === 'brand' && addChoice.brand_choice && addChoice.brand_choice !== 'same';
  const name = other ? String(addChoice.site_name || '').trim() : '';
  if (!name) return brand;
  return { business_name: name, business_name_status: 'set', logo_url: brand.site_logo_url || null };
}

/**
 * The website's own name and logo for search engines, when the site sets them: Website Studio > Site settings >
 * Brand kit for this site (the design's settings.brand: `name`, and its `logo` when that is a web address). getida.ai
 * is IDA AI's site, filed as a second site of the Intelligent Analytics business with no Add a website record, so
 * without this its home page would tell search engines it is Intelligent Analytics (SCOPE_GETIDA_PRODUCT_PAGES_
 * 2026-11-15, question 10). null when the site sets no name: every other site keeps what it had. PURE.
 * @param {object|string|null} design  the saved Website Studio design (object or its JSON)
 */
export function siteIdentity(design) {
  let d = design;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return null; } }
  const b = d && typeof d === 'object' ? d.settings?.brand : null;
  const name = b && typeof b.name === 'string' ? b.name.trim().slice(0, 120) : '';
  if (!name) return null;
  const src = typeof b.logo === 'string' ? b.logo : b.logo && typeof b.logo.src === 'string' ? b.logo.src : '';
  const logo = /^https:\/\//i.test(src) || /^\/(?!\/)/.test(src) ? src : null;
  return { name, logo };
}

/**
 * The brand the structured data speaks for: the site's own identity when it is set (its name; its logo, else the
 * site's own icon file when the publish carries one), in place of the business. The business's address, area, email
 * and description are left out (they are the owner's, not this site's). No identity = the brand, unchanged. PURE.
 * @param {Map<string, Buffer>} [files]
 */
export function brandWithIdentity(brand = {}, identity = null, files = null) {
  if (!identity || !identity.name) return brand;
  const icon = files ? ['android-chrome-512x512.png', 'apple-touch-icon.png'].find((f) => files.has(f)) : null;
  return { business_name: identity.name, business_name_status: 'set', logo_url: identity.logo || (icon ? `/${icon}` : null) };
}

export function homeGraph(origin, brand = {}) {
  const business = businessNode(origin, brand);
  const site = clean({ '@type': 'WebSite', '@id': `${origin}/#website`, url: `${origin}/`, name: business?.name, publisher: business ? { '@id': business['@id'] } : undefined });
  return { '@context': 'https://schema.org', '@graph': business ? [site, business] : [site] };
}

/**
 * Where a post and its landing page live: /<landing>/<post>/, the same address the Portal publishes them at
 * (arion/sites/postPages.ts postPath) and their canonical link names (studio build B6). Slashes a slug carries are
 * dropped, so an address never has an empty part (https://site//post/). PURE.
 */
export function postAddress(origin, landing, post = null) {
  const seg = (v) => String(v ?? '').replace(/^\/+|\/+$/g, '');
  const parts = [seg(landing?.slug), post ? seg(post.slug) : ''].filter(Boolean);
  return `${origin}/${parts.length ? `${parts.join('/')}/` : ''}`;
}

export function postGraph(origin, brand, post, landing) {
  const url = postAddress(origin, landing, post);
  const business = businessNode(origin, brand);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      clean({
        '@type': 'BlogPosting',
        '@id': `${url}#post`,
        headline: String(post.seoTitle || post.title || '').slice(0, 110),
        description: post.seoDescription || post.excerpt || undefined,
        datePublished: post.publishedAt ? new Date(post.publishedAt).toISOString() : undefined,
        dateModified: post.updatedAt ? new Date(post.updatedAt).toISOString() : undefined,
        image: abs(origin, post.image?.src),
        author: post.authorName ? { '@type': 'Person', name: post.authorName } : business ? { '@id': business['@id'] } : undefined,
        publisher: business ? { '@id': business['@id'] } : undefined,
        mainEntityOfPage: url,
        keywords: [...(post.categories || []), ...(post.tags || [])].map((t) => t.name).join(', ') || undefined,
      }),
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: business?.name || 'Home', item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: landing.name, item: postAddress(origin, landing) },
          { '@type': 'ListItem', position: 3, name: post.title, item: url },
        ],
      },
      ...(business ? [business] : []),
    ],
  };
}

function intoHead(html, tag) {
  const i = html.toLowerCase().indexOf('</head>');
  return i < 0 ? html : html.slice(0, i) + tag + html.slice(i);
}

/**
 * Put the structured data into the pages. `content` is the posts on the
 * platform as published (lib/sitePosts/store.js forPublish).
 * @param {Map<string, Buffer>} files
 */
export function withStructuredData(files, { origin, brand: owner = {}, content = null, identity = null, details = null }) {
  if (!origin) return files;
  const o = String(origin).replace(/\/+$/, '');
  // The site's own name and logo win when it sets them (siteIdentity); otherwise the business, as before. Then the
  // site's Business details for search (B3), and only the email and phone a page of the site shows.
  const brand = onlyWhatTheSiteShows(brandWithSearchDetails(brandWithIdentity(owner, identity, files), details), files);
  const out = new Map(files);
  if (out.has('index.html')) out.set('index.html', Buffer.from(intoHead(out.get('index.html').toString('utf8'), jsonLdTag(homeGraph(o, brand))), 'utf8'));
  const landings = new Map((content?.landings || []).map((l) => [String(l.landingId).toLowerCase(), l]));
  for (const p of content?.posts || []) {
    const l = landings.get(String(p.landingId).toLowerCase());
    if (!l) continue;
    const path = `${postAddress('', l, p).slice(1)}index.html`;
    if (!out.has(path)) continue;
    out.set(path, Buffer.from(intoHead(out.get(path).toString('utf8'), jsonLdTag(postGraph(o, brand, p, l))), 'utf8'));
  }
  return out;
}

export default { jsonLdTag, businessNode, homeGraph, postGraph, postAddress, withStructuredData, siteIdentity, brandWithIdentity, searchDetails, brandWithSearchDetails, siteShows, onlyWhatTheSiteShows, DAYS };
