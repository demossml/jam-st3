import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { openDb } from "../src/db";
import { createDbScopeStore } from "../src/focus/scope";

describe("DB focus store", () => {
  it("persists scopes across store instances", () => {
    const db = openDb(":memory:");
    const first = createDbScopeStore(db, "tenant-a");
    const scope = first.create({ docId: "doc", objectIds: ["a", "b"], edgeIds: ["e1"], depth: 2 });
    const second = createDbScopeStore(db, "tenant-a");
    const loaded = second.get(scope.id);
    assert.deepEqual(loaded?.objectIds.sort(), ["a", "b"]);
    assert.deepEqual(loaded?.edgeIds, ["e1"]);
    assert.equal(loaded?.depth, 2);
    assert.equal(second.close(scope.id), true);
    assert.equal(second.get(scope.id), null);
  });

  it("hides scopes from another tenant", () => {
    const db = openDb(":memory:");
    const scope = createDbScopeStore(db, "tenant-a").create({ docId: "doc", objectIds: ["a"], edgeIds: [], depth: 1 });
    assert.equal(createDbScopeStore(db, "tenant-b").get(scope.id), null);
  });
});
