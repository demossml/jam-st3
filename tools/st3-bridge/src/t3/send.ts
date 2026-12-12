import type { DatabaseSync } from "node:sqlite";
import {
  enqueue,
  markFailed,
  markSent,
  pendingOutbox,
  type IOutboxEntry,
} from "../db";
import { T3Error } from "./mcp";

export type ISendInput = {
  docId: string;
  threadId: string;
  message: string;
  mode: "queue" | "steer";
  key: string;
};

export type IThreadSend = (input: {
  threadId: string;
  message: string;
  mode: "queue" | "steer";
  key: string;
}) => Promise<{ messageId: string | null }>;

export type ISendOutcome =
  | { status: "sent"; id: number }
  | { status: "duplicate"; id: number }
  | { status: "failed"; id: number; error?: unknown };

const PERMANENT: Record<string, true> = {
  thread_not_sendable: true,
  thread_not_found: true,
  unauthorized: true,
};

const isPermanent = (error: unknown) =>
  error instanceof T3Error && Boolean(PERMANENT[error.code]);

const payloadOf = (entry: IOutboxEntry) =>
  JSON.parse(entry.payload) as { threadId: string; message: string };

export type ISender = {
  send: (input: ISendInput) => Promise<ISendOutcome>;
  replay: () => Promise<ISendOutcome[]>;
};

export const createSender = (deps: {
  db: DatabaseSync;
  send: IThreadSend;
}): ISender => {
  const deliver = async (entry: IOutboxEntry): Promise<ISendOutcome> => {
    const payload = payloadOf(entry);
    try {
      const result = await deps.send({
        threadId: payload.threadId,
        message: payload.message,
        mode: entry.mode as "queue" | "steer",
        key: entry.key,
      });
      markSent(deps.db, entry.id, result.messageId);
      return { status: "sent", id: entry.id };
    } catch (error) {
      if (isPermanent(error)) {
        markFailed(deps.db, entry.id, String(error));
      }
      return { status: "failed", id: entry.id, error };
    }
  };
  return {
    send: async (input: ISendInput): Promise<ISendOutcome> => {
      const row = enqueue(deps.db, {
        docId: input.docId,
        key: input.key,
        mode: input.mode,
        payload: JSON.stringify({
          threadId: input.threadId,
          message: input.message,
        }),
      });
      if (!row.created) return { status: "duplicate", id: row.id };
      const entry = pendingOutbox(deps.db).find(item => item.id === row.id);
      return entry ? deliver(entry) : { status: "failed", id: row.id };
    },
    replay: async () => {
      const pending = pendingOutbox(deps.db);
      return Promise.all(pending.map(deliver));
    },
  };
};
