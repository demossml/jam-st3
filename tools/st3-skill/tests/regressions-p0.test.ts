import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { openDb } from "../src/db";
import type { IBoardSnapshot } from "../src/protocol/types";
import type { IBoardClient } from "../src/board/client";
import { listTabs, readTabs, reconcileTabs, clusterTabs } from "../src/board/tabs";
import { splitSections } from "../src/board/sections";
import { applyAutoRefs, runAnalysis } from "../src/analysis/run";
import { buildTestIndex } from "../src/analysis/test-index";
import { extractRulesDiagnostics } from "../src/analysis/rules-extract";
import { callTool } from "../src/mcp/tools";

const base = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "p0",
    objects: {
      a: { id: "a", kind: "rect", text: "A", color: "x", provenance: { state: "implemented" } },
      b: { id: "b", kind: "rect", text: "B", color: "x" },
    },
    connectors: [],
    sizes: { a: { width: 100, height: 40 }, b: { width: 100, height: 40 } },
    order: ["a", "b"],
    tabs: [],
  },
  positions: { a: { x: 0, y: 0 }, b: { x: 300, y: 0 } },
});

const memBoard = (snapshot: IBoardSnapshot) => {
  const current = { value: structuredClone(snapshot) };
  const board: IBoardClient = {
    read: async () => ({ snapshot: current.value, rev: 7 }),
    write: async (_docId, mutate) => {
      current.value = mutate(current.value);
      return { rev: 8, snapshot: current.value };
    },
  };
  return { board, current };
};

describe("P0 tabs", () => {
  it("reconciles stale, duplicate and empty tabs", () => {
    const s = base();
    s.doc.tabs = [
      { id: "t1", title: "One", objectIds: ["a", "missing", "a"] },
      { id: "t2", title: "Empty", objectIds: ["missing"] },
      { id: "t1", title: "Dup", objectIds: ["b"] },
    ];
    const result = reconcileTabs(s);
    assert.deepEqual(result.tabs, [{ id: "t1", title: "One", objectIds: ["a"] }]);
    assert.deepEqual(result.diagnostics.removedObjects, ["missing", "a", "missing"]);
    assert.deepEqual(result.diagnostics.emptyTabs, ["t2"]);
    assert.deepEqual(result.diagnostics.duplicateTabs, ["t1"]);
    assert.deepEqual(readTabs(s), result.tabs);
    assert.deepEqual(listTabs(s).map(tab => tab.id), ["t1"]);
  });

  it("rejects invalid maxObjectsPerTab and caps tabs at 24", () => {
    assert.throws(() => clusterTabs(base(), 0));
    const s = base();
    for (let index = 0; index < 40; index += 1) {
      const id = `p${index}/x`;
      s.doc.objects[id] = { id, kind: "rect", text: id, color: "x" };
      s.doc.sizes[id] = { width: 10, height: 10 };
      s.positions[id] = { x: index * 20, y: 0 };
      s.doc.order.push(id);
    }
    assert.ok(clusterTabs(s, 1).length <= 24);
  });

  it("rejects duplicate object ids across split groups", () => {
    assert.throws(() => splitSections(base(), [
      { title: "A", objectIds: ["a"] },
      { title: "B", objectIds: ["a", "b"] },
    ]));
  });

  it("activates only existing tabs", async () => {
    const s = base();
    s.doc.tabs = [{ id: "t1", title: "One", objectIds: ["a"] }];
    const { board } = memBoard(s);
    const db = openDb(":memory:");
    const context = { board, db, allowWrite: true, codeRoots: [] };
    await callTool(context as never, "board_tab_activate", { docId: "d", tabId: "t1" });
    await assert.rejects(() => callTool(context as never, "board_tab_activate", { docId: "d", tabId: "nope" }));
  });

  it("clear resets tabs", async () => {
    const s = base();
    s.doc.tabs = [{ id: "t1", title: "One", objectIds: ["a"] }];
    const { board, current } = memBoard(s);
    const db = openDb(":memory:");
    await callTool({ board, db, allowWrite: true } as never, "board_clear", { docId: "d", runNonce: "x", scope: "all" });
    assert.deepEqual(current.value.doc.tabs, []);
  });
});

