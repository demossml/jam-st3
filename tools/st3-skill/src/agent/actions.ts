import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { IBoardClient } from "../board/client";
import type { IBoardSnapshot } from "../protocol/types";
import { getActiveTab, setActiveTab } from "../board/tab-state";

export type IAgentAction = {
  id: string;
  tenantId: string;
  docId: string;
  tabId: string | null;
  toolName: string;
  source: "mcp" | "bridge" | "cli";
  request: unknown;
  beforeRev: number | null;
  afterRev: number | null;
  summary: string;
  undoable: boolean;
  createdAt: number;
};

export type IRecordActionInput = {
  db: DatabaseSync;
  tenantId: string;
  docId: string;
  tabId?: string | null;
  toolName: string;
  source?: "mcp" | "bridge" | "cli";
  request?: unknown;
  beforeRev?: number | null;
  afterRev?: number | null;
  summary?: string;
  snapshot?: IBoardSnapshot | null;
  beforeTabId?: string | null;
  createdAt?: number;
};

export const recordAgentAction = (input: IRecordActionInput): IAgentAction => {
  const id = `action-${randomUUID()}`;
  const createdAt = input.createdAt ?? Date.now();
  const undoable = Boolean(input.snapshot);
  input.db
    .prepare(
      `INSERT INTO agent_actions
       (id, tenant_id, doc_id, tab_id, tool_name, source, request_json, before_rev, after_rev, summary, undoable, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      id,
      input.tenantId,
      input.docId,
      input.tabId ?? null,
      input.toolName,
      input.source ?? "mcp",
      JSON.stringify(input.request ?? {}),
      input.beforeRev ?? null,
      input.afterRev ?? null,
      input.summary ?? input.toolName,
      undoable ? 1 : 0,
      createdAt,
    );
  if (input.snapshot) {
    input.db
      .prepare(
        "INSERT OR REPLACE INTO action_snapshots (action_id, doc_id, snapshot_json, before_tab_id, created_at) VALUES (?,?,?,?,?)",
      )
      .run(
        id,
        input.docId,
        JSON.stringify(input.snapshot),
        input.beforeTabId ?? null,
        createdAt,
      );
  }
  input.db
    .prepare(
      "DELETE FROM agent_actions WHERE doc_id = ? AND id NOT IN (SELECT id FROM agent_actions WHERE doc_id = ? ORDER BY created_at DESC LIMIT 50)",
    )
    .run(input.docId, input.docId);
  input.db
    .prepare(
      "DELETE FROM action_snapshots WHERE action_id NOT IN (SELECT id FROM agent_actions)",
    )
    .run();
  return {
    id,
    tenantId: input.tenantId,
    docId: input.docId,
    tabId: input.tabId ?? null,
    toolName: input.toolName,
    source: input.source ?? "mcp",
    request: input.request ?? {},
    beforeRev: input.beforeRev ?? null,
    afterRev: input.afterRev ?? null,
    summary: input.summary ?? input.toolName,
    undoable,
    createdAt,
  };
};

const rowToAction = (row: Record<string, unknown>): IAgentAction => ({
  id: String(row.id),
  tenantId: String(row.tenant_id),
  docId: String(row.doc_id),
  tabId: row.tab_id == null ? null : String(row.tab_id),
  toolName: String(row.tool_name),
  source: row.source as IAgentAction["source"],
  request: JSON.parse(String(row.request_json ?? "{}")),
  beforeRev: row.before_rev == null ? null : Number(row.before_rev),
  afterRev: row.after_rev == null ? null : Number(row.after_rev),
  summary: String(row.summary ?? ""),
  undoable: Number(row.undoable) === 1,
  createdAt: Number(row.created_at),
});

export const listAgentActions = (
  db: DatabaseSync,
  docId: string,
  limit = 50,
) => {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 50)));
  const rows = db
    .prepare(
      "SELECT * FROM agent_actions WHERE doc_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
    )
    .all(docId, safeLimit) as Array<Record<string, unknown>>;
  return rows.map(rowToAction);
};

export const getAgentAction = (db: DatabaseSync, actionId: string) => {
  const row = db
    .prepare("SELECT * FROM agent_actions WHERE id = ?")
    .get(actionId) as Record<string, unknown> | undefined;
  return row ? rowToAction(row) : null;
};

export const undoAgentAction = async (input: {
  db: DatabaseSync;
  board: IBoardClient;
  actionId: string;
}) => {
  const action = getAgentAction(input.db, input.actionId);
  if (!action) throw new Error("action_not_found");
  if (!action.undoable) throw new Error("action_not_undoable");
  const snapshotRow = input.db
    .prepare("SELECT snapshot_json, before_tab_id FROM action_snapshots WHERE action_id = ?")
    .get(action.id) as { snapshot_json: string; before_tab_id: string | null } | undefined;
  if (!snapshotRow) throw new Error("action_snapshot_missing");
  const current = await input.board.read(action.docId);
  if (current.rev !== action.afterRev) {
    throw new Error(
      `action_stale: current rev ${current.rev}, action after rev ${action.afterRev}`,
    );
  }
  const snapshot = JSON.parse(snapshotRow.snapshot_json) as IBoardSnapshot;
  const oldTabId = getActiveTab(input.db, action.docId);
  const result = await input.board.write(action.docId, () => snapshot);
  if (snapshotRow.before_tab_id !== undefined) {
    setActiveTab(input.db, action.docId, snapshotRow.before_tab_id);
  }
  const undo = recordAgentAction({
    db: input.db,
    tenantId: action.tenantId,
    docId: action.docId,
    tabId: action.tabId,
    toolName: "board_action_undo",
    source: "mcp",
    request: { actionId: action.id },
    beforeRev: current.rev,
    afterRev: result.rev,
    summary: `Undo ${action.toolName}`,
    snapshot: current.snapshot,
    beforeTabId: oldTabId,
  });
  return { action: undo, restoredRev: result.rev, restoredFrom: action.id };
};
