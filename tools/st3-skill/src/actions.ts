/* oxlint-disable max-lines-per-function */
/* oxlint-disable complexity */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { IBoardClient } from "./board/client";
import { setIssueStatus } from "./board/issues";
import { emptySnapshot } from "./board/snapshot";
import { createHash } from "node:crypto";
import { resolve, relative } from "node:path";
import { addExpansionChildren, applyExpansion, completeExpansion, failExpansion, setExpansionCollapsedV2, startDraftExpansion } from "./expand/apply";
import { indexFile, searchSymbols } from "./expand/code-index";
import { applyAutoRefs, applyFindings, diffAnalysis, getAnalysis, runAnalysis } from "./analysis/run";
import { approveRule, dismissRule, getRule, listRuleRuns, listRuleTests, listAllRules, listRules, listTestIndex, reopenRule, suiteCoverage, upsertRule } from "./analysis/rule-store";
import { compareRules } from "./analysis/rule-compare";
import { readLineCoverage, ruleLineCoverage } from "./analysis/line-coverage";
import { listTabs, tabContext, clusterTabs, reconcileTabs } from "./board/tabs";
import { createWorkflowTab, resolveWorkflowIntent, workflowContext } from "./board/workflows";
import { splitSections } from "./board/sections";
import { getActiveTab, getActiveTabState, setActiveTab } from "./board/tab-state";
import { getPresentSession, startPresentSession, stopPresentSession, updatePresentSession, verifyPresenterToken } from "./present";
import { getActiveBoard, identityMismatch, setActiveBoard } from "./agent/identity";
import { getAgentAction, listAgentActions, recordAgentAction, undoAgentAction } from "./agent/actions";
import { listApprovals, resolveApproval } from "./approvals";
import { extractRules, extractRulesDiagnostics } from "./analysis/rules-extract";
import { extractLlmRules } from "./analysis/llm-rules";
import { applyTestProposal, generateTestProposal, getTestProposal } from "./analysis/rule-proposals";
import { linkRulesToTests, markRuleStale, runRule } from "./analysis/rule-engine";
import { refreshTestIndex } from "./analysis/test-index";
import { findTemplateForRequest, getTemplate, listTemplates } from "./templates/catalog";
import { instantiateTemplate, previewTemplate } from "./templates/instantiate";

import { runSync } from "./sync";
import { noteOwnWrite, recordSyncRun, setSyncSetting } from "./db";
import { createJob } from "./jobs";
import type { DatabaseSync } from "node:sqlite";
import type {
  IBoardIssue,
  IBoardSnapshot,
  IIssueStatus,
  IProvenanceState,
} from "./protocol/types";
import type { ILogger } from "./logger";

const LIMIT = 32_000;

const readBody = async (request: IncomingMessage) => {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > LIMIT) throw new Error("body too large");
  }
  return body;
};

const cors = (request: IncomingMessage, response: ServerResponse) => {
  const origin = request.headers.origin;
  if (!origin) return;
  try {
    const host = new URL(origin).hostname;
    if (host !== "localhost" && host !== "127.0.0.1") return;
    response.setHeader("access-control-allow-origin", origin);
    response.setHeader("access-control-allow-methods", "POST, OPTIONS");
    response.setHeader("access-control-allow-headers", "content-type");
  } catch {
    // ignore malformed origins
  }
};

const json = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
};

const issueMessage = (
  issue: IBoardIssue,
  action: "fix" | "plan" | "prompt",
  prompt: string,
) => {
  const context = [
    `[St3 issue] ${issue.code}: ${issue.title}`,
    `Где/как: ${issue.detail}`,
    `Рекомендация: ${issue.recommendation}`,
  ].join("\n");
  if (action === "plan") {
    return `${context}\n\nПодготовь план исправления, не меняй код. Ответь планом в чате T3.`;
  }
  if (action === "prompt") {
    return `${context}\n\nЗадача пользователя:\n${prompt}`;
  }
  return `${context}\n\nИсправь это в проекте. После проверки вызови board_issue_status с этим issueId и status "resolved".`;
};

const actionToStatus = (action: string): IIssueStatus | null => {
  if (action === "dismiss") return "dismissed";
  if (action === "resolve") return "resolved";
  return null;
};

class ActionError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type IActionInput = {
  docId: string;
  issueId: string;
  action: string;
  prompt: string;
};

const textField = (body: Record<string, unknown>, key: string) => {
  const value = body[key];
  return typeof value === "string" ? value.trim() : "";
};

const parseAction = (body: Record<string, unknown>): IActionInput => {
  const docId = textField(body, "docId");
  const issueId = textField(body, "issueId");
  const action = textField(body, "action");
  const prompt = textField(body, "prompt");
  if (!docId || !issueId || !action) {
    throw new ActionError(400, "docId, issueId, action required");
  }
  if (action === "prompt" && (!prompt || prompt.length > 4_000)) {
    throw new ActionError(400, "prompt must be 1..4000 chars");
  }
  return { docId, issueId, action, prompt };
};

export type IActionDeps = {
  board: IBoardClient;
  send: (
    docId: string,
    text: string,
    mode?: "queue" | "steer",
  ) => Promise<unknown>;
  log: ILogger;
  tenantId?: string;
  allowedDocs?: string[];
  onEvent?: (event: { type: string; docId: string; tabId?: string | null; version?: number; eventId?: string; [key: string]: unknown }) => void;
  db?: DatabaseSync;
  codeRoots?: string[];
};

const isSendAction = (action: string) =>
  action === "fix" || action === "plan" || action === "prompt";

const sendAction = async (
  deps: IActionDeps,
  input: IActionInput,
  issue: IBoardIssue,
) => {
  await deps.send(
    input.docId,
    issueMessage(
      issue,
      input.action as "fix" | "plan" | "prompt",
      input.prompt,
    ),
  );
  const status = input.action === "plan" ? "planned" : "fixing";
  await setIssueStatus(deps.board, input.docId, input.issueId, status);
  return status;
};

const findIssue = (snapshot: IBoardSnapshot, issueId: string) =>
  Object.values(snapshot.doc.objects).find(item => item.issue?.id === issueId);

const executeAction = async (
  deps: IActionDeps,
  input: IActionInput,
): Promise<IIssueStatus> => {
  const read = await deps.board.read(input.docId);
  if (!read.snapshot) throw new ActionError(404, "snapshot unavailable");
  const object = findIssue(read.snapshot, input.issueId);
  if (!object?.issue) throw new ActionError(404, "issue not found");
  if (isSendAction(input.action)) {
    return sendAction(deps, input, object.issue);
  }
  const status = actionToStatus(input.action);
  if (!status) throw new ActionError(400, `unknown action: ${input.action}`);
  await setIssueStatus(deps.board, input.docId, input.issueId, status);
  return status;
};

const proposalMessage = (proposalId: string, note: string) =>
  [
    `[St3 proposal] ${proposalId}`,
    note ? `Описание: ${note}` : "",
    'Реализуй эту гипотезу в коде. После проверки вызови board_proposal_status со status "implemented".',
  ]
    .filter(Boolean)
    .join("\n");

const setProposalState = async (
  deps: IActionDeps,
  docId: string,
  proposalId: string,
  status: IProvenanceState,
) => {
  const result = await deps.board.write(docId, current => {
    const next = structuredClone(current ?? emptySnapshot());
    let count = 0;
    for (const object of Object.values(next.doc.objects)) {
      if (object.provenance?.proposalId !== proposalId) continue;
      object.provenance = {
        ...object.provenance,
        state: status,
        updatedAt: Date.now(),
      };
      count += 1;
    }
    for (const connector of next.doc.connectors) {
      if (connector.provenance?.proposalId !== proposalId) continue;
      connector.provenance = {
        ...connector.provenance,
        state: status,
        updatedAt: Date.now(),
      };
      count += 1;
    }
    if (count === 0) throw new ActionError(404, "proposal not found");
    return next;
  });
  if (deps.db) noteOwnWrite(deps.db, docId, result.rev);
};

