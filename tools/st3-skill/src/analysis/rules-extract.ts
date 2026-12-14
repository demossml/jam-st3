/* oxlint-disable complexity */
import type { IBoardSnapshot } from "../protocol/types";
import type { IBusinessRuleDraft, RuleKind, RuleSeverity } from "./rule-types";

const severityOf = (value: string | undefined): RuleSeverity => {
  const normalized = value?.trim().toLowerCase();
  if (normalized === "blocker" || normalized === "high" || normalized === "medium" || normalized === "low") {
    return normalized;
  }
  return "medium";
};

const kindOf = (value: string | undefined, hasInvariant: boolean): RuleKind => {
  const normalized = value?.trim().toLowerCase();
  const allowed: RuleKind[] = [
    "invariant", "precondition", "postcondition", "state_transition",
    "authorization", "data_contract", "side_effect", "error_policy",
  ];
  if (normalized && allowed.includes(normalized as RuleKind)) return normalized as RuleKind;
  if (hasInvariant) return "invariant";
  return "data_contract";
};

export const parseRuleBlock = (
  snapshot: IBoardSnapshot,
  objectId: string,
  docId: string,
): IBusinessRuleDraft | null => {
  const object = snapshot.doc.objects[objectId];
  if (!object) return null;
  const lines = object.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const field = (prefix: string) =>
    lines.find(line => line.toLowerCase().startsWith(prefix.toLowerCase()))?.slice(prefix.length).trim();
  const ruleLine = field("RULE:");
  const invariantLine = field("INVARIANT:");
  const statement = ruleLine ?? invariantLine;
  if (!statement) return null;
  const inputs = lines.filter(line => /^INPUT:/i.test(line)).map(line => line.slice(6).trim());
  const outputs = lines.filter(line => /^OUTPUT:/i.test(line)).map(line => line.slice(7).trim());
  const errors = lines.filter(line => /^ERROR:/i.test(line)).map(line => line.slice(6).trim());
  const codeLine = field("CODE:");
  const codeRefs = codeLine
    ? codeLine.split(",").map(value => value.trim()).filter(Boolean)
    : [...(object.provenance?.codeRefs ?? [])];
  const kind = kindOf(field("KIND:"), Boolean(invariantLine));
  const severity = severityOf(field("SEVERITY:"));
  const isHypothesis = object.provenance?.state === "proposed" || object.provenance?.state === "approved";
  return {
    docId,
    blockIds: [objectId],
    title: statement.slice(0, 120),
    statement: [
      statement,
      ...(invariantLine && invariantLine !== ruleLine ? [`INVARIANT ${invariantLine}`] : []),
      ...inputs.map(value => `INPUT ${value}`),
      ...outputs.map(value => `OUTPUT ${value}`),
      ...errors.map(value => `ERROR ${value}`),
    ].join("\n"),
    kind,
    severity,
    source: "block",
    confidence: isHypothesis ? 0.6 : 0.9,
    status: "draft",
    codeRefs,
    evidence: [{
      kind: "block",
      objectId,
      text: object.text.slice(0, 1000),
      state: object.provenance?.state,
    }],
  };
};

export const extractRules = (
  snapshot: IBoardSnapshot,
  ids: string[],
  docId: string,
): IBusinessRuleDraft[] => {
  const out: IBusinessRuleDraft[] = [];
  for (const id of ids) {
    const rule = parseRuleBlock(snapshot, id, docId);
    if (rule) out.push(rule);
  }
  return out;
};

export const extractRulesDiagnostics = (
  snapshot: IBoardSnapshot,
  ids: string[],
  docId: string,
): { drafts: IBusinessRuleDraft[]; blocksScanned: number; skipped: Array<{ id: string; reason: string }> } => {
  const drafts: IBusinessRuleDraft[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];
  for (const id of ids) {
    const object = snapshot.doc.objects[id];
    if (!object) { skipped.push({ id, reason: "missing object" }); continue; }
    const rule = parseRuleBlock(snapshot, id, docId);
    if (!rule) { skipped.push({ id, reason: "no RULE or INVARIANT line" }); continue; }
    if (rule.codeRefs.length === 0) skipped.push({ id, reason: "rule has no codeRefs" });
    drafts.push(rule);
  }
  return { drafts, blocksScanned: ids.length, skipped };
};
