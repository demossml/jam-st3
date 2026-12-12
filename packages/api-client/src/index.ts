import { hc } from "hono/client";
import type {
  IBoardSnapshot,
  ICursorMessage,
  IDocSummary,
  IPresenceUser,
} from "@uikit/protocol";
import type { AppType } from "@uikit/api/app";
import type { IBoardApiClient, IBoardSubscription } from "./public";

export type { IBoardApiClient, IBoardSubscription } from "./public";

const socketUrl = (baseUrl: string, docId: string) => {
  const url = new URL(
    `/api/docs/${encodeURIComponent(docId)}/ws`,
    baseUrl || window.location.origin,
  );
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url;
};

type SocketMessage = {
  t?: string;
  rev?: number;
  snapshot?: IBoardSnapshot | null;
  users?: IPresenceUser[];
  clientId?: string;
  name?: string;
  color?: string;
  cursor?: { x: number; y: number };
  editing?: string | null;
};

const parseSocketMessage = (data: unknown): SocketMessage | null => {
  if (typeof data !== "string") return null;
  try {
    return JSON.parse(data) as SocketMessage;
  } catch {
    return null;
  }
};

const handleCursorMessage = (
  message: SocketMessage,
  onCursor?: (cursor: ICursorMessage) => void,
) => {
  if (
    message.t !== "cursor" ||
    !message.clientId ||
    !message.name ||
    !message.cursor
  ) {
    return;
  }
  onCursor?.({
    t: "cursor",
    clientId: message.clientId,
    name: message.name,
    color: message.color,
    cursor: message.cursor,
    editing: message.editing,
  });
};

const handleSocketMessage = (
  data: unknown,
  onChange: (snapshot: IBoardSnapshot, rev?: number) => void,
  onPresence?: (users: IPresenceUser[]) => void,
  onCursor?: (cursor: ICursorMessage) => void,
) => {
  const message = parseSocketMessage(data);
  if (!message) return;
  if (
    (message.t === "welcome" || message.t === "snapshot") &&
    message.snapshot
  ) {
    onChange(message.snapshot, message.rev);
  }
  if (message.t === "presence" && message.users) {
    onPresence?.(message.users);
  }
  handleCursorMessage(message, onCursor);
};

const startHeartbeat = (getSocket: () => WebSocket | undefined) =>
  window.setInterval(() => {
    const socket = getSocket();
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ t: "ping" }));
    }
  }, 25_000);

const subscribe = (
  baseUrl: string,
  docId: string,
  onChange: (snapshot: IBoardSnapshot, rev?: number) => void,
  onPresence?: (users: IPresenceUser[]) => void,
  onCursor?: (cursor: ICursorMessage) => void,
): IBoardSubscription => {
  let closed = false;
  let attempts = 0;
  let retryTimer = 0;
  let heartbeat = 0;
  let socket: WebSocket | undefined;
  const stopHeartbeat = () => {
    if (heartbeat) window.clearInterval(heartbeat);
  };
  const connect = () => {
    socket = new WebSocket(socketUrl(baseUrl, docId));
    socket.addEventListener("open", () => {
      attempts = 0;
      stopHeartbeat();
      heartbeat = startHeartbeat(() => socket);
    });
    socket.addEventListener("message", event =>
      handleSocketMessage(event.data, onChange, onPresence, onCursor),
    );
    socket.addEventListener("close", () => {
      stopHeartbeat();
      if (closed) return;
      const delay = Math.min(1000 * 2 ** attempts++, 10_000);
      retryTimer = window.setTimeout(connect, delay);
    });
    socket.addEventListener("error", () => socket?.close());
  };
  connect();
  return {
    close: () => {
      closed = true;
      stopHeartbeat();
      window.clearTimeout(retryTimer);
      socket?.close();
    },
    sendCursor: (x, y, editing = null) => {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({ t: "presence", cursor: { x, y }, editing }),
        );
      }
    },
  };
};

const uploadThumbnail = async (baseUrl: string, docId: string, file: Blob) => {
  const response = await fetch(
    `${baseUrl}/api/docs/${encodeURIComponent(docId)}/thumbnail`,
    {
      method: "POST",
      headers: { "content-type": file.type },
      body: file,
    },
  );
  if (!response.ok) {
    throw new Error(`Could not upload thumbnail (${response.status})`);
  }
};

const uploadImage = async (baseUrl: string, docId: string, file: Blob) => {
  const form = new FormData();
  form.append("file", file, "image");
  const response = await fetch(
    `${baseUrl}/api/docs/${encodeURIComponent(docId)}/assets`,
    { method: "POST", body: form },
  );
  if (!response.ok) {
    throw new Error(`Could not upload image (${response.status})`);
  }
  const data = (await response.json()) as { url: string };
  return data.url;
};

type BoardClient = ReturnType<typeof hc<AppType>>;

const saveSnapshot = async (
  client: BoardClient,
  docId: string,
  snapshot: IBoardSnapshot,
  signal?: AbortSignal,
  baseRev?: number,
) => {
  const response = await client.api.docs[":id"].snapshot.$put(
    {
      param: { id: docId },
      json: snapshot,
    },
    {
      headers: {
        ...(baseRev === undefined ? {} : { "if-match": String(baseRev) }),
        "x-uikit-conflict": "soft",
      },
      init: { signal },
    },
  );
  if (!response.ok) {
    throw new Error(`Could not save board (${response.status})`);
  }
  const data = (await response.json()) as { rev?: number; conflict?: boolean };
  if (data.conflict) throw new Error("Could not save board (409)");
  return data.rev ?? (baseRev ?? 0) + 1;
};

export const createBoardClient = (baseUrl: string): IBoardApiClient => {
  const client = hc<AppType>(baseUrl);
  return {
    async create(title = "Untitled board") {
      const response = await client.api.docs.$post({ json: { title } });
      if (!response.ok) {
        throw new Error(`Could not create board (${response.status})`);
      }
      const data = (await response.json()) as { doc: IDocSummary };
      return data.doc;
    },

    async load(docId) {
      const response = await client.api.docs[":id"].snapshot.$get({
        param: { id: docId },
      });
      if (!response.ok) {
        throw new Error(`Could not load board (${response.status})`);
      }
      const data = (await response.json()) as {
        snapshot: IBoardSnapshot;
        rev: number;
      };
      return { ...data.snapshot, rev: data.rev };
    },

    save: (docId, snapshot, signal, baseRev) =>
      saveSnapshot(client, docId, snapshot, signal, baseRev),

    uploadImage: (docId, file) => uploadImage(baseUrl, docId, file),
    uploadThumbnail: (docId, file) => uploadThumbnail(baseUrl, docId, file),

    subscribe: (docId, onChange, onPresence, onCursor) =>
      subscribe(baseUrl, docId, onChange, onPresence, onCursor),
  };
};
