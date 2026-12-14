import type { Env } from "../env";
import { decryptTokens, encryptTokens } from "./crypto";
import type {
  IntegrationAuthType,
  IntegrationConnection,
  IntegrationMapping,
  IntegrationProviderId,
  IntegrationTokens,
} from "./types";

type ConnectionRow = {
  id: string;
  owner_id: string;
  provider: IntegrationProviderId;
  name: string;
  status: "connected" | "error" | "disabled";
  auth_type: IntegrationAuthType;
  config_json: string;
  encrypted_config?: string | null;
  encrypted_tokens: string | null;
  scopes: string;
  created_at: number;
  updated_at: number;
  last_error: string | null;
};

type MappingRow = {
  id: string;
  owner_id: string;
  connection_id: string;
  doc_id: string;
  tab_id: string | null;
  local_type: string;
  local_id: string;
  external_type: string;
  external_id: string;
  external_key: string | null;
  external_url: string | null;
  title: string | null;
  status: string | null;
  snapshot_json: string;
  created_at: number;
  updated_at: number;
};

type EventRow = {
  id: number;
  owner_id: string;
  connection_id: string;
  doc_id: string | null;
  type: string;
  payload_json: string;
  idempotency_key: string | null;
  status: string;
  attempts: number;
  next_attempt_at: number | null;
  last_error: string | null;
  created_at: number;
  updated_at: number;
};

const SECRET_CONFIG_KEY = /(secret|token|password|webhookurl)/i;

const splitConfig = (config: Record<string, unknown>) => {
  const publicConfig: Record<string, unknown> = {};
  const secretConfig: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (SECRET_CONFIG_KEY.test(key)) secretConfig[key] = value;
    else publicConfig[key] = value;
  }
  return { publicConfig, secretConfig };
};

const rowToConnection = (
  row: ConnectionRow,
  decryptedConfig?: Record<string, unknown>,
): IntegrationConnection => ({
  id: row.id,
  ownerId: row.owner_id,
  provider: row.provider,
  name: row.name,
  status: row.status,
  authType: row.auth_type,
  config: {
    ...(JSON.parse(row.config_json || "{}") as Record<string, unknown>),
    ...(decryptedConfig ?? {}),
  },
  scopes: row.scopes,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  lastError: row.last_error,
});

