CREATE TABLE IF NOT EXISTS app_users (
  uid TEXT PRIMARY KEY NOT NULL, email TEXT UNIQUE NOT NULL, deleting INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS auth_sessions (
  access_hash TEXT PRIMARY KEY,
  uid TEXT NOT NULL REFERENCES app_users(uid) ON DELETE CASCADE,
  authenticated INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_owner ON auth_sessions(uid);
CREATE TABLE IF NOT EXISTS private_files (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES app_users(uid) ON DELETE CASCADE,
  type TEXT NOT NULL, size INTEGER NOT NULL CHECK (size BETWEEN 1 AND 5242880)
);
CREATE INDEX IF NOT EXISTS files_by_owner ON private_files(owner);
CREATE TABLE IF NOT EXISTS notification_settings (
  uid TEXT PRIMARY KEY REFERENCES app_users(uid) ON DELETE CASCADE, prefs TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS fcm_devices (
  id TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES app_users(uid) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE, platform TEXT NOT NULL CHECK(platform IN ('web'))
);
CREATE INDEX IF NOT EXISTS devices_by_owner ON fcm_devices(uid);

CREATE TABLE IF NOT EXISTS portfolio (
  owner TEXT NOT NULL REFERENCES app_users(uid) ON DELETE CASCADE,
  project TEXT NOT NULL, PRIMARY KEY (owner,project)
);
CREATE TABLE IF NOT EXISTS snapshots (
  owner TEXT NOT NULL, project TEXT NOT NULL,
  window TEXT NOT NULL CHECK (window IN ('7d','30d','90d','ytd')),
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  PRIMARY KEY (owner,project,window),
  FOREIGN KEY (owner,project) REFERENCES portfolio(owner,project) ON DELETE CASCADE
);


-- A refresh rotates the session hash, a logout removes only this browser.
CREATE TABLE IF NOT EXISTS browser_devices (
  session_id TEXT PRIMARY KEY NOT NULL REFERENCES auth_sessions(access_hash) ON UPDATE CASCADE ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE
);
