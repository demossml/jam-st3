import assert from "node:assert/strict";
import { afterEach, describe, it, vi } from "vitest";
import {
  parseServerMessage,
  socketUrl,
  subscribeBoard,
  type IOpenSocket,
  type ISocket,
  type ISocketEvent,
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

afterEach(() => {
  vi.useRealTimers();
});

describe("board subscribe reconnect", () => {
  it("reconnects after the socket closes and stops on close", async () => {
    vi.useFakeTimers();
    const sockets: Array<{
      listeners: Record<string, Array<(event: { data?: unknown }) => void>>;
      closed: boolean;
      emit: (type: string, event?: { data?: unknown }) => void;
      close: () => void;
    }> = [];
    const factory = () => {
      const listeners: Record<
        string,
        Array<(event: { data?: unknown }) => void>
      > = {};
      const socket = {
        listeners,
        closed: false,
        addEventListener: (
          type: string,
          listener: (event: { data?: unknown }) => void,
        ) => {
          (listeners[type] ??= []).push(listener);
        },
        close: () => {
          socket.closed = true;
        },
        emit: (type: string, event: { data?: unknown } = {}) => {
          for (const listener of listeners[type] ?? []) listener(event);
        },
      };
      sockets.push(socket);
      return socket;
    };
    const handle = subscribeBoard({
      api: "http://api",
      docId: "d",
      openSocket: factory,
      maxBackoffMs: 20,
      onEvent: () => undefined,
    });
    assert.equal(sockets.length, 1);
    sockets[0]!.emit("close");
    await vi.advanceTimersByTimeAsync(20);
    assert.equal(sockets.length, 2);
    handle.close();
    assert.equal(sockets[1]!.closed, true);
  });
});

describe("reconnect", () => {
  it("reopens after close and stops after handle.close", async () => {
    vi.useFakeTimers();
    const sockets: Array<{
      listeners: Map<string, Array<(event: ISocketEvent) => void>>;
      closed: boolean;
    }> = [];
    const factory: IOpenSocket = () => {
      const entry = { listeners: new Map(), closed: false };
      sockets.push(entry);
      return {
        addEventListener: (type, listener) => {
          const list = entry.listeners.get(type) ?? [];
          list.push(listener);
          entry.listeners.set(type, list);
        },
        close: () => {
          entry.closed = true;
        },
      };
    };
    const handle = subscribeBoard({
      api: "http://api",
      docId: "d",
      openSocket: factory,
      maxBackoffMs: 20,
      onEvent: () => undefined,
    });
    assert.equal(sockets.length, 1);
    for (const listener of sockets[0]!.listeners.get("close") ?? [])
      listener({});
    await vi.advanceTimersByTimeAsync(25);
    assert.equal(sockets.length, 2);
    handle.close();
    for (const listener of sockets[1]!.listeners.get("close") ?? [])
      listener({});
    await vi.advanceTimersByTimeAsync(100);
    assert.equal(sockets.length, 2);
    vi.useRealTimers();
  });
});
