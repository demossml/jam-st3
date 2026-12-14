export type EmbedRole = "viewer" | "editor";

export type EmbedTokenPayload = {
  docId: string;
  tabId?: string | null;
  role: EmbedRole;
  exp: number;
  id: string;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const base64Url = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromBase64Url = (value: string) => {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const sign = async (secret: string, data: string) => {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  return crypto.subtle.sign("HMAC", key, encoder.encode(data));
};

export const createEmbedToken = async (
  secret: string,
  input: { docId: string; tabId?: string | null; role: EmbedRole; ttlSec?: number },
) => {
  if (!secret) throw new Error("SESSION_SECRET is not configured");
  const ttl = Math.max(60, Math.min(8 * 60 * 60, Math.floor(input.ttlSec ?? 15 * 60)));
  const payload: EmbedTokenPayload = {
    docId: input.docId,
    tabId: input.tabId ?? null,
    role: input.role,
    exp: Math.floor(Date.now() / 1000) + ttl,
    id: `embed-${crypto.randomUUID()}`,
  };
  const body = base64Url(encoder.encode(JSON.stringify(payload)));
  const signature = base64Url(new Uint8Array(await sign(secret, body)));
  return {
    token: `${body}.${signature}`,
    payload,
  };
};

export const verifyEmbedToken = async (
  secret: string,
  token: string,
): Promise<EmbedTokenPayload | null> => {
  if (!secret || !token) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      fromBase64Url(signature),
      encoder.encode(body),
    );
    if (!valid) return null;
    const payload = JSON.parse(decoder.decode(fromBase64Url(body))) as EmbedTokenPayload;
    if (!payload.docId || payload.exp * 1000 < Date.now()) return null;
    if (payload.role !== "viewer" && payload.role !== "editor") return null;
    return payload;
  } catch {
    return null;
  }
};

export const filterEmbedSnapshot = (
  snapshot: import("@uikit/protocol").IBoardSnapshot,
  tabId: string | null,
): import("@uikit/protocol").IBoardSnapshot | null => {
  if (!tabId) return structuredClone(snapshot);
  const tab = snapshot.doc.tabs?.find(item => item.id === tabId);
  if (!tab) return null;
  const allowed = new Set(tab.objectIds);
  if (snapshot.doc.objects[tab.id]) allowed.add(tab.id);
  const next = structuredClone(snapshot);
  next.doc.objects = Object.fromEntries(Object.entries(next.doc.objects).filter(([id]) => allowed.has(id)));
  next.doc.sizes = Object.fromEntries(Object.entries(next.doc.sizes).filter(([id]) => allowed.has(id)));
  next.positions = Object.fromEntries(Object.entries(next.positions).filter(([id]) => allowed.has(id)));
  next.doc.order = next.doc.order.filter(id => allowed.has(id));
  next.doc.connectors = next.doc.connectors.filter(connector => allowed.has(connector.from.objectId) && allowed.has(connector.to.objectId));
  next.doc.tabs = [tab];
  return next;
};
