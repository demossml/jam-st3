import assert from "node:assert/strict";
import { beforeEach, describe, it } from "vitest";
import {
  consumeLock,
  isOwnWrite,
  clearLock,
  enqueue,
  lockPlan,
  markFailed,
  markSent,
  noteOwnWrite,
  openDb,
  outboxStats,
  pendingOutbox,
  registerDiagram,
  listDiagrams,
  clearDiagrams,
  recordAudit,
} from "../src/db";

const db = openDb(":memory:");

beforeEach(() => {
  db.exec("DELETE FROM outbox;");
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

describe("diagram registry and outbox stats", () => {
  it("registers and clears diagram ids", () => {
    registerDiagram(db, "doc-1", "d1");
    registerDiagram(db, "doc-1", "d2");
    assert.deepEqual(listDiagrams(db, "doc-1"), ["d1", "d2"]);
    clearDiagrams(db, "doc-1");
    assert.deepEqual(listDiagrams(db, "doc-1"), []);
  });

  it("reports pending and failed outbox counts", () => {
    const row = enqueue(db, {
      docId: "d",
      key: "stats-1",
      mode: "queue",
      payload: "x",
    });
    markFailed(db, row.id, "boom");
    assert.deepEqual(outboxStats(db), {
      pending: 0,
      sent: 0,
      failed: 1,
      maxAttempts: 1,
    });
  });
});
