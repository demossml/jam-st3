import { Hono } from "hono";
import type { Env, Variables } from "./env";
import { getAuthUser } from "./auth";
import { createEmbedToken, filterEmbedSnapshot, verifyEmbedToken, type EmbedRole } from "./embed";

type AppEnv = { Bindings: Env; Variables: Variables };

const canCreateToken = async (
  env: Env,
  userId: string,
  docId: string,
  role: EmbedRole,
) => {
  const doc = await env.DB.prepare(
    "SELECT owner_id, share_role FROM docs WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(docId)
    .first<{ owner_id: string; share_role: string }>();
  if (!doc) return null;
  if (doc.owner_id === userId) return "owner";
  const member = await env.DB.prepare(
    "SELECT role FROM doc_members WHERE doc_id = ? AND user_id = ?",
  )
    .bind(docId, userId)
    .first<{ role: string }>();
  if (member) {
    if (role === "editor" && member.role !== "owner" && member.role !== "editor") return null;
    return member.role;
  }
  if (doc.share_role === "editor" && role === "editor") return "editor";
  if (doc.share_role === "editor" || doc.share_role === "viewer") return "viewer";
  return null;
};

export const embedRoutes = new Hono<AppEnv>()
  .get("/embed/:token/snapshot", async c => {
    c.header("cache-control", "no-store");
    const payload = await verifyEmbedToken(c.env.SESSION_SECRET ?? "", c.req.param("token"));
    if (!payload) return c.json({ error: "Invalid or expired embed token" }, 401);
    const tokenRow = await c.env.DB.prepare(
      "SELECT revoked_at FROM embed_tokens WHERE id = ?",
    ).bind(payload.id).first<{ revoked_at: number | null }>();
    if (!tokenRow || tokenRow.revoked_at) {
      return c.json({ error: "Embed token revoked" }, 401);
    }
    const stub = c.env.DOCS.get(c.env.DOCS.idFromName(payload.docId));
    const response = await stub.fetch("https://doc.internal/snapshot");
    if (!response.ok) return new Response(response.body, { status: response.status, headers: { "content-type": "application/json" } });
    const data = (await response.json()) as { snapshot?: import("@uikit/protocol").IBoardSnapshot; rev?: number };
    const filtered = data.snapshot ? filterEmbedSnapshot(data.snapshot, payload.tabId ?? null) : null;
    if (payload.tabId && !filtered) return c.json({ error: "Embed tab not found" }, 404);
    return c.json({
      docId: payload.docId,
      tabId: payload.tabId ?? null,
      role: payload.role,
      rev: data.rev ?? 0,
      snapshot: filtered,
    });
  })
  .post("/docs/:id/embed-token", async c => {
    const account = await getAuthUser(c);
    if (!account) return c.json({ error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => ({})) as {
      tabId?: string;
      role?: EmbedRole;
      ttlSec?: number;
    };
    const docId = c.req.param("id");
    const role: EmbedRole = body.role === "editor" ? "editor" : "viewer";
    const access = await canCreateToken(c.env, account.id, docId, role);
    if (!access) return c.json({ error: "Forbidden" }, 403);
    const created = await createEmbedToken(c.env.SESSION_SECRET ?? "", {
      docId,
      tabId: typeof body.tabId === "string" ? body.tabId : null,
      role,
      ttlSec: typeof body.ttlSec === "number" ? body.ttlSec : undefined,
    });
    await c.env.DB.prepare(
      "INSERT INTO embed_tokens (id, doc_id, owner_id, tab_id, role, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(created.payload.id, docId, account.id, created.payload.tabId ?? null, role, created.payload.exp * 1000, Date.now())
      .run();
    const origin = c.env.APP_ORIGIN?.split(",")[0]?.trim() ?? new URL(c.req.url).origin;
    const url = `${origin}/embed/${encodeURIComponent(docId)}?token=${encodeURIComponent(created.token)}${body.tabId ? `&tab=${encodeURIComponent(body.tabId)}` : ""}`;
    return c.json({ token: created.token, id: created.payload.id, url, role, exp: created.payload.exp, tabId: created.payload.tabId });
  })
  .post("/docs/:id/embed-token/:tokenId/revoke", async c => {
    const account = await getAuthUser(c);
    if (!account) return c.json({ error: "Unauthorized" }, 401);
    const docId = c.req.param("id");
    const access = await canCreateToken(c.env, account.id, docId, "editor");
    if (!access) return c.json({ error: "Forbidden" }, 403);
    const result = await c.env.DB.prepare(
      "UPDATE embed_tokens SET revoked_at = ? WHERE id = ? AND doc_id = ? AND owner_id = ?",
    ).bind(Date.now(), c.req.param("tokenId"), docId, account.id).run();
    return c.json({ ok: true, revoked: (result.meta.changes ?? 0) > 0 });
  });
