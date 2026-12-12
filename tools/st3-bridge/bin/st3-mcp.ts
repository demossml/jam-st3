import { createBoardClient } from "../src/board/client";
import { markPendingWrite, noteOwnWrite, openDb } from "../src/db";
import { runMcpServer } from "../src/mcp/server";

const api = process.env.JAM_API ?? "http://127.0.0.1:8787";
const allowWrite = process.env.ALLOW_WRITE !== "0";
const dbPath = process.env.BRIDGE_DB;
const db = dbPath ? openDb(dbPath) : null;

runMcpServer({
  board: createBoardClient({ api }),
  allowWrite,
  db: db ?? undefined,
  noteWrite: db ? (docId, rev) => noteOwnWrite(db, docId, rev) : undefined,
  beginWrite: db ? docId => markPendingWrite(db, docId) : undefined,
});
