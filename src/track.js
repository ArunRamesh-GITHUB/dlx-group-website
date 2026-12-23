// Cookieless first-party analytics: the visitor id is a daily-rotating hash, never stored as IP or user agent.
import { run, now } from './db.js';
import { cookies } from './http.js';
import { visitorId, assignment } from './experiments.js';

const clean = v => v == null ? null : String(v).replace(/[^\w .:\/-]/g, '').slice(0, 60);
export function attribution(c) {
  const q = c.url.searchParams, saved = (cookies(c.req).dlx_c || '').split('|');
  return { source: clean(q.get('utm_source') || saved[0]) || null, medium: clean(q.get('utm_medium') || saved[1]) || null, campaign: clean(q.get('utm_campaign') || saved[2]) || null };
}
export async function track(c, name, { trade, area, value, meta } = {}) {
  if (cookies(c.req).dlx_optout) return; // analytics objection, set from /cookies
  if (/bot|crawl|spider|preview|facebookexternalhit/i.test(c.req.headers.get('User-Agent') || '')) return;
  const a = attribution(c), visitor = await visitorId(c);
  // Every event from a visitor in the running experiment carries its variant, so conversion can be split.
  const exp = await assignment(c);
  if (exp) meta = { ...meta, exp: exp.key, v: exp.id };
  await run(c.env, 'INSERT INTO events(at,name,visitor,path,source,medium,campaign,trade,area,value,meta) VALUES(?,?,?,?,?,?,?,?,?,?,?)', now(), name, visitor, c.url.pathname, a.source, a.medium, a.campaign, clean(trade), clean(area), value ?? null, meta ? JSON.stringify(meta) : null);
}
