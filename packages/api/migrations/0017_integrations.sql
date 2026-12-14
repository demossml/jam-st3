CREATE TABLE IF NOT EXISTS integration_connections (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'connected',
  auth_type TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  encrypted_tokens TEXT,
  scopes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_integration_connections_owner ON integration_connections(owner_id, provider);
CREATE TABLE IF NOT EXISTS integration_oauth_states (
  state TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  connection_name TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  verifier TEXT,
  redirect_uri TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS integration_mappings (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  tab_id TEXT,
  local_type TEXT NOT NULL,
  local_id TEXT NOT NULL,
  external_type TEXT NOT NULL,
  external_id TEXT NOT NULL,
  external_key TEXT,
  external_url TEXT,
  title TEXT,
  status TEXT,
  snapshot_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_integration_mappings_doc ON integration_mappings(doc_id, local_type, local_id);
CREATE INDEX IF NOT EXISTS idx_integration_mappings_connection ON integration_mappings(connection_id, external_id);
CREATE TABLE IF NOT EXISTS integration_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  doc_id TEXT,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  idempotency_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_integration_events_idempotency ON integration_events(owner_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_integration_events_connection ON integration_events(connection_id, status, next_attempt_at);
