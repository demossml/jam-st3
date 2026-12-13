import type { DatabaseSync } from "node:sqlite";

export type IStartupLog = (message: string, data?: Record<string, unknown>) => void;

export const recoverBridgeState = (db: DatabaseSync, log: IStartupLog) => {
  const stale = db
    .prepare(
      "SELECT id, doc_id FROM jobs WHERE status IN ('starting','running') ORDER BY created_at",
    )
    .all() as Array<{ id: string; doc_id: string }>;
  for (const job of stale) {
    db.prepare(
      "UPDATE jobs SET status = 'failed', current_block_id = NULL, error = ?, updated_at = ? WHERE id = ?",
    ).run("bridge restart", Date.now(), job.id);
    db.prepare(
      "UPDATE job_blocks SET status = 'failed' WHERE job_id = ? AND status = 'running'",
    ).run(job.id);
    log("recovered stale job", { jobId: job.id, docId: job.doc_id });
  }
  const pending = db
    .prepare("SELECT COUNT(*) AS count FROM outbox WHERE status = 'pending'")
    .get() as { count: number };
  log("startup recovery", {
    staleJobs: stale.length,
    pendingOutbox: pending.count,
  });
  return { staleJobs: stale.length, pendingOutbox: pending.count };
};
