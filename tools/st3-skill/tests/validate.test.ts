import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { validateBoard, validateDiagram } from "../src/board/validate";

type INode = {
  id: string;
  kind: "sticky" | "rect" | "ellipse" | "diamond" | "section" | "text";
  text: string;
};
type IEdge = { id: string; from: string; to: string; label?: string };

const build = (nodes: INode[], edges: IEdge[] = []): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "v",
    objects: Object.fromEntries(
      nodes.map(node => [
        node.id,
        {
          id: node.id,
          kind: node.kind,
          text: node.text,
          color: "shape-gray-tint",
        },
      ]),
    ),
    connectors: edges.map(edge => ({
      id: edge.id,
      from: { objectId: edge.from, side: "s" as const },
      to: { objectId: edge.to, side: "n" as const },
      join: "elbow" as const,
      start: "none" as const,
      end: "arrow" as const,
      label: edge.label,
    })),
    sizes: Object.fromEntries(
      nodes.map(node => [node.id, { width: 160, height: 64 }]),
    ),
    order: nodes.map(node => node.id),
    groups: [],
  },
  positions: Object.fromEntries(
    nodes.map((node, index) => [node.id, { x: 0, y: index * 200 }]),
  ),
});

const codes = (snapshot: IBoardSnapshot) =>
  validateDiagram(snapshot).map(issue => issue.code);

const valid = () =>
  build(
    [
      { id: "start", kind: "ellipse", text: "Старт" },
      { id: "work", kind: "rect", text: "Работа" },
      { id: "check", kind: "diamond", text: "Готово?" },
      { id: "end", kind: "ellipse", text: "Конец" },
    ],
    [
      { id: "e1", from: "start", to: "work" },
      { id: "e2", from: "work", to: "check" },
      { id: "e3", from: "check", to: "end", label: "да" },
      { id: "e4", from: "check", to: "work", label: "нет" },
    ],
  );

describe("validateDiagram terminals", () => {
  it("accepts a start, a labelled decision and an end", () => {
    const issues = validateDiagram(valid());
    assert.equal(issues.filter(issue => issue.severity === "error").length, 0);
  });

  it("reports a decision with one branch and no label", () => {
    const snapshot = valid();
    snapshot.doc.connectors = snapshot.doc.connectors.filter(
      edge => edge.id !== "e3",
    );
    const found = codes(snapshot);
    assert.ok(found.includes("E101"));
  });

  it("reports missing start and end", () => {
    const snapshot = build([{ id: "work", kind: "rect", text: "Работа" }]);
    const found = codes(snapshot);
    assert.ok(found.includes("E105"));
    assert.ok(found.includes("E104"));
  });
});

describe("validateDiagram flow", () => {
  it("reports dead ends and unreachable blocks", () => {
    const snapshot = build([
      { id: "start", kind: "ellipse", text: "Старт" },
      { id: "dead", kind: "rect", text: "Тупик" },
    ]);
    const found = codes(snapshot);
    assert.ok(found.includes("E103"));
    assert.ok(found.includes("E108"));
    assert.ok(found.includes("E104"));
  });
});

