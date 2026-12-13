import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { expansionIssues } from "../src/expand/validate";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "t",
    objects: {
      p: {
        id: "p",
        kind: "rect",
        text: "parent",
        color: "shape-gray",
        expansion: {
          id: "e1",
          parentId: "p",
          level: 1,
          childIds: ["c", "missing"],
          codeHash: "h",
          generatorVersion: 1,
          status: "stale",
          collapsed: false,
          generatedAt: 1,
        },
      },
      c: {
        id: "c",
        kind: "rect",
        text: "child",
        color: "shape-gray",
        parentId: "x",
      },
    },
    connectors: [],
    sizes: {},
    order: ["p", "c"],
    groups: [],
  },
  positions: {},
});

describe("expansionIssues", () => {
  it("reports stale, missing child and wrong parent", () => {
    const codes = expansionIssues(snapshot(), ["p", "c"]).map(item => item.code);
    assert.ok(codes.includes("H104"));
    assert.ok(codes.includes("H102"));
    assert.ok(codes.includes("H105"));
  });
});
