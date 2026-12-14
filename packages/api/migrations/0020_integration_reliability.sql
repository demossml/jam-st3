CREATE TABLE IF NOT EXISTS integration_idempotency (
  owner_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  idem_key TEXT NOT NULL,
  request_json TEXT NOT NULL,
  status TEXT NOT NULL,
  response_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, connection_id, operation, idem_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_integration_mappings_unique
ON integration_mappings (owner_id, connection_id, local_type, local_id, external_id);
