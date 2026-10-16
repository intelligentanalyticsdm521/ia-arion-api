// test/helpers/review-intake.mjs - the Google review path end to end, the way
// production runs it since agents phase B (fix round, 16 Oct 2026): the
// intake (lib/gbpReplyRunner.js runReviewReplyTick) takes each new review in
// and puts it on the bus; the Reviews role flow then answers each one
// (answerReviewRow, what lib/roles/reviewsRole.js runs for the flow's review).
// The summary adds up the answers the way the old all-in-one tick did, so the
// tests of the reply rules read the same.
import { runReviewReplyTick, answerReviewRow, JOB_KEY } from '../../lib/gbpReplyRunner.js';

/**
 * The intake's role-flow seams for a business whose Reviews role flow is on
 * and whose reviews have no flow run yet (fix round 2, verdict M2: the intake
 * takes reviews in only while the flow is on). Spread into a test's deps.
 */
export const FLOW_ON = Object.freeze({
  flowOn: async () => ({ ok: true, on: true, flow_id: 'f0000000-0000-4000-8000-000000000001' }),
  runsFor: async () => ({ ok: true, withRun: new Set() }),
});

/**
 * @param {object} pool
 * @param {Function} log
 * @param {object} deps  runReviewReplyTick's and answerReviewRow's seams together
 * @returns {Promise<object>} the intake's summary with drafted/held/posted/failed,
 *          answers (each answer's result) and runs (the answers' runs when any
 *          review was answered, else the intake's runs)
 */
export async function takeInAndAnswer(pool, log = () => {}, deps = {}) {
  const taken = [];
  const intake = await runReviewReplyTick(pool, log, { ...FLOW_ON, ...deps, onTaken: (row) => { taken.push(row); } });
  const out = { ...intake, intake, drafted: 0, held: 0, posted: 0, failed: 0, answers: [] };
  if (!taken.length) return out;
  const state = await deps.jobsOn([JOB_KEY], deps.tenantFilter ? { tenantId: deps.tenantFilter } : {});
  const runs = [];
  for (const row of taken) {
    const js = state.on.get(String(row.tenant_id).toUpperCase())?.get(JOB_KEY);
    const a = await answerReviewRow(pool, { tenantId: row.tenant_id, row, js, triggerSource: 'flow' }, { ...deps, log });
    out.answers.push(a);
    if (a.ok && a.status !== 'taken') out.drafted += 1;
    if (a.status === 'held') out.held += 1;
    if (a.status === 'posted') out.posted += 1;
    if (a.status === 'failed') { out.failed += 1; out.held += 1; }
    runs.push({ tenantId: row.tenant_id, runId: a.runId || null, outcome: a.ok ? 'worked' : 'blocked', ...(a.ok ? {} : { words: a.words, code: a.code }) });
  }
  out.runs = runs;
  return out;
}

export default { takeInAndAnswer, FLOW_ON };
