-- RED Web Studio booking system. One database for every salon (multi-tenant).
-- Dates are the salon's local date (YYYY-MM-DD); times are minutes from local midnight.

CREATE TABLE IF NOT EXISTS salons (
  id TEXT PRIMARY KEY,                 -- slug used in URLs, e.g. "willow-thames"
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  timezone TEXT NOT NULL DEFAULT 'Europe/London',
  hours TEXT NOT NULL,                 -- JSON: {"0":null,"2":[540,1080],...} keyed by weekday (0 = Sunday)
  accent TEXT NOT NULL DEFAULT '#1d1916',
  min_notice_min INTEGER NOT NULL DEFAULT 60,
  max_days_ahead INTEGER NOT NULL DEFAULT 60,
  deposit_rule TEXT,                   -- JSON [[price_from_pence, deposit_pence], ...], e.g. [[0,1000],[6000,2000]]; null = no deposit
  cancel_hours INTEGER NOT NULL DEFAULT 24,
  stripe_account TEXT,                 -- connected Stripe account (acct_...), null = deposits off
  sms_enabled INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS staff (
  id TEXT NOT NULL,
  salon_id TEXT NOT NULL REFERENCES salons(id),
  name TEXT NOT NULL,
  role TEXT,
  color TEXT NOT NULL DEFAULT '#8a6d45',
  days TEXT NOT NULL,                  -- JSON array of weekdays worked, e.g. [2,3,4,5,6]
  services TEXT,                       -- JSON array of service ids, null = all services
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (salon_id, id)
);

CREATE TABLE IF NOT EXISTS services (
  id TEXT NOT NULL,
  salon_id TEXT NOT NULL REFERENCES salons(id),
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  price_pence INTEGER NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (salon_id, id)
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id),
  kind TEXT NOT NULL DEFAULT 'booking',  -- 'booking' or 'block'
  status TEXT NOT NULL,                  -- 'pending' (waiting for deposit), 'confirmed', 'cancelled'
  date TEXT NOT NULL,
  start_min INTEGER NOT NULL,
  duration_min INTEGER NOT NULL,
  staff_id TEXT NOT NULL,
  service_id TEXT,
  client_name TEXT,
  client_phone TEXT,
  client_email TEXT,
  notes TEXT,
  new_client INTEGER NOT NULL DEFAULT 0,
  wants_reminder INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL,                  -- 'online' or 'salon'
  price_pence INTEGER,
  deposit_pence INTEGER NOT NULL DEFAULT 0,
  deposit_status TEXT,                   -- null, 'pending', 'paid', 'refunded'
  stripe_session TEXT,
  hold_until TEXT,                       -- ISO time a pending booking stops holding its slot
  manage_token TEXT,                     -- secret for the client's own view/cancel link
  reminder_sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS bookings_day ON bookings (salon_id, date, staff_id);
CREATE INDEX IF NOT EXISTS bookings_stripe ON bookings (stripe_session);

CREATE TABLE IF NOT EXISTS owners (
  email TEXT PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id),
  name TEXT,
  password_hash TEXT NOT NULL,           -- pbkdf2$<iterations>$<salt b64>$<hash b64>
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,           -- SHA-256 of the cookie value; the raw token is never stored
  email TEXT NOT NULL REFERENCES owners(email),
  salon_id TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
