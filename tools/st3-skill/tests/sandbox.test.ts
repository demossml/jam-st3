import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { buildSandboxArgs, runSandboxed, type ISandboxConfig, type ISandboxRunner } from "../src/analysis/sandbox";
import { readTestConfig } from "../src/analysis/test-config";

const config: ISandboxConfig = {
  enabled: true,
  runtime: "docker",
  image: "node:22",
  network: "none",
  memoryMb: 512,
  cpus: 1,
  strict: true,
};

describe("sandbox runner", () => {
  it("builds isolated container arguments with limits and no network", () => {
    const cwd = mkdtempSync(join(tmpdir(), "st3-sandbox-"));
    const args = buildSandboxArgs({ config, cwd, argv: ["node", "-v"], env: { CI: "1" } });
    assert.ok(args.includes("--read-only"));
    assert.ok(args.includes("--cap-drop"));
    assert.ok(args.includes("--memory"));
    const network = args.indexOf("--network");
    assert.equal(args[network + 1], "none");
    assert.equal(args.at(-2), "node");
    assert.equal(args.at(-1), "-v");
    assert.ok(args.some(value => value.startsWith(`${cwd}:/workspace:ro`)));
  });

  it("uses the injected runner without host execution", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "st3-sandbox-"));
    let seen: string[] = [];
    const runner: ISandboxRunner = {
      run: async input => {
        seen = input.argv;
        return { code: 0, output: "ok", durationMs: 1 };
      },
    };
    const result = await runSandboxed({ config, cwd, argv: ["vitest", "--run"] }, runner);
    assert.equal(result.code, 0);
    assert.deepEqual(seen, ["vitest", "--run"]);
  });

  it("fails closed when the configured runtime is missing", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "st3-sandbox-"));
    await assert.rejects(
      () => runSandboxed({ config: { ...config, runtime: "st3-missing-runtime" as "docker" }, cwd, argv: ["node", "-v"] }),
      /sandbox_unavailable/,
    );
  });

  it("parses sandbox config from st3.test.json", () => {
    const cwd = mkdtempSync(join(tmpdir(), "st3-sandbox-cfg-"));
    writeFileSync(join(cwd, "st3.test.json"), JSON.stringify({ command: ["pnpm", "test"], sandbox: { enabled: true, runtime: "podman", memoryMb: 2048, cpus: 2 } }));
    const parsed = readTestConfig(cwd);
    assert.equal(parsed?.sandbox?.enabled, true);
    assert.equal(parsed?.sandbox?.runtime, "podman");
    assert.equal(parsed?.sandbox?.memoryMb, 2048);
  });
});
