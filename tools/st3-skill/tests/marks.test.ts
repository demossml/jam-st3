import assert from "node:assert/strict";
import { beforeEach, describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { validateAndMark } from "../src/board/marks";
import { listMarks, openDb } from "../src/db";

type INode = { id: string; kind: "ellipse" | "rect" | "diamond"; text: string };
type IEdge = { id: string; from: string; to: string; label?: string };

const build = (nodes: INode[], edges: IEdge[]): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "m",
    objects: Object.fromEntries(
      nodes.map(node => [
        node.id,
        {
          id: node.id,
          kind: node.kind,
          text: node.text,
          color:
            node.kind === "diamond" ? "shape-orange-tint" : "shape-gray-tint",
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

const nodes: INode[] = [
  { id: "start", kind: "ellipse", text: "Старт" },
  { id: "work", kind: "rect", text: "Работа" },
  { id: "check", kind: "diamond", text: "Готово?" },
  { id: "end", kind: "ellipse", text: "Конец" },
];

const broken = () =>
  build(nodes, [
    { id: "e1", from: "start", to: "work" },
    { id: "e2", from: "work", to: "check" },
  ]);

const fixed = () =>
  build(nodes, [
    { id: "e1", from: "start", to: "work" },
    { id: "e2", from: "work", to: "check" },
    { id: "e3", from: "check", to: "end", label: "да" },
    { id: "e4", from: "check", to: "work", label: "нет" },
  ]);

const db = openDb(":memory:");

beforeEach(() => {
  db.exec("DELETE FROM marks");
});

describe("validateAndMark", () => {
  it("marks the broken block red and writes diagnostics", () => {
    const { snapshot, issues } = validateAndMark(db, "d1", broken());
    assert.ok(issues.some(issue => issue.code === "E101"));
    assert.equal(snapshot.doc.objects.check?.outline, "red");
    assert.equal(snapshot.doc.objects.check?.color, "shape-orange-tint");
    assert.ok(snapshot.doc.objects["st3/diagnostics-note"]);
    assert.ok(listMarks(db, "d1").length >= 1);
  });

  it("restores the original colour and removes diagnostics when fixed", () => {
    validateAndMark(db, "d2", broken());
    const { snapshot, issues } = validateAndMark(db, "d2", fixed());
    assert.equal(issues.filter(issue => issue.severity === "error").length, 0);
    assert.equal(snapshot.doc.objects.check?.outline, undefined);
    assert.equal(snapshot.doc.objects.check?.color, "shape-orange-tint");
    assert.equal(snapshot.doc.objects["st3/diagnostics-note"], undefined);
    assert.equal(listMarks(db, "d2").length, 0);
  });

  it("keeps a colour the user changed after a mark", () => {
    validateAndMark(db, "d3", broken());
    const userEdit = fixed();
    userEdit.doc.objects.check = {
      ...userEdit.doc.objects.check!,
      color: "shape-blue-tint",
    };
    const { snapshot } = validateAndMark(db, "d3", userEdit);
    assert.equal(snapshot.doc.objects.check?.color, "shape-blue-tint");
    assert.equal(snapshot.doc.objects.check?.outline, undefined);
  });

  it("is idempotent for the same issues", () => {
    validateAndMark(db, "d4", broken());
    const again = validateAndMark(db, "d4", broken());
    const diagnostics = again.snapshot.doc.order.filter(id =>
      id.startsWith("st3/diagnostics"),
    );
    assert.equal(diagnostics.length, 2);
    assert.ok(listMarks(db, "d4").length >= 1);
  });
});
