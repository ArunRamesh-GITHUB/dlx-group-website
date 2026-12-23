// What gets queued and when. Settings live in settings 'email' (separate from 'config', which has fixed keys).
import { all, one, run, now } from '../db.js';
import { queueEmail } from '../queue.js';
import { search, geocode } from '../data.js';
import { config } from '../config.js';
import { isMember } from '../session.js';
import { LOCATIONS, AUDIENCES } from '../taxonomy.js';

// Offsets are days after confirmation. Caps keep within the provider's free tier (100 a day, 3,000 a month).
export const EMAIL_DEFAULTS = { offsets: { sample: 0, day2: 2, day4: 4, day7: 7, day10: 10, day14: 14 }, dailyCap: 95, monthlyCap: 2900, transactionalReserve: 20 };
export async function emailSettings(env) {
  const row = await one(env, "SELECT value FROM settings WHERE name='email'"), over = row ? JSON.parse(row.value) : {};
  return { ...EMAIL_DEFAULTS, ...over, offsets: { ...EMAIL_DEFAULTS.offsets, ...over.offsets } };
}
const later = (at, days) => new Date(at.getTime() + days * 864e5).toISOString();

export async function startSequence(env, address, at = new Date()) {
  const { offsets } = await emailSettings(env);
  for (const [name, days] of Object.entries(offsets)) await queueEmail(env, { to: address, kind: 'marketing', template: name, dedupe: `seq:${name}:${address}`, sendAfter: later(at, days) });
}

export const isoWeek = at => {
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  return `${d.getUTCFullYear()}-W${String(Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7)).padStart(2, '0')}`;
};

// Saved searches hold the member area's context: {area, outcode, trade: audience slug, radius}.
export function searchFilters(query) {
  let q; try { q = JSON.parse(query) || {}; } catch { q = Object.fromEntries(new URLSearchParams(query)); }
  return { area: LOCATIONS[q.area] ? q.area : undefined, trades: AUDIENCES[q.trade]?.trades || [], radius: q.radius, outcode: q.outcode };
}

// The D1 free plan allows 50 queries per request, so each run takes a small batch and remembers where it stopped.
async function rotate(env, name, sql, size) {
  const key = 'cursor_' + name, from = Number((await one(env, 'SELECT value FROM settings WHERE name=?', key))?.value) || 0;
  const rows = await all(env, sql + ' AND id>? ORDER BY id LIMIT ?', from, size);
  const next = rows.length < size ? 0 : rows.at(-1).id;
  if (next !== from) await run(env, 'INSERT OR REPLACE INTO settings(name,value) VALUES(?,?)', key, String(next));
  return rows;
}

export async function scheduleDue(env, at = new Date()) {
  const result = { weekly: 0, alerts: 0, coverage: 0 }, week = isoWeek(at), today = at.toISOString().slice(0, 10);
  for (const s of await all(env, "SELECT email FROM subscribers WHERE status='confirmed' AND confirmed_at<=? AND NOT EXISTS(SELECT 1 FROM outbox o WHERE o.dedupe='weekly:'||?||':'||lower(subscribers.email)) LIMIT 5", later(at, -7), week))
    if (await queueEmail(env, { to: s.email, kind: 'marketing', template: 'weekly', dedupe: `weekly:${week}:${s.email.toLowerCase()}`, sendAfter: at.toISOString() })) result.weekly++;

  for (const s of await rotate(env, 'alerts', 'SELECT * FROM saved_searches WHERE alert=1', 3)) {
    const user = await one(env, 'SELECT id,email FROM users WHERE id=?', s.user_id), dedupe = `alert:${s.id}:${today}`;
    if (!await isMember(env, user) || await one(env, 'SELECT 1 FROM outbox WHERE dedupe=?', dedupe)) continue;
    const { outcode, ...filters } = searchFilters(s.query);
    // A district we cannot locate right now must not widen to the whole region.
    if (outcode) {
      filters.point = await geocode(env, outcode);
      if (!filters.point) continue;
      filters.area = undefined;
    }
    const since = s.last_alert || s.created;
    const ids = (await search(env, filters)).all.filter(p => p.first_published > since).map(p => p.id).slice(0, 10);
    if (!ids.length) continue;
    if (await queueEmail(env, { to: user.email, template: 'alert', data: { userId: user.id, name: s.name, ids }, dedupe, sendAfter: at.toISOString() })) {
      await run(env, 'UPDATE saved_searches SET last_alert=? WHERE id=?', now(), s.id); result.alerts++;
    }
  }

  const { minCurrentForSale } = await config(env);
  for (const r of await rotate(env, 'coverage', "SELECT * FROM requests WHERE kind='coverage' AND status='open'", 2)) {
    let d; try { d = JSON.parse(r.body); } catch { continue; }
    if (!d.consent || !LOCATIONS[d.area]) continue;
    const found = await search(env, { area: d.area, trades: AUDIENCES[d.trade]?.trades || [], limit: 1 });
    if (found.total < minCurrentForSale) continue;
    if (await queueEmail(env, { to: r.email, kind: 'marketing', template: 'new-coverage', data: { area: d.area, trade: d.trade }, dedupe: `coverage:${r.id}`, sendAfter: at.toISOString() })) result.coverage++;
    await run(env, "UPDATE requests SET status='notified' WHERE id=?", r.id);
  }
  return result;
}
