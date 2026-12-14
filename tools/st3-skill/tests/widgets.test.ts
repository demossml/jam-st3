import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardClient } from "../src/board/client";
import type { IBoardSnapshot } from "../src/protocol/types";
import { callTool } from "../src/mcp/tools";
import { assertWidgetType } from "../src/board/widgets";

const initial = (): IBoardSnapshot => ({
  doc: {
    version: 1, title: "Widgets",
    objects: {},
    connectors: [], sizes: {}, order: [],
    tabs: [{ id: "tab-1", title: "Main", objectIds: [], kind: "workflow" }],
  },
  positions: {},
});

const board = () => {
  let value = initial();
  let rev = 1;
  const client: IBoardClient = {
    read: async () => ({ snapshot: value, rev }),
    write: async (_docId, mutate) => {
      value = mutate(value);
      rev += 1;
      return { rev, snapshot: value };
    },
  };
  return { client, get: () => value };
};

describe("structured widgets", () => {
  it("creates table, inserts rows, exports and updates source", async () => {
    const { client, get } = board();
    const context = { board: client, allowWrite: true };
    const created = await callTool(context, "board_widget_create", {
      docId: "doc",
      tabId: "tab-1",
      type: "table",
      title: "Findings",
      data: {
        columns: [{ key: "id", label: "ID" }, { key: "title", label: "Title" }],
        rows: [],
      },
    }) as { objectId: string; widget: { type: string } };
    assert.equal(created.widget.type, "table");
    assert.ok(get().doc.tabs?.[0]?.objectIds.includes(created.objectId));
    await callTool(context, "board_widget_insert_rows", {
      docId: "doc",
      objectId: created.objectId,
      rows: [{ id: "AUD-001", cells: { id: "AUD-001", title: "Default editor" } }],
    });
    const got = await callTool(context, "board_widget_get", {
      docId: "doc", objectId: created.objectId,
    }) as { widget: { data: { rows: unknown[] } } };
    assert.equal((got.widget.data.rows as unknown[]).length, 1);
    const csv = await callTool(context, "board_widget_export", {
      docId: "doc", objectId: created.objectId, format: "csv",
    }) as { content: string };
    assert.match(csv.content, /AUD-001/);
    const updated = await callTool(context, "board_widget_update", {
      docId: "doc", objectId: created.objectId, title: "Audit findings",
    }) as { widget: { title: string } };
    assert.equal(updated.widget.title, "Audit findings");
    const source = await callTool(context, "board_widget_set_source", {
      docId: "doc", objectId: created.objectId, source: { type: "tab", tabId: "tab-1" },
    }) as { source: { type: string } };
    assert.equal(source.source.type, "tab");
  });

  it("exports sequence to mermaid and rejects non-widget", async () => {
    const { client } = board();
    const context = { board: client, allowWrite: true };
    const created = await callTool(context, "board_widget_create", {
      docId: "doc",
      type: "sequence",
      data: {
        participants: [{ id: "u", label: "User" }, { id: "api", label: "API" }],
        messages: [{ from: "u", to: "api", label: "POST /orders" }],
      },
    }) as { objectId: string };
    const mermaid = await callTool(context, "board_widget_export", {
      docId: "doc", objectId: created.objectId, format: "mermaid",
    }) as { content: string };
    assert.match(mermaid.content, /sequenceDiagram/);
    await assert.rejects(
      () => callTool(context, "board_widget_get", { docId: "doc", objectId: "missing" }),
      /widget_not_found/,
    );
  });
});

describe("widget edge cases", () => {
  it("rejects prototype type and merges data on update", async () => {
    assert.throws(() => assertWidgetType("toString"), /widget_type_invalid/);
    const { client, get } = board();
    const context = { board: client, allowWrite: true };
    const created = await callTool(context, "board_widget_create", {
      docId: "doc",
      type: "table",
      data: { columns: [{ key: "id" }], rows: [{ id: "1", cells: { id: "1" } }] },
    }) as { objectId: string };
    await callTool(context, "board_widget_update", {
      docId: "doc", objectId: created.objectId, data: { title: "extra" },
    });
    const widget = get().doc.objects[created.objectId]?.widget;
    assert.equal(widget?.data.title, "extra");
    assert.ok(Array.isArray(widget?.data.columns));
  });
  it("materializes tab source and merges nested mindmap in export", async () => {
    const { client, get } = board();
    const context = { board: client, allowWrite: true };
    const created = await callTool(context, "board_widget_create", {
      docId: "doc", tabId: "tab-1", type: "table", data: { columns: [], rows: [] },
    }) as { objectId: string };
    await callTool(context, "board_widget_set_source", {
      docId: "doc", objectId: created.objectId, source: { type: "tab", tabId: "tab-1" },
    });
    assert.ok(Array.isArray(get().doc.objects[created.objectId]?.widget?.data.rows));
    const mindmap = await callTool(context, "board_widget_create", {
      docId: "doc", type: "mindmap", data: { root: { text: "Root", children: [{ text: "Child", children: [{ text: "Grandchild" }] }] } },
    }) as { objectId: string };
    const exported = await callTool(context, "board_widget_export", { docId: "doc", objectId: mindmap.objectId }) as { content: string };
    assert.match(exported.content, /Grandchild/);
    await assert.rejects(
      () => callTool(context, "board_widget_create", { docId: "doc", tabId: "missing", type: "table", data: {} }),
      /tab_not_found/,
    );
  });
});
