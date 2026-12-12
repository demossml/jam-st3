import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createBoardClient } from "../../src/board/client";
import { callTool } from "../../src/mcp/tools";

const api = process.env.JAM_API ?? "http://127.0.0.1:8787";
const enabled = process.env.ST3_INTEGRATION === "1";

const createDoc = async () => {
  const response = await fetch(`${api}/api/docs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "st3 diagram integration" }),
  });
  assert.equal(response.status, 201);
  const body = (await response.json()) as { doc: { id: string } };
  return body.doc.id;
};

const removeDoc = async (docId: string) =>
  fetch(`${api}/api/docs/${docId}`, { method: "DELETE" });

const baseArgs = (docId: string) => ({
  docId,
  runNonce: "manual",
  validate: false,
});

describe.runIf(enabled)("board_diagram draws", () => {
  it("writes nodes and connectors to a live board", async () => {
    const docId = await createDoc();
    try {
      const board = createBoardClient({ api, attempts: 6 });
      const result = (await callTool(
        { board, allowWrite: true },
        "board_diagram",
        {
          ...baseArgs(docId),
          diagram: {
            id: "live",
            nodes: [
              { id: "start", kind: "terminator", text: "Старт" },
              { id: "check", kind: "auto", text: "Оплата прошла?" },
              { id: "charge", kind: "process", text: "Списать оплату" },
              { id: "done", kind: "terminator", text: "Готово" },
            ],
            edges: [
              { from: "start", to: "check" },
              { from: "check", to: "charge", label: "да" },
              { from: "charge", to: "done" },
              { from: "check", to: "start", kind: "back", label: "нет" },
            ],
          },
        },
      )) as { nodes: string[]; resolved: Array<{ kind: string }> };
      const read = await board.read(docId);
      assert.equal(read.snapshot?.doc.order.length, 4);
      assert.equal(read.snapshot?.doc.connectors.length, 4);
      assert.equal(result.resolved[1]?.kind, "decision");
      assert.deepEqual(result.nodes, [
        "live/start",
        "live/check",
        "live/charge",
        "live/done",
      ]);
    } finally {
      await removeDoc(docId);
    }
  });
});

const seed = async (
  context: { board: ReturnType<typeof createBoardClient>; allowWrite: boolean },
  docId: string,
) => {
  await callTool(context, "board_diagram", {
    ...baseArgs(docId),
    diagram: {
      id: "live",
      nodes: [
        { id: "start", text: "Старт" },
        { id: "check", text: "Оплата прошла?" },
        { id: "charge", text: "Списать оплату" },
      ],
      edges: [{ from: "start", to: "check" }],
    },
  });
};

const shrink = (docId: string, prune: boolean) => ({
  ...baseArgs(docId),
  diagram: {
    id: "live",
    prune,
    nodes: [
      { id: "start", text: "Старт" },
      { id: "check", text: "Оплата прошла?" },
    ],
    edges: [{ from: "start", to: "check" }],
  },
});

describe.runIf(enabled)("board_diagram updates", () => {
  it("keeps nodes unless prune is requested", async () => {
    const docId = await createDoc();
    try {
      const board = createBoardClient({ api, attempts: 6 });
      const context = { board, allowWrite: true };
      await seed(context, docId);
      await callTool(context, "board_diagram", shrink(docId, false));
      const kept = await board.read(docId);
      assert.equal(kept.snapshot?.doc.order.length, 3);
    } finally {
      await removeDoc(docId);
    }
  });

  it("prunes only when asked", async () => {
    const docId = await createDoc();
    try {
      const board = createBoardClient({ api, attempts: 6 });
      const context = { board, allowWrite: true };
      await seed(context, docId);
      await callTool(context, "board_diagram", shrink(docId, true));
      const pruned = await board.read(docId);
      assert.equal(pruned.snapshot?.doc.order.length, 2);
      assert.equal(pruned.snapshot?.doc.connectors.length, 1);
      assert.equal(pruned.snapshot?.doc.objects["live/charge"], undefined);
    } finally {
      await removeDoc(docId);
    }
  });
});
