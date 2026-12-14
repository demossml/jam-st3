import { existsSync } from "node:fs";
import { resolve } from "node:path";

export type SelfCheckResult = "pass" | "fail" | "not-run";
export type ClaimedStatus = "done" | "partial" | "mitigated" | "blocked";

export type ISelfCheckInput = {
  summary?: string;
  changedFiles?: string[];
  checks?: Array<{ command: string; result: SelfCheckResult; evidence?: string }>;
  notVerified?: string[];
  assumptions?: string[];
  risks?: string[];
  claimedStatus?: ClaimedStatus;
  itemStatuses?: Array<"verified" | "implemented" | "partial" | "mitigated" | "blocked" | "todo">;
};

export type ISelfCheckReport = {
  ok: boolean;
  errors: string[];
};

const RESULTS: SelfCheckResult[] = ["pass", "fail", "not-run"];
const STATUSES: ClaimedStatus[] = ["done", "partial", "mitigated", "blocked"];

export const validateSelfCheck = (
  input: ISelfCheckInput,
  root = process.cwd(),
): ISelfCheckReport => {
  const errors: string[] = [];
  if (input.claimedStatus && !STATUSES.includes(input.claimedStatus)) {
    errors.push(`unknown claimedStatus: ${String(input.claimedStatus)}`);
  }
  if (input.claimedStatus === "done" && (input.itemStatuses ?? []).some(status => status === "partial" || status === "mitigated" || status === "blocked" || status === "todo")) {
    errors.push("cannot claim done while items are partial/mitigated/blocked/todo");
  }
  for (const check of input.checks ?? []) {
    if (!RESULTS.includes(check.result)) errors.push(`invalid check result: ${String(check.result)}`);
    if (!check.command?.trim() && check.result === "pass") {
      errors.push("pass check requires a command");
    }
    if (check.result === "pass" && check.evidence !== undefined && !check.evidence.trim()) {
      errors.push(`pass check needs evidence: ${check.command}`);
    }
  }
  for (const file of input.changedFiles ?? []) {
    if (!existsSync(resolve(root, file))) errors.push(`changed file does not exist: ${file}`);
  }
  if ((input.notVerified ?? []).length > 0 && (input.risks ?? []).length === 0) {
    errors.push("notVerified items require an explicit risk entry");
  }
  return { ok: errors.length === 0, errors };
};
