import type { IBoardSnapshot } from "../protocol/types";
import { BoardConflictError, BoardHttpError } from "./errors";

export type IMutate = (current: IBoardSnapshot | null) => IBoardSnapshot;
export type ISnapshotRead = {
  snapshot: IBoardSnapshot | null;
  rev: number;
};

export type IBoardClient = {
  read: (docId: string) => Promise<ISnapshotRead>;
  write: (
    docId: string,
    mutate: IMutate,
  ) => Promise<{ rev: number; snapshot: IBoardSnapshot }>;
  backup?: (docId: string) => Promise<boolean>;
};

export type IBoardClientOptions = {
  api: string;
  token?: string;
  cookie?: string;
  fetchImpl?: typeof fetch;
  attempts?: number;
  timeoutMs?: number;
};

export const authHeaders = (options: {
  token?: string;
  cookie?: string;
}): Record<string, string> => ({
  ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
  ...(options.cookie ? { cookie: options.cookie } : {}),
});

type IRequest = (path: string, init?: RequestInit) => Promise<Response>;
type IDeps = { request: IRequest; attempts: number };

export const parseSnapshot = (body: unknown): ISnapshotRead => {
  const record = (body ?? {}) as { snapshot?: unknown; rev?: unknown };
  return {
    snapshot: (record.snapshot as IBoardSnapshot | null) ?? null,
    rev: typeof record.rev === "number" ? record.rev : 0,
  };
};

const httpError = async (operation: string, response: Response) => {
  const detail = await response.text().catch(() => "");
  const message = `${operation} failed with ${response.status}`;
  return new BoardHttpError(message, response.status, detail.slice(0, 200));
};

const createRequester = (options: IBoardClientOptions): IRequest => {
  const fetcher = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 20_000;
  return async (path, init) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = {
        ...(init?.headers as Record<string, string> | undefined),
        ...authHeaders(options),
      };
      return await fetcher(`${options.api}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };
};

const snapshotPath = (docId: string) =>
  `/api/docs/${encodeURIComponent(docId)}/snapshot`;

const readSnapshot = async (
  deps: IDeps,
  docId: string,
): Promise<ISnapshotRead> => {
  const response = await deps.request(snapshotPath(docId));
  if (response.status === 404) return { snapshot: null, rev: 0 };
  if (!response.ok) throw await httpError("read", response);
  return parseSnapshot(await response.json());
};

const putSnapshot = (
  deps: IDeps,
  docId: string,
  snapshot: IBoardSnapshot,
  rev: number,
) =>
  deps.request(snapshotPath(docId), {
    method: "PUT",
    headers: { "content-type": "application/json", "if-match": String(rev) },
    body: JSON.stringify(snapshot),
  });

const writeSnapshot = async (deps: IDeps, docId: string, mutate: IMutate) => {
  for (let attempt = 0; attempt < deps.attempts; attempt += 1) {
    const current = await readSnapshot(deps, docId);
    const desired = mutate(current.snapshot);
    const response = await putSnapshot(deps, docId, desired, current.rev);
    if (response.ok) {
      const body = (await response.json()) as { rev?: number };
      const rev = typeof body.rev === "number" ? body.rev : current.rev + 1;
      return { rev, snapshot: desired };
    }
    if (response.status !== 409) throw await httpError("write", response);
    await new Promise(resolve =>
      setTimeout(resolve, 10 + Math.floor(Math.random() * 40)),
    );
  }
  throw new BoardConflictError(
    `write gave up after ${deps.attempts} revision conflicts`,
    409,
    docId,
  );
};

const backupVersion = async (deps: IDeps, docId: string) => {
  const response = await deps.request(
    `/api/docs/${encodeURIComponent(docId)}/versions`,
    { method: "POST" },
  );
  return response.ok;
};

export const createBoardClient = (
  options: IBoardClientOptions,
): IBoardClient => {
  const deps: IDeps = {
    request: createRequester(options),
    attempts: options.attempts ?? 8,
  };
  return {
    read: docId => readSnapshot(deps, docId),
    write: (docId, mutate) => writeSnapshot(deps, docId, mutate),
    backup: docId => backupVersion(deps, docId),
  };
};
