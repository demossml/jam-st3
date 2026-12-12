import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  applyDiagram,
  diagramOrigin,
  buildDiagram,
  measureNode,
  resolveKind,
  wrapText,
} from "../src/board/diagram";
import { applyScene, emptySnapshot } from "../src/board/snapshot";

const linear = {
  id: "flow",
  nodes: [
    { id: "start", kind: "terminator", text: "Старт" },
    { id: "check", kind: "decision", text: "Оплата прошла?" },
    { id: "charge", kind: "process", text: "Списать оплату" },
  ],
  edges: [
    { from: "start", to: "check" },
    { from: "check", to: "charge", label: "да" },
  ],
};

describe("diagram kinds", () => {
  it("prefers explicit kinds and falls back to text rules", () => {
    assert.equal(
      resolveKind({ kind: "decision", text: "любой текст" }).why,
      "explicit",
    );
    assert.equal(resolveKind({ text: "Начало" }).kind, "terminator");
    assert.equal(resolveKind({ text: "Оплата прошла?" }).kind, "decision");
    assert.equal(resolveKind({ text: "Отправить чек" }).kind, "data");
    assert.equal(resolveKind({ text: "Evotor API" }).kind, "system");
    assert.equal(resolveKind({ text: "Создать заказ" }).kind, "process");
    assert.equal(resolveKind({ text: "что-то" }).why, "default");
    assert.throws(() => resolveKind({ kind: "cloud", text: "x" }), /unknown/);
  });
});

describe("diagram text measurement", () => {
  it("wraps long text and grows the box", () => {
    const short = measureNode("process", "ок");
    const long = measureNode(
      "process",
      "очень длинная строка которая точно не влезет в одну строку на доске",
    );
    assert.ok(wrapText("a b c", 10).lines.length > 1);
    assert.ok(long.height > short.height);
    assert.ok(long.width <= 392);
    assert.deepEqual(
      measureNode("process", "ок"),
      measureNode("process", "ок"),
    );
  });
});

describe("diagram layout", () => {
  it("ranks nodes top to bottom without overlap", () => {
    const built = buildDiagram(linear);
    const byId = new Map(
      built.scene.objects.map(object => [object.id, object]),
    );
    const start = byId.get("flow/start")!;
    const check = byId.get("flow/check")!;
    const charge = byId.get("flow/charge")!;
    assert.ok(start.position.y < check.position.y);
    assert.ok(check.position.y < charge.position.y);
    for (const left of built.scene.objects) {
      for (const right of built.scene.objects) {
        if (left.id === right.id) continue;
        assert.ok(
          left.position.y + left.size.height <= right.position.y ||
            right.position.y + right.size.height <= left.position.y ||
            left.position.x + left.size.width <= right.position.x ||
            right.position.x + right.size.width <= left.position.x,
          `${left.id} overlaps ${right.id}`,
        );
      }
    }
  });

  it("puts both merge targets on the same rank", () => {
    const built = buildDiagram({
      id: "merge",
      nodes: [
        { id: "a", kind: "process", text: "a" },
        { id: "b", kind: "process", text: "b" },
        { id: "c", kind: "process", text: "c" },
        { id: "d", kind: "process", text: "d" },
      ],
      edges: [
        { from: "a", to: "b" },
        { from: "a", to: "c" },
        { from: "b", to: "d" },
        { from: "c", to: "d" },
      ],
    });
    const rank = new Map(built.nodes.map(node => [node.nodeId, node.rank]));
    assert.equal(rank.get("b"), rank.get("c"));
    assert.equal(rank.get("d"), (rank.get("b") ?? 0) + 1);
  });
});

describe("diagram column layout", () => {
  it("stacks nodes vertically with aligned centers", () => {
    const built = buildDiagram({
      id: "col",
      layout: "column",
      nodes: [
        { id: "a", text: "short" },
        { id: "b", text: "a much longer label" },
        { id: "c", text: "mid label" },
      ],
    });
    const centers = built.scene.objects.map(
      object => object.position.x + object.size.width / 2,
    );
    const unique = new Set(centers.map(value => Math.round(value)));
    assert.equal(unique.size, 1);
    const ys = built.scene.objects.map(object => object.position.y);
    assert.deepEqual(
      ys.toSorted((left, right) => left - right),
      ys,
    );
  });
});

describe("diagram cycles", () => {
  it("marks cycles as dashed back edges without breaking ranks", () => {
    const built = buildDiagram({
      id: "loop",
      nodes: [
        { id: "a", kind: "process", text: "a" },
        { id: "b", kind: "process", text: "b" },
      ],
      edges: [
        { from: "a", to: "b" },
        { from: "b", to: "a" },
      ],
    });
    const back = built.scene.connectors.find(
      connector => connector.id === "loop/e2",
    );
    assert.equal(back?.dash, "dashed");
    assert.equal(back?.join, "elbow");
    assert.equal(built.back.size, 1);
  });

  it("is deterministic", () => {
    assert.equal(
      JSON.stringify(buildDiagram(linear)),
      JSON.stringify(buildDiagram(linear)),
    );
  });
});

describe("diagram origin", () => {
  it("keeps an existing diagram in place on update", () => {
    const built = buildDiagram(linear);
    const snapshot = applyScene(emptySnapshot(), built.scene);
    const origin = diagramOrigin(snapshot, "flow", "update");
    const xs = built.scene.objects.map(object => object.position.x);
    const ys = built.scene.objects.map(object => object.position.y);
    assert.deepEqual(origin, { x: Math.min(...xs), y: Math.min(...ys) });
    assert.deepEqual(diagramOrigin(emptySnapshot(), "fresh"), { x: 0, y: 0 });
  });
});

describe("diagram updates", () => {
  it("updates in place and removes stale nodes", () => {
    const first = buildDiagram(linear);
    const snapshot = applyScene(emptySnapshot(), first.scene);
    const stale = buildDiagram({
      id: "flow",
      nodes: [{ id: "start", kind: "terminator", text: "Старт" }],
      edges: [],
    });
    const next = applyDiagram(snapshot, "flow", stale.scene, "update");
    assert.ok(next.doc.objects["flow/start"]);
    assert.equal(next.doc.objects["flow/check"], undefined);
    assert.equal(next.doc.connectors.length, 0);
  });
});

describe("node limits", () => {
  it("builds a 40-node flow", () => {
    const nodes = Array.from({ length: 40 }, (_, index) => ({
      id: `n${index}`,
      kind:
        index === 0 || index === 39
          ? ("terminator" as const)
          : ("process" as const),
      text: index === 0 ? "Старт" : index === 39 ? "Конец" : `Шаг ${index}`,
    }));
    const edges = Array.from({ length: 39 }, (_, index) => ({
      from: `n${index}`,
      to: `n${index + 1}`,
    }));
    const built = buildDiagram({ id: "big40", nodes, edges });
    assert.equal(built.scene.objects.length, 40);
  });
});
