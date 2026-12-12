import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { commitScope } from "../src/focus/commit";

const snapshot: IBoardSnapshot = {
  doc: {
    version: 1,
    title: "t",
    objects: {
      a: {
        id: "a",
        kind: "rect",
        text: "a",
        color: "shape-gray",
        provenance: { state: "proposed", proposalId: "p" },
      },
    },
    connectors: [],
    sizes: { a: { width: 10, height: 10 } },
    order: ["a"],
    groups: [],
  },
  positions: { a: { x: 0, y: 0 } },
};

describe("commitScope", () => {
  it("marks scope objects implemented", () => {
    const next = commitScope(snapshot, ["a"]);
    assert.equal(next.doc.objects.a?.provenance?.state, "implemented");
  });
});
