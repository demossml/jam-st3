import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  zAgentAction,
  zBoardSnapshot,
  zClientMessage,
  zConnector,
  zDocOp,
  zServerMessage,
} from "../src/index";

const object = {
  id: "o-1",
  kind: "text",
  text: "Hello",
  color: "shape-white",
};

describe("board protocol", () => {
  it("accepts a minimal snapshot", () => {
    const result = zBoardSnapshot.parse({
      doc: {
        version: 1,
        title: "Untitled board",
        objects: { "o-1": object },
        connectors: [],
        sizes: { "o-1": { width: 100, height: 50 } },
        order: ["o-1"],
      },
      positions: { "o-1": { x: 0, y: 0 } },
    });
    assert.equal(result.doc.order[0], "o-1");
  });

  it("rejects connectors to missing objects", () => {
    const result = zBoardSnapshot.safeParse({
      doc: {
        version: 1,
        title: "Board",
        objects: { "o-1": object },
        connectors: [
          {
            id: "c-1",
            from: { objectId: "o-1", side: "e" },
            to: { objectId: "missing", side: "w" },
          },
        ],
        sizes: { "o-1": { width: 100, height: 50 } },
        order: ["o-1"],
      },
      positions: { "o-1": { x: 0, y: 0 } },
    });
    assert.equal(result.success, false);
  });
});

describe("agent actions", () => {
  it("allows explicit sticky dimensions", () => {
    const action = zAgentAction.parse({
      type: "add_sticky",
      text: "Publish",
      x: 10,
      y: 20,
      width: 240,
      height: 160,
    });
    assert.equal(action.type, "add_sticky");
    if (action.type === "add_sticky") {
      assert.equal(action.width, 240);
      assert.equal(action.height, 160);
    }
  });
});

describe("connector protocol", () => {
  it("validates connector label positions", () => {
    assert.equal(
      zConnector.safeParse({
        id: "c-1",
        from: { objectId: "o-1", side: "e" },
        to: { objectId: "o-2", side: "w" },
        labelAt: 1.2,
      }).success,
      false,
    );
  });
});

describe("websocket protocol", () => {
  it("validates websocket ops", () => {
    assert.equal(
      zDocOp.safeParse({
        type: "node.delete",
        id: "o-1",
        rev: 1,
      }).success,
      true,
    );
    assert.equal(
      zClientMessage.safeParse({
        t: "presence",
        cursor: { x: 1, y: 2 },
        selection: ["o-1"],
      }).success,
      true,
    );
  });

  it("validates remote cursor broadcasts", () => {
    assert.equal(
      zServerMessage.safeParse({
        t: "cursor",
        clientId: "client-1",
        name: "Guest 1234",
        color: "#4f9d69",
        cursor: { x: 10, y: 20 },
      }).success,
      true,
    );
  });
});

describe("section protocol", () => {
  it("accepts sections with lock and hidden flags", () => {
    const result = zBoardSnapshot.safeParse({
      doc: {
        version: 1,
        title: "Board",
        objects: {
          "s-1": {
            id: "s-1",
            kind: "section",
            text: "Section",
            color: "shape-white",
            locked: true,
            hidden: true,
          },
        },
        connectors: [],
        sizes: { "s-1": { width: 640, height: 420 } },
        order: ["s-1"],
      },
      positions: { "s-1": { x: 0, y: 0 } },
    });
    assert.equal(result.success, true);
  });
});

import { isSafeRichHtml } from "../src/index";
describe("rich html safety", () => {
  it("rejects active content and event handlers", () => {
    assert.equal(isSafeRichHtml("<b>ok</b>"), true);
    assert.equal(isSafeRichHtml('<a href="https://example.com">ok</a>'), true);
    assert.equal(isSafeRichHtml("<script>alert(1)</script>"), false);
    assert.equal(isSafeRichHtml('<img src=x onerror="alert(1)">'), false);
    assert.equal(isSafeRichHtml('<a href="javascript:alert(1)">x</a>'), false);
    assert.equal(isSafeRichHtml('<div style="background:url(javascript:alert(1))">x</div>'), false);
  });
});

describe("rich html snapshot validation", () => {
  it("rejects snapshots containing active html", () => {
    const base = {
      doc: {
        version: 1, title: "x", objects: { a: { id: "a", kind: "text", text: "x", color: "#fff", html: "<img src=x onerror=alert(1)>" } },
        connectors: [], sizes: { a: { width: 10, height: 10 } }, order: ["a"],
      },
      positions: { a: { x: 0, y: 0 } },
    };
    assert.equal(zBoardSnapshot.safeParse(base).success, false);
    base.doc.objects.a.html = "<b>safe</b>";
    assert.equal(zBoardSnapshot.safeParse(base).success, true);
  });
});
