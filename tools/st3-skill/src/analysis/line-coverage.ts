/* oxlint-disable complexity */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

type FileCoverage = {
  path?: string;
  statementMap?: Record<string, { start: { line: number }; end: { line: number } }>;
  s?: Record<string, number>;
};

const candidates = (root: string) => [
  process.env.ST3_COVERAGE_FILE,
  resolve(root, "coverage/coverage-final.json"),
  resolve(root, "coverage/coverage-summary.json"),
].filter((value): value is string => Boolean(value));

export const readLineCoverage = (root: string) => {
  const file = candidates(root).find(candidate => existsSync(candidate));
  if (!file) return { file: null, files: [] as Array<{ file: string; covered: number; total: number; percent: number }> };
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, FileCoverage | { total?: unknown }>;
  const files = Object.entries(raw).flatMap(([key, value]) => {
    if (!value || !("statementMap" in value) || !value.statementMap || !value.s) return [];
    const lines = new Map<number, boolean>();
    for (const [id, statement] of Object.entries(value.statementMap)) {
      const covered = (value.s[id] ?? 0) > 0;
      for (let line = statement.start.line; line <= statement.end.line; line += 1) {
        lines.set(line, (lines.get(line) ?? false) || covered);
      }
    }
    const total = lines.size;
    const covered = [...lines.values()].filter(Boolean).length;
    return [{ file: value.path ?? key, covered, total, percent: total ? Math.round((covered / total) * 100) : 0 }];
  });
  return { file, files };
};
