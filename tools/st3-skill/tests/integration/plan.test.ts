import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../../src/protocol/types";
import { createBoardClient } from "../../src/board/client";
import { parsePlan, withRunNonce, withStatus } from "../../src/board/plan";

const api = process.env.JAM_API ?? "http://127.0.0.1:8787";
const enabled = process.env.ST3_INTEGRATION === "1";
const STEP_COUNT = 26;

const planSnapshot = (docId: string): IBoardSnapshot => {
  const snapshot: IBoardSnapshot = {
    doc: {
      version: 1,
      title: `st3 plan ${docId}`,
      objects: {},
      connectors: [],
      sizes: {},
      order: [],
      groups: [],
    },
    positions: {},
  };
  const add = (
    id: string,
    kind: "section" | "sticky",
    text: string,
    x: number,
    y: number,
  ) => {
    snapshot.doc.objects[id] = { id, kind, text, color: "yellow" };
    snapshot.doc.sizes[id] = { width: 200, height: 40 };
    snapshot.positions[id] = { x, y };
    snapshot.doc.order.push(id);
  };
  add("sec-1", "section", "[T3] integration plan", 0, 0);
  snapshot.doc.sizes["sec-1"] = { width: 900, height: 2_000 };
  for (let index = 1; index <= STEP_COUNT; index += 1) {
    add(`step-${index}`, "sticky", `[todo] step ${index}`, 40, index * 50);
  }
  add("run-1", "sticky", "RUN", 400, 40);
  return snapshot;
};

const createDoc = async () => {
  const response = await fetch(`${api}/api/docs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "st3 plan integration" }),
  });
  assert.equal(response.status, 201);
  const body = (await response.json()) as { doc: { id: string } };
  return body.doc.id;
};

describe.runIf(enabled)("plan (live api)", () => {
  it("parses 26 steps quickly and persists status changes", async () => {
    const docId = await createDoc();
    try {
      const client = createBoardClient({ api, attempts: 6 });
      await client.write(docId, () => planSnapshot(docId));
      const read = await client.read(docId);
      assert.ok(read.snapshot);
      const started = performance.now();
      const plan = parsePlan(read.snapshot);
      const elapsed = performance.now() - started;
      assert.equal(plan.steps.length, STEP_COUNT);
      assert.ok(elapsed < 10, `parse took ${elapsed.toFixed(2)}ms`);

      await client.write(docId, snapshot =>
        withStatus(snapshot!, "step-3", "running"),
      );
      const updated = parsePlan((await client.read(docId)).snapshot!);
      const step3 = updated.steps.find(step => step.id === "step-3");
      assert.equal(step3?.status, "running");
      assert.equal(step3?.label, "step 3");
      assert.equal(
        updated.steps.filter(step => step.status === "running").length,
        1,
      );
    } finally {
      await fetch(`${api}/api/docs/${docId}`, { method: "DELETE" });
    }
  });

  it("stamps a run nonce once", async () => {
    const docId = await createDoc();
    try {
      const client = createBoardClient({ api });
      await client.write(docId, () => planSnapshot(docId));
      const before = parsePlan((await client.read(docId)).snapshot!);
      assert.equal(before.run?.nonce, null);
      await client.write(docId, snapshot =>
        withRunNonce(snapshot!, "run-1", "abcd1234"),
      );
      const after = parsePlan((await client.read(docId)).snapshot!);
      assert.equal(after.run?.nonce, "abcd1234");
    } finally {
      await fetch(`${api}/api/docs/${docId}`, { method: "DELETE" });
    }
  });
});
