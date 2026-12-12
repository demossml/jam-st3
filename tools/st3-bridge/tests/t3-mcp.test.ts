import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createMcpClient, T3ToolError } from "../src/t3/mcp";

type IReply = {
  status?: number;
  session?: string;
  body?: unknown;
  sse?: boolean;
};

type ICall = {
  url: string;
  payload: unknown;
  headers: Record<string, string>;
};

const record = (
  calls: ICall[],
  input: RequestInfo | URL,
  init?: RequestInit,
) => {
  calls.push({
    url: String(input),
    payload: JSON.parse(String(init?.body ?? "{}")),
    headers: (init?.headers ?? {}) as Record<string, string>,
  });
};

const toResponse = (reply: IReply) => {
  const payload = reply.sse
    ? `event: message\ndata: ${JSON.stringify(reply.body)}\n\n`
    : JSON.stringify(reply.body ?? null);
  return new Response(payload, {
    status: reply.status ?? 200,
    headers: reply.session ? { "mcp-session-id": reply.session } : {},
  });
};

const fakeTransport = (replies: IReply[]) => {
  const calls: ICall[] = [];
  let index = 0;
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    record(calls, input, init);
    const reply = replies[Math.min(index, replies.length - 1)]!;
    index += 1;
    return toResponse(reply);
  };
  return { fetchImpl, calls };
};

const toolReply = (result: unknown) => ({
  body: { jsonrpc: "2.0", id: 2, result },
});

const sessionReplies = (): IReply[] => [
  { session: "s-1" },
  { sse: true, body: { jsonrpc: "2.0", result: {} } },
];

describe("mcp client", () => {
  it("parses tool payloads from sse and json frames", async () => {
    const transport = fakeTransport([
      ...sessionReplies(),
      toolReply({ content: [{ type: "text", text: '{"ok":true}' }] }),
      toolReply({ content: [{ type: "text", text: "plain" }] }),
    ]);
    const client = createMcpClient({
      endpoint: "http://t3/mcp",
      credential: "secret",
      fetchImpl: transport.fetchImpl,
    });
    assert.deepEqual(await client.call("ping"), { ok: true });
    assert.equal(await client.call("ping"), "plain");
  });
});

describe("mcp client session", () => {
  it("initializes once and keeps the session header", async () => {
    const transport = fakeTransport([
      ...sessionReplies(),
      toolReply({ content: [{ type: "text", text: "{}" }] }),
      toolReply({ content: [{ type: "text", text: "{}" }] }),
    ]);
    const client = createMcpClient({
      endpoint: "http://t3/mcp",
      credential: "secret",
      fetchImpl: transport.fetchImpl,
    });
    await client.call("ping");
    await client.call("ping");
    const methods = transport.calls.map(
      call => (call.payload as { method?: string }).method,
    );
    assert.deepEqual(methods, [
      "initialize",
      "notifications/initialized",
      "tools/call",
      "tools/call",
    ]);
    assert.equal(transport.calls[0]?.headers.authorization, "secret");
    assert.equal(transport.calls[2]?.headers["mcp-session-id"], "s-1");
  });
});

describe("mcp client failures", () => {
  it("turns effect failures into typed errors", async () => {
    const transport = fakeTransport([
      ...sessionReplies(),
      toolReply({
        isError: true,
        _meta: { "website.effect/toolError": { tag: "x" } },
        content: [
          {
            type: "text",
            text: '{"code":"thread_not_sendable","message":"archived"}',
          },
        ],
      }),
    ]);
    const client = createMcpClient({
      endpoint: "http://t3/mcp",
      credential: "secret",
      fetchImpl: transport.fetchImpl,
    });
    await assert.rejects(
      () => client.call("t3_thread_send"),
      (error: unknown) =>
        error instanceof T3ToolError &&
        error.code === "thread_not_sendable" &&
        /archived/.test(error.message),
    );
  });

  it("reports unauthorized initialize", async () => {
    const transport = fakeTransport([{ status: 401 }]);
    const client = createMcpClient({
      endpoint: "http://t3/mcp",
      credential: "bad",
      fetchImpl: transport.fetchImpl,
    });
    await assert.rejects(() => client.call("ping"), /unauthorized/);
  });
});
