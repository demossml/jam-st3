import assert from "node:assert/strict";
import { beforeEach, describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import type { IBoardClient } from "../src/board/client";
import { openDb } from "../src/db";
import {
  createFastWatcher,
  parseFastCommand,
  runFastCommand,
} from "../src/fastlane";
import { createLogger } from "../src/logger";
import type { IThreadClient } from "../src/t3/messages";

const log = createLogger(() => undefined);
const db = openDb(":memory:");

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "b",
    objects: {
      a: { id: "a", kind: "sticky", text: "a", color: "sticker-yellow" },
    },
    connectors: [],
    sizes: { a: { width: 100, height: 100 } },
    order: ["a"],
    groups: [],
  },
  positions: { a: { x: 0, y: 0 } },
});

const fakeBoard = () => {
  const current = { value: snapshot() };
  const board: IBoardClient = {
    read: async () => ({ snapshot: current.value, rev: 4 }),
    write: async (_docId, mutate) => {
      current.value = mutate(current.value);
      return { rev: 5, snapshot: current.value };
    },
  };
  return { board, current };
};

beforeEach(() => {
  db.exec("DELETE FROM fast_cursor; DELETE FROM tool_audit;");
});

describe("fast command grammar", () => {
  it("accepts only explicit confirmed commands", () => {
    assert.deepEqual(parseFastCommand("/clear!"), {
      kind: "clear-all",
      raw: "/clear!",
    });
    assert.equal(parseFastCommand("/clear section!")?.kind, "clear-section");
    assert.equal(parseFastCommand("/clear"), null);
    assert.equal(parseFastCommand("очисти доску"), null);
    assert.equal(parseFastCommand("/clear! now")?.target, "now");
  });
});

describe("fast command target", () => {
  it("resolves an explicit target doc", async () => {
    const { board } = fakeBoard();
    let resolved = "";
    const outcome = await runFastCommand(
      {
        db,
        board,
        log,
        docId: () => "doc-a",
        resolveDoc: target => {
          resolved = target ?? "";
          return "doc-b";
        },
        backup: async () => true,
      },
      "/clear! doc-b",
    );
    assert.equal(outcome.status, "executed");
    assert.equal(resolved, "doc-b");
  });
});

describe("fast command execution", () => {
  it("backs up, clears and audits", async () => {
    const { board, current } = fakeBoard();
    let backups = 0;
    const outcome = await runFastCommand(
      {
        db,
        board,
        log,
        docId: () => "d",
        backup: async () => {
          backups += 1;
          return true;
        },
      },
      "/clear!",
    );
    assert.equal(outcome.status, "executed");
    assert.equal(backups, 1);
    assert.deepEqual(current.value.doc.order, []);
    const audit = db.prepare("SELECT COUNT(*) AS n FROM tool_audit").get() as {
      n: number;
    };
    assert.equal(audit.n, 1);
  });

  it("aborts when the backup fails", async () => {
    const { board, current } = fakeBoard();
    const outcome = await runFastCommand(
      { db, board, log, docId: () => "d", backup: async () => false },
      "/clear!",
    );
    assert.equal(outcome.status, "skipped");
    assert.deepEqual(current.value.doc.order, ["a"]);
  });
});

const fakeThreads = () =>
  ({
    read: async () => ({
      thread: { status: "completed", activeRunId: null, archived: false },
      items: [{ position: 5, type: "user_message", text: "/clear!" }],
      nextPosition: 5,
    }),
  }) as unknown as IThreadClient;

describe("fast watcher", () => {
  it("runs each command once and advances the cursor", async () => {
    const calls: string[] = [];
    const watcher = createFastWatcher({
      db,
      threads: fakeThreads(),
      threadId: "t-1",
      log,
      run: async text => {
        calls.push(text);
        return { status: "ignored" };
      },
    });
    await watcher.pollOnce();
    await watcher.pollOnce();
    assert.deepEqual(calls, ["/clear!"]);
  });

  it("runs commands even while a turn is running", async () => {
    const calls: string[] = [];
    const busy = {
      read: async () => ({
        thread: { status: "running", activeRunId: "r", archived: false },
        items: [{ position: 5, type: "user_message", text: "/clear!" }],
        nextPosition: 5,
      }),
    } as unknown as IThreadClient;
    const watcher = createFastWatcher({
      db,
      threads: busy,
      threadId: "t-2",
      log,
      run: async text => {
        calls.push(text);
        return { status: "ignored" };
      },
    });
    await watcher.pollOnce();
    assert.deepEqual(calls, ["/clear!"]);
  });
});

describe("multi-doc fast command", () => {
  it("resolves an explicit document target", async () => {
    const { board } = fakeBoard();
    const docs: string[] = [];
    const outcome = await runFastCommand(
      {
        db,
        board: {
          ...board,
          write: async (docId, mutate) => {
            docs.push(docId);
            return board.write(docId, mutate);
          },
        },
        log,
        docId: () => "doc-a",
        resolveDoc: target => (target === "doc-b" ? "doc-b" : null),
        backup: async () => true,
      },
      "/clear! doc-b",
    );
    assert.equal(outcome.status, "executed");
    assert.deepEqual(docs, ["doc-b"]);
  });
});
