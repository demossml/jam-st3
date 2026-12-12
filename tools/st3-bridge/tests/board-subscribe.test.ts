import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  parseServerMessage,
  socketUrl,
  subscribeBoard,
  type ISocket,
} from "../src/board/subscribe";

describe("board subscribe", () => {
  it("parses welcome and snapshot frames only", () => {
    const welcome = parseServerMessage(
      JSON.stringify({ t: "welcome", rev: 3, snapshot: null }),
    );
    assert.deepEqual(welcome, { rev: 3, snapshot: null });
    assert.equal(parseServerMessage('{"t":"presence","users":[]}'), null);
    assert.equal(parseServerMessage("not json"), null);
    assert.equal(parseServerMessage(new ArrayBuffer(0)), null);
    assert.equal(parseServerMessage('{"t":"snapshot"}'), null);
  });

  it("builds ws urls from http and https", () => {
    assert.equal(
      socketUrl("http://127.0.0.1:8787", "doc 1"),
      "ws://127.0.0.1:8787/api/docs/doc%201/ws",
    );
    assert.equal(
      socketUrl("https://jam.test", "d"),
      "wss://jam.test/api/docs/d/ws",
    );
  });

  it("dispatches parsed events and closes", () => {
    const listeners: Array<(event: { data?: unknown }) => void> = [];
    let closed = false;
    const socket: ISocket = {
      addEventListener: (_type, listener) => listeners.push(listener),
      close: () => {
        closed = true;
      },
    };
    const seen: number[] = [];
    const handle = subscribeBoard({
      api: "http://api",
      docId: "d",
      openSocket: () => socket,
      onEvent: event => seen.push(event.rev),
    });
    for (const listener of listeners) {
      listener({ data: JSON.stringify({ t: "welcome", rev: 1 }) });
      listener({ data: '{"t":"presence"}' });
      listener({ data: JSON.stringify({ t: "snapshot", rev: 2 }) });
    }
    assert.deepEqual(seen, [1, 2]);
    handle.close();
    assert.equal(closed, true);
  });
});
