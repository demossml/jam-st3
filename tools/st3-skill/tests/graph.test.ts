import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { expandScope } from "../src/focus/graph";

const edges = [
  { id: "e1", from: { objectId: "a" }, to: { objectId: "b" } },
  { id: "e2", from: { objectId: "b" }, to: { objectId: "c" } },
  { id: "e3", from: { objectId: "x" }, to: { objectId: "y" } },
];

describe("expandScope", () => {
  it("expands one hop", () => {
    const result = expandScope(["a"], edges, 1);
    assert.deepEqual(result.objectIds.sort(), ["a", "b"]);
    assert.deepEqual(result.edgeIds, ["e1"]);
  });

  it("expands two hops", () => {
    const result = expandScope(["a"], edges, 2);
    assert.deepEqual(result.objectIds.sort(), ["a", "b", "c"]);
    assert.deepEqual(result.edgeIds.sort(), ["e1", "e2"]);
  });

  it("does not include unrelated edges", () => {
    const result = expandScope(["a"], edges, 5);
    assert.equal(result.edgeIds.includes("e3"), false);
  });
});
