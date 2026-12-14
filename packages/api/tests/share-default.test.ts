import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "vitest";

describe("private share default", () => {
  it("forces app-created docs to private while allowing later explicit share", () => {
    const db = new DatabaseSync(":memory:");
    for (const file of ["0001_init.sql", "0002_link_sharing.sql", "0016_private_share_default.sql"]) {
      db.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
    }
    db.prepare("INSERT INTO docs (id, owner_id, title, created_at, updated_at) VALUES (?,?,?,?,?)")
      .run("doc-1", "u1", "t", 1, 1);
    const row = db.prepare("SELECT share_role FROM docs WHERE id = ?").get("doc-1") as { share_role: string };
    assert.equal(row.share_role, "private");
    db.prepare("UPDATE docs SET share_role = 'viewer' WHERE id = ?").run("doc-1");
    const updated = db.prepare("SELECT share_role FROM docs WHERE id = ?").get("doc-1") as { share_role: string };
    assert.equal(updated.share_role, "viewer");
  });
});
