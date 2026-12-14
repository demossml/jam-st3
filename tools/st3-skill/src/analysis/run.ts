/* oxlint-disable complexity, max-lines-per-function */
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { IBoardClient } from "../board/client";
import { emptySnapshot } from "../board/snapshot";
import { noteOwnWrite } from "../db";
import { scanCodeRoots, type CodeFile } from "./extract";
import { searchSymbols } from "../expand/code-index";
import { runRules, type FindingDraft } from "./rules";
import { llmFindings } from "./llm";
import type { AnalysisFinding, AnalysisInput, AnalysisResult, AnalysisRun } from "./types";


const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9а-я]+/gi, " ").trim();
const resolveFromFiles = (text: string, files: CodeFile[]) => {
  const query = normalize(text);
  if (!query) return null;
  let best: { ref: string; score: number } | null = null;
  for (const file of files) {
    if (file.isTest) continue;
    for (const symbol of file.symbols) {
      const name = normalize(symbol.name);
      if (!name) continue;
      let score = 0;
      if (query === name) score = 100;
      else if (name.length >= 4 && query.startsWith(`${name} `)) score = 95;
      else if (name.length >= 6 && query.includes(name)) score = 80;
      if (score > (best?.score ?? 0)) best = { ref: `${file.rel}#${symbol.name}`, score };
    }
  }
  return best && best.score >= 90 ? best.ref : null;
};

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export const scopeIds = (snapshot: ReturnType<typeof emptySnapshot>, rootObjectIds?: string[]) => {
  if (rootObjectIds?.length) {
    const scope = new Set<string>();
    const stack = [...rootObjectIds];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (scope.has(id)) continue;
      scope.add(id);
      const object = snapshot.doc.objects[id];
      if (object?.expansion) stack.push(...object.expansion.childIds);
      if (object?.parentId) scope.add(object.parentId);
    }
    return [...scope].filter(id => Boolean(snapshot.doc.objects[id]));
  }
  return snapshot.doc.order.filter(id => !id.startsWith("st3/"));
};

