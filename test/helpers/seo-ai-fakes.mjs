// test/helpers/seo-ai-fakes.mjs — a stateful stand-in for the database and
// the data feed, for the AI answer runner's tests. Every SQL statement the
// runner sends carries a /* seoAi:<name> */ tag (the cost writer and the
// month's sum are matched by their table); the fake answers each from
// in-memory tables, so a test reads exactly what was written. No network,
// no database.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const fixture = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'dataforseo-ai', name), 'utf8'));

export const TENANT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
export const SITE = '11111111-2222-4333-8444-555555555555';
export const FEED_ENV = Object.freeze({ DATAFORSEO_LOGIN: 'login', DATAFORSEO_PASSWORD: 'pw', DATAFORSEO_BASE: 'https://sandbox.dataforseo.com' });

const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

/**
 * @param {object} seed { sites, prompts, competitors, tasks, answers, costs, history, installed }
 */
export function fakeDb(seed = {}) {
  const db = {
    sites: seed.sites || [],
    prompts: seed.prompts || [],
    competitors: seed.competitors || [],
    tasks: seed.tasks || [],
    answers: seed.answers || [],
    costs: seed.costs || [],
    history: seed.history || [],
    installed: seed.installed || { switch: true, tasks: true, history: true },
    statements: [],
    failCostWrite: false,
    failAnswerWrite: false,
  };
  let ids = 1000;
  const handlers = {
    installed: () => [{ has_switch: db.installed.switch ? 1 : 0, has_tasks: db.installed.tasks ? 1 : 0, has_history: db.installed.history ? 1 : 0 }],
    release_stale: () => [],
    posted: (p) => db.tasks.filter((t) => t.state === 'posted').slice(0, p.max).map((t) => ({ ...t, domain: db.sites.find((s) => s.site_id === t.site_id)?.domain })),
    competitors: (p) => db.competitors.filter((c) => c.site_id === p.siteId && c.status === 'active'),
    store_answer: (p) => {
      if (db.failAnswerWrite) throw new Error('the answer write failed');
      const row = { answer_id: ++ids, tenant_id: p.tenantId, site_id: p.siteId, seo_prompt_id: p.promptId, engine: p.engine, checked_for: day(p.checkedFor),
        answer_text: p.answer, brand_mentioned: p.mentioned, brand_position: p.position, brand_linked: p.linked, sentiment: p.sentiment,
        cited_urls_json: p.cited, competitor_mentions_json: p.competitors, visibility_score: p.visibility, source: 'feed', raw_ref: p.rawRef };
      db.answers.push(row);
      return [{ answer_id: row.answer_id }];
    },
    set_task: (p, text) => {
      const t = db.tasks.find((x) => x.ai_task_id === p.id);
      if (!t) return [];
      t.state = p.state;
      if (/provider_task_id = @ptid/.test(text)) t.provider_task_id = p.ptid;
      if (/cost_id = @costId/.test(text)) t.cost_id = p.costId;
      if (/answer_id = @answerId/.test(text)) t.answer_id = p.answerId;
      if (/error_plain = @err/.test(text)) t.error_plain = p.err;
      if (p.state === 'posted') t.posted_at = new Date();
      return [];
    },
    claim: (p) => {
      if (db.tasks.some((t) => t.seo_prompt_id === p.promptId && t.engine === p.engine && day(t.checked_for) === day(p.checkedFor))) return [];
      const t = { ai_task_id: ++ids, tenant_id: p.tenantId, site_id: p.siteId, seo_prompt_id: p.promptId, engine: p.engine, checked_for: day(p.checkedFor), state: 'claimed', cost_id: null, provider_task_id: null, claimed_at: new Date() };
      db.tasks.push(t);
      return [{ ai_task_id: t.ai_task_id }];
    },
    // The switch is NOT applied here, on purpose: the runner's own check on
    // seo_feed_on is tested by behaviour, and the SQL's clause by a pin and by
    // the dev-database test.
    sites: () => db.sites.filter((s) => s.domain && ['growth', 'authority'].includes(String(s.seo_addon_tier).toLowerCase())),
    prompts: (p) => [
      db.prompts.filter((x) => x.site_id === p.siteId && x.status === 'active').slice(0, p.cap),
      Object.values(db.tasks.filter((t) => t.site_id === p.siteId && (['claimed', 'posted', 'done', 'expired'].includes(t.state) || t.cost_id != null))
        .reduce((m, t) => {
          const k = `${t.seo_prompt_id}|${t.engine}`;
          if (!m[k] || day(t.checked_for) > day(m[k].last_bought)) m[k] = { seo_prompt_id: t.seo_prompt_id, engine: t.engine, last_bought: day(t.checked_for) };
          return m;
        }, {})),
    ],
    history: (p, text) => {
      if (/NOT EXISTS/.test(text) && db.history.some((h) => h.site_id === p.siteId && h.kind === p.kind && /^AI answer/.test(h.detail_plain) && day(h.happened_at) === day(new Date()))) return [];
      db.history.push({ tenant_id: p.tenantId, site_id: p.siteId, kind: p.kind, detail_plain: p.detail, checks: p.checks, usd: p.usd, happened_at: new Date() });
      return [];
    },
  };
  const pool = {
    db,
    request() {
      const params = {};
      const req = {
        input(name, _type, value) { params[name] = value; return req; },
        async query(text) {
          db.statements.push(text);
          const tag = /\/\*\s*seoAi:([a-z_]+)\s*\*\//.exec(text)?.[1];
          let out;
          if (tag && handlers[tag]) out = handlers[tag](params, text);
          else if (/INSERT INTO arion\.seo_feed_cost/.test(text)) {
            if (db.failCostWrite) throw new Error('the cost write failed');
            const row = { cost_id: ++ids, tenant_id: params.tenantId, site_id: params.siteId, provider: params.provider, endpoint: params.endpoint, purpose: params.purpose, units: params.units, usd: params.usd, request_ref: params.requestRef, checked_at: new Date() };
            db.costs.push(row);
            out = [{ cost_id: row.cost_id }];
          } else if (/FROM arion\.seo_feed_cost/.test(text) && /SUM\(usd\)/.test(text)) {
            out = [{ usd: db.costs.filter((c) => c.site_id === params.siteId && c.checked_at >= params.start && c.checked_at < params.end).reduce((a, c) => a + Number(c.usd), 0) }];
          } else throw new Error(`the fake database does not know this statement: ${text.slice(0, 120)}`);
          const sets = Array.isArray(out) && Array.isArray(out[0]) ? out : [out];
          return { recordset: sets[0], recordsets: sets, rowsAffected: [sets[0].length] };
        },
      };
      return req;
    },
  };
  return pool;
}

