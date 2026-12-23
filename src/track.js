// Cookieless first-party analytics: the visitor id is a daily-rotating hash, never stored as IP or user agent.
import { run, now } from './db.js';
import { clientIp, sha256, cookies } from './http.js';

const clean = v => v == null ? null : String(v).replace(/[^\w .:\/-]/g, '').slice(0, 60);
export function attribution(c) {
  const q = c.url.searchParams, saved = (cookies(c.req).dlx_c || '').split('|');
  return { source: clean(q.get('utm_source') || saved[0]) || null, medium: clean(q.get('utm_medium') || saved[1]) || null, campaign: clean(q.get('utm_campaign') || saved[2]) || null };
}
export async function track(c, name, { trade, area, value, meta } = {}) {
  if (cookies(c.req).dlx_optout) return; // analytics objection, set from /cookies
  if (/bot|crawl|spider|preview|facebookexternalhit/i.test(c.req.headers.get('User-Agent') || '')) return;
  const a = attribution(c), visitor = (await sha256([clientIp(c.req), c.req.headers.get('User-Agent'), now().slice(0, 10), c.env.APP_SECRET].join('|'))).slice(0, 16);
  await run(c.env, 'INSERT INTO events(at,name,visitor,path,source,medium,campaign,trade,area,value,meta) VALUES(?,?,?,?,?,?,?,?,?,?,?)', now(), name, visitor, c.url.pathname, a.source, a.medium, a.campaign, clean(trade), clean(area), value ?? null, meta ? JSON.stringify(meta) : null);
}
