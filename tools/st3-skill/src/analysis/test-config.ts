/* oxlint-disable complexity */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type ITestConfig = {
  framework: "vitest" | "jest";
  command: string[];
  coverageCommand?: string[];
  coverageTimeoutMs?: number;
  timeoutMs: number;
  isolatedWorktree: boolean;
  allowedRoots?: string[];
};

export const readTestConfig = (root: string): ITestConfig | null => {
  const path = join(root, "st3.test.json");
  if (!existsSync(path)) return null;
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as Partial<ITestConfig>;
    if (!value.command?.length || !value.command.every(item => typeof item === "string")) return null;
    return {
      framework: value.framework === "jest" ? "jest" : "vitest",
      command: value.command,
      timeoutMs: Math.max(1000, Math.min(600_000, value.timeoutMs ?? 120_000)),
      isolatedWorktree: value.isolatedWorktree ?? true,
      allowedRoots: value.allowedRoots,
    };
  } catch {
    return null;
  }
};

export const redactOutput = (value: string) => value
  .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[redacted]")
  .replace(/((?:token|secret|password|cookie)\s*[=:]\s*)[^\s"']+/gi, "$1[redacted]")
  .replace(/(gho_|sk-)[A-Za-z0-9_-]+/g, "[redacted]");
