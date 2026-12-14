import { spawn, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export type ISandboxConfig = {
  enabled: boolean;
  runtime: "docker" | "podman";
  image: string;
  network: "none" | "allowlisted";
  memoryMb: number;
  cpus: number;
  strict?: boolean;
  outputDir?: string;
  timeoutMs?: number;
};

export type ISandboxRunInput = {
  config: ISandboxConfig;
  cwd: string;
  argv: string[];
  env?: Record<string, string>;
  timeoutMs?: number;
};

export type ISandboxResult = {
  code: number | null;
  output: string;
  durationMs: number;
};

export type ISandboxRunner = {
  run: (input: ISandboxRunInput) => Promise<ISandboxResult>;
};

export const isSandboxRuntimeAvailable = (runtime: string) => {
  const result = spawnSync(runtime, ["--version"], { stdio: "ignore" });
  return result.status === 0;
};

export const buildSandboxArgs = (input: ISandboxRunInput): string[] => {
  const config = input.config;
  const outputDir = config.outputDir ?? join(input.cwd, ".st3-out");
  mkdirSync(outputDir, { recursive: true });
  const args = [
    "run",
    "--rm",
    "--network",
    config.network === "none" ? "none" : "bridge",
    "--read-only",
    "--tmpfs",
    "/tmp",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--pids-limit",
    "256",
    "--memory",
    `${Math.max(64, config.memoryMb)}m`,
    "--cpus",
    String(Math.max(0.1, config.cpus)),
    "-v",
    `${input.cwd}:/workspace:ro`,
    "-v",
    `${outputDir}:/output:rw`,
    "-w",
    "/workspace",
    "-e",
    "CI=1",
    "-e",
    "HOME=/tmp",
  ];
  for (const [key, value] of Object.entries(input.env ?? {})) {
    args.push("-e", `${key}=${value}`);
  }
  args.push(config.image, ...input.argv);
  return args;
};

export const createContainerSandboxRunner = (): ISandboxRunner => ({
  run: async input => {
    if (!isSandboxRuntimeAvailable(input.config.runtime)) {
      throw new Error(
        `sandbox_unavailable: ${input.config.runtime} is not installed or not running`,
      );
    }
    const started = Date.now();
    const timeoutMs = input.timeoutMs ?? input.config.timeoutMs ?? 120_000;
    const { promise, resolve } = Promise.withResolvers<ISandboxResult>();
    const child = spawn(input.config.runtime, buildSandboxArgs(input), {
      cwd: input.cwd,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        TMPDIR: process.env.TMPDIR ?? "/tmp",
      },
    });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk.toString(); });
    child.stderr.on("data", chunk => { output += chunk.toString(); });
    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 2000).unref();
    }, timeoutMs);
    child.on("close", code => {
      clearTimeout(timeout);
      resolve({ code, output, durationMs: Date.now() - started });
    });
    child.on("error", error => {
      clearTimeout(timeout);
      resolve({
        code: null,
        output: `${output}\n${String(error)}`,
        durationMs: Date.now() - started,
      });
    });
    return promise;
  },
});

export const runSandboxed = async (
  input: ISandboxRunInput,
  runner?: ISandboxRunner,
): Promise<ISandboxResult> => {
  if (!input.config.enabled) {
    throw new Error("sandbox_disabled");
  }
  if (!runner && !isSandboxRuntimeAvailable(input.config.runtime) && input.config.strict !== false) {
    throw new Error(
      `sandbox_unavailable: ${input.config.runtime} is not installed or not running`,
    );
  }
  return (runner ?? createContainerSandboxRunner()).run(input);
};
