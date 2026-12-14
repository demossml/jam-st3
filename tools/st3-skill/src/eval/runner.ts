import type { IBoardClient } from "../board/client";
import type { IBoardSnapshot } from "../protocol/types";
import { openDb } from "../db";
import { evalFixtures } from "./fixtures";
import { callTool, type IToolContext } from "../mcp/tools";
import { getActiveTab } from "../board/tab-state";

export type IEvalExpectation = {
  action?: string;
  tabTitleContains?: string[];
  tabCount?: number;
  activeTab?: "created" | "none" | "any" | string;
  minObjects?: number;
  cloneIdsDistinctFrom?: string[];
  errorIncludes?: string;
};

export type IEvalCase = {
  id: string;
  fixture?: string;
  tool: string;
  args: Record<string, unknown>;
  expect?: IEvalExpectation;
};

export type IEvalCaseResult = {
  id: string;
  ok: boolean;
  errors: string[];
  result?: unknown;
};

export type IEvalReport = {
  ok: boolean;
  passed: number;
  failed: number;
  cases: IEvalCaseResult[];
};

const fakeBoard = (initial: IBoardSnapshot) => {
  let snapshot = structuredClone(initial);
  let rev = 1;
  const board: IBoardClient = {
    read: async () => ({ snapshot: structuredClone(snapshot), rev }),
    write: async (_docId, mutate) => {
      const next = mutate(structuredClone(snapshot));
      snapshot = structuredClone(next);
      rev += 1;
      return { rev, snapshot: structuredClone(snapshot) };
    },
  };
  return { board, getSnapshot: () => snapshot };
};

const textOf = (value: unknown) =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

const setup = (caseItem: IEvalCase, fixtures: Record<string, IBoardSnapshot>) => {
  const fixture = fixtures[caseItem.fixture ?? "workflow"];
  if (!fixture) throw new Error(`unknown fixture: ${caseItem.fixture}`);
  const state = fakeBoard(fixture);
  const db = openDb(":memory:");
  const context: IToolContext = {
    board: state.board,
    allowWrite: true,
    tenantId: "eval",
    allowedDocs: ["doc"],
    db,
  };
  return { state, db, context };
};

const runCase = async (
  caseItem: IEvalCase,
  fixtures: Record<string, IBoardSnapshot>,
): Promise<IEvalCaseResult> => {
  const errors: string[] = [];
  let result: unknown;
  try {
    const { state, db, context } = setup(caseItem, fixtures);
    result = await callTool(context, caseItem.tool, {
      docId: "doc",
      ...caseItem.args,
    });
    const expect = caseItem.expect ?? {};
    const response = textOf(result);
    if (expect.action !== undefined && response.action !== expect.action) {
      errors.push(`action: expected ${expect.action}, got ${String(response.action)}`);
    }
    if (expect.errorIncludes !== undefined) {
      errors.push(`expected error containing ${expect.errorIncludes}, got success`);
    }
    if (expect.tabTitleContains) {
      const title = String(response.title ?? textOf(response.tab).title ?? "");
      for (const part of expect.tabTitleContains) {
        if (!title.toLowerCase().includes(part.toLowerCase())) {
          errors.push(`tab title ${JSON.stringify(title)} does not contain ${JSON.stringify(part)}`);
        }
      }
    }
    const snapshot = state.getSnapshot();
    const tabs = snapshot.doc.tabs ?? [];
    if (expect.tabCount !== undefined && tabs.length !== expect.tabCount) {
      errors.push(`tabCount: expected ${expect.tabCount}, got ${tabs.length}`);
    }
    if (expect.activeTab !== undefined) {
      const actual = getActiveTab(db, "doc");
      if (expect.activeTab === "created" && actual !== response.tabId) {
        errors.push(`activeTab: expected created tab ${String(response.tabId)}, got ${String(actual)}`);
      } else if (expect.activeTab === "none" && actual !== null) {
        errors.push(`activeTab: expected none, got ${String(actual)}`);
      } else if (
        expect.activeTab !== "created" &&
        expect.activeTab !== "none" &&
        expect.activeTab !== "any" &&
        actual !== expect.activeTab
      ) {
        errors.push(`activeTab: expected ${expect.activeTab}, got ${String(actual)}`);
      }
    }
    if (expect.minObjects !== undefined) {
      const count = Array.isArray(response.objectIds)
        ? response.objectIds.length
        : Object.keys(snapshot.doc.objects).length;
      if (count < expect.minObjects) {
        errors.push(`objects: expected >= ${expect.minObjects}, got ${count}`);
      }
    }
    if (expect.cloneIdsDistinctFrom) {
      const ids = Array.isArray(response.objectIds)
        ? response.objectIds.map(String)
        : Array.isArray(textOf(response.tab).objectIds)
          ? (textOf(response.tab).objectIds as unknown[]).map(String)
          : [];
      for (const source of expect.cloneIdsDistinctFrom) {
        if (ids.includes(source)) errors.push(`clone reused source id ${source}`);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const expect = caseItem.expect ?? {};
    if (expect.errorIncludes !== undefined && message.includes(expect.errorIncludes)) {
      return { id: caseItem.id, ok: true, errors: [], result: { error: message } };
    }
    errors.push(message);
  }
  return {
    id: caseItem.id,
    ok: errors.length === 0,
    errors,
    result,
  };
};

export const runEvalCases = async (cases: IEvalCase[]): Promise<IEvalReport> => {
  const fixtures = evalFixtures();
  const results: IEvalCaseResult[] = [];
  for (const caseItem of cases) {
    results.push(await runCase(caseItem, fixtures));
  }
  const passed = results.filter(item => item.ok).length;
  return {
    ok: passed === results.length,
    passed,
    failed: results.length - passed,
    cases: results,
  };
};
