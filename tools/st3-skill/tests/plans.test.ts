import assert from "node:assert/strict";
import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { readPlanManifest, renderPlanMarkdown, stalePlanItems, validatePlanManifest } from "../src/plans/registry";

describe("plan manifests", () => {
  it("validates repository manifest and renders deterministic markdown", () => {
    const repo = join(process.cwd(), "..", "..");
    const manifest = readPlanManifest(join(repo, "plans", "agent-reliability.json"));
    const errors = validatePlanManifest(manifest, repo);
    assert.equal(errors.length, 0, errors.join("\n"));
    const md = renderPlanMarkdown(manifest);
    assert.match(md, /Board identity guard/);
    assert.match(md, /\[~\]/);
  });

  it("rejects verified items without evidence and detects stale files", () => {
    const root = mkdtempSync(join(tmpdir(), "st3-plan-"));
    const file = join(root, "test.ts");
    writeFileSync(file, "x");
    const manifest = {
      id: "tmp", version: 1, title: "Tmp",
      items: [
        { id: "a", title: "A", status: "verified" as const, evidence: { tests: ["missing.test.ts"] } },
        { id: "b", title: "B", status: "verified" as const, evidence: { tests: ["test.ts"] }, updatedAt: "2020-01-01" },
      ],
    };
    const errors = validatePlanManifest(manifest, root);
    assert.ok(errors.some(item => item.includes("missing test")));
    const stale = stalePlanItems({ ...manifest, items: [manifest.items[1]!] }, root);
    assert.equal(stale.length, 1);
  });
});
