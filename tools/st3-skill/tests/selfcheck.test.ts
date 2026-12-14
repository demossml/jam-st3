import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { validateSelfCheck } from "../src/selfcheck";

describe("agent self-check", () => {
  it("accepts a complete verification block", () => {
    const root = mkdtempSync(join(tmpdir(), "st3-selfcheck-"));
    const file = join(root, "change.ts");
    writeFileSync(file, "export {};");
    const report = validateSelfCheck({
      summary: "done",
      changedFiles: ["change.ts"],
      checks: [{ command: "pnpm test", result: "pass", evidence: "tests passed" }],
      notVerified: ["container smoke"],
      assumptions: [],
      risks: ["runtime not installed"],
      claimedStatus: "partial",
      itemStatuses: ["implemented"],
    }, root);
    assert.equal(report.ok, true, report.errors.join("\n"));
  });

  it("rejects false done and pass without command", () => {
    const report = validateSelfCheck({
      claimedStatus: "done",
      itemStatuses: ["mitigated"],
      changedFiles: ["missing.ts"],
      checks: [{ command: "", result: "pass" }, { command: "pnpm test", result: "pass", evidence: "  " }],
      notVerified: ["smoke"],
      risks: [],
    });
    assert.equal(report.ok, false);
    assert.ok(report.errors.some(error => error.includes("cannot claim done")));
    assert.ok(report.errors.some(error => error.includes("pass check requires a command")));
    assert.ok(report.errors.some(error => error.includes("changed file")));
    assert.ok(report.errors.some(error => error.includes("risk entry")));
  });
});
