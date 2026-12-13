/* oxlint-disable complexity */
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { IBoardSnapshot } from "./protocol/types";
import { boardOutline } from "./protocol/wire";
import { authHeaders, type IBoardClient } from "./board/client";
import {
  diffSnapshots,
  isSemanticChange,
  type ISnapshotDiff,
} from "./board/diff";
import { listDocs } from "./board/docs";
import { isDiagnosticId } from "./board/geometry";
import { createEchoFilter, type IEchoFilter } from "./board/echo";
import { parsePlan, withRunNonce, type IPlan } from "./board/plan";
import { subscribeBoard } from "./board/subscribe";
import {
  createFastWatcher,
  runFastCommand,
  type IFastWatcher,
} from "./fastlane";
import type { IConfig } from "./config";
import {
  consumeLock,
  isOwnWrite,
  isPendingWrite,
  lockPlan,
  outboxStats,
} from "./db";
import type { ILogger } from "./logger";
import type { IThreadClient } from "./t3/messages";
import type { ISender } from "./t3/send";

type IDocState = {
  previous: IBoardSnapshot | null;
  timer?: NodeJS.Timeout;
  pending: { snapshot: IBoardSnapshot; rev: number } | null;
  echo: IEchoFilter;
};

export type IBridgeDeps = {
  config: IConfig;
  db: DatabaseSync;
  board: IBoardClient;
  threads: IThreadClient;
  sender: ISender;
  log: ILogger;
};

type IBridgeState = {
  deps: IBridgeDeps;
  docs: Map<string, IDocState>;
  subs: Map<string, () => void>;
  threadId: string | null;
  fast: IFastWatcher | null;
  replayTimer?: NodeJS.Timeout;
  jobTimer?: NodeJS.Timeout;
};

const planSummary = (plan: IPlan) =>
  plan.steps.length
    ? `План: ${plan.steps
        .map(step => `${step.id}=${step.status}:${step.label}`)
        .join("; ")}`
    : "Плана [T3] на доске нет.";

const diffSummary = (diff: ISnapshotDiff) =>
  `Доска изменена: +${diff.added.join(",") || "-"} ` +
  `~${diff.changed.join(",") || "-"} -${diff.removed.join(",") || "-"}`;

const wireOf = (
  snapshot: IBoardSnapshot,
  previous: IBoardSnapshot | null,
  rev: number,
) => boardOutline(snapshot, { rev, limit: 40 });

const resolveThread = async (state: IBridgeState) => {
  if (state.threadId) return state.threadId;
  if (!state.deps.config.t3ProjectId) {
    throw new Error("set T3_THREAD_ID or T3_PROJECT_ID");
  }
  const list = await state.deps.threads.list(state.deps.config.t3ProjectId);
  const first = list.threads?.[0];
  if (!first) throw new Error("no thread in project; pass T3_THREAD_ID");
  state.threadId = first.threadId;
  return first.threadId;
};

const driveJobs = async (state: IBridgeState) => {
  const rows = state.deps.db
    .prepare("SELECT id,doc_id,proposal_id,current_block_id,last_prompt_block FROM jobs WHERE status IN ('starting','running') AND current_block_id IS NOT NULL")
    .all() as Array<{id:string;doc_id:string;proposal_id:string;current_block_id:string;last_prompt_block?:string}>;
  for (const row of rows) {
    if (row.current_block_id === row.last_prompt_block) continue;
    await sendToT3(
      state,
      row.doc_id,
      `[St3 job ${row.id}] Продолжай автоматически. Текущий блок ${row.current_block_id}.\nСначала board_job_ack если ещё не подтверждал. Код только в T3. После блока board_job_progress implemented. В конце board_job_complete.`,
      "steer",
    ).catch(error => state.deps.log.warn("job drive failed", { jobId: row.id, error: String(error) }));
    state.deps.db.prepare("UPDATE jobs SET last_prompt_block=?,updated_at=? WHERE id=?").run(row.current_block_id, Date.now(), row.id);
  }
};

