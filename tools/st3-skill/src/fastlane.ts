import type { DatabaseSync } from "node:sqlite";
import type { IBoardClient } from "./board/client";
import { clearTargets, emptySnapshot, removeObjects } from "./board/snapshot";
import {
  markPendingWrite,
  noteOwnWrite,
  readFastCursor,
  recordAudit,
  writeFastCursor,
} from "./db";
import type { ILogger } from "./logger";
import type { IThreadClient } from "./t3/messages";

export type IFastCommand = {
  kind: "clear-all" | "clear-section";
  raw: string;
  target?: string;
};

export type IFastOutcome =
  | { status: "executed"; kind: IFastCommand["kind"]; removed: string[] }
  | { status: "ignored" }
  | { status: "skipped"; reason: string };

export type IFastDeps = {
  db: DatabaseSync;
  board: IBoardClient;
  log: ILogger;
  docId: () => string | null;
  resolveDoc?: (target?: string) => string | null;
  backup?: (docId: string) => Promise<boolean>;
  now?: () => number;
};

export const parseFastCommand = (text: string): IFastCommand | null => {
  const raw = text.trim();
  const match = /^\/clear(?:\s+(section))?!(?:\s+(\S+))?$/i.exec(raw);
  if (!match) return null;
  return {
    kind: match[1] ? "clear-section" : "clear-all",
    raw,
    ...(match[2] ? { target: match[2] } : {}),
  };
};

const clearBoard = async (
  deps: IFastDeps,
  docId: string,
  scope: "all" | "section",
) => {
  let removed: string[] = [];
  markPendingWrite(deps.db, docId);
  const result = await deps.board.write(docId, current => {
    const snapshot = current ?? emptySnapshot();
    removed = clearTargets(snapshot, scope);
    return removeObjects(snapshot, removed);
  });
  noteOwnWrite(deps.db, docId, result.rev);
  return removed;
};

const resolveTarget = (deps: IFastDeps, command: IFastCommand) =>
  command.target ? (deps.resolveDoc?.(command.target) ?? null) : deps.docId();

export const runFastCommand = async (
  deps: IFastDeps,
  text: string,
): Promise<IFastOutcome> => {
  const command = parseFastCommand(text);
  if (!command) return { status: "ignored" };
  const docId = resolveTarget(deps, command);
  if (!docId) {
    return {
      status: "skipped",
      reason: command.target ? "unknown-doc" : "no-doc",
    };
  }
  const backupOk = deps.backup ? await deps.backup(docId) : true;
  if (!backupOk) return { status: "skipped", reason: "backup-failed" };
  const scope = command.kind === "clear-section" ? "section" : "all";
  try {
    const removed = await clearBoard(deps, docId, scope);
    recordAudit(deps.db, {
      docId,
      tool: `fast:${command.kind}`,
      argsHash: command.raw,
      result: removed.join(","),
    });
    deps.log.info("fast command executed", {
      docId,
      kind: command.kind,
      removed: removed.length,
    });
    return { status: "executed", kind: command.kind, removed };
  } catch (error) {
    deps.log.warn("fast command failed", { error: String(error) });
    return { status: "skipped", reason: "write-failed" };
  }
};

export type IFastWatcherDeps = {
  db: DatabaseSync;
  threads: IThreadClient;
  threadId: string;
  log: ILogger;
  run: (text: string) => Promise<IFastOutcome>;
  pollMs?: number;
  minIntervalMs?: number;
};

export type IFastWatcher = {
  pollOnce: () => Promise<void>;
  start: () => Promise<void>;
  stop: () => void;
};

type IWatcherState = {
  cursor: number;
  stopped: boolean;
  lastRunAt: number;
  timer?: NodeJS.Timeout;
};

const processItems = async (
  deps: IFastWatcherDeps,
  state: IWatcherState,
  items: Array<{ type: string; text: string; position: number }>,
  after: number,
) => {
  const interval = deps.minIntervalMs ?? 2_000;
  for (const item of items) {
    if (item.position <= after) continue;
    if (item.type !== "user_message") continue;
    if (parseFastCommand(item.text) === null) continue;
    const now = Date.now();
    if (now - state.lastRunAt < interval) continue;
    state.lastRunAt = now;
    await deps.run(item.text);
  }
};

const pollOnce = async (deps: IFastWatcherDeps, state: IWatcherState) => {
  try {
    const read = await deps.threads.read({
      threadId: deps.threadId,
      afterPosition: state.cursor,
      limit: 20,
    });
    await processItems(deps, state, read.items, state.cursor);
    state.cursor = Math.max(state.cursor, read.nextPosition);
    writeFastCursor(deps.db, deps.threadId, state.cursor);
  } catch (error) {
    deps.log.warn("fast watcher failed", { error: String(error) });
  }
};

const tick = async (deps: IFastWatcherDeps, state: IWatcherState) => {
  if (state.stopped) return;
  await pollOnce(deps, state);
  if (!state.stopped) {
    state.timer = setTimeout(() => void tick(deps, state), deps.pollMs ?? 500);
  }
};

const startWatcher = async (deps: IFastWatcherDeps, state: IWatcherState) => {
  const baseline = await deps.threads
    .read({ threadId: deps.threadId, afterPosition: state.cursor, limit: 1 })
    .catch(() => null);
  if (baseline) {
    state.cursor = Math.max(state.cursor, baseline.nextPosition);
    writeFastCursor(deps.db, deps.threadId, state.cursor);
  }
  void tick(deps, state);
};

export const createFastWatcher = (deps: IFastWatcherDeps): IFastWatcher => {
  const state: IWatcherState = {
    cursor: readFastCursor(deps.db, deps.threadId),
    stopped: false,
    lastRunAt: 0,
  };
  return {
    pollOnce: () => pollOnce(deps, state),
    start: () => startWatcher(deps, state),
    stop: () => {
      state.stopped = true;
      clearTimeout(state.timer);
    },
  };
};
