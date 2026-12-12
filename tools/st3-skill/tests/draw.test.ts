import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import {
  autoSides,
  buildScene,
  normalizeShapeKind,
  parseDrawRequest,
  resolveColor,
  resolveSize,
  textWidth,
  type IDrawItem,
  type IDrawRequest,
} from "../src/board/draw";

const snapshot = (): IBoardSnapshot => ({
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

const request = (
  items: IDrawItem[],
  extra: Partial<IDrawRequest> = {},
): IDrawRequest => ({
  origin: { x: 0, y: 0 },
  layout: "none",
  gap: 40,
  items,
  ...extra,
});

const note = (
  id: string,
  text = "x",
  extra: Partial<IDrawItem> = {},
): IDrawItem => ({ id, kind: "note", text, ...extra });

const arrow = (
  from: string | number,
  to: string | number,
  extra: Partial<IDrawItem> = {},
): IDrawItem => ({ kind: "arrow", from, to, ...extra });

describe("draw kinds", () => {
  it("maps aliases and rejects unknown kinds", () => {
    assert.equal(normalizeShapeKind("note"), "sticky");
    assert.equal(normalizeShapeKind("box"), "rect");
    assert.equal(normalizeShapeKind("circle"), "ellipse");
    assert.equal(normalizeShapeKind("label"), "text");
    assert.equal(normalizeShapeKind("diamond"), "diamond");
    assert.throws(() => normalizeShapeKind("blob"), /unknown kind "blob"/);
  });

  it("checks colors against the palette of the kind", () => {
    assert.equal(resolveColor("sticky"), "sticker-yellow");
    assert.equal(resolveColor("rect"), "shape-blue-tint");
    assert.equal(resolveColor("text"), "blue");
    assert.equal(resolveColor("rect", "shape-red"), "shape-red");
    assert.throws(() => resolveColor("sticky", "shape-red"), /sticker id/);
    assert.throws(() => resolveColor("rect", "sticker-red"), /shape id/);
  });
});

describe("draw sizes", () => {
  it("uses s/m/l presets and snaps to 8px", () => {
    assert.deepEqual(resolveSize("sticky", { kind: "sticky" }), {
      width: 200,
      height: 200,
    });
    assert.deepEqual(resolveSize("rect", { kind: "rect", size: "s" }), {
      width: 120,
      height: 64,
    });
    assert.deepEqual(
      resolveSize("diamond", { kind: "diamond", width: 204, height: 99 }),
      { width: 208, height: 96 },
    );
    assert.deepEqual(resolveSize("text", { kind: "text", text: "hi" }), {
      width: textWidth("hi"),
      height: 48,
    });
  });

  it("keeps a preset for every kind", () => {
    for (const kind of [
      "sticky",
      "rect",
      "ellipse",
      "diamond",
      "text",
      "section",
    ] as const) {
      assert.ok(resolveSize(kind, { kind }).width > 0);
    }
  });
});

const rectOf = (
  id: string,
  text: string,
  width: number,
  height: number,
): IDrawItem => ({
  id,
  kind: "rect",
  text,
  size: { width, height },
});

const places = (scene: ReturnType<typeof buildScene>) =>
  scene.objects.map(object => object.position);

describe("draw layout rows and columns", () => {
  it("lays rows out with vertical centering", () => {
    const scene = buildScene(
      snapshot(),
      request([note("a"), rectOf("b", "b", 120, 64), note("c")], {
        layout: "row",
        gap: 40,
      }),
    );
    assert.deepEqual(places(scene), [
      { x: 0, y: 0 },
      { x: 240, y: 72 },
      { x: 400, y: 0 },
    ]);
  });

  it("lays columns out with horizontal centering", () => {
    const scene = buildScene(
      snapshot(),
      request(
        [note("a", "a", { size: { width: 120, height: 120 } }), note("b", "b")],
        {
          layout: "column",
          gap: 24,
        },
      ),
    );
    assert.deepEqual(places(scene), [
      { x: 40, y: 0 },
      { x: 0, y: 144 },
    ]);
  });
});

describe("draw layout grid and overrides", () => {
  it("fills a grid row by row", () => {
    const items = Array.from({ length: 4 }, (_, index) =>
      rectOf(`r${index}`, `r${index}`, 120, 64),
    );
    const scene = buildScene(
      snapshot(),
      request(items, { layout: "grid", gap: 16 }),
    );
    assert.deepEqual(places(scene), [
      { x: 0, y: 0 },
      { x: 136, y: 0 },
      { x: 0, y: 80 },
      { x: 136, y: 80 },
    ]);
  });

  it("lets explicit coordinates win over layout", () => {
    const scene = buildScene(
      snapshot(),
      request([note("a", "a", { x: 400, y: 400 })], { layout: "row" }),
    );
    assert.deepEqual(scene.objects[0].position, { x: 400, y: 400 });
  });
});

describe("draw arrow defaults", () => {
  it("draws arrows as connectors with an arrow cap", () => {
    const scene = buildScene(
      snapshot(),
      request([note("a", "1 + 1"), note("b", "= 2"), arrow("a", "b")]),
    );
    assert.deepEqual(scene.connectors[0], {
      id: "c-1",
      from: { objectId: "a", side: "e" },
      to: { objectId: "b", side: "w" },
      join: "straight",
      start: "none",
      end: "arrow",
      dash: "solid",
      color: "shape-gray",
      label: undefined,
    });
  });

  it("accepts indexes, explicit sides, labels and dashes", () => {
    const scene = buildScene(
      snapshot(),
      request([
        note("a"),
        note("b"),
        arrow(0, 1, {
          fromSide: "s",
          toSide: "n",
          join: "elbow",
          cap: "none",
          label: "next",
          dashed: true,
        }),
      ]),
    );
    const connector = scene.connectors[0];
    assert.equal(connector.from.side, "s");
    assert.equal(connector.to.side, "n");
    assert.equal(connector.join, "elbow");
    assert.equal(connector.end, "none");
    assert.equal(connector.label, "next");
    assert.equal(connector.dash, "dashed");
  });
});

describe("draw arrow sides", () => {
  it("picks sides from the relative position", () => {
    const size = { width: 100, height: 100 };
    assert.deepEqual(
      autoSides(
        { position: { x: 0, y: 0 }, size },
        { position: { x: 0, y: 200 }, size },
      ),
      { from: "s", to: "n" },
    );
    assert.deepEqual(
      autoSides(
        { position: { x: 300, y: 0 }, size },
        { position: { x: 0, y: 20 }, size },
      ),
      { from: "w", to: "e" },
    );
  });

  it("rejects unknown targets and bad sides", () => {
    assert.throws(
      () => buildScene(snapshot(), request([note("a"), arrow("a", "ghost")])),
      /unknown object "ghost"/,
    );
    assert.throws(
      () =>
        buildScene(
          snapshot(),
          request([
            note("a"),
            note("b"),
            { kind: "arrow", from: 0, to: 1, fromSide: "up" },
          ]),
        ),
      /fromSide must be one of/,
    );
  });
});

describe("draw ids and origin", () => {
  it("suffixes ids that already exist", () => {
    const base = snapshot();
    base.doc.objects["d-sticky-1"] = {
      id: "d-sticky-1",
      kind: "sticky",
      text: "old",
      color: "sticker-yellow",
    };
    base.doc.sizes["d-sticky-1"] = { width: 200, height: 200 };
    base.positions["d-sticky-1"] = { x: 0, y: 0 };
    base.doc.order.push("d-sticky-1");
    const scene = buildScene(base, request([{ kind: "note", text: "new" }]));
    assert.equal(scene.objects[0].id, "d-sticky-1-2");
  });

  it("anchors auto origin below the existing content", () => {
    const base = snapshot();
    base.doc.objects.old = {
      id: "old",
      kind: "sticky",
      text: "x",
      color: "sticker-yellow",
    };
    base.doc.sizes.old = { width: 200, height: 200 };
    base.positions.old = { x: 0, y: 100 };
    base.doc.order.push("old");
    const scene = buildScene(
      base,
      request([{ kind: "note", text: "new" }], { origin: "auto" }),
    );
    assert.deepEqual(scene.objects[0].position, { x: 0, y: 384 });
  });
});

describe("draw request parsing", () => {
  it("requires a non-empty shapes array", () => {
    assert.throws(() => parseDrawRequest({ shapes: [] }), /at least one/);
    assert.throws(() => parseDrawRequest({}), /at least one/);
  });

  it("caps the batch at 32 items", () => {
    const shapes = Array.from({ length: 33 }, () => ({ kind: "note" }));
    assert.throws(() => parseDrawRequest({ shapes }), /at most 32/);
  });

  it("validates layout, gap and origin", () => {
    assert.throws(
      () => parseDrawRequest({ shapes: [{ kind: "note" }], layout: "spiral" }),
      /unknown layout/,
    );
    assert.throws(
      () => parseDrawRequest({ shapes: [{ kind: "note" }], gap: 500 }),
      /gap must be within/,
    );
    assert.throws(
      () => parseDrawRequest({ shapes: [{ kind: "note" }], origin: { x: 1 } }),
      /origin must be/,
    );
  });

  it("defaults to auto origin, no layout and a 40px gap", () => {
    const parsed = parseDrawRequest({ shapes: [{ kind: "note" }] });
    assert.equal(parsed.origin, "auto");
    assert.equal(parsed.layout, "none");
    assert.equal(parsed.gap, 40);
  });
});
