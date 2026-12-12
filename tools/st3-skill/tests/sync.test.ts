import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import type { IBoardClient } from "../src/board/client";
import type { IBoardSnapshot } from "../src/protocol/types";
import { createLogger } from "../src/logger";
import { runSync } from "../src/sync";

const snapshot = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "s",
    objects: {
      a: {
        id: "a",
        kind: "rect",
        text: "A",
        color: "shape-gray-tint",
        provenance: {
          state: "proposed",
          proposalId: "p",
          codeRefs: ["src/a.ts"],
        },
      },
    },
    connectors: [],
    sizes: { a: { width: 100, height: 60 } },
    order: ["a"],
  },
  positions: { a: { x: 0, y: 0 } },
});

describe("runSync", () => {
  it("marks a hypothesis implemented when its codeRefs exist", async () => {
    const root = mkdtempSync(join(tmpdir(), "st3-sync-"));
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n");
    let current = snapshot();
    const board: IBoardClient = {
      read: async () => ({ snapshot: current, rev: 1 }),
      write: async (_docId, mutate) => {
        current = mutate(current);
        return { rev: 2, snapshot: current };
      },
    };
    const result = await runSync(
      { board, log: createLogger(() => undefined), codeRoots: [root] },
      "d",
    );
    assert.deepEqual(result.implemented, ["a"]);
    assert.equal(current.doc.objects.a?.provenance?.state, "implemented");
  });
});
