// Every email goes through the outbox. dedupe prevents double sends. Delivery lives in src/email.js.
import { run, one, now } from './db.js';
export async function queueEmail(env, { to, kind = 'transactional', template, data = {}, dedupe, sendAfter = now() }) {
  if (kind === 'marketing' && await one(env, 'SELECT 1 FROM suppressions WHERE email=?', to)) return false;
  const r = await run(env, 'INSERT OR IGNORE INTO outbox(email,kind,template,dedupe,data,send_after) VALUES(?,?,?,?,?,?)', to, kind, template, dedupe || `${template}:${to}:${now()}`, JSON.stringify(data), sendAfter);
  return r.changes > 0;
}
