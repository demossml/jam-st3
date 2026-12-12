import type { IBoardSnapshot } from "@uikit/protocol";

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

export type IOpenSocket = (url: string) => ISocket;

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

const defaultOpen: IOpenSocket = url =>
  new WebSocket(url) as unknown as ISocket;

export const subscribeBoard = (options: {
  api: string;
  docId: string;
  onEvent: (event: IBoardEvent) => void;
  openSocket?: IOpenSocket;
}) => {
  const open = options.openSocket ?? defaultOpen;
  const socket = open(socketUrl(options.api, options.docId));
  socket.addEventListener("message", event => {
    const parsed = parseServerMessage(event.data);
    if (parsed) options.onEvent(parsed);
  });
  return { close: () => socket.close() };
};
