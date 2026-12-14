-- New documents must be private by default. Existing documents keep their current role.
CREATE TABLE IF NOT EXISTS _docs_private_default_guard (id INTEGER PRIMARY KEY);
CREATE TRIGGER IF NOT EXISTS docs_private_share_default
AFTER INSERT ON docs
WHEN NEW.share_role = 'editor'
BEGIN
  UPDATE docs SET share_role = 'private' WHERE id = NEW.id;
END;
