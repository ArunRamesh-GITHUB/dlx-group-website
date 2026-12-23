// Config-driven A/B tests (settings config key `experiments`) and per-campaign overrides.
// Assignment comes from the daily visitor hash, so no new cookie; one experiment runs at a time.
import { one, now } from './db.js';
import { clientIp, sha256, cookies } from './http.js';

export const visitorId = async c => (await sha256([clientIp(c.req), c.req.headers.get('User-Agent'), now().slice(0, 10), c.env.APP_SECRET].join('|'))).slice(0, 16);

const text = v => typeof v === 'string' && !!v.trim() && v.length <= 200;
export const HERO_IMAGES = ['extension', 'roof', 'newbuild', 'conversion', 'site', 'street'];
const oneOf = (...values) => v => values.includes(v);
// The landing page's conversion tests. The first value of each is its default.
export const LANDING_TESTS = { primary: ['purchase', 'preview'], headline: ['inbox', 'before', 'weekly'], sticky: ['on', 'off'], proof: ['project', 'map'] };
export const EXPERIMENT_KEYS = {
  ...Object.fromEntries(Object.entries(LANDING_TESTS).map(([k, values]) => [k, oneOf(...values)])),
  cta: text, offer: text, newsletterPlacement: text,
  finder: v => v === 'guided' || v === 'single',
  samples: v => Number.isInteger(v) && v >= 1 && v <= 12,
  heroImage: v => HERO_IMAGES.includes(v)
};
const object = v => !!v && typeof v === 'object' && !Array.isArray(v);

// Why an experiments setting cannot be used, or null.
export function experimentsProblem(all) {
  if (!object(all)) return 'experiments must be a JSON object';
  let enabled = 0;
  for (const [key, e] of Object.entries(all)) {
    const at = 'experiments.' + key;
    if (!Object.hasOwn(EXPERIMENT_KEYS, key)) return 'unknown key ' + at;
    if (!object(e) || typeof e.enabled !== 'boolean' || !Array.isArray(e.variants)) return at + ' needs enabled (true or false) and a list of variants';
    const ids = new Set();
    for (const v of e.variants) {
      if (!object(v) || !/^[A-Za-z0-9_-]{1,30}$/.test(v.id || '') || ids.has(v.id)) return at + ' variants need unique ids (letters, numbers, - or _)';
      if (!(typeof v.weight === 'number' && v.weight > 0 && v.weight <= 1000)) return `${at}.${v.id} needs a weight from 1 to 1000`;
      if (!EXPERIMENT_KEYS[key](v.value)) return `${at}.${v.id} has a value that ${key} cannot use`;
      ids.add(v.id);
    }
    if (e.enabled && e.variants.length < 2) return at + ' needs at least two variants';
    if (e.enabled) enabled++;
  }
  return enabled > 1 ? 'only one experiment can be enabled at a time' : null;
}

async function choose(c) {
  const all = c.cfg?.experiments;
  if (!all || experimentsProblem(all)) return null;
  const [key, e] = Object.entries(all).find(([, x]) => x.enabled) || [];
  // Analytics objectors and crawlers always see the normal page.
  if (!key || cookies(c.req).dlx_optout || /bot|crawl|spider|preview|facebookexternalhit/i.test(c.req.headers.get('User-Agent') || '')) return null;
  const hash = parseInt((await sha256(key + '|' + await visitorId(c))).slice(0, 8), 16) / 2 ** 32;
  let at = hash * e.variants.reduce((t, v) => t + v.weight, 0);
  const v = e.variants.find(x => (at -= x.weight) < 0) || e.variants.at(-1);
  return { key, id: v.id, value: v.value };
}
// The running experiment and this visitor's variant, or null. Worked out once per request.
export const assignment = c => c.assigned ||= choose(c);

export async function experiment(c, key, fallback) {
  const a = await assignment(c);
  return a?.key === key ? { value: a.value, id: a.id } : { value: fallback, id: 'control' };
}

// -> {headline, featured, offer}|null for the current URL (?c=<campaign>). Any field may be null.
// featured is a project id: render it only through publicView for non-members.
export async function campaignFor(c) {
  const slug = c.url.searchParams.get('c') || '';
  if (!/^[a-z0-9-]{1,50}$/.test(slug)) return null;
  const row = await one(c.env, 'SELECT value FROM settings WHERE name=?', 'campaign:' + slug);
  if (!row) return null;
  const d = JSON.parse(row.value);
  return { headline: d.headline || null, featured: d.featured || null, offer: d.offer || null };
}
