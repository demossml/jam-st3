import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createBoardClient } from "../src/board/client";

const snapshot = (title: string) => ({
  doc: {
    version: 1 as const,
    title,
    objects: {},
    connectors: [],
    sizes: {},
    order: [],
    groups: [],
  },
  positions: {},
});

const fetchOf = (
  script: Array<{ status: number; body: unknown }>,
  calls: Array<{ method: string; ifMatch: string | null }>,
): typeof fetch => {
  let index = 0;
  return async (_input, init) => {
    calls.push({
      method: init?.method ?? "GET",
      ifMatch:
        (init?.headers as Record<string, string> | undefined)?.["if-match"] ??
        null,
    });
    const step = script[Math.min(index, script.length - 1)]!;
    index += 1;
    return new Response(JSON.stringify(step.body), { status: step.status });
  };
};

describe("board client", () => {
  it("reads snapshot and rev", async () => {
    const calls: Array<{ method: string; ifMatch: string | null }> = [];
    const client = createBoardClient({
      api: "http://api",
      fetchImpl: fetchOf(
        [{ status: 200, body: { rev: 7, snapshot: snapshot("b") } }],
        calls,
      ),
    });
    const result = await client.read("doc-1");
    assert.equal(result.rev, 7);
    assert.equal(result.snapshot?.doc.title, "b");
  });

  it("retries with a fresh revision after a conflict", async () => {
    const calls: Array<{ method: string; ifMatch: string | null }> = [];
    const client = createBoardClient({
      api: "http://api",
      fetchImpl: fetchOf(
        [
          { status: 200, body: { rev: 2, snapshot: snapshot("b") } },
          { status: 409, body: { error: "Snapshot conflict", rev: 3 } },
          { status: 200, body: { rev: 3, snapshot: snapshot("b") } },
          { status: 200, body: { rev: 4 } },
        ],
        calls,
      ),
    });
    const result = await client.write("doc-1", current => {
      const base = current ?? snapshot("b");
      return { ...base, doc: { ...base.doc, title: "renamed" } };
    });
    assert.equal(result.rev, 4);
    assert.deepEqual(
      calls.map(call => call.ifMatch),
      [null, "2", null, "3"],
    );
  });
});

describe("board client failures", () => {
  it("surfaces non-conflict failures", async () => {
    const calls: Array<{ method: string; ifMatch: string | null }> = [];
    const client = createBoardClient({
      api: "http://api",
      fetchImpl: fetchOf(
        [
          { status: 200, body: { rev: 1, snapshot: snapshot("b") } },
          { status: 500, body: { error: "boom" } },
        ],
        calls,
      ),
    });
    await assert.rejects(
      () => client.write("doc-1", current => current ?? snapshot("b")),
      /write failed with 500/,
    );
  });

  it("reports exhausted conflicts", async () => {
    const calls: Array<{ method: string; ifMatch: string | null }> = [];
    const client = createBoardClient({
      api: "http://api",
      attempts: 2,
      fetchImpl: fetchOf(
        [
          { status: 200, body: { rev: 1, snapshot: snapshot("b") } },
          { status: 409, body: { rev: 2 } },
          { status: 200, body: { rev: 2, snapshot: snapshot("b") } },
          { status: 409, body: { rev: 3 } },
        ],
        calls,
      ),
    });
    await assert.rejects(
      () => client.write("doc-1", current => current ?? snapshot("b")),
      /gave up after 2 revision conflicts/,
    );
  });
});
