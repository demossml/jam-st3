import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { scopeSnapshot } from "../src/focus/validate";

const snapshot: IBoardSnapshot = {
  doc: {
    version: 1,
    title: "t",
    objects: {
      a: { id: "a", kind: "rect", text: "a", color: "shape-gray" },
      b: { id: "b", kind: "rect", text: "b", color: "shape-gray" },
    },
    connectors: [
      { id: "e1", from: { objectId: "a", side: "s" }, to: { objectId: "b", side: "n" } },
    ],
    sizes: { a: { width: 10, height: 10 }, b: { width: 10, height: 10 } },
    order: ["a", "b"],
    groups: [],
  },
  positions: { a: { x: 0, y: 0 }, b: { x: 10, y: 10 } },
};

describe("scopeSnapshot", () => {
  it("keeps only scope objects and internal edges", () => {
    const scoped = scopeSnapshot(snapshot, ["a"]);
    assert.deepEqual(scoped.doc.order, ["a"]);
    assert.equal(scoped.doc.connectors.length, 0);
    assert.equal(scoped.doc.objects.b, undefined);
  });
});
