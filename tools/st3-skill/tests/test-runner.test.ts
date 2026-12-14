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

import { parseCommandLine } from "../src/analysis/test-runner";
describe("safe test command parsing", () => {
  it("splits quoted argv without shell", () => {
    assert.deepEqual(parseCommandLine("node -e 'console.log(1)'"), ["node", "-e", "console.log(1)"]);
  });
  it("rejects shell metacharacters outside quotes", () => {
    assert.throws(() => parseCommandLine("echo ok; rm -rf /"), /metacharacters/);
    assert.throws(() => parseCommandLine("echo $(whoami)"), /metacharacters/);
    assert.throws(() => parseCommandLine("echo 'ok' && true"), /metacharacters/);
  });
});
