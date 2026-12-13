/* oxlint-disable complexity, max-lines-per-function */
import type { IBoardSnapshot } from "../protocol/types";
import type { AnalysisEvidence, AnalysisFinding, AnalysisSeverity } from "./types";
import type { CodeFile } from "./extract";

export type FindingDraft = Omit<AnalysisFinding, "id" | "runId" | "status">;

const finding = (
  category: FindingDraft["category"],
  severity: AnalysisSeverity,
  confidence: number,
  title: string,
  detail: string,
  recommendation: string,
  blockIds: string[],
  evidence: AnalysisEvidence[],
  codeRefs: string[] = [],
): FindingDraft => ({
  category,
  severity,
  confidence,
  title,
  detail,
  recommendation,
  blockIds,
  evidence,
  codeRefs,
});

const blockEvidence = (snapshot: IBoardSnapshot, id: string): AnalysisEvidence => ({
  kind: "block",
  objectId: id,
  text: snapshot.doc.objects[id]?.text ?? "",
  state: snapshot.doc.objects[id]?.provenance?.state,
});

const refPath = (ref: string) => ref.split("#")[0]!.trim();

const hasTest = (files: CodeFile[], text: string, symbol?: string) => {
  const needles = [symbol, ...text.split(/[^a-zA-Z0-9_]+/)]
    .filter((value): value is string => Boolean(value && value.length >= 3))
    .map(value => value.toLowerCase());
  return files.some(file => {
    if (!file.isTest) return false;
    const haystack = `${file.rel}\n${file.symbols.map(item => item.name).join("\n")}`.toLowerCase();
    return needles.some(needle => haystack.includes(needle));
  });
};

export const runRules = (
  snapshot: IBoardSnapshot,
  ids: string[],
  files: CodeFile[],
): FindingDraft[] => {
  const findings: FindingDraft[] = [];
  const selected = ids.map(id => snapshot.doc.objects[id]).filter(Boolean);
  for (const object of selected) {
    const id = object!.id;
    const provenance = object!.provenance;
    if (!provenance) continue;
    const refs = provenance.codeRefs ?? [];
    if (provenance.state === "implemented" && refs.length === 0) {
      findings.push(
        finding(
          "coverage",
          "high",
          0.98,
          "Implemented block has no codeRefs",
          `Блок «${object!.text}» помечен implemented, но не привязан к коду.`,
          "Добавь codeRefs или сними implemented.",
          [id],
          [blockEvidence(snapshot, id)],
        ),
      );
    }
    for (const ref of refs) {
      const path = refPath(ref);
      const file = files.find(item => item.rel === path || item.path === path);
      if (!file) {
        findings.push(
          finding(
            "coverage",
            "high",
            0.95,
            "codeRef points to missing file",
            `codeRef «${ref}» не найден в codeRoots.`,
            "Исправь путь или обнови codeRef.",
            [id],
            [blockEvidence(snapshot, id)],
            [ref],
          ),
        );
      }
    }
    if ((provenance.state === "proposed" || provenance.state === "approved") && refs.length === 0) {
      findings.push(
        finding(
          "coverage",
          "medium",
          0.9,
          "Hypothesis has no implementation",
          `Гипотеза «${object!.text}» ещё не привязана к коду.`,
          "Реализуй гипотезу или оставь её как planned.",
          [id],
          [blockEvidence(snapshot, id)],
        ),
      );
    }
    if (object!.expansion?.status === "stale") {
      findings.push(
        finding(
          "coverage",
          "medium",
          0.9,
          "Expansion is stale",
          `Ветка «${object!.text}» устарела относительно кода.`,
          "Обнови expansion после изменений кода.",
          [id],
          [blockEvidence(snapshot, id)],
        ),
      );
    }
    if (provenance.state === "implemented" && !hasTest(files, object!.text, refs[0]?.split("#")[1])) {
      findings.push(
        finding(
          "tests",
          "medium",
          0.75,
          "Implemented block has no matching test",
          `Для блока «${object!.text}» не найден тест по имени/символу.`,
          "Добавь тест на основной сценарий блока.",
          [id],
          [blockEvidence(snapshot, id)],
          refs,
        ),
      );
    }
  }

  const boardText = selected.map(object => object!.text.toLowerCase()).join("\n");
  for (const file of files) {
    if (file.isTest) continue;
    for (const api of file.apis) {
      const needle = api.path.toLowerCase();
      if (!boardText.includes(needle)) {
        findings.push(
          finding(
            "business_logic",
            "low",
            0.65,
            "API route is not represented on the board",
            `${api.method} ${api.path} найден в коде, но не сопоставлен блоку.`,
            "Добавь блок API/потока или codeRef к существующему.",
            [],
            [{ kind: "api", ...api, file: file.rel }],
          ),
        );
      }
    }
    for (const storage of file.storages) {
      const needle = storage.name.toLowerCase();
      if (!boardText.includes(needle)) {
        findings.push(
          finding(
            "data",
            "low",
            0.6,
            `Storage ${storage.mechanism} is not represented on the board`,
            `Использование ${storage.mechanism}.${storage.name} не найдено в тексте блоков.`,
            "Отрази хранение/поток данных на схеме.",
            [],
            [{ kind: "storage", ...storage, file: file.rel }],
          ),
        );
      }
    }
  }
  return findings;
};
