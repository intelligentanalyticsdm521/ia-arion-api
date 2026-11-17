// lib/coldSenderStub.js — the dev stand-in for IA's Hostinger account, for the
// cold sender (17 Nov 2026; scope SCOPE_COLD_SENDER_DO_IT_IN_THE_PORTAL section
// 11: "the fake-Hostinger seam put behind lib/hostingerStub.js so DEV can reach
// each state"). Before this, DEV could not press "OK, set up": lib/coldSender.js
// only ever spoke to the real Hostinger.
//
// It is used ONLY when lib/hostingerStub.js hostingerStubActive(env) says so
// (ARION_HOSTINGER_DEV_STUB on, NODE_ENV not production, a local database: all
// presence checks). Nothing is ever bought, written or sent: every answer comes
// from memory and says stubbed: true. A restart forgets it; the rows in the
// dev database stay, and the stand-in rebuilds what it needs from the calls.
//
// What a person does in hPanel on production is a KNOB here, set through
// POST /internal/cold-sender/dev-stub (dev only, the internal token):
//   { domain, registered?: boolean, dnsFails?: boolean, mailOrder?: 'none'|'pending'|'active',
//     refuse?: 'local-part'|null, existing?: 'local-part'|null, confirm?: 'all'|'none' }
// Defaults: registered at once, DNS writes, no mail order (the real state after
// a purchase: email has to be turned on by a person), nothing refused.
//
// Names with "taken" in them are not available, as lib/hostingerStub.js.

const state = new Map(); // domain -> knobs + made things
let seq = 0;

function of(domain) {
  const d = String(domain || '').toLowerCase();
  if (!state.has(d)) state.set(d, { registered: true, dnsFails: false, mailOrder: 'none', refuse: null, existing: null, mailboxes: [], forwarders: [], resent: 0 });
  return state.get(d);
}
const orderId = (domain) => `stub-mail-${String(domain).toLowerCase()}`;
const domainOfOrder = (id) => String(id || '').replace(/^stub-mail-/, '');

/** Set the stand-in's knobs for one domain (what a person would do in hPanel). */
export function setColdStub(domain, knobs = {}) {
  const s = of(domain);
  for (const k of ['registered', 'dnsFails']) if (typeof knobs[k] === 'boolean') s[k] = knobs[k];
  if (['none', 'pending', 'active'].includes(knobs.mailOrder)) s.mailOrder = knobs.mailOrder;
  if ('refuse' in knobs) s.refuse = knobs.refuse ? String(knobs.refuse).toLowerCase() : null;
  if ('existing' in knobs) {
    s.existing = knobs.existing ? String(knobs.existing).toLowerCase() : null;
    const address = s.existing ? `${s.existing}@${String(domain).toLowerCase()}` : null;
    if (address && !s.mailboxes.some((m) => m.address === address)) s.mailboxes.push({ id: `stub-cmb-${++seq}`, address, status: 'active', adoptable: true });
  }
  if (knobs.confirm === 'all') s.forwarders.forEach((f) => { f.is_confirmed = true; });
  if (knobs.confirm === 'none') s.forwarders.forEach((f) => { f.is_confirmed = false; });
  return readColdStub(domain);
}

export function readColdStub(domain) {
  const s = of(domain);
  return { domain: String(domain).toLowerCase(), registered: s.registered, dnsFails: s.dnsFails, mailOrder: s.mailOrder, refuse: s.refuse, mailboxes: s.mailboxes.map((m) => m.address), forwarders: s.forwarders.map((f) => ({ ...f })), resent: s.resent };
}

export function resetColdStub() { state.clear(); seq = 0; }

