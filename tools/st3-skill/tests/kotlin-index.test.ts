import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { indexFile } from "../src/expand/code-index";
import { listCodeFiles } from "../src/analysis/extract";

describe("kotlin index", () => {
  it("finds classes, objects and functions", () => {
    const root = mkdtempSync(join(tmpdir(), "st3-kt-"));
    const file = join(root, "SellHandler.kt");
    writeFileSync(file, "class SellHandler {\n  fun handleSell() {}\n}\nobject Cache {\n  fun get() {}\n}\nfun topLevel() {}\n");
    const index = indexFile(file);
    assert.ok(index.symbols.some(symbol => symbol.id.endsWith("#SellHandler")));
    assert.ok(index.symbols.some(symbol => symbol.id.endsWith("#SellHandler.handleSell")));
    assert.ok(index.symbols.some(symbol => symbol.id.endsWith("#Cache.get")));
    assert.ok(index.symbols.some(symbol => symbol.id.endsWith("#topLevel")));
    assert.ok(listCodeFiles([root]).some(item => item.rel.endsWith(".kt")));
  });
});
