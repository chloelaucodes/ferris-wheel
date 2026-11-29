PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS parties (
  id TEXT PRIMARY KEY, run TEXT NOT NULL, name TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size BETWEEN 1 AND 6),
  lane TEXT NOT NULL CHECK (lane IN ('Normal','Fast Pass')),
  session_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL,
  arrival_mode TEXT NOT NULL CHECK (arrival_mode IN ('Walk','Bus','Bike','Car','Other','Unknown'))
);
CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY, party_id TEXT NOT NULL REFERENCES parties(id), name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS promotions (
  code TEXT PRIMARY KEY, partner TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('percent','fixed')),
  amount INTEGER NOT NULL CHECK (amount >= 0)
);
CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY, party_id TEXT NOT NULL UNIQUE REFERENCES parties(id),
  promotion_code TEXT REFERENCES promotions(code), base_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Pending','Paid','Failed')),
  checked_at TEXT, CHECK (discount_cents BETWEEN 0 AND base_cents)
);
CREATE TABLE IF NOT EXISTS wheel_events (
  id TEXT PRIMARY KEY, label TEXT NOT NULL, theme TEXT NOT NULL, starts_at TEXT, ends_at TEXT
);
CREATE TABLE IF NOT EXISTS cabs (
  id TEXT PRIMARY KEY, boarding_group TEXT NOT NULL CHECK (boarding_group IN ('A','B','C')),
  capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 6), specialty TEXT NOT NULL, event_id TEXT REFERENCES wheel_events(id)
);
CREATE TABLE IF NOT EXISTS queue_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, party_id TEXT NOT NULL UNIQUE REFERENCES parties(id),
  ticket_id TEXT NOT NULL UNIQUE REFERENCES transactions(id),
  status TEXT NOT NULL CHECK (status IN ('Queued','Allocated','Complete')), joined_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS allocations (
  id TEXT PRIMARY KEY, run TEXT NOT NULL, queue_id INTEGER NOT NULL UNIQUE REFERENCES queue_entries(id),
  cab_id TEXT NOT NULL REFERENCES cabs(id), status TEXT NOT NULL CHECK (status IN ('Ready','Boarded','Complete')),
  boarded_at TEXT, unloaded_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_allocation_per_cab_per_run
  ON allocations(run,cab_id) WHERE status IN ('Ready','Boarded');
CREATE TABLE IF NOT EXISTS actions (
  run TEXT NOT NULL, action_key TEXT NOT NULL, payload TEXT NOT NULL, party_id TEXT REFERENCES parties(id),
  PRIMARY KEY (run,action_key)
);
INSERT OR IGNORE INTO wheel_events VALUES
  ('seasonal','Seasonal special','Seasonal',NULL,NULL),
  ('drone','Drone show','Live Events','2026-11-29T16:00:00+00:00','2026-11-29T17:00:00+00:00');
INSERT OR IGNORE INTO cabs VALUES
  ('A1','A',6,'Karaoke','seasonal'), ('A2','A',6,'Standard',NULL), ('A3','A',4,'Standard',NULL),
  ('B1','B',5,'Karaoke',NULL), ('B2','B',4,'Standard',NULL), ('B3','B',5,'Standard',NULL),
  ('C1','C',6,'Karaoke','drone'), ('C2','C',5,'Standard',NULL), ('C3','C',4,'Standard',NULL);
INSERT OR IGNORE INTO promotions(code,partner,kind,amount) VALUES
  ('ARCADE50','Amazing Arcade','percent',50), ('BC001','Bumper Cars','fixed',1000);

