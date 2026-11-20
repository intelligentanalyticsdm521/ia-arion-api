import sql from 'mssql';
import { AzureCliCredential } from '@azure/identity';
const t = await new AzureCliCredential().getToken('https://database.windows.net/.default');
const pool = await new sql.ConnectionPool({ server: 'sql-iadm-prod-cus.database.windows.net', database: 'iadm_services', options: { encrypt: true }, authentication: { type: 'azure-active-directory-access-token', options: { token: t.token } } }).connect();
const r = await pool.request().query(`SELECT CONVERT(varchar(7), period_month,126) ym, metric_key, ISNULL(dimension_value,'(total)') dv, value, CONVERT(varchar(19),captured_at,126) cap FROM arion.metric_monthly WHERE site_id='64C43F2F-B4FE-40C2-B023-0F06F7D275FA' AND period_month >= '2026-08-01' AND metric_key IN ('ga_sessions','ga_device_sessions','ga_all_sessions') ORDER BY period_month, metric_key, dimension_value`);
for (const x of r.recordset) console.log(x.ym, x.metric_key, x.dv, Number(x.value), x.cap);
await pool.close();
