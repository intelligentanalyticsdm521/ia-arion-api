import sql from 'mssql';
import { AzureCliCredential } from '@azure/identity';
const t = await new AzureCliCredential().getToken('https://database.windows.net/.default');
const pool = await new sql.ConnectionPool({ server: 'sql-iadm-prod-cus.database.windows.net', database: 'iadm_services', options: { encrypt: true }, authentication: { type: 'azure-active-directory-access-token', options: { token: t.token } } }).connect();
const r = await pool.request().query(`SELECT status, COUNT(*) n, MAX(updated_at) last FROM arion.content_plan_item WHERE updated_at >= DATEADD(minute,-10,SYSDATETIMEOFFSET()) OR status IN (N'drafting') GROUP BY status`);
console.log(JSON.stringify(r.recordset), 'now', new Date().toISOString());
const q = await pool.request().query(`SELECT COUNT(*) n FROM arion.content_plan_item WHERE updated_at >= DATEADD(minute,-3,SYSDATETIMEOFFSET())`);
console.log('updated last 3 min:', q.recordset[0].n);
await pool.close();
