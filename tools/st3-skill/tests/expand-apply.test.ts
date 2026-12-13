import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { applyExpansion, expansionChildren, setExpansionCollapsed } from "../src/expand/apply";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "t",
    objects: {
      doctor: { id: "doctor", kind: "rect", text: "doctor", color: "shape-gray" },
    },
    connectors: [],
    sizes: { doctor: { width: 200, height: 80 } },
    order: ["doctor"],
    groups: [],
  },
  positions: { doctor: { x: 0, y: 0 } },
});

const input = {
  parentId: "doctor",
  level: 1 as const,
  codeHash: "hash-a",
  generatorVersion: 1,
  children: [{ id: "node" }, { id: "jam" }],
};

describe("applyExpansion", () => {
  it("writes children and the parent expansion record", () => {
    const result = applyExpansion(snapshot(), input, [
      { id: "node", text: "check node" },
      { id: "jam", text: "check jam" },
    ]);
    assert.deepEqual(result.record.childIds, ["node", "jam"]);
    assert.equal(result.snapshot.doc.objects.node?.parentId, "doctor");
    assert.equal(result.snapshot.doc.objects.doctor?.expansion?.status, "fresh");
  });

  it("collapses children with hidden and expands them back", () => {
    const applied = applyExpansion(snapshot(), input, [
      { id: "node", text: "check node" },
      { id: "jam", text: "check jam" },
    ]).snapshot;
    const collapsed = setExpansionCollapsed(applied, "doctor", true);
    assert.equal(collapsed.doc.objects.node?.hidden, true);
    assert.equal(collapsed.doc.objects.doctor?.expansion?.collapsed, true);
    const expanded = setExpansionCollapsed(collapsed, "doctor", false);
    assert.equal(expanded.doc.objects.node?.hidden, undefined);
    assert.deepEqual(expansionChildren(expanded, "doctor"), ["node", "jam"]);
  });
});
