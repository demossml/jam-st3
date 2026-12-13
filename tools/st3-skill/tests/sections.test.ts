import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { splitSections } from "../src/board/sections";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "t",
    objects: {
      a1: { id: "a1", kind: "rect", text: "a1", color: "shape-gray-tint" },
      a2: { id: "a2", kind: "rect", text: "a2", color: "shape-gray-tint" },
      b1: { id: "b1", kind: "rect", text: "b1", color: "shape-gray-tint" },
    },
    connectors: [],
    sizes: { a1: { width: 100, height: 50 }, a2: { width: 100, height: 50 }, b1: { width: 100, height: 50 } },
    order: ["a1", "a2", "b1"],
  },
  positions: { a1: { x: 0, y: 0 }, a2: { x: 20, y: 10 }, b1: { x: 300, y: 0 } },
});

const overlaps = (a: any, b: any) =>
  !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);

describe("split sections", () => {
  it("lays out section groups without overlap", () => {
    const result = splitSections(snapshot(), [
      { title: "A", objectIds: ["a1", "a2"] },
      { title: "B", objectIds: ["b1"] },
    ], { columns: 2 });
    const sections = result.sectionIds.map(id => ({
      ...result.snapshot.positions[id]!,
      ...result.snapshot.doc.sizes[id]!,
    }));
    assert.equal(sections.length, 2);
    assert.equal(overlaps(sections[0], sections[1]), false);
    assert.equal(result.moved.length, 3);
  });
});
