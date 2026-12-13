/* oxlint-disable complexity */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

type FileCoverage = {
  path?: string;
  statementMap?: Record<string, { start: { line: number }; end: { line: number } }>;
  s?: Record<string, number>;
  branchMap?: Record<string, { locations: Array<{ start: { line: number }; end: { line: number } }> }>;
  b?: Record<string, number[]>;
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
  const summaryFiles = Object.entries(raw).flatMap(([key, value]) => {
    const summary = value as { lines?: { covered?: number; total?: number; pct?: number }; branches?: { covered?: number; total?: number; pct?: number } };
    if (!summary.lines || typeof summary.lines.total !== "number") return [];
    const total = summary.lines.total;
    const covered = summary.lines.covered ?? 0;
    const branchTotal = summary.branches?.total ?? 0;
    const branchCovered = summary.branches?.covered ?? 0;
    return [{ file: key, covered, total, percent: total ? Math.round((covered / total) * 100) : 0, branchCovered, branchTotal, branchPercent: branchTotal ? Math.round((branchCovered / branchTotal) * 100) : null }];
  });
  const files = summaryFiles.length ? summaryFiles : Object.entries(raw).flatMap(([key, value]) => {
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
    const branches = Object.values(value.b ?? {}).flat();
    const branchTotal = branches.length;
    const branchCovered = branches.filter(count => count > 0).length;
    return [{
      file: value.path ?? key, covered, total, percent: total ? Math.round((covered / total) * 100) : 0,
      branchCovered, branchTotal, branchPercent: branchTotal ? Math.round((branchCovered / branchTotal) * 100) : null,
    }];
  });
  return { file, files };
};

import { indexTypeScript } from "../expand/code-index";

const loadCoverageRaw = (root: string) => {
  const file = candidates(root).find(candidate => existsSync(candidate));
  if (!file) return { file: null, raw: {} as Record<string, FileCoverage> };
  return { file, raw: JSON.parse(readFileSync(file, "utf8")) as Record<string, FileCoverage> };
};

export const ruleLineCoverage = (root: string, codeRefs: string[]) => {
  const { raw } = loadCoverageRaw(root);
  let covered = 0;
  let total = 0;
  let branchCovered = 0;
  let branchTotal = 0;
  const symbols: Array<{ file: string; symbol: string; covered: number; total: number; percent: number | null; branchCovered: number; branchTotal: number; branchPercent: number | null }> = [];
  for (const ref of codeRefs) {
    const [rel, symbol] = ref.split("#");
    if (!rel || !symbol) continue;
    const entry = Object.entries(raw).find(([key, value]) => (value.path ?? key) === rel || (value.path ?? key).endsWith(`/${rel}`));
    if (!entry?.[1].statementMap || !entry[1].s) continue;
    let start = 0;
    let end = Number.MAX_SAFE_INTEGER;
    try {
      const source = indexTypeScript(rel, readFileSync(resolve(root, rel), "utf8"));
      const found = source.symbols.find(item => item.name === symbol || item.id === symbol || item.id.endsWith(symbol) || item.name === symbol.split(".").pop());
      if (found) { start = found.startLine; end = found.endLine; }
    } catch { continue; }
    const lines = new Map<number, boolean>();
    for (const [id, statement] of Object.entries(entry[1].statementMap)) {
      const hit = (entry[1].s[id] ?? 0) > 0;
      for (let line = Math.max(start, statement.start.line); line <= Math.min(end, statement.end.line); line += 1) {
        lines.set(line, (lines.get(line) ?? false) || hit);
      }
    }
    const symbolCovered = [...lines.values()].filter(Boolean).length;
    let symbolBranchCovered = 0;
    let symbolBranchTotal = 0;
    total += lines.size;
    covered += symbolCovered;
    for (const [id, branch] of Object.entries(entry[1].branchMap ?? {})) {
      const inRange = branch.locations.some(location => location.start.line <= end && location.end.line >= start);
      if (!inRange) continue;
      const counts = entry[1].b?.[id] ?? [];
      branchTotal += counts.length;
      branchCovered += counts.filter(count => count > 0).length;
      symbolBranchTotal += counts.length;
      symbolBranchCovered += counts.filter(count => count > 0).length;
    }
    symbols.push({ file: rel, symbol, covered: symbolCovered, total: lines.size, percent: lines.size ? Math.round((symbolCovered / lines.size) * 100) : null, branchCovered: symbolBranchCovered, branchTotal: symbolBranchTotal, branchPercent: symbolBranchTotal ? Math.round((symbolBranchCovered / symbolBranchTotal) * 100) : null });
  }
  return { covered, total, percent: total ? Math.round((covered / total) * 100) : null, branchCovered, branchTotal, branchPercent: branchTotal ? Math.round((branchCovered / branchTotal) * 100) : null, symbols };
};
