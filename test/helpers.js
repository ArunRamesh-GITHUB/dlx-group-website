import { d1 } from '../scripts/sqlite-d1.js';
import { handle } from '../src/app.js';
import { ingest } from '../src/ingest.js';

export const SITE = 'https://dlx.test';
export function makeEnv(extra = {}) {
  return { DB: d1(), APP_SECRET: 'test-secret', SITE_URL: SITE, ENVIRONMENT: 'test', ADMIN_EMAILS: 'admin@example.test', SALES: 'open', INGEST_TOKEN: 'ingest-token', fetch: async () => { throw new Error('network is disabled in tests'); }, ...extra };
}
// Clearly fictional records. Never load these into a preview or production database.
export const demo = (n = 1, o = {}) => ({ ext_id: 'demo:' + n, title: `DEMO new dwelling ${n}, Example Road`, summary: `DEMO secret full description ${n} at 12 Example Road`, public_summary: `DEMO public description of fictional record ${n}`, authority: 'Nottingham', location_label: 'Example Road, Nottingham', address: '12 Example Road, Nottingham', outcode: 'NG1', lat: 52.95 + n * 0.001, lon: -1.15, ref: 'DEMO/' + n, status: 'approved', raw_status: 'Approve', kind: 'new-build', type_label: 'New development', decided: '2026-12-01', evidence_date: '2026-12-20', verified_at: '2026-12-20T10:00:00Z', source: 'nottingham', source_url: 'https://example.test/app/' + n, attribution: 'DEMO attribution', licence: 'OGL v3', commercial_reuse: 1, current: 1, sensitive: 0, trades: [{ trade: 'Roofing', basis: 'derived' }], ...o });
export async function seed(env, n = 12, o = {}) {
  const records = Array.from({ length: n }, (_, i) => demo(i + 1, o));
  for (let i = 0; i < records.length; i += 8) await ingest(env, { records: records.slice(i, i + 8) });
}
export function client(env) {
  const jar = {};
  const call = async (path, { method = 'GET', body, headers = {} } = {}) => {
    const h = new Headers({ Origin: SITE, 'User-Agent': 'test', Cookie: Object.entries(jar).map(([k, v]) => k + '=' + v).join('; '), ...headers });
    if (body && typeof body === 'object') { body = new URLSearchParams(body).toString(); h.set('Content-Type', 'application/x-www-form-urlencoded'); }
    const res = await handle(new Request(SITE + path, { method, headers: h, body }), env);
    for (const c of res.headers.getSetCookie()) { const [pair] = c.split(';'); const i = pair.indexOf('='); const v = pair.slice(i + 1); if (v) jar[pair.slice(0, i)] = v; else delete jar[pair.slice(0, i)]; }
    const text = await res.text();
    return { status: res.status, headers: res.headers, location: res.headers.get('Location'), text };
  };
  return { call, get: p => call(p), post: (p, body, o = {}) => call(p, { method: 'POST', body, ...o }), jar };
}
