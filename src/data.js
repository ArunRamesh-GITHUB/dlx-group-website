// Search and the free/member boundary. Project rows leave the server only through publicView or memberView.
import { all, one, run, now } from './db.js';
import { LOCATIONS } from './taxonomy.js';

const PUBLIC = ['id', 'authority', 'location_label', 'status', 'kind', 'type_label', 'units', 'current', 'sensitive', 'evidence_date', 'verified_at', 'attribution', 'licence', 'licence_url', 'source'];
export function publicView(p) {
  const v = Object.fromEntries(PUBLIC.map(k => [k, p[k]]));
  v.title = p.title; v.summary = p.public_summary;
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

// Filters: area (LOCATIONS slug), point {lat,lon,label}, radius (miles), trades[], status, kind, since (YYYY-MM-DD),
// q (member keyword), older (include non-current), minor (include trees/signs), sort (recent|nearest), limit, offset.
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
  if (f.point) {
    rows = rows.map(p => ({ ...p, miles: milesBetween(f.point.lat, f.point.lon, p.lat, p.lon) })).filter(p => p.miles <= radius);
    if (f.sort === 'nearest') rows.sort((a, b) => a.miles - b.miles);
  }
  const stages = {}; for (const p of rows) stages[p.status] = (stages[p.status] || 0) + 1;
  const offset = Math.max(Number(f.offset) || 0, 0), limit = Math.min(Number(f.limit) || 20, 100);
  const updated = rows.reduce((m, p) => (p.verified_at || '') > m ? p.verified_at : m, '');
  return { total: rows.length, stages, updated: updated.slice(0, 10), rows: rows.slice(offset, offset + limit), all: rows };
}
export const project = (env, id) => one(env, "SELECT * FROM projects WHERE id=? AND commercial_reuse=1 AND state IN ('published','archived')", id);
export const tradesOf = (env, id) => all(env, 'SELECT trade,basis FROM project_trades WHERE project_id=? ORDER BY basis DESC,trade', id);
