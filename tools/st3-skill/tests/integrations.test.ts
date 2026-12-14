import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardClient } from "../src/board/client";
import type { IBoardSnapshot } from "../src/protocol/types";
import type { IIntegrationClient } from "../src/integrations/client";
import { buildTabReport } from "../src/integrations/report";
import { openDb } from "../src/db";
import { callTool } from "../src/mcp/tools";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "Integration board",
    objects: {
      a: {
        id: "a",
        kind: "rect",
        text: "Finding A",
        color: "shape-gray-tint",
        provenance: { state: "proposed", codeRefs: ["src/a.ts#a"] },
      },
    },
    connectors: [],
    sizes: { a: { width: 100, height: 40 } },
    order: ["a"],
    tabs: [{
      id: "tab-1",
      title: "Audit",
      objectIds: ["a"],
      kind: "workflow",
      memory: {
        summary: "Audit summary",
        openQuestions: ["Is it reproducible?"],
        decisions: ["DEC-0001"],
        changedFiles: ["src/a.ts"],
        linkedTests: [],
        linkedRules: [],
        analysisRunIds: [],
        verified: ["Confirmed finding"],
        unknowns: ["Impact unclear"],
        updatedAt: 1,
        sourceRev: 1,
      },
    }],
  },
  positions: { a: { x: 0, y: 0 } },
});

const board = () => {
  const current = { value: snapshot() };
  const client: IBoardClient = {
    read: async () => ({ snapshot: current.value, rev: 3 }),
    write: async (_docId, mutate) => {
      current.value = mutate(current.value);
      return { rev: 4, snapshot: current.value };
    },
  };
  return { client, current };
};

const fakeIntegrationClient = () => {
  const calls: Array<{ method: string; input?: unknown }> = [];
  const client: IIntegrationClient = {
    providers: async () => [{
      id: "github",
      title: "GitHub",
      description: "issues",
      authTypes: ["token"],
      scopes: ["repo"],
      capabilities: ["create_issue"],
      configFields: ["owner", "repo"],
    }],
    listConnections: async () => [{
      id: "conn-1",
      provider: "github",
      name: "GitHub",
      status: "connected",
      authType: "token",
      config: {},
      scopes: "repo",
      createdAt: 1,
      updatedAt: 1,
      lastError: null,
    }],
    getConnection: async id => id === "conn-1" ? (await client.listConnections())[0]! : null,
    connect: async input => {
      calls.push({ method: "connect", input });
      return (await client.listConnections())[0]!;
    },
    oauthStart: async input => {
      calls.push({ method: "oauthStart", input });
      return { url: "https://github.com/login/oauth/authorize", state: "s", provider: "github" };
    },
    disconnect: async id => { calls.push({ method: "disconnect", input: id }); },
    test: async () => ({ ok: true }),
    listMappings: async filter => {
      calls.push({ method: "listMappings", input: filter });
      return [];
    },
    linkMapping: async input => {
      calls.push({ method: "linkMapping", input });
      return {
        id: "map-1", connectionId: "conn-1", docId: "doc", tabId: null,
        localType: "object", localId: "a", externalType: "issue",
        externalId: "42", externalKey: "7", externalUrl: "https://github.com/o/r/issues/7",
        title: "Finding", status: "open", snapshot: {},
      };
    },
    deleteMapping: async () => undefined,
    createIssue: async input => {
      calls.push({ method: "createIssue", input });
      return {
        mapping: (await client.linkMapping(input as unknown as Record<string, unknown>)),
        item: { id: "42", url: "https://github.com/o/r/issues/7" },
      };
    },
    syncIssue: async input => {
      calls.push({ method: "syncIssue", input });
      return {
        mapping: (await client.linkMapping({})),
        item: { id: "42", status: input.status },
      };
    },
    publishReport: async input => {
      calls.push({ method: "publishReport", input });
      return {
        mapping: (await client.linkMapping({})),
        item: { id: "page-1", url: "https://notion.so/page-1" },
      };
    },
    notify: async input => {
      calls.push({ method: "notify", input });
      return { ok: true, item: { id: "sent", status: "sent" } };
    },
    listEvents: async () => [{
      id: 1, connectionId: "conn-1", docId: "doc", type: "notify",
      payload: {}, status: "done", attempts: 1, lastError: null, createdAt: 1,
    }],
    retryEvent: async () => ({ ok: true, changes: 1 }),
  };
  return { client, calls };
};

describe("integration tools", () => {
  it("builds a tab report from context and memory", () => {
    const report = buildTabReport(snapshot(), "tab-1");
    assert.equal(report.title, "Audit");
    assert.match(report.markdown, /Finding A/);
    assert.match(report.markdown, /Is it reproducible/);
    assert.match(report.markdown, /Confirmed finding/);
    assert.match(report.markdown, /src\/a\.ts#a/);
  });

  it("lists providers and connections through MCP", async () => {
    const { client } = board();
    const integrations = fakeIntegrationClient();
    const result = await callTool(
      { board: client, allowWrite: true, integrations: integrations.client },
      "integration_list",
      {},
    ) as { providers: unknown[]; connections: unknown[] };
    assert.equal(result.providers.length, 1);
    assert.equal(result.connections.length, 1);
  });

  it("creates issue, publishes report and sends notification", async () => {
    const { client } = board();
    const integrations = fakeIntegrationClient();
    const context = { board: client, allowWrite: true, integrations: integrations.client };
    const issue = await callTool(context, "integration_create_issue", {
      connectionId: "conn-1",
      docId: "doc",
      title: "Finding A",
      body: "details",
    }) as { mapping: { externalId: string } };
    assert.equal(issue.mapping.externalId, "42");
    const published = await callTool(context, "integration_publish_report", {
      connectionId: "conn-1",
      docId: "doc",
      tabId: "tab-1",
    }) as { item: { id: string } };
    assert.equal(published.item.id, "page-1");
    const notify = await callTool(context, "integration_notify", {
      connectionId: "conn-1",
      docId: "doc",
      text: "Finding created",
    }) as { ok: boolean };
    assert.equal(notify.ok, true);
    const publishCall = integrations.calls.find(call => call.method === "publishReport");
    assert.match(String((publishCall?.input as { body?: string }).body), /Finding A/);
  });

  it("requires approval for high-risk external writes when enabled", async () => {
    const { client } = board();
    const integrations = fakeIntegrationClient();
    const db = openDb(":memory:");
    await assert.rejects(
      () => callTool(
        {
          board: client,
          allowWrite: true,
          integrations: integrations.client,
          db,
          requireApprovals: true,
        },
        "integration_notify",
        { connectionId: "conn-1", text: "hello" },
      ),
      /approval_required/,
    );
  });
});