const rowToMapping = (row: MappingRow): IntegrationMapping => ({
  id: row.id,
  ownerId: row.owner_id,
  connectionId: row.connection_id,
  docId: row.doc_id,
  tabId: row.tab_id,
  localType: row.local_type,
  localId: row.local_id,
  externalType: row.external_type,
  externalId: row.external_id,
  externalKey: row.external_key,
  externalUrl: row.external_url,
  title: row.title,
  status: row.status,
  snapshot: JSON.parse(row.snapshot_json || "{}") as Record<string, unknown>,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const listConnections = async (
  env: Env,
  ownerId: string,
): Promise<IntegrationConnection[]> => {
  const rows = await env.DB.prepare(
    "SELECT * FROM integration_connections WHERE owner_id = ? ORDER BY updated_at DESC",
  )
    .bind(ownerId)
    .all<ConnectionRow>();
  return (rows.results ?? []).map(row => rowToConnection(row));
};

export const getConnection = async (
  env: Env,
  ownerId: string,
  id: string,
): Promise<IntegrationConnection | null> => {
  const row = await env.DB.prepare(
    "SELECT * FROM integration_connections WHERE id = ? AND owner_id = ?",
  )
    .bind(id, ownerId)
    .first<ConnectionRow>();
  return row ? rowToConnection(row) : null;
};

export const getConnectionWithTokens = async (
  env: Env,
  ownerId: string,
  id: string,
): Promise<{
  connection: IntegrationConnection;
  tokens: IntegrationTokens | null;
} | null> => {
  const row = await env.DB.prepare(
    "SELECT * FROM integration_connections WHERE id = ? AND owner_id = ?",
  )
    .bind(id, ownerId)
    .first<ConnectionRow>();
  if (!row) return null;
  const secret = env.INTEGRATION_ENCRYPTION_KEY ?? "";
  const tokens = await decryptTokens<IntegrationTokens>(secret, row.encrypted_tokens);
  const secretConfig = await decryptTokens<Record<string, unknown>>(secret, row.encrypted_config ?? "");
  return { connection: rowToConnection(row, secretConfig ?? undefined), tokens };
};

export const saveConnection = async (
  env: Env,
  input: {
    ownerId: string;
    provider: IntegrationProviderId;
    name: string;
    authType: IntegrationAuthType;
    config: Record<string, unknown>;
    tokens?: IntegrationTokens | null;
    scopes?: string;
  },
): Promise<IntegrationConnection> => {
  const id = `int-${crypto.randomUUID()}`;
  const now = Date.now();
  const secret = env.INTEGRATION_ENCRYPTION_KEY ?? "";
  const { publicConfig, secretConfig } = splitConfig(input.config);
  const encrypted = input.tokens
    ? await encryptTokens(secret, input.tokens)
    : null;
  const encryptedConfig = Object.keys(secretConfig).length
    ? await encryptTokens(secret, secretConfig)
    : "";
  await env.DB.prepare(
    `INSERT INTO integration_connections
      (id, owner_id, provider, name, status, auth_type, config_json, encrypted_config, encrypted_tokens, scopes, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'connected', ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      input.ownerId,
      input.provider,
      input.name,
      input.authType,
      JSON.stringify(publicConfig),
      encryptedConfig,
      encrypted,
      input.scopes ?? "",
      now,
      now,
    )
    .run();
  const connection = await getConnection(env, input.ownerId, id);
  if (!connection) throw new Error("connection_not_created");
  return connection;
};

export const updateConnectionStatus = async (
  env: Env,
  ownerId: string,
  id: string,
  status: "connected" | "error" | "disabled",
  lastError?: string | null,
) => {
  await env.DB.prepare(
    "UPDATE integration_connections SET status = ?, last_error = ?, updated_at = ? WHERE id = ? AND owner_id = ?",
  )
    .bind(status, lastError ?? null, Date.now(), id, ownerId)
    .run();
};

export const deleteConnection = async (
  env: Env,
  ownerId: string,
  id: string,
): Promise<boolean> => {
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM integration_mappings WHERE connection_id = ? AND owner_id = ?",
    ).bind(id, ownerId),
    env.DB.prepare(
      "DELETE FROM integration_connections WHERE id = ? AND owner_id = ?",
    ).bind(id, ownerId),
  ]);
  return true;
};

export const createOAuthState = async (
  env: Env,
  input: {
    state: string;
    ownerId: string;
    provider: IntegrationProviderId;
    connectionName: string;
    config: Record<string, unknown>;
    verifier: string;
    redirectUri: string;
  },
) => {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO integration_oauth_states
      (state, owner_id, provider, connection_name, config_json, verifier, redirect_uri, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      input.state,
      input.ownerId,
      input.provider,
      input.connectionName,
      JSON.stringify(input.config),
      input.verifier,
      input.redirectUri,
      now + 10 * 60 * 1000,
      now,
    )
    .run();
};

export const takeOAuthState = async (env: Env, state: string) => {
  const row = await env.DB.prepare(
    "SELECT * FROM integration_oauth_states WHERE state = ?",
  )
    .bind(state)
    .first<{
      state: string;
      owner_id: string;
      provider: IntegrationProviderId;
      connection_name: string;
      config_json: string;
      verifier: string | null;
      redirect_uri: string;
      expires_at: number;
      created_at: number;
    }>();
  if (!row) return null;
  await env.DB.prepare("DELETE FROM integration_oauth_states WHERE state = ?")
    .bind(state)
    .run();
  if (row.expires_at < Date.now()) return null;
  return row;
};

export const listMappings = async (
  env: Env,
  ownerId: string,
  filter: { docId?: string; connectionId?: string } = {},
): Promise<IntegrationMapping[]> => {
  const rows = await env.DB.prepare(
    `SELECT * FROM integration_mappings
     WHERE owner_id = ?
       AND (? IS NULL OR doc_id = ?)
       AND (? IS NULL OR connection_id = ?)
     ORDER BY updated_at DESC LIMIT 500`,
  )
    .bind(
      ownerId,
      filter.docId ?? null,
      filter.docId ?? null,
      filter.connectionId ?? null,
      filter.connectionId ?? null,
    )
    .all<MappingRow>();
  return (rows.results ?? []).map(rowToMapping);
};

export const getMapping = async (
  env: Env,
  ownerId: string,
  id: string,
): Promise<IntegrationMapping | null> => {
  const row = await env.DB.prepare(
    "SELECT * FROM integration_mappings WHERE id = ? AND owner_id = ?",
  )
    .bind(id, ownerId)
    .first<MappingRow>();
  return row ? rowToMapping(row) : null;
};

export const saveMapping = async (
  env: Env,
  input: {
    ownerId: string;
    connectionId: string;
    docId: string;
    tabId?: string | null;
    localType: string;
    localId: string;
    externalType: string;
    externalId: string;
    externalKey?: string | null;
    externalUrl?: string | null;
    title?: string | null;
    status?: string | null;
    snapshot?: Record<string, unknown>;
  },
): Promise<IntegrationMapping> => {
  const existing = await env.DB.prepare(
    `SELECT id FROM integration_mappings
     WHERE owner_id = ? AND connection_id = ? AND local_type = ? AND local_id = ? AND external_id = ?`,
  )
    .bind(
      input.ownerId,
      input.connectionId,
      input.localType,
      input.localId,
      input.externalId,
    )
    .first<{ id: string }>();
  const now = Date.now();
  if (existing) {
    await env.DB.prepare(
      `UPDATE integration_mappings
       SET tab_id = ?, external_type = ?, external_key = ?, external_url = ?, title = ?, status = ?, snapshot_json = ?, updated_at = ?
       WHERE id = ? AND owner_id = ?`,
    )
      .bind(
        input.tabId ?? null,
        input.externalType,
        input.externalKey ?? null,
        input.externalUrl ?? null,
        input.title ?? null,
        input.status ?? null,
        JSON.stringify(input.snapshot ?? {}),
        now,
        existing.id,
        input.ownerId,
      )
      .run();
    const mapping = await getMapping(env, input.ownerId, existing.id);
    if (!mapping) throw new Error("mapping_not_found");
    return mapping;
  }
  const id = `map-${crypto.randomUUID()}`;
  await env.DB.prepare(
    `INSERT INTO integration_mappings
      (id, owner_id, connection_id, doc_id, tab_id, local_type, local_id, external_type, external_id, external_key, external_url, title, status, snapshot_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      input.ownerId,
      input.connectionId,
      input.docId,
      input.tabId ?? null,
      input.localType,
      input.localId,
      input.externalType,
      input.externalId,
      input.externalKey ?? null,
      input.externalUrl ?? null,
      input.title ?? null,
      input.status ?? null,
      JSON.stringify(input.snapshot ?? {}),
      now,
      now,
    )
    .run();
  const mapping = await getMapping(env, input.ownerId, id);
  if (!mapping) throw new Error("mapping_not_created");
  return mapping;
};

export const deleteMapping = async (
  env: Env,
  ownerId: string,
  id: string,
): Promise<boolean> => {
  await env.DB.prepare(
    "DELETE FROM integration_mappings WHERE id = ? AND owner_id = ?",
  )
    .bind(id, ownerId)
    .run();
  return true;
};

export const enqueueIntegrationEvent = async (
  env: Env,
  input: {
    ownerId: string;
    connectionId: string;
    docId?: string | null;
    type: string;
    payload: Record<string, unknown>;
    idempotencyKey?: string;
  },
): Promise<number | null> => {
  const now = Date.now();
  try {
    const row = await env.DB.prepare(
      `INSERT INTO integration_events
        (owner_id, connection_id, doc_id, type, payload_json, idempotency_key, status, attempts, next_attempt_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?)
        RETURNING id`,
    )
      .bind(
        input.ownerId,
        input.connectionId,
        input.docId ?? null,
        input.type,
        JSON.stringify(input.payload),
        input.idempotencyKey ?? null,
        now,
        now,
        now,
      )
      .first<{ id: number }>();
    return row?.id ?? null;
  } catch (error) {
    if (input.idempotencyKey && String(error).includes("UNIQUE")) {
      const existing = await env.DB.prepare(
        "SELECT id FROM integration_events WHERE idempotency_key = ?",
      )
        .bind(input.idempotencyKey)
        .first<{ id: number }>();
      return existing?.id ?? null;
    }
    throw error;
  }
};

export const listIntegrationEvents = async (
  env: Env,
  ownerId: string,
  limit = 100,
) => {
  const rows = await env.DB.prepare(
    `SELECT * FROM integration_events WHERE owner_id = ? ORDER BY id DESC LIMIT ?`,
  )
    .bind(ownerId, Math.min(500, Math.max(1, limit)))
    .all<EventRow>();
  return (rows.results ?? []).map(row => ({
    id: row.id,
    ownerId: row.owner_id,
    connectionId: row.connection_id,
    docId: row.doc_id,
    type: row.type,
    payload: JSON.parse(row.payload_json || "{}") as Record<string, unknown>,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
};

export const updateIntegrationEvent = async (
  env: Env,
  id: number,
  update: {
    status?: "pending" | "done" | "failed";
    attempts?: number;
    nextAttemptAt?: number | null;
    lastError?: string | null;
  },
) => {
  const current = await env.DB.prepare("SELECT * FROM integration_events WHERE id = ?")
    .bind(id)
    .first<EventRow>();
  if (!current) return;
  await env.DB.prepare(
    `UPDATE integration_events SET status = ?, attempts = ?, next_attempt_at = ?, last_error = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(
      update.status ?? current.status,
      update.attempts ?? current.attempts,
      update.nextAttemptAt ?? current.next_attempt_at,
      update.lastError ?? current.last_error,
      Date.now(),
      id,
    )
    .run();
};

export const getConnectionByIdWithTokens = async (
  env: Env,
  id: string,
): Promise<{
  connection: IntegrationConnection;
  tokens: IntegrationTokens | null;
} | null> => {
  const row = await env.DB.prepare(
    "SELECT * FROM integration_connections WHERE id = ?",
  )
    .bind(id)
    .first<ConnectionRow>();
  if (!row) return null;
  const secret = env.INTEGRATION_ENCRYPTION_KEY ?? "";
  const tokens = await decryptTokens<IntegrationTokens>(secret, row.encrypted_tokens);
  const secretConfig = await decryptTokens<Record<string, unknown>>(secret, row.encrypted_config ?? "");
  return { connection: rowToConnection(row, secretConfig ?? undefined), tokens };
};

export const markIntegrationEventDone = async (
  env: Env,
  id: number,
): Promise<void> => {
  const now = Date.now();
  await env.DB.prepare(
    "UPDATE integration_events SET status = 'done', delivered_at = ?, updated_at = ? WHERE id = ?",
  )
    .bind(now, now, id)
    .run();
};

export const reserveIdempotency = async (
  env: Env,
  input: {
    ownerId: string;
    connectionId: string;
    operation: string;
    key: string;
    request: unknown;
  },
): Promise<{ replay?: unknown; started: boolean }> => {
  const requestJson = JSON.stringify(input.request);
  const now = Date.now();
  const existing = await env.DB.prepare(
    "SELECT status, request_json, response_json FROM integration_idempotency WHERE owner_id = ? AND connection_id = ? AND operation = ? AND idem_key = ?",
  )
    .bind(input.ownerId, input.connectionId, input.operation, input.key)
    .first<{ status: string; request_json: string; response_json: string | null }>();
  if (existing) {
    if (existing.request_json !== requestJson) throw new Error("idempotency_conflict");
    if (existing.status === "done" && existing.response_json) {
      return { replay: JSON.parse(existing.response_json) as unknown, started: false };
    }
    throw new Error("idempotency_in_progress");
  }
  await env.DB.prepare(
    "INSERT INTO integration_idempotency (owner_id, connection_id, operation, idem_key, request_json, status, created_at, updated_at) VALUES (?,?,?,?,?,'processing',?,?)",
  )
    .bind(input.ownerId, input.connectionId, input.operation, input.key, requestJson, now, now)
    .run();
  return { started: true };
};

export const completeIdempotency = async (
  env: Env,
  input: {
    ownerId: string;
    connectionId: string;
    operation: string;
    key: string;
    response: unknown;
  },
): Promise<void> => {
  await env.DB.prepare(
    "UPDATE integration_idempotency SET status = 'done', response_json = ?, updated_at = ? WHERE owner_id = ? AND connection_id = ? AND operation = ? AND idem_key = ?",
  )
    .bind(
      JSON.stringify(input.response),
      Date.now(),
      input.ownerId,
      input.connectionId,
      input.operation,
      input.key,
    )
    .run();
};

export const releaseIdempotency = async (
  env: Env,
  input: {
    ownerId: string;
    connectionId: string;
    operation: string;
    key: string;
  },
): Promise<void> => {
  await env.DB.prepare(
    "DELETE FROM integration_idempotency WHERE owner_id = ? AND connection_id = ? AND operation = ? AND idem_key = ? AND status = 'processing'",
  )
    .bind(input.ownerId, input.connectionId, input.operation, input.key)
    .run();
};
