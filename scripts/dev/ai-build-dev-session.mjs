// scripts/dev/ai-build-dev-session.mjs — DEV ONLY: a paid ARION signup to
// click "AI website in minutes" through, the way the Stripe webhook leaves one
// (routes/onboarding/webhook.js): a new website row (publish_mode static,
// provisioning_state awaiting_questionnaire) and its arion.signup_session.
// Refuses any database that is not local.
//
//   node scripts/dev/ai-build-dev-session.mjs [--tier pro|standard|lite|business] [--tenant <id>] [--email <email>]
//   -> prints the session id and the Portal address: http://localhost:5173/pricing/onboarding?session_id=<id>
import 'dotenv/config';
import crypto from 'node:crypto';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import { isLocalDatabase } from '../../lib/websiteBuilder/aiDevStub.js';

if (!isLocalDatabase(process.env)) { console.error('Refusing: the database in .env is not local.'); process.exit(2); }
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const tenantId = flag('tenant', 'a0000001-0000-0000-0000-000000000001');
const tier = flag('tier', 'pro');
const email = flag('email', 'owner@summitlawn.example');
const siteId = crypto.randomUUID();
const sessionId = `cs_test_aiweb_${crypto.randomBytes(6).toString('hex')}`;

const pool = await getServicesPool();
await pool.request()
  .input('siteId', sql.UniqueIdentifier, siteId).input('tid', sql.UniqueIdentifier, tenantId).input('tier', sql.NVarChar(20), tier)
  .query(`INSERT INTO arion.site (site_id, tenant_id, domain, domain_mode, arion_tier, provisioning_state, publish_mode, created_at)
          VALUES (@siteId, @tid, N'', N'byod', @tier, 'awaiting_questionnaire', N'static', SYSDATETIMEOFFSET())`);
await pool.request()
  .input('s', sql.NVarChar(200), sessionId).input('tid', sql.UniqueIdentifier, tenantId).input('sid', sql.UniqueIdentifier, siteId).input('email', sql.NVarChar(320), email)
  .query(`INSERT INTO arion.signup_session (stripe_session_id, tenant_id, site_id, email, created_at) VALUES (@s, @tid, @sid, @email, SYSDATETIMEOFFSET())`);
console.log(JSON.stringify({ sessionId, siteId, tenantId, tier, url: `http://localhost:5173/pricing/onboarding?session_id=${sessionId}` }, null, 2));
process.exit(0);
