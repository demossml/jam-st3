import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardClient } from "../src/board/client";
import type { IBoardSnapshot } from "../src/protocol/types";
import { openDb } from "../src/db";
import { listApprovals, resolveApproval } from "../src/approvals";
import { callTool, type IToolContext } from "../src/mcp/tools";

const fixture = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "Approval board",
    objects: { a: { id: "a", kind: "sticky", text: "A", color: "sticky-yellow" } },
    connectors: [],
    sizes: { a: { width: 100, height: 60 } },
    order: ["a"],
  },
  positions: { a: { x: 0, y: 0 } },
});

const fakeBoard = () => {
  let snapshot = structuredClone(fixture());
  let rev = 1;
  const board: IBoardClient = {
    read: async () => ({ snapshot: structuredClone(snapshot), rev }),
    write: async (_docId, mutate) => {
      snapshot = structuredClone(mutate(structuredClone(snapshot)));
      rev += 1;
      return { rev, snapshot: structuredClone(snapshot) };
    },
  };
  return { board, getSnapshot: () => snapshot };
};

const ctx = (board: IBoardClient, db = openDb(":memory:")): IToolContext => ({
  board,
  allowWrite: true,
  tenantId: "test",
  allowedDocs: ["doc"],
  db,
  requireApprovals: true,
  allowApprovals: true,
  ownerId: "tester",
});

describe("approval gates", () => {
  it("requires one-use approval for high-risk clear", async () => {
    const { board, getSnapshot } = fakeBoard();
    const db = openDb(":memory:");
    const context = ctx(board, db);
    let approvalId = "";
    await assert.rejects(
      () => callTool(context, "board_clear", { docId: "doc", runNonce: "x", scope: "all" }),
      error => {
        const message = error instanceof Error ? error.message : String(error);
        approvalId = /approval_required: (appr-[^ ]+)/.exec(message)?.[1] ?? "";
        return /approval_required/.test(message);
      },
    );
    assert.ok(approvalId);
    assert.equal(getSnapshot().doc.order.length, 1);
    const pending = listApprovals(db, "doc");
    assert.equal(pending[0]?.status, "pending");
    const approved = await callTool(context, "board_approval_resolve", { approvalId, decision: "approve" }) as { approval: { status: string } };
    assert.equal(approved.approval.status, "approved");
    const cleared = await callTool(context, "board_clear", { docId: "doc", runNonce: "x", scope: "all", approvalId }) as { rev: number };
    assert.ok(cleared.rev > 1);
    assert.equal(getSnapshot().doc.order.length, 0);
    await assert.rejects(
      () => callTool(context, "board_clear", { docId: "doc", runNonce: "x", scope: "all", approvalId }),
      /approval_already_used/,
    );
  });

  it("rejects denied approval and args mismatch", async () => {
    const { board } = fakeBoard();
    const db = openDb(":memory:");
    const context = ctx(board, db);
    let first = "";
    await assert.rejects(
      () => callTool(context, "board_clear", { docId: "doc", runNonce: "x", scope: "all" }),
      error => {
        first = /approval_required: (appr-[^ ]+)/.exec(error instanceof Error ? error.message : String(error))?.[1] ?? "";
        return true;
      },
    );
    resolveApproval(db, first, "deny", "human");
    await assert.rejects(
      () => callTool(context, "board_clear", { docId: "doc", runNonce: "x", scope: "all", approvalId: first }),
      /approval_not_approved|approval_already_used|approval_denied/,
    );
    let second = "";
    await assert.rejects(
      () => callTool(context, "board_clear", { docId: "doc", runNonce: "x", scope: "all" }),
      error => {
        second = /approval_required: (appr-[^ ]+)/.exec(error instanceof Error ? error.message : String(error))?.[1] ?? "";
        return true;
      },
    );
    resolveApproval(db, second, "approve", "human");
    await assert.rejects(
      () => callTool(context, "board_clear", { docId: "doc", runNonce: "x", scope: "section", approvalId: second }),
      /approval_args_mismatch/,
    );
  });
});
