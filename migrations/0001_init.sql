CREATE TABLE projects(
  id TEXT PRIMARY KEY, ext_id TEXT UNIQUE NOT NULL, state TEXT NOT NULL DEFAULT 'published',
  title TEXT NOT NULL, summary TEXT, public_summary TEXT, authority TEXT NOT NULL,
  location_label TEXT NOT NULL, address TEXT, outcode TEXT, lat REAL, lon REAL, ref TEXT,
  status TEXT NOT NULL DEFAULT 'unknown', raw_status TEXT, kind TEXT NOT NULL, type_label TEXT NOT NULL,
  units INTEGER, hectares REAL, submitted TEXT, decided TEXT, evidence_date TEXT, verified_at TEXT,
  source TEXT NOT NULL, source_url TEXT, attribution TEXT NOT NULL, licence TEXT NOT NULL, licence_url TEXT,
  commercial_reuse INTEGER NOT NULL DEFAULT 0, current INTEGER NOT NULL DEFAULT 0, sensitive INTEGER NOT NULL DEFAULT 1,
  featured INTEGER NOT NULL DEFAULT 0, confidence TEXT, content_hash TEXT NOT NULL,
  first_published TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX projects_search ON projects(state,current,authority);
CREATE INDEX projects_geo ON projects(state,lat,lon);
CREATE TABLE project_trades(project_id TEXT NOT NULL REFERENCES projects ON DELETE CASCADE, trade TEXT NOT NULL, basis TEXT NOT NULL, PRIMARY KEY(project_id,trade));
CREATE INDEX project_trades_trade ON project_trades(trade);
CREATE TABLE project_history(id INTEGER PRIMARY KEY, project_id TEXT NOT NULL, at TEXT NOT NULL, change TEXT NOT NULL);
CREATE INDEX project_history_p ON project_history(project_id);
CREATE TABLE ingest_runs(id INTEGER PRIMARY KEY, at TEXT, dry INTEGER, added INTEGER, updated INTEGER, unchanged INTEGER, withdrawn INTEGER, rejected INTEGER, detail TEXT);
CREATE TABLE geo(q TEXT PRIMARY KEY, label TEXT, lat REAL, lon REAL, at TEXT);

CREATE TABLE users(id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, created TEXT NOT NULL, last_seen TEXT, prev_seen TEXT, prefs TEXT NOT NULL DEFAULT '{}');
CREATE TABLE sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, created TEXT NOT NULL, expires TEXT NOT NULL);
CREATE TABLE login_tokens(token_hash TEXT PRIMARY KEY, email TEXT NOT NULL COLLATE NOCASE, expires TEXT NOT NULL, used TEXT, next TEXT);
CREATE TABLE subscriptions(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users, customer_id TEXT NOT NULL, status TEXT NOT NULL, price_id TEXT, period_end TEXT, cancel_at_end INTEGER NOT NULL DEFAULT 0, event_ts INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL);
CREATE INDEX subscriptions_user ON subscriptions(user_id);
CREATE TABLE checkouts(id TEXT PRIMARY KEY, stripe_session TEXT UNIQUE, nonce_hash TEXT NOT NULL, context TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'open', user_id TEXT, claimed TEXT, created TEXT NOT NULL);
CREATE TABLE stripe_events(id TEXT PRIMARY KEY, type TEXT, created INTEGER, processed TEXT);
CREATE TABLE payments(id TEXT PRIMARY KEY, customer_id TEXT, user_id TEXT, amount INTEGER NOT NULL, refunded INTEGER NOT NULL DEFAULT 0, currency TEXT, status TEXT NOT NULL, paid_at TEXT, charge_id TEXT);

CREATE TABLE saved_projects(user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, project_id TEXT NOT NULL, stage TEXT NOT NULL DEFAULT 'Interested', note TEXT NOT NULL DEFAULT '', created TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(user_id,project_id));
CREATE TABLE saved_searches(id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, name TEXT NOT NULL, query TEXT NOT NULL, alert INTEGER NOT NULL DEFAULT 0, last_alert TEXT, created TEXT NOT NULL);
CREATE TABLE exports(id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, at TEXT NOT NULL, rows INTEGER NOT NULL);

CREATE TABLE subscribers(email TEXT PRIMARY KEY COLLATE NOCASE, status TEXT NOT NULL, prefs TEXT NOT NULL DEFAULT '{}', consent_text TEXT, consent_at TEXT, confirmed_at TEXT, source TEXT, created TEXT NOT NULL);
CREATE TABLE outbox(id INTEGER PRIMARY KEY, email TEXT NOT NULL COLLATE NOCASE, kind TEXT NOT NULL, template TEXT NOT NULL, dedupe TEXT NOT NULL UNIQUE, data TEXT NOT NULL DEFAULT '{}', subject TEXT, body TEXT, status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0, send_after TEXT NOT NULL, sent_at TEXT, error TEXT, provider_id TEXT);
CREATE INDEX outbox_due ON outbox(status,send_after);
CREATE TABLE suppressions(email TEXT PRIMARY KEY COLLATE NOCASE, reason TEXT NOT NULL, at TEXT NOT NULL);

CREATE TABLE events(id INTEGER PRIMARY KEY, at TEXT NOT NULL, name TEXT NOT NULL, visitor TEXT, path TEXT, source TEXT, medium TEXT, campaign TEXT, trade TEXT, area TEXT, value INTEGER, meta TEXT);
CREATE INDEX events_name ON events(name,at);
CREATE TABLE campaigns(id INTEGER PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, source TEXT NOT NULL, medium TEXT, campaign TEXT NOT NULL UNIQUE, created TEXT NOT NULL);
CREATE TABLE requests(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, email TEXT, body TEXT, project_id TEXT, status TEXT NOT NULL DEFAULT 'open', at TEXT NOT NULL);
CREATE TABLE settings(name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE rate_limits(key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset INTEGER NOT NULL);
CREATE TABLE audit(id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT, action TEXT NOT NULL, detail TEXT);
