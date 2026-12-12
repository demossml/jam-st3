import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import type { IBoardClient } from "../src/board/client";
import {
  axisGap,
  elbowRoute,
  intersects,
  tooClose,
} from "../src/board/geometry";
import { findFreeOrigin } from "../src/board/pack";
import { callTool } from "../src/mcp/tools";

const empty = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "c",
    objects: {},
    connectors: [],
    sizes: {},
    order: [],
    groups: [],
  },
  positions: {},
});

const fakeBoard = () => {
  const current = { value: empty() };
  const board: IBoardClient = {
    read: async () => ({ snapshot: structuredClone(current.value), rev: 1 }),
    write: async (_docId, mutate) => {
      current.value = mutate(structuredClone(current.value));
      return { rev: 2, snapshot: current.value };
    },
  };
  return { board, current };
};

const box = (x: number, y: number, width = 100, height = 60) => ({
  x,
  y,
  width,
  height,
});

const diagram = (id: string) => ({
  id,
  nodes: [
    { id: "a", kind: "process", text: "A" },
    { id: "b", kind: "process", text: "B" },
  ],
  edges: [{ from: "a", to: "b" }],
});

describe("geometry", () => {
  it("detects intersections and minimum gaps", () => {
    assert.equal(intersects(box(0, 0), box(50, 20)), true);
    assert.equal(intersects(box(0, 0), box(160, 0)), false);
    assert.equal(tooClose(box(0, 0), box(160, 0)), false);
    assert.equal(tooClose(box(0, 0), box(140, 0)), true);
    const gap = axisGap(box(0, 0), box(160, 0));
    assert.equal(gap.x, 60);
  });
});

describe("findFreeOrigin", () => {
  it("places a new diagram away from occupied boxes", () => {
    const occupied = [box(0, 0, 300, 200)];
    const origin = findFreeOrigin(occupied, { width: 200, height: 100 }, 120);
    assert.equal(
      intersects({ ...origin, width: 200, height: 100 }, occupied[0]!),
      false,
    );
    assert.ok(origin.y >= 320 || origin.x >= 420);
  });
});

describe("diagram placement", () => {
  it("never puts a second diagram on top of the first", async () => {
    const { board, current } = fakeBoard();
    const context = { board, allowWrite: true };
    await callTool(context, "board_diagram", {
      docId: "d",
      runNonce: "m",
      diagram: diagram("one"),
    });
    await callTool(context, "board_diagram", {
      docId: "d",
      runNonce: "m",
      diagram: diagram("two"),
    });
    const ids = current.value.doc.order.filter(
      id => id.startsWith("one/") || id.startsWith("two/"),
    );
    const rects = ids.map(id => ({
      id,
      ...current.value.positions[id]!,
      ...current.value.doc.sizes[id]!,
    }));
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        assert.equal(intersects(rects[i]!, rects[j]!), false);
        assert.equal(tooClose(rects[i]!, rects[j]!), false);
      }
    }
  });
});

describe("align collision gate", () => {
  it("rejects an alignment that would overlap blocks", async () => {
    const { board, current } = fakeBoard();
    current.value = {
      doc: {
        version: 1,
        title: "c",
        objects: {
          a: { id: "a", kind: "rect", text: "A", color: "shape-gray-tint" },
          b: { id: "b", kind: "rect", text: "B", color: "shape-gray-tint" },
        },
        connectors: [],
        sizes: { a: { width: 120, height: 80 }, b: { width: 160, height: 64 } },
        order: ["a", "b"],
        groups: [],
      },
      positions: { a: { x: 0, y: 0 }, b: { x: 300, y: 40 } },
    };
    await assert.rejects(
      () =>
        callTool({ board, allowWrite: true }, "board_align", {
          docId: "d",
          ids: ["a", "b"],
          axis: "x",
          mode: "center",
        }),
      /rejected: overlap/,
    );
  });
});

describe("elbowRoute", () => {
  it("matches the renderer stub route for horizontal sides", () => {
    const route = elbowRoute(
      { x: 0, y: 0 },
      { x: 200, y: 100 },
      { x: 1, y: 0 },
      { x: -1, y: 0 },
    );
    assert.deepEqual(route, [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 200, y: 100 },
    ]);
  });
});
