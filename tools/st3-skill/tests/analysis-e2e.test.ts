import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { openDb } from "../src/db";
import type { IBoardClient } from "../src/board/client";
import type { IBoardSnapshot } from "../src/protocol/types";
import { applyAutoRefs, applyFindings, diffAnalysis, runAnalysis } from "../src/analysis/run";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "app",
    objects: {
      a: { id: "a", kind: "rect", text: "Worker", color: "shape-gray-tint", provenance: { state: "implemented" } },
    },
    connectors: [],
    sizes: { a: { width: 200, height: 64 } },
    order: ["a"],
    groups: [],
  },
  positions: { a: { x: 0, y: 0 } },
});

const board = () => {
  const current = { value: snapshot() };
  const client: IBoardClient = {
    read: async () => ({ snapshot: current.value, rev: 5 }),
    write: async (_docId, mutate) => {
      current.value = mutate(current.value);
      return { rev: 6, snapshot: current.value };
    },
  };
  return { client, current };
};

describe("analysis e2e", () => {
  it("runs analysis, applies issues/proposals and diffs runs", async () => {
    const root = mkdtempSync(join(tmpdir(), "st3-analysis-e2e-"));
    writeFileSync(join(root, "worker.ts"), "export function worker() { return 1; }\n");
    const db = openDb(":memory:");
    const { client, current } = board();
    const result = await runAnalysis({
      board: client,
      db,
      codeRoots: [root],
      input: { docId: "doc", codeRoots: [root], useLlm: false },
    });
    assert.ok(result.findings.length > 0);
    const cachedRun = await runAnalysis({ board: client, db, codeRoots: [root], input: { docId: "doc", codeRoots: [root], useLlm: false } });
    assert.equal(cachedRun.run.stats.cached, 1);
    const cachedDiff = diffAnalysis(db, result.run.id, cachedRun.run.id);
    assert.equal(cachedDiff.added.length, 0);
    assert.equal(cachedDiff.removed.length, 0);
    assert.ok(cachedDiff.persisting.length > 0);
    const refs = await applyAutoRefs({ board: client, codeRoots: [root], docId: "doc" });
    assert.deepEqual(refs.updated, ["a"]);
    assert.ok(current.value.doc.objects.a?.provenance?.codeRefs?.length);
    await applyFindings({ board: client, db, docId: "doc", findings: result.findings, mode: "issues" });
    assert.equal(current.value.doc.objects.a?.issue?.status, "open");
    await applyFindings({ board: client, db, docId: "doc", findings: result.findings, mode: "proposals" });
    assert.ok(current.value.doc.objects[`st3/proposal/${result.findings[0]!.id}`]);
    const second = await runAnalysis({
      board: client,
      db,
      codeRoots: [root],
      input: { docId: "doc", codeRoots: [root], useLlm: false },
    });
    assert.notEqual(second.run.id, result.run.id);
    assert.equal(second.run.stats.cached, undefined);
    assert.ok(second.run.stats.files > 0);
  });
});
