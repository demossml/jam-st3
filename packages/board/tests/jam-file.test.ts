import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { decryptBoardSnapshot, encryptBoardSnapshot } from "../src/board/e2ee";
import { exportJamFile, importJamFile } from "../src/board/jam-file";
import type { BoardStateDoc } from "../src/board/model";
import { webcrypto } from "node:crypto";

const snapshot = (): BoardStateDoc => ({
  doc: {
    version: 1, title: "Offline", objects: { a: { id: "a", kind: "rect", text: "A", color: "shape-gray-tint" } },
    connectors: [], sizes: { a: { width: 100, height: 40 } }, order: ["a"],
    tabs: [{ id: "tab-1", title: "Main", objectIds: ["a"], kind: "workflow" }],
  },
  positions: { a: { x: 0, y: 0 } },
});

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });

describe("jam file and encryption", () => {
  it("round-trips .jam export/import", () => {
    const text = exportJamFile(snapshot(), { docId: "doc-1" });
    const imported = importJamFile(text);
    assert.equal(imported.docId, "doc-1");
    assert.deepEqual(imported.snapshot, snapshot());
    assert.throws(() => importJamFile("{}"), /unsupported_format/);
  });
  it("encrypts and decrypts board snapshot with doc AAD and bounds", async () => {
    const envelope = await encryptBoardSnapshot(snapshot(), "correct horse battery", 60_000, "doc-1");
    assert.equal(envelope.format, "jam-board-encrypted");
    assert.ok(!JSON.stringify(envelope).includes("Offline"));
    assert.deepEqual(await decryptBoardSnapshot(envelope, "correct horse battery", "doc-1"), snapshot());
    await assert.rejects(() => decryptBoardSnapshot(envelope, "wrong password", "doc-1"), /wrong_passphrase/);
    await assert.rejects(() => decryptBoardSnapshot(envelope, "correct horse battery", "doc-2"), /wrong_passphrase/);
    await assert.rejects(() => encryptBoardSnapshot(snapshot(), "correct horse battery", 1000, "doc-1"), /invalid_iterations/);
    await assert.rejects(() => encryptBoardSnapshot(snapshot(), "correct horse battery", 60_000, ""), /doc_id_required/);
    await assert.rejects(() => decryptBoardSnapshot({ ...envelope, iterations: 1 }, "correct horse battery", "doc-1"), /invalid_iterations/);
  });
  it("includes inline data-url assets in .jam export", () => {
    const source = snapshot();
    source.doc.objects.a!.html = '<img src="data:image/png;base64,AAAA">';
    const imported = importJamFile(exportJamFile(source));
    assert.ok(imported.assets.some(asset => asset.dataBase64 === "AAAA"));
  });
});
