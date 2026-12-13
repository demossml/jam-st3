import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { describe, it } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { IBoardSnapshot } from "../src/protocol/types";
import type { IBoardClient } from "../src/board/client";
import { setIssueStatus } from "../src/board/issues";
import { createActionHandler } from "../src/actions";
import { createLogger } from "../src/logger";

const log = createLogger(() => undefined);

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "issues",
    objects: {
      a: {
        id: "a",
        kind: "rect",
        text: "block",
        color: "shape-gray-tint",
        outline: "red",
        issue: {
          id: "issue-1",
          code: "L1",
          severity: "error",
          title: "Broken logic",
          detail: "detail",
          recommendation: "fix it",
          status: "open",
          updatedAt: 1,
        },
      },
    },
    connectors: [],
    sizes: { a: { width: 100, height: 60 } },
    order: ["a"],
    groups: [],
  },
  positions: { a: { x: 0, y: 0 } },
});

const fakeBoard = () => {
  const current = { value: snapshot() };
  const board: IBoardClient = {
    read: async () => ({ snapshot: current.value, rev: 1 }),
    write: async (_docId, mutate) => {
      current.value = mutate(current.value);
      return { rev: 2, snapshot: current.value };
    },
  };
  return { board, current };
};

const response = () => {
  const out: { status?: number; body?: string } = {};
  const res = {
    setHeader: () => undefined,
    writeHead: (status: number) => {
      out.status = status;
      return res;
    },
    end: (body?: string) => {
      out.body = body;
    },
  } as unknown as ServerResponse;
  return { res, out };
};

const request = (body: unknown) =>
  Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    method: "POST",
    url: "/st3/actions",
    headers: {},
  }) as unknown as IncomingMessage;

describe("setIssueStatus", () => {
  it("removes the outline on resolve", async () => {
    const { board, current } = fakeBoard();
    await setIssueStatus(board, "d", "issue-1", "resolved");
    assert.equal(current.value.doc.objects.a?.outline, undefined);
    assert.equal(current.value.doc.objects.a?.issue?.status, "resolved");
  });
});

describe("action handler", () => {
  it("dismisses without sending to T3", async () => {
    const { board, current } = fakeBoard();
    let sent = 0;
    const handler = createActionHandler({
      board,
      log,
      send: async () => {
        sent += 1;
      },
    });
    const { res, out } = response();
    await handler(
      request({ docId: "d", issueId: "issue-1", action: "dismiss" }),
      res,
    );
    assert.equal(out.status, 200);
    assert.equal(sent, 0);
    assert.equal(current.value.doc.objects.a?.issue?.status, "dismissed");
    assert.equal(current.value.doc.objects.a?.outline, undefined);
  });

  it("rejects a doc outside the tenant allowlist", async () => {
    const { board } = fakeBoard();
    const handler = createActionHandler({
      board,
      log,
      allowedDocs: ["doc-a"],
      send: async () => undefined,
    });
    const { res, out } = response();
    await handler(
      request({ docId: "doc-b", issueId: "issue-1", action: "dismiss" }),
      res,
    );
    assert.equal(out.status, 403);
    assert.match(out.body ?? "", /not allowed/);
  });

  it("sends a prompt and marks the issue fixing", async () => {
    const { board, current } = fakeBoard();
    let message = "";
    const handler = createActionHandler({
      board,
      log,
      send: async (_docId, text) => {
        message = text;
      },
    });
    const { res, out } = response();
    await handler(
      request({
        docId: "d",
        issueId: "issue-1",
        action: "prompt",
        prompt: "поправь doctor",
      }),
      res,
    );
    assert.equal(out.status, 200);
    assert.match(message, /поправь doctor/);
    assert.equal(current.value.doc.objects.a?.issue?.status, "fixing");
  });
});
