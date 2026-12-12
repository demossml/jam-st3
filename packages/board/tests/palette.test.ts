import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { COLOR_IDS, TEXT_COLOR_IDS } from "@uikit/protocol";
import { COLORS, TEXT_COLORS } from "../src/board/model";

describe("palette parity with the protocol", () => {
  it("keeps the object palette in lockstep", () => {
    assert.deepEqual(Object.keys(COLORS).toSorted(), [...COLOR_IDS].toSorted());
  });

  it("keeps the text ink palette in lockstep", () => {
    assert.deepEqual(
      Object.keys(TEXT_COLORS).toSorted(),
      [...TEXT_COLOR_IDS].toSorted(),
    );
  });
});
