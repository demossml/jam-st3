import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  assertHierarchy,
  expansionId,
  reconcileExpansion,
  type IExpansionInput,
} from "../src/expand/model";

const input = (overrides: Partial<IExpansionInput> = {}): IExpansionInput => ({
  parentId: "doctor",
  level: 1,
  codeHash: "hash-a",
  generatorVersion: 1,
  children: [{ id: "node" }, { id: "jam" }],
  ...overrides,
});

describe("expansion model", () => {
  it("creates a stable expansion id", () => {
    assert.equal(expansionId(input()), expansionId(input()));
  });

  it("reuses a fresh expansion", () => {
    const first = reconcileExpansion(input());
    const again = reconcileExpansion(input(), first.record);
    assert.equal(again.reused, true);
    assert.equal(again.record.id, first.record.id);
  });

  it("marks a changed code hash as stale and diffs children", () => {
    const first = reconcileExpansion(input());
    const next = reconcileExpansion(
      input({
        codeHash: "hash-b",
        children: [{ id: "jam" }, { id: "health" }],
      }),
      first.record,
    );
    assert.equal(next.stale, true);
    assert.deepEqual(next.added, ["health"]);
    assert.deepEqual(next.removed, ["node"]);
  });

});

describe("expansion validation", () => {
  it("rejects duplicate children", () => {
    assert.throws(
      () => assertHierarchy(input({ children: [{ id: "a" }, { id: "a" }] }), new Map()),
      /duplicate child/,
    );
  });

  it("rejects hierarchy cycles", () => {
    const parents = new Map<string, string | undefined>([
      ["doctor", "root"],
      ["root", "doctor"],
    ]);
    assert.throws(
      () => assertHierarchy(input({ children: [{ id: "root" }] }), parents),
      /hierarchy cycle/,
    );
  });

  it("rejects more than 64 children", () => {
    const children = Array.from({ length: 65 }, (_, index) => ({
      id: `c${index}`,
    }));
    assert.throws(
      () => assertHierarchy(input({ children }), new Map()),
      /at most 64/,
    );
  });
});
