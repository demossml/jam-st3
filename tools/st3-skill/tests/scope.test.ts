import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createScopeStore } from "../src/focus/scope";

describe("ScopeStore", () => {
  it("creates, reads and lists a scope", () => {
    const store = createScopeStore();
    const scope = store.create({
      docId: "doc",
      objectIds: ["a", "b"],
      edgeIds: ["e1"],
      depth: 2,
    });
    assert.equal(store.get(scope.id)?.docId, "doc");
    assert.deepEqual(store.list("doc").map(item => item.id), [scope.id]);
  });

  it("closes a scope", () => {
    const store = createScopeStore();
    const scope = store.create({
      docId: "doc",
      objectIds: ["a"],
      edgeIds: [],
      depth: 1,
    });
    assert.equal(store.close(scope.id), true);
    assert.equal(store.get(scope.id), null);
  });

  it("rejects empty scope", () => {
    const store = createScopeStore();
    assert.throws(
      () => store.create({ docId: "doc", objectIds: [], edgeIds: [], depth: 1 }),
      /objectIds required/,
    );
  });
});
