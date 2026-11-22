import sql from 'mssql';
import { AzureCliCredential } from '@azure/identity';
const t = await new AzureCliCredential().getToken('https://database.windows.net/.default');
const pool = await new sql.ConnectionPool({ server: 'sql-iadm-prod-cus.database.windows.net', database: 'iadm_services', options: { encrypt: true }, authentication: { type: 'azure-active-directory-access-token', options: { token: t.token } } }).connect();
for (let i = 0; i < 40; i++) {
  const r = await pool.request().query(`SELECT (SELECT COUNT(*) FROM arion.content_plan_item WHERE updated_at >= DATEADD(minute,-3,SYSDATETIMEOFFSET())) recent, (SELECT COUNT(*) FROM arion.content_plan_item WHERE status = N'drafting') drafting`);
  const { recent, drafting } = r.recordset[0];
  console.log(new Date().toISOString(), { recent, drafting });
  if (!recent && !drafting) { console.log('QUIET'); break; }
  await new Promise((s) => setTimeout(s, 30000));
}
await pool.close();
