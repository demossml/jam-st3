import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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

  it("indexes APK Kotlin files and excludes build output", () => {
    const root = mkdtempSync(join(tmpdir(), "st3-apk-"));
    mkdirSync(join(root, "app"), { recursive: true });
    mkdirSync(join(root, "build"), { recursive: true });
    for (const name of ["ProductConfigCache.kt", "SellLauncher.kt", "FiscalDiscount.kt"]) {
      writeFileSync(join(root, "app", name), `class ${name.replace(".kt", "")} { fun run() {} }\n`);
    }
    writeFileSync(join(root, "app", "script.kts"), "fun script() {}\n");
    writeFileSync(join(root, "build", "Ignored.kt"), "class Ignored {}\n");
    const files = listCodeFiles([root]).map(item => item.rel);
    assert.ok(files.includes("app/ProductConfigCache.kt"));
    assert.ok(files.includes("app/SellLauncher.kt"));
    assert.ok(files.includes("app/FiscalDiscount.kt"));
    assert.ok(files.includes("app/script.kts"));
    assert.ok(!files.some(item => item.startsWith("build/")));
  });
});
