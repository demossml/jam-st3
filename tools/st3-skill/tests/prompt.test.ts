import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { buildFocusPrompt } from "../src/focus/prompt";

describe("buildFocusPrompt", () => {
  it("includes scope, refs and acceptance", () => {
    const prompt = buildFocusPrompt({
      task: "Implement ScopeStore",
      scope: {
        id: "focus-1",
        docId: "doc",
        objectIds: ["a", "b"],
        edgeIds: ["e1"],
        depth: 2,
        createdAt: 1,
      },
      context: { codeRefs: ["src/a.ts"], tests: ["tests/a.test.ts"], contracts: [] },
      acceptance: ["tests pass", "no full redraw"],
    });
    assert.match(prompt, /Scope: a, b/);
    assert.match(prompt, /src\/a\.ts/);
    assert.match(prompt, /tests pass/);
    assert.match(prompt, /touch only scope/);
  });
});
