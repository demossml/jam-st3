/* oxlint-disable complexity */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { listCodeFiles } from "./extract";
import type { IBusinessRule, IRuleTest, ITestCaseIndex } from "./rule-types";
import { replaceTestIndex } from "./rule-store";
import type { DatabaseSync } from "node:sqlite";

const TEST_FILE = /(^|\/)(tests?|__tests__)\//;
const TEST_NAME = /(?:^|[\n;])\s*(?:it|test)(?:\.each\([^)]*\))?\(\s*["'`]([^"'`]+)["'`]/g;
const IMPORT_NAME = /import\s+(?:type\s+)?\{([^}]+)\}\s+from/g;

export const buildTestIndex = (roots: string[]): ITestCaseIndex[] => {
  const out: ITestCaseIndex[] = [];
  for (const file of listCodeFiles(roots)) {
    if (!TEST_FILE.test(file.rel) && !/\.(test|spec)\.[tj]sx?$/.test(file.rel)) continue;
    const text = readFileSync(file.path, "utf8");
    const hash = createHash("sha256").update(text).digest("hex");
    const imports = [...text.matchAll(IMPORT_NAME)].flatMap(match =>
      match[1]!.split(",").map(value => value.trim().split(/\s+as\s+/)[0]!.trim()).filter(Boolean),
    );
    const names = [...text.matchAll(TEST_NAME)].map(match => match[1]!.trim()).filter(Boolean);
    const seen = new Map<string, number>();
    const rootKey = createHash("sha256").update(file.root).digest("hex").slice(0, 12);
    for (const name of names) {
      if (!name || name === "[" || name === "{" || name.startsWith("${")) continue;
      const baseId = `${rootKey}:${file.rel}#${name}`;
      const occurrence = (seen.get(baseId) ?? 0) + 1;
      seen.set(baseId, occurrence);
      out.push({
        id: occurrence === 1 ? baseId : `${baseId}#${occurrence}`,
        file: file.rel,
        symbol: imports.join(","),
        name,
        codeHash: hash,
        updatedAt: Date.now(),
      });
    }
  }
  return out;
};

export const refreshTestIndex = (db: DatabaseSync, roots: string[]) => {
  const tests = buildTestIndex(roots);
  replaceTestIndex(db, tests);
  return tests;
};

const ruleTokens = (rule: IBusinessRule) =>
  [
    ...(rule.codeRefs.map(ref => ref.split("#")[1]).filter(Boolean) as string[]),
    ...rule.statement.split(/[^a-zA-Z0-9_]+/),
  ]
    .map(value => value.toLowerCase())
    .filter(value => value.length >= 4);

export const mapRuleTests = (
  rule: IBusinessRule,
  tests: ITestCaseIndex[],
): IRuleTest[] => {
  const tokens = ruleTokens(rule);
  if (tokens.length === 0) return [];
  const symbols = rule.codeRefs.map(ref => ref.split("#")[1]).filter((value): value is string => Boolean(value));
  return tests
    .map(test => {
      const haystack = `${test.name}\n${test.symbol ?? ""}\n${test.file}`.toLowerCase();
      const matched = tokens.filter(token => haystack.includes(token)).length;
      const symbolMatch = symbols.some(symbol => test.symbol?.toLowerCase().includes(symbol.toLowerCase()));
      if (matched === 0) return null;
      if (symbols.length > 0 && !symbolMatch) return null;
      if (symbols.length === 0 && matched < 2) return null;
      return {
        ruleId: rule.id,
        testId: test.id,
        confidence: symbolMatch ? 0.9 : Math.min(0.8, 0.35 + matched * 0.15),
        source: (symbolMatch ? "symbol" : "name") as IRuleTest["source"],
        authoritative: Boolean(symbolMatch),
      };
    })
    .filter((link): link is IRuleTest => Boolean(link))
    .slice(0, 10);
};
