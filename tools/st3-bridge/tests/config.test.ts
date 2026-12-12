import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { readConfig } from "../src/config";

const base = {
  JAM_API: "http://127.0.0.1:8787",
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
    assert.equal(config.allowWrite, true);
    assert.deepEqual(config.jamDocs, []);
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
    assert.equal(config.allowWrite, false);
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
