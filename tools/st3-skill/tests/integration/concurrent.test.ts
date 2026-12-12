import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import type { IBoardSnapshot } from "../../src/protocol/types";
import { createBoardClient } from "../../src/board/client";

const api = process.env.JAM_API ?? "http://127.0.0.1:8787";
const enabled = process.env.ST3_INTEGRATION === "1";
const headers = { "content-type": "application/json" };

const createDoc = async () => {
  const response = await fetch(`${api}/api/docs`, {
    method: "POST",
    headers,
    body: JSON.stringify({ title: "concurrent" }),
  });
  const body = (await response.json()) as { doc?: { id?: string } };
  const id = body.doc?.id;
  if (!id) throw new Error("create failed");
  return id;
};

const addSticky = (
  snapshot: IBoardSnapshot | null,
  id: string,
): IBoardSnapshot => {
  const base = snapshot ?? {
    doc: {
      version: 1 as const,
      title: "concurrent",
      objects: {},
      connectors: [],
      sizes: {},
      order: [],
      groups: [],
    },
    positions: {},
  };
  return {
    ...base,
    doc: {
      ...base.doc,
      objects: {
        ...base.doc.objects,
        [id]: { id, kind: "sticky", text: id, color: "sticker-yellow" },
      },
      sizes: { ...base.doc.sizes, [id]: { width: 120, height: 80 } },
      order: [...base.doc.order, id],
    },
    positions: { ...base.positions, [id]: { x: 0, y: 0 } },
  };
};

describe.runIf(enabled)("concurrent writers", () => {
  it("keeps all writes from 6 clients under contention", async () => {
    const docId = await createDoc();
    try {
      const clients = Array.from({ length: 6 }, () =>
        createBoardClient({ api, attempts: 12 }),
      );
      await Promise.all(
        clients.map((client, clientIndex) =>
          Promise.all(
            Array.from({ length: 4 }, (_, op) =>
              client.write(docId, current =>
                addSticky(current, `w${clientIndex}-${op}`),
              ),
            ),
          ),
        ),
      );
      const read = await clients[0]!.read(docId);
      expect(read.snapshot?.doc.order.length).toBe(24);
      assert.equal(read.rev >= 24, true);
    } finally {
      await fetch(`${api}/api/docs/${docId}`, { method: "DELETE" });
    }
  });
});
