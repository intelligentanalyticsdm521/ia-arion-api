// lib/timeZoneFromAddress.js - THE rule for a business's time zone (13 Nov 2026).
//
// Brandon, 13 Nov 2026: "fix the time zone default too" ("we want to sell this
// nation wide"). Until today a business with no time zone saved was run on
// America/Chicago, silently: a Denver bakery's 9:00 journey went out at 8:00,
// a Miami one at 10:00.
//
// THE RULE (one copy per repo, same logic, change all of them together:
//   platform-api  lib/timeZoneFromAddress.js       (this file, ESM)
//   lumen-api     src/lib/timeZoneFromAddress.js   (CommonJS)
//   oliver-api    lib/timeZoneFromAddress.js       (ESM)
//   arion-api     lib/timeZoneFromAddress.js       (ESM)
//   iadm-func     src/shared/timeZoneFromAddress.js (ESM)
//   test/time-zone-from-address-copies.test.js in platform-api fails when they differ)
//
//   1. the business's SAVED zone (core.business_profile.time_zone; OLIVER and
//      ARION read a location's own zone first, as before)
//   2. else the zone of the business's own ADDRESS (core.tenants): US state,
//      with the split states settled by ZIP (3-digit prefix, then the 5-digit
//      ZIPs of the border towns); Arizona is America/Phoenix (no daylight
//      saving) except the Navajo Nation; Alaska, Hawaii, Puerto Rico, Guam and
//      the other territories; Canadian provinces by province
//   3. else the owner's BROWSER zone, when the caller has one (the platform
//      does not store one today)
//   4. else LAST_RESORT_TIME_ZONE, named, with a log line. Never silently.
//
// County edges inside a split state are settled by ZIP, which is right for
// the towns listed below and the prefix's main zone elsewhere; the owner can
// always pick another zone on Settings -> Your business, and a saved zone wins.
//
// PURE: no database, no clock, no env. The only side effect is the log line
// in resolveBusinessZone, through the `log` the caller passes (console.warn).

export const LAST_RESORT_TIME_ZONE = "America/Chicago";

const NY = "America/New_York";
const CHI = "America/Chicago";
const DEN = "America/Denver";
const PHX = "America/Phoenix";
const LA = "America/Los_Angeles";
const BOI = "America/Boise";
const DET = "America/Detroit";

/** The zone of each US state, district and territory (the zone most of it keeps). */
const STATE_ZONES = Object.freeze({
  AL: CHI, AK: "America/Anchorage", AZ: PHX, AR: CHI, CA: LA, CO: DEN, CT: NY, DE: NY, DC: NY,
  FL: NY, GA: NY, HI: "Pacific/Honolulu", ID: BOI, IL: CHI, IN: NY, IA: CHI, KS: CHI, KY: NY,
  LA: CHI, ME: NY, MD: NY, MA: NY, MI: DET, MN: CHI, MS: CHI, MO: CHI, MT: DEN, NE: CHI,
  NV: LA, NH: NY, NJ: NY, NM: DEN, NY: NY, NC: NY, ND: CHI, OH: NY, OK: CHI, OR: LA, PA: NY,
  RI: NY, SC: NY, SD: CHI, TN: CHI, TX: CHI, UT: DEN, VT: NY, VA: NY, WA: LA, WV: NY, WI: CHI,
  WY: DEN,
  PR: "America/Puerto_Rico", VI: "America/St_Thomas", GU: "Pacific/Guam", MP: "Pacific/Saipan",
  AS: "Pacific/Pago_Pago",
});

/** Canadian provinces and territories (the province's main zone). */
const PROVINCE_ZONES = Object.freeze({
  AB: "America/Edmonton", BC: "America/Vancouver", MB: "America/Winnipeg", NB: "America/Moncton",
  NL: "America/St_Johns", NS: "America/Halifax", NT: "America/Edmonton", NU: "America/Iqaluit",
  ON: "America/Toronto", PE: "America/Halifax", QC: "America/Toronto", SK: "America/Regina",
  YT: "America/Whitehorse",
});

