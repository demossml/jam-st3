import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { openDb } from "../src/db";
import type { IBoardSnapshot } from "../src/protocol/types";
import { extractRules } from "../src/analysis/rules-extract";
import { approveRule, getRule, linkRuleTest, listRuleTests, listRules, recordSuiteRun, replaceTestIndex, suiteCoverage, upsertRule } from "../src/analysis/rule-store";
import { compareRules } from "../src/analysis/rule-compare";
import { markRuleStale, ruleInputHashes } from "../src/analysis/rule-engine";
import { applyTestProposal, generateTestProposal } from "../src/analysis/rule-proposals";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mapRuleTests } from "../src/analysis/test-index";
import { runRule } from "../src/analysis/rule-engine";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "rules",
    objects: {
      a: {
        id: "a",
        kind: "rect",
        text: "RULE: user cannot publish without email\nINVARIANT: email required\nINPUT: user.email: string\nOUTPUT: publish: boolean\nCODE: src/publish.ts#publish",
        color: "shape-gray-tint",
        provenance: { state: "implemented", codeRefs: ["src/publish.ts#publish"] },
      },
    },
    connectors: [],
    sizes: { a: { width: 200, height: 64 } },
    order: ["a"],
    groups: [],
  },
  positions: { a: { x: 0, y: 0 } },
});

