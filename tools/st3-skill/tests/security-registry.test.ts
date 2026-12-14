import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { validateSecurityRegistry, verifySecurityRegistry } from "../src/security/registry";

describe("security remediation registry", () => {
  it("validates the repository registry", () => {
    const result = verifySecurityRegistry(join(process.cwd(), "..", ".."));
    assert.equal(result.ok, true, result.errors.join("\n"));
    assert.ok(result.findings.some(item => item.id === "AUD-001" && item.status === "mitigated"));
    assert.ok(result.findings.some(item => item.id === "AUD-007" && item.status === "mitigated"));
  });

  it("rejects verified findings without tests or existing evidence", () => {
    const root = mkdtempSync(join(tmpdir(), "st3-security-"));
    mkdirSync(join(root, "security"));
    const errors = validateSecurityRegistry({
      schema: 1,
      findings: [{ id: "X-1", title: "x", severity: "high", status: "verified", evidence: [{ file: "missing.ts" }], verification: { tests: ["missing.test.ts"] } }],
    }, root);
    assert.ok(errors.some(error => error.includes("missing test")));
    assert.ok(errors.some(error => error.includes("missing evidence")));
  });
});
