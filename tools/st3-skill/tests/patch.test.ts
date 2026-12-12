import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { applyScopedPatch } from "../src/focus/patch";

describe("applyScopedPatch", () => {
  it("applies patches inside scope", () => {
    const result = applyScopedPatch(
      { objectIds: ["a"], edgeIds: [] },
      [{ id: "a", text: "updated" }],
    );
    assert.deepEqual(result, [{ id: "a", text: "updated" }]);
  });

  it("rejects patches outside scope", () => {
    assert.throws(
      () => applyScopedPatch({ objectIds: ["a"], edgeIds: [] }, [{ id: "x" }]),
      /outside focus scope/,
    );
  });
});
