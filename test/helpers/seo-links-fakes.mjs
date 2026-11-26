// test/helpers/seo-links-fakes.mjs - fakes for the link checks and the keyword
// data cache (lib/seoLinks, lib/seoKeywordData): a fake database that answers
// by the query's tag comment, an in-memory link store, and a fake data feed
// answering DataForSEO's documented live shapes. No network, no database.

export const FEED_ENV = Object.freeze({ DATAFORSEO_LOGIN: 'login', DATAFORSEO_PASSWORD: 'pw', DATAFORSEO_BASE: 'https://sandbox.dataforseo.com' });
export const SITE = 'AAAAAAAA-1111-2222-3333-444444444444';
export const TENANT = 'BBBBBBBB-1111-2222-3333-444444444444';

export function site(over = {}) {
  return { site_id: SITE, tenant_id: TENANT, domain: 'exampleplumbing.com', seo_addon_tier: 'authority', seo_feed_on: 1, seo_feed_month_cap_usd: null, bing_api_key: 'bing-key', bing_site_url: 'https://exampleplumbing.com', bing_connected: 1, ...over };
}

/**
 * A fake pool. `state` holds: sites, competitors, monthUsd, keywordData (Map key
 * "norm|place|lang" -> row), positionsFilled. Every statement is recorded.
 */
export function fakeDb(state = {}) {
  const db = {
    sites: state.sites || [site()],
    competitors: state.competitors || [],
    monthUsd: state.monthUsd || 0,
    keywordData: state.keywordData || new Map(),
    keywords: state.keywords || [],
    statements: [],
    installed: { history: 1, ...(state.installed || { switch: 1, cache: 1, keywords: 1 }) },
    // History lines that hold a site after a keyword lookup that may have been charged.
    holds: state.holds || [],
  };
  const pool = {
    db,
    request() {
      const inputs = {};
      const req = {
        input(name, _t, value) { inputs[name] = arguments.length >= 3 ? value : _t; return req; },
        async query(text) {
          const q = String(text);
          db.statements.push(q);
          if (/seoLinks:bing_sites/.test(q)) return { recordset: db.sites.filter((s) => s.seo_addon_tier && Number(s.bing_connected) === 1) };
          if (/seoLinks:feed_sites/.test(q)) return { recordset: db.sites.filter((s) => ['growth', 'authority'].includes(String(s.seo_addon_tier).toLowerCase())) };
          if (/seoLinks:competitors/.test(q)) return { recordset: db.competitors };
          if (/INSERT INTO arion\.seo_feed_cost/.test(q)) { db.costs = (db.costs || 0) + 1; return { recordset: [{ cost_id: db.costs }] }; }
          if (/FROM arion\.seo_feed_cost/.test(q)) return { recordset: [{ usd: db.monthUsd }] };
          if (/seoKeywordData:installed/.test(q)) return { recordset: [{ has_switch: db.installed.switch, has_cache: db.installed.cache, has_keywords: db.installed.keywords }] };
          if (/seoKeywordData:has/.test(q)) return { recordset: [{ ok: db.installed.cache }] };
          if (/seoKeywordData:sites/.test(q)) return { recordset: db.sites.filter((s) => Number(s.seo_feed_on) === 1) };
          if (/seoKeywordData:keywords/.test(q)) return { recordset: db.keywords };
          if (/seoKeywordData:fill_sites/.test(q)) return { recordset: db.sites.map((s) => ({ site_id: s.site_id })) };
          if (/seoKeywordData:fill_positions/.test(q)) return { rowsAffected: [0] };
          if (/seoKeywordData:hold_write/.test(q)) { db.holds.push({ siteId: inputs.siteId, detail: inputs.detail, at: new Date() }); return { rowsAffected: [1] }; }
          if (/seoKeywordData:hold/.test(q)) {
            const since = Date.now() - inputs.hours * 3600000;
            return { recordset: [{ has_history: db.installed.history, held: db.holds.some((h) => h.siteId === inputs.siteId && h.at.getTime() >= since) ? 1 : 0 }] };
          }
          if (/COUNT\(\*\) AS n/.test(q)) return { recordset: [{ n: 0 }] };
          if (/seoKeywordData:read/.test(q)) {
            const out = [];
            for (const [k, v] of Object.entries(inputs)) {
              if (!/^k\d+$/.test(k)) continue;
              const row = db.keywordData.get(`${v}|${inputs.place}|${inputs.lang}`);
              if (row) out.push(row);
            }
            return { recordset: out };
          }
          if (/seoKeywordData:store/.test(q)) {
            db.keywordData.set(`${inputs.norm}|${inputs.place}|${inputs.lang}`, {
              keyword_norm: inputs.norm, keyword: inputs.keyword, search_volume: inputs.volume, cpc: inputs.cpc,
              competition: inputs.competition, competition_level: inputs.level, difficulty: inputs.difficulty,
              monthly_json: inputs.monthly, fetched_at: state.storedAt ? state.storedAt() : new Date(), cost_id: inputs.costId,
            });
            return { rowsAffected: [1] };
          }
          return { recordset: [], recordsets: [[]], rowsAffected: [0] };
        },
      };
      return req;
    },
  };
  return pool;
}

