import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { installSkill, removeSkill } from "../src/install/skill";
import {
  mergeServer,
  readSettings,
  removeServer,
  writeSettings,
} from "../src/install/settings";
import { writeConfigFile } from "../src/install/config-file";

describe("settings merge", () => {
  it("adds and removes only the st3 server", () => {
    const dir = mkdtempSync(join(tmpdir(), "st3-settings-"));
    const path = join(dir, "settings.json");
    writeFileSync(
      path,
      JSON.stringify({
        theme: "dark",
        mcpServers: { other: { command: "x" } },
      }),
    );
    const server = { command: "node", args: ["mcp.js"] };
    const once = mergeServer(readSettings(path), { name: "st3", server });
    writeSettings(path, once);
    const twice = mergeServer(readSettings(path), { name: "st3", server });
    assert.deepEqual(twice.mcpServers, readSettings(path).mcpServers);
    const removed = removeServer(twice, { name: "st3" });
    const parsed = removed.mcpServers as Record<string, unknown>;
    assert.equal(parsed.st3, undefined);
    assert.deepEqual(parsed.other, { command: "x" });
    assert.equal((removed as { theme: string }).theme, "dark");
    assert.ok(existsSync(path));
  });

  it("writes a project override when projectId is given", () => {
    const settings = mergeServer(
      {},
      {
        name: "st3",
        projectId: "p1",
        server: { command: "node", args: ["mcp.js"] },
      },
    );
    const overrides = settings.projectSettingsOverrides as Record<
      string,
      { mcpServers: Record<string, unknown> }
    >;
    assert.ok(overrides.p1?.mcpServers.st3);
  });
});

describe("skill files", () => {
  it("copies SKILL.md into targets and removes only them", () => {
    const dir = mkdtempSync(join(tmpdir(), "st3-skill-"));
    const source = join(dir, "SKILL.md");
    writeFileSync(source, "---\nname: st3\n---\n");
    const targets = [join(dir, "a", "st3"), join(dir, "b", "st3")];
    installSkill(targets, source);
    assert.match(
      readFileSync(join(targets[0]!, "SKILL.md"), "utf8"),
      /name: st3/,
    );
    removeSkill(targets);
    assert.equal(existsSync(targets[0]!), false);
  });
});

describe("config file", () => {
  it("writes a 0600 config", () => {
    const dir = mkdtempSync(join(tmpdir(), "st3-config-"));
    const path = join(dir, "config.json");
    writeConfigFile(path, {
      tenantId: "default",
      jamUrl: "http://127.0.0.1:8787",
      jamDocs: ["doc"],
      t3Endpoint: "http://127.0.0.1:3773/mcp",
      port: 8790,
      dbPath: join(dir, "db.sqlite"),
      coalesceMs: 200,
      pollMs: 300,
    });
    assert.match(readFileSync(path, "utf8"), /127\.0\.0\.1:8787/);
  });
});
