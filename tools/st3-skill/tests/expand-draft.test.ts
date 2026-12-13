import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { addExpansionChildren, completeExpansion, startDraftExpansion } from "../src/expand/apply";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "t",
    objects: {
      p: { id: "p", kind: "rect", text: "parent", color: "shape-gray-tint" },
    },
    connectors: [],
    sizes: { p: { width: 180, height: 64 } },
    order: ["p"],
    groups: [],
  },
  positions: { p: { x: 0, y: 0 } },
});

describe("draft expansion", () => {
  it("creates a placeholder and a temporary connector", () => {
    const draft = startDraftExpansion(snapshot(), "p", "logical");
    assert.equal(draft.expansion.status, "draft");
    assert.ok(draft.expansion.placeholderId);
    assert.equal(draft.snapshot.doc.connectors.length, 1);
    assert.equal(draft.snapshot.doc.objects[draft.expansion.placeholderId!]?.expansionChild?.status, "draft");
  });

  it("replaces placeholder with children and completes", () => {
    const draft = startDraftExpansion(snapshot(), "p", "logical");
    const added = addExpansionChildren(draft.snapshot, "p", [
      { id: "c1", text: "one" },
      { id: "c2", text: "two" },
    ]);
    assert.deepEqual(added.added, ["c1", "c2"]);
    assert.equal(added.snapshot.doc.objects[draft.expansion.placeholderId!], undefined);
    assert.equal(added.snapshot.doc.connectors.length, 2);
    const done = completeExpansion(added.snapshot, "p");
    assert.equal(done.expansion.status, "fresh");
    assert.equal(done.snapshot.doc.objects.c1?.expansionChild?.status, "stable");
    assert.equal(done.snapshot.doc.connectors[0]?.dash, "solid");
  });
});