describe("P0 analysis/codeRefs", () => {
  it("accepts file-only refs and returns apply diagnostics", async () => {
    const root = mkdtempSync(join(tmpdir(), "st3-p0-refs-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "a.ts"), "export function a() { return 1; }\n");
    const s = base();
    s.doc.objects.a!.text = "codeRefs: src/a.ts\nA";
    const { board, current } = memBoard(s);
    const db = openDb(":memory:");
    await callTool({ board, db, allowWrite: true, codeRoots: [root] } as never, "board_set_code_refs", {
      docId: "d", objectIds: ["a"], codeRefs: ["src/a.ts"],
    });
    assert.deepEqual(current.value.doc.objects.a?.provenance?.codeRefs, ["src/a.ts"]);
    const result = await applyAutoRefs({ board, codeRoots: [root], docId: "d" });
    assert.equal(result.scanned, 2);
    assert.ok(Array.isArray(result.skipped));
    assert.ok(result.skipped.some(item => item.id === "a" && item.reason === "already has codeRefs"));
  });

  it("invalidates cache when provenance changes and reports no_code", async () => {
    const root = mkdtempSync(join(tmpdir(), "st3-p0-cache-"));
    writeFileSync(join(root, "a.ts"), "export function a() { return 1; }\n");
    const s = base();
    s.doc.objects.a!.text = "codeRefs: a.ts#a\nA";
    const { board } = memBoard(s);
    const db = openDb(":memory:");
    const first = await runAnalysis({ board, db, codeRoots: [root], input: { docId: "d", codeRoots: [root], rootObjectIds: ["a", "b"], useLlm: false } });
    assert.equal(first.run.stats.files, 0);
    assert.ok(first.findings.some(f => f.title === "No code refs resolved"));
    await callTool({ board, db, allowWrite: true, codeRoots: [root] } as never, "board_set_code_refs", {
      docId: "d", objectIds: ["a"], codeRefs: ["a.ts#a"],
    });
    const second = await runAnalysis({ board, db, codeRoots: [root], input: { docId: "d", codeRoots: [root], rootObjectIds: ["a", "b"], useLlm: false } });
    assert.notEqual(second.run.id, first.run.id);
    assert.equal(second.run.stats.cached, undefined);
    assert.ok(second.run.stats.files > 0);
  });

  it("keeps missing-ref findings tied to their own block", async () => {
    const root = mkdtempSync(join(tmpdir(), "st3-p0-missing-"));
    const s = base();
    s.doc.objects.a!.provenance = { state: "implemented", codeRefs: ["missing-a.ts#a"] };
    s.doc.objects.b!.provenance = { state: "implemented", codeRefs: ["missing-b.ts#b"] };
    const { board } = memBoard(s);
    const db = openDb(":memory:");
    const result = await runAnalysis({ board, db, codeRoots: [root], input: { docId: "d", codeRoots: [root], useLlm: false } });
    const missing = result.findings.filter(f => f.title === "codeRef points to missing file");
    for (const finding of missing) {
      assert.equal(finding.blockIds.length, 1);
      const evidence = finding.evidence.find((item): item is { kind: "block"; objectId: string; text: string } => item.kind === "block");
      assert.equal(finding.blockIds[0], evidence?.objectId);
    }
  });
});

describe("P0 test index and rules", () => {
  it("root-qualifies duplicate rel paths and skips it.each brackets", () => {
    const a = mkdtempSync(join(tmpdir(), "st3-root-a-"));
    const b = mkdtempSync(join(tmpdir(), "st3-root-b-"));
    for (const root of [a, b]) {
      mkdirSync(join(root, "tests"));
      writeFileSync(join(root, "tests", "a.test.ts"), "it.each([1,2])('x', () => {}); it('same', () => {});\n");
    }
    const tests = buildTestIndex([a, b]);
    const ids = new Set(tests.map(test => test.id));
    assert.equal(ids.size, tests.length);
    assert.ok(tests.every(test => test.name !== "["));
    assert.equal(tests.filter(test => test.name === "same").length, 2);
  });

  it("returns diagnostics for descriptive blocks", () => {
    const s = base();
    s.doc.objects.a!.text = "just a description";
    const result = extractRulesDiagnostics(s, ["a", "missing"], "d");
    assert.equal(result.blocksScanned, 2);
    assert.equal(result.drafts.length, 0);
    assert.ok(result.skipped.some(item => item.id === "a" && /RULE/.test(item.reason)));
    assert.ok(result.skipped.some(item => item.id === "missing"));
  });
});
