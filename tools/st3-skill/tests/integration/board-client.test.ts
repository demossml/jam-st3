import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import type { IBoardSnapshot } from "../../src/protocol/types";
import { createBoardClient } from "../../src/board/client";

const api = process.env.JAM_API ?? "http://127.0.0.1:8787";
const enabled = process.env.ST3_INTEGRATION === "1";

const empty = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "st3 integration",
    objects: {},
    connectors: [],
    sizes: {},
    order: [],
    groups: [],
  },
  positions: {},
});

const addSticky = (
  snapshot: IBoardSnapshot | null,
  id: string,
): IBoardSnapshot => {
  const base = snapshot ?? empty();
  return {
    doc: {
      ...base.doc,
      objects: {
        ...base.doc.objects,
        [id]: { id, kind: "sticky", text: `[todo] ${id}`, color: "yellow" },
      },
      sizes: { ...base.doc.sizes, [id]: { width: 120, height: 60 } },
      order: [...base.doc.order, id],
    },
    positions: { ...base.positions, [id]: { x: 0, y: 0 } },
  };
};

const createDoc = async () => {
  const response = await fetch(`${api}/api/docs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "st3 integration" }),
  });
  assert.equal(response.status, 201);
  const body = (await response.json()) as { doc: { id: string } };
  return body.doc.id;
};

const removeDoc = async (docId: string) => {
  await fetch(`${api}/api/docs/${docId}`, { method: "DELETE" });
};

describe.runIf(enabled)("board client (live api)", () => {
  it("writes with If-Match and keeps concurrent writers", async () => {
    const docId = await createDoc();
    try {
      const client = createBoardClient({ api, attempts: 6 });
      const first = await client.read(docId);
      assert.ok(first.rev >= 1);

      await Promise.all([
        client.write(docId, current => addSticky(current, "a")),
        client.write(docId, current => addSticky(current, "b")),
      ]);

      const after = await client.read(docId);
      const ids = after.snapshot?.doc.order ?? [];
      expect(ids).toEqual(expect.arrayContaining(["a", "b"]));
      assert.ok(after.rev >= first.rev + 2);
    } finally {
      await removeDoc(docId);
    }
  });

  it("merges an external edit made between read and write", async () => {
    const docId = await createDoc();
    try {
      const client = createBoardClient({ api });
      const current = await client.read(docId);
      assert.ok(current.snapshot);
      const external = structuredClone(current.snapshot!);
      external.doc.title = "renamed externally";
      const put = await fetch(`${api}/api/docs/${docId}/snapshot`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "if-match": String(current.rev),
        },
        body: JSON.stringify(external),
      });
      assert.equal(put.status, 200);

      await client.write(docId, snapshot => addSticky(snapshot, "c"));
      const after = await client.read(docId);
      assert.equal(after.snapshot?.doc.title, "renamed externally");
      assert.ok(after.snapshot?.doc.order.includes("c"));
    } finally {
      await removeDoc(docId);
    }
  });
});
