import { Hono } from "hono";
import type { Context } from "hono";
import type { Env, Variables } from "../env";
import { getAuthUser } from "../auth";
import { maskSecret } from "./crypto";
import {
  buildAuthorizeUrl,
  exchangeOAuthCode,
  listProviderMeta,
  pkceChallenge,
  providerAdapter,
} from "./providers";
import {
  completeIdempotency,
  createOAuthState,
  deleteConnection,
  deleteMapping,
  enqueueIntegrationEvent,
  markIntegrationEventDone,
  releaseIdempotency,
  reserveIdempotency,
  getConnection,
  getConnectionWithTokens,
  getMapping,
  listConnections,
  listIntegrationEvents,
  listMappings,
  saveConnection,
  saveMapping,
  takeOAuthState,
  updateConnectionStatus,
} from "./store";
import type {
  ExternalItem,
  IntegrationAuthType,
  IntegrationConnection,
  IntegrationProviderId,
  IntegrationTokens,
} from "./types";

type IntegrationEnv = { Bindings: Env; Variables: Variables };
type IntegrationContext = Context<IntegrationEnv>;

const providerIds = new Set(listProviderMeta().map(meta => meta.id));

const publicConnection = (connection: IntegrationConnection) => ({
  ...connection,
  config: Object.fromEntries(
    Object.entries(connection.config).map(([key, value]) => {
      if (/secret|token|password/i.test(key)) return [key, value ? "••••" : ""];
      if (key === "webhookUrl" && typeof value === "string") {
        try {
          const url = new URL(value);
          return [key, `${url.origin}${url.pathname}${url.search ? "?••••" : ""}`];
        } catch {
          return [key, maskSecret(value)];
        }
      }
      return [key, value];
    }),
  ),
});

