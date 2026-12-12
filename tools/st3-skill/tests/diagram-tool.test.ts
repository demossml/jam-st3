import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import type { IBoardClient } from "../src/board/client";
import { callTool, toolDefinitions } from "../src/mcp/tools";

const empty = (): IBoardSnapshot => ({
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

const fakeBoard = () => {
  const current = { value: empty() };
  const board: IBoardClient = {
    read: async () => ({ snapshot: current.value, rev: 3 }),
    write: async (_docId, mutate) => {
      current.value = mutate(current.value);
      return { rev: 4, snapshot: current.value };
    },
  };
  return { board, current };
};

const args = {
  docId: "d",
  runNonce: "manual",
  diagram: {
    id: "order",
    nodes: [
      { id: "start", kind: "terminator", text: "Старт" },
      { id: "check", kind: "auto", text: "Оплата прошла?" },
    ],
    edges: [{ from: "start", to: "check", label: "да" }],
  },
};

describe("board_diagram tool", () => {
  it("is listed next to the other board tools", () => {
    const names = toolDefinitions().map(tool => tool.name);
    assert.ok(names.includes("board_diagram"));
  });

  it("draws a ranked diagram and reports resolved kinds", async () => {
    const { board, current } = fakeBoard();
    const result = (await callTool(
      { board, allowWrite: true },
      "board_diagram",
      args,
    )) as {
      rev: number;
      nodes: string[];
      resolved: Array<{ kind: string; why: string }>;
    };
    assert.equal(result.rev, 4);
    assert.deepEqual(result.nodes, ["order/start", "order/check"]);
    assert.equal(result.resolved[1]?.kind, "decision");
    assert.equal(current.value.doc.connectors.length, 1);
  });

  it("rejects coordinates and unknown edge targets", async () => {
    const { board } = fakeBoard();
    await assert.rejects(
      () =>
        callTool({ board, allowWrite: true }, "board_diagram", {
          ...args,
          diagram: {
            ...args.diagram,
            nodes: [{ id: "a", text: "a", x: 10 }],
          },
        }),
      /x is not allowed/,
    );
    await assert.rejects(
      () =>
        callTool({ board, allowWrite: true }, "board_diagram", {
          ...args,
          diagram: {
            ...args.diagram,
            edges: [{ from: "start", to: "ghost" }],
          },
        }),
      /unknown node/,
    );
  });
});

describe("board_diagram patch mode", () => {
  it("keeps unlisted nodes unless prune is requested", async () => {
    const { board, current } = fakeBoard();
    const context = { board, allowWrite: true };
    await callTool(context, "board_diagram", args);
    await callTool(context, "board_diagram", {
      ...args,
      diagram: {
        id: "order",
        nodes: [{ id: "start", text: "Старт" }],
        edges: [],
      },
    });
    assert.equal(current.value.doc.order.length, 2);
    await callTool(context, "board_diagram", {
      ...args,
      diagram: {
        id: "order",
        prune: true,
        nodes: [{ id: "start", text: "Старт" }],
        edges: [],
      },
    });
    assert.deepEqual(current.value.doc.order, ["order/start"]);
  });
});
