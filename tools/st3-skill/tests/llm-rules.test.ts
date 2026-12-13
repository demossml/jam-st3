import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import { extractLlmRules } from "../src/analysis/llm-rules";

const snapshot: IBoardSnapshot = {
  doc: {
    version: 1,
    title: "t",
    objects: { a: { id: "a", kind: "rect", text: "RULE: test", color: "shape-gray-tint" } },
    connectors: [],
    sizes: { a: { width: 100, height: 50 } },
    order: ["a"],
    groups: [],
  },
  positions: { a: { x: 0, y: 0 } },
};

describe("llm rules", () => {
  it("returns no candidates without API key", async () => {
    const previous = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    try {
      assert.deepEqual(await extractLlmRules(snapshot, ["a"], "doc", []), []);
    } finally {
      if (previous) process.env.DEEPSEEK_API_KEY = previous;
    }
  });
});
