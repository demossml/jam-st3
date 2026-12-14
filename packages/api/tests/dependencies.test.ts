import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "vitest";

describe("dependency floor", () => {
  it("keeps Hono at or above the patched 4.13.27 line", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { dependencies?: Record<string, string> };
    const range = pkg.dependencies?.hono ?? "";
    const match = /(\d+)\.(\d+)\.(\d+)/.exec(range);
    assert.ok(match, `unexpected hono range: ${range}`);
    const [major, minor, patch] = match.slice(1).map(Number);
    assert.ok(major > 4 || (major === 4 && (minor > 13 || (minor === 13 && patch >= 27))), `hono ${range} is below 4.13.27`);
  });
});
