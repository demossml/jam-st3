import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { assertInScope, filterScope } from "../src/focus/scoped";

const scope = { objectIds: ["a", "b"], edgeIds: ["e1"] };

describe("scoped tools", () => {
  it("accepts ids inside scope", () => {
    assert.doesNotThrow(() => assertInScope(scope, ["a", "e1"]));
  });

  it("rejects ids outside scope", () => {
    assert.throws(() => assertInScope(scope, ["a", "x"]), /outside focus scope/);
  });

  it("filters outside ids", () => {
    assert.deepEqual(filterScope(scope, ["a", "x", "e1"]), ["a", "e1"]);
  });
});
