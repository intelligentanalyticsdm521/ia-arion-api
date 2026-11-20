import sql from 'mssql';
import { AzureCliCredential } from '@azure/identity';
const t = await new AzureCliCredential().getToken('https://database.windows.net/.default');
const pool = await new sql.ConnectionPool({ server: 'sql-iadm-prod-cus.database.windows.net', database: 'iadm_services', options: { encrypt: true }, authentication: { type: 'azure-active-directory-access-token', options: { token: t.token } } }).connect();
const r = await pool.request().query(`SELECT s.site_id, s.tenant_id, s.domain, s.publish_mode, s.tracking_json FROM arion.site s WHERE s.tenant_id IN ('71662CBC-B28F-4A4C-860B-497285BFA468','4715C5DA-1588-4A7A-8751-A55537951AB4')`);
console.log(JSON.stringify(r.recordset, null, 1));
const q = await pool.request().query(`SELECT site_id, env, target_kind, public_url FROM arion.site_publish_target WHERE site_id IN (SELECT site_id FROM arion.site WHERE tenant_id IN ('71662CBC-B28F-4A4C-860B-497285BFA468','4715C5DA-1588-4A7A-8751-A55537951AB4'))`).catch(e=>({recordset:[e.message]}));
console.log(JSON.stringify(q.recordset));
await pool.close();
