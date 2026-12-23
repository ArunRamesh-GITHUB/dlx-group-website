// HMAC-signed email links. Changing APP_SECRET invalidates old links.
import { hmac, safeEqual, HttpError } from '../http.js';

const sign = (env, parts) => {
  if (!env.APP_SECRET) throw new HttpError(503, 'Email links are not configured.');
  return hmac(env.APP_SECRET, JSON.stringify(parts));
};
const site = env => env.SITE_URL || '';
export async function signedLink(env, path, purpose, address, extra = {}) {
  const q = { e: address, ...extra };
  return site(env) + path + '?' + new URLSearchParams({ ...q, s: await sign(env, [purpose, ...Object.entries(q).flat().map(String)]) });
}
// Returns the signed parameters, or null if the signature does not match. keys: the extra names, in signing order.
export async function verifyLink(env, url, purpose, keys = []) {
  const q = Object.fromEntries(['e', ...keys].map(k => [k, url.searchParams.get(k) ?? '']));
  return q.e && safeEqual(url.searchParams.get('s') || '', await sign(env, [purpose, ...Object.entries(q).flat()])) ? q : null;
}
export const unsubscribeLink = (env, address) => signedLink(env, '/unsubscribe', 'unsubscribe', address);
export const preferencesLink = (env, address) => signedLink(env, '/preferences', 'preferences', address);
