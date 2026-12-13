import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { clusterTabs, listTabs, tabContext } from "../src/board/tabs";
import { openDb } from "../src/db";
import { getActiveTab, setActiveTab } from "../src/board/tab-state";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "tabs",
    objects: {
      s1: { id: "s1", kind: "section", text: "A", color: "shape-white" },
      s2: { id: "s2", kind: "section", text: "B", color: "shape-white" },
      "a/x": { id: "a/x", kind: "rect", text: "a", color: "shape-gray-tint" },
      "b/x": { id: "b/x", kind: "rect", text: "b", color: "shape-gray-tint" },
    },
    connectors: [{ id: "c", from: { objectId: "a/x", side: "e" }, to: { objectId: "b/x", side: "w" } }],
    sizes: { s1: { width: 200, height: 200 }, s2: { width: 200, height: 200 }, "a/x": { width: 80, height: 40 }, "b/x": { width: 80, height: 40 } },
    order: ["s1", "s2", "a/x", "b/x"],
  },
  positions: { s1: { x: 0, y: 0 }, s2: { x: 300, y: 0 }, "a/x": { x: 20, y: 20 }, "b/x": { x: 320, y: 20 } },
});

describe("tabs", () => {
  it("lists sections and scopes context", () => {
    const tabs = listTabs(snapshot());
    assert.deepEqual(tabs.map(tab => tab.title), ["A", "B"]);
    const context = tabContext(snapshot(), "s1");
    assert.ok(context.objects.some(object => object.id === "a/x"));
    assert.ok(!context.objects.some(object => object.id === "b/x"));
    const all = tabContext(snapshot(), null);
    assert.equal(all.tabs?.length, 2);
    assert.ok(all.crossTabEdges.length >= 1);
  });
  it("auto clusters by prefix", () => {
    const input = snapshot();
    input.doc.connectors = [];
    const groups = clusterTabs(input, 40);
    assert.ok(groups.length >= 2);
    assert.ok(groups.some(group => group.objectIds.includes("a/x")));
  });
  it("stores active tab", () => {
    const db = openDb(":memory:");
    setActiveTab(db, "doc", "s1");
    assert.equal(getActiveTab(db, "doc"), "s1");
    setActiveTab(db, "doc", null);
    assert.equal(getActiveTab(db, "doc"), null);
  });
});
