import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { findTemplateForRequest, getTemplate, listTemplates } from "../src/templates/catalog";
import { instantiateTemplate, previewTemplate } from "../src/templates/instantiate";
import { callTool, type IToolContext } from "../src/mcp/tools";
import { openDb } from "../src/db";
import type { IBoardClient } from "../src/board/client";

const base = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "Templates",
    objects: { old: { id: "old", kind: "sticky", text: "old", color: "sticky-yellow" } },
    connectors: [],
    sizes: { old: { width: 100, height: 60 } },
    order: ["old"],
    tabs: [],
  },
  positions: { old: { x: 0, y: 0 } },
});

describe("template catalog", () => {
  it("lists built-in starter templates and searches", () => {
    const all = listTemplates();
    assert.ok(all.length >= 7);
    assert.ok(all.some(item => item.id === "audit-code"));
    assert.equal(listTemplates({ category: "audit" })[0]?.id, "audit-code");
    assert.ok(listTemplates({ query: "списание" }).some(item => item.id === "receiving-writeoff"));
  });

  it("instantiates into a new tab without touching existing objects", () => {
    const template = getTemplate("audit-code");
    assert.ok(template);
    const snapshot = base();
    const result = instantiateTemplate(snapshot, template!, { projectName: "Acme" });
    assert.ok(result.snapshot.doc.objects.old);
    assert.equal(result.snapshot.doc.tabs?.length, 1);
    const tab = result.snapshot.doc.tabs?.[0];
    assert.equal(tab?.id, result.tabId);
    assert.equal(tab?.objectIds.length, 5);
    assert.equal(result.connectorIds.length, 4);
    assert.ok(result.snapshot.doc.objects[result.objectIds[0]!]?.text.includes("Acme"));
    assert.equal(tab?.memory?.summary, "Аудит кода: Acme");
    assert.equal(snapshot.doc.tabs?.length, 0);
  });

  it("requires required variables and respects tab limit", () => {
    const template = getTemplate("audit-code")!;
    assert.throws(() => instantiateTemplate(base(), { ...template, variables: [{ key: "projectName", label: "P", type: "text", required: true }] }, {}), /template_variable_missing/);
    const full = base();
    full.doc.tabs = Array.from({ length: 24 }, (_, index) => ({ id: `t${index}`, title: `T${index}`, objectIds: [] }));
    assert.throws(() => instantiateTemplate(full, template, { projectName: "Acme" }), /tab_limit_reached/);
  });

  it("previews and resolves default variables", () => {
    const template = getTemplate("receiving-writeoff")!;
    const preview = previewTemplate(template, {});
    assert.equal(preview.id, "receiving-writeoff");
    assert.equal(preview.objects, 5);
    assert.equal(preview.resolvedVariables.warehouse, "Склад");
  });

  it("matches workflow intent to a template", () => {
    const match = findTemplateForRequest("Открой блок-схему приёмки и списания");
    assert.ok(match);
    assert.ok(["receiving-writeoff", "business-logic-analysis"].includes(match!.id));
  });

  it("instantiates through MCP and records an action", async () => {
    let snapshot = base();
    let rev = 1;
    const board: IBoardClient = {
      read: async () => ({ snapshot: structuredClone(snapshot), rev }),
      write: async (_docId, mutate) => {
        snapshot = structuredClone(mutate(structuredClone(snapshot)));
        rev += 1;
        return { rev, snapshot: structuredClone(snapshot) };
      },
    };
    const db = openDb(":memory:");
    const context: IToolContext = { board, allowWrite: true, tenantId: "test", allowedDocs: ["doc"], db };
    const result = await callTool(context, "template_instantiate", { docId: "doc", templateId: "audit-code", variables: { projectName: "Acme" } }) as { tabId: string; objectIds: string[]; rev: number };
    assert.ok(result.tabId);
    assert.equal(result.objectIds.length, 5);
    assert.ok(result.rev > 1);
    const actions = await callTool(context, "board_actions_list", { docId: "doc" }) as { actions: Array<{ toolName: string }> };
    assert.equal(actions.actions[0]?.toolName, "template_instantiate");
  });
});
