// ARION's words name the platform by the business's brand and the agency from
// data (defect 13 Nov 2026; Brandon 12 Nov: "every release carries both paths
// ... Intelligent Analytics is an AGENCY, whose name must come from data").
// Before: hosting alerts and the Hosting page said "IA has been told" / "ask
// IA to" on both brands, the publisher's refusals said "IA sets it up" / "Ask
// IA", DNS refused with "IA manages this record ... Ask IA", consultant rows
// were stamped "Intelligent Analytics".
//
// Mutations (each made once, this file red, restored byte for byte):
//   lib/hosting/alerts.js renderHostingAlert: `${team} has been told` -> 'IA has been told' -> "hosting alerts ..." RED
//   routes/arion/hosting.js buildHealth: `${teamName} has been told` -> 'IA has been told' -> "the Hosting page ..." RED
//   routes/arion.js managedRecordWords: back to the literal                       -> "a managed DNS record ..." RED
//   lib/agencyName.js consultantOrgFor: returns 'Intelligent Analytics'           -> "the consultant tag ..." RED
import "./helpers/closePools.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderHostingAlert, sendHostingAlert } from "../lib/hosting/alerts.js";
import { buildHealth } from "../routes/arion/hosting.js";
import { consultantOrgFor, agencyNameFor, NEUTRAL_BUSINESS_NAME } from "../lib/agencyName.js";

test("hosting alerts say who was told in the business's brand", async () => {
  const down = { kind: "site_down", domain: "lakeview.example", detail: {} };
  assert.match(renderHostingAlert({ ...down, teamName: "IDA" }).text, /IDA has been told as well\./);
  assert.match(renderHostingAlert(down).text, /IA has been told as well\./, "the IA white label: today's words");
  const renew = { kind: "domain_renewal", domain: "lakeview.example", detail: { step: "soon", endsAt: "2026-12-01", words: "2 weeks" }, teamName: "IDA" };
  assert.match(renderHostingAlert(renew).text, /ask IDA to\./);
  const sent = [];
  await sendHostingAlert({
    pool: {}, tenantId: "T", siteId: "S", alertKey: "k", alert: down, ownerEmail: "owner@lakeview.example",
    env: { HOSTING_ALERTS_IA_TO: "" }, queue: async (m) => { sent.push(m); return { status: "queued" }; },
    brandKeyOf: async () => "ida",
  });
  assert.ok(sent.length >= 1);
  assert.match(sent[0].bodyText, /IDA has been told as well\./);
});

test("the Hosting page's down notice names the team in the business's brand", () => {
  const site = { site_id: "S", domain: "lakeview.example" };
  const h = buildHealth({ site, recent: [], month: { total: 0, up: 0 }, open: [{ kind: "site_down", opened_at: "2026-11-13T10:00:00Z" }], nowMs: Date.UTC(2026, 10, 13, 11), teamName: "IDA" });
  const words = JSON.stringify(h.problems);
  assert.match(words, /IDA has been told\./);
  assert.equal(/\bIA has been told/.test(words), false);
});

test("a managed DNS record and the watchlist limit name the agency from data", async () => {
  const src = fs.readFileSync(new URL("../routes/arion.js", import.meta.url), "utf8");
  assert.match(src, /export function managedRecordWords\(agencyName\)/);
  assert.equal(/IA manages this record|contact IA Consulting/.test(src), false);
  const { managedRecordWords } = await import("../routes/arion.js").catch(() => ({}));
  if (managedRecordWords) {
    assert.equal(managedRecordWords("Cardinal Digital Agency"), "Cardinal Digital Agency manages this record so your website and email keep working. Ask Cardinal Digital Agency to change it.");
  }
});

test("the consultant tag is the serving agency's name, never a hard-coded one", async () => {
  assert.equal(await consultantOrgFor("C", { agencyOf: async () => "A", identityOf: async () => ({ display_name: "Northwind" }) }), "Northwind");
  assert.equal(await agencyNameFor("C", { agencyOf: async () => null }), NEUTRAL_BUSINESS_NAME);
});

test("the publisher's refusals point at your service provider, not IA", () => {
  for (const f of ["lib/sitePublish/publisher.js", "lib/sitePublish/zip.js", "lib/websiteBuilder/domainBuy.js", "lib/websiteBuilder/domainRenewals.js"]) {
    const src = fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.equal(/\bIA (sets|checks)\b|[Aa]sk IA\b|needs IA\b/.test(src), false, f);
  }
});
