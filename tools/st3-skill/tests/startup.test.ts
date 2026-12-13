import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { openDb } from "../src/db";
import { recoverBridgeState } from "../src/startup";

describe("bridge startup recovery", () => {
  it("fails stale running jobs and keeps pending outbox", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO jobs (id, doc_id, proposal_id, status, current_block_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
    ).run("job-1", "doc", "p", "running", "block", 1, 1);
    db.prepare(
      "INSERT INTO job_blocks (job_id, object_id, order_index, status) VALUES (?,?,?,?)",
    ).run("job-1", "block", 0, "running");
    db.prepare(
      "INSERT INTO outbox (doc_id, client_request_id, mode, payload, status, attempts, created_at) VALUES (?,?,?,?,?,?,?)",
    ).run("doc", "req-1", "queue", "{}", "pending", 0, 1);
    const summary = recoverBridgeState(db, () => undefined);
    assert.equal(summary.staleJobs, 1);
    assert.equal(summary.pendingOutbox, 1);
    const job = db.prepare("SELECT status, error FROM jobs WHERE id = 'job-1'").get() as {
      status: string;
      error: string;
    };
    assert.equal(job.status, "failed");
    assert.equal(job.error, "bridge restart");
    const block = db.prepare("SELECT status FROM job_blocks WHERE job_id = 'job-1'").get() as {
      status: string;
    };
    assert.equal(block.status, "failed");
  });
});
