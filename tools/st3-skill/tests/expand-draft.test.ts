import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { addExpansionChildren, applyExpansion, completeExpansion, setExpansionCollapsedV2, startDraftExpansion } from "../src/expand/apply";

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

describe("nested collapse", () => {
  it("hides the whole descendant chain", () => {
    const draft = startDraftExpansion(snapshot(), "p", "logical");
    const added = addExpansionChildren(draft.snapshot, "p", [{ id: "c1", text: "child" }]);
    const withChild = applyExpansion(
      added.snapshot,
      { parentId: "c1", level: 1, codeHash: "manual", generatorVersion: 1, children: [{ id: "g1" }] },
      [{ id: "g1", text: "grandchild" }],
    ).snapshot;
    const collapsed = setExpansionCollapsedV2(withChild, "p", true);
    assert.equal(collapsed.doc.objects.c1?.hidden, true);
    assert.equal(collapsed.doc.objects.g1?.hidden, true);
    const expanded = setExpansionCollapsedV2(collapsed, "p", false);
    assert.equal(expanded.doc.objects.c1?.hidden, undefined);
    assert.equal(expanded.doc.objects.g1?.hidden, undefined);
  });
});

describe("expansion layout and color", () => {
  it("uses a distinct color for children and connectors", () => {
    const draft = startDraftExpansion(snapshot(), "p", "logical");
    const added = addExpansionChildren(draft.snapshot, "p", [{ id: "c1", text: "one" }]);
    assert.match(added.snapshot.doc.objects.c1?.color ?? "", /^shape-/);
    assert.notEqual(added.snapshot.doc.connectors[0]?.color, undefined);
    const done = completeExpansion(added.snapshot, "p");
    assert.match(done.snapshot.doc.objects.c1?.color ?? "", /^shape-/);
    assert.notEqual(done.snapshot.doc.connectors[0]?.color, undefined);
  });

  it("avoids existing blocks when placing children", () => {
    const base = snapshot();
    base.doc.objects.occupied = { id: "occupied", kind: "rect", text: "occupied", color: "shape-gray-tint" };
    base.doc.sizes.occupied = { width: 220, height: 64 };
    base.positions.occupied = { x: 0, y: 200 };
    base.doc.order.push("occupied");
    const draft = startDraftExpansion(base, "p", "logical");
    const added = addExpansionChildren(draft.snapshot, "p", [
      { id: "c1", text: "one" },
      { id: "c2", text: "two" },
      { id: "c3", text: "three" },
      { id: "c4", text: "four" },
    ]);
    const child = added.snapshot.positions.c1!;
    const occupied = added.snapshot.positions.occupied!;
    assert.ok(child.y + 64 <= occupied.y || child.y >= occupied.y + 64);
  });
});
