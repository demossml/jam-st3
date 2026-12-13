import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { IBusinessRule, IRuleRun } from "./rule-types";
import { clearRuleTests, insertRuleRun, linkRuleTest, listRuleTests, listTestIndex, setRuleStatus } from "./rule-store";
import { mapRuleTests } from "./test-index";
import { parseVitestJson, runTestCommand } from "./test-runner";
import { withIsolatedWorktree } from "./worktree";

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

export const runRule = async (deps: {
  db: DatabaseSync;
  rule: IBusinessRule;
  command?: string;
  cwd: string;
  boardRev: number;
  isolated?: boolean;
}): Promise<{ rule: IBusinessRule; runs: IRuleRun[] }> => {
  const tests = listRuleTests(deps.db, deps.rule.id);
  if (tests.length === 0) {
    setRuleStatus(deps.db, deps.rule.id, "unknown");
    return { rule: { ...deps.rule, status: "unknown" }, runs: [] };
  }
  const command = deps.command ?? process.env.ST3_TEST_COMMAND ?? "pnpm exec vitest run --reporter=json";
  const isolated = deps.isolated ?? process.env.ST3_TEST_WORKTREE === "1";
  const result = await withIsolatedWorktree(deps.cwd, isolated, cwd =>
    runTestCommand({ cwd, command }),
  );
  const parsed = parseVitestJson(result.output);
  const runs: IRuleRun[] = [];
  for (const link of tests) {
    const matched = parsed.find(item =>
      item.name.toLowerCase().includes(link.testId.split("#").pop()!.toLowerCase()) ||
      link.testId.toLowerCase().includes(item.name.toLowerCase()),
    );
    const status = matched?.status ?? "error";
    const run: Omit<IRuleRun, "id"> = {
      ruleId: deps.rule.id,
      testId: link.testId,
      status,
      durationMs: matched?.durationMs ?? result.durationMs,
      output: matched?.output ?? result.output.slice(-4000),
      codeHash: createHash("sha256").update(result.output).digest("hex"),
      boardRev: deps.boardRev,
      startedAt: Date.now() - result.durationMs,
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
  return { rule: { ...deps.rule, status }, runs };
};
