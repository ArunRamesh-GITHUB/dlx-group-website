// Minimal D1 look-alike on node:sqlite for local development and tests.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
export function d1(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS _migrations(name TEXT PRIMARY KEY)');
  const dir = new URL('../migrations/', import.meta.url);
  for (const name of fs.readdirSync(dir).sort()) if (!db.prepare('SELECT 1 FROM _migrations WHERE name=?').get(name)) { db.exec(fs.readFileSync(new URL(name, dir), 'utf8')); db.prepare('INSERT INTO _migrations VALUES(?)').run(name); }
  const prepare = sql => {
    let args = [];
    const st = {
      bind: (...a) => { args = a.map(v => typeof v === 'boolean' ? +v : v); return st; },
      all: async () => ({ results: db.prepare(sql).all(...args).map(r => ({ ...r })) }),
      first: async () => { const r = db.prepare(sql).get(...args); return r ? { ...r } : null; },
      run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; }
    };
    return st;
  };
  return { prepare, close: () => db.close() };
}
