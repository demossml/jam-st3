import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { applyBudget } from "../src/focus/budget";

describe("applyBudget", () => {
  it("keeps high priority within limit", () => {
    const result = applyBudget(
      [
        { id: "low", text: "1234", priority: 1 },
        { id: "high", text: "abcd", priority: 9 },
      ],
      4,
    );
    assert.deepEqual(result.items.map(item => item.id), ["high"]);
    assert.equal(result.dropped, 1);
  });

  it("skips an item that does not fit", () => {
    const result = applyBudget(
      [
        { id: "big", text: "12345", priority: 9 },
        { id: "small", text: "12", priority: 1 },
      ],
      4,
    );
    assert.deepEqual(result.items.map(item => item.id), ["small"]);
  });
});
