import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createLogger } from "../src/logger";

describe("logger", () => {
  it("writes json lines with base correlation fields", () => {
    const lines: string[] = [];
    const log = createLogger(line => lines.push(line), { docId: "doc-1" });
    log.warn("slow read", { rev: 12 });
    const entry = JSON.parse(lines[0]!) as Record<string, unknown>;
    assert.equal(entry.level, "warn");
    assert.equal(entry.message, "slow read");
    assert.equal(entry.docId, "doc-1");
    assert.equal(entry.rev, 12);
    assert.equal(typeof entry.ts, "string");
  });
});
