// Publishing endpoint used by the private BIG DLX publisher. Strict allowlist; anything else is dropped.
import { all, one, run, now } from './db.js';
import { TRADES, STATUSES, KINDS } from './taxonomy.js';
import { sha256, HttpError } from './http.js';

export const FIELDS = ['ext_id', 'title', 'summary', 'public_summary', 'authority', 'location_label', 'address', 'outcode', 'lat', 'lon', 'ref', 'status', 'raw_status', 'kind', 'type_label', 'units', 'hectares', 'submitted', 'decided', 'evidence_date', 'verified_at', 'source', 'source_url', 'attribution', 'licence', 'licence_url', 'commercial_reuse', 'current', 'sensitive', 'confidence'];
const REQUIRED = ['ext_id', 'title', 'authority', 'location_label', 'kind', 'type_label', 'source', 'attribution', 'licence'];
const bad = r => REQUIRED.find(k => !r[k]) ? 'missing field' : r.commercial_reuse !== 1 ? 'no commercial reuse' : !(r.status in STATUSES) || !(r.kind in KINDS) ? 'bad status or kind' : r.source_url && !/^https?:\/\//.test(r.source_url) ? 'bad url' : null;

// records: publisher rows (with trades [{trade,basis}]). withdraw: ext_ids to remove from public view.
// Batch sizes keep one request inside the D1 free-plan limit of 50 queries. review: hold new records for an administrator.
export const BATCH = 8;
export async function ingest(env, { records = [], withdraw = [], dry = false, review = false }) {
  const result = { added: 0, updated: 0, unchanged: 0, withdrawn: 0, rejected: [] };
  if (records.length > BATCH || withdraw.length > BATCH) throw new HttpError(413, `Send at most ${BATCH} records and ${BATCH} withdrawals per request`);
  for (const input of records) {
    const r = Object.fromEntries(FIELDS.map(k => [k, input[k] ?? null]));
    r.status ||= 'unknown';
    for (const k of ['commercial_reuse', 'current']) r[k] = r[k] ? 1 : 0;
    r.sensitive = r.sensitive === 0 || r.sensitive === false ? 0 : 1;
    const why = bad(r); if (why) { result.rejected.push({ ext_id: r.ext_id, why }); continue; }
    const trades = (input.trades || []).filter(t => TRADES.includes(t.trade) && ['mentioned', 'derived'].includes(t.basis));
    const hash = await sha256(JSON.stringify([r, trades]));
    const old = await one(env, 'SELECT id,state,status,decided,content_hash FROM projects WHERE ext_id=?', r.ext_id);
    if (old && old.content_hash === hash && old.state !== 'withdrawn') { result.unchanged++; continue; }
    result[old ? 'updated' : 'added']++;
    if (dry) continue;
    const t = now(), id = old?.id || (r.location_label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) + '-' + (await sha256(r.ext_id)).slice(0, 8));
    if (old) {
      // Keep the administrator's state unless the source itself had withdrawn the record.
      await run(env, `UPDATE projects SET ${FIELDS.map(k => k + '=?')},content_hash=?,updated_at=?,state=CASE WHEN state='withdrawn' THEN 'published' ELSE state END WHERE id=?`, ...FIELDS.map(k => r[k]), hash, t, id);
      if (old.status !== r.status) await run(env, 'INSERT INTO project_history(project_id,at,change) VALUES(?,?,?)', id, t, `Status changed from ${STATUSES[old.status]} to ${STATUSES[r.status]}`);
      await run(env, 'DELETE FROM project_trades WHERE project_id=?', id);
    } else {
      await run(env, `INSERT INTO projects(id,${FIELDS},content_hash,first_published,updated_at) VALUES(?,${FIELDS.map(() => '?')},?,?,?)`, id, ...FIELDS.map(k => r[k]), hash, t, t);
      await run(env, 'INSERT INTO project_history(project_id,at,change) VALUES(?,?,?)', id, t, 'First published');
    }
    if (trades.length) await run(env, `INSERT OR IGNORE INTO project_trades(project_id,trade,basis) VALUES${trades.map(() => '(?,?,?)')}`, ...trades.flatMap(x => [id, x.trade, x.basis]));
    if (!old && review) await run(env, "UPDATE projects SET state='under_review' WHERE id=?", id);
  }
  for (const ext of withdraw) {
    const old = await one(env, "SELECT id FROM projects WHERE ext_id=? AND state<>'withdrawn'", ext); if (!old) continue;
    result.withdrawn++;
    if (dry) continue;
    await run(env, "UPDATE projects SET state='withdrawn',updated_at=? WHERE id=?", now(), old.id);
    await run(env, 'INSERT INTO project_history(project_id,at,change) VALUES(?,?,?)', old.id, now(), 'Withdrawn');
  }
  await run(env, 'INSERT INTO ingest_runs(at,dry,added,updated,unchanged,withdrawn,rejected,detail) VALUES(?,?,?,?,?,?,?,?)', now(), dry ? 1 : 0, result.added, result.updated, result.unchanged, result.withdrawn, result.rejected.length, JSON.stringify(result.rejected.slice(0, 50)));
  return result;
}
export const publishedKeys = env => all(env, "SELECT ext_id,content_hash FROM projects WHERE state<>'withdrawn'");
