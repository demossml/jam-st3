import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { readConfig, readConfigFile } from "../src/config";

const base = {
  JAM_API: "http://127.0.0.1:8787",
  JAM_DOCS: "doc-default",
  T3_MCP_ENDPOINT: "http://127.0.0.1:3773/mcp",
  T3_CREDENTIAL: "credential",
  T3_PROJECT_ID: "project",
};

describe("config", () => {
  it("applies defaults", () => {
    const config = readConfig(base);
    assert.equal(config.port, 8790);
    assert.equal(config.coalesceMs, 200);
    assert.equal(config.pollMs, 300);
    assert.deepEqual(config.jamDocs, ["doc-default"]);
    assert.equal(config.tenantId, "default");
  });

  it("parses doc allowlist and numeric overrides", () => {
    const config = readConfig({
      ...base,
      JAM_DOCS: "doc-a, doc-b ,",
      BRIDGE_PORT: "9001",
      COALESCE_MS: "50",
      ALLOW_WRITE: "0",
    });
    assert.deepEqual(config.jamDocs, ["doc-a", "doc-b"]);
    assert.equal(config.port, 9001);
    assert.equal(config.coalesceMs, 50);
  });

  it("rejects a missing docs allowlist", () => {
    assert.throws(() => readConfig({ ...base, JAM_DOCS: undefined }), /jamDocs/);
  });

  it("rejects a missing api url", () => {
    assert.throws(() => readConfig({ ...base, JAM_API: undefined }), /jamApi/);
  });

  it("rejects a non-numeric port", () => {
    assert.throws(() => readConfig({ ...base, BRIDGE_PORT: "eighty" }), /port/);
  });

  it("rejects a relative endpoint", () => {
    assert.throws(
      () => readConfig({ ...base, T3_MCP_ENDPOINT: "/mcp" }),
      /t3Endpoint/,
    );
  });
});

describe("config file", () => {
  it("reads a config file and lets env override it", () => {
    const dir = mkdtempSync(join(tmpdir(), "st3-cfg-"));
    const path = join(dir, "config.json");
    writeFileSync(
      path,
      JSON.stringify({
        jamUrl: "http://127.0.0.1:8787",
        jamDocs: ["doc-1"],
        t3Endpoint: "http://127.0.0.1:3773/mcp",
        t3Credential: "token",
        t3ProjectId: "p1",
        t3ThreadId: "t1",
        port: 8790,
        dbPath: join(dir, "db.sqlite"),
        coalesceMs: 200,
        pollMs: 300,
      }),
    );
    const config = readConfigFile(path, { BRIDGE_PORT: "8791" });
    assert.equal(config.jamApi, "http://127.0.0.1:8787");
    assert.equal(config.t3ThreadId, "t1");
    assert.equal(config.port, 8791);
  });
});
