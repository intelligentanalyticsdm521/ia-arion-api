// lib/roles/chatAction.js - the owner's yes from Ask ARGUS, checked here too.
//
// LUMEN's chat (services/argus/chatWork.js) offers ONE proposed action on a
// draft a role wrote for the chat, and its id is signed: HMAC-SHA256 with
// "argus-chat-work:" + PLATFORM_INTERNAL_TOKEN over a claim naming the
// business (t), the role (r), the chat's run (run), the kind of work (w) and
// when it lapses (exp). When the owner presses the product's door in the chat,
// LUMEN sends run-role config.chat_yes with that id (action_id) and the
// signed-in person (person). run-role acts on the yes only when the id is
// signed with the same secret and names this business, this role and this
// run, and when the person is named: the yes is the owner's approval, and an
// approval always says who gave it.
import crypto from 'node:crypto';
import { platformInternalToken } from '../platformEnv.js';

const PREFIX = 'wa1';
const RUN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The secret LUMEN signs the chat's actions with, or null when the token is not set. */
export function chatActionSecret(env = process.env) {
  const token = platformInternalToken(env);
  return token ? `argus-chat-work:${token}` : null;
}

/**
 * The claim a chat action id carries, or null when it is not signed with our
 * secret, names another business, role or run, or has lapsed. PURE.
 * @param {string|null} secret
 * @param {string} id
 * @param {{ tenantId: string, roleKeys: string[], runId: string }} want
 */
export function readChatAction(secret, id, { tenantId, roleKeys, runId }, now = Date.now()) {
  if (!secret || typeof id !== 'string') return null;
  const parts = id.split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return null;
  const want = Buffer.from(crypto.createHmac('sha256', secret).update(parts[1]).digest('base64url'));
  const got = Buffer.from(parts[2]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  let claim = null;
  try { claim = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { return null; }
  if (!claim || claim.t !== String(tenantId).toLowerCase()) return null;
  if (!Array.isArray(roleKeys) || !roleKeys.includes(claim.r)) return null;
  if (!RUN_RE.test(String(claim.run || '')) || String(claim.run).toLowerCase() !== String(runId).toLowerCase()) return null;
  if (!Number.isFinite(claim.exp) || claim.exp < now) return null;
  return claim;
}

/** The person a chat yes names ({ user_id, email, name } in the body), or null. PURE. */
export function personOf(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const clip = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
  const person = { userId: clip(raw.user_id ?? raw.userId, 200), email: clip(raw.email, 320), name: clip(raw.name, 200) };
  return person.userId || person.email || person.name ? person : null;
}

/** "Dana Ruiz in Ask ARGUS": who approved, for the product's own audit words. PURE. */
export function approvedByWords(person) {
  const who = person?.name || person?.email || person?.userId;
  return who ? `${who} in Ask ARGUS` : null;
}

export default { chatActionSecret, readChatAction, personOf, approvedByWords };