/** The fake Hostinger client lib/coldSender.js takes as deps.hostinger. */
export const coldSenderStub = {
  stubbed: true,
  async checkDomainAvailability(label, tlds) {
    return tlds.map((t) => ({ domain: `${label}.${t}`, is_available: !/taken/i.test(label), is_alternative: false }));
  },
  async getCatalog({ name } = {}) {
    const tld = String(name || '').replace(/[^a-z]/gi, '').toLowerCase();
    const cents = { com: 1599, net: 1799 }[tld];
    return cents ? [{ id: `hostingercom-domain-${tld}`, prices: [{ id: `hostingercom-domain-${tld}-usd-1y`, period: 1, period_unit: 'year', first_period_price: cents - 300, price: cents }] }] : [];
  },
  async listWhoisProfiles() { return [{ id: 900001, tld: 'com', entity_type: 'organization' }]; },
  async purchaseDomain({ domain }) {
    const s = of(domain);
    return { ok: true, stubbed: true, data: { id: `stub-order-${String(domain).toLowerCase()}`, status: s.registered ? 'completed' : 'pending' } };
  },
  async getDomainInfo(domain) { return { status: of(domain).registered ? 'active' : 'pending_setup', stubbed: true }; },
  async enablePrivacyProtection() { return { ok: true, stubbed: true }; },
  async enableDomainLock() { return { ok: true, stubbed: true }; },
  async createDnsRecords(domain) {
    return of(domain).dnsFails ? { ok: false, stubbed: true, error: 'the stand-in was told to refuse the records' } : { ok: true, stubbed: true };
  },
  async createDomainForwarding() { return { ok: true, stubbed: true }; },
  async listMailOrders({ domain } = {}) {
    if (!domain) return [];
    const s = of(domain);
    if (s.mailOrder === 'none') return [];
    return [{ id: orderId(domain), status: s.mailOrder === 'active' ? 'active' : 'pending_setup', domain: { name: String(domain).toLowerCase() }, plan: { name: 'hostinger_free' }, expires_at: '2028-08-23T00:00:00Z' }];
  },
  async listMailboxes(id) { return of(domainOfOrder(id)).mailboxes.map((m) => ({ id: m.id, address: m.address, status: m.status })); },
  async createMailbox({ orderId: id, localPart }) {
    const domain = domainOfOrder(id);
    const s = of(domain);
    const local = String(localPart).toLowerCase();
    const address = `${local}@${domain}`;
    if (s.refuse && s.refuse === local) return { ok: false, stubbed: true, error: 'the stand-in was told to refuse this mailbox' };
    if (s.mailboxes.some((m) => m.address === address)) return { ok: false, stubbed: true, status: 409, error: 'mailbox already exists' };
    const mailbox = { id: `stub-cmb-${++seq}`, address, status: 'active' };
    s.mailboxes.push(mailbox);
    return { ok: true, stubbed: true, data: { id: mailbox.id, address } };
  },
  async changeMailboxPassword(mailboxId) {
    for (const s of state.values()) if (s.mailboxes.some((m) => m.id === mailboxId)) return { ok: true, stubbed: true };
    return { ok: false, stubbed: true, error: 'no such mailbox' };
  },
  async createForwarder({ mailboxId, destination }) {
    for (const s of state.values()) {
      const m = s.mailboxes.find((x) => x.id === mailboxId);
      if (!m) continue;
      const f = { id: `stub-fw-${++seq}`, mailbox: { id: m.id, address: m.address }, destination: String(destination).toLowerCase(), is_confirmed: false, is_active: false };
      s.forwarders.push(f);
      return { ok: true, stubbed: true, data: { id: f.id } };
    }
    return { ok: false, stubbed: true, error: 'no such mailbox' };
  },
  async listForwarders(id) { return of(domainOfOrder(id)).forwarders.map((f) => ({ ...f })); },
  async resendForwarderConfirmation(forwarderId) {
    for (const s of state.values()) if (s.forwarders.some((f) => f.id === forwarderId)) { s.resent += 1; return { ok: true, stubbed: true }; }
    return { ok: false, stubbed: true, error: 'no such forwarder' };
  },
};

export default { coldSenderStub, setColdStub, readColdStub, resetColdStub };
