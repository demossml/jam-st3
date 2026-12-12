import WebSocket from "ws";
import type { IBoardSnapshot } from "../protocol/types";

export type IBoardEvent = {
  rev: number;
  snapshot: IBoardSnapshot | null;
};

export type ISocketEvent = { data?: unknown };
export type ISocket = {
  addEventListener: (
    type: "open" | "message" | "close" | "error",
    listener: (event: ISocketEvent) => void,
  ) => void;
  close: () => void;
};

export type IOpenSocket = (
  url: string,
  headers?: Record<string, string>,
) => ISocket;

export const parseServerMessage = (raw: unknown): IBoardEvent | null => {
  if (typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw) as {
      t?: string;
      rev?: number;
      snapshot?: IBoardSnapshot | null;
    };
    if (value.t !== "welcome" && value.t !== "snapshot") return null;
    if (typeof value.rev !== "number") return null;
    return { rev: value.rev, snapshot: value.snapshot ?? null };
  } catch {
    return null;
  }
};

export const socketUrl = (api: string, docId: string) => {
  const url = new URL(`/api/docs/${encodeURIComponent(docId)}/ws`, api);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
};

const defaultOpen: IOpenSocket = (url, headers) =>
  new WebSocket(url, headers ? { headers } : undefined) as unknown as ISocket;

export const subscribeBoard = (options: {
  api: string;
  docId: string;
  headers?: Record<string, string>;
  onEvent: (event: IBoardEvent) => void;
  openSocket?: IOpenSocket;
  maxBackoffMs?: number;
}) => {
  const open = options.openSocket ?? defaultOpen;
  const maxBackoff = options.maxBackoffMs ?? 10_000;
  let stopped = false;
  let socket: ISocket | null = null;
  let attempt = 0;
  let timer: NodeJS.Timeout | undefined;

  const connect = () => {
    if (stopped) return;
    socket = open(socketUrl(options.api, options.docId), options.headers);
    socket.addEventListener("open", () => {
      attempt = 0;
    });
    socket.addEventListener("message", event => {
      const parsed = parseServerMessage(
        typeof event.data === "string" ? event.data : String(event.data ?? ""),
      );
      if (parsed) options.onEvent(parsed);
    });
    socket.addEventListener("close", () => {
      if (stopped) return;
      attempt += 1;
      const delay = Math.min(500 * 2 ** attempt, maxBackoff);
      timer = setTimeout(connect, delay);
    });
    socket.addEventListener("error", () => {
      socket?.close();
    });
  };

  connect();
  return {
    close: () => {
      stopped = true;
      clearTimeout(timer);
      socket?.close();
    },
  };
};