const startProposal = async (
  deps: IActionDeps,
  docId: string,
  proposalId: string,
) => {
  let current: string | null = null;
  const result = await deps.board.write(docId, currentSnapshot => {
    const next = structuredClone(currentSnapshot ?? emptySnapshot());
    const ids = next.doc.order.filter(
      id => next.doc.objects[id]?.provenance?.proposalId === proposalId,
    );
    for (const id of ids) {
      const object = next.doc.objects[id]!;
      if (object.provenance?.state === "implemented") continue;
      if (object.provenance?.state === "implementing") {
        object.provenance = { ...object.provenance, state: "proposed" };
      }
    }
    const target = ids.find(
      id =>
        next.doc.objects[id]?.provenance?.state !== "implemented" &&
        next.doc.objects[id]?.kind !== "ellipse",
    );
    if (target) {
      current = target;
      const object = next.doc.objects[target]!;
      object.provenance = {
        ...object.provenance,
        state: "implementing",
        updatedAt: Date.now(),
      };
    }
    return next;
  });
  if (deps.db) noteOwnWrite(deps.db, docId, result.rev);
  return current;
};

const handleProposal = async (
  deps: IActionDeps,
  body: Record<string, unknown>,
) => {
  const docId = textField(body, "docId");
  const proposalId = textField(body, "proposalId");
  const action = textField(body, "action");
  if (!docId || !proposalId || !action) {
    throw new ActionError(400, "docId, proposalId, action required");
  }
  const status: IProvenanceState | null =
    action === "approve"
      ? "approved"
      : action === "reject"
        ? "rejected"
        : action === "implement"
          ? "implementing"
          : null;
  if (!status) throw new ActionError(400, `unknown proposal action: ${action}`);
  if (action === "implement") {
    const read = await deps.board.read(docId);
    const object = Object.values(read.snapshot?.doc.objects ?? {}).find(
      item => item.provenance?.proposalId === proposalId,
    );
    const current = await startProposal(deps, docId, proposalId);
    await deps.send(
      docId,
      `${proposalMessage(proposalId, object?.provenance?.note ?? "")}\nТекущий блок: ${current ?? "весь scope"}.`,
      "steer",
    );
    return "implementing";
  }
  await setProposalState(deps, docId, proposalId, status);
  return status;
};

const safeCodePath = (roots: string[], ref: string) => {
  if (!ref || ref.includes("\0")) throw new ActionError(400, "invalid codeRef");
  for (const root of roots) {
    const base = resolve(root);
    const full = resolve(base, ref);
    const rel = relative(base, full);
    if (rel.startsWith("..") || rel.includes("..")) continue;
    return full;
  }
  throw new ActionError(403, `codeRef outside code roots: ${ref}`);
};


const codeSearchCache = new Map<string, { at: number; candidates: ReturnType<typeof searchSymbols> }>();

const resolveCodeCandidates = (roots: string[], query: string) => {
  const key = `${roots.join("|")}::${query}`;
  const cached = codeSearchCache.get(key);
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.candidates;
  const candidates = searchSymbols(roots, query);
  codeSearchCache.set(key, { at: Date.now(), candidates });
  if (codeSearchCache.size > 100) {
    const oldest = [...codeSearchCache.entries()].toSorted((a, b) => a[1].at - b[1].at)[0];
    if (oldest) codeSearchCache.delete(oldest[0]);
  }
  return candidates;
};

