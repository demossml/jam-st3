/* oxlint-disable complexity, max-lines-per-function */
import type { IBoardSnapshot } from "../protocol/types";
import { scanCodeRoots } from "./extract";
import type { IBusinessRuleDraft, RuleKind, RuleSeverity } from "./rule-types";

type LlmRule = {
  statement?: string;
  title?: string;
  kind?: string;
  severity?: string;
  confidence?: number;
  blockIds?: string[];
  codeRefs?: string[];
};

const KINDS = new Set<RuleKind>([
  "invariant", "precondition", "postcondition", "state_transition",
  "authorization", "data_contract", "side_effect", "error_policy",
]);
const SEVERITIES = new Set<RuleSeverity>(["blocker", "high", "medium", "low"]);

export const extractLlmRules = async (
  snapshot: IBoardSnapshot,
  ids: string[],
  docId: string,
  codeRoots: string[],
): Promise<IBusinessRuleDraft[]> => {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return [];
  const files = scanCodeRoots(codeRoots).slice(0, 80);
  const blocks = ids
    .map(id => snapshot.doc.objects[id])
    .filter(Boolean)
    .slice(0, 60)
    .map(object => ({
      id: object!.id,
      text: object!.text.slice(0, 800),
      state: object!.provenance?.state,
      codeRefs: object!.provenance?.codeRefs ?? [],
    }));
  const code = files.map(file => ({
    file: file.rel,
    symbols: file.symbols.slice(0, 20).map(symbol => `${symbol.kind} ${symbol.name} L${symbol.startLine}-${symbol.endLine}`),
    apis: file.apis,
  }));
  const response = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: "deepseek-chat",
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "Ты извлекаешь бизнес-правила из блоков доски и кода. Верни JSON {rules:[{statement,title,kind,severity,confidence,blockIds,codeRefs}]}. kind: invariant|precondition|postcondition|state_transition|authorization|data_contract|side_effect|error_policy. Только правила с evidence blockIds или codeRefs. Не выдумывай файлы. Не ставь статус passing. Не создавай правило, если не видишь бизнес-смысла.",
        },
        { role: "user", content: JSON.stringify({ blocks, code }) },
      ],
    }),
  });
  if (!response.ok) return [];
  const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  let parsed: { rules?: LlmRule[] } = {};
  try { parsed = JSON.parse(data.choices?.[0]?.message?.content ?? "{}") as { rules?: LlmRule[] }; } catch { return []; }
  const knownBlocks = new Set(ids);
  const allowedFiles = new Set(files.flatMap(file => [file.rel, file.path]));
  const symbols = new Map(files.map(file => [file.rel, new Set(file.symbols.map(symbol => symbol.name))]));
  const out: IBusinessRuleDraft[] = [];
  for (const rule of parsed.rules ?? []) {
    const statement = rule.statement?.trim();
    if (!statement) continue;
    const blockIds = (rule.blockIds ?? []).filter(id => knownBlocks.has(id));
    const codeRefs = (rule.codeRefs ?? []).filter(ref => {
      const [file, symbol] = ref.split("#");
      return Boolean(file && allowedFiles.has(file) && symbol && symbols.get(file)?.has(symbol));
    });
    if (blockIds.length === 0 && codeRefs.length === 0) continue;
    const kind = KINDS.has(rule.kind as RuleKind) ? (rule.kind as RuleKind) : "invariant";
    const severity = SEVERITIES.has(rule.severity as RuleSeverity) ? (rule.severity as RuleSeverity) : "medium";
    out.push({
      docId,
      blockIds,
      title: (rule.title?.trim() || statement).slice(0, 120),
      statement,
      kind,
      severity,
      source: "llm",
      confidence: Math.max(0, Math.min(0.9, rule.confidence ?? 0.5)),
      status: "draft",
      codeRefs,
      evidence: [{ kind: "llm", statement }],
    });
  }
  return out.slice(0, 30);
};
