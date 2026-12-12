import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createEchoFilter } from "../src/board/echo";
import { createSettleGate } from "../src/board/settle";

describe("settle gate", () => {
  it("allows the first apply, blocks reapply inside the window", () => {
    let now = 0;
    const gate = createSettleGate({ windowMs: 1_000, now: () => now });
    assert.equal(gate.canReapply(5), true);
    gate.noteWrite(5);
    assert.equal(gate.canReapply(5), false);
    now = 999;
    assert.equal(gate.canReapply(5), false);
    now = 1_000;
    assert.equal(gate.canReapply(5), true);
    assert.equal(gate.canReapply(6), false);
  });
});

describe("echo filter", () => {
  it("suppresses own writes and passes foreign ones", () => {
    let now = 0;
    const echo = createEchoFilter({ windowMs: 2_000, now: () => now });
    echo.mark(10, ["a", "b"]);
    assert.equal(echo.shouldEmit(10, ["a"]), false);
    assert.equal(echo.shouldEmit(11, ["a"]), false);
    assert.equal(echo.shouldEmit(11, ["a", "x"]), true);
    now = 2_001;
    assert.equal(echo.shouldEmit(11, ["a"]), true);
  });
});
