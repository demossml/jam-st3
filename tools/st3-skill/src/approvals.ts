import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export type RiskClass = "read" | "low" | "medium" | "high" | "critical";
export type ApprovalStatus = "pending" | "approved" | "denied" | "expired";

export type IApproval = {
  id: string;
  docId: string;
  toolName: string;
  argsHash: string;
  risk: RiskClass;
  status: ApprovalStatus;
  summary: string;
  requestedBy: string;
  approvedBy: string | null;
  expiresAt: number;
  usedAt: number | null;
  createdAt: number;
};

const HIGH_TOOLS: Record<string, true> = {
  "integration_create_issue": true,
  "integration_publish_report": true,
  "integration_notify": true,
  "integration_disconnect": true,
  board_clear: true,
  board_delete_parts: true,
  board_split_sections: true,
  board_set_code_refs: true,
  business_rule_apply_test: true,
};
const CRITICAL_TOOLS: Record<string, true> = { business_rule_run: true };

export const classifyToolRisk = (toolName: string, args: Record<string, unknown>): RiskClass => {
  if (CRITICAL_TOOLS[toolName]) return "critical";
  if (HIGH_TOOLS[toolName]) {
    if (toolName === "board_delete_parts" && Array.isArray(args.ids) && args.ids.length <= 2) return "medium";
    return "high";
  }
  if (["board_auto_split_tabs", "board_unsplit_tabs", "board_draw", "board_diagram", "board_blocks_apply"].includes(toolName)) return "medium";
  if (["board_open_workflow", "board_workflow_create"].includes(toolName)) return "low";
  if (/^board_(outline|identity|tabs_list|tab_context|workflows_list|actions_list|action_get|plan_read|validate|children|focus_get)/.test(toolName)) return "read";
  if (toolName.startsWith("analysis_") && ["analysis_findings", "analysis_diff"].includes(toolName)) return "read";
  if (toolName === "business_rule_list" || toolName === "test_results" || toolName === "test_coverage" || toolName === "code_context") return "read";
  return "low";
};

export const approvalArgsHash = (args: Record<string, unknown>) => {
  const entries = Object.entries(args)
    .filter(([key]) => key !== "approvalId")
    .sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
};

const rowToApproval = (row: Record<string, unknown>): IApproval => ({
  id: String(row.id),
  docId: String(row.doc_id),
  toolName: String(row.tool_name),
  argsHash: String(row.args_hash),
  risk: row.risk as RiskClass,
  status: row.status as ApprovalStatus,
  summary: String(row.summary ?? ""),
  requestedBy: String(row.requested_by),
  approvedBy: row.approved_by == null ? null : String(row.approved_by),
  expiresAt: Number(row.expires_at),
  usedAt: row.used_at == null ? null : Number(row.used_at),
  createdAt: Number(row.created_at),
});

export const createApproval = (db: DatabaseSync, input: {
  docId: string;
  toolName: string;
  args: Record<string, unknown>;
  risk: RiskClass;
  summary?: string;
  requestedBy?: string;
  ttlMs?: number;
}): IApproval => {
  const id = `appr-${randomUUID()}`;
  const now = Date.now();
  const expiresAt = now + (input.ttlMs ?? 5 * 60_000);
  const summary = input.summary ?? `${input.toolName} (${input.risk})`;
  db.prepare(
    `INSERT INTO approvals (id, doc_id, tool_name, args_hash, risk, status, summary, requested_by, approved_by, expires_at, used_at, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, input.docId, input.toolName, approvalArgsHash(input.args), input.risk, "pending", summary, input.requestedBy ?? "agent", null, expiresAt, null, now);
  return getApproval(db, id)!;
};

export const getApproval = (db: DatabaseSync, id: string): IApproval | null => {
  const row = db.prepare("SELECT * FROM approvals WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  const approval = rowToApproval(row);
  if (approval.status === "pending" && approval.expiresAt < Date.now()) {
    db.prepare("UPDATE approvals SET status = 'expired' WHERE id = ?").run(id);
    return { ...approval, status: "expired" };
  }
  return approval;
};

export const listApprovals = (db: DatabaseSync, docId: string, limit = 50) => {
  const rows = db.prepare("SELECT * FROM approvals WHERE doc_id = ? ORDER BY created_at DESC LIMIT ?").all(docId, Math.min(100, Math.max(1, limit))) as Array<Record<string, unknown>>;
  return rows.map(rowToApproval);
};

export const resolveApproval = (db: DatabaseSync, id: string, decision: "approve" | "deny", approvedBy = "human"): IApproval => {
  const approval = getApproval(db, id);
  if (!approval) throw new Error("approval_not_found");
  if (approval.status !== "pending") throw new Error(`approval_not_pending: ${approval.status}`);
  const status = decision === "approve" ? "approved" : "denied";
  db.prepare("UPDATE approvals SET status = ?, approved_by = ? WHERE id = ?").run(status, approvedBy, id);
  return getApproval(db, id)!;
};

export const consumeApproval = (db: DatabaseSync, input: {
  approvalId: string;
  docId: string;
  toolName: string;
  args: Record<string, unknown>;
}) => {
  const approval = getApproval(db, input.approvalId);
  if (!approval) throw new Error("approval_not_found");
  if (approval.status !== "approved") throw new Error(`approval_not_approved: ${approval.status}`);
  if (approval.usedAt !== null) throw new Error("approval_already_used");
  if (approval.expiresAt < Date.now()) throw new Error("approval_expired");
  if (approval.docId !== input.docId || approval.toolName !== input.toolName) throw new Error("approval_scope_mismatch");
  if (approval.argsHash !== approvalArgsHash(input.args)) throw new Error("approval_args_mismatch");
  db.prepare("UPDATE approvals SET used_at = ? WHERE id = ?").run(Date.now(), input.approvalId);
  return approval;
};
