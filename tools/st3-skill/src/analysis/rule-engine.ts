/* oxlint-disable complexity, max-lines-per-function */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { IBusinessRule, IRuleRun, IRuleTest } from "./rule-types";
import { clearRuleTests, insertRuleRun, linkRuleTest, listRuleTests, listTestIndex, recordSuiteRun, setRuleCoverage, setRuleStatus, updateRuleRunMeta } from "./rule-store";
import { mapRuleTests } from "./test-index";
import { parseVitestJson, runTestCommand } from "./test-runner";
import { withIsolatedWorktree } from "./worktree";
import { readTestConfig } from "./test-config";
import { readLineCoverage } from "./line-coverage";
import { recordCoverageSnapshot } from "./rule-store";
import { runSandboxed, type ISandboxRunner } from "./sandbox";

export const linkRulesToTests = (db: DatabaseSync, rules: IBusinessRule[]) => {
  const tests = listTestIndex(db);
  let linked = 0;
  for (const rule of rules) {
    clearRuleTests(db, rule.id);
    for (const link of mapRuleTests(rule, tests)) {
      linkRuleTest(db, link);
      linked += 1;
    }
  }
  return linked;
};

const fileHash = (root: string, rel: string) => {
  try {
    return createHash("sha256").update(readFileSync(resolve(root, rel))).digest("hex");
  } catch {
    return null;
  }
};

export const ruleInputHashes = (rule: IBusinessRule, root: string, tests: IRuleTest[]) => {
  const codeHash = createHash("sha256")
    .update(rule.codeRefs.map(ref => `${ref}:${fileHash(root, ref.split("#")[0]!) ?? "missing"}`).join("|"))
    .digest("hex");
  const testHash = createHash("sha256")
    .update(tests.map(test => `${test.testId}:${fileHash(root, test.testId.split("#")[0]!) ?? "missing"}`).join("|"))
    .digest("hex");
  return { codeHash, testHash };
};

export const runRule = async (deps: {
  db: DatabaseSync;
  rule: IBusinessRule;
  command?: string;
  cwd: string;
  boardRev: number;
  isolated?: boolean;
  sandboxRunner?: ISandboxRunner;
}): Promise<{ rule: IBusinessRule; runs: IRuleRun[] }> => {
  const tests = listRuleTests(deps.db, deps.rule.id);
  if (deps.rule.status !== "approved" && deps.rule.status !== "active") {
    return { rule: deps.rule, runs: [] };
  }
  if (tests.length === 0) {
    setRuleStatus(deps.db, deps.rule.id, "unknown");
    return { rule: { ...deps.rule, status: "unknown" }, runs: [] };
  }
  const authoritative = tests.filter(test => test.authoritative);
  if (authoritative.length === 0) {
    setRuleStatus(deps.db, deps.rule.id, "uncovered");
    return { rule: { ...deps.rule, status: "uncovered" }, runs: [] };
  }
  const config = readTestConfig(deps.cwd);
  const hashes = ruleInputHashes(deps.rule, deps.cwd, authoritative);
  const linkedFiles = [...new Set(authoritative.map(test => test.testId.split("#")[0]!.replace(/^[a-f0-9]{12}:/, "")))];
  const command = deps.command ?? process.env.ST3_TEST_COMMAND ?? "pnpm exec vitest run --reporter=json";
  const filteredCommand = linkedFiles.length ? `${command} ${linkedFiles.map(file => JSON.stringify(file)).join(" ")}` : command;
  const isolated = deps.isolated ?? config?.isolatedWorktree ?? process.env.ST3_TEST_WORKTREE === "1";
  const execution = await withIsolatedWorktree(deps.cwd, isolated, async cwd => {
    const runArgs = async (argv: string[], timeoutMs?: number) => {
      if (config?.sandbox?.enabled) {
        return runSandboxed(
          { config: config.sandbox, cwd, argv, timeoutMs: timeoutMs ?? config.sandbox.timeoutMs ?? config.timeoutMs },
          deps.sandboxRunner,
        );
      }
      return runTestCommand({ cwd, command: argv[0]!, args: argv.slice(1), timeoutMs: timeoutMs ?? config?.timeoutMs });
    };
    const test = config
      ? await runArgs([...config.command, ...linkedFiles])
      : await runTestCommand({ cwd, command: filteredCommand });
    if (config?.coverageCommand?.length) {
      try {
        await runArgs(config.coverageCommand, config.coverageTimeoutMs ?? config.timeoutMs);
      } catch {
        // coverage is supplementary; test result remains authoritative
      }
    }
    return { test, lines: readLineCoverage(cwd) };
  });
  const parsed = parseVitestJson(execution.test.output);
  const suite = recordSuiteRun(deps.db, deps.rule.docId, parsed);
  const lines = execution.lines;
  if (lines.files.length) recordCoverageSnapshot(deps.db, deps.rule.docId, lines.files, suite.id);
  const runs: IRuleRun[] = [];
  for (const link of authoritative) {
    const matched = parsed.find(item =>
      item.name.toLowerCase().includes(link.testId.split("#").pop()!.toLowerCase()) ||
      link.testId.toLowerCase().includes(item.name.toLowerCase()),
    );
    const status = matched?.status ?? "error";
    const run: Omit<IRuleRun, "id"> = {
      ruleId: deps.rule.id,
      testId: link.testId,
      status,
      durationMs: matched?.durationMs ?? execution.test.durationMs,
      output: matched?.output ?? execution.test.output.slice(-4000),
      codeHash: createHash("sha256").update(execution.test.output).digest("hex"),
      boardRev: deps.boardRev,
      startedAt: Date.now() - execution.test.durationMs,
      finishedAt: Date.now(),
    };
    insertRuleRun(deps.db, run);
    runs.push({ ...run, id: "pending" });
  }
  const status: IBusinessRule["status"] = runs.some(run => run.status === "fail")
    ? "failing"
    : runs.every(run => run.status === "pass")
      ? "passing"
      : "unknown";
  setRuleStatus(deps.db, deps.rule.id, status);
  updateRuleRunMeta(deps.db, deps.rule.id, hashes.codeHash, hashes.testHash);
  setRuleCoverage(deps.db, {
    ruleId: deps.rule.id,
    linked: tests.length,
    authoritative: authoritative.length,
    passed: runs.filter(run => run.status === "pass").length,
    failed: runs.filter(run => run.status === "fail").length,
    skipped: runs.filter(run => run.status === "skip").length,
    errored: runs.filter(run => run.status === "error").length,
  });
  return { rule: { ...deps.rule, status }, runs };
};

export const markRuleStale = (db: DatabaseSync, rule: IBusinessRule, root: string): IBusinessRule => {
  const tests = listRuleTests(db, rule.id).filter(test => test.authoritative);
  if (!rule.codeHash && !rule.testHash) return rule;
  const hashes = ruleInputHashes(rule, root, tests);
  if ((rule.codeHash && rule.codeHash !== hashes.codeHash) || (rule.testHash && rule.testHash !== hashes.testHash)) {
    if (rule.status === "passing" || rule.status === "failing" || rule.status === "covered") {
      setRuleStatus(db, rule.id, "stale");
      return { ...rule, status: "stale" };
    }
  }
  return rule;
};
