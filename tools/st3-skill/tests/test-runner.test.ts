import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { parseVitestJson } from "../src/analysis/test-runner";

describe("test output fallback", () => {
  it("parses Jest text output", () => {
    const results = parseVitestJson("Suite\n  ✓ works\n✕ fails\n○ skipped\n");
    assert.deepEqual(results.map(item => item.status), ["pass", "fail", "skip"]);
    assert.equal(results[0]?.name, "Suite > works");
  });
});
