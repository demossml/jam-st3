const encoder = new TextEncoder();
const decoder = new TextDecoder();

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const base64ToBytes = (value: string) => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const deriveKey = async (secret: string) => {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return crypto.subtle.importKey(
    "raw",
    digest,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
};

export type IEncryptedPayload = {
  v: 1;
  iv: string;
  data: string;
};

export const encryptTokens = async (
  secret: string,
  value: unknown,
): Promise<string> => {
  if (!secret) throw new Error("INTEGRATION_ENCRYPTION_KEY is not configured");
  const key = await deriveKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = encoder.encode(JSON.stringify(value));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    plain,
  );
  const payload: IEncryptedPayload = {
    v: 1,
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(cipher)),
  };
  return JSON.stringify(payload);
};

export const decryptTokens = async <T = unknown>(
  secret: string,
  encrypted: string | null | undefined,
): Promise<T | null> => {
  if (!encrypted) return null;
  if (!secret) throw new Error("INTEGRATION_ENCRYPTION_KEY is not configured");
  const parsed = JSON.parse(encrypted) as Partial<IEncryptedPayload>;
  if (parsed.v !== 1 || !parsed.iv || !parsed.data) {
    throw new Error("Unsupported encrypted token payload");
  }
  const key = await deriveKey(secret);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(parsed.iv) },
    key,
    base64ToBytes(parsed.data),
  );
  return JSON.parse(decoder.decode(plain)) as T;
};

export const maskSecret = (value: string | undefined | null) => {
  if (!value) return "";
  if (value.length <= 8) return "••••";
  return `${value.slice(0, 4)}••••${value.slice(-4)}`;
};
