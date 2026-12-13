import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { readLineCoverage, ruleLineCoverage } from "../src/analysis/line-coverage";
import { openDb } from "../src/db";
import { listCoverageHistory, recordCoverageSnapshot } from "../src/analysis/rule-store";

describe("line coverage", () => {
  it("computes covered lines from coverage-final", () => {
    const root = mkdtempSync(join(tmpdir(), "st3-lines-"));
    const file = join(root, "coverage-final.json");
    writeFileSync(file, JSON.stringify({
      "src/a.ts": {
        path: "src/a.ts",
        statementMap: { "0": { start: { line: 1 }, end: { line: 2 } }, "1": { start: { line: 3 }, end: { line: 3 } } },
        s: { "0": 1, "1": 0 },
      },
    }));
    process.env.ST3_COVERAGE_FILE = file;
    const result = readLineCoverage(root);
    delete process.env.ST3_COVERAGE_FILE;
    assert.equal(result.files[0]?.file, "src/a.ts");
    assert.equal(result.files[0]?.total, 3);
    assert.equal(result.files[0]?.covered, 2);
  });
});

describe("rule line coverage", () => {
  it("limits coverage to a symbol range", () => {
    const root = mkdtempSync(join(tmpdir(), "st3-rule-lines-"));
    writeFileSync(join(root, "a.ts"), "export function foo() {\n  return 1;\n}\nexport function bar() {\n  return 2;\n}\n");
    const file = join(root, "coverage-final.json");
    writeFileSync(file, JSON.stringify({ "a.ts": { path: "a.ts", statementMap: { "0": { start: { line: 1 }, end: { line: 3 } }, "1": { start: { line: 4 }, end: { line: 6 } } }, s: { "0": 1, "1": 0 }, branchMap: { "0": { locations: [{ start: { line: 2 }, end: { line: 2 } }] } }, b: { "0": [1, 0] } } }));
    process.env.ST3_COVERAGE_FILE = file;
    const result = ruleLineCoverage(root, ["a.ts#foo"]);
    delete process.env.ST3_COVERAGE_FILE;
    assert.equal(result.total, 3);
    assert.equal(result.covered, 3);
    assert.equal(result.branchCovered, 1);
    assert.equal(result.branchTotal, 2);
    assert.equal(result.symbols[0]?.symbol, "foo");
  });
});

describe("coverage snapshots", () => {
  it("stores and returns line history", () => {
    const db = openDb(":memory:");
    recordCoverageSnapshot(db, "doc", [{ file: "a.ts", covered: 2, total: 4, percent: 50 }]);
    recordCoverageSnapshot(db, "doc", [{ file: "a.ts", covered: 3, total: 4, percent: 75 }]);
    const history = listCoverageHistory(db, "doc");
    assert.equal(history[0]?.percent, 75);
    assert.equal(history[1]?.percent, 50);
  });
});

describe("coverage retention", () => {
  it("keeps snapshots per document", () => {
    const db = openDb(":memory:");
    recordCoverageSnapshot(db, "other", [{ file: "b.ts", covered: 1, total: 2, percent: 50 }]);
    for (let index = 0; index < 55; index += 1) recordCoverageSnapshot(db, "doc", [{ file: "a.ts", covered: index, total: 100, percent: index }]);
    const docHistory = listCoverageHistory(db, "doc", 100);
    const otherHistory = listCoverageHistory(db, "other", 100);
    assert.equal(docHistory.length, 50);
    assert.equal(otherHistory.length, 1);
  });
});

describe("coverage summary adapter", () => {
  it("reads coverage-summary.json", () => {
    const root = mkdtempSync(join(tmpdir(), "st3-summary-"));
    const file = join(root, "coverage-summary.json");
    writeFileSync(file, JSON.stringify({ "a.ts": { lines: { covered: 5, total: 10, pct: 50 }, branches: { covered: 1, total: 2, pct: 50 } } }));
    process.env.ST3_COVERAGE_FILE = file;
    const result = readLineCoverage(root);
    delete process.env.ST3_COVERAGE_FILE;
    assert.equal(result.files[0]?.percent, 50);
    assert.equal((result.files[0] as { branchPercent?: number | null })?.branchPercent, 50);
  });
});

describe("class method coverage", () => {
  it("resolves Class.method codeRefs", () => {
    const root = mkdtempSync(join(tmpdir(), "st3-method-"));
    writeFileSync(join(root, "a.ts"), "export class C {\n  foo() { return 1; }\n}\n");
    const file = join(root, "coverage-final.json");
    writeFileSync(file, JSON.stringify({ "a.ts": { path: "a.ts", statementMap: { "0": { start: { line: 1 }, end: { line: 3 } } }, s: { "0": 1 } } }));
    process.env.ST3_COVERAGE_FILE = file;
    const result = ruleLineCoverage(root, ["a.ts#C.foo"]);
    delete process.env.ST3_COVERAGE_FILE;
    assert.ok(result.total > 0);
  });
});