const STATE_NAMES = Object.freeze({
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO",
  connecticut: "CT", delaware: "DE", "district of columbia": "DC", "washington dc": "DC", "washington d.c.": "DC",
  florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA",
  kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA",
  michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE",
  nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
  "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR",
  pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD",
  tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA",
  "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "puerto rico": "PR",
  "virgin islands": "VI", "u.s. virgin islands": "VI", "us virgin islands": "VI", guam: "GU",
  "northern mariana islands": "MP", "american samoa": "AS",
  alberta: "AB", "british columbia": "BC", manitoba: "MB", "new brunswick": "NB",
  "newfoundland and labrador": "NL", newfoundland: "NL", "nova scotia": "NS",
  "northwest territories": "NT", nunavut: "NU", ontario: "ON", "prince edward island": "PE",
  quebec: "QC", saskatchewan: "SK", yukon: "YT",
});

/**
 * The states that keep two zones, settled by ZIP: `zips` (5-digit, the border
 * towns) first, then `prefixes` (3-digit), else the state's own zone.
 */
const SPLITS = Object.freeze({
  // Adak and Atka (the Aleutians west of 169.5 W) keep Hawaii-Aleutian time.
  AK: { prefixes: {}, zips: { 99546: "America/Adak", 99547: "America/Adak" } },
  // Arizona keeps no daylight saving; the Navajo Nation does (Mountain).
  AZ: {
    prefixes: { 865: DEN },
    zips: { 86031: DEN, 86033: DEN, 86035: DEN, 86044: DEN, 86045: DEN, 86053: DEN, 86054: DEN },
  },
  // The Panhandle west of the Apalachicola River is Central (Pensacola, Panama City).
  FL: { prefixes: { 324: CHI, 325: CHI }, zips: { 32456: NY, 32457: NY } },
  // The Panhandle and the north of Idaho County are Pacific (Coeur d'Alene, Lewiston).
  ID: { prefixes: { 835: LA, 838: LA }, zips: {} },
  // The northwest (Gary) and southwest (Evansville) corners are Central.
  IN: {
    prefixes: { 463: CHI, 464: CHI, 476: CHI, 477: CHI },
    zips: {
      47586: CHI, 47520: CHI, 47515: CHI, 46534: CHI, 47978: CHI, 47951: CHI, 47963: CHI,
      47943: CHI, 47977: CHI, 47948: CHI, 47922: CHI,
    },
  },
  // Greeley, Hamilton, Sherman and Wallace counties are Mountain.
  KS: {
    prefixes: {},
    zips: { 67735: DEN, 67741: DEN, 67733: DEN, 67758: DEN, 67761: DEN, 67762: DEN, 67879: DEN, 67878: DEN, 67836: DEN, 67857: DEN },
  },
  // Western Kentucky is Central (Paducah, Bowling Green, Owensboro).
  KY: {
    prefixes: { 420: CHI, 421: CHI, 422: CHI, 423: CHI, 424: CHI },
    zips: {
      42602: CHI, 42603: CHI, 42629: CHI, 42642: CHI, 42717: CHI, 42728: CHI, 42715: CHI, 42720: CHI,
      42743: CHI, 42765: CHI, 42754: CHI, 42726: CHI, 42712: CHI, 42749: CHI, 42746: CHI, 42729: CHI,
      42722: CHI, 40143: CHI, 40111: CHI, 40146: CHI, 40140: CHI, 40152: CHI, 40170: CHI, 40171: CHI, 40176: CHI,
    },
  },
  // Gogebic, Iron, Dickinson and Menominee counties (the Upper Peninsula on Wisconsin) are Central.
  MI: {
    prefixes: {},
    zips: {
      49801: CHI, 49802: CHI, 49815: CHI, 49831: CHI, 49834: CHI, 49852: CHI, 49870: CHI, 49876: CHI,
      49881: CHI, 49892: CHI, 49858: CHI, 49812: CHI, 49821: CHI, 49845: CHI, 49847: CHI, 49848: CHI,
      49863: CHI, 49873: CHI, 49874: CHI, 49886: CHI, 49887: CHI, 49893: CHI, 49896: CHI, 49935: CHI,
      49920: CHI, 49902: CHI, 49903: CHI, 49915: CHI, 49927: CHI, 49938: CHI, 49911: CHI, 49947: CHI,
      49959: CHI, 49968: CHI, 49969: CHI,
    },
  },
  // The southwest (Dickinson, Bowman) is Mountain.
  ND: { prefixes: { 586: DEN }, zips: {} },
  // The Panhandle and the southwest tier are Mountain (Scottsbluff, Sidney, Ogallala, Imperial).
  NE: {
    prefixes: { 693: DEN },
    zips: {
      69021: DEN, 69023: DEN, 69027: DEN, 69030: DEN, 69033: DEN, 69045: DEN, 69121: DEN, 69125: DEN,
      69127: DEN, 69128: DEN, 69129: DEN, 69131: DEN, 69133: DEN, 69135: DEN, 69140: DEN, 69141: DEN,
      69144: DEN, 69145: DEN, 69146: DEN, 69147: DEN, 69148: DEN, 69149: DEN, 69150: DEN, 69152: DEN,
      69153: DEN, 69154: DEN, 69155: DEN, 69156: DEN, 69162: DEN,
    },
  },
  // West Wendover keeps Mountain time with Utah.
  NV: { prefixes: {}, zips: { 89883: DEN } },
  // Most of Malheur County (Ontario) is Mountain.
  OR: { prefixes: { 979: BOI }, zips: { 97904: LA, 97905: LA, 97907: LA } },
  // West River is Mountain (Rapid City, the Black Hills, Fort Pierre).
  SD: {
    prefixes: { 576: DEN, 577: DEN },
    zips: {
      57601: CHI, 57631: CHI, 57632: CHI, 57646: CHI, 57648: CHI,
      57521: DEN, 57532: DEN, 57537: DEN, 57543: DEN, 57547: DEN, 57551: DEN, 57552: DEN, 57553: DEN,
      57567: DEN, 57577: DEN,
    },
  },
  // East Tennessee is Eastern (Knoxville, Chattanooga, Johnson City); the
  // Cumberland Plateau counties in the 373 prefix stay Central.
  TN: {
    prefixes: { 373: NY, 374: NY, 376: NY, 377: NY, 378: NY, 379: NY },
    zips: {
      37301: CHI, 37305: CHI, 37313: CHI, 37318: CHI, 37324: CHI, 37327: CHI, 37328: CHI, 37330: CHI,
      37334: CHI, 37335: CHI, 37339: CHI, 37340: CHI, 37342: CHI, 37345: CHI, 37347: CHI, 37348: CHI,
      37349: CHI, 37352: CHI, 37355: CHI, 37356: CHI, 37357: CHI, 37359: CHI, 37360: CHI, 37365: CHI,
      37366: CHI, 37367: CHI, 37374: CHI, 37375: CHI, 37376: CHI, 37380: CHI, 37382: CHI, 37383: CHI,
      37387: CHI, 37388: CHI, 37389: CHI, 37394: CHI, 37396: CHI, 37397: CHI, 37398: CHI, 37723: CHI,
    },
  },
  // El Paso and Hudspeth counties are Mountain.
  TX: {
    prefixes: { 799: DEN, 885: DEN },
    zips: { 79821: DEN, 79835: DEN, 79836: DEN, 79837: DEN, 79838: DEN, 79839: DEN, 79847: DEN, 79849: DEN, 79851: DEN, 79853: DEN },
  },
});

