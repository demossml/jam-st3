import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { openDb } from "../src/db";
import { getActiveTab, getActiveTabState, setActiveTab } from "../src/board/tab-state";
import { tabContext, updateTabMemory } from "../src/board/tabs";
import { listDecisions, recordDecision } from "../src/decisions";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "Followup",
    objects: {
      a: { id: "a", kind: "sticky", text: "A", color: "sticky-yellow" },
      b: { id: "b", kind: "sticky", text: "B", color: "sticky-blue" },
    },
    connectors: [],
    sizes: { a: { width: 100, height: 60 }, b: { width: 100, height: 60 } },
    order: ["a", "b"],
    tabs: [
      { id: "tab-1", title: "One", objectIds: ["a"], kind: "workflow", memory: { summary: "one summary" } },
      { id: "tab-2", title: "Two", objectIds: ["b"], kind: "domain" },
    ],
  },
  positions: { a: { x: 0, y: 0 }, b: { x: 200, y: 0 } },
});

describe("active tab versioning", () => {
  it("increments version and rejects stale expectedVersion", () => {
    const db = openDb(":memory:");
    const state = setActiveTab(db, "doc", "tab-1");
    assert.equal(state.version, 1);
    assert.equal(getActiveTabState(db, "doc").eventId, "tab-1");
    setActiveTab(db, "doc", "tab-2", 1);
    assert.equal(getActiveTab(db, "doc"), "tab-2");
    assert.throws(() => setActiveTab(db, "doc", null, 1), /version_conflict/);
  });
});

describe("tab memory and context budget", () => {
  it("stores memory and excludes full objects from All", () => {
    const base = snapshot();
    const next = updateTabMemory(base, "tab-1", {
      openQuestions: ["q1"],
      verified: ["test passed"],
      sourceRev: 5,
    });
    const tab = next.doc.tabs?.find(item => item.id === "tab-1");
    assert.equal(tab?.memory?.summary, "one summary");
    assert.deepEqual(tab?.memory?.openQuestions, ["q1"]);
    assert.equal(tab?.memory?.sourceRev, 5);
    const selected = tabContext(next, "tab-1");
    assert.equal(selected.objects.length, 1);
    assert.equal(selected.memory?.summary, "one summary");
    const all = tabContext(next, null);
    assert.equal(all.objects.length, 0);
    assert.equal(all.tabs?.length, 2);
    assert.equal(all.tabs?.[0]?.summary, "one summary");
  });
});

describe("decision memory", () => {
  it("records, searches and rejects secrets", () => {
    const root = mkdtempSync(join(tmpdir(), "st3-decisions-"));
    writeFileSync(join(root, "evidence.ts"), "export {};");
    const decision = recordDecision({
      title: "Use logical tabs",
      reason: "Preserve layout",
      decidedBy: "tester",
      scope: ["board"],
      alternatives: ["physical sections"],
      consequences: ["All keeps layout"],
      evidence: ["evidence.ts"],
    }, root);
    assert.equal(decision.id, "DEC-0001");
    assert.equal(listDecisions("layout", root)[0]?.id, "DEC-0001");
    assert.throws(() => recordDecision({
      title: "Bad",
      reason: "token=supersecretvalue",
      decidedBy: "tester",
      scope: [],
      alternatives: [],
      consequences: [],
      evidence: [],
    }, root), /secret/);
  });
});
