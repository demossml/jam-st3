/* oxlint-disable complexity */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ISandboxConfig } from "./sandbox";

export type ITestConfig = {
  framework: "vitest" | "jest";
  command: string[];
  coverageCommand?: string[];
  coverageTimeoutMs?: number;
  timeoutMs: number;
  isolatedWorktree: boolean;
  allowedRoots?: string[];
  sandbox?: ISandboxConfig;
};

export const readTestConfig = (root: string): ITestConfig | null => {
  const path = join(root, "st3.test.json");
  if (!existsSync(path)) return null;
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as Partial<ITestConfig>;
    if (!value.command?.length || !value.command.every(item => typeof item === "string")) return null;
    const rawSandbox = (value as { sandbox?: Partial<ISandboxConfig> }).sandbox;
    const sandbox: ISandboxConfig | undefined = rawSandbox?.enabled
      ? {
          enabled: true,
          runtime: rawSandbox.runtime === "podman" ? "podman" : "docker",
          image: typeof rawSandbox.image === "string" && rawSandbox.image ? rawSandbox.image : "node:22-bookworm-slim",
          network: rawSandbox.network === "allowlisted" ? "allowlisted" : "none",
          memoryMb: Math.max(64, Math.min(16_384, Number(rawSandbox.memoryMb ?? 1024))),
          cpus: Math.max(0.1, Math.min(8, Number(rawSandbox.cpus ?? 1))),
          strict: rawSandbox.strict !== false,
          outputDir: typeof rawSandbox.outputDir === "string" ? rawSandbox.outputDir : undefined,
          timeoutMs: rawSandbox.timeoutMs ?? value.timeoutMs ?? 120_000,
        }
      : undefined;
    return {
      framework: value.framework === "jest" ? "jest" : "vitest",
      command: value.command,
      timeoutMs: Math.max(1000, Math.min(600_000, value.timeoutMs ?? 120_000)),
      isolatedWorktree: value.isolatedWorktree ?? true,
      allowedRoots: value.allowedRoots,
      sandbox,
    };
  } catch {
    return null;
  }
};

export const redactOutput = (value: string) => value
  .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[redacted]")
  .replace(/((?:token|secret|password|cookie)\s*[=:]\s*)[^\s"']+/gi, "$1[redacted]")
  .replace(/(gho_|sk-)[A-Za-z0-9_-]+/g, "[redacted]");
