import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { openDb } from "../src/db";
import type { IBoardSnapshot } from "../src/protocol/types";
import type { IBoardClient } from "../src/board/client";
import { createWorkflowTab, resolveWorkflowIntent } from "../src/board/workflows";
import { callTool } from "../src/mcp/tools";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "wf",
    objects: {
      a: { id: "a", kind: "rect", text: "Приёмка товара", color: "x" },
      b: { id: "b", kind: "rect", text: "Списание товара", color: "x" },
    },
    connectors: [{ id: "c1", from: { objectId: "a", side: "e" }, to: { objectId: "b", side: "w" } }],
    sizes: { a: { width: 120, height: 60 }, b: { width: 120, height: 60 } },
    order: ["a", "b"],
    tabs: [],
  },
  positions: { a: { x: 0, y: 0 }, b: { x: 300, y: 0 } },
});

const memBoard = (s: IBoardSnapshot) => {
  const current = { value: structuredClone(s) };
  const rev = { value: 1 };
  const board: IBoardClient = {
    read: async () => ({ snapshot: current.value, rev: rev.value }),
    write: async (_docId, mutate) => {
      current.value = mutate(current.value);
      rev.value += 1;
      return { rev: rev.value, snapshot: current.value };
    },
  };
  return { board, current };
};

describe("workflow tabs", () => {
  it("opens an existing tab by title or alias", () => {
    const s = snapshot();
    s.doc.tabs = [{ id: "t1", title: "Приёмка", aliases: ["receiving"], objectIds: ["a"], kind: "domain" }];
    const result = resolveWorkflowIntent(s, "Открой, пожалуйста, приёмку товара");
    assert.equal(result.action, "open");
    if (result.action === "open") assert.equal(result.tab.id, "t1");
  });

  it("combines two domain tabs into one workflow", () => {
    const s = snapshot();
    s.doc.tabs = [
      { id: "t1", title: "Приёмка", objectIds: ["a"], kind: "domain" },
      { id: "t2", title: "Списание", objectIds: ["b"], kind: "domain" },
    ];
    const result = resolveWorkflowIntent(s, "Открой схему приёмки товара и взаимодействия со списанием");
    assert.equal(result.action, "create");
    if (result.action === "create") {
      assert.deepEqual(result.objectIds, ["a", "b"]);
      assert.deepEqual(result.parentTabIds, ["t1", "t2"]);
    }
  });

  it("asks when two tabs are equally good", () => {
    const s = snapshot();
    s.doc.tabs = [
      { id: "t1", title: "Приёмка", objectIds: ["a"], kind: "domain" },
      { id: "t2", title: "Приёмка", objectIds: ["b"], kind: "domain" },
    ];
    const result = resolveWorkflowIntent(s, "открой приёмку");
    assert.equal(result.action, "needs_choice");
  });

  it("clones objects and connectors in isolated mode", () => {
    const s = snapshot();
    const tab = createWorkflowTab(s, { title: "Приёмка → Списание", objectIds: ["a", "b"], clone: true });
    assert.equal(tab.cloneOf?.length, 2);
    assert.equal(tab.objectIds.length, 2);
    assert.ok(tab.objectIds.every(id => id.startsWith("clone-")));
    assert.equal(s.doc.order.filter(id => id.startsWith("clone-")).length, 2);
    assert.equal(s.doc.connectors.filter(c => c.id.startsWith("clone-")).length, 1);
    assert.ok(s.doc.objects.a && s.doc.objects.b);
  });

  it("opens or creates via MCP and activates it", async () => {
    const s = snapshot();
    const { board, current } = memBoard(s);
    const db = openDb(":memory:");
    const context = { board, db, allowWrite: true };
    const opened = await callTool(context as never, "board_open_workflow", {
      docId: "d", request: "Открой приёмку товара и списание",
    }) as { action: string; tabId?: string };
    assert.equal(["opened", "created"].includes(opened.action), true);
    assert.equal(current.value.doc.tabs?.length, 1);
    assert.ok(opened.tabId);
    const second = await callTool(context as never, "board_open_workflow", {
      docId: "d", request: "Открой приёмку и списание",
    }) as { action: string; tabId?: string };
    assert.equal(second.action, "opened");
    assert.equal(second.tabId, opened.tabId);
    const listed = await callTool(context as never, "board_workflows_list", { docId: "d" }) as { workflows: unknown[] };
    assert.equal(listed.workflows.length, 1);
  });

  it("enforces tab limit", () => {
    const s = snapshot();
    s.doc.tabs = Array.from({ length: 24 }, (_, index) => ({ id: `t${index}`, title: `T${index}`, objectIds: [] }));
    assert.throws(() => createWorkflowTab(s, { title: "Extra", objectIds: ["a"] }), /tab_limit_reached/);
  });
});
