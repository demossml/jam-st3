import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { openDb } from "../src/db";
import type { IBoardClient } from "../src/board/client";
import type { IBoardSnapshot } from "../src/protocol/types";
import { runAnalysis } from "../src/analysis/run";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "fix",
    objects: {
      a: {
        id: "a",
        kind: "rect",
        text: "value",
        color: "shape-gray-tint",
        provenance: { state: "implemented", codeRefs: [] },
      },
    },
    connectors: [],
    sizes: { a: { width: 200, height: 64 } },
    order: ["a"],
    groups: [],
  },
  positions: { a: { x: 0, y: 0 } },
});

describe("analysis fix e2e", () => {
  it("removes the missing-test finding after a test is added", async () => {
    const root = mkdtempSync(join(tmpdir(), "st3-fix-e2e-"));
    writeFileSync(join(root, "target.ts"), "export const value = 1;\n");
    const db = openDb(":memory:");
    const current = { value: snapshot() };
    current.value.doc.objects.a!.provenance = {
      state: "implemented",
      codeRefs: ["target.ts#value"],
    };
    const board: IBoardClient = {
      read: async () => ({ snapshot: current.value, rev: 1 }),
      write: async (_docId, mutate) => {
        current.value = mutate(current.value);
        return { rev: 2, snapshot: current.value };
      },
    };
    const first = await runAnalysis({
      board,
      db,
      codeRoots: [root],
      input: { docId: "doc", codeRoots: [root], useLlm: false },
    });
    assert.ok(first.findings.some(item => item.title.includes("matching test")));
    writeFileSync(join(root, "target.test.ts"), "export function valueTest() { return 1; }\n");
    const second = await runAnalysis({
      board,
      db,
      codeRoots: [root],
      input: { docId: "doc", codeRoots: [root], useLlm: false },
    });
    assert.equal(second.findings.some(item => item.title.includes("matching test")), false);
  });
});
