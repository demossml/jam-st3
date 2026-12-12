import assert from "node:assert/strict";
import { beforeEach, describe, it } from "vitest";
import {
  consumeLock,
  isOwnWrite,
  clearLock,
  enqueue,
  listMessages,
  lockPlan,
  markFailed,
  markSent,
  noteOwnWrite,
  openDb,
  pendingOutbox,
  readSettings,
  recordAudit,
  rememberMessage,
  writeSettings,
} from "../src/db";

const db = openDb(":memory:");

beforeEach(() => {
  db.exec(
    "DELETE FROM settings; DELETE FROM outbox; DELETE FROM message_cache;",
  );
});

describe("settings", () => {
  it("round-trips a single row", () => {
    assert.equal(readSettings(db), null);
    writeSettings(db, { threadId: "t-1", generation: 1, modelJson: null });
    writeSettings(db, { threadId: "t-1", generation: 2, modelJson: "{}" });
    assert.deepEqual(readSettings(db), {
      threadId: "t-1",
      generation: 2,
      modelJson: "{}",
    });
  });
});

describe("outbox", () => {
  it("keeps one row per client request id", () => {
    const first = enqueue(db, {
      docId: "d",
      key: "k-1",
      mode: "queue",
      payload: "hi",
    });
    const second = enqueue(db, {
      docId: "d",
      key: "k-1",
      mode: "queue",
      payload: "hi again",
    });
    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.equal(second.id, first.id);
    assert.equal(pendingOutbox(db).length, 1);
  });

  it("removes sent rows from pending and records failures", () => {
    const sent = enqueue(db, {
      docId: "d",
      key: "k-1",
      mode: "queue",
      payload: "a",
    });
    const failed = enqueue(db, {
      docId: "d",
      key: "k-2",
      mode: "steer",
      payload: "b",
    });
    markSent(db, sent.id, "m-1");
    markFailed(db, failed.id, "boom");
    assert.deepEqual(pendingOutbox(db), []);
  });
});

describe("message cache", () => {
  it("upserts by message id and pages by position", () => {
    const base = {
      threadId: "t",
      generation: 1,
      role: "assistant",
      createdAt: 1,
    };
    rememberMessage(db, {
      ...base,
      messageId: "m-1",
      docId: "d",
      text: "one",
      position: 1,
    });
    rememberMessage(db, {
      ...base,
      messageId: "m-1",
      docId: null,
      text: "one edited",
      position: 1,
    });
    rememberMessage(db, {
      ...base,
      messageId: "m-2",
      docId: "other",
      text: "two",
      position: 2,
    });
    const own = listMessages(db, { docId: "d", afterPosition: 0, limit: 10 });
    assert.equal(own.length, 1);
    assert.equal(own[0]?.text, "one edited");
  });
});

describe("plan lock", () => {
  it("lets the first nonce win until consumed and cleared", () => {
    assert.deepEqual(lockPlan(db, "d", "aaaa1111"), {
      nonce: "aaaa1111",
      consumed: false,
    });
    assert.deepEqual(lockPlan(db, "d", "bbbb2222"), {
      nonce: "aaaa1111",
      consumed: false,
    });
    assert.equal(consumeLock(db, "d", "bbbb2222"), false);
    assert.equal(consumeLock(db, "d", "aaaa1111"), true);
    assert.equal(lockPlan(db, "d", "aaaa1111")?.consumed, true);
    clearLock(db, "d");
    assert.equal(lockPlan(db, "d", "bbbb2222")?.nonce, "bbbb2222");
  });
});

describe("own writes", () => {
  it("remembers revisions written by the bridge tools", () => {
    assert.equal(isOwnWrite(db, "d", 7), false);
    noteOwnWrite(db, "d", 7);
    assert.equal(isOwnWrite(db, "d", 7), true);
    assert.equal(isOwnWrite(db, "d", 8), false);
  });
});

describe("audit", () => {
  it("stores tool invocations", () => {
    recordAudit(db, { tool: "board_plan_read", argsHash: "h" });
    const row = db.prepare("SELECT COUNT(*) AS n FROM tool_audit").get() as {
      n: number;
    };
    assert.ok(row.n >= 1);
  });
});
