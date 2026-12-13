/* oxlint-disable max-lines-per-function */
/* oxlint-disable complexity */
import type { IBoardSnapshot } from "../protocol/types";
import type { AnalysisCategory, AnalysisEvidence, AnalysisSeverity } from "./types";
import type { CodeFile } from "./extract";
import type { FindingDraft } from "./rules";

type LlmFinding = {
  category: AnalysisCategory;
  severity: AnalysisSeverity;
  confidence: number;
  title: string;
  detail: string;
  recommendation: string;
  blockIds?: string[];
  codeRefs?: string[];
};

const CATEGORIES = new Set(["business_logic", "types", "data", "tests", "security", "performance"]);
const SEVERITIES = new Set(["blocker", "high", "medium", "low"]);

const missingClaim = (finding: LlmFinding) =>
  /missing|отсутств|не подтвержд|not found|no implementation|не реализован/i.test(
    `${finding.title} ${finding.detail}`,
  );

const normalizeFinding = (
  finding: LlmFinding,
  snapshot: IBoardSnapshot,
  allowedRefs: Set<string>,
  symbolsByRef: Map<string, Set<string>>,
): FindingDraft | null => {
  if (!CATEGORIES.has(finding.category) || !SEVERITIES.has(finding.severity)) return null;
  if (!finding.title?.trim() || !finding.detail?.trim()) return null;
  const blockIds = (finding.blockIds ?? []).filter(id => Boolean(snapshot.doc.objects[id]));
  const codeRefs = (finding.codeRefs ?? []).filter(ref => allowedRefs.has(ref.split("#")[0]!));
  if (blockIds.length === 0 && codeRefs.length === 0) return null;
  const validSymbolRefs = codeRefs.filter(ref => {
    const [file, symbol] = ref.split("#");
    if (!file || !symbol) return false;
    return symbolsByRef.get(file)?.has(symbol) ?? false;
  });
  if (codeRefs.length > 0 && validSymbolRefs.length === 0) return null;
  if (/(не подтвержд|not confirmed|unconfirmed)/i.test(`${finding.title} ${finding.detail}`) && codeRefs.length === 0) return null;
  if (missingClaim(finding)) {
    const verified = codeRefs.filter(ref => {
      const [file, symbol] = ref.split("#");
      return Boolean(file && symbol && symbolsByRef.get(file)?.has(symbol));
    });
    if (verified.length === codeRefs.length && codeRefs.length > 0) return null;
  }
  const evidence: AnalysisEvidence[] = [
    ...blockIds.map(id => ({ kind: "block" as const, objectId: id, text: snapshot.doc.objects[id]?.text ?? "", state: snapshot.doc.objects[id]?.provenance?.state })),
    ...codeRefs.map(ref => ({ kind: "code" as const, file: ref, symbol: ref.split("#")[1] ?? "", startLine: 0, endLine: 0 })),
  ];
  return {
    category: finding.category,
    severity: finding.severity,
    confidence: Math.max(0, Math.min(1, finding.confidence)),
    title: finding.title.trim().slice(0, 240),
    detail: finding.detail.trim().slice(0, 4_000),
    recommendation: (finding.recommendation ?? "").trim().slice(0, 2_000),
    blockIds,
    codeRefs,
    evidence,
  };
};

export const llmFindings = async (
  snapshot: IBoardSnapshot,
  ids: string[],
  files: CodeFile[],
  resolvedRefs?: Map<string, string[]>,
): Promise<FindingDraft[]> => {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return [];
  const blocks = ids
    .map(id => snapshot.doc.objects[id])
    .filter(Boolean)
    .slice(0, 80)
    .map(object => ({
      id: object!.id,
      text: object!.text.slice(0, 600),
      state: object!.provenance?.state,
      codeRefs: [
        ...(object!.provenance?.codeRefs ?? []),
        ...(resolvedRefs?.get(object!.id) ?? []),
      ],
      issue: object!.issue ? { title: object!.issue.title, code: object!.issue.code } : undefined,
    }));
  const code = files.slice(0, 40).map(file => ({
    file: file.rel,
    symbols: file.symbols.slice(0, 30).map(symbol => `${symbol.kind} ${symbol.name} L${symbol.startLine}-${symbol.endLine}`),
    apis: file.apis,
  }));
  const allowedRefs = new Set(files.flatMap(file => [file.rel, file.path]));
  const symbolsByRef = new Map(
    files.map(file => [
      file.rel,
      new Set(file.symbols.map(symbol => symbol.name)),
    ]),
  );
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
            "Ты аналитик приложения. Сравни блоки доски с кодом. Найди только смысловые расхождения: business_logic, types, data, tests, security, performance. Каждый finding обязан иметь blockIds или codeRefs из переданных. Не выдумывай файлы. Не пиши «код отсутствует», если codeRefs/файл существует; указывай конкретное расхождение (тип, поле, ветка, контракт, хранение). Для missing-claims используй codeRef с #symbol и только если символа реально нет. Верни JSON {findings:[{category,severity,confidence,title,detail,recommendation,blockIds,codeRefs}]}.",
        },
        { role: "user", content: JSON.stringify({ blocks, code }) },
      ],
    }),
  });
  if (!response.ok) throw new Error(`LLM analysis failed: HTTP ${response.status}`);
  const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = data.choices?.[0]?.message?.content ?? "{}";
  const parsed = JSON.parse(content) as { findings?: LlmFinding[] };
  return (parsed.findings ?? [])
    .map(finding => normalizeFinding(finding, snapshot, allowedRefs, symbolsByRef))
    .filter((finding): finding is FindingDraft => Boolean(finding))
    .slice(0, 50);
};