describe("business rules", () => {
  it("extracts, stores and maps a rule", () => {
    const db = openDb(":memory:");
    const drafts = extractRules(snapshot(), ["a"], "doc");
    assert.equal(drafts.length, 1);
    assert.match(drafts[0]!.statement, /email required/);
    const rule = upsertRule(db, drafts[0]!);
    assert.equal(listRules(db, "doc").length, 1);
    replaceTestIndex(db, [{
      id: "tests/publish.test.ts#publish requires email",
      file: "tests/publish.test.ts",
      symbol: "publish",
      name: "publish requires email",
      codeHash: "h",
      updatedAt: Date.now(),
    }]);
    const tests = mapRuleTests(rule, [{
      id: "tests/publish.test.ts#publish requires email",
      file: "tests/publish.test.ts",
      symbol: "publish",
      name: "publish requires email",
      codeHash: "h",
      updatedAt: Date.now(),
    }]);
    assert.ok(tests.length > 0);
    linkRuleTest(db, tests[0]!);
  });

  it("runs linked tests and stores pass status", async () => {
    const db = openDb(":memory:");
    const rule = upsertRule(db, extractRules(snapshot(), ["a"], "doc")[0]!);
    approveRule(db, rule.id);
    const approved = getRule(db, rule.id)!;
    replaceTestIndex(db, [{
      id: "tests/publish.test.ts#publish requires email",
      file: "tests/publish.test.ts",
      symbol: "publish",
      name: "publish requires email",
      codeHash: "h",
      updatedAt: Date.now(),
    }]);
    linkRuleTest(db, {
      ruleId: rule.id,
      testId: "tests/publish.test.ts#publish requires email",
      confidence: 1,
      source: "explicit",
      authoritative: true,
    });
    const command = `node -e 'console.log(JSON.stringify({testResults:[{assertionResults:[{title:"publish requires email",status:"passed",duration:2}]}]}))'`;
    const result = await runRule({ db, rule: approved, cwd: process.cwd(), boardRev: 1, command });
    assert.equal(result.rule.status, "passing");
    assert.equal(result.runs[0]?.status, "pass");
  });
});

  it("marks a rule failing when a linked test fails", async () => {
    const db = openDb(":memory:");
    const rule = upsertRule(db, extractRules(snapshot(), ["a"], "doc")[0]!);
    approveRule(db, rule.id);
    const approved = getRule(db, rule.id)!;
    replaceTestIndex(db, [{ id: "tests/publish.test.ts#publish requires email", file: "tests/publish.test.ts", symbol: "publish", name: "publish requires email", codeHash: "h", updatedAt: Date.now() }]);
    linkRuleTest(db, { ruleId: rule.id, testId: "tests/publish.test.ts#publish requires email", confidence: 1, source: "explicit", authoritative: true });
    const command = `node -e 'console.log(JSON.stringify({testResults:[{assertionResults:[{title:"publish requires email",status:"failed",duration:2,failureMessages:["boom"]}]}]}))'`;
    const result = await runRule({ db, rule: approved, cwd: process.cwd(), boardRev: 1, command });
    assert.equal(result.rule.status, "failing");
    assert.equal(result.runs[0]?.status, "fail");
  });

  it("generates and applies a test proposal only with approval", () => {
    const db = openDb(":memory:");
    const rule = upsertRule(db, extractRules(snapshot(), ["a"], "doc")[0]!);
    const proposal = generateTestProposal(db, rule);
    assert.match(proposal.patch, /tests\//);
    const root = mkdtempSync(join(tmpdir(), "st3-proposal-"));
    assert.equal(applyTestProposal(db, proposal, root, false).applied, false);
    const result = applyTestProposal(db, proposal, root, true);
    assert.equal(result.applied, true);
    assert.ok(existsSync(join(root, proposal.testPath)));
    assert.match(readFileSync(join(root, proposal.testPath), "utf8"), /describe/);
  });

describe("rule staleness", () => {
  it("marks a passing rule stale when its test file changes", () => {
    const db = openDb(":memory:");
    const root = mkdtempSync(join(tmpdir(), "st3-stale-"));
    mkdirSync(join(root, "tests"));
    writeFileSync(join(root, "src.ts"), "export const value = 1;\n");
    writeFileSync(join(root, "tests", "value.test.ts"), "describe('value', () => { it('works', () => {}); });\n");
    const [draft] = extractRules(snapshot(), ["a"], "doc");
    const rule = upsertRule(db, draft!);
    approveRule(db, rule.id);
    replaceTestIndex(db, [
      { id: "tests/value.test.ts#works", file: "tests/value.test.ts", name: "works", codeHash: "old", updatedAt: Date.now() },
    ]);
    linkRuleTest(db, { ruleId: rule.id, testId: "tests/value.test.ts#works", confidence: 1, source: "explicit", authoritative: true });
    const current = getRule(db, rule.id)!;
    const hashes = ruleInputHashes(current, root, listRuleTests(db, rule.id));
    current.codeHash = hashes.codeHash;
    current.testHash = hashes.testHash;
    current.status = "passing";
    const stale = markRuleStale(db, current, root);
    assert.equal(stale.status, "passing");
    writeFileSync(join(root, "tests", "value.test.ts"), "changed test code\n");
    const changed = markRuleStale(db, current, root);
    assert.equal(changed.status, "stale");
  });
});

describe("rule compare and suite coverage", () => {
  it("matches rules across documents and reports coverage", () => {
    const db = openDb(":memory:");
    const [draft] = extractRules(snapshot(), ["a"], "doc-a");
    const a = upsertRule(db, draft!, "default");
    const b = upsertRule(db, { ...draft!, docId: "doc-b" }, "default");
    const diff = compareRules(db, "doc-a", "doc-b");
    assert.equal(diff.matched.length, 1);
    assert.equal(diff.onlyA.length, 0);
    assert.equal(diff.onlyB.length, 0);
    assert.equal(diff.matched[0]?.a.id, a.id);
    assert.equal(diff.matched[0]?.b.id, b.id);
    replaceTestIndex(db, [{ id: "tests/value.test.ts#works", file: "tests/value.test.ts", name: "works", codeHash: "x", updatedAt: Date.now() }]);
    recordSuiteRun(db, "doc-a", [{ name: "works", status: "pass" }, { name: "other", status: "fail" }]);
    const coverage = suiteCoverage(db, "doc-a");
    assert.equal(coverage.latest?.total, 2);
    assert.equal(coverage.latest?.failed, 1);
    assert.equal(coverage.files[0]?.file, "tests/value.test.ts");
  });
});
