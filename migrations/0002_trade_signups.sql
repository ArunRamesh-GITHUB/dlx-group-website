CREATE TABLE trade_signups(id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, trade TEXT NOT NULL, place TEXT NOT NULL,
  first_name TEXT, business TEXT, phone TEXT, travel TEXT, team TEXT, insurance TEXT, quals TEXT, availability TEXT,
  wants_work INTEGER NOT NULL, wants_weekly INTEGER NOT NULL, consent_text TEXT NOT NULL, consent_at TEXT NOT NULL,
  source TEXT, campaign TEXT, confirmed_at TEXT, unsubscribed_at TEXT, created TEXT NOT NULL, updated TEXT NOT NULL);
