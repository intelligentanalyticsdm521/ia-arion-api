// lib/googleCallbackPage.js: the page a person sees when the Google connect
// (GET /oauth/google/callback) cannot finish (16 Nov 2026,
// D-GOOGLE-CALLBACK-REFLECTS-ERROR).
//
// Why: the callback wrote Google's ?error= value, the raw exception text and
// both email addresses straight into its HTML (anything in the address could
// run as script on this host), and its words were for developers ("Error:
// access_denied", "Missing tenantId or siteId in state", "OAuth not configured
// on server"). The social sign-ins (platform-api lib/socialOAuth/callbackHtml.js)
// escape everything and say what happened in plain words; this does the same.
//
// Every value is escaped. The technical reason stays in the server log, never
// on the page. The back button goes to the Portal page the person came from
// when that address is http(s), otherwise to the Portal's Settings.
//
// PURE: no database, no network.

import { BRAND } from "./brand.js";

export function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** What Google's ?error= means for the person (developers.google.com/identity/protocols/oauth2/web-server, "Handle the OAuth 2.0 server response"). */
export function googleErrorReason(error) {
  return String(error || "").trim() === "access_denied" ? "cancelled" : "google_refused";
}

/**
 * The words for each reason. `name` is the platform's name (IDA, or the
 * agency brand the Portal runs under). Each says what happened, that nothing
 * changed, and the one thing to do next.
 */
export function callbackWords(reason, { name = BRAND.platformName, googleEmail = null, portalEmail = null } = {}) {
  const again = `Go back to ${name} and press Connect Google again.`;
  switch (reason) {
    case "cancelled":
      return { title: "Google wasn't connected", lines: ["You pressed Cancel on Google's screen, so nothing was connected.", `When you're ready, go back to ${name} and press Connect Google.`] };
    case "google_refused":
      return { title: "Google wasn't connected", lines: ["Google stopped the sign-in, so nothing was connected.", again] };
    case "link_incomplete":
      return { title: "Google wasn't connected", lines: ["This sign-in link is incomplete, so nothing was connected.", again] };
    case "link_expired":
      return { title: "Google wasn't connected", lines: ["This sign-in link has expired, so nothing was connected.", again] };
    case "not_available":
      return { title: "Google can't be connected just now", lines: ["Connecting Google isn't available at the moment. Nothing was changed.", "Please try again later."] };
    case "exchange_failed":
      return { title: "Google wasn't connected", lines: ["Google didn't finish the sign-in, so nothing was connected.", again] };
    case "no_lasting_access":
      return { title: "Google wasn't connected", lines: [`Google didn't give ${name} ongoing access, so nothing was connected.`, again, "If it happens twice, remove the app under Third-party connections in your Google Account (myaccount.google.com/connections), then connect once more."] };
    case "different_account":
      return {
        title: "Confirm this Google account",
        lines: [
          `You signed in to Google as ${googleEmail || "another account"}, which is different from your ${name} email ${portalEmail || "address"}.`,
          "Nothing was connected yet.",
        ],
      };
    case "no_google_email":
      return { title: "Google wasn't connected", lines: ["Google didn't tell us which account you chose, so nothing was connected.", again] };
    case "save_failed":
    default:
      return { title: "Google wasn't connected", lines: ["Something went wrong saving the connection, so nothing was connected.", again] };
  }
}

/** The back button's address: the page they came from when it is http(s), else the Portal's Settings. */
export function backAddress(returnUrl, portalUrl = process.env.PORTAL_URL || BRAND.portalUrl) {
  try {
    const u = new URL(String(returnUrl || ""));
    if (u.protocol === "https:" || u.protocol === "http:") return u.toString();
  } catch { /* not an address */ }
  return `${String(portalUrl || "").replace(/\/$/, "")}/app/settings`;
}

/**
 * The confirm step (Brandon, 16 Nov 2026): a Google account whose email is not
 * the person's sign-in email is connected only after they confirm it here.
 * Confirm goes back to Google with a signed state that names the confirmed
 * account; the other button starts again with Google's account list.
 */
export function confirmWords({ name = BRAND.platformName, businessName = null, googleEmail = null, portalEmail = null } = {}) {
  return {
    title: "Confirm this Google account",
    lines: [
      `You signed in to Google as ${googleEmail || "another account"}, which is different from your ${name} email ${portalEmail || "address"}.`,
      `Connect this Google account's listings to ${businessName || "your business"}?`,
    ],
  };
}

export function confirmPage({ confirmUrl, otherUrl, ...opts } = {}) {
  const name = opts.name || BRAND.platformName;
  const w = confirmWords({ ...opts, name });
  const safe = (u) => { try { const x = new URL(String(u || "")); return (x.protocol === "https:" || x.protocol === "http:") ? x.toString() : "#"; } catch { return "#"; } };
  const back = backAddress(opts.returnUrl, opts.portalUrl);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(w.title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; padding: 16px; background: #f8fafc; color: #1A3A4A; }
    .card { max-width: 520px; margin: 3rem auto; background: #fff; padding: 2rem; border-radius: 12px; box-shadow: 0 4px 24px rgba(0,0,0,0.08); }
    h1 { margin: 0 0 1rem; font-size: 1.4rem; }
    p { color: #475569; line-height: 1.5; }
    a.btn { display: inline-block; margin: .5rem .5rem 0 0; background: #1A3A4A; color: #fff; padding: .6rem 1rem; border-radius: 8px; text-decoration: none; }
    a.alt { background: #fff; color: #1A3A4A; border: 1px solid #1A3A4A; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(w.title)}</h1>
    ${w.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("\n    ")}
    <a class="btn" id="confirm-google" href="${escapeHtml(safe(confirmUrl))}">Confirm</a>
    <a class="btn alt" id="other-google" href="${escapeHtml(safe(otherUrl))}">Use a different Google account</a>
    <p><a href="${escapeHtml(back)}">Back to ${escapeHtml(name)}</a></p>
  </div>
</body>
</html>`;
}

/** The whole page, every value escaped. */
export function callbackPage(reason, opts = {}) {
  const name = opts.name || BRAND.platformName;
  const w = callbackWords(reason, { ...opts, name });
  const back = backAddress(opts.returnUrl, opts.portalUrl);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(w.title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; padding: 16px; background: #f8fafc; color: #1A3A4A; }
    .card { max-width: 520px; margin: 3rem auto; background: #fff; padding: 2rem; border-radius: 12px; box-shadow: 0 4px 24px rgba(0,0,0,0.08); }
    h1 { margin: 0 0 1rem; font-size: 1.4rem; }
    p { color: #475569; line-height: 1.5; }
    a.btn { display: inline-block; margin-top: .5rem; background: #1A3A4A; color: #fff; padding: .6rem 1rem; border-radius: 8px; text-decoration: none; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(w.title)}</h1>
    ${w.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("\n    ")}
    <a class="btn" href="${escapeHtml(back)}">Back to ${escapeHtml(name)}</a>
  </div>
</body>
</html>`;
}
