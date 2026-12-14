import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import type { IBoardClient } from "../src/board/client";
import type { IBoardSnapshot } from "../src/protocol/types";
import { callTool } from "../src/mcp/tools";
import { getLibraryItem, listLibraryItems } from "../src/libraries/library";

const initial = (): IBoardSnapshot => ({
  doc: { version: 1, title: "Libs", objects: { a: { id: "a", kind: "rect", text: "A", color: "shape-gray-tint", provenance: { state: "proposed", codeRefs: ["src/a.ts#A"] } }, b: { id: "b", kind: "rect", text: "B", color: "shape-gray-tint" } }, connectors: [{ id: "c", from: { objectId: "a", side: "e" }, to: { objectId: "b", side: "w" } }], sizes: { a: { width: 100, height: 50 }, b: { width: 100, height: 50 } }, order: ["a", "b"], tabs: [{ id: "tab-1", title: "Main", objectIds: [], kind: "workflow" }] },
  positions: { a: { x: 0, y: 0 }, b: { x: 200, y: 0 } },
});
const board = () => {
  let value = initial(); let rev = 1;
  const client: IBoardClient = {
    read: async () => ({ snapshot: value, rev }),
    write: async (_docId, mutate) => { value = mutate(value); rev += 1; return { rev, snapshot: value }; },
  };
  return { client, get: () => value };
};
describe("libraries", () => {
  it("lists built-in packs and preserves codeRefs on insert", async () => {
    assert.ok(listLibraryItems({ query: "kotlin" }).length > 0);
    const { client, get } = board();
    const first = await callTool({ board: client, allowWrite: true }, "library_insert", { docId: "doc", itemId: "apk-flow", tabId: "tab-1" }) as { objectIds: string[]; connectorIds: string[] };
    const second = await callTool({ board: client, allowWrite: true }, "library_insert", { docId: "doc", itemId: "apk-flow", tabId: "tab-1" }) as { objectIds: string[]; connectorIds: string[] };
    assert.equal(first.objectIds.length, 3);
    assert.ok(get().doc.tabs?.[0]?.objectIds.length === 6);
    const ids = get().doc.connectors.map(connector => connector.id);
    assert.equal(new Set(ids).size, ids.length);
    const y = get().positions[second.objectIds[0]!]!.y;
    assert.ok(y < 400);
    const custom = await callTool({ board: client, allowWrite: true }, "library_create_from_selection", { docId: "doc", objectIds: ["a"], title: "With ref", save: false }) as { item: { objects: Array<{ provenance?: { codeRefs?: string[] } }> } };
    assert.deepEqual(custom.item.objects[0]?.provenance?.codeRefs, ["src/a.ts#A"]);
  });
  it("creates project library from selection and deletes it", async () => {
    process.env.ST3_LIBRARIES_DIR = mkdtempSync(join(tmpdir(), "st3-libs-"));
    const { client } = board();
    const created = await callTool({ board: client, allowWrite: true }, "library_create_from_selection", { docId: "doc", objectIds: ["a", "b"], title: "Custom pair", tags: ["custom"] }) as { item: { id: string; objects: unknown[] }; saved: boolean };
    assert.equal(created.saved, true);
    assert.equal(created.item.objects.length, 2);
    assert.ok(listLibraryItems({ query: "Custom pair" }).some(item => item.id === created.item.id));
    const deleted = await callTool({ board: client, allowWrite: true }, "library_delete", { itemId: created.item.id }) as { deleted: boolean };
    assert.equal(deleted.deleted, true);
  });
});
