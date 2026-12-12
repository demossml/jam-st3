import assert from "node:assert/strict";
import { beforeEach, describe, it } from "vitest";
import { openDb, pendingOutbox } from "../src/db";
import { T3ToolError } from "../src/t3/mcp";
import { createSender } from "../src/t3/send";

const db = openDb(":memory:");

beforeEach(() => {
  db.exec("DELETE FROM outbox");
});

const input = {
  docId: "d-1",
  threadId: "t-1",
  message: "hi",
  mode: "queue" as const,
  key: "k-1",
};

const recorder = (script: Array<Error | null> = []) => {
  const calls: string[] = [];
  let index = 0;
  const send = async (payload: { key: string }) => {
    calls.push(payload.key);
    const failure = index < script.length ? script[index] : null;
    index += 1;
    if (failure) throw failure;
    return { messageId: `m-${payload.key}` };
  };
  return { calls, send };
};

describe("sender", () => {
  it("sends once and reports duplicates without calling t3", async () => {
    const t3 = recorder();
    const sender = createSender({ db, send: t3.send });
    const first = await sender.send(input);
    const second = await sender.send(input);
    assert.deepEqual(first.status, "sent");
    assert.deepEqual(second.status, "duplicate");
    assert.deepEqual(t3.calls, ["k-1"]);
    assert.deepEqual(pendingOutbox(db), []);
  });

  it("keeps transient failures pending and replays them", async () => {
    const t3 = recorder([new Error("network")]);
    const sender = createSender({ db, send: t3.send });
    const first = await sender.send(input);
    assert.equal(first.status, "failed");
    assert.equal(pendingOutbox(db).length, 1);
    const outcomes = await sender.replay();
    assert.equal(outcomes[0]?.status, "sent");
    assert.deepEqual(pendingOutbox(db), []);
    assert.deepEqual(t3.calls, ["k-1", "k-1"]);
  });

  it("marks permanent tool errors as failed", async () => {
    const t3 = recorder([new T3ToolError("archived", "thread_not_sendable")]);
    const sender = createSender({ db, send: t3.send });
    await sender.send(input);
    assert.deepEqual(pendingOutbox(db), []);
    const row = db
      .prepare("SELECT status FROM outbox WHERE client_request_id = ?")
      .get("k-1") as { status: string } | undefined;
    assert.equal(row?.status, "failed");
  });
});
