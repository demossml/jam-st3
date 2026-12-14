import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardClient } from "../src/board/client";
import type { IBoardSnapshot } from "../src/protocol/types";
import { openDb } from "../src/db";
import { getPresentSession } from "../src/present";
import { callTool } from "../src/mcp/tools";

const snapshot = (): IBoardSnapshot => ({
  doc: { version: 1, title: "Present", objects: { a: { id: "a", kind: "rect", text: "A", color: "shape-gray-tint" } }, connectors: [], sizes: { a: { width: 100, height: 50 } }, order: ["a"], tabs: [{ id: "tab-1", title: "Main", objectIds: ["a"], kind: "workflow" }] },
  positions: { a: { x: 0, y: 0 } },
});
const board = (): IBoardClient => ({
  read: async () => ({ snapshot: snapshot(), rev: 1 }),
  write: async (_docId, mutate) => ({ rev: 2, snapshot: mutate(snapshot()) }),
});

describe("present and follow", () => {
  it("starts, spotlights, emits events and stops a session", async () => {
    const db = openDb(":memory:");
    const events: Array<{ type: string; docId: string }> = [];
    const context = {
      board: board(),
      allowWrite: true,
      db,
      ownerId: "agent-1",
      onEvent: (event: { type: string; docId: string }) => events.push(event),
    };
    const started = await callTool(context, "board_present_start", {
      docId: "doc", tabId: "tab-1", presenterName: "Agent",
    }) as { ok: boolean; session: { tabId: string } };
    assert.equal(started.ok, true);
    assert.equal(getPresentSession(db, "doc")?.presenterName, "Agent");
    await callTool(context, "board_present_focus", {
      docId: "doc", objectIds: ["a"],
    });
    assert.deepEqual(getPresentSession(db, "doc")?.spotlightObjectIds, ["a"]);
    const follow = await callTool(context, "board_follow", { docId: "doc", target: "agent" }) as { target: string };
    assert.equal(follow.target, "agent");
    await callTool(context, "board_present_stop", { docId: "doc" });
    assert.equal(getPresentSession(db, "doc"), null);
    assert.ok(events.some(event => event.type === "present.start"));
    assert.ok(events.some(event => event.type === "present.spotlight"));
    assert.ok(events.some(event => event.type === "present.follow"));
    assert.ok(events.some(event => event.type === "present.stop"));
    await callTool(context, "board_present_start", { docId: "doc", tabId: "tab-1", presenterName: "Agent" });
    const other = { ...context, ownerId: "other-agent" };
    await assert.rejects(
      () => callTool(other, "board_present_stop", { docId: "doc" }),
      /presenter_mismatch/,
    );
    await assert.rejects(
      () => callTool(context, "board_present_focus", { docId: "doc", objectIds: ["missing"] }),
      /present_focus_object_not_found/,
    );
    await callTool(context, "board_present_stop", { docId: "doc" });
  });
});
