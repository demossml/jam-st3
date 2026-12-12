import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import type { IBoardClient } from "../src/board/client";
import { openDb } from "../src/db";
import { callTool } from "../src/mcp/tools";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "v",
    objects: {
      "d/start": {
        id: "d/start",
        kind: "ellipse",
        text: "Старт",
        color: "shape-gray-tint",
      },
      "d/work": {
        id: "d/work",
        kind: "rect",
        text: "Работа",
        color: "shape-gray-tint",
      },
    },
    connectors: [],
    sizes: {
      "d/start": { width: 160, height: 64 },
      "d/work": { width: 160, height: 64 },
    },
    order: ["d/start", "d/work"],
    groups: [],
  },
  positions: {
    "d/start": { x: 0, y: 0 },
    "d/work": { x: 0, y: 100 },
  },
});

const fakeBoard = (value = snapshot()) => {
  let writes = 0;
  const current = { value };
  const board: IBoardClient = {
    read: async () => ({ snapshot: structuredClone(current.value), rev: 1 }),
    write: async (_docId, mutate) => {
      writes += 1;
      current.value = mutate(structuredClone(current.value));
      return { rev: 2, snapshot: current.value };
    },
  };
  return { board, current, writes: () => writes };
};

describe("board_validate", () => {
  it("reports issues without writing", async () => {
    const { board, writes } = fakeBoard();
    const result = (await callTool(
      { board, allowWrite: true, db: openDb(":memory:") },
      "board_validate",
      { docId: "d", diagramId: "d" },
    )) as { issues: Array<{ code: string }> };
    assert.ok(result.issues.some(issue => issue.code === "E104"));
    assert.equal(writes(), 0);
  });
});

describe("mutation validation", () => {
  it("marks broken blocks and returns the issues", async () => {
    const { board, current } = fakeBoard();
    const result = (await callTool(
      { board, allowWrite: true, db: openDb(":memory:") },
      "board_connect",
      {
        docId: "d",
        runNonce: "m",
        diagramId: "d",
        edges: [{ from: "d/start", to: "d/work" }],
      },
    )) as { validation: Array<{ code: string }> };
    assert.ok(result.validation.some(issue => issue.code === "E104"));
    assert.ok(current.value.doc.objects["st3/diagnostics-note"]);
  });

  it("skips marking when validate is false", async () => {
    const { board, current } = fakeBoard();
    const result = (await callTool(
      { board, allowWrite: true, db: openDb(":memory:") },
      "board_connect",
      {
        docId: "d",
        runNonce: "m",
        diagramId: "d",
        validate: false,
        edges: [{ from: "d/start", to: "d/work" }],
      },
    )) as { validation: unknown[] };
    assert.deepEqual(result.validation, []);
    assert.equal(current.value.doc.objects["st3/diagnostics-note"], undefined);
  });
});
