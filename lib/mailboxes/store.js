// lib/mailboxes/store.js - arion.business_mailbox (migration 130). The password
// is never written here (it is shown once and kept nowhere).

export function makeMailboxStore(getPool, sql) {
  return {
    async listForTenant(tenantId, { includeRemoved = false } = {}) {
      const pool = await getPool();
      const r = await pool.request().input('t', sql.UniqueIdentifier, tenantId).query(`
        SELECT business_mailbox_id, domain, local_part, address, display_name, provider, provider_order_id,
               provider_mailbox_id, status, status_detail, paid_by, storage_quota_mb, sends_per_day, stubbed,
               created_by, created_at, updated_at, removed_at
          FROM arion.business_mailbox
         WHERE tenant_id = @t ${includeRemoved ? '' : "AND status <> 'removed'"}
         ORDER BY created_at, business_mailbox_id`);
      return r.recordset;
    },
    async findLiveByAddress(address) {
      const pool = await getPool();
      const r = await pool.request().input('a', sql.NVarChar(320), address).query(`
        SELECT TOP 1 * FROM arion.business_mailbox WHERE address = @a AND status <> 'removed'`);
      return r.recordset[0] || null;
    },
    async get(tenantId, id) {
      const pool = await getPool();
      const r = await pool.request().input('t', sql.UniqueIdentifier, tenantId).input('id', sql.Int, id).query(`
        SELECT TOP 1 * FROM arion.business_mailbox WHERE tenant_id = @t AND business_mailbox_id = @id`);
      return r.recordset[0] || null;
    },
    async insert(m) {
      const pool = await getPool();
      const r = await pool.request()
        .input('t', sql.UniqueIdentifier, m.tenantId).input('domain', sql.NVarChar(253), m.domain)
        .input('lp', sql.NVarChar(50), m.localPart).input('a', sql.NVarChar(320), m.address)
        .input('dn', sql.NVarChar(200), m.displayName || null).input('p', sql.NVarChar(20), m.provider)
        .input('o', sql.NVarChar(60), m.providerOrderId || null).input('mb', sql.NVarChar(60), m.providerMailboxId || null)
        .input('s', sql.NVarChar(30), m.status).input('sd', sql.NVarChar(1000), m.statusDetail || null)
        .input('pb', sql.NVarChar(20), m.paidBy).input('q', sql.Int, m.storageQuotaMb || null)
        .input('spd', sql.Int, m.sendsPerDay || null).input('stub', sql.Bit, m.stubbed ? 1 : 0)
        .input('by', sql.NVarChar(320), m.createdBy || null)
        .query(`
          INSERT INTO arion.business_mailbox (tenant_id, domain, local_part, address, display_name, provider, provider_order_id,
                 provider_mailbox_id, status, status_detail, paid_by, storage_quota_mb, sends_per_day, stubbed, created_by)
          OUTPUT INSERTED.*
          VALUES (@t, @domain, @lp, @a, @dn, @p, @o, @mb, @s, @sd, @pb, @q, @spd, @stub, @by)`);
      return r.recordset[0];
    },
    async update(id, f) {
      const pool = await getPool();
      const sets = [];
      const rq = pool.request().input('id', sql.Int, id);
      const put = (col, name, type, v) => { sets.push(`${col} = @${name}`); rq.input(name, type, v); };
      if (f.status !== undefined) put('status', 's', sql.NVarChar(30), f.status);
      if (f.statusDetail !== undefined) put('status_detail', 'sd', sql.NVarChar(1000), f.statusDetail);
      if (f.providerOrderId !== undefined) put('provider_order_id', 'o', sql.NVarChar(60), f.providerOrderId);
      if (f.providerMailboxId !== undefined) put('provider_mailbox_id', 'mb', sql.NVarChar(60), f.providerMailboxId);
      if (f.storageQuotaMb !== undefined) put('storage_quota_mb', 'q', sql.Int, f.storageQuotaMb);
      if (f.sendsPerDay !== undefined) put('sends_per_day', 'spd', sql.Int, f.sendsPerDay);
      if (f.removedBy !== undefined) { put('removed_by', 'rb', sql.NVarChar(320), f.removedBy); sets.push('removed_at = SYSUTCDATETIME()'); }
      if (!sets.length) return null;
      const r = await rq.query(`UPDATE arion.business_mailbox SET ${sets.join(', ')}, updated_at = SYSUTCDATETIME()
                                 OUTPUT INSERTED.* WHERE business_mailbox_id = @id`);
      return r.recordset[0] || null;
    },
  };
}

export async function defaultMailboxStore() {
  const { default: sql } = await import('mssql');
  const { getServicesPool } = await import('../../db/servicesPool.js');
  return makeMailboxStore(getServicesPool, sql);
}