/** An in-memory lib/seoLinks/store.js with the same functions; records the order of events. */
export function fakeStore({ installed = { switch: true, snapshot: true, strength: true, history: true }, rows = [] } = {}) {
  const s = {
    rows: [...rows], history: [], events: [], strengthRuns: 0, nextId: 1 + Math.max(0, ...rows.map((r) => Number(r.id) || 0)),
    async installed() { return installed; },
    async lastCheckDays(_pool, siteId, source) {
      const m = new Map();
      for (const r of s.rows) if (r.site_id === siteId && r.source === source) {
        const cur = m.get(r.domain);
        if (!cur || r.checked_for > cur) m.set(r.domain, r.checked_for);
      }
      return m;
    },
    async previousCheck(_pool, { siteId, domain, source, before }) {
      const prev = s.rows.filter((r) => r.site_id === siteId && r.domain === domain && r.source === source && r.checked_for < before && r.domains)
        .sort((a, b) => b.checked_for.localeCompare(a.checked_for))[0];
      return prev ? { checkedFor: prev.checked_for, complete: prev.complete, domains: prev.domains } : null;
    },
    async claimCheck(_pool, c) {
      if (s.rows.some((r) => r.site_id === c.siteId && r.domain === c.domain && r.source === c.source && r.checked_for === c.checkedFor)) return false;
      const id = s.nextId++;
      s.rows.push({ id, site_id: c.siteId, domain: c.domain, source: c.source, checked_for: c.checkedFor, is_own: c.isOwn, referringDomains: null });
      s.events.push(`claim:${c.source}:${c.domain}`);
      return id;
    },
    async dropClaim(_pool, id) { s.rows = s.rows.filter((r) => !(r.id === id && r.referringDomains == null)); s.events.push(`drop:${id}`); },
    async fillCheck(_pool, id, c) {
      const r = s.rows.find((x) => x.id === id);
      Object.assign(r, { referringDomains: c.referringDomains, links: c.links, complete: c.complete, domains: c.domains, newCount: c.newCount, lostCount: c.lostCount, newDomains: c.newDomains, lostDomains: c.lostDomains });
      s.events.push(`fill:${r.source}:${r.domain}`);
    },
    async writeHistory(_pool, _has, h) { s.history.push(h); },
    async recomputeStrengths() { s.strengthRuns += 1; return 1; },
  };
  return s;
}

/** The provider's live answer for one task. */
function liveAnswer(result, { cost = 0, statusCode = 20000 } = {}) {
  return { status_code: 20000, status_message: 'Ok.', tasks: [{ id: `task-${Math.random().toString(16).slice(2, 10)}`, status_code: statusCode, status_message: statusCode === 20000 ? 'Ok.' : 'Refused.', cost, result: Array.isArray(result) ? result : [result] }] };
}

export function summaryResult(target, referringDomains, backlinks) {
  return { target, referring_domains: referringDomains, backlinks, rank: 512 };
}

export function refDomainsResult(target, domains, totalCount = domains.length) {
  return { target, total_count: totalCount, items_count: domains.length, items: domains.map((d) => ({ type: 'referring_domain', domain: d.domain, backlinks: d.links ?? 1, first_seen: d.firstSeen || '2026-01-01 00:00:00 +00:00', rank: 300 })) };
}

/**
 * A fake data feed. `answers(path, body)` returns { result, cost? , statusCode? }
 * or { http: 500 } or { throw: true }. Records every call.
 */
export function fakeFeed(answers) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const path = String(url).replace(FEED_ENV.DATAFORSEO_BASE, '');
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), path, body, auth: init.headers?.Authorization });
    const a = answers(path, body) || {};
    if (a.throw) throw new Error('socket hang up');
    if (a.http) return { ok: false, status: a.http, json: async () => ({ status_message: 'Server error' }) };
    return { ok: true, status: 200, json: async () => liveAnswer(a.result, { cost: a.cost || 0, statusCode: a.statusCode || 20000 }) };
  };
  return { calls, fetchImpl };
}