/** 3-digit ZIP prefix ranges -> state (military APO/FPO ranges are left out on purpose). */
const ZIP_RANGES = [
  [5, 5, "NY"], [6, 7, "PR"], [8, 8, "VI"], [9, 9, "PR"], [10, 27, "MA"], [28, 29, "RI"], [30, 38, "NH"],
  [39, 49, "ME"], [50, 54, "VT"], [55, 55, "MA"], [56, 59, "VT"], [60, 69, "CT"], [70, 89, "NJ"],
  [100, 149, "NY"], [150, 196, "PA"], [197, 199, "DE"], [200, 200, "DC"], [201, 201, "VA"], [202, 205, "DC"],
  [206, 219, "MD"], [220, 246, "VA"], [247, 268, "WV"], [270, 289, "NC"], [290, 299, "SC"], [300, 319, "GA"],
  [320, 339, "FL"], [341, 349, "FL"], [350, 369, "AL"], [370, 385, "TN"], [386, 397, "MS"], [398, 399, "GA"],
  [400, 427, "KY"], [430, 459, "OH"], [460, 479, "IN"], [480, 499, "MI"], [500, 528, "IA"], [530, 549, "WI"],
  [550, 567, "MN"], [569, 569, "DC"], [570, 577, "SD"], [580, 588, "ND"], [590, 599, "MT"], [600, 629, "IL"],
  [630, 658, "MO"], [660, 679, "KS"], [680, 693, "NE"], [700, 714, "LA"], [716, 729, "AR"], [730, 732, "OK"],
  [733, 733, "TX"], [734, 749, "OK"], [750, 799, "TX"], [800, 816, "CO"], [820, 831, "WY"], [832, 838, "ID"],
  [840, 847, "UT"], [850, 865, "AZ"], [870, 884, "NM"], [885, 885, "TX"], [889, 898, "NV"], [900, 961, "CA"],
  [967, 968, "HI"], [969, 969, "GU"], [970, 979, "OR"], [980, 994, "WA"], [995, 999, "AK"],
];

