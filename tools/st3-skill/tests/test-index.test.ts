import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { buildTestIndex } from "../src/analysis/test-index";

describe("test index dedupe", () => {
  it("makes duplicate it.each names unique", () => {
    const root = mkdtempSync(join(tmpdir(), "st3-index-"));
    writeFileSync(join(root, "a.test.ts"), "it.each([1,2])('same', () => {});\nit.each([1,2])('same', () => {});\n");
    const tests = buildTestIndex([root]);
    assert.equal(tests.length, 2);
    assert.notEqual(tests[0]?.id, tests[1]?.id);
  });
});
