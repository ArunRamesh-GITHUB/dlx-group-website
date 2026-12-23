// Search and the free/member boundary. Project rows leave the server only through publicView or memberView.
import { all, one, run, now } from './db.js';
import { LOCATIONS } from './taxonomy.js';
import { score } from './present.js';
export { score };

const PUBLIC = ['id', 'authority', 'location_label', 'status', 'kind', 'type_label', 'units', 'current', 'sensitive', 'evidence_date', 'verified_at', 'attribution', 'licence', 'licence_url', 'source'];
// Free visitors see the street, never the house number.
const HOUSE = /\b(?:(?:flats?|units?|nos?\.?)\s*)?\d+[a-z]?(?:\s*(?:-|&|and|to|\/|,)\s*\d+[a-z]?)*,?\s+(?=(?:[a-z'’]+\s+){0,4}(?:road|street|lane|avenue|drive|close|way|crescent|court|gardens|place|grove|terrace|walk|rise|hill|view|square|mews|boulevard|parade)\b)/gi;
export const noHouseNumber = s => String(s || '').replace(HOUSE, '').trim();

export function publicView(p) {
  const v = Object.fromEntries(PUBLIC.map(k => [k, p[k]]));
  v.title = noHouseNumber(p.title); v.summary = p.public_summary;
  v.location_label = noHouseNumber(p.location_label);
  v.month = (p.decided || p.submitted || '').slice(0, 7);
  if (!p.sensitive && p.lat != null) { v.lat = Math.round(p.lat * 100) / 100; v.lon = Math.round(p.lon * 100) / 100; }
  return v;
}
export const memberView = p => { const { content_hash, ext_id, public_summary, ...v } = p; return v; };

export function milesBetween(a, b, c, d) {
  const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 7917.5 * Math.asin(Math.sqrt(x));
}

// Postcode, outcode or place name to a point, via postcodes.io (OS/ONS open data). Full postcodes are reduced to the outcode.
export const outcodeOf = q => { const s = String(q || '').toUpperCase().replace(/\s+/g, ''); const m = /^([A-Z]{1,2}\d[A-Z\d]?)(\d[A-Z]{2})?$/.exec(s); return m ? m[1] : null; };
export async function geocode(env, q) {
  const text = String(q || '').trim().slice(0, 60); if (!text) return null;
  const out = outcodeOf(text), key = (out || text).toLowerCase();
  const hit = await one(env, 'SELECT label,lat,lon FROM geo WHERE q=?', key); if (hit) return hit;
  const get = env.fetch || fetch;
  let found = null;
  try {
    if (out) { const r = await get('https://api.postcodes.io/outcodes/' + out); if (r.ok) { const d = (await r.json()).result; found = { label: out, lat: d.latitude, lon: d.longitude }; } }
    else {
      const r = await get('https://api.postcodes.io/places?limit=10&q=' + encodeURIComponent(text));
      if (r.ok) { const list = (await r.json()).result || []; const d = list.find(x => /East Midlands/.test(x.region || '')) || null; if (d) found = { label: d.name_1, lat: d.latitude, lon: d.longitude }; }
    }
  } catch { return null; }
  if (found && found.lat != null) { await run(env, 'INSERT OR REPLACE INTO geo(q,label,lat,lon,at) VALUES(?,?,?,?,?)', key, found.label, found.lat, found.lon, now()); return found; }
  return null;
}

// One site, several applications. Grouped only when the full address matches and the positions agree,
// or (with no position) both carry the same full postcode. Anything less certain stays separate.
const POSTCODE = /\b[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}\b/;
const addressKey = p => String(p.address || '').toLowerCase().replace(new RegExp(POSTCODE, 'g'), '').replace(/\bnottingham(?: city)?\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
export function sameSite(a, b) {
  const key = addressKey(a);
  if (!key || a.authority !== b.authority || key !== addressKey(b)) return false;
  const [x, y] = [a, b].map(p => POSTCODE.exec(String(p.address).toLowerCase())?.[0].replace(/\s/g, ''));
  if (x && y && x !== y) return false;
  if (a.lat != null && b.lat != null) return Math.abs(a.lat - b.lat) < 0.0006 && Math.abs(a.lon - b.lon) < 0.001;
  return !!x && x === y;
}
// Keeps the first (best ranked) record of each site. It takes the newest first_published so alerts still notice a new filing.
function uniqueSites(rows) {
  const seen = new Map(), out = [];
  for (const p of rows) {
    const key = p.authority + '|' + addressKey(p), at = (seen.get(key) || []).find(i => sameSite(out[i], p));
    if (at == null) { seen.set(key, [...(seen.get(key) || []), out.length]); out.push(p); continue; }
    const rep = out[at];
    out[at] = { ...rep, also: (rep.also || 0) + 1, first_published: p.first_published > rep.first_published ? p.first_published : rep.first_published };
  }
  return out;
}
// Other published applications for the same site.
export async function siteRecords(env, p) {
  const rows = await all(env, "SELECT * FROM projects WHERE authority=? AND id<>? AND state='published' AND commercial_reuse=1 AND address IS NOT NULL AND (? IS NULL OR lat IS NULL OR lat BETWEEN ?-0.001 AND ?+0.001) ORDER BY COALESCE(decided,submitted,evidence_date) DESC LIMIT 2000", p.authority, p.id, p.lat, p.lat, p.lat);
  return rows.filter(r => sameSite(p, r)).slice(0, 10);
}

// Filters: area (LOCATIONS slug), point {lat,lon,label}, radius (miles), trades[], status, kind, since (YYYY-MM-DD),
// q (member keyword), older (include non-current), minor (include trees/signs), sort (best|recent|nearest), limit, offset.
// Results are one row per site.
export async function search(env, f = {}) {
  const where = ["p.state='published'", 'p.commercial_reuse=1'], args = [];
  if (!f.older) where.push('p.current=1');
  if (!f.minor && f.kind !== 'minor') where.push("p.kind<>'minor'");
  const loc = LOCATIONS[f.area];
  if (loc) { where.push(`p.authority IN (${loc.authorities.map(() => '?')})`); args.push(...loc.authorities); }
  if (f.trades?.length) { where.push(`EXISTS(SELECT 1 FROM project_trades t WHERE t.project_id=p.id AND t.trade IN (${f.trades.map(() => '?')}))`); args.push(...f.trades); }
  if (f.status) { where.push('p.status=?'); args.push(f.status); }
  if (f.kind) { where.push('p.kind=?'); args.push(f.kind); }
  if (f.since) { where.push("COALESCE(p.decided,p.submitted,'')>=?"); args.push(f.since); }
  if (f.q) { where.push('(p.title LIKE ? OR p.summary LIKE ? OR p.address LIKE ? OR p.ref LIKE ?)'); args.push(...Array(4).fill('%' + String(f.q).slice(0, 60) + '%')); }
  const radius = Math.min(Math.max(Number(f.radius) || 15, 1), 60);
  if (f.point) {
    const dLat = radius / 69, dLon = radius / (69 * Math.cos(f.point.lat * Math.PI / 180));
    where.push('p.lat BETWEEN ? AND ? AND p.lon BETWEEN ? AND ?'); args.push(f.point.lat - dLat, f.point.lat + dLat, f.point.lon - dLon, f.point.lon + dLon);
  }
  let rows = await all(env, `SELECT p.* FROM projects p WHERE ${where.join(' AND ')} ORDER BY p.featured DESC, COALESCE(p.decided,p.submitted,p.evidence_date) DESC, p.id LIMIT 3000`, ...args);
  if (f.point) rows = rows.map(p => ({ ...p, miles: milesBetween(f.point.lat, f.point.lon, p.lat, p.lon) })).filter(p => p.miles <= radius);
  if (f.sort === 'nearest' && f.point) rows.sort((a, b) => a.miles - b.miles);
  else if (f.sort !== 'recent') {
    // Best first: featured, then commercial usefulness in broad bands, then newest (the SQL order, kept by a stable sort).
    const band = new Map(rows.map(p => [p, Math.round(score(p) / 20)]));
    rows.sort((a, b) => (b.featured || 0) - (a.featured || 0) || band.get(b) - band.get(a));
  }
  rows = uniqueSites(rows);
  const stages = {}; for (const p of rows) stages[p.status] = (stages[p.status] || 0) + 1;
  const offset = Math.max(Number(f.offset) || 0, 0), limit = Math.min(Number(f.limit) || 20, 100);
  const updated = rows.reduce((m, p) => (p.verified_at || '') > m ? p.verified_at : m, '');
  return { total: rows.length, stages, updated: updated.slice(0, 10), rows: rows.slice(offset, offset + limit), all: rows };
}
export const project = (env, id) => one(env, "SELECT * FROM projects WHERE id=? AND commercial_reuse=1 AND state IN ('published','archived')", id);
export const tradesOf = (env, id) => all(env, 'SELECT trade,basis FROM project_trades WHERE project_id=? ORDER BY basis DESC,trade', id);