const saveFinding = (db: DatabaseSync, finding: AnalysisFinding) => {
  db.prepare(
    `INSERT OR REPLACE INTO analysis_findings
     (id,run_id,category,severity,confidence,title,detail,recommendation,evidence_json,block_ids_json,code_refs_json,status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    finding.id,
    finding.runId,
    finding.category,
    finding.severity,
    finding.confidence,
    finding.title,
    finding.detail,
    finding.recommendation,
    JSON.stringify(finding.evidence),
    JSON.stringify(finding.blockIds),
    JSON.stringify(finding.codeRefs),
    finding.status,
  );
};

const parseRun = (row: Record<string, unknown>): AnalysisRun => ({
  id: String(row.id),
  docId: String(row.doc_id),
  focusId: row.focus_id ? String(row.focus_id) : undefined,
  status: row.status as AnalysisRun["status"],
  scopeHash: String(row.scope_hash),
  codeHash: String(row.code_hash),
  stats: JSON.parse(String(row.stats_json ?? "{}")),
  createdAt: Number(row.created_at),
  finishedAt: row.finished_at ? Number(row.finished_at) : undefined,
});

const parseFinding = (row: Record<string, unknown>): AnalysisFinding => ({
  id: String(row.id),
  runId: String(row.run_id),
  category: row.category as AnalysisFinding["category"],
  severity: row.severity as AnalysisFinding["severity"],
  confidence: Number(row.confidence),
  title: String(row.title),
  detail: String(row.detail),
  recommendation: String(row.recommendation),
  evidence: JSON.parse(String(row.evidence_json ?? "[]")),
  blockIds: JSON.parse(String(row.block_ids_json ?? "[]")),
  codeRefs: JSON.parse(String(row.code_refs_json ?? "[]")),
  status: row.status as AnalysisFinding["status"],
});

export const runAnalysis = async (deps: {
  board: IBoardClient;
  db: DatabaseSync;
  codeRoots: string[];
  input: AnalysisInput;
}): Promise<AnalysisResult> => {
  const read = await deps.board.read(deps.input.docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const ids = scopeIds(snapshot, deps.input.rootObjectIds);
  const allFiles = scanCodeRoots(deps.codeRoots);
  const refs = new Set<string>();
  const resolvedRefs = new Map<string, string[]>();
  for (const id of ids) {
    const object = snapshot.doc.objects[id];
    const explicit = object?.provenance?.codeRefs ?? [];
    for (const ref of explicit) refs.add(ref.split("#")[0]!.trim());
    if (explicit.length === 0 && object?.text && process.env.ST3_ANALYSIS_AUTO_REFS === "on") {
      if (deps.input.rootObjectIds?.length) {
        const candidates = searchSymbols(deps.codeRoots, object.text, 2);
        const top = candidates[0];
        if (top && top.score >= 95 && candidates[1]?.score !== top.score) {
          resolvedRefs.set(id, [top.codeRef]);
          refs.add(top.codeRef);
        }
      } else {
        const ref = resolveFromFiles(object.text, allFiles);
        if (ref) {
          resolvedRefs.set(id, [ref]);
          refs.add(ref.split("#")[0]!);
        }
      }
    }
  }
  const files = deps.input.rootObjectIds?.length
    ? allFiles.filter(file => refs.has(file.rel) || refs.has(file.path))
    : allFiles;
  const codeHash = hash(`${deps.codeRoots.join("|")}:${files.map(file => `${file.rel}:${file.hash}`).join("|")}`);
  const scopeFingerprint = ids.map(id => {
    const object = snapshot.doc.objects[id];
    return `${id}:${object?.text ?? ""}:${(object?.provenance?.codeRefs ?? []).join(",")}:${object?.provenance?.state ?? ""}`;
  }).join("|");
  const scopeHash = hash(`v14:${scopeFingerprint}`);
  const cached = deps.db
    .prepare("SELECT * FROM analysis_runs WHERE doc_id=? AND scope_hash=? AND code_hash=? AND status='done' ORDER BY created_at DESC LIMIT 1")
    .get(deps.input.docId, scopeHash, codeHash) as Record<string, unknown> | undefined;
  if (cached) {
    const rows = deps.db.prepare("SELECT * FROM analysis_findings WHERE run_id=?").all(String(cached.id)) as Record<string, unknown>[];
    return { run: { ...parseRun(cached), stats: { ...JSON.parse(String(cached.stats_json ?? "{}")), cached: 1 } }, findings: rows.map(parseFinding) };
  }
  const runId = `analysis-${randomUUID()}`;
  const createdAt = Date.now();
  const run: AnalysisRun = {
    id: runId,
    docId: deps.input.docId,
    focusId: deps.input.focusId,
    rootObjectIds: deps.input.rootObjectIds,
    status: "running",
    scopeHash,
    codeHash,
    stats: { files: files.length, blocks: ids.length },
    createdAt,
  };
  deps.db.prepare(
    `INSERT INTO analysis_runs
     (id,doc_id,focus_id,root_ids_json,status,scope_hash,code_hash,stats_json,created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(runId, run.docId, run.focusId ?? null, JSON.stringify(run.rootObjectIds ?? []), "running", scopeHash, codeHash, JSON.stringify(run.stats), createdAt);
  try {
    const severityRank = { low: 0, medium: 1, high: 2, blocker: 3 } as const;
    const grouped = new Map<string, FindingDraft>();
    const deterministic = runRules(snapshot, ids, files);
    if (files.length === 0 && ids.length > 0) {
      deterministic.push({
        category: "coverage",
        severity: "low",
        confidence: 1,
        title: "No code refs resolved",
        detail: "Scope has blocks but no existing codeRefs; analysis cannot inspect code.",
        recommendation: "Attach provenance.codeRefs with board_set_code_refs.",
        blockIds: ids,
        evidence: ids.map(id => ({ kind: "block", objectId: id, text: snapshot.doc.objects[id]?.text ?? "" })),
        codeRefs: [],
      });
    }
    let semantic: FindingDraft[] = [];
    if (deps.input.useLlm !== false) {
      try {
        semantic = await llmFindings(snapshot, ids, files, resolvedRefs);
      } catch {
        semantic = [];
      }
    }
    const raw = [...deterministic, ...semantic];
    for (const draft of raw) {
      const key = `${draft.category}:${draft.title}:${draft.codeRefs.join(",")}`;
      const current = grouped.get(key);
      if (!current) {
        grouped.set(key, { ...draft, blockIds: [...draft.blockIds], evidence: [...draft.evidence], codeRefs: [...draft.codeRefs] });
        continue;
      }
      current.blockIds = [...new Set([...current.blockIds, ...draft.blockIds])];
      current.codeRefs = [...new Set([...current.codeRefs, ...draft.codeRefs])];
      current.evidence = [...current.evidence, ...draft.evidence];
      current.confidence = Math.max(current.confidence, draft.confidence);
      if (severityRank[draft.severity] > severityRank[current.severity]) current.severity = draft.severity;
    }
    const drafts: FindingDraft[] = [...grouped.values()];
    const findings = drafts.map(draft => ({
      ...draft,
      id: `finding-${hash(`${runId}:${draft.title}:${draft.blockIds.join(",")}`).slice(0, 16)}`,
      runId,
      status: "open" as const,
    }));
    for (const finding of findings) saveFinding(deps.db, finding);
    const finishedAt = Date.now();
    deps.db.prepare(
      "UPDATE analysis_runs SET status='done', finished_at=?, stats_json=? WHERE id=?",
    ).run(finishedAt, JSON.stringify({ ...run.stats, findings: findings.length }), runId);
    return {
      run: { ...run, status: "done", finishedAt, stats: { ...run.stats, findings: findings.length, semantic: semantic.length } },
      findings,
    };
  } catch (error) {
    deps.db.prepare(
      "UPDATE analysis_runs SET status='failed', error=?, finished_at=? WHERE id=?",
    ).run(String(error), Date.now(), runId);
    throw error;
  }
};

export const getAnalysis = (db: DatabaseSync, runId: string) => {
  const run = db.prepare("SELECT * FROM analysis_runs WHERE id=?").get(runId) as Record<string, unknown> | undefined;
  if (!run) return null;
  const findings = db
    .prepare("SELECT * FROM analysis_findings WHERE run_id=? ORDER BY severity, category")
    .all(runId) as Record<string, unknown>[];
  return { run, findings };
};

export const applyFindings = async (deps: {
  board: IBoardClient;
  db: DatabaseSync;
  docId: string;
  findings: AnalysisFinding[];
  mode?: "issues" | "proposals" | "both";
}) => {
  const mode = deps.mode ?? "issues";
  if (deps.findings.length === 0) return { rev: 0, applied: 0 };
  let applied = 0;
  const result = await deps.board.write(deps.docId, current => {
    const next = structuredClone(current ?? emptySnapshot());
    const maxY = Math.max(0, ...Object.keys(next.doc.objects).map(id => {
      const pos = next.positions[id];
      const size = next.doc.sizes[id];
      return pos && size ? pos.y + size.height : 0;
    }));
    let index = 0;
    for (const finding of deps.findings) {
      const issue = {
        id: `analysis-${finding.id}`,
        code: finding.category.toUpperCase(),
        severity: finding.severity === "blocker" || finding.severity === "high" ? "error" as const : "warning" as const,
        title: finding.title,
        detail: finding.detail,
        recommendation: finding.recommendation,
        status: "open" as const,
        updatedAt: Date.now(),
      };
      if (finding.blockIds.length > 0 && mode !== "proposals") {
        for (const blockId of finding.blockIds) {
          const object = next.doc.objects[blockId];
          if (!object) continue;
          object.issue = issue;
          if (issue.severity === "error") object.outline = "red";
          applied += 1;
        }
      } else if (finding.blockIds.length === 0 && mode !== "proposals") {
        const id = `st3/analysis/${finding.id}`;
        if (!next.doc.objects[id]) {
          next.doc.objects[id] = {
            id,
            kind: "rect",
            text: `[analysis] ${finding.title}`,
            color: issue.severity === "error" ? "shape-red-tint" : "shape-yellow-tint",
            issue,
            outline: issue.severity === "error" ? "red" : "amber",
          };
          next.doc.sizes[id] = { width: 300, height: 80 };
          next.positions[id] = { x: 0, y: maxY + 120 + index * 100 };
          next.doc.order.push(id);
          index += 1;
          applied += 1;
        }
      }
      if (mode !== "issues") {
        const id = `st3/proposal/${finding.id}`;
        if (!next.doc.objects[id]) {
          next.doc.objects[id] = {
            id,
            kind: "rect",
            text: `[proposal] ${finding.title}`,
            color: "shape-blue-tint",
            provenance: {
              state: "proposed",
              proposalId: `analysis-${finding.id}`,
              title: finding.title,
              note: `${finding.detail}\n${finding.recommendation}`,
              source: "agent",
              updatedAt: Date.now(),
              codeRefs: finding.codeRefs,
            },
          };
          next.doc.sizes[id] = { width: 320, height: 90 };
          next.positions[id] = { x: 360, y: maxY + 120 + index * 110 };
          next.doc.order.push(id);
          index += 1;
          applied += 1;
        }
      }
    }
    return next;
  });
  noteOwnWrite(deps.db, deps.docId, result.rev);
  return { rev: result.rev, applied };
};

export const diffAnalysis = (db: DatabaseSync, fromRun: string, toRun: string) => {
  const load = (runId: string) => {
    const result = getAnalysis(db, runId);
    if (!result) throw new Error(`analysis run not found: ${runId}`);
    return (result.findings as Record<string, unknown>[]).map(row => ({
      key: `${row.category}:${row.title}:${row.block_ids_json}:${row.code_refs_json}`,
      title: String(row.title),
      severity: String(row.severity),
    }));
  };
  const before = load(fromRun);
  const after = load(toRun);
  const beforeKeys = new Set(before.map(item => item.key));
  const afterKeys = new Set(after.map(item => item.key));
  return {
    added: after.filter(item => !beforeKeys.has(item.key)),
    removed: before.filter(item => !afterKeys.has(item.key)),
    persisting: after.filter(item => beforeKeys.has(item.key)),
  };
};

export const applyAutoRefs = async (deps: {
  board: IBoardClient;
  codeRoots: string[];
  docId: string;
  rootObjectIds?: string[];
}): Promise<{ rev: number; updated: string[]; scanned: number; skipped: Array<{ id: string; reason: string }> }> => {
  const read = await deps.board.read(deps.docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const ids = scopeIds(snapshot, deps.rootObjectIds);
  const updated: string[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];
  const result = await deps.board.write(deps.docId, current => {
    const next = structuredClone(current ?? snapshot);
    for (const id of ids) {
      const object = next.doc.objects[id];
      if (!object?.text) { skipped.push({ id, reason: "no text" }); continue; }
      if ((object.provenance?.codeRefs ?? []).length > 0) { skipped.push({ id, reason: "already has codeRefs" }); continue; }
      const textRefs = [...object.text.matchAll(/(?:^|\n)\s*(?:codeRefs|CODE)\s*:\s*([^\n]+)/gi)]
        .flatMap(match => match[1]!.split(/[,\s]+/))
        .filter(ref => deps.codeRoots.some(root => existsSync(resolve(root, ref.split("#")[0]!))))
        .slice(0, 12);
      let refs = textRefs;
      if (refs.length === 0) {
        const candidates = searchSymbols(deps.codeRoots, object.text, 2);
        const top = candidates[0];
        const runnerUp = candidates[1];
        if (!top || top.score < 95) { skipped.push({ id, reason: "no exact/prefix symbol" }); continue; }
        if (runnerUp && runnerUp.score === top.score) { skipped.push({ id, reason: "ambiguous symbol candidates" }); continue; }
        refs = [top.codeRef];
      }
      object.provenance = {
        ...(object.provenance ?? { state: "proposed", source: "user" }),
        codeRefs: refs,
        updatedAt: Date.now(),
      };
      updated.push(id);
    }
    return next;
  });
  return { rev: result.rev, updated, scanned: ids.length, skipped };
};
