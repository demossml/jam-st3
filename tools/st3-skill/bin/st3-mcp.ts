import { createBoardClient } from "../src/board/client";
import { markPendingWrite, noteOwnWrite, openDb } from "../src/db";
import { runMcpServer } from "../src/mcp/server";
import { readConfigFile } from "../src/config";
import { createDbScopeStore } from "../src/focus/scope";
import { setFocusStore } from "../src/focus/api";
import { createIntegrationClient } from "../src/integrations/client";

const configPath = process.env.ST3_CONFIG;
const config = configPath ? readConfigFile(configPath) : null;
const api = config?.jamApi ?? process.env.JAM_API ?? "http://127.0.0.1:8787";
const allowWrite = process.env.ALLOW_WRITE !== "0";
const dbPath = config?.dbPath ?? process.env.BRIDGE_DB;
const db = dbPath ? openDb(dbPath) : null;
if (db) setFocusStore(createDbScopeStore(db, config?.tenantId ?? "default"));

runMcpServer({
  board: createBoardClient({
    api,
    token: config?.jamToken ?? process.env.JAM_TOKEN,
    cookie: config?.jamCookie ?? process.env.JAM_COOKIE,
  }),
  allowWrite,
  codeRoots: config?.codeRoots ?? (process.env.ST3_CODE_ROOTS ?? "").split(",").map(value => value.trim()).filter(Boolean),
  tenantId: config?.tenantId,
  allowedDocs: config?.jamDocs ?? (process.env.JAM_DOCS ?? "").split(",").map(value => value.trim()).filter(Boolean),
  db: db ?? undefined,
  noteWrite: db ? (docId, rev) => noteOwnWrite(db, docId, rev) : undefined,
  beginWrite: db ? docId => markPendingWrite(db, docId) : undefined,
  requireApprovals: process.env.ST3_REQUIRE_APPROVALS !== "0",
  allowApprovals: false,
  ownerId: process.env.ST3_AGENT_ID ?? "mcp-agent",
  integrations: createIntegrationClient({
    api,
    token: config?.jamToken ?? process.env.JAM_TOKEN,
    cookie: config?.jamCookie ?? process.env.JAM_COOKIE,
  }),
});
