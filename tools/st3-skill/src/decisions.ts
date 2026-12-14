import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type DecisionStatus = "proposed" | "accepted" | "superseded" | "rejected";

export type IDecision = {
  id: string;
  title: string;
  status: DecisionStatus;
  scope: string[];
  date: string;
  decidedBy: string;
  reason: string;
  alternatives: string[];
  consequences: string[];
  evidence: string[];
  supersededBy?: string;
};

export type IDecisionIndex = {
  schema: 1;
  decisions: IDecision[];
};

export const decisionsDir = (root = process.cwd()) =>
  process.env.ST3_DECISIONS_DIR ?? join(root, "docs", "decisions");

const indexPath = (dir: string) => join(dir, "index.json");

export const readDecisions = (root = process.cwd()): IDecision[] => {
  const path = indexPath(decisionsDir(root));
  if (!existsSync(path)) return [];
  const data = JSON.parse(readFileSync(path, "utf8")) as IDecisionIndex;
  return data.decisions ?? [];
};

const secretPattern = /(?:sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._~+/=-]{8,}|(?:password|secret|token)\s*[:=]\s*\S+)/i;

const assertNoSecrets = (decision: IDecision) => {
  const text = JSON.stringify(decision);
  if (secretPattern.test(text)) throw new Error("decision contains secret-like content");
};

export const recordDecision = (
  input: Omit<IDecision, "id" | "date" | "status"> & { id?: string; status?: DecisionStatus; date?: string },
  root = process.cwd(),
): IDecision => {
  const dir = decisionsDir(root);
  mkdirSync(dir, { recursive: true });
  const decisions = readDecisions(root);
  const nextNumber = decisions.reduce((max, item) => {
    const match = /^DEC-(\d+)$/.exec(item.id);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0) + 1;
  const id = input.id ?? `DEC-${String(nextNumber).padStart(4, "0")}`;
  if (decisions.some(item => item.id === id)) throw new Error(`decision id already exists: ${id}`);
  const decision: IDecision = {
    ...input,
    id,
    status: input.status ?? "accepted",
    date: input.date ?? new Date().toISOString().slice(0, 10),
  };
  assertNoSecrets(decision);
  for (const file of decision.evidence) {
    if (!existsSync(join(root, file)) && !existsSync(file)) {
      throw new Error(`decision evidence not found: ${file}`);
    }
  }
  const next = [...decisions, decision];
  writeFileSync(indexPath(dir), `${JSON.stringify({ schema: 1, decisions: next }, null, 2)}\n`);
  writeFileSync(join(dir, `${id.toLowerCase()}.md`), renderDecision(decision));
  return decision;
};

export const renderDecision = (decision: IDecision) => `# ${decision.id}: ${decision.title}\n\n- Status: ${decision.status}\n- Date: ${decision.date}\n- Decided by: ${decision.decidedBy}\n- Scope: ${decision.scope.join(", ") || "-"}\n\n## Reason\n\n${decision.reason}\n\n## Alternatives\n\n${decision.alternatives.map(item => `- ${item}`).join("\n") || "-"}\n\n## Consequences\n\n${decision.consequences.map(item => `- ${item}`).join("\n") || "-"}\n\n## Evidence\n\n${decision.evidence.map(item => `- ${item}`).join("\n") || "-"}\n${decision.supersededBy ? `\nSuperseded by: ${decision.supersededBy}\n` : ""}`;

export const listDecisions = (query: string | undefined, root = process.cwd()) => {
  const decisions = readDecisions(root);
  const needle = query?.trim().toLowerCase();
  if (!needle) return decisions;
  return decisions.filter(decision =>
    [decision.id, decision.title, decision.reason, decision.scope.join(" "), decision.consequences.join(" ")]
      .join(" ")
      .toLowerCase()
      .includes(needle),
  );
};

export const getDecision = (id: string, root = process.cwd()) =>
  readDecisions(root).find(decision => decision.id.toLowerCase() === id.toLowerCase()) ?? null;
