import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardClient } from "../src/board/client";
import type { IBoardSnapshot } from "../src/protocol/types";
import { openDb } from "../src/db";
import { acquireLease, listLeases, releaseLease, renewLease } from "../src/leases";
import { setActiveTab } from "../src/board/tab-state";
import { callTool, type IToolContext } from "../src/mcp/tools";

const fixture = (): IBoardSnapshot => ({
  doc: {
    version: 1, title: "Lease board",
    objects: { a: { id: "a", kind: "sticky", text: "A", color: "sticky-yellow" } },
    connectors: [], sizes: { a: { width: 100, height: 60 } }, order: ["a"],
    tabs: [{ id: "tab-1", title: "One", objectIds: ["a"], kind: "domain" }],
  },
  positions: { a: { x: 0, y: 0 } },
});

const context = (ownerId: string, db: ReturnType<typeof openDb>): IToolContext => {
  let snapshot = fixture();
  const board: IBoardClient = {
    read: async () => ({ snapshot: structuredClone(snapshot), rev: 1 }),
    write: async (_docId, mutate) => {
      snapshot = structuredClone(mutate(structuredClone(snapshot)));
      return { rev: 2, snapshot: structuredClone(snapshot) };
    },
  };
  return { board, allowWrite: true, tenantId: "test", allowedDocs: ["doc"], db, ownerId };
};

describe("tab leases", () => {
  it("prevents conflicting ownership and frees the lease", () => {
    const db = openDb(":memory:");
    const lease = acquireLease(db, { docId: "d", tabId: "tab-1", ownerId: "agent-a" });
    assert.equal(lease.ownerId, "agent-a");
    assert.throws(() => acquireLease(db, { docId: "d", tabId: "tab-1", ownerId: "agent-b" }), /tab_lease_conflict/);
    const renewed = renewLease(db, { docId: "d", tabId: "tab-1", ownerId: "agent-a" });
    assert.ok(renewed.expiresAt >= lease.expiresAt);
    assert.equal(listLeases(db, "d").length, 1);
    assert.equal(releaseLease(db, { docId: "d", tabId: "tab-1", ownerId: "agent-a" }).released, true);
    assert.equal(listLeases(db, "d").length, 0);
    acquireLease(db, { docId: "d", tabId: "tab-1", ownerId: "agent-b" });
  });

  it("blocks mutations while another agent holds the active tab lease", async () => {
    const db = openDb(":memory:");
    acquireLease(db, { docId: "doc", tabId: "tab-1", ownerId: "agent-a" });
    setActiveTab(db, "doc", "tab-1");
    const blocked = context("agent-b", db);
    await assert.rejects(
      () => callTool(blocked, "board_unsplit_tabs", { docId: "doc" }),
      /tab_lease_conflict/,
    );
    const owner = context("agent-a", db);
    const ok = await callTool(owner, "board_unsplit_tabs", { docId: "doc" }) as { ok: boolean };
    assert.equal(ok.ok, true);
  });
});
