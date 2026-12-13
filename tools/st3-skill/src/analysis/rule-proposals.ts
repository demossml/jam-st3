import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { IBusinessRule } from "./rule-types";

const slug = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "rule";

export type IRuleTestProposal = {
  id: string;
  ruleId: string;
  framework: string;
  testPath: string;
  patch: string;
  status: string;
  output?: string;
  createdAt: number;
  updatedAt: number;
};

const escape = (value: string) => value.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");

export const generateTestProposal = (
  db: DatabaseSync,
  rule: IBusinessRule,
): IRuleTestProposal => {
  const testPath = `tests/${slug(rule.title)}.test.ts`;
  const body = [
    `import { describe, it, expect } from "vitest";`,
    ``,
    `describe(${JSON.stringify(rule.title)}, () => {`,
    `  it(${JSON.stringify(rule.statement.split("\n")[0]!.slice(0, 120))}, () => {`,
    `    // TODO: implement the business rule assertion.`,
    `    throw new Error("TODO: implement this business rule test");`,
    `  });`,
    `});`,
  ];
  const patch = [
    `diff --git a/${testPath} b/${testPath}`,
    `new file mode 100644`,
    `--- /dev/null`,
    `+++ b/${testPath}`,
    `@@ -0,0 +1,${body.length} @@`,
    ...body.map(line => `+${escape(line)}`),
    ``,
  ].join("\n");
  const now = Date.now();
  const proposal: IRuleTestProposal = {
    id: `proposal-${randomUUID()}`,
    ruleId: rule.id,
    framework: "vitest",
    testPath,
    patch,
    status: "proposed",
    createdAt: now,
    updatedAt: now,
  };
  db.prepare(
    `INSERT INTO rule_test_proposals (id, rule_id, framework, test_path, patch, status, output, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(proposal.id, proposal.ruleId, proposal.framework, proposal.testPath, proposal.patch, proposal.status, null, now, now);
  return proposal;
};

export const getTestProposal = (db: DatabaseSync, id: string): IRuleTestProposal | null => {
  const row = db.prepare("SELECT * FROM rule_test_proposals WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  return {
    id: String(row.id), ruleId: String(row.rule_id), framework: String(row.framework),
    testPath: String(row.test_path), patch: String(row.patch), status: String(row.status),
    output: row.output ? String(row.output) : undefined,
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  };
};

export const listTestProposals = (db: DatabaseSync, ruleId: string): IRuleTestProposal[] => {
  const rows = db.prepare("SELECT id FROM rule_test_proposals WHERE rule_id = ? ORDER BY created_at DESC").all(ruleId) as Array<{ id: string }>;
  return rows.map(row => getTestProposal(db, row.id)).filter((item): item is IRuleTestProposal => Boolean(item));
};

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

export const applyTestProposal = (
  db: DatabaseSync,
  proposal: IRuleTestProposal,
  root: string,
  approve: boolean,
) => {
  if (!approve) return { applied: false, patch: proposal.patch };
  const target = resolve(root, proposal.testPath);
  const rel = relative(resolve(root), target);
  if (rel.startsWith("..") || rel.includes("..")) throw new Error("proposal path outside code root");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, proposal.patch
    .split("\n")
    .filter(line => line.startsWith("+") && !line.startsWith("+++"))
    .map(line => line.slice(1))
    .join("\n"));
  db.prepare("UPDATE rule_test_proposals SET status='applied', updated_at=? WHERE id=?").run(Date.now(), proposal.id);
  return { applied: true, path: target };
};