const expandFromCode = async (
  deps: IActionDeps,
  docId: string,
  parentId: string,
  codeRefOverride?: string,
) => {
  if (!deps.codeRoots?.length) throw new ActionError(400, "codeRoots not configured");
  const read = await deps.board.read(docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const parent = snapshot.doc.objects[parentId];
  if (!parent) throw new ActionError(404, "parent block not found");
  const refs = codeRefOverride ? [codeRefOverride] : (parent.provenance?.codeRefs ?? []);
  if (refs.length === 0) throw new ActionError(400, "codeRefs missing");
  const indexed = refs.map(ref => indexFile(safeCodePath(deps.codeRoots!, ref)));
  const codeHash = createHash("sha256")
    .update(indexed.map(item => item.hash).join("|"))
    .digest("hex");
  const symbols = indexed.flatMap(item => item.symbols.filter(symbol => symbol.kind !== "class"));
  if (symbols.length === 0) throw new ActionError(400, "no symbols in codeRefs");
  const children = symbols.slice(0, 64).map(symbol => ({
    id: `${parentId}/c-${createHash("sha1").update(symbol.id).digest("hex").slice(0, 8)}`,
    text: `${symbol.name}()`,
    kind: "rect" as const,
    color: "shape-gray-tint",
  }));
  let record: unknown;
  let rev = 0;
  await deps.board.write(docId, current => {
    const applied = applyExpansion(
      current ?? snapshot,
      {
        parentId,
        level: 2,
        codeHash,
        generatorVersion: 1,
        children: children.map(child => ({ id: child.id })),
      },
      children,
    );
    record = applied.record;
    return applied.snapshot;
  }).then(result => { rev = result.rev; });
  if (deps.db) (await import("./db")).noteOwnWrite(deps.db, docId, rev);
  return { rev, parentId, record, children };
};

const assertActiveBoardMatch = (deps: IActionDeps, docId: string) => {
  const active = deps.db ? getActiveBoard(deps.db) : null;
  const mismatch = identityMismatch(docId, active);
  if (mismatch) throw new ActionError(409, mismatch);
};

export const createActionHandler = (deps: IActionDeps) => {
  return async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? "/", "http://st3.local");
    if (
      url.pathname !== "/st3/actions" &&
      url.pathname !== "/st3/proposals" &&
      url.pathname !== "/st3/sync" &&
      url.pathname !== "/st3/sync/settings" &&
      url.pathname !== "/st3/implement" &&
      url.pathname !== "/st3/focus" &&
      url.pathname !== "/st3/jobs" &&
      url.pathname !== "/st3/jobs/cancel" &&
      url.pathname !== "/st3/jobs/active" &&
      url.pathname !== "/st3/expansions/status" &&
 url.pathname !== "/st3/tabs" &&
 url.pathname !== "/st3/tabs/auto-split" &&
 url.pathname !== "/st3/tab-context" &&
 url.pathname !== "/st3/active-tab" &&
      url.pathname !== "/st3/events/publish" &&
      url.pathname !== "/st3/workflows" &&
      url.pathname !== "/st3/workflows/open" &&
      url.pathname !== "/st3/workflows/create" &&
      url.pathname !== "/st3/expand" &&
      url.pathname !== "/st3/collapse" &&
      url.pathname !== "/st3/code-map" &&
      url.pathname !== "/st3/refresh" &&
      url.pathname !== "/st3/expansions/children" &&
      url.pathname !== "/st3/expansions/complete" &&
      url.pathname !== "/st3/expansions/fail" &&
      url.pathname !== "/st3/code-resolve" &&
      url.pathname !== "/st3/active-board" &&
      url.pathname !== "/st3/actions" &&
      url.pathname !== "/st3/action-undo" &&
      !url.pathname.startsWith("/st3/actions/") &&
      url.pathname !== "/st3/approvals" &&
      url.pathname !== "/st3/approvals/resolve" &&
      url.pathname !== "/st3/present" &&
 url.pathname !== "/st3/present/start" &&
 url.pathname !== "/st3/present/stop" &&
 url.pathname !== "/st3/present/viewport" &&
 url.pathname !== "/st3/present/spotlight" &&
 url.pathname !== "/st3/present/follow" &&
 url.pathname !== "/st3/templates" &&
      !url.pathname.startsWith("/st3/templates/") &&
      !url.pathname.startsWith("/st3/analysis") &&
      !url.pathname.startsWith("/st3/rules") &&
      !url.pathname.startsWith("/st3/tests")
    )
      return false;
    cors(request, response);
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/rules") {
      if (!deps.db) { json(response, 400, { error: "BRIDGE_DB required" }); return true; }
      const docId = url.searchParams.get("docId") ?? "";
      if (!docId) { json(response, 400, { error: "docId required" }); return true; }
      const activeTab = url.searchParams.get("tabId") === "all" ? null : getActiveTab(deps.db, docId);
      let scoped = listRules(deps.db, docId);
      if (activeTab) {
        const read = await deps.board.read(docId);
        const allowed = new Set(tabContext(read.snapshot ?? emptySnapshot(), activeTab).objects.map(object => object.id));
        scoped = scoped.filter(rule => rule.blockIds.some(id => allowed.has(id)));
      }
      const rules = scoped.map(rule => {
        const current = deps.codeRoots?.[0] ? markRuleStale(deps.db!, rule, deps.codeRoots[0]) : rule;
        return { ...current, lineCoverage: deps.codeRoots?.[0] ? ruleLineCoverage(deps.codeRoots[0], current.codeRefs) : undefined };
      });
      linkRulesToTests(deps.db, rules);
      json(response, 200, { rules, tabId: activeTab });
      return true;
    }
    if (request.method === "GET" && url.pathname.startsWith("/st3/rules/proposals/")) {
      if (!deps.db) { json(response, 400, { error: "BRIDGE_DB required" }); return true; }
      const id = url.pathname.split("/").pop() ?? "";
      const proposal = getTestProposal(deps.db, id);
      if (!proposal) { json(response, 404, { error: "proposal not found" }); return true; }
      json(response, 200, proposal);
      return true;
    }
    if (request.method === "GET" && url.pathname.startsWith("/st3/rules/")) {
      if (!deps.db) { json(response, 400, { error: "BRIDGE_DB required" }); return true; }
      const id = url.pathname.split("/").pop() ?? "";
      const rule = getRule(deps.db, id);
      if (!rule) { json(response, 404, { error: "rule not found" }); return true; }
      json(response, 200, { rule, tests: listRuleTests(deps.db, id), runs: listRuleRuns(deps.db, id) });
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/tests") {
      if (!deps.db) { json(response, 400, { error: "BRIDGE_DB required" }); return true; }
      json(response, 200, { tests: listTestIndex(deps.db) });
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/tests/coverage") {
      if (!deps.db) { json(response, 400, { error: "BRIDGE_DB required" }); return true; }
      const docId = url.searchParams.get("docId") ?? "";
      if (!docId) { json(response, 400, { error: "docId required" }); return true; }
      const coverage = suiteCoverage(deps.db, docId);
      json(response, 200, { ...coverage, lines: deps.codeRoots?.[0] ? readLineCoverage(deps.codeRoots[0]) : { file: null, files: [] } });
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/workflows") {
      const docId = url.searchParams.get("docId") ?? "";
      if (!docId) { json(response, 400, { error: "docId required" }); return true; }
      const read = await deps.board.read(docId);
      const snapshot = read.snapshot ?? emptySnapshot();
      const tabs = snapshot.doc.tabs ?? [];
      json(response, 200, { workflows: tabs.filter(tab => tab.kind === "workflow" || tab.kind === "diagram").map(tab => ({ ...tab, context: workflowContext(snapshot, tab.id).stats })) });
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/tabs") {
      const docId = url.searchParams.get("docId") ?? "";
      if (!docId) { json(response, 400, { error: "docId required" }); return true; }
      const read = await deps.board.read(docId);
      const snapshot = read.snapshot ?? emptySnapshot();
      const reconciled = reconcileTabs(snapshot);
      json(response, 200, { tabs: snapshot.doc.tabs?.length ? reconciled.tabs : listTabs(snapshot), diagnostics: reconciled.diagnostics });
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/tab-context") {
      const docId = url.searchParams.get("docId") ?? "";
      if (!docId) { json(response, 400, { error: "docId required" }); return true; }
      const read = await deps.board.read(docId);
      const requested = url.searchParams.get("tabId");
      const snapshot = read.snapshot ?? emptySnapshot();
      const reconciled = reconcileTabs(snapshot);
      const definitions = snapshot.doc.tabs?.length ? reconciled.tabs : listTabs(snapshot);
      let active = requested === "all" ? null : requested || (deps.db ? getActiveTab(deps.db, docId) : null);
      if (requested && requested !== "all" && !definitions.some(tab => tab.id === requested)) {
        json(response, 404, { error: "requested_tab_not_found", tabId: requested });
        return true;
      }
      if (active && !definitions.some(tab => tab.id === active)) {
        active = null;
        if (deps.db) setActiveTab(deps.db, docId, null);
      }
      json(response, 200, tabContext(snapshot, active, definitions));
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/present") {
 const docId = url.searchParams.get("docId") ?? "";
 if (!docId || !deps.db) { json(response, 400, { error: "docId and db required" }); return true; }
 json(response, 200, { session: getPresentSession(deps.db, docId) });
 return true;
 }
 if (request.method === "GET" && url.pathname === "/st3/templates") {
      json(response, 200, { templates: listTemplates({ query: url.searchParams.get("query") ?? undefined, category: url.searchParams.get("category") ?? undefined, tag: url.searchParams.get("tag") ?? undefined, root: process.cwd() }) });
      return true;
    }
    if (request.method === "GET" && url.pathname.startsWith("/st3/templates/")) {
      const template = getTemplate(url.pathname.slice("/st3/templates/".length), process.cwd());
      if (!template) { json(response, 404, { error: "template_not_found" }); return true; }
      json(response, 200, { template });
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/active-board") {
      if (!deps.db) { json(response, 400, { error: "BRIDGE_DB required" }); return true; }
      json(response, 200, { activeBoard: getActiveBoard(deps.db) });
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/approvals") {
      if (!deps.db) { json(response, 400, { error: "BRIDGE_DB required" }); return true; }
      const docId = url.searchParams.get("docId") ?? "";
      if (!docId) { json(response, 400, { error: "docId required" }); return true; }
      json(response, 200, { approvals: listApprovals(deps.db, docId, Number(url.searchParams.get("limit") ?? 50)) });
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/actions") {
      if (!deps.db) { json(response, 400, { error: "BRIDGE_DB required" }); return true; }
      const docId = url.searchParams.get("docId") ?? "";
      if (!docId) { json(response, 400, { error: "docId required" }); return true; }
      json(response, 200, { actions: listAgentActions(deps.db, docId, Number(url.searchParams.get("limit") ?? 50)) });
      return true;
    }
    if (request.method === "GET" && url.pathname.startsWith("/st3/actions/")) {
      if (!deps.db) { json(response, 400, { error: "BRIDGE_DB required" }); return true; }
      const action = getAgentAction(deps.db, url.pathname.slice("/st3/actions/".length));
      if (!action) { json(response, 404, { error: "action_not_found" }); return true; }
      json(response, 200, { action });
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/active-tab") {
      const docId = url.searchParams.get("docId") ?? "";
      if (!deps.db || !docId) { json(response, 400, { error: "db and docId required" }); return true; }
      json(response, 200, getActiveTabState(deps.db, docId));
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/analysis/diff") {
      if (!deps.db) {
        json(response, 400, { error: "BRIDGE_DB required" });
        return true;
      }
      const fromRun = url.searchParams.get("fromRun") ?? "";
      const toRun = url.searchParams.get("toRun") ?? "";
      if (!fromRun || !toRun) {
        json(response, 400, { error: "fromRun and toRun required" });
        return true;
      }
      json(response, 200, diffAnalysis(deps.db, fromRun, toRun));
      return true;
    }
    if (request.method === "GET" && url.pathname.startsWith("/st3/analysis/")) {
      if (!deps.db) {
        json(response, 400, { error: "BRIDGE_DB required" });
        return true;
      }
      const runId = url.pathname.split("/").pop() ?? "";
      const result = getAnalysis(deps.db, runId);
      if (!result) {
        json(response, 404, { error: "analysis run not found" });
        return true;
      }
      json(response, 200, result);
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/expansions/status") {
      const docId = url.searchParams.get("docId") ?? "";
      const parentId = url.searchParams.get("parentId") ?? "";
      if (!docId || !parentId) {
        json(response, 400, { error: "docId and parentId required" });
        return true;
      }
      if (deps.allowedDocs?.length && !deps.allowedDocs.includes(docId)) {
        json(response, 403, { error: "docId is not allowed for this tenant" });
        return true;
      }
      const read = await deps.board.read(docId);
      const expansion = read.snapshot?.doc.objects[parentId]?.expansion ?? null;
      json(response, 200, {
        parentId,
        expansion,
        status: expansion?.status ?? "missing",
        childCount: expansion?.childIds.length ?? 0,
      });
      return true;
    }
    if (request.method === "GET" && url.pathname === "/st3/jobs/active") {
      const docId = url.searchParams.get("docId") ?? "";
      if (deps.allowedDocs?.length && docId && !deps.allowedDocs.includes(docId)) {
        json(response, 403, { error: "docId is not allowed for this tenant" });
        return true;
      }
      if (!deps.db || !docId) {
        json(response, 400, { error: "docId required" });
        return true;
      }
      const row = deps.db.prepare("SELECT id,proposal_id,status,current_block_id,created_at,updated_at FROM jobs WHERE doc_id=? AND status IN ('queued','starting','running') ORDER BY created_at DESC LIMIT 1").get(docId);
      json(response, 200, { job: row ?? null });
      return true;
    }
    if (request.method !== "POST") {
      json(response, 405, { error: "POST required" });
      return true;
    }
    try {
      const rawBody = await readBody(request);
      const body = JSON.parse(rawBody.trim() ? rawBody : "{}") as Record<
        string,
        unknown
      >;
      const requestedDoc = typeof body.docId === "string" ? body.docId : undefined;
      if (
        deps.allowedDocs?.length &&
        requestedDoc &&
        !deps.allowedDocs.includes(requestedDoc)
      ) {
        throw new ActionError(403, `docId is not allowed for this tenant: ${requestedDoc}`);
      }
      if (url.pathname === "/st3/jobs") {
        const docId = textField(body, "docId");
        const proposalId = textField(body, "proposalId") || undefined;
        if (!docId || !deps.db) throw new ActionError(400, "docId and db required");
        const result = await createJob(
          { board: deps.board, db: deps.db, log: deps.log, send: deps.send },
          docId,
          proposalId,
        );
        json(response, 200, { ok: true, ...result });
      } else if (url.pathname === "/st3/jobs/cancel") {
        const jobId = textField(body, "jobId");
        if (!jobId || !deps.db) throw new ActionError(400, "jobId and db required");
        const row = deps.db.prepare("SELECT doc_id,current_block_id FROM jobs WHERE id=?").get(jobId) as {doc_id:string;current_block_id?:string}|undefined;
        if (!row) throw new ActionError(404, "job not found");
        if (deps.allowedDocs?.length && !deps.allowedDocs.includes(row.doc_id)) {
          throw new ActionError(403, "job belongs to another tenant");
        }
        deps.db.prepare("UPDATE jobs SET status='cancelled',updated_at=? WHERE id=?").run(Date.now(), jobId);
        if (row.current_block_id) {
          await deps.board.write(row.doc_id, current => {
            const next = structuredClone(current ?? emptySnapshot());
            const object = next.doc.objects[row.current_block_id!];
            if (object?.provenance) object.provenance = { ...object.provenance, state: "proposed", updatedAt: Date.now() };
            return next;
          });
        }
        json(response, 200, { ok: true, jobId, status: "cancelled" });
      } else if (url.pathname === "/st3/expand") {
        const docId = textField(body, "docId");
        const parentId = textField(body, "parentId");
        if (!docId || !parentId) throw new ActionError(400, "docId and parentId required");
        const level = Number(body.level ?? 2);
        const mode = body.mode === "code" || body.mode === "data" || body.mode === "custom" ? body.mode : "logical";
        if (mode === "data" && body.modeInput == null) throw new ActionError(400, "data mode requires modeInput schema or example");
        if (mode === "custom" && typeof body.modeInput !== "string") throw new ActionError(400, "custom mode requires a parameter string");
        if (level === 1) {
          let expansionId = "";
          let anchor: { x: number; y: number } | undefined;
          let status = "draft";
          const result = await deps.board.write(docId, current => {
            const base = current ?? emptySnapshot();
            const existing = base.doc.objects[parentId]?.expansion;
            const draft = startDraftExpansion(base, parentId, existing?.mode ?? mode, existing?.modeInput ?? body.modeInput);
            expansionId = draft.expansion.id;
            anchor = draft.expansion.anchor;
            status = draft.expansion.status;
            return draft.expansion.collapsed
              ? setExpansionCollapsedV2(draft.snapshot, parentId, false)
              : draft.snapshot;
          });
          if (deps.db) (await import("./db")).noteOwnWrite(deps.db, docId, result.rev);
          if (status === "draft") {
            await deps.send(
              docId,
              `[St3 expand] Разложи блок ${parentId} (mode: ${mode}). Расширение ${expansionId} уже создано, не создавай новое. Параметр: ${JSON.stringify(body.modeInput ?? null)}. Вызови board_expand_block {docId, parentId:"${parentId}", level:1, children}. Работай только с этим блоком.`,
              "steer",
            );
          }
          json(response, 200, { ok: true, queued: status === "draft", reused: status !== "draft", parentId, level: 1, expansionId, anchor, status });
        } else {
          const read = await deps.board.read(docId);
          const parent = read.snapshot?.doc.objects[parentId];
          const explicit = textField(body, "codeRef");
          let codeRef = explicit || undefined;
          if (!codeRef) {
            const refs = parent?.provenance?.codeRefs ?? [];
            if (refs.length === 0) {
              if (!deps.codeRoots?.length) throw new ActionError(400, "codeRoots not configured");
              const candidates = resolveCodeCandidates(deps.codeRoots, parent?.text ?? "");
              if (candidates.length === 0) throw new ActionError(400, "код для этого блока не найден");
              if (candidates.length > 1) {
                json(response, 409, { error: "ambiguous_code_refs", candidates });
                return true;
              }
              codeRef = candidates[0]!.codeRef;
            }
          }
          json(response, 200, { ok: true, ...(await expandFromCode(deps, docId, parentId, codeRef)) });
        }
      } else if (url.pathname === "/st3/collapse") {
        const docId = textField(body, "docId");
        const parentId = textField(body, "parentId");
        const collapsed = body.collapsed !== false;
        if (!docId || !parentId) throw new ActionError(400, "docId and parentId required");
        const result = await deps.board.write(docId, current =>
          setExpansionCollapsedV2(current ?? emptySnapshot(), parentId, collapsed),
        );
        if (deps.db) (await import("./db")).noteOwnWrite(deps.db, docId, result.rev);
        json(response, 200, { ok: true, rev: result.rev, parentId, collapsed });
      } else if (url.pathname === "/st3/refresh") {
        const docId = textField(body, "docId");
        const parentId = textField(body, "parentId");
        if (!docId || !parentId || !deps.codeRoots?.length) throw new ActionError(400, "docId, parentId, codeRoots required");
        const read = await deps.board.read(docId);
        const snapshot = read.snapshot ?? emptySnapshot();
        const parent = snapshot.doc.objects[parentId];
        if (!parent) throw new ActionError(404, "parent block not found");
        const refs = parent.provenance?.codeRefs ?? [];
        const indexed = refs.map(ref => indexFile(safeCodePath(deps.codeRoots!, ref)));
        const codeHash = createHash("sha256").update(indexed.map(item => item.hash).join("|")).digest("hex");
        const symbols = indexed.flatMap(item => item.symbols.filter(symbol => symbol.kind !== "class"));
        const expected = new Map(
          symbols.slice(0, 64).map(symbol => [
            `${parentId}/c-${createHash("sha1").update(symbol.id).digest("hex").slice(0, 8)}`,
            `${symbol.name}()`,
          ]),
        );
        const nextIds = [...expected.keys()];
        const currentIds = parent.expansion?.childIds ?? [];
        const added = nextIds.filter(id => !currentIds.includes(id));
        const removed = currentIds.filter(id => !nextIds.includes(id));
        const changed = currentIds.filter(id => {
          const object = snapshot.doc.objects[id];
          return Boolean(object && expected.has(id) && object.text !== expected.get(id));
        });
        const stale = Boolean(parent.expansion && parent.expansion.codeHash !== codeHash) || changed.length > 0;
        json(response, 200, { ok: true, stale, added, removed, changed, codeHash, children: nextIds });
      } else if (url.pathname === "/st3/code-map") {
        const docId = textField(body, "docId");
        const parentId = textField(body, "parentId");
        if (!docId || !parentId || !deps.codeRoots) throw new ActionError(400, "docId, parentId, codeRoots required");
        const read = await deps.board.read(docId);
        const parent = (read.snapshot ?? emptySnapshot()).doc.objects[parentId];
        if (!parent) throw new ActionError(404, "parent block not found");
        const refs = parent.provenance?.codeRefs ?? [];
        const files = refs.map(ref => indexFile(safeCodePath(deps.codeRoots!, ref)));
        json(response, 200, { ok: true, files });
      } else if (url.pathname === "/st3/code-resolve") {
        const docId = textField(body, "docId");
        const parentId = textField(body, "parentId");
        if (!docId || !parentId || !deps.codeRoots?.length) throw new ActionError(400, "docId, parentId, codeRoots required");
        const read = await deps.board.read(docId);
        const parent = read.snapshot?.doc.objects[parentId];
        if (!parent) throw new ActionError(404, "block not found");
        const query = textField(body, "query") || parent.text;
        const candidates = resolveCodeCandidates(deps.codeRoots, query);
        json(response, 200, { ok: true, query, candidates });
      } else if (url.pathname === "/st3/tests/refresh") {
        if (!deps.db || !deps.codeRoots?.length) throw new ActionError(400, "db and codeRoots required");
        const tests = refreshTestIndex(deps.db, deps.codeRoots);
        const linked = linkRulesToTests(deps.db, listAllRules(deps.db));
        json(response, 200, { ok: true, tests: tests.length, linked });
      } else if (url.pathname === "/st3/templates/preview") {
        const templateId = textField(body, "templateId");
        if (!templateId) throw new ActionError(400, "templateId required");
        const template = getTemplate(templateId, process.cwd());
        if (!template) throw new ActionError(404, "template_not_found");
        const variables = body.variables && typeof body.variables === "object" && !Array.isArray(body.variables) ? body.variables as Record<string, unknown> : {};
        json(response, 200, previewTemplate(template, variables));
      } else if (url.pathname === "/st3/templates/instantiate") {
        const docId = textField(body, "docId");
        const templateId = textField(body, "templateId");
        if (!docId || !templateId) throw new ActionError(400, "docId and templateId required");
        assertActiveBoardMatch(deps, docId);
        const template = getTemplate(templateId, process.cwd());
        if (!template) throw new ActionError(404, "template_not_found");
        const read = await deps.board.read(docId);
        const snapshot = read.snapshot ?? emptySnapshot();
        const variables = body.variables && typeof body.variables === "object" && !Array.isArray(body.variables) ? body.variables as Record<string, unknown> : {};
        const result = instantiateTemplate(snapshot, template, variables, { tabTitle: textField(body, "tabTitle") || undefined, sourceRev: read.rev });
        const written = await deps.board.write(docId, () => result.snapshot);
        const beforeTab = deps.db ? getActiveTab(deps.db, docId) : null;
        if (deps.db) setActiveTab(deps.db, docId, result.tabId);
        deps.onEvent?.({ type: "tab.activate", docId, tabId: result.tabId });
        if (deps.db) recordAgentAction({ db: deps.db, tenantId: deps.tenantId ?? "default", docId, tabId: result.tabId, toolName: "template_instantiate", source: "bridge", request: { templateId }, beforeRev: read.rev, afterRev: written.rev, summary: template.title, snapshot: read.snapshot, beforeTabId: beforeTab });
        json(response, 200, { ok: true, templateId: template.id, version: template.version, tabId: result.tabId, title: result.title, objectIds: result.objectIds, connectorIds: result.connectorIds, warnings: result.warnings, rev: written.rev });
      } else if (url.pathname === "/st3/workflows/open") {
        const docId = textField(body, "docId");
        const request = textField(body, "request");
        if (!docId || !request) throw new ActionError(400, "docId and request required");
        assertActiveBoardMatch(deps, docId);
        const mode = textField(body, "mode") || "auto";
        const read = await deps.board.read(docId);
        const snapshot = structuredClone(read.snapshot ?? emptySnapshot());
        const resolution = resolveWorkflowIntent(snapshot, request);
        if (resolution.action === "invalid") throw new ActionError(400, resolution.reason);
        if (resolution.action === "needs_choice") { json(response, 409, { action: "needs_choice", candidates: resolution.candidates.map(c => ({ tabId: c.tab.id, title: c.tab.title, score: c.score, matchedTerms: c.matchedTerms })) }); return true; }
        if (resolution.action === "open") {
          const state = deps.db ? setActiveTab(deps.db, docId, resolution.tab.id) : null;
          deps.onEvent?.({ type: "tab.activate", docId, tabId: resolution.tab.id, version: state?.version, eventId: state?.eventId });
          json(response, 200, { action: "opened", docId, docTitle: snapshot.doc.title, tabId: resolution.tab.id, title: resolution.tab.title, score: resolution.score, matchedBy: resolution.matchedBy, context: workflowContext(snapshot, resolution.tab.id) });
          return true;
        }
        if (mode === "open") throw new ActionError(404, "workflow_not_found");
        if (resolution.objectIds.length === 0) {
          const matchedTemplate = findTemplateForRequest(request, process.cwd());
          if (matchedTemplate) {
            const templated = instantiateTemplate(snapshot, matchedTemplate, {}, { sourceRev: read.rev });
            const written = await deps.board.write(docId, () => templated.snapshot);
            const state = deps.db ? setActiveTab(deps.db, docId, templated.tabId) : null;
            deps.onEvent?.({ type: "tab.activate", docId, tabId: templated.tabId, version: state?.version, eventId: state?.eventId });
            json(response, 200, { action: "created", docId, docTitle: snapshot.doc.title, tabId: templated.tabId, title: templated.title, objectIds: templated.objectIds, templateId: matchedTemplate.id, templateVersion: matchedTemplate.version, rev: written.rev, context: workflowContext(templated.snapshot, templated.tabId) });
            return true;
          }
        }
        const tab = createWorkflowTab(snapshot, { title: resolution.title, aliases: resolution.matchedTerms, description: request, objectIds: resolution.objectIds, parentTabIds: resolution.parentTabIds, clone: body.clone === true, kind: body.createKind === "diagram" ? "diagram" : "workflow", createdBy: "agent" });
        const result = await deps.board.write(docId, () => snapshot);
        const state = deps.db ? setActiveTab(deps.db, docId, tab.id) : null;
        deps.onEvent?.({ type: "tab.activate", docId, tabId: tab.id, version: state?.version, eventId: state?.eventId });
        json(response, 200, { action: "created", docId, docTitle: snapshot.doc.title, tabId: tab.id, title: tab.title, objectIds: tab.objectIds, rev: result.rev, context: workflowContext(snapshot, tab.id) });
      } else if (url.pathname === "/st3/workflows/create") {
        const docId = textField(body, "docId");
        const title = textField(body, "title");
        if (!docId || !title) throw new ActionError(400, "docId and title required");
        assertActiveBoardMatch(deps, docId);
        const read = await deps.board.read(docId);
        const snapshot = structuredClone(read.snapshot ?? emptySnapshot());
        const fromTabs = Array.isArray(body.cloneFromTabIds) ? body.cloneFromTabIds.map(String) : [];
        const tabs = snapshot.doc.tabs ?? [];
        const objectIds = [...new Set([...(Array.isArray(body.objectIds) ? body.objectIds.map(String) : []), ...fromTabs.flatMap(id => tabs.find(tab => tab.id === id)?.objectIds ?? [])])];
        const tab = createWorkflowTab(snapshot, { title, aliases: Array.isArray(body.aliases) ? body.aliases.map(String) : [], description: textField(body, "description") || undefined, tags: Array.isArray(body.tags) ? body.tags.map(String) : [], objectIds, parentTabIds: fromTabs, clone: body.clone === true, kind: body.kind === "diagram" ? "diagram" : "workflow", createdBy: "agent" });
        const result = await deps.board.write(docId, () => snapshot);
        const state = deps.db ? setActiveTab(deps.db, docId, tab.id) : null;
        deps.onEvent?.({ type: "tab.activate", docId, tabId: tab.id, version: state?.version, eventId: state?.eventId });
        json(response, 200, { ok: true, docId, docTitle: snapshot.doc.title, rev: result.rev, tab, context: workflowContext(snapshot, tab.id) });
      } else if (url.pathname === "/st3/events/publish") {
        const docId = textField(body, "docId");
        if (!docId) throw new ActionError(400, "docId required");
        const type = textField(body, "type") || "tab.activate";
        const tabId = typeof body.tabId === "string" ? body.tabId : null;
        if (type !== "tab.activate") {
          const { type: _type, docId: _docId, tabId: _tabId, ...extra } = body;
          deps.onEvent?.({ ...extra, type, docId, tabId });
          json(response, 200, { ok: true, docId, type });
          return true;
        }
        const state = deps.db ? (tabId !== null || getActiveTabState(deps.db, docId).tabId !== tabId ? setActiveTab(deps.db, docId, tabId) : getActiveTabState(deps.db, docId)) : null;
        deps.onEvent?.({ type: "tab.activate", docId, tabId, version: state?.version, eventId: state?.eventId });
        json(response, 200, { ok: true, docId, tabId, version: state?.version, eventId: state?.eventId });
      } else if (url.pathname === "/st3/active-board") {
        if (!deps.db) throw new ActionError(400, "BRIDGE_DB required");
        const docId = textField(body, "docId");
        if (!docId) throw new ActionError(400, "docId required");
        if (deps.allowedDocs?.length && !deps.allowedDocs.includes(docId)) throw new ActionError(403, `docId is not allowed for this tenant: ${docId}`);
        setActiveBoard(deps.db, docId, textField(body, "title") || undefined);
        deps.onEvent?.({ type: "board.activate", docId, tabId: null });
        json(response, 200, { ok: true, activeBoard: getActiveBoard(deps.db) });
      } else if (url.pathname === "/st3/approvals/resolve") {
        if (!deps.db) throw new ActionError(400, "BRIDGE_DB required");
        const approvalId = textField(body, "approvalId");
        const decision = body.decision === "deny" ? "deny" : "approve";
        if (!approvalId) throw new ActionError(400, "approvalId required");
        json(response, 200, { approval: resolveApproval(deps.db, approvalId, decision, "human") });
      } else if (url.pathname === "/st3/action-undo") {
        if (!deps.db) throw new ActionError(400, "BRIDGE_DB required");
        if (body.confirm !== true) throw new ActionError(400, "confirm: true required");
        const actionId = textField(body, "actionId");
        if (!actionId) throw new ActionError(400, "actionId required");
        const result = await undoAgentAction({ db: deps.db, board: deps.board, actionId });
        json(response, 200, { ok: true, ...result });
      } else if (url.pathname === "/st3/present/start") {
 if (!deps.db) throw new ActionError(400, "BRIDGE_DB required");
 const docId = textField(body, "docId");
 if (!docId) throw new ActionError(400, "docId required");
 assertActiveBoardMatch(deps, docId);
 const tabId = textField(body, "tabId") || getActiveTab(deps.db, docId) || "";
 if (!tabId) throw new ActionError(400, "tabId required");
 const presenterId = textField(body, "presenterId") || "user";
 const presenterName = textField(body, "presenterName") || "Presenter";
 const mode = body.mode === "follow-agent" ? "follow-agent" : "presenter";
 const existing = getPresentSession(deps.db, docId);
 if (existing && existing.presenterId !== presenterId) throw new ActionError(409, "present_session_owned_by_another");
 const started = startPresentSession(deps.db, { docId, tabId, presenterId, presenterName, mode, ttlMs: typeof body.ttlMs === "number" ? body.ttlMs : undefined });
 deps.onEvent?.({ type: "present.start", docId, tabId, session: started.session });
 json(response, 200, { ok: true, session: started.session, presenterToken: started.presenterToken });
 } else if (url.pathname === "/st3/present/stop") {
 if (!deps.db) throw new ActionError(400, "BRIDGE_DB required");
 const docId = textField(body, "docId");
 if (!docId) throw new ActionError(400, "docId required");
 const presenterId = textField(body, "presenterId") || "user";
 const presenterToken = textField(body, "presenterToken");
 const existing = getPresentSession(deps.db, docId);
 if (existing) {
 const tokenSession = presenterToken ? verifyPresenterToken(deps.db, docId, presenterToken) : null;
 if (existing.presenterId !== presenterId && !tokenSession) throw new ActionError(403, "presenter_mismatch");
 }
 stopPresentSession(deps.db, docId);
 deps.onEvent?.({ type: "present.stop", docId, tabId: null });
 json(response, 200, { ok: true });
 } else if (url.pathname === "/st3/present/viewport") {
 if (!deps.db) throw new ActionError(400, "BRIDGE_DB required");
 const docId = textField(body, "docId");
 const viewport = body.viewport && typeof body.viewport === "object" ? body.viewport as { x: number; y: number; zoom: number } : null;
 if (!docId || !viewport) throw new ActionError(400, "docId and viewport required");
 const current = getPresentSession(deps.db, docId);
 if (!current) throw new ActionError(409, "present_session_not_found");
 const presenterToken = textField(body, "presenterToken");
 if (presenterToken ? !verifyPresenterToken(deps.db, docId, presenterToken) : current.presenterId !== (textField(body, "presenterId") || "user")) throw new ActionError(403, "presenter_mismatch");
 const session = updatePresentSession(deps.db, docId, { viewport });
 if (!session) throw new ActionError(409, "present_session_not_found");
 deps.onEvent?.({ type: "present.viewport", docId, tabId: session.tabId, viewport });
 json(response, 200, { ok: true, session });
 } else if (url.pathname === "/st3/present/spotlight") {
 if (!deps.db) throw new ActionError(400, "BRIDGE_DB required");
 const docId = textField(body, "docId");
 const objectIds = Array.isArray(body.objectIds) ? body.objectIds.map(String).slice(0, 50) : [];
 if (!docId) throw new ActionError(400, "docId required");
 const current = getPresentSession(deps.db, docId);
 if (!current) throw new ActionError(409, "present_session_not_found");
 const presenterToken = textField(body, "presenterToken");
 if (presenterToken ? !verifyPresenterToken(deps.db, docId, presenterToken) : current.presenterId !== (textField(body, "presenterId") || "user")) throw new ActionError(403, "presenter_mismatch");
 const session = updatePresentSession(deps.db, docId, { spotlightObjectIds: objectIds });
 if (!session) throw new ActionError(409, "present_session_not_found");
 deps.onEvent?.({ type: "present.spotlight", docId, tabId: session.tabId, objectIds });
 json(response, 200, { ok: true, session });
 } else if (url.pathname === "/st3/present/follow") {
 const docId = textField(body, "docId");
 if (!docId) throw new ActionError(400, "docId required");
 deps.onEvent?.({ type: "present.follow", docId, tabId: null, target: textField(body, "target") || "agent" });
 json(response, 200, { ok: true });
 } else if (url.pathname === "/st3/active-tab") {
        if (!deps.db) throw new ActionError(400, "BRIDGE_DB required");
        const docId = textField(body, "docId");
        if (!docId) throw new ActionError(400, "docId required");
        assertActiveBoardMatch(deps, docId);
        const tabId = typeof body.tabId === "string" ? body.tabId : null;
        if (tabId) {
          const read = await deps.board.read(docId);
          const snapshot = read.snapshot ?? emptySnapshot();
          const tabs = snapshot.doc.tabs?.length ? reconcileTabs(snapshot).tabs : listTabs(snapshot);
          if (!tabs.some(tab => tab.id === tabId)) throw new ActionError(404, "requested_tab_not_found");
        }
        const expectedVersion = typeof body.expectedVersion === "number" ? body.expectedVersion : undefined;
        const state = setActiveTab(deps.db, docId, tabId, expectedVersion);
        deps.onEvent?.({ type: "tab.activate", docId, tabId, version: state.version, eventId: state.eventId });
        json(response, 200, { ok: true, ...state });
      } else if (url.pathname === "/st3/tabs/auto-split") {
        const docId = textField(body, "docId");
        if (!docId) throw new ActionError(400, "docId required");
        assertActiveBoardMatch(deps, docId);
        const read = await deps.board.read(docId);
        const snapshot = read.snapshot ?? emptySnapshot();
        const groups = clusterTabs(snapshot, typeof body.maxObjectsPerTab === "number" ? body.maxObjectsPerTab : 40);
        const tabs = groups.map((group, index) => ({ id: group.id ?? `tab-${index + 1}`, title: group.title, objectIds: group.objectIds, kind: "domain" as const, createdBy: "auto-split" as const }));
        const result = await deps.board.write(docId, current => {
          const next = structuredClone(current ?? snapshot);
          next.doc.tabs = tabs;
          return next;
        });
        if (deps.db) setActiveTab(deps.db, docId, tabs[0]?.id ?? null);
        json(response, 200, { ok: true, rev: result.rev, tabs });
      } else if (url.pathname === "/st3/rules/compare") {
        if (!deps.db) throw new ActionError(400, "BRIDGE_DB required");
        const docA = textField(body, "docA");
        const docB = textField(body, "docB");
        if (!docA || !docB) throw new ActionError(400, "docA and docB required");
        json(response, 200, compareRules(deps.db, docA, docB));
      } else if (url.pathname === "/st3/rules/extract") {
        if (!deps.db || !deps.codeRoots?.length) throw new ActionError(400, "db and codeRoots required");
        const docId = textField(body, "docId");
        if (!docId) throw new ActionError(400, "docId required");
        const read = await deps.board.read(docId);
        const activeTab = getActiveTab(deps.db, docId);
        const activeIds = activeTab ? tabContext(read.snapshot ?? emptySnapshot(), activeTab).objects.map(object => object.id) : null;
        const ids = Array.isArray(body.rootObjectIds) ? body.rootObjectIds.map(String) : (activeIds ?? read.snapshot?.doc.order ?? []);
        const diagnostics = extractRulesDiagnostics(read.snapshot ?? emptySnapshot(), ids, docId);
        const drafts = diagnostics.drafts;
        const useLlm = body.useLlm === true || process.env.ST3_RULE_LLM === "on";
        if (useLlm) {
          drafts.push(...await extractLlmRules(read.snapshot ?? emptySnapshot(), ids, docId, deps.codeRoots));
        }
        const rules = drafts.map(draft => upsertRule(deps.db!, draft, deps.tenantId));
        refreshTestIndex(deps.db, deps.codeRoots);
        const linked = linkRulesToTests(deps.db, rules);
        json(response, 200, { ok: true, rules, linked, blocksScanned: diagnostics.blocksScanned, skipped: diagnostics.skipped });
      } else if (url.pathname.startsWith("/st3/rules/") && (url.pathname.endsWith("/approve") || url.pathname.endsWith("/dismiss") || url.pathname.endsWith("/reopen"))) {
        if (!deps.db) throw new ActionError(400, "BRIDGE_DB required");
        const parts = url.pathname.split("/");
        const id = parts[3] ?? "";
        const action = parts[4];
        if (action === "approve") approveRule(deps.db, id);
        else if (action === "dismiss") dismissRule(deps.db, id);
        else reopenRule(deps.db, id);
        json(response, 200, { ok: true, rule: getRule(deps.db, id) });
      } else if (url.pathname.startsWith("/st3/rules/") && url.pathname.endsWith("/generate-test")) {
        if (!deps.db) throw new ActionError(400, "BRIDGE_DB required");
        const id = url.pathname.split("/")[3] ?? "";
        const rule = getRule(deps.db, id);
        if (!rule) throw new ActionError(404, "rule not found");
        json(response, 200, { proposal: generateTestProposal(deps.db, rule) });
      } else if (url.pathname.startsWith("/st3/rules/proposals/") && url.pathname.endsWith("/apply")) {
        if (!deps.db || !deps.codeRoots?.[0]) throw new ActionError(400, "db and codeRoots required");
        const id = url.pathname.split("/")[4] ?? "";
        const proposal = getTestProposal(deps.db, id);
        if (!proposal) throw new ActionError(404, "proposal not found");
        json(response, 200, applyTestProposal(deps.db, proposal, deps.codeRoots[0], body.approve === true));
      } else if (url.pathname === "/st3/rules/run") {
        if (!deps.db || !deps.codeRoots?.length) throw new ActionError(400, "db and codeRoots required");
        const docId = textField(body, "docId");
        if (!docId) throw new ActionError(400, "docId required");
        const read = await deps.board.read(docId);
        const rules = listRules(deps.db, docId).filter(rule => rule.status === "approved" || rule.status === "active");
        const results = [];
        for (const rule of rules) {
          results.push(await runRule({ db: deps.db, rule, cwd: deps.codeRoots[0]!, boardRev: read.rev, command: process.env.ST3_TEST_COMMAND }));
        }
        json(response, 200, { ok: true, results });
      } else if (url.pathname.startsWith("/st3/rules/") && url.pathname.endsWith("/run")) {
        if (!deps.db || !deps.codeRoots?.length) throw new ActionError(400, "db and codeRoots required");
        const id = url.pathname.split("/")[3] ?? "";
        const rule = getRule(deps.db, id);
        if (!rule) throw new ActionError(404, "rule not found");
        const read = await deps.board.read(rule.docId);
        const result = await runRule({ db: deps.db, rule, cwd: deps.codeRoots[0]!, boardRev: read.rev, command: process.env.ST3_TEST_COMMAND });
        json(response, 200, { ok: true, ...result });
      } else if (url.pathname === "/st3/analysis/start") {
        const docId = textField(body, "docId");
        if (!docId || !deps.db || !deps.codeRoots?.length) throw new ActionError(400, "docId, db, codeRoots required");
        let rootObjectIds = Array.isArray(body.rootObjectIds) ? body.rootObjectIds.filter((id): id is string => typeof id === "string") : undefined;
        if (!rootObjectIds?.length && body.tabId !== "all") {
          const activeTab = getActiveTab(deps.db, docId);
          if (activeTab) {
            const read = await deps.board.read(docId);
            rootObjectIds = tabContext(read.snapshot ?? emptySnapshot(), activeTab).objects.map(object => object.id);
          }
        }
        const result = await runAnalysis({ board: deps.board, db: deps.db, codeRoots: deps.codeRoots, input: { docId, rootObjectIds, focusId: textField(body, "focusId") || undefined, codeRoots: deps.codeRoots } });
        json(response, 200, { ok: true, runId: result.run.id, run: result.run, findings: result.findings });
      } else if (url.pathname === "/st3/analysis/apply-refs") {
    const docId = textField(body, "docId");
    if (!docId || !deps.codeRoots) throw new ActionError(400, "docId and codeRoots required");
    const result = await applyAutoRefs({
      board: deps.board,
      codeRoots: deps.codeRoots,
      docId,
      rootObjectIds: Array.isArray(body.rootObjectIds) ? body.rootObjectIds.map(String) : undefined,
    });
    json(response, 200, { ok: true, ...result }); } else if (url.pathname === "/st3/analysis/apply") {
        const docId = textField(body, "docId");
        const runId = textField(body, "runId");
        if (!docId || !runId || !deps.db) throw new ActionError(400, "docId, runId, db required");
        const stored = getAnalysis(deps.db, runId);
        if (!stored) throw new ActionError(404, "analysis run not found");
        const findings = (stored.findings as Array<Record<string, unknown>>).map(row => ({
          id: String(row.id), runId: String(row.run_id), category: row.category as never, severity: row.severity as never,
          confidence: Number(row.confidence), title: String(row.title), detail: String(row.detail), recommendation: String(row.recommendation),
          evidence: JSON.parse(String(row.evidence_json ?? "[]")), blockIds: JSON.parse(String(row.block_ids_json ?? "[]")), codeRefs: JSON.parse(String(row.code_refs_json ?? "[]")), status: "open" as const,
        }));
        const mode = body.mode === "proposals" || body.mode === "both" ? body.mode : "issues";
        const result = await applyFindings({ board: deps.board, db: deps.db, docId, findings, mode });
        json(response, 200, { ok: true, ...result });
      } else if (url.pathname === "/st3/expansions/children") {
        const docId = textField(body, "docId");
        const parentId = textField(body, "parentId");
        const children = Array.isArray(body.children) ? body.children : [];
        if (!docId || !parentId || children.length === 0) throw new ActionError(400, "docId, parentId, children required");
        const result = await deps.board.write(docId, current =>
          addExpansionChildren(current ?? emptySnapshot(), parentId, children as never).snapshot,
        );
        if (deps.db) (await import("./db")).noteOwnWrite(deps.db, docId, result.rev);
        json(response, 200, { ok: true, rev: result.rev, parentId });
      } else if (url.pathname === "/st3/expansions/complete") {
        const docId = textField(body, "docId");
        const parentId = textField(body, "parentId");
        if (!docId || !parentId) throw new ActionError(400, "docId and parentId required");
        const result = await deps.board.write(docId, current =>
          completeExpansion(current ?? emptySnapshot(), parentId).snapshot,
        );
        if (deps.db) (await import("./db")).noteOwnWrite(deps.db, docId, result.rev);
        json(response, 200, { ok: true, rev: result.rev, parentId, status: "fresh" });
      } else if (url.pathname === "/st3/expansions/fail") {
        const docId = textField(body, "docId");
        const parentId = textField(body, "parentId");
        const message = textField(body, "error") || "expansion failed";
        if (!docId || !parentId) throw new ActionError(400, "docId and parentId required");
        const result = await deps.board.write(docId, current =>
          failExpansion(current ?? emptySnapshot(), parentId, message),
        );
        if (deps.db) (await import("./db")).noteOwnWrite(deps.db, docId, result.rev);
        json(response, 200, { ok: true, rev: result.rev, parentId, status: "error" });
      } else if (url.pathname === "/st3/sync") {
        const docId = textField(body, "docId");
        if (!docId) throw new ActionError(400, "docId required");
        const result = await runSync(
          {
            board: deps.board,
            log: deps.log,
            codeRoots: deps.codeRoots ?? [],
            db: deps.db,
          },
          docId,
        );
        if (deps.db) {
          recordSyncRun(
            deps.db,
            docId,
            result.checked,
            result.implemented.length,
            result.missing.length,
          );
        }
        json(response, 200, { ok: true, ...result });
      } else if (url.pathname === "/st3/sync/settings") {
        const docId = textField(body, "docId");
        if (!docId || !deps.db)
          throw new ActionError(400, "docId and db required");
        setSyncSetting(deps.db, docId, body.auto === true);
        json(response, 200, { ok: true, auto: body.auto === true });
      } else if (url.pathname === "/st3/focus") {
        const docId = textField(body, "docId");
        const objectIds = Array.isArray(body.objectIds)
          ? body.objectIds.filter((id): id is string => typeof id === "string")
          : [];
        if (!docId || objectIds.length === 0) {
          throw new ActionError(400, "docId and objectIds required");
        }
        await deps.send(
          docId,
          `[St3 focus] Работай только с этим scope:\n${objectIds.join("\n")}`,
          "steer",
        );
        json(response, 200, { ok: true, objectIds });
      } else if (url.pathname === "/st3/implement") {
        const docId = textField(body, "docId");
        if (!docId) throw new ActionError(400, "docId required");
        const read = await deps.board.read(docId);
        const explicit = textField(body, "proposalId");
        const target = explicit
          ? explicit
          : Object.values(read.snapshot?.doc.objects ?? {}).find(
              item =>
                item.provenance?.proposalId &&
                (item.provenance.state === "proposed" ||
                  item.provenance.state === "approved"),
            )?.provenance?.proposalId;
        if (!target) throw new ActionError(404, "no proposal to implement");
        const status = await handleProposal(deps, {
          docId,
          proposalId: target,
          action: "implement",
        });
        json(response, 200, { ok: true, proposalId: target, status });
      } else if (url.pathname === "/st3/proposals") {
        const status = await handleProposal(deps, body);
        json(response, 200, { ok: true, status });
      } else {
        const status = await executeAction(deps, parseAction(body));
        json(response, 200, { ok: true, issueStatus: status });
      }
    } catch (error) {
      if (error instanceof ActionError) {
        json(response, error.status, { error: error.message });
      } else {
        deps.log.warn("st3 action failed", { error: String(error) });
        json(response, 500, { error: "action failed" });
      }
    }
    return true;
  };
};
