import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createMcpClient } from "../../src/t3/mcp";
import { createThreadClient } from "../../src/t3/messages";

const endpoint = process.env.T3_ACP_MCP_ENDPOINT;
const credential = process.env.T3_ACP_MCP_AUTHORIZATION;
const projectId = process.env.ST3_PROJECT_ID;
const enabled =
  process.env.ST3_INTEGRATION === "1" &&
  Boolean(endpoint && credential && projectId);

describe.runIf(enabled)("t3 transport (live, read only)", () => {
  it("lists project threads and reads one", async () => {
    const client = createMcpClient({
      endpoint: endpoint!,
      credential: credential!,
    });
    const threads = createThreadClient(client);
    const list = await threads.list(projectId!);
    assert.ok(Array.isArray(list.threads));
    const first = list.threads?.[0];
    if (!first) return;
    const read = await threads.read({ threadId: first.threadId, limit: 5 });
    assert.equal(typeof read.thread.status, "string");
    assert.ok(read.nextPosition >= 0);
    assert.ok(Array.isArray(read.items));
  });
});
