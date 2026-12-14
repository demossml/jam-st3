import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export type SecurityStatus = "open" | "in-progress" | "mitigated" | "verified" | "accepted-risk" | "rejected";
export type ISecurityFinding = {
  id: string;
  title: string;
  severity: "blocker" | "high" | "medium" | "low" | "info";
  status: SecurityStatus;
  component?: string;
  evidence: Array<{ file: string }>;
  fix?: { files?: string[]; commit?: string };
  verification?: { tests?: string[]; commands?: string[]; verifiedAt?: string; verifiedBy?: string };
  remainingRisk?: string;
};
export type ISecurityRegistry = { schema: number; findings: ISecurityFinding[] };

const STATUSES: SecurityStatus[] = ["open", "in-progress", "mitigated", "verified", "accepted-risk", "rejected"];

export const readSecurityRegistry = (root = process.cwd()) => {
  const path = join(root, "security", "findings.json");
  const registry = JSON.parse(readFileSync(path, "utf8")) as ISecurityRegistry;
  return { path, registry };
};

export const validateSecurityRegistry = (registry: ISecurityRegistry, root = process.cwd()) => {
  const errors: string[] = [];
  if (registry.schema !== 1) errors.push(`unsupported schema: ${String(registry.schema)}`);
  const ids = new Set<string>();
  for (const finding of registry.findings ?? []) {
    if (ids.has(finding.id)) errors.push(`${finding.id}: duplicate id`);
    ids.add(finding.id);
    if (!STATUSES.includes(finding.status)) errors.push(`${finding.id}: invalid status ${finding.status}`);
    if (finding.status === "verified") {
      const tests = finding.verification?.tests ?? [];
      const commands = finding.verification?.commands ?? [];
      if (tests.length === 0 && commands.length === 0) {
        errors.push(`${finding.id}: verified requires test or verification command`);
      }
      for (const test of tests) {
        if (!existsSync(resolve(root, test))) errors.push(`${finding.id}: missing test ${test}`);
      }
    }
    for (const item of finding.evidence ?? []) {
      if (!existsSync(resolve(root, item.file))) errors.push(`${finding.id}: missing evidence ${item.file}`);
    }
    for (const file of finding.fix?.files ?? []) {
      if (!existsSync(resolve(root, file))) errors.push(`${finding.id}: missing fix file ${file}`);
    }
    if (finding.status === "accepted-risk" && !finding.remainingRisk?.trim()) {
      errors.push(`${finding.id}: accepted-risk requires remainingRisk`);
    }
  }
  return errors;
};

export const verifySecurityRegistry = (root = process.cwd()) => {
  const { path, registry } = readSecurityRegistry(root);
  const errors = validateSecurityRegistry(registry, root);
  return { path, ok: errors.length === 0, errors, findings: registry.findings };
};
