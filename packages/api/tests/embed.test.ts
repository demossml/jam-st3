import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createEmbedToken, verifyEmbedToken } from "../src/embed";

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
