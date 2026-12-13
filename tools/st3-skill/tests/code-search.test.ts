import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { searchSymbols } from "../src/expand/code-index";

const root = () => {
  const dir = mkdtempSync(join(tmpdir(), "st3-search-"));
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(
    join(dir, "src", "errors.ts"),
    "export class BoardConflictError extends Error {}\nexport function makeError() { return 1; }\n",
  );
  writeFileSync(
    join(dir, "src", "client.ts"),
    "export const readSnapshot = async () => 1;\nexport class Client {\n  get() { return 1; }\n}\n",
  );
  return dir;
};

describe("searchSymbols", () => {
  it("finds an exact class by block text", () => {
    const candidates = searchSymbols([root()], "BoardConflictError");
    assert.equal(candidates[0]?.symbol, "BoardConflictError");
    assert.match(candidates[0]?.codeRef ?? "", /errors\.ts/);
  });

  it("finds a method from a block label", () => {
    const candidates = searchSymbols([root()], "readSnapshot: GET /snapshot");
    assert.equal(candidates[0]?.symbol, "readSnapshot");
    assert.equal(candidates[0]?.kind, "function");
  });

  it("returns empty for unknown text", () => {
    assert.deepEqual(searchSymbols([root()], "completely unknown symbol"), []);
  });
});
