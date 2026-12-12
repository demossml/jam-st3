import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { acquireLock } from "../src/lock";

describe("acquireLock", () => {
  it("rejects a second instance and allows reacquire after release", () => {
    const dir = mkdtempSync(join(tmpdir(), "st3-lock-"));
    const path = join(dir, "bridge.lock");
    const release = acquireLock(path);
    assert.throws(() => acquireLock(path), /another st3 bridge/);
    release();
    const again = acquireLock(path);
    again();
  });

  it("replaces a stale lock of a dead process", () => {
    const dir = mkdtempSync(join(tmpdir(), "st3-lock-"));
    const path = join(dir, "bridge.lock");
    writeFileSync(path, "999999");
    const release = acquireLock(path);
    release();
  });
});