const US_COUNTRY = new Set(["", "us", "usa", "u.s.", "u.s.a.", "united states", "united states of america", "america"]);
const CANADA = new Set(["ca", "can", "canada"]);

/** The runtime's own name for a zone, or null (so a derived zone is saved the way the profile saves one). */
function canonical(zone) {
  try { return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone || null; } catch { return null; }
}

/** "80202-1234" / " 80202 " -> "80202"; anything that is not a US ZIP -> null. PURE. */
export function zip5(postalCode) {
  const m = /^\s*(\d{5})(?:[-\s]?\d{4})?\s*$/.exec(String(postalCode ?? ""));
  return m ? m[1] : null;
}

/** The US state (or territory) a ZIP belongs to, or null. PURE. */
export function stateFromZip(postalCode) {
  const z = zip5(postalCode);
  if (!z) return null;
  const n5 = Number(z);
  if (n5 === 96799) return "AS";
  if (n5 >= 96950 && n5 <= 96952) return "MP";
  if (n5 >= 96939 && n5 <= 96970) return null; // Palau, Micronesia, Marshall Islands
  const p = Number(z.slice(0, 3));
  const hit = ZIP_RANGES.find(([lo, hi]) => p >= lo && p <= hi);
  return hit ? hit[2] : null;
}

/** "Colorado" / "co" / "CO " -> "CO" (US states, territories, Canadian provinces), else null. PURE. */
export function stateCode(state) {
  const s = String(state ?? "").trim();
  if (!s) return null;
  const up = s.toUpperCase().replace(/\./g, "");
  if (up.length === 2 && (STATE_ZONES[up] || PROVINCE_ZONES[up])) return up;
  return STATE_NAMES[s.toLowerCase().replace(/\s+/g, " ")] || null;
}

function addressParts(address) {
  const a = address || {};
  return {
    state: a.stateProvince ?? a.state_province ?? a.state ?? a.region ?? null,
    postalCode: a.postalCode ?? a.postal_code ?? a.zip ?? null,
    country: a.countryRegion ?? a.country_region ?? a.country ?? null,
  };
}

/**
 * The zone of an address, or null when it cannot be told.
 *   { state, postalCode, country } (or the core.tenants / oliver.location column names)
 *   -> { zone, state, how: "zip" | "state" | "province" } | null
 * PURE.
 */