const canAccessDoc = async (env: Env, userId: string, docId: string) => {
  const row = await env.DB.prepare(
    "SELECT owner_id, share_role FROM docs WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(docId)
    .first<{ owner_id: string; share_role: string }>();
  if (!row) return false;
  if (row.owner_id === userId || row.share_role !== "private") return true;
  const member = await env.DB.prepare(
    "SELECT role FROM doc_members WHERE doc_id = ? AND user_id = ?",
  )
    .bind(docId, userId)
    .first<{ role: string }>();
  return Boolean(member);
};

const requireOwner = async (c: IntegrationContext) => {
  const account = await getAuthUser(c);
  if (!account) throw new Error("unauthorized");
  return account;
};

const parseBody = async (c: IntegrationContext) => {
  const value = await c.req.json().catch(() => null);
  if (!value || typeof value !== "object") throw new Error("invalid_json");
  return value as Record<string, unknown>;
};

const record = (value: unknown) =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const adapterOrThrow = (provider: string) => {
  const adapter = providerAdapter(provider);
  if (!adapter) throw new Error("provider_not_supported");
  return adapter;
};

const errorResponse = (c: IntegrationContext, error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const status = message === "unauthorized" ? 401 : 400;
  return c.json({ error: message.slice(0, 500) }, status);
};

export const integrationRoutes = new Hono<IntegrationEnv>()
  .get("/providers", c => c.json({ providers: listProviderMeta() }))
  .get("/", async c => {
    const account = await requireOwner(c).catch(() => null);
    if (!account) return c.json({ error: "Unauthorized" }, 401);
    const connections = await listConnections(c.env, account.id);
    return c.json({ connections: connections.map(publicConnection) });
  })
  .post("/oauth/start", async c => {
    try {
      const account = await requireOwner(c);
      const body = await parseBody(c);
      const provider = text(body.provider) as IntegrationProviderId;
      if (!providerIds.has(provider)) throw new Error("provider_not_supported");
      const adapter = adapterOrThrow(provider);
      if (!adapter.meta.authorizationUrl) throw new Error("provider_oauth_not_supported");
      const origin = c.env.APP_ORIGIN?.split(",")[0]?.trim() ?? new URL(c.req.url).origin;
      const redirectUri = `${origin}/api/integrations/oauth/callback`;
      const state = crypto.randomUUID().replace(/-/g, "");
      const verifier = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
      const codeChallenge = await pkceChallenge(verifier);
      await createOAuthState(c.env, {
        state,
        ownerId: account.id,
        provider,
        connectionName: text(body.name) || adapter.meta.title,
        config: record(body.config),
        verifier,
        redirectUri,
      });
      const url = buildAuthorizeUrl({
        env: c.env,
        provider,
        redirectUri,
        state,
        codeChallenge,
      });
      return c.json({ url, state, provider });
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .get("/oauth/callback", async c => {
    const code = c.req.query("code");
    const state = c.req.query("state");
    if (!code || !state) return c.json({ error: "oauth_code_state_required" }, 400);
    const stored = await takeOAuthState(c.env, state);
    if (!stored) return c.json({ error: "oauth_state_invalid" }, 400);
    try {
      const adapter = adapterOrThrow(stored.provider);
      const tokens = await exchangeOAuthCode({
        env: c.env,
        provider: stored.provider,
        code,
        redirectUri: stored.redirect_uri,
        verifier: stored.verifier ?? "",
      });
      await saveConnection(c.env, {
        ownerId: stored.owner_id,
        provider: stored.provider,
        name: stored.connection_name,
        authType: "oauth2",
        config: JSON.parse(stored.config_json || "{}") as Record<string, unknown>,
        tokens,
        scopes: adapter.meta.scopes.join(" "),
      });
      const origin = c.env.APP_ORIGIN?.split(",")[0]?.trim() ?? new URL(c.req.url).origin;
      return c.redirect(`${origin}/?integration=connected&provider=${encodeURIComponent(stored.provider)}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return c.json({ error: message.slice(0, 500) }, 400);
    }
  })
  .post("/connect", async c => {
    try {
      const account = await requireOwner(c);
      const body = await parseBody(c);
      const provider = text(body.provider) as IntegrationProviderId;
      if (!providerIds.has(provider)) throw new Error("provider_not_supported");
      const adapter = adapterOrThrow(provider);
      const authType = (text(body.authType) || adapter.meta.authTypes[0]) as IntegrationAuthType;
      if (!adapter.meta.authTypes.includes(authType)) {
        throw new Error("auth_type_not_supported");
      }
      const config = record(body.config);
      const token = text(body.token) || text(body.accessToken);
      if (authType === "token" && !token) throw new Error("integration_token_required");
      if (authType === "webhook" && !text(config.webhookUrl)) {
        throw new Error("webhook_url_required");
      }
      const tokens: IntegrationTokens | null = token ? { accessToken: token } : null;
      const connection = await saveConnection(c.env, {
        ownerId: account.id,
        provider,
        name: text(body.name) || adapter.meta.title,
        authType,
        config,
        tokens,
        scopes: adapter.meta.scopes.join(" "),
      });
      return c.json({ connection: publicConnection(connection) });
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .get("/mappings", async c => {
    const account = await requireOwner(c).catch(() => null);
    if (!account) return c.json({ error: "Unauthorized" }, 401);
    const mappings = await listMappings(c.env, account.id, {
      docId: c.req.query("docId") || undefined,
      connectionId: c.req.query("connectionId") || undefined,
    });
    return c.json({ mappings });
  })
  .get("/events", async c => {
    const account = await requireOwner(c).catch(() => null);
    if (!account) return c.json({ error: "Unauthorized" }, 401);
    const limit = Number(c.req.query("limit") ?? 100);
    return c.json({
      events: await listIntegrationEvents(c.env, account.id, Number.isFinite(limit) ? limit : 100),
    });
  })
  .get("/:id", async c => {
    const account = await requireOwner(c).catch(() => null);
    if (!account) return c.json({ error: "Unauthorized" }, 401);
    const connection = await getConnection(c.env, account.id, c.req.param("id"));
    if (!connection) return c.json({ error: "connection_not_found" }, 404);
    return c.json({ connection: publicConnection(connection) });
  })
  .delete("/:id", async c => {
    const account = await requireOwner(c).catch(() => null);
    if (!account) return c.json({ error: "Unauthorized" }, 401);
    await deleteConnection(c.env, account.id, c.req.param("id"));
    return c.json({ ok: true });
  })
  .post("/:id/test", async c => {
    const account = await requireOwner(c).catch(() => null);
    if (!account) return c.json({ error: "Unauthorized" }, 401);
    const entry = await getConnectionWithTokens(c.env, account.id, c.req.param("id"));
    if (!entry) return c.json({ error: "connection_not_found" }, 404);
    const adapter = adapterOrThrow(entry.connection.provider);
    const result = adapter.test
      ? await adapter.test({ connection: entry.connection, tokens: entry.tokens })
      : { ok: entry.connection.status === "connected" };
    if (!result.ok) {
      await updateConnectionStatus(c.env, account.id, entry.connection.id, "error", result.detail ?? "test_failed");
    }
    return c.json(result);
  })
  .post("/mappings", async c => {
    try {
      const account = await requireOwner(c);
      const body = await parseBody(c);
      const connectionId = text(body.connectionId);
      const docId = text(body.docId);
      const connection = await getConnection(c.env, account.id, connectionId);
      if (!connection) throw new Error("connection_not_found");
      if (!docId || !(await canAccessDoc(c.env, account.id, docId))) {
        throw new Error("doc_not_found");
      }
      const mapping = await saveMapping(c.env, {
        ownerId: account.id,
        connectionId,
        docId,
        tabId: text(body.tabId) || null,
        localType: text(body.localType) || "object",
        localId: text(body.localId) || docId,
        externalType: text(body.externalType) || "issue",
        externalId: text(body.externalId),
        externalKey: text(body.externalKey) || null,
        externalUrl: text(body.externalUrl) || null,
        title: text(body.title) || null,
        status: text(body.status) || null,
        snapshot: record(body.snapshot),
      });
      return c.json({ mapping });
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .delete("/mappings/:id", async c => {
    const account = await requireOwner(c).catch(() => null);
    if (!account) return c.json({ error: "Unauthorized" }, 401);
    await deleteMapping(c.env, account.id, c.req.param("id"));
    return c.json({ ok: true });
  })
  .post("/create-issue", async c => {
    let idem: { accountId: string; connectionId: string; key: string } | null = null;
    try {
      const account = await requireOwner(c);
      const body = await parseBody(c);
      const connectionId = text(body.connectionId);
      const docId = text(body.docId);
      const entry = await getConnectionWithTokens(c.env, account.id, connectionId);
      if (!entry) throw new Error("connection_not_found");
      if (entry.connection.status !== "connected") throw new Error("connection_disabled");
      if (!docId || !(await canAccessDoc(c.env, account.id, docId))) {
        throw new Error("doc_not_found");
      }
      const idempotencyKey = text(body.idempotencyKey);
      if (idempotencyKey) {
        const reservation = await reserveIdempotency(c.env, {
          ownerId: account.id,
          connectionId,
          operation: "create_issue",
          key: idempotencyKey,
          request: { docId, ...body },
        });
        if (!reservation.started) {
          return c.json({ ...(reservation.replay as Record<string, unknown>), replayed: true });
        }
        idem = { accountId: account.id, connectionId, key: idempotencyKey };
      }
      const adapter = adapterOrThrow(entry.connection.provider);
      if (!adapter.createIssue) throw new Error("provider_create_issue_unsupported");
      const localId = text(body.localId) || docId;
      const item = await adapter.createIssue(
        { connection: entry.connection, tokens: entry.tokens },
        {
          title: text(body.title) || "St3 finding",
          body: typeof body.body === "string" ? body.body : "",
          labels: Array.isArray(body.labels) ? body.labels.map(String) : undefined,
          url: text(body.url) || undefined,
          docId,
          localId,
        },
      );
      const mapping = await saveMapping(c.env, {
        ownerId: account.id,
        connectionId,
        docId,
        tabId: text(body.tabId) || null,
        localType: text(body.localType) || "finding",
        localId,
        externalType: "issue",
        externalId: item.id,
        externalKey: item.key ?? null,
        externalUrl: item.url ?? null,
        title: item.title ?? text(body.title),
        status: item.status ?? "open",
        snapshot: item.raw ?? {},
      });
      const eventId = await enqueueIntegrationEvent(c.env, {
        ownerId: account.id,
        connectionId,
        docId,
        type: "create_issue",
        payload: { mappingId: mapping.id, externalId: item.id, externalUrl: item.url },
        idempotencyKey: idempotencyKey || undefined,
      });
      if (eventId !== null) await markIntegrationEventDone(c.env, eventId);
      const response = { mapping, item };
      if (idem) {
        await completeIdempotency(c.env, {
          ownerId: idem.accountId,
          connectionId: idem.connectionId,
          operation: "create_issue",
          key: idem.key,
          response,
        });
      }
      return c.json(response);
    } catch (error) {
      if (idem) {
        await releaseIdempotency(c.env, {
          ownerId: idem.accountId,
          connectionId: idem.connectionId,
          operation: "create_issue",
          key: idem.key,
        }).catch(() => undefined);
      }
      return errorResponse(c, error);
    }
  })
  .post("/sync-issue", async c => {
    try {
      const account = await requireOwner(c);
      const body = await parseBody(c);
      const mappingId = text(body.mappingId);
      const mapping = await getMapping(c.env, account.id, mappingId);
      if (!mapping) throw new Error("mapping_not_found");
      const entry = await getConnectionWithTokens(c.env, account.id, mapping.connectionId);
      if (!entry) throw new Error("connection_not_found");
      const adapter = adapterOrThrow(entry.connection.provider);
      let item: ExternalItem = { id: mapping.externalId, status: mapping.status ?? undefined };
      if (adapter.updateIssue) {
        item = await adapter.updateIssue(
          { connection: entry.connection, tokens: entry.tokens },
          mapping.externalId,
          { status: text(body.status) || undefined, comment: text(body.comment) || undefined },
        );
      }
      const updated = await saveMapping(c.env, {
        ownerId: account.id,
        connectionId: mapping.connectionId,
        docId: mapping.docId,
        tabId: mapping.tabId,
        localType: mapping.localType,
        localId: mapping.localId,
        externalType: mapping.externalType,
        externalId: mapping.externalId,
        externalKey: mapping.externalKey,
        externalUrl: mapping.externalUrl,
        title: mapping.title,
        status: text(body.status) || item.status || mapping.status,
        snapshot: { ...mapping.snapshot, ...(item.raw ?? {}) },
      });
      const syncEventId = await enqueueIntegrationEvent(c.env, {
        ownerId: account.id,
        connectionId: mapping.connectionId,
        docId: mapping.docId,
        type: "sync_issue",
        payload: { mappingId: mapping.id, status: updated.status },
      });
      if (syncEventId !== null) await markIntegrationEventDone(c.env, syncEventId);
      return c.json({ mapping: updated, item });
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .post("/publish-report", async c => {
    try {
      const account = await requireOwner(c);
      const body = await parseBody(c);
      const connectionId = text(body.connectionId);
      const docId = text(body.docId);
      const entry = await getConnectionWithTokens(c.env, account.id, connectionId);
      if (!entry) throw new Error("connection_not_found");
      if (!docId || !(await canAccessDoc(c.env, account.id, docId))) {
        throw new Error("doc_not_found");
      }
      const adapter = adapterOrThrow(entry.connection.provider);
      if (!adapter.publishPage) throw new Error("provider_publish_unsupported");
      const title = text(body.title) || "St3 report";
      const item = await adapter.publishPage(
        { connection: entry.connection, tokens: entry.tokens },
        { title, body: typeof body.body === "string" ? body.body : "", parentId: text(body.parentId) || undefined },
      );
      const mapping = await saveMapping(c.env, {
        ownerId: account.id,
        connectionId,
        docId,
        tabId: text(body.tabId) || null,
        localType: "report",
        localId: text(body.localId) || `${docId}:${text(body.tabId) || "all"}`,
        externalType: text(body.externalType) || "page",
        externalId: item.id,
        externalKey: item.key ?? null,
        externalUrl: item.url ?? null,
        title: item.title ?? title,
        status: item.status ?? "published",
        snapshot: item.raw ?? {},
      });
      const publishEventId = await enqueueIntegrationEvent(c.env, {
        ownerId: account.id,
        connectionId,
        docId,
        type: "publish_report",
        payload: { mappingId: mapping.id, externalId: item.id, externalUrl: item.url },
      });
      if (publishEventId !== null) await markIntegrationEventDone(c.env, publishEventId);
      return c.json({ mapping, item });
    } catch (error) {
      return errorResponse(c, error);
    }
  })
  .post("/notify", async c => {
    let idem: { accountId: string; connectionId: string; key: string } | null = null;
    try {
      const account = await requireOwner(c);
      const body = await parseBody(c);
      const connectionId = text(body.connectionId);
      const entry = await getConnectionWithTokens(c.env, account.id, connectionId);
      if (!entry) throw new Error("connection_not_found");
      if (entry.connection.status !== "connected") throw new Error("connection_disabled");
      const idempotencyKey = text(body.idempotencyKey);
      if (idempotencyKey) {
        const reservation = await reserveIdempotency(c.env, {
          ownerId: account.id,
          connectionId,
          operation: "notify",
          key: idempotencyKey,
          request: body,
        });
        if (!reservation.started) {
          return c.json({ ...(reservation.replay as Record<string, unknown>), replayed: true });
        }
        idem = { accountId: account.id, connectionId, key: idempotencyKey };
      }
      const adapter = adapterOrThrow(entry.connection.provider);
      if (!adapter.notify) throw new Error("provider_notify_unsupported");
      const item = await adapter.notify(
        { connection: entry.connection, tokens: entry.tokens },
        {
          text: text(body.text),
          url: text(body.url) || undefined,
          level: body.level === "warning" || body.level === "critical" ? body.level : "info",
          actions: Array.isArray(body.actions)
            ? body.actions.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object")).map(item => ({
                id: String(item.id ?? "action"),
                label: String(item.label ?? "Open"),
                url: typeof item.url === "string" ? item.url : undefined,
              }))
            : undefined,
        },
      );
      const notifyEventId = await enqueueIntegrationEvent(c.env, {
        ownerId: account.id,
        connectionId,
        docId: text(body.docId) || null,
        type: "notify",
        payload: { text: text(body.text), result: item.raw ?? { id: item.id, status: item.status } },
        idempotencyKey: idempotencyKey || undefined,
      });
      if (notifyEventId !== null) await markIntegrationEventDone(c.env, notifyEventId);
      const response = { ok: true, item };
      if (idem) {
        await completeIdempotency(c.env, {
          ownerId: idem.accountId,
          connectionId: idem.connectionId,
          operation: "notify",
          key: idem.key,
          response,
        });
      }
      return c.json(response);
    } catch (error) {
      if (idem) {
        await releaseIdempotency(c.env, {
          ownerId: idem.accountId,
          connectionId: idem.connectionId,
          operation: "notify",
          key: idem.key,
        }).catch(() => undefined);
      }
      return errorResponse(c, error);
    }
  })
  .post("/events/:id/retry", async c => {
    const account = await requireOwner(c).catch(() => null);
    if (!account) return c.json({ error: "Unauthorized" }, 401);
    const id = Number(c.req.param("id"));
    if (!Number.isFinite(id)) return c.json({ error: "invalid_event_id" }, 400);
    const result = await c.env.DB.prepare(
      "UPDATE integration_events SET status = 'pending', next_attempt_at = ?, last_error = NULL, updated_at = ? WHERE id = ? AND owner_id = ? AND status IN ('failed', 'dead')",
    )
      .bind(Date.now(), Date.now(), id, account.id)
      .run();
    return c.json({ ok: true, changes: result.meta.changes ?? 0 });
  });
