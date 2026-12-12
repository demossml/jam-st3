import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { conflictResponse } from "../src/snapshot-revision";

const request = (ifMatch?: string) =>
  new Request("https://doc.internal/snapshot", {
    method: "PUT",
    headers: ifMatch ? { "if-match": ifMatch } : undefined,
  });

describe("snapshot revisions", () => {
  it("accepts a matching revision", () => {
    assert.equal(conflictResponse(request("3"), { rev: 3 }), null);
  });

  it("rejects a stale revision with the current rev", async () => {
    const response = conflictResponse(request("2"), { rev: 3 });
    assert.equal(response?.status, 409);
    assert.deepEqual(await response?.json(), {
      error: "Snapshot conflict",
      rev: 3,
    });
  });

  it("allows clients that do not send a revision", () => {
    assert.equal(conflictResponse(request(), { rev: 3 }), null);
  });

  it("returns a soft 200 conflict when requested", async () => {
    const soft = conflictResponse(
      new Request("https://doc.internal/snapshot", {
        method: "PUT",
        headers: { "if-match": "2", "x-uikit-conflict": "soft" },
      }),
      { rev: 3 },
    );
    assert.equal(soft?.status, 200);
    assert.deepEqual(await soft?.json(), {
      error: "Snapshot conflict",
      rev: 3,
      conflict: true,
    });
  });
});