const sendToT3 = async (
  state: IBridgeState,
  docId: string,
  text: string,
  mode: "queue" | "steer",
) =>
  state.deps.sender.send({
    docId,
    threadId: await resolveThread(state),
    message: text,
    mode,
    key: `${docId}:${mode}:${randomBytes(4).toString("hex")}`,
  });

const flushDoc = async (state: IBridgeState, docId: string) => {
  const doc = state.docs.get(docId);
  if (!doc?.pending) return;
  const { snapshot, rev } = doc.pending;
  doc.pending = null;
  const diff = diffSnapshots(doc.previous, snapshot);
  const plan = parsePlan(snapshot, rev);
  const wire = wireOf(snapshot, doc.previous, rev);
  await sendToT3(
    state,
    docId,
    `${diffSummary(diff)}\n${planSummary(plan)}\nwire: ${JSON.stringify(wire).slice(0, 1500)}`,
    "queue",
  );
  doc.previous = snapshot;
};

const stripMetadata = (snapshot: IBoardSnapshot) => {
  const clean = structuredClone(snapshot);
  for (const id of Object.keys(clean.doc.objects)) {
    if (!isDiagnosticId(id) && !id.startsWith("pilot-e2e-")) {
      delete clean.doc.objects[id]?.provenance;
      delete clean.doc.objects[id]?.outline;
      delete clean.doc.objects[id]?.issue;
      delete clean.doc.objects[id]?.expansion;
      delete clean.doc.objects[id]?.expansionChild;
      delete clean.doc.objects[id]?.parentId;
      delete clean.doc.objects[id]?.hidden;
      continue;
    }
    delete clean.doc.objects[id];
    delete clean.doc.sizes[id];
    delete clean.positions[id];
  }
  clean.doc.order = clean.doc.order.filter(
    id => !isDiagnosticId(id) && !id.startsWith("pilot-e2e-"),
  );
  clean.doc.connectors = clean.doc.connectors
    .filter(
      connector =>
        !isDiagnosticId(connector.id) &&
        !connector.id.startsWith("pilot-e2e-") &&
        !connector.from.objectId.startsWith("pilot-e2e-") &&
        !connector.to.objectId.startsWith("pilot-e2e-"),
    )
    .map(connector => {
      delete connector.provenance;
      delete connector.hidden;
      delete connector.color;
      delete connector.dash;
      return connector;
    });
  return JSON.stringify(clean);
};

const metadataOnly = (
  previous: IBoardSnapshot | null,
  next: IBoardSnapshot,
) => previous !== null && stripMetadata(previous) === stripMetadata(next);

const scheduleDoc = (state: IBridgeState, docId: string) => {
  const doc = state.docs.get(docId);
  if (!doc || doc.timer) return;
  doc.timer = setTimeout(() => {
    doc.timer = undefined;
    void flushDoc(state, docId).catch(error =>
      state.deps.log.warn("flush failed", { docId, error: String(error) }),
    );
  }, state.deps.config.coalesceMs);
};

const handleRun = async (
  state: IBridgeState,
  docId: string,
  snapshot: IBoardSnapshot,
) => {
  const plan = parsePlan(snapshot);
  if (!plan.run) return;
  const nonce = plan.run.nonce ?? randomBytes(4).toString("hex");
  if (plan.run.nonce === null) {
    await state.deps.board.write(docId, current =>
      withRunNonce(current ?? snapshot, plan.run!.objectId, nonce),
    );
  }
  const lock = lockPlan(state.deps.db, docId, nonce);
  if (!lock || lock.consumed) return;
  consumeLock(state.deps.db, docId, nonce);
  await sendToT3(state, docId, `RUN ${nonce}\n${planSummary(plan)}`, "queue");
};

