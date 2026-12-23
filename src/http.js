import { one, run } from './db.js';

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https://tiles.openfreemap.org; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://checkout.stripe.com https://billing.stripe.com";
export const securityHeaders = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000'
};
export const send = (body, { status = 200, type = 'text/html; charset=utf-8', headers = {} } = {}) =>
  new Response(body, { status, headers: { 'Content-Type': type, 'Cache-Control': 'private, no-store', ...securityHeaders, ...headers } });
export const json = (data, opts = {}) => send(JSON.stringify(data), { type: 'application/json; charset=utf-8', ...opts });
export const redirect = (location, headers = {}, status = 303) => {
  const h = new Headers({ Location: location, 'Cache-Control': 'no-store', ...securityHeaders });
  for (const [k, v] of Object.entries(headers)) for (const x of [v].flat()) h.append(k, x);
  return new Response(null, { status, headers: h });
};
export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

export const cookies = req => Object.fromEntries((req.headers.get('Cookie') || '').split(';').map(c => c.trim().split('=')).filter(c => c.length > 1).map(([k, ...v]) => { try { return [k, decodeURIComponent(v.join('='))]; } catch { return [k, '']; } }));
export const setCookie = (env, name, value, maxAge) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${String(env.SITE_URL || '').startsWith('http://') ? '' : '; Secure'}`;

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
export const hmac = async (secret, s) => hex(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), new TextEncoder().encode(s)));
export const token = (bytes = 32) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
export const email = s => { const e = String(s || '').trim().toLowerCase(); return /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/.test(e) && e.length <= 200 ? e : null; };

export async function form(req) {
  if (Number(req.headers.get('Content-Length') || 0) > 20000) throw new HttpError(413, 'Request too large');
  try { return Object.fromEntries(await req.formData()); } catch { throw new HttpError(400, 'Invalid form'); }
}
export const clientIp = req => req.headers.get('CF-Connecting-IP') || '0.0.0.0';

// Fixed-window limiter. Keys are hashed so raw IPs are never stored.
export async function rateLimit(env, req, name, max, seconds) {
  const t = Math.floor(Date.now() / 1000), key = name + ':' + (await sha256(clientIp(req) + (env.APP_SECRET || ''))).slice(0, 24);
  await run(env, 'INSERT INTO rate_limits(key,count,reset) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN reset<? THEN 1 ELSE count+1 END, reset=CASE WHEN reset<? THEN excluded.reset ELSE reset END', key, t + seconds, t, t);
  if ((await one(env, 'SELECT count FROM rate_limits WHERE key=?', key)).count > max) throw new HttpError(429, 'Too many requests. Please wait a few minutes and try again.');
}
