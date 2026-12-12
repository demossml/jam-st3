import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import type { IScene } from "../src/board/draw";
import {
  applyPatch,
  applyScene,
  clearTargets,
  emptySnapshot,
  removeObjects,
} from "../src/board/snapshot";

const board = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "b",
    objects: {},
    connectors: [],
    sizes: {},
    order: [],
    groups: [],
  },
  positions: {},
});

const place = (
  snapshot: IBoardSnapshot,
  id: string,
  kind: "section" | "sticky",
  text: string,
  color: string,
  x: number,
  y: number,
  width: number,
  height: number,
) => {
  snapshot.doc.objects[id] = { id, kind, text, color };
  snapshot.doc.sizes[id] = { width, height };
  snapshot.positions[id] = { x, y };
  snapshot.doc.order.push(id);
};

const seeded = (): IBoardSnapshot => {
  const snapshot = board();
  place(snapshot, "sec", "section", "[T3] plan", "#eee", 0, 0, 600, 400);
  place(snapshot, "a", "sticky", "1 + 1", "sticker-yellow", 40, 40, 200, 200);
  place(snapshot, "b", "sticky", "= 2", "sticker-green", 280, 40, 200, 200);
  place(
    snapshot,
    "far",
    "sticky",
    "outside",
    "sticker-blue",
    2000,
    40,
    200,
    200,
  );
  snapshot.doc.objects.a.align = "center";
  snapshot.doc.connectors = [
    {
      id: "c-1",
      from: { objectId: "a", side: "e" },
      to: { objectId: "b", side: "w" },
    },
    {
      id: "c-2",
      from: { objectId: "b", side: "s" },
      to: { objectId: "far", side: "n" },
    },
  ];
  snapshot.doc.groups = [{ id: "g1", objectIds: ["a", "b"] }];
  return snapshot;
};

describe("snapshot patches", () => {
  it("keeps geometry and fields when a patch only changes text", () => {
    const next = applyPatch(seeded(), { id: "a", text: "[done] 1 + 1" });
    assert.deepEqual(next.positions.a, { x: 40, y: 40 });
    assert.deepEqual(next.doc.sizes.a, { width: 200, height: 200 });
    assert.equal(next.doc.objects.a.text, "[done] 1 + 1");
    assert.equal(next.doc.objects.a.color, "sticker-yellow");
    assert.equal(next.doc.objects.a.align, "center");
  });

  it("moves a block when geometry is given", () => {
    const next = applyPatch(seeded(), { id: "a", x: 800, y: 900 });
    assert.deepEqual(next.positions.a, { x: 800, y: 900 });
    assert.deepEqual(next.doc.sizes.a, { width: 200, height: 200 });
  });

  it("changes kind and color together", () => {
    const next = applyPatch(seeded(), {
      id: "a",
      kind: "ellipse",
      color: "shape-yellow-tint",
    });
    assert.equal(next.doc.objects.a.kind, "ellipse");
    assert.equal(next.doc.objects.a.color, "shape-yellow-tint");
  });

  it("creates missing objects with defaults", () => {
    const next = applyPatch(seeded(), { id: "fresh", text: "hi" });
    assert.deepEqual(next.positions.fresh, { x: 0, y: 0 });
    assert.deepEqual(next.doc.sizes.fresh, { width: 200, height: 64 });
    assert.equal(next.doc.objects.fresh.color, "sticker-yellow");
    assert.ok(next.doc.order.includes("fresh"));
  });

  it("rejects colors from the wrong palette", () => {
    assert.throws(
      () => applyPatch(seeded(), { id: "a", color: "shape-red" }),
      /sticker id/,
    );
  });
});

describe("snapshot deletes", () => {
  it("removes objects with their connectors and group entries", () => {
    const next = removeObjects(seeded(), ["b"]);
    assert.equal(next.doc.objects.b, undefined);
    assert.equal(next.doc.order.includes("b"), false);
    assert.deepEqual(
      next.doc.connectors.map(connector => connector.id),
      [],
    );
    assert.deepEqual(next.doc.groups, [{ id: "g1", objectIds: ["a"] }]);
    assert.deepEqual(next.positions.a, { x: 40, y: 40 });
  });

  it("keeps connectors between surviving objects", () => {
    const next = removeObjects(seeded(), ["far"]);
    assert.deepEqual(
      next.doc.connectors.map(connector => connector.id),
      ["c-1"],
    );
  });

  it("scopes clearing to the [T3] section", () => {
    const snapshot = seeded();
    assert.deepEqual(clearTargets(snapshot, "section"), ["a", "b"]);
    assert.deepEqual(clearTargets(snapshot, "all"), ["sec", "a", "b", "far"]);
    const next = removeObjects(snapshot, clearTargets(snapshot, "section"));
    assert.deepEqual(next.doc.order, ["sec", "far"]);
    assert.equal(next.doc.connectors.length, 0);
  });
});

const expressionScene: IScene = {
  objects: [
    {
      id: "x",
      kind: "rect",
      text: "op",
      color: "shape-blue-tint",
      position: { x: 0, y: 0 },
      size: { width: 120, height: 64 },
    },
    {
      id: "y",
      kind: "sticky",
      text: "res",
      color: "sticker-yellow",
      position: { x: 200, y: 0 },
      size: { width: 200, height: 200 },
    },
  ],
  connectors: [
    {
      id: "c-1",
      from: { objectId: "x", side: "e" },
      to: { objectId: "y", side: "w" },
      end: "arrow",
    },
  ],
};

describe("scene application", () => {
  it("writes objects then connectors", () => {
    const next = applyScene(board(), expressionScene);
    assert.deepEqual(next.doc.order, ["x", "y"]);
    assert.equal(next.doc.connectors[0].end, "arrow");
  });

  it("refuses connectors to missing objects", () => {
    assert.throws(
      () =>
        applyScene(emptySnapshot(), {
          objects: [],
          connectors: [
            {
              id: "c-1",
              from: { objectId: "ghost", side: "e" },
              to: { objectId: "ghost", side: "w" },
            },
          ],
        }),
      /missing object/,
    );
  });
});
