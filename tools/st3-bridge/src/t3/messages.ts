export type IThreadStatus =
  | "running"
  | "completed"
  | "failed"
  | "interrupted"
  | "archived"
  | string;

export type IThreadState = {
  status: IThreadStatus;
  activeRunId: string | null;
  archived: boolean;
};

export type IThreadItem = {
  position: number;
  type: string;
  text: string;
  messageId?: string;
  runId?: string;
  status?: string;
};

export type IThreadRead = {
  thread: IThreadState;
  items: IThreadItem[];
  nextPosition: number;
};

export type IMcpLike = {
  call: (name: string, args?: Record<string, unknown>) => Promise<unknown>;
};

type IRawItem = {
  position?: number;
  type?: string;
  text?: string;
  messageId?: string;
  runId?: string;
  status?: string;
};

const toThread = (thread?: {
  status?: string;
  activeRunId?: string | null;
  archived?: boolean;
}): IThreadState => ({
  status: thread?.status ?? "unknown",
  activeRunId: thread?.activeRunId ?? null,
  archived: thread?.archived ?? false,
});

const toItem = (item: IRawItem): IThreadItem => ({
  position: item.position ?? 0,
  type: item.type ?? "unknown",
  text: item.text ?? "",
  messageId: item.messageId,
  runId: item.runId,
  status: item.status,
});

export const normalizeRead = (raw: unknown): IThreadRead => {
  const value = (raw ?? {}) as {
    thread?: {
      status?: string;
      activeRunId?: string | null;
      archived?: boolean;
    };
    items?: IRawItem[];
    nextPosition?: number;
  };
  return {
    thread: toThread(value.thread),
    items: (value.items ?? []).map(toItem),
    nextPosition: value.nextPosition ?? 0,
  };
};

export type ISendResult = { messageId: string | null; runId?: string };

const normalizeSend = (raw: unknown): ISendResult => {
  const value = (raw ?? {}) as { messageId?: string; runId?: string };
  return { messageId: value.messageId ?? null, runId: value.runId };
};

export type IThreadClient = {
  read: (input: {
    threadId: string;
    afterPosition?: number;
    limit?: number;
  }) => Promise<IThreadRead>;
  send: (input: {
    threadId: string;
    message: string;
    mode: "queue" | "steer";
    key: string;
  }) => Promise<ISendResult>;
  interrupt: (threadId: string) => Promise<{ status?: string; runId?: string }>;
  list: (projectId: string) => Promise<{
    threads?: Array<{ threadId: string; status?: string }>;
  }>;
};

export const createThreadClient = (client: IMcpLike): IThreadClient => ({
  read: async (input: {
    threadId: string;
    afterPosition?: number;
    limit?: number;
  }) =>
    normalizeRead(
      await client.call("t3_thread_read", {
        threadId: input.threadId,
        afterPosition: input.afterPosition ?? -1,
        limit: input.limit ?? 50,
      }),
    ),
  send: async (input: {
    threadId: string;
    message: string;
    mode: "queue" | "steer";
    key: string;
  }) =>
    normalizeSend(
      await client.call("t3_thread_send", {
        threadId: input.threadId,
        message: input.message,
        mode: input.mode,
        clientRequestId: input.key,
      }),
    ),
  interrupt: async (threadId: string) =>
    (await client.call("t3_thread_interrupt", { threadId })) as {
      status?: string;
      runId?: string;
    },
  list: async (projectId: string) =>
    (await client.call("t3_thread_list", { projectId })) as {
      threads?: Array<{ threadId: string; status?: string }>;
    },
});
