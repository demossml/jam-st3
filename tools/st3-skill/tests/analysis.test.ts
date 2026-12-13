import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import type { IBoardClient } from "../src/board/client";
import type { IBoardSnapshot } from "../src/protocol/types";
import { openDb } from "../src/db";
import { runAnalysis, applyFindings, diffAnalysis, getAnalysis } from "../src/analysis/run";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "t",
    objects: {
      a: { id: "a", kind: "rect", text: "BoardConflictError", color: "shape-gray-tint", provenance: { state: "implemented" } },
      b: { id: "b", kind: "rect", text: "missing ref", color: "shape-gray-tint", provenance: { state: "implemented", codeRefs: ["nope.ts"] } },
      c: { id: "c", kind: "rect", text: "new hypothesis", color: "shape-gray-tint", provenance: { state: "proposed" } },
    },
    connectors: [],
    sizes: { a: { width: 100, height: 60 }, b: { width: 100, height: 60 }, c: { width: 100, height: 60 } },
    order: ["a", "b", "c"],
    groups: [],
  },
  positions: { a: { x: 0, y: 0 }, b: { x: 200, y: 0 }, c: { x: 400, y: 0 } },
});

const fakeBoard = () => {
  const current = { value: snapshot() };
  const board: IBoardClient = {
    read: async () => ({ snapshot: current.value, rev: 1 }),
    write: async (_docId, mutate) => {
      current.value = mutate(current.value);
      return { rev: 2, snapshot: current.value };
    },
  };
  return { board, current };
};

describe("analysis", () => {
  it("finds missing refs, no codeRefs and no tests", async () => {
    const root = mkdtempSync(join(tmpdir(), "st3-analysis-"));
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "errors.ts"), "export class BoardConflictError extends Error {}\n");
    const { board } = fakeBoard();
    const db = openDb(":memory:");
    const result = await runAnalysis({
      board,
      db,
      codeRoots: [root],
      input: { docId: "d", codeRoots: [root], useLlm: false },
    });
    const titles = result.findings.map(finding => finding.title);
    assert.ok(titles.includes("Implemented block has no codeRefs"));
    assert.ok(titles.includes("codeRef points to missing file"));
    assert.ok(titles.includes("Hypothesis has no implementation"));
    assert.ok(result.findings.some(finding => finding.category === "tests"));
    const stored = getAnalysis(db, result.run.id);
    assert.equal(stored?.findings.length, result.findings.length);
    const again = await runAnalysis({ board, db, codeRoots: [root], input: { docId: "d", codeRoots: [root], useLlm: false } });
    assert.equal(again.run.stats.cached, 1);
  });

  it("applies findings as issue metadata without changing code", async () => {
    const root = mkdtempSync(join(tmpdir(), "st3-analysis-"));
    const { board, current } = fakeBoard();
    const db = openDb(":memory:");
    const result = await runAnalysis({
      board,
      db,
      codeRoots: [root],
      input: { docId: "d", codeRoots: [root], useLlm: false },
    });
    const applied = await applyFindings({ board, db, docId: "d", findings: result.findings });
    assert.ok(applied.applied > 0);
    assert.ok(current.value.doc.objects.a?.issue);
    assert.equal(current.value.doc.objects.a?.issue?.status, "open");
  });
});

describe("analysis apply and diff", () => {
  it("creates a board issue block for blockless findings", async () => {
    const { board, current } = fakeBoard();
    const db = openDb(":memory:");
    const result = await applyFindings({
      board,
      db,
      docId: "d",
      findings: [{
        id: "finding-x", runId: "run", category: "data", severity: "low", confidence: 0.6,
        title: "Storage not represented", detail: "d", recommendation: "r", evidence: [], blockIds: [], codeRefs: [], status: "open",
      }],
    });
    assert.equal(result.applied, 1);
    assert.ok(Object.keys(current.value.doc.objects).some(id => id.startsWith("st3/analysis/")));
  });

  it("creates proposed blocks in proposals mode", async () => {
    const { board, current } = fakeBoard();
    const db = openDb(":memory:");
    await applyFindings({
      board, db, docId: "d", mode: "proposals",
      findings: [{
        id: "finding-p", runId: "run", category: "data", severity: "low", confidence: 0.6,
        title: "Storage not represented", detail: "d", recommendation: "r", evidence: [], blockIds: [], codeRefs: [], status: "open",
      }],
    });
    const proposal = Object.values(current.value.doc.objects).find(object => object.id.startsWith("st3/proposal/"));
    assert.equal(proposal?.provenance?.state, "proposed");
  });

  it("reports persisting findings for the same run", async () => {
    const root = mkdtempSync(join(tmpdir(), "st3-analysis-"));
    const { board } = fakeBoard();
    const db = openDb(":memory:");
    const result = await runAnalysis({ board, db, codeRoots: [root], input: { docId: "d", codeRoots: [root], useLlm: false } });
    const diff = diffAnalysis(db, result.run.id, result.run.id);
    assert.equal(diff.added.length, 0);
    assert.equal(diff.removed.length, 0);
    assert.equal(diff.persisting.length, result.findings.length);
  });
});
