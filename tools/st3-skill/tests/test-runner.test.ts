import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { parseVitestJson } from "../src/analysis/test-runner";

describe("test output fallback", () => {
  it("parses Jest text output", () => {
    const results = parseVitestJson("✓ works\n✕ fails\n○ skipped\n");
    assert.deepEqual(results.map(item => item.status), ["pass", "fail", "skip"]);
  });
});
