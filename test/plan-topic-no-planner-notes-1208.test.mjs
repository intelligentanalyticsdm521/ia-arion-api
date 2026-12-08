// 8 Dec 2026, clicked on IA's production Ask IDA: two December titles carried the planner's notes to itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { publicTopic, checkPlan } from "../lib/contentPlan/planner.js";

test("planner notes leave the title; the topic itself stays", () => {
  assert.deepEqual(publicTopic("Decision fatigue research (placeholder pick pending Brandon's final choice)"),
    { topic: "Decision fatigue research", note: "placeholder pick pending Brandon's final choice" });
  assert.deepEqual(publicTopic("Quantum Computing series installment (continuing from June 26, 2026 original)"),
    { topic: "Quantum Computing series installment", note: "continuing from June 26, 2026 original" });
  assert.deepEqual(publicTopic("Spring aeration (what it does for clay soil)"), { topic: "Spring aeration (what it does for clay soil)", note: null });
  assert.deepEqual(publicTopic("Why Snow Mold Shows Up in Spring"), { topic: "Why Snow Mold Shows Up in Spring", note: null });
});

test("checkPlan keeps the note in the brief, out of the topic", () => {
  const r = checkPlan([{ date: "2027-01-12", time: "09:00", label: "How-To", topic: "Ice melt and lawns (placeholder, pending owner's choice)", keyword: "ice melt lawn damage", brief: "Explain the damage." }],
    { roleKey: "arion.blog", month: "2027-01", timeZone: "America/Chicago", settings: { post_days: ["tue"], post_times: ["09:00"] }, now: Date.parse("2026-12-08T12:00:00Z") });
  const item = (r.items || r.rows || r.plan || [])[0];
  assert.ok(item, JSON.stringify(r).slice(0, 400));
  assert.equal(item.topic, "Ice melt and lawns");
  assert.match(item.brief, /Explain the damage\.\nPlanner note \(kept out of the title\): placeholder, pending owner's choice\./);
});