export function zoneFromAddress(address) {
  const { state, postalCode, country } = addressParts(address);
  const c = String(country ?? "").trim().toLowerCase();
  const isUs = US_COUNTRY.has(c);
  const isCanada = CANADA.has(c);
  if (!isUs && !isCanada) return null;

  const code = stateCode(state);
  if (code && PROVINCE_ZONES[code] && !STATE_ZONES[code] && (isCanada || c === "")) {
    return { zone: canonical(PROVINCE_ZONES[code]), state: code, how: "province" };
  }
  if (isCanada) return null;

  const fromZip = stateFromZip(postalCode);
  const st = code && STATE_ZONES[code] ? code : fromZip;
  if (!st) return null;
  const z = zip5(postalCode);
  const split = SPLITS[st];
  // The split tables hold only the state's own ZIPs, so a ZIP from another state (a typo) never moves the business.
  if (split && z) {
    const zone = split.zips[z] || split.prefixes[z.slice(0, 3)];
    if (zone) return { zone: canonical(zone), state: st, how: "zip" };
  }
  return { zone: canonical(STATE_ZONES[st]), state: st, how: code ? "state" : "zip" };
}

/** Is this a zone the runtime knows? PURE. */
export function isKnownZone(zone) {
  return typeof zone === "string" && zone.trim() !== "" && canonical(zone.trim()) !== null;
}

/**
 * THE rule. -> { zone, source: "saved" | "address" | "browser" | "default", note }
 *   saved    the business's saved zone (core.business_profile.time_zone)
 *   address  its own address ({ stateProvince, postalCode, countryRegion })
 *   browser  the owner's browser zone, when the caller has one
 * The last resort is never silent: `log` (default console.warn) gets a line
 * naming the business and the zone used. PURE apart from that line.
 */
export function resolveBusinessZone({ saved = null, address = null, browser = null } = {}, { tenantId = null, lastResort = LAST_RESORT_TIME_ZONE, log = console.warn } = {}) {
  if (isKnownZone(saved)) return { zone: saved.trim(), source: "saved", note: null };
  const fromAddress = zoneFromAddress(address);
  if (fromAddress && fromAddress.zone) {
    return { zone: fromAddress.zone, source: "address", note: `No time zone is saved for this business, so ${fromAddress.zone} was used, from its address (${fromAddress.state}).` };
  }
  if (isKnownZone(browser)) {
    return { zone: browser.trim(), source: "browser", note: `No time zone is saved for this business and its address does not say, so the owner's browser zone ${browser.trim()} was used.` };
  }
  const zone = isKnownZone(lastResort) ? lastResort.trim() : LAST_RESORT_TIME_ZONE;
  if (typeof log === "function") {
    log(`[time zone] business ${tenantId || "(unknown)"} has no time zone saved and no address we can read; using the last-resort default ${zone}.`);
  }
  return { zone, source: "default", note: `No time zone is saved for this business and its address does not say, so the last-resort default ${zone} was used.` };
}

const ZONE_WORDS = Object.freeze({
  "America/New_York": "Eastern", "America/Detroit": "Eastern", "America/Indianapolis": "Eastern",
  "America/Louisville": "Eastern", "America/Toronto": "Eastern",
  "America/Chicago": "Central", "America/Winnipeg": "Central",
  "America/Denver": "Mountain", "America/Boise": "Mountain", "America/Edmonton": "Mountain",
  "America/Phoenix": "Mountain (no daylight saving)", "America/Regina": "Central (no daylight saving)",
  "America/Los_Angeles": "Pacific", "America/Vancouver": "Pacific", "America/Whitehorse": "Mountain (no daylight saving)",
  "America/Anchorage": "Alaska", "America/Adak": "Hawaii-Aleutian", "Pacific/Honolulu": "Hawaii",
  "America/Puerto_Rico": "Atlantic", "America/St_Thomas": "Atlantic", "America/Halifax": "Atlantic",
  "America/Moncton": "Atlantic", "America/St_Johns": "Newfoundland", "America/Iqaluit": "Eastern",
  "Pacific/Guam": "Chamorro", "Pacific/Saipan": "Chamorro", "Pacific/Pago_Pago": "Samoa",
});

/** "Mountain (America/Denver)" for the screen; the zone name alone when it has no common name. PURE. */
export function zoneWords(zone) {
  if (!isKnownZone(zone)) return "";
  const z = canonical(zone.trim());
  return ZONE_WORDS[z] ? `${ZONE_WORDS[z]} (${z})` : z;
}

export default { LAST_RESORT_TIME_ZONE, zip5, stateFromZip, stateCode, zoneFromAddress, isKnownZone, resolveBusinessZone, zoneWords };
