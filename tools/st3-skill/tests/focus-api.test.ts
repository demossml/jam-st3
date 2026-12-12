import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { focusApi } from "../src/focus/api";

describe("focusApi", () => {
  it("creates, gets and closes scope", () => {
    const scope = focusApi.create("doc", ["a"], [], 1);
    assert.equal(focusApi.get(scope.id)?.docId, "doc");
    assert.equal(focusApi.dispatch("close", { focusId: scope.id }), true);
    assert.equal(focusApi.get(scope.id), null);
  });

  it("rejects unknown action", () => {
    assert.throws(() => focusApi.dispatch("nope", {}), /unknown focus action/);
  });
});
