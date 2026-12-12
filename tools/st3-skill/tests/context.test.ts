import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { collectCodeContext } from "../src/focus/context";

describe("collectCodeContext", () => {
  it("collects and deduplicates refs", () => {
    const result = collectCodeContext([
      { provenance: { codeRefs: ["src/a.ts", "src/a.ts"] } },
      { provenance: { codeRefs: ["tests/a.test.ts"] } },
    ]);
    assert.deepEqual(result.codeRefs, ["src/a.ts", "tests/a.test.ts"]);
    assert.deepEqual(result.tests, ["tests/a.test.ts"]);
  });

  it("detects contracts", () => {
    const result = collectCodeContext([
      { provenance: { codeRefs: ["src/protocol/types.ts", "src/foo.ts"] } },
    ]);
    assert.deepEqual(result.contracts, ["src/protocol/types.ts"]);
  });
});
