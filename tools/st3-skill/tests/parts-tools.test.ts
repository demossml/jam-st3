import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import type { IBoardClient } from "../src/board/client";
import { callTool } from "../src/mcp/tools";

const base = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "b",
    objects: {
      a: { id: "a", kind: "sticky", text: "A", color: "sticker-yellow" },
      b: { id: "b", kind: "rect", text: "B", color: "shape-gray-tint" },
      c: { id: "c", kind: "rect", text: "C", color: "shape-blue-tint" },
    },
    connectors: [],
    sizes: {
      a: { width: 120, height: 80 },
      b: { width: 160, height: 64 },
      c: { width: 160, height: 64 },
    },
    order: ["a", "b", "c"],
    groups: [],
  },
  positions: {
    a: { x: 0, y: 0 },
    b: { x: 300, y: 200 },
    c: { x: 120, y: 400 },
  },
});

const fakeBoard = (snapshot = base()) => {
  const current = { value: snapshot };
  const board: IBoardClient = {
    read: async () => ({ snapshot: structuredClone(current.value), rev: 5 }),
    write: async (_docId, mutate) => {
      current.value = mutate(structuredClone(current.value));
      return { rev: 6, snapshot: current.value };
    },
  };
  return { board, current };
};

const context = (board: IBoardClient) => ({ board, allowWrite: true });
const copyObjects = (snapshot: IBoardSnapshot) =>
  structuredClone(snapshot.doc.objects);

describe("board_connect", () => {
  it("adds only connectors and keeps objects intact", async () => {
    const { board, current } = fakeBoard();
    const before = copyObjects(current.value);
    const beforePositions = structuredClone(current.value.positions);
    await callTool(context(board), "board_connect", {
      docId: "d",
      runNonce: "manual",
      diagramId: "g",
      edges: [{ from: "a", to: "b", label: "next" }],
    });
    assert.equal(current.value.doc.connectors.length, 1);
    assert.equal(current.value.doc.connectors[0]?.id, "g/edge-a--b");
    assert.deepEqual(current.value.doc.objects, before);
    assert.deepEqual(current.value.positions, beforePositions);
  });
});

describe("board_align", () => {
  it("moves only positions and centres on x", async () => {
    const { board, current } = fakeBoard();
    const before = copyObjects(current.value);
    await callTool(context(board), "board_align", {
      docId: "d",
      ids: ["a", "b", "c"],
      axis: "x",
      mode: "center",
    });
    const centers = ["a", "b", "c"].map(
      id =>
        current.value.positions[id]!.x + current.value.doc.sizes[id]!.width / 2,
    );
    assert.equal(new Set(centers.map(value => Math.round(value))).size, 1);
    assert.deepEqual(current.value.doc.objects, before);
    assert.equal(current.value.doc.sizes.a?.width, 120);
  });
});

describe("board_patch_parts and delete", () => {
  it("changes text only and deletes only explicit ids", async () => {
    const { board, current } = fakeBoard();
    const positionsBefore = structuredClone(current.value.positions);
    await callTool(context(board), "board_patch_parts", {
      docId: "d",
      parts: [{ id: "b", text: "renamed" }],
    });
    assert.equal(current.value.doc.objects.b?.text, "renamed");
    assert.equal(current.value.doc.objects.b?.color, "shape-gray-tint");
    assert.deepEqual(current.value.positions, positionsBefore);

    await callTool(context(board), "board_delete_parts", {
      docId: "d",
      runNonce: "manual",
      ids: ["c"],
    });
    assert.equal(current.value.doc.objects.c, undefined);
    assert.deepEqual(current.value.doc.order, ["a", "b"]);
  });
});

describe("board_layout", () => {
  it("repositions a diagram without touching content", async () => {
    const snapshot = base();
    const ids = ["g/a", "g/b"];
    for (const id of ids) {
      const source = id.slice(2);
      snapshot.doc.objects[id] = {
        ...snapshot.doc.objects[source]!,
        id,
      };
      snapshot.doc.sizes[id] = { ...snapshot.doc.sizes[source]! };
      snapshot.positions[id] = {
        x: snapshot.positions[source]!.x,
        y: snapshot.positions[source]!.y,
      };
      delete snapshot.doc.objects[source];
      delete snapshot.doc.sizes[source];
      delete snapshot.positions[source];
    }
    snapshot.doc.order = ids;
    const { board, current } = fakeBoard(snapshot);
    const before = copyObjects(current.value);
    await callTool(context(board), "board_layout", {
      docId: "d",
      diagramId: "g",
      layout: "column",
    });
    assert.deepEqual(current.value.doc.objects, before);
    const centre = (id: string) =>
      current.value.positions[id]!.x + current.value.doc.sizes[id]!.width / 2;
    assert.equal(Math.round(centre("g/a")), Math.round(centre("g/b")));
  });
});
