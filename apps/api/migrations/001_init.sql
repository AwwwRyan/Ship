-- ARCHITECTURE 5, without project_key (design doc, Q5).
CREATE TABLE deployments (
  id                TEXT PRIMARY KEY,
  label             TEXT NOT NULL UNIQUE,
  source_type       TEXT NOT NULL,
  source_ref        TEXT NOT NULL,
  framework         TEXT,
  status            TEXT NOT NULL,
  error_code        TEXT,
  error_message     TEXT,
  owner_ip_hash     TEXT NOT NULL,
  owner_github_id   TEXT,
  manage_token_hash TEXT NOT NULL,
  output_bytes      INTEGER,
  file_count        INTEGER,
  created_at        INTEGER NOT NULL,
  live_at           INTEGER,
  expires_at        INTEGER,
  ended_at          INTEGER
);
CREATE INDEX deployments_owner_ip ON deployments (owner_ip_hash);
CREATE INDEX deployments_owner_github ON deployments (owner_github_id);
CREATE INDEX deployments_status ON deployments (status);

CREATE TABLE build_attempts (
  id              INTEGER PRIMARY KEY,
  deployment_id   TEXT NOT NULL,
  owner_ip_hash   TEXT NOT NULL,
  owner_github_id TEXT,
  started_at      INTEGER NOT NULL,
  finished_at     INTEGER,
  outcome         TEXT
);
CREATE INDEX build_attempts_started ON build_attempts (started_at);

CREATE TABLE build_logs (
  deployment_id TEXT NOT NULL,
  seq           INTEGER NOT NULL,
  at            INTEGER NOT NULL,
  step          TEXT NOT NULL,
  line          TEXT NOT NULL,
  PRIMARY KEY (deployment_id, seq)
);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO settings (key, value) VALUES ('paused', '0'), ('total_shipped', '0');
