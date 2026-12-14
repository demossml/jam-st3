CREATE TABLE IF NOT EXISTS embed_tokens (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  tab_id TEXT,
  role TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_embed_tokens_doc ON embed_tokens(doc_id);
