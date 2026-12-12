import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { diffSnapshots, isSemanticChange } from "../src/board/diff";

const base: IBoardSnapshot = {
  doc: {
    version: 1 as const,
    title: "board",
    objects: {
      a: { id: "a", kind: "sticky" as const, text: "one", color: "yellow" },
      b: { id: "b", kind: "sticky" as const, text: "two", color: "yellow" },
    },
    connectors: [
      {
        id: "c1",
        from: { objectId: "a", side: "s" as const },
        to: { objectId: "b", side: "n" as const },
      },
    ],
    sizes: {
      a: { width: 10, height: 10 },
      b: { width: 10, height: 10 },
    },
    order: ["a", "b"],
    groups: [],
  },
  positions: { a: { x: 0, y: 0 }, b: { x: 5, y: 5 } },
};

describe("diff", () => {
  it("detects added, changed and removed objects", () => {
    const after = structuredClone(base);
    after.doc.objects.a.text = "edited";
    delete after.doc.objects.b;
    after.doc.order = ["a", "c"];
    after.doc.objects.c = {
      id: "c",
      kind: "rect",
      text: "",
      color: "blue",
    };
    after.doc.sizes.c = { width: 1, height: 1 };
    after.positions.c = { x: 9, y: 9 };
    after.doc.connectors = [];
    const diff = diffSnapshots(base, after);
    assert.deepEqual(diff.added, ["c"]);
    assert.deepEqual(diff.changed, ["a"]);
    assert.deepEqual(diff.removed, ["b"]);
    assert.equal(diff.connectorsChanged, true);
    assert.equal(isSemanticChange(diff), true);
  });

  it("treats a fresh snapshot as fully added", () => {
    const diff = diffSnapshots(null, base);
    assert.deepEqual(diff.added, ["a", "b"]);
    assert.equal(diff.reordered, false);
    assert.equal(isSemanticChange(diff), true);
  });

  it("ignores position-only edits", () => {
    const after = structuredClone(base);
    after.positions.b = { x: 50, y: 50 };
    const diff = diffSnapshots(base, after);
    assert.deepEqual(diff.changed, ["b"]);
    assert.equal(isSemanticChange(diff), true);
    assert.equal(diff.connectorsChanged, false);
  });

  it("reports reorder only", () => {
    const after = structuredClone(base);
    after.doc.order = ["b", "a"];
    const diff = diffSnapshots(base, after);
    assert.equal(diff.reordered, true);
    assert.equal(isSemanticChange(diff), false);
  });
});