/**
 * The data feed: answers by address from the fixtures. `calls` lists every
 * request. `over` replaces an answer by a matching address part.
 */
export function fakeFeed(over = {}) {
  const calls = [];
  let n = 0;
  const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null, auth: opts.headers?.Authorization });
    for (const [part, answer] of Object.entries(over)) if (url.includes(part)) return typeof answer === 'function' ? answer(url, opts) : json(answer);
    if (/\/serp\/google\/organic\/task_post$/.test(url) || /\/serp\/google\/ai_mode\/task_post$/.test(url)) {
      const body = fixture('task_post_created.json');
      body.tasks[0].id = `10161000-1111-0066-0000-p${String(++n).padStart(11, '0')}`;
      return json(body);
    }
    if (/\/serp\/google\/organic\/task_get\/advanced\//.test(url)) return json(fixture('task_get_google_organic_with_ai_overview.json'));
    if (/\/serp\/google\/ai_mode\/task_get\/advanced\//.test(url)) return json(fixture('task_get_google_ai_mode.json'));
    if (/\/chat_gpt\/llm_responses\/live$/.test(url)) return json(fixture('llm_live_chatgpt.json'));
    if (/\/gemini\/llm_responses\/live$/.test(url)) return json(fixture('llm_live_gemini.json'));
    if (/\/claude\/llm_responses\/live$/.test(url)) return json(fixture('llm_live_claude.json'));
    return json({ status_code: 40400, status_message: 'Not Found.' }, 404);
  };
  return { fetchImpl, calls };
}

export function site(over = {}) {
  return { site_id: SITE, tenant_id: TENANT, domain: 'exampleplumbing.com', seo_addon_tier: 'growth', seo_feed_on: 1, seo_feed_month_cap_usd: null, se_ranking_project_id: null, ...over };
}

export function prompt(id, over = {}) {
  return { seo_prompt_id: id, site_id: SITE, tenant_id: TENANT, prompt_text: `best plumber in springfield ${id}`, engines: null, cadence: 'tier', status: 'active', source: 'by_hand', created_at: new Date(`2026-10-0${id % 9 || 1}T00:00:00Z`), ...over };
}
