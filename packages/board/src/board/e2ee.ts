import type { BoardStateDoc } from "./model";

export type EncryptedBoardEnvelope = {
  format: "jam-board-encrypted";
  version: 1;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const fromBase64 = (value: string) => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const MIN_ITERATIONS = 50_000;
const MAX_ITERATIONS = 1_000_000;
const aadFor = (docId: string) => encoder.encode(docId ? `jam-board:${docId}` : "jam-board");

const deriveKey = async (password: string, salt: Uint8Array, iterations: number) => {
  const saltBuffer = new ArrayBuffer(salt.length);
  new Uint8Array(saltBuffer).set(salt);
  const base = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: saltBuffer, iterations, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
};

export const encryptBoardSnapshot = async (
  snapshot: BoardStateDoc,
  password: string,
  iterations = 120_000,
  docId: string,
): Promise<EncryptedBoardEnvelope> => {
  if (!docId) throw new Error("doc_id_required");
  if (password.length < 8) throw new Error("passphrase_too_short");
  if (!Number.isFinite(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new Error("invalid_iterations");
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, iterations);
  const ivBuffer = new ArrayBuffer(iv.length);
  new Uint8Array(ivBuffer).set(iv);
  const plain = encoder.encode(JSON.stringify(snapshot));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: ivBuffer, additionalData: aadFor(docId) },
    key,
    plain,
  );
  return {
    format: "jam-board-encrypted",
    version: 1,
    kdf: "PBKDF2-SHA256",
    iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipher)),
  };
};

export const decryptBoardSnapshot = async (
  envelope: EncryptedBoardEnvelope,
  password: string,
  docId: string,
): Promise<BoardStateDoc> => {
  if (!docId) throw new Error("doc_id_required");
  if (envelope.format !== "jam-board-encrypted" || envelope.version !== 1) {
    throw new Error("encrypted_board_format_invalid");
  }
  if (!Number.isFinite(envelope.iterations) || envelope.iterations < MIN_ITERATIONS || envelope.iterations > MAX_ITERATIONS) {
    throw new Error("encrypted_board_invalid_iterations");
  }
  let salt: Uint8Array;
  let iv: Uint8Array;
  let cipherBytes: Uint8Array;
  try {
    salt = fromBase64(envelope.salt);
    iv = fromBase64(envelope.iv);
    cipherBytes = fromBase64(envelope.ciphertext);
  } catch {
    throw new Error("encrypted_board_invalid_encoding");
  }
  if (salt.length !== 16 || iv.length !== 12 || cipherBytes.length === 0) {
    throw new Error("encrypted_board_invalid_encoding");
  }
  const key = await deriveKey(password, salt, envelope.iterations);
  try {
    const ivBuffer = new ArrayBuffer(iv.length);
    new Uint8Array(ivBuffer).set(iv);
    const cipherBuffer = new ArrayBuffer(cipherBytes.length);
    new Uint8Array(cipherBuffer).set(cipherBytes);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: ivBuffer, additionalData: aadFor(docId) },
      key,
      cipherBuffer,
    );
    return JSON.parse(decoder.decode(plain)) as BoardStateDoc;
  } catch {
    throw new Error("encrypted_board_wrong_passphrase");
  }
};
