import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createBoardClient } from "../src/board/client";

const calls: Array<{ method: string; headers: Record<string, string> }> = [];

const fetchImpl: typeof fetch = async (_input, init) => {
  calls.push({
    method: init?.method ?? "GET",
    headers: (init?.headers as Record<string, string> | undefined) ?? {},
  });
  if (init?.method === "POST") return new Response("{}", { status: 201 });
  return new Response(JSON.stringify({ rev: 1, snapshot: null }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};

describe("board auth", () => {
  it("sends bearer/cookie headers on read, write and backup", async () => {
    const client = createBoardClient({
      api: "http://jam",
      token: "t",
      cookie: "c=1",
      fetchImpl,
    });
    await client.read("d");
    await client.write("d", () => ({
      doc: {
        version: 1,
        title: "b",
        objects: {},
        connectors: [],
        sizes: {},
        order: [],
      },
      positions: {},
    }));
    assert.equal(await client.backup?.("d"), true);
    assert.ok(calls.length >= 3);
    for (const call of calls) {
      assert.equal(call.headers.authorization, "Bearer t");
      assert.equal(call.headers.cookie, "c=1");
    }
    assert.equal(calls.at(-1)?.method, "POST");
  });
});
