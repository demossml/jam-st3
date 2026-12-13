import type { DatabaseSync } from "node:sqlite";
import { listRules } from "./rule-store";
import type { IBusinessRule } from "./rule-types";

const normalize = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9\u0400-\u04ff]+/g, " ").trim();

const keyOf = (rule: IBusinessRule) => `${rule.kind}:${normalize(rule.statement || rule.title)}`;

export const compareRules = (db: DatabaseSync, docA: string, docB: string) => {
  const a = listRules(db, docA);
  const b = listRules(db, docB);
  const byKey = new Map(b.map(rule => [keyOf(rule), rule]));
  const matched: Array<{ a: IBusinessRule; b: IBusinessRule; changes: string[] }> = [];
  const onlyA: IBusinessRule[] = [];
  for (const ruleA of a) {
    const ruleB = byKey.get(keyOf(ruleA));
    if (!ruleB) {
      onlyA.push(ruleA);
      continue;
    }
    byKey.delete(keyOf(ruleA));
    const changes: string[] = [];
    if (ruleA.status !== ruleB.status) changes.push(`status: ${ruleA.status} -> ${ruleB.status}`);
    if (ruleA.severity !== ruleB.severity) changes.push(`severity: ${ruleA.severity} -> ${ruleB.severity}`);
    matched.push({ a: ruleA, b: ruleB, changes });
  }
  return { matched, onlyA, onlyB: [...byKey.values()] };
};
