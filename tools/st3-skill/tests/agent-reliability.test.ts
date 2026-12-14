import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardClient } from "../src/board/client";
import type { IBoardSnapshot } from "../src/protocol/types";
import { openDb } from "../src/db";
import { setActiveBoard } from "../src/agent/identity";
import { callTool, type IToolContext } from "../src/mcp/tools";

const fixture = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "Reliability board",
    objects: {
      a: { id: "a", kind: "sticky", text: "A", color: "sticky-yellow" },
      b: { id: "b", kind: "sticky", text: "B", color: "sticky-blue" },
    },
    connectors: [],
    sizes: { a: { width: 100, height: 60 }, b: { width: 100, height: 60 } },
    order: ["a", "b"],
    tabs: [
      { id: "tab-a", title: "A", objectIds: ["a"], kind: "domain" },
      { id: "tab-b", title: "B", objectIds: ["b"], kind: "domain" },
    ],
  },
  positions: { a: { x: 0, y: 0 }, b: { x: 200, y: 0 } },
});

const fakeBoard = (initial = fixture()) => {
  let snapshot = structuredClone(initial);
  let rev = 1;
  const board: IBoardClient = {
    read: async () => ({ snapshot: structuredClone(snapshot), rev }),
    write: async (_docId, mutate) => {
      const next = mutate(structuredClone(snapshot));
      snapshot = structuredClone(next);
      rev += 1;
      return { rev, snapshot: structuredClone(snapshot) };
    },
  };
  return { board, getRev: () => rev, getSnapshot: () => snapshot };
};

const context = (board: IBoardClient, db = openDb(":memory:")): IToolContext => ({
  board,
  allowWrite: true,
  tenantId: "test",
  db,
  allowedDocs: ["doc"],
});

describe("agent reliability", () => {
  it("blocks mutating tools when the active UI board is another document", async () => {
    const { board } = fakeBoard();
    const db = openDb(":memory:");
    setActiveBoard(db, "other-doc");
    const ctx = context(board, db);
    await assert.rejects(
      () => callTool(ctx, "board_tab_activate", { docId: "doc", tabId: "tab-a" }),
      /board_identity_mismatch/,
    );
    const identity = await callTool(ctx, "board_identity", { docId: "doc" }) as { docId: string; activeBoard?: { docId: string } };
    assert.equal(identity.docId, "doc");
    assert.equal(identity.activeBoard?.docId, "other-doc");
  });

  it("records mutating actions and restores a snapshot on undo", async () => {
    const { board, getSnapshot } = fakeBoard();
    const db = openDb(":memory:");
    setActiveBoard(db, "doc");
    const ctx = context(board, db);
    await callTool(ctx, "board_unsplit_tabs", { docId: "doc" });
    assert.equal(getSnapshot().doc.tabs?.length, 0);
    const listed = await callTool(ctx, "board_actions_list", { docId: "doc" }) as { actions: Array<{ id: string; toolName: string; undoable: boolean }> };
    assert.equal(listed.actions[0]?.toolName, "board_unsplit_tabs");
    assert.equal(listed.actions[0]?.undoable, true);
    const actionId = listed.actions[0]!.id;
    const undone = await callTool(ctx, "board_action_undo", { actionId, confirm: true }) as { restoredRev: number };
    assert.ok(undone.restoredRev > 0);
    assert.equal(getSnapshot().doc.tabs?.length, 2);
    assert.equal((getSnapshot().doc.tabs?.[0] as { title: string }).title, "A");
  });

  it("refuses stale undo after the board changed", async () => {
    const { board } = fakeBoard();
    const db = openDb(":memory:");
    setActiveBoard(db, "doc");
    const ctx = context(board, db);
    await callTool(ctx, "board_unsplit_tabs", { docId: "doc" });
    const listed = await callTool(ctx, "board_actions_list", { docId: "doc" }) as { actions: Array<{ id: string }> };
    const actionId = listed.actions[0]!.id;
    await board.write("doc", current => ({ ...current!, doc: { ...current!.doc, title: "changed" } }));
    await assert.rejects(
      () => callTool(ctx, "board_action_undo", { actionId, confirm: true }),
      /action_stale/,
    );
  });
});