describe("validateDiagram cycles", () => {
  it("warns about a cycle without exit and duplicate labels", () => {
    const snapshot = build(
      [
        { id: "start", kind: "ellipse", text: "Старт" },
        { id: "a", kind: "rect", text: "Шаг" },
        { id: "b", kind: "rect", text: "Шаг" },
        { id: "end", kind: "ellipse", text: "Конец" },
      ],
      [
        { id: "e1", from: "start", to: "a" },
        { id: "e2", from: "a", to: "b", label: "да" },
        { id: "e3", from: "b", to: "a", label: "нет" },
        { id: "e4", from: "start", to: "end" },
      ],
    );
    const issues = validateDiagram(snapshot);
    assert.ok(issues.some(issue => issue.code === "W201"));
    assert.ok(issues.some(issue => issue.code === "W202"));
  });

  it("reports connectors that point at missing objects", () => {
    const snapshot = valid();
    snapshot.doc.connectors.push({
      id: "ghost",
      from: { objectId: "work", side: "s" },
      to: { objectId: "gone", side: "n" },
      join: "elbow",
      start: "none",
      end: "arrow",
    });
    assert.ok(codes(snapshot).includes("E109"));
  });

  it("scopes checks to a diagram prefix", () => {
    const snapshot = build(
      [
        { id: "d/start", kind: "ellipse", text: "Старт" },
        { id: "d/end", kind: "ellipse", text: "Конец" },
      ],
      [{ id: "d/e1", from: "d/start", to: "d/end" }],
    );
    assert.deepEqual(
      validateDiagram(snapshot, { diagramId: "d" }).map(issue => issue.code),
      [],
    );
    assert.ok(codes(snapshot).includes("E103") === false);
  });
});

describe("validateDiagram spacing", () => {
  it("reports overlapping and too-close blocks", () => {
    const snapshot = build([
      { id: "a", kind: "rect", text: "A" },
      { id: "b", kind: "rect", text: "B" },
      { id: "c", kind: "rect", text: "C" },
    ]);
    snapshot.positions = {
      a: { x: 0, y: 0 },
      b: { x: 80, y: 20 },
      c: { x: 400, y: 20 },
    };
    const found = codes(snapshot);
    assert.ok(found.includes("E111"));
    snapshot.positions.b = { x: 180, y: 20 };
    assert.ok(codes(snapshot).includes("E112"));
  });
});

describe("validateBoard groups", () => {
  it("validates separate diagrams independently", () => {
    const first = build(
      [
        { id: "a/start", kind: "ellipse", text: "Старт" },
        { id: "a/end", kind: "ellipse", text: "Конец" },
      ],
      [{ id: "a/e1", from: "a/start", to: "a/end" }],
    );
    const second = build(
      [
        { id: "b/start", kind: "ellipse", text: "Старт" },
        { id: "b/end", kind: "ellipse", text: "Конец" },
      ],
      [{ id: "b/e1", from: "b/start", to: "b/end" }],
    );
    const merged: IBoardSnapshot = {
      doc: {
        ...first.doc,
        objects: { ...first.doc.objects, ...second.doc.objects },
        connectors: [...first.doc.connectors, ...second.doc.connectors],
        sizes: { ...first.doc.sizes, ...second.doc.sizes },
        order: [...first.doc.order, ...second.doc.order],
      },
      positions: { ...first.positions, ...second.positions },
    };
    assert.deepEqual(validateBoard(merged), []);
  });
});

describe("E113 crossing", () => {
  it("warns when a connector corridor crosses a third block", () => {
    const snapshot = build(
      [
        { id: "a", kind: "rect", text: "A" },
        { id: "b", kind: "rect", text: "B" },
        { id: "c", kind: "rect", text: "C" },
      ],
      [{ id: "e1", from: "a", to: "c" }],
    );
    snapshot.positions = {
      a: { x: 0, y: 0 },
      b: { x: 0, y: 100 },
      c: { x: 0, y: 200 },
    };
    assert.ok(validateDiagram(snapshot).some(issue => issue.code === "E113"));
  });
});

describe("validateBoard explicit diagram ids", () => {
  it("validates only registered scopes plus free objects", () => {
    const snapshot = build(
      [
        { id: "d1/start", kind: "ellipse", text: "Старт" },
        { id: "d1/end", kind: "ellipse", text: "Конец" },
        { id: "d2/dead", kind: "rect", text: "Тупик" },
      ],
      [{ id: "e1", from: "d1/start", to: "d1/end" }],
    );
    assert.deepEqual(
      validateBoard(snapshot, { diagramIds: ["d1"] }).map(issue => issue.code),
      [],
    );
  });
});