const onChange =
  (state: IBridgeState, docId: string) =>
  (event: { rev: number; snapshot: IBoardSnapshot | null }) => {
    if (!event.snapshot) return;
    const doc = state.docs.get(docId);
    if (!doc) return;
    if (!doc.previous) {
      doc.previous = event.snapshot;
      return;
    }
    const own =
      isOwnWrite(state.deps.db, docId, event.rev) ||
      isPendingWrite(state.deps.db, docId);
    if (own) {
      doc.previous = event.snapshot;
      return;
    }
    const diff = diffSnapshots(doc.previous, event.snapshot);
    if (!isSemanticChange(diff)) {
      doc.previous = event.snapshot;
      return;
    }
    if (!doc.echo.shouldEmit(event.rev, diff.changed)) {
      doc.previous = event.snapshot;
      return;
    }
    if (metadataOnly(doc.previous, event.snapshot)) {
      doc.previous = event.snapshot;
      return;
    }
    doc.pending = { snapshot: event.snapshot, rev: event.rev };
    scheduleDoc(state, docId);
    void handleRun(state, docId, event.snapshot).catch(error =>
      state.deps.log.warn("run handling failed", {
        docId,
        error: String(error),
      }),
    );
  };

const attachDoc = (state: IBridgeState, docId: string) => {
  state.docs.set(docId, {
    previous: null,
    pending: null,
    echo: createEchoFilter(),
  });
  state.subs.set(
    docId,
    subscribeBoard({
      api: state.deps.config.jamApi,
      docId,
      headers: authHeaders({
        token: state.deps.config.jamToken,
        cookie: state.deps.config.jamCookie,
      }),
      onEvent: onChange(state, docId),
    }).close,
  );
};

const createFastlane = (state: IBridgeState, threadId: string) =>
  createFastWatcher({
    db: state.deps.db,
    threads: state.deps.threads,
    threadId,
    pollMs: state.deps.config.pollMs,
    log: state.deps.log,
    run: text =>
      runFastCommand(
        {
          db: state.deps.db,
          board: state.deps.board,
          log: state.deps.log,
          docId: () =>
            state.deps.config.jamDocs.length === 1
              ? state.deps.config.jamDocs[0]!
              : state.docs.size === 1
                ? (state.docs.keys().next().value ?? null)
                : null,
          resolveDoc: target => {
            if (!target) return null;
            if (state.docs.has(target)) return target;
            return state.deps.config.jamDocs.includes(target) ? target : null;
          },
          backup: async docId =>
            state.deps.board.backup ? state.deps.board.backup(docId) : false,
        },
        text,
      ),
  });

const replayOutbox = async (state: IBridgeState) => {
  try {
    await state.deps.sender.replay();
    state.deps.log.info("outbox replay", outboxStats(state.deps.db));
  } catch (error) {
    state.deps.log.warn("outbox replay failed", { error: String(error) });
  }
};

const startBridge = async (state: IBridgeState) => {
  const list = state.deps.config.jamDocs.length
    ? state.deps.config.jamDocs.map(id => ({ id }))
    : await listDocs(state.deps.config.jamApi);
  for (const doc of list) if (!state.docs.has(doc.id)) attachDoc(state, doc.id);
  const threadId = await resolveThread(state);
  state.fast = createFastlane(state, threadId);
  await state.fast.start();
  await replayOutbox(state);
  state.replayTimer = setInterval(() => void replayOutbox(state), 2_000);
  const jobTimer = setInterval(() => void driveJobs(state), 2_000);
  state.jobTimer = jobTimer;
  state.deps.log.info("bridge started", {
    docs: state.docs.size,
    threadId,
  });
};

const stopBridge = (state: IBridgeState) => {
  for (const close of state.subs.values()) close();
  state.subs.clear();
  for (const doc of state.docs.values()) clearTimeout(doc.timer);
  state.fast?.stop();
  clearInterval(state.replayTimer);
  if (state.jobTimer) clearInterval(state.jobTimer);
};

export const createBridge = (deps: IBridgeDeps) => {
  const state: IBridgeState = {
    deps,
    docs: new Map(),
    subs: new Map(),
    threadId: deps.config.t3ThreadId ?? null,
    fast: null,
  };
  return {
    start: () => startBridge(state),
    stop: () => stopBridge(state),
    send: (
      docId: string,
      text: string,
      mode: "queue" | "steer" = "queue",
    ) => sendToT3(state, docId, text, mode),
    docs: () => [...state.docs.keys()],
  };
};
