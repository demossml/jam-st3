import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createEmbedToken, filterEmbedSnapshot, verifyEmbedToken } from "../src/embed";

describe("embed tokens", () => {
  it("creates and verifies a scoped token", async () => {
    const { token, payload } = await createEmbedToken("session-secret", {
      docId: "doc-1", tabId: "tab-1", role: "viewer", ttlSec: 120,
    });
    assert.equal(payload.docId, "doc-1");
    const verified = await verifyEmbedToken("session-secret", token);
    assert.equal(verified?.docId, "doc-1");
    assert.equal(verified?.tabId, "tab-1");
    assert.equal(verified?.role, "viewer");
  });
  it("rejects tampered or wrong-secret tokens", async () => {
    const { token } = await createEmbedToken("session-secret", { docId: "doc-1", role: "viewer" });
    assert.equal(await verifyEmbedToken("other-secret", token), null);
    const [body, signature] = token.split(".");
    assert.equal(await verifyEmbedToken("session-secret", `${body}x.${signature}`), null);
  });
});

describe("embed snapshot filtering", () => {
  it("returns only the tab objects, connectors and tab metadata", () => {
    const snapshot = {
      doc: {
        version: 1 as const, title: "t",
        objects: {
          a: { id: "a", kind: "rect" as const, text: "A", color: "shape-gray-tint" },
          b: { id: "b", kind: "rect" as const, text: "B", color: "shape-gray-tint" },
        },
        connectors: [{ id: "c", from: { objectId: "a", side: "e" as const }, to: { objectId: "b", side: "w" as const } }],
        sizes: { a: { width: 10, height: 10 }, b: { width: 10, height: 10 } },
        order: ["a", "b"],
        tabs: [{ id: "tab-1", title: "One", objectIds: ["a"] }, { id: "tab-2", title: "Two", objectIds: ["b"] }],
      },
      positions: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
    };
    const filtered = filterEmbedSnapshot(snapshot, "tab-1");
    assert.deepEqual(filtered?.doc.order, ["a"]);
    assert.deepEqual(filtered?.doc.connectors, []);
    assert.equal(filtered?.doc.tabs?.length, 1);
    assert.equal(filterEmbedSnapshot(snapshot, "missing"), null);
  });
});
