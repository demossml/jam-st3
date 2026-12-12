/* oxlint-disable complexity */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { IBoardClient } from "./board/client";
import { emptySnapshot } from "./board/snapshot";
import { noteOwnWrite } from "./db";
import type { ILogger } from "./logger";

export type IJobDeps = {
  board: IBoardClient;
  db: DatabaseSync;
  log: ILogger;
  send: (docId: string, text: string, mode?: "queue" | "steer") => Promise<unknown>;
};

const findProposal = (objects: Record<string, any>, proposalId?: string) => {
  const explicit = proposalId
    ? Object.values(objects).find(o => o.provenance?.proposalId === proposalId)
    : undefined;
  if (explicit) return explicit.provenance.proposalId as string;
  const proposals = [
    ...new Set(
      Object.values(objects)
        .map(o => o.provenance?.proposalId)
        .filter((id): id is string => typeof id === "string"),
    ),
  ];
  return proposals.find(pid =>
    Object.values(objects).some(
      o =>
        o.provenance?.proposalId === pid &&
        o.kind !== "ellipse" &&
        o.provenance.state !== "implemented",
    ),
  );
};

export const createJob = async (deps: IJobDeps, docId: string, proposalId?: string) => {
  const read = await deps.board.read(docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const target = findProposal(snapshot.doc.objects, proposalId);
  if (!target) throw new Error("no open proposal");
  const ids = snapshot.doc.order.filter(id => snapshot.doc.objects[id]?.provenance?.proposalId === target);
  if (ids.length === 0) throw new Error("proposal has no blocks");
  const work = ids.filter(
    id =>
      snapshot.doc.objects[id]?.kind !== "ellipse" &&
      snapshot.doc.objects[id]?.provenance?.state !== "implemented",
  );
  const existing = deps.db.prepare("SELECT id,status FROM jobs WHERE doc_id=? AND proposal_id=? AND status IN ('queued','starting','running') ORDER BY created_at DESC LIMIT 1").get(docId, target) as {id:string;status:string}|undefined;
  if (existing) return { jobId: existing.id, status: existing.status, proposalId: target, reused: true };
  const jobId = `job-${randomUUID()}`;
  const first = work[0];
  const now = Date.now();
  deps.db.prepare("INSERT INTO jobs (id,doc_id,proposal_id,status,current_block_id,last_prompt_block,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)").run(jobId, docId, target, first ? "starting" : "done", first ?? null, first ?? null, now, now);
  const insert = deps.db.prepare("INSERT INTO job_blocks (job_id,object_id,order_index,status) VALUES (?,?,?,?)");
  ids.forEach((id, index) => {
    const object = snapshot.doc.objects[id];
    const done = object?.kind === "ellipse" || object?.provenance?.state === "implemented";
    insert.run(jobId, id, index, id === first ? "running" : done ? "done" : "pending");
  });
  if (!first) return { jobId, status: "done", proposalId: target, currentBlockId: null };
  const result = await deps.board.write(docId, current => {
    const next = structuredClone(current ?? emptySnapshot());
    for (const id of ids) {
      const object = next.doc.objects[id];
      if (!object?.provenance) continue;
      if (object.provenance.state === "implemented") continue;
      object.provenance = { ...object.provenance, state: id === first ? "implementing" : "proposed", updatedAt: now };
    }
    return next;
  });
  noteOwnWrite(deps.db, docId, result.rev);
  const title = snapshot.doc.objects[first]?.provenance?.title ?? target;
  await deps.send(docId, `[St3 job ${jobId}] Начинаю реализовывать ${title}; текущий блок ${first}.\nСначала вызови board_job_ack {jobId:"${jobId}"}.\nКод пиши только в T3. После каждого блока вызывай board_job_progress {jobId:"${jobId}", objectId, status:"implemented"}. В конце board_job_complete {jobId:"${jobId}"}.`, "steer");
  deps.log.info("job started", { jobId, docId, target, first });
  return { jobId, status: "starting", proposalId: target, currentBlockId: first };
};
