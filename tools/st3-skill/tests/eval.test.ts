import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "vitest";
import { runEvalCases, type IEvalCase } from "../src/eval/runner";

describe("golden evals", () => {
  it("passes the workflow tab golden suite", async () => {
    const path = join(process.cwd(), "evals", "workflow-tabs.json");
    const cases = JSON.parse(readFileSync(path, "utf8")) as IEvalCase[];
    const report = await runEvalCases(cases);
    assert.equal(report.ok, true, JSON.stringify(report, null, 2));
    assert.equal(report.failed, 0);
  });

  it("reports a failing expectation", async () => {
    const report = await runEvalCases([
      {
        id: "bad-transition",
        fixture: "combined",
        tool: "board_open_workflow",
        args: { request: "Открой приёмку и списание" },
        expect: { action: "created" },
      },
    ]);
    assert.equal(report.ok, false);
    assert.equal(report.failed, 1);
  });
});
