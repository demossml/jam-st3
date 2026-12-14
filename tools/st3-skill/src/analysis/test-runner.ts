/* oxlint-disable complexity */
import { spawn } from "node:child_process";
import { redactOutput } from "./test-config";

export type ITestResult = {
  name: string;
  status: "pass" | "fail" | "skip" | "error";
  durationMs: number;
  output?: string;
};

const parseText = (text: string): ITestResult[] => {
  const results: ITestResult[] = [];
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const match = line.match(/^(\s*)(✓|✔|✕|✗|×|○)\s+(.+?)(?:\s+\(\d+\s*ms\))?\s*$/);
    if (!match) continue;
    const indent = match[1]!.length;
    const marker = match[2];
    const name = match[3]!.trim();
    let context = "";
    for (let prev = index - 1; prev >= 0; prev -= 1) {
      const candidate = lines[prev]!;
      if (!candidate.trim() || /^\s*(✓|✔|✕|✗|×|○)/.test(candidate)) continue;
      if ((candidate.match(/^\s*/)?.[0].length ?? 0) < indent) {
        context = candidate.trim();
        break;
      }
    }
    results.push({ name: context ? `${context} > ${name}` : name, status: marker === "✓" || marker === "✔" ? "pass" : marker === "○" ? "skip" : "fail", durationMs: 0, output: line });
  }
  return results;
};

export const parseVitestJson = (text: string): ITestResult[] => {
  const trimmed = text.trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return parseText(trimmed);
  try {
    const data = JSON.parse(trimmed.slice(start, end + 1)) as {
      testResults?: Array<{
        assertionResults?: Array<{
          title?: string;
          fullName?: string;
          status?: string;
          duration?: number;
          failureMessages?: string[];
        }>;
      }>;
    };
    const out: ITestResult[] = [];
    for (const file of data.testResults ?? []) {
      for (const assertion of file.assertionResults ?? []) {
        const name = assertion.fullName ?? assertion.title ?? "";
        if (!name) continue;
        const status =
          assertion.status === "passed" ? "pass" :
          assertion.status === "failed" ? "fail" :
          assertion.status === "skipped" || assertion.status === "pending" ? "skip" : "error";
        out.push({
          name,
          status,
          durationMs: assertion.duration ?? 0,
          output: assertion.failureMessages?.join("\n"),
        });
      }
    }
    return out;
  } catch {
    return parseText(text);
  }
};


const SAFE_ENV_KEYS = [
  "PATH", "HOME", "USER", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL",
  "NODE_ENV", "NODE_PATH", "PNPM_HOME", "XDG_CACHE_HOME", "XDG_CONFIG_HOME",
];

export const parseCommandLine = (line: string): string[] => {
  const args: string[] = [];
  let current = "";
  let quote: "'" | "\"" | null = null;
  for (const char of line) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === "'" || char === "\"") {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) { args.push(current); current = ""; }
      continue;
    }
    if (/[;&|`$<>]/.test(char)) {
      throw new Error("shell metacharacters are not allowed in test commands");
    }
    current += char;
  }
  if (quote) throw new Error("unterminated quote in test command");
  if (current) args.push(current);
  if (args.length === 0) throw new Error("empty test command");
  return args;
};

const safeTestEnv = () => {
  const env: NodeJS.ProcessEnv = { CI: "1" };
  for (const key of SAFE_ENV_KEYS) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return env;
};

export const runTestCommand = async (input: {
  cwd: string;
  command: string;
  args?: string[];
  timeoutMs?: number;
}): Promise<{ code: number | null; output: string; durationMs: number }> => {
  const started = Date.now();
  let argv: string[];
  try {
    argv = input.args !== undefined ? [input.command, ...input.args] : parseCommandLine(input.command);
  } catch (error) {
    return { code: null, output: String(error), durationMs: Date.now() - started };
  }
  return new Promise(resolve => {
    const child = spawn(argv[0]!, argv.slice(1), {
      cwd: input.cwd,
      shell: false,
      env: safeTestEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk.toString(); });
    child.stderr.on("data", chunk => { output += chunk.toString(); });
    const timer = setTimeout(() => child.kill("SIGTERM"), input.timeoutMs ?? 120_000);
    child.on("close", code => {
      clearTimeout(timer);
      resolve({ code, output: redactOutput(output), durationMs: Date.now() - started });
    });
    child.on("error", error => {
      clearTimeout(timer);
      resolve({ code: null, output: `${output}\n${String(error)}`, durationMs: Date.now() - started });
    });
  });
};
