import { Hono } from "hono";
import type { Env } from "../env";
import { providerAdapter } from "./providers";
import {
  enqueueIntegrationEvent,
  getConnectionByIdWithTokens,
  updateConnectionStatus,
} from "./store";

export const integrationWebhookRoutes = new Hono<{ Bindings: Env }>()
  .post("/:provider/:connectionId", async c => {
    const provider = c.req.param("provider");
    const connectionId = c.req.param("connectionId");
    const entry = await getConnectionByIdWithTokens(c.env, connectionId);
    if (!entry || entry.connection.provider !== provider) {
      return c.json({ error: "connection_not_found" }, 404);
    }
    const adapter = providerAdapter(provider);
    if (!adapter) return c.json({ error: "provider_not_supported" }, 400);
    const rawBody = await c.req.text();
    if (rawBody.length > 1_000_000) {
      return c.json({ error: "webhook_body_too_large" }, 413);
    }
    if (!rawBody.trim()) {
      return c.json({ error: "empty_webhook_body" }, 400);
    }
    const config = entry.connection.config;
    const secret =
      (typeof config.webhookSecret === "string" ? config.webhookSecret : undefined) ??
      (typeof config.signingSecret === "string" ? config.signingSecret : undefined) ??
      undefined;
    const verified = adapter.verifyWebhook
      ? await adapter.verifyWebhook(
          {
            headers: c.req.raw.headers,
            rawBody,
            connection: entry.connection,
            tokens: entry.tokens,
          },
          secret,
        )
      : false;
    if (!verified) {
      return c.json({ error: "invalid_webhook_signature" }, 401);
    }
    let event = null;
    try {
      event = adapter.parseWebhook?.({
        headers: c.req.raw.headers,
        rawBody,
        connection: entry.connection,
        tokens: entry.tokens,
      }) ?? null;
    } catch {
      return c.json({ error: "invalid_webhook_payload" }, 400);
    }
    if (event?.externalId) {
      const mappings = await c.env.DB.prepare(
        "SELECT id, snapshot_json FROM integration_mappings WHERE connection_id = ? AND external_id = ?",
      )
        .bind(connectionId, event.externalId)
        .all<{ id: string; snapshot_json: string }>();
      for (const mapping of mappings.results ?? []) {
        const current = JSON.parse(mapping.snapshot_json || "{}") as Record<string, unknown>;
        await c.env.DB.prepare(
          "UPDATE integration_mappings SET status = ?, snapshot_json = ?, updated_at = ? WHERE id = ?",
        )
          .bind(
            event.status ?? null,
            JSON.stringify({ ...current, ...event.payload }),
            Date.now(),
            mapping.id,
          )
          .run();
      }
    }
    await enqueueIntegrationEvent(c.env, {
      ownerId: entry.connection.ownerId,
      connectionId,
      type: "webhook",
      payload: {
        provider,
        webhookType: event?.type ?? "unknown",
        externalId: event?.externalId ?? null,
        status: event?.status ?? null,
      },
      idempotencyKey: event?.externalId
        ? `webhook:${connectionId}:${event.type}:${event.externalId}:${event.status ?? ""}`
        : undefined,
    });
    if (entry.connection.status !== "connected") {
      await updateConnectionStatus(c.env, entry.connection.ownerId, connectionId, "connected", null);
    }
    return c.json({ ok: true, event: event ? { type: event.type, externalId: event.externalId, status: event.status } : null });
  });
