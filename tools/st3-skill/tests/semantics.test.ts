import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { semanticIssues } from "../src/board/semantics";

type INode = {
  id: string;
  kind?: "rect" | "diamond" | "ellipse" | "sticky";
  text: string;
};
const build = (
  nodes: INode[],
  edges: Array<[string, string, string?]>,
): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "t",
    objects: Object.fromEntries(
      nodes.map(node => [
        node.id,
        {
          id: node.id,
          kind: node.kind ?? "rect",
          text: node.text,
          color: "shape-gray",
        },
      ]),
    ),
    connectors: edges.map(([from, to, label], index) => ({
      id: `e${index}`,
      from: { objectId: from, side: "s" },
      to: { objectId: to, side: "n" },
      join: "elbow",
      start: "none",
      end: "arrow",
      label,
    })),
    sizes: Object.fromEntries(
      nodes.map(node => [node.id, { width: 120, height: 60 }]),
    ),
    order: nodes.map(node => node.id),
  },
  positions: Object.fromEntries(
    nodes.map((node, index) => [node.id, { x: 0, y: index * 100 }]),
  ),
});
const codes = (snapshot: IBoardSnapshot) =>
  semanticIssues(snapshot).map(issue => issue.code);

describe("S101 retry", () => {
  it("flags a retry dead end", () => {
    const snapshot = build(
      [
        { id: "read", text: "readSnapshot" },
        { id: "retry", text: "retry attempt" },
        { id: "end", kind: "ellipse", text: "Конец: retry" },
      ],
      [
        ["read", "retry"],
        ["retry", "end"],
      ],
    );
    assert.ok(codes(snapshot).includes("S101"));
  });
  it("accepts a retry that returns to read", () => {
    const snapshot = build(
      [
        { id: "read", text: "readSnapshot" },
        { id: "retry", text: "retry attempt" },
        { id: "end", kind: "ellipse", text: "Конец" },
      ],
      [
        ["read", "retry"],
        ["retry", "end"],
        ["retry", "read"],
      ],
    );
    assert.ok(!codes(snapshot).includes("S101"));
  });
});

describe("S102 tool count", () => {
  it("flags declared vs listed mismatch", () => {
    const snapshot = build(
      [
        { id: "s", kind: "ellipse", text: "Старт" },
        { id: "i", text: "tools/list -> 3 schemas" },
        { id: "a", text: "board_one" },
        { id: "b", text: "board_two" },
        { id: "e", kind: "ellipse", text: "Конец" },
      ],
      [
        ["s", "i"],
        ["i", "a"],
        ["a", "b"],
        ["b", "e"],
      ],
    );
    assert.ok(codes(snapshot).includes("S102"));
  });
});

describe("S103 install vs uninstall", () => {
  it("flags uninstall reachable from install", () => {
    const snapshot = build(
      [
        { id: "s", kind: "ellipse", text: "Старт: st3 install" },
        { id: "u", text: "uninstall: skills" },
        { id: "e", kind: "ellipse", text: "Конец" },
      ],
      [
        ["s", "u"],
        ["u", "e"],
      ],
    );
    assert.ok(codes(snapshot).includes("S103"));
  });
  it("accepts separate install and uninstall flows", () => {
    const snapshot = build(
      [
        { id: "s1", kind: "ellipse", text: "Старт: st3 install" },
        { id: "d", text: "doctor" },
        { id: "e1", kind: "ellipse", text: "Конец: restart" },
        { id: "s2", kind: "ellipse", text: "Старт: st3 uninstall" },
        { id: "u", text: "uninstall" },
        { id: "e2", kind: "ellipse", text: "Конец: removed" },
      ],
      [
        ["s1", "d"],
        ["d", "e1"],
        ["s2", "u"],
        ["u", "e2"],
      ],
    );
    assert.ok(!codes(snapshot).includes("S103"));
  });
});

describe("S104 clean validation branch", () => {
  it("flags a single marks-only end", () => {
    const snapshot = build(
      [
        { id: "s", kind: "ellipse", text: "Старт: validateBoard" },
        { id: "m", text: "marks red" },
        { id: "d", text: "diagnostics" },
        { id: "e", kind: "ellipse", text: "Конец: issues" },
      ],
      [
        ["s", "m"],
        ["m", "d"],
        ["d", "e"],
      ],
    );
    assert.ok(codes(snapshot).includes("S104"));
  });
  it("accepts a clean exit", () => {
    const snapshot = build(
      [
        { id: "s", kind: "ellipse", text: "Старт: validateBoard" },
        { id: "q", kind: "diamond", text: "issues?" },
        { id: "c", kind: "ellipse", text: "Конец: clean" },
        { id: "m", text: "marks red" },
        { id: "d", text: "diagnostics" },
        { id: "e", kind: "ellipse", text: "Конец: issues" },
      ],
      [
        ["s", "q"],
        ["q", "c"],
        ["q", "m"],
        ["m", "d"],
        ["d", "e"],
      ],
    );
    assert.ok(!codes(snapshot).includes("S104"));
  });
});

describe("S106 failure branch", () => {
  it("flags a compiler without error terminal", () => {
    const snapshot = build(
      [
        { id: "s", kind: "ellipse", text: "Старт: buildDiagram" },
        { id: "n", text: "normalize" },
        { id: "e", kind: "ellipse", text: "Конец: IScene" },
      ],
      [
        ["s", "n"],
        ["n", "e"],
      ],
    );
    assert.ok(codes(snapshot).includes("S106"));
  });
});

describe("S107 RUN gate", () => {
  it("flags handleRun without a decision", () => {
    const snapshot = build(
      [
        { id: "s", kind: "ellipse", text: "Старт: bridge" },
        { id: "h", text: "handleRun" },
        { id: "e", kind: "ellipse", text: "Конец" },
      ],
      [
        ["s", "h"],
        ["h", "e"],
      ],
    );
    assert.ok(codes(snapshot).includes("S107"));
  });
});

describe("provenance", () => {
  it("warns about a hypothesis without proposal id", () => {
    const snapshot = build([{ id: "a", kind: "rect", text: "Гипотеза" }], []);
    snapshot.doc.objects.a!.provenance = { state: "proposed" };
    assert.ok(codes(snapshot).includes("P101"));
  });
  it("warns about a proposed edge between implemented blocks", () => {
    const snapshot = build(
      [
        { id: "a", kind: "rect", text: "A" },
        { id: "b", kind: "rect", text: "B" },
      ],
      [["a", "b"]],
    );
    snapshot.doc.objects.a!.provenance = { state: "implemented" };
    snapshot.doc.objects.b!.provenance = { state: "implemented" };
    snapshot.doc.connectors[0]!.provenance = { state: "proposed" };
    assert.ok(codes(snapshot).includes("P103"));
  });
});
