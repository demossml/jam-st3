import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { indexTypeScript } from "../src/expand/code-index";

const source = `
export function runDoctor(): number {
  return 1;
}

export class Health {
  checkJam(): boolean {
    return true;
  }
}
`;

describe("indexTypeScript", () => {
  it("indexes functions, classes and methods", () => {
    const index = indexTypeScript("doctor.ts", source);
    const names = index.symbols.map(symbol => `${symbol.kind}:${symbol.name}`);
    assert.deepEqual(names.sort(), ["class:Health", "function:runDoctor", "method:checkJam"]);
    assert.equal(index.hash.length, 64);
  });

  it("returns line ranges", () => {
    const index = indexTypeScript("doctor.ts", source);
    const runDoctor = index.symbols.find(symbol => symbol.name === "runDoctor");
    assert.equal(runDoctor?.startLine, 2);
    assert.equal(runDoctor?.endLine, 4);
  });
});
