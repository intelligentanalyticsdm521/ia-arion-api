// lib/argus/marginModel.js — the founder margin page under the real-cost peg
// (SCOPE_ARION_REDESIGN step 1 defect, 22 Oct 2026: the page still priced every
// credit at $0.10 and offered a "Credits/call" editor nothing reads any more).
//
// Under the usage model (Brandon, 21 Oct 2026; lib/argus/usageModel.js) every
// call's credits are its real cost / $0.004, rounded up. So the margin is not
// a property of an action any more, it is a property of the PLAN the credits
// were sold in: what a credit brings in (the plan's price / its monthly
// credits) against what a credit costs us (real cost / credits charged).
//
//   per call type   calls, credits charged, real cost, average cost per call,
//                   real cost per credit, and cost we ate (calls that reached a
//                   model and charged nothing: a failed answer, a free job)
//   per plan        price, monthly credits, revenue per credit, and the margin
//                   if the month is used in full: at the window's real cost per
//                   credit, and at the peg itself (the worst case, $0.004)
//
// Plan prices: Standard $29 (3x = 3,000), Extra $59 (6x), Max $149 (15x);
// Free (1x) comes with Pro and Lite (1.5x) with Business, inside those prices,
// so for them the page shows what the pool costs us when used in full.
// Brandon's rule: margin at least 50%, aim 60-70%. Pure; the route reads rows.

import { USD_PER_CREDIT } from './usageModel.js';

export const MARGIN_FLOOR = 0.5;
export const MARGIN_AIM = 0.6;

export const USAGE_PLANS = Object.freeze([
  { key: 'free', name: 'Free (comes with Pro)', credits: 1000, priceUsd: null },
  { key: 'lite', name: 'Lite (comes with Business)', credits: 1500, priceUsd: null },
  { key: 'standard', name: 'Standard', credits: 3000, priceUsd: 29 },
  { key: 'extra', name: 'Extra', credits: 6000, priceUsd: 59 },
  { key: 'max', name: 'Max', credits: 15000, priceUsd: 149 },
]);

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round = (v, d = 6) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

/** One row per call type, from the audit rollup. */
export function callTypeRows(rows) {
  return (rows || []).map((r) => {
    const calls = num(r.call_count);
    const credits = num(r.credits_charged);
    const cost = num(r.cost_basis_total);
    return {
      action_type: r.action_type,
      call_count: calls,
      credits_charged: credits,
      cost_basis_total: round(cost),
      avg_cost_per_call: calls ? round(cost / calls) : null,
      cost_per_credit: credits ? round(cost / credits) : null,
      unbilled_cost: round(num(r.unbilled_cost)),
      outlier_count: num(r.outlier_count),
    };
  }).sort((a, b) => (b.cost_basis_total || 0) - (a.cost_basis_total || 0));
}

/** The window's real cost per credit charged (null with no charged calls). */
export function realCostPerCredit(typeRows) {
  const credits = typeRows.reduce((n, r) => n + r.credits_charged, 0);
  const billedCost = typeRows.reduce((n, r) => n + (r.cost_basis_total || 0) - (r.unbilled_cost || 0), 0);
  return credits ? round(billedCost / credits) : null;
}

/** Margin by plan if the month is used in full. */
export function planRows(costPerCredit) {
  return USAGE_PLANS.map((p) => {
    const revenuePerCredit = p.priceUsd ? p.priceUsd / p.credits : null;
    const marginAt = (c) => (revenuePerCredit && c != null ? round(1 - c / revenuePerCredit, 4) : null);
    return {
      plan: p.key,
      name: p.name,
      credits_month: p.credits,
      price_usd: p.priceUsd,
      revenue_per_credit: round(revenuePerCredit),
      cost_if_fully_used: round((costPerCredit ?? USD_PER_CREDIT) * p.credits, 2),
      cost_if_fully_used_at_peg: round(USD_PER_CREDIT * p.credits, 2),
      margin_at_real_cost: marginAt(costPerCredit),
      margin_at_peg: marginAt(USD_PER_CREDIT),
    };
  });
}

export function marginReport(rows, days) {
  const by_action = callTypeRows(rows);
  const cpc = realCostPerCredit(by_action);
  return {
    days,
    peg_usd_per_credit: USD_PER_CREDIT,
    margin_floor: MARGIN_FLOOR,
    margin_aim: MARGIN_AIM,
    real_cost_per_credit: cpc,
    totals: {
      call_count: by_action.reduce((n, r) => n + r.call_count, 0),
      credits_charged: by_action.reduce((n, r) => n + r.credits_charged, 0),
      cost_basis_total: round(by_action.reduce((n, r) => n + (r.cost_basis_total || 0), 0)),
      unbilled_cost: round(by_action.reduce((n, r) => n + (r.unbilled_cost || 0), 0)),
    },
    by_action,
    by_plan: planRows(cpc),
  };
}
