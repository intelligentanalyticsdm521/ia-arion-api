// test/helpers/hermetic-env.mjs — import this FIRST in any test file that must not reach a
// real resource. A worktree that holds the dev `.env` (loaded by db/platformPool.js and
// index.js via dotenv) with the dev SQL container up would otherwise let a test open a real
// SQL pool or call api.stripe.com with the dev key instead of using its fake, and a dev
// ENTITLEMENT_SYNC_MODE or ARION_DEMO_DATA changes what the code under test decides.
//
// Every SQL, Stripe and platform-token setting, and every key the worktree `.env` defines,
// is set to "" (not deleted): dotenv never overrides a key that already exists in
// process.env, so a later `.env` load cannot put the dev value back. Product code treats a
// blank value as "not configured". A test that needs a value sets it itself, after this import.
// ES modules run imports in order, so `import "./helpers/hermetic-env.mjs";` as the first
// import runs before any module that reads process.env at load time.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SECRET = /(^|_)SQL_|^STRIPE_|_STRIPE_|^DEV_STRIPE|^PLATFORM_INTERNAL_TOKEN$|^PLATFORM_API_URL$|INTERNAL_SERVICE_TOKEN$/;
for (const k of Object.keys(process.env)) if (SECRET.test(k)) process.env[k] = "";
try {
  const raw = readFileSync(fileURLToPath(new URL("../../.env", import.meta.url)), "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (m) process.env[m[1]] = "";
  }
} catch { /* no .env: nothing to blank */ }
