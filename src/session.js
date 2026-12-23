import { one, run, now } from './db.js';
import { cookies, setCookie, sha256, token } from './http.js';

const DAYS = 30;
export async function currentUser(env, req) {
  const t = cookies(req).dlx_s; if (!t || !env.DB) return null;
  return one(env, 'SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>?', await sha256(t), now());
}
export const activeSubscription = (env, userId) => one(env, "SELECT * FROM subscriptions WHERE user_id=? AND (status IN ('active','trialing') OR (status='past_due' AND period_end>?)) ORDER BY period_end DESC LIMIT 1", userId, new Date(Date.now() - 7 * 864e5).toISOString());
export const isMember = async (env, user) => !!(user && await activeSubscription(env, user.id));
export const isAdmin = (env, user) => !!user && String(env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).includes(user.email.toLowerCase());

export async function findOrCreateUser(env, address) {
  await run(env, 'INSERT OR IGNORE INTO users(id,email,created) VALUES(?,?,?)', token(16), address, now());
  return one(env, 'SELECT * FROM users WHERE email=?', address);
}
// Returns the Set-Cookie value for a new session. Also rolls the "new since last visit" marker.
export async function startSession(env, userId) {
  const t = token();
  await run(env, 'INSERT INTO sessions(token_hash,user_id,created,expires) VALUES(?,?,?,?)', await sha256(t), userId, now(), new Date(Date.now() + DAYS * 864e5).toISOString());
  await run(env, 'UPDATE users SET prev_seen=last_seen,last_seen=? WHERE id=?', now(), userId);
  return setCookie(env, 'dlx_s', t, DAYS * 86400);
}
export async function endSession(env, req) {
  const t = cookies(req).dlx_s; if (t) await run(env, 'DELETE FROM sessions WHERE token_hash=?', await sha256(t));
  return setCookie(env, 'dlx_s', '', 0);
}
