// test/signup-email-1208.test.mjs: the sign-up email (8 Dec 2026). A free sign-up gets no payment words
// or invoice vars; a paid one carries the amount and the Stripe invoice link. Stripe is faked.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { paymentReceiptFor, isFreeSignup } from "../lib/paymentReceipt.js";
import { paymentWelcome } from "../lib/welcomeEmail.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = { email: "a@example.com", tenantId: "t1", sessionId: "cs_1" };

const fakeStripe = (calls = []) => ({
  invoices: { retrieve: async (id) => { calls.push(["inv", id]); return { hosted_invoice_url: `https://invoice.stripe.test/${id}` }; } },
  paymentIntents: { retrieve: async (id) => { calls.push(["pi", id]); return { latest_charge: { receipt_url: `https://receipt.stripe.test/${id}` } }; } },
});

test("free sign-up: no payment lookup, no payment vars, plan reads ARION Free", async () => {
  const calls = [];
  const session = { id: "free_abc", metadata: { free_site: "1" }, amount_total: 0 };
  assert.ok(isFreeSignup(session));
  assert.equal(await paymentReceiptFor(session, { stripe: fakeStripe(calls) }), null);
  assert.equal(await paymentReceiptFor({ id: "cs_x", amount_total: 0, invoice: "in_1" }, { stripe: fakeStripe(calls) }), null);
  assert.deepEqual(calls, []);
  const w = paymentWelcome({ ...args, planName: "Free", payment: null });
  assert.equal(w.extraContext.vars.product_list, "ARION Free");
  assert.ok(!("payment_receipt_link" in w.extraContext.vars));
  assert.ok(!("payment_amount" in w.extraContext.vars));
  assert.doesNotMatch(JSON.stringify(w.extraContext), /payment/i);
});

test("paid subscription checkout: hosted invoice link and amount", async () => {
  const p = await paymentReceiptFor({ id: "cs_1", amount_total: 9999, currency: "usd", invoice: "in_9" }, { stripe: fakeStripe() });
  assert.deepEqual(p, { amount: "$99.99", receiptLink: "https://invoice.stripe.test/in_9" });
  const w = paymentWelcome({ ...args, planName: "Pro", payment: p });
  assert.equal(w.extraContext.vars.payment_receipt_link, "https://invoice.stripe.test/in_9");
  assert.equal(w.extraContext.vars.payment_amount, "$99.99");
});

test("paid one-time checkout: falls back to the charge receipt; neither found: no line", async () => {
  const p = await paymentReceiptFor({ id: "cs_2", amount_total: 500, currency: "usd", payment_intent: "pi_3" }, { stripe: fakeStripe() });
  assert.equal(p.receiptLink, "https://receipt.stripe.test/pi_3");
  assert.equal(await paymentReceiptFor({ id: "cs_3", amount_total: 500 }, { stripe: fakeStripe() }), null);
  const boom = { invoices: { retrieve: async () => { throw new Error("stripe down"); } } };
  assert.equal(await paymentReceiptFor({ id: "cs_4", amount_total: 500, invoice: "in_1" }, { stripe: boom }), null);
  const w = paymentWelcome({ ...args, planName: "Pro", payment: null });
  assert.ok(!("payment_receipt_link" in w.extraContext.vars));
});

test("the webhook (which the free sign-up also runs) passes the payment into the email", () => {
  const src = fs.readFileSync(path.join(ROOT, "routes/onboarding/webhook.js"), "utf8");
  assert.match(src, /paymentReceiptFor\(session/);
  assert.match(src, /brandKey: signupBrand, payment \}\)/);
  const free = fs.readFileSync(path.join(ROOT, "lib/freeSites/signup.js"), "utf8");
  assert.match(free, /handleCheckoutCompleted/);
  assert.match(free, /free_site: '1'/);
});
