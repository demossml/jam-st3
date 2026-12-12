import type { IBoardSnapshot } from "@uikit/protocol";
import { collisionPairs } from "./collisions";
import { isDiagnosticId } from "./geometry";

export type IValidationIssue = {
  code: string;
  severity: "error" | "warning";
  message: string;
  objectIds: string[];
  edgeIds: string[];
};

export type IValidationOptions = { diagramId?: string };

type IObject = IBoardSnapshot["doc"]["objects"][string];
type IConnector = IBoardSnapshot["doc"]["connectors"][number];
type IRole = "start" | "end" | "decision" | "process" | "note" | "group";

type IGraph = {
  objects: Map<string, IObject>;
  flow: string[];
  edges: IConnector[];
  out: Map<string, string[]>;
};

const START_PATTERN = /^(начало|старт|start|begin)/i;
const END_PATTERN = /^(конец|финиш|готово|end|finish|done)/i;

const roleOf = (object: IObject): IRole => {
  if (object.kind === "section") return "group";
  if (object.kind === "sticky") return "note";
  if (object.kind === "diamond") return "decision";
  if (object.kind === "ellipse") {
    if (START_PATTERN.test(object.text.trim())) return "start";
    if (END_PATTERN.test(object.text.trim())) return "end";
    return "process";
  }
  return "process";
};

const inScope = (options: IValidationOptions, id: string) =>
  options.diagramId ? id.startsWith(`${options.diagramId}/`) : true;

const buildGraph = (
  snapshot: IBoardSnapshot,
  options: IValidationOptions,
): IGraph => {
  const objects = new Map(
    Object.entries(snapshot.doc.objects).filter(
      ([id]) => inScope(options, id) && !isDiagnosticId(id),
    ),
  );
  const flow = [...objects.entries()]
    .filter(
      ([, object]) => roleOf(object) !== "note" && roleOf(object) !== "group",
    )
    .map(([id]) => id);
  const flowSet = new Set(flow);
  const edges = snapshot.doc.connectors.filter(connector =>
    inScope(options, connector.from.objectId),
  );
  const out = new Map<string, string[]>();
  for (const id of flow) out.set(id, []);
  for (const edge of edges) {
    if (!flowSet.has(edge.from.objectId) || !flowSet.has(edge.to.objectId)) {
      continue;
    }
    out.get(edge.from.objectId)?.push(edge.to.objectId);
  }
  return { objects, flow, edges, out };
};

const idsByRole = (graph: IGraph, role: IRole) =>
  [...graph.objects.entries()]
    .filter(([, object]) => roleOf(object) === role)
    .map(([id]) => id);

const outgoingEdges = (graph: IGraph, id: string) =>
  graph.edges.filter(edge => edge.from.objectId === id);

const decisionIssues = (graph: IGraph): IValidationIssue[] => {
  const issues: IValidationIssue[] = [];
  for (const id of idsByRole(graph, "decision")) {
    const edges = outgoingEdges(graph, id).filter(edge =>
      graph.flow.includes(edge.to.objectId),
    );
    if (edges.length < 2) {
      issues.push({
        code: "E101",
        severity: "error",
        message: `Решение «${graph.objects.get(id)?.text ?? id}» имеет менее двух веток`,
        objectIds: [id],
        edgeIds: [],
      });
    }
    const unlabeled = edges.filter(edge => !edge.label?.trim());
    if (unlabeled.length > 0) {
      issues.push({
        code: "E102",
        severity: "error",
        message: `У решения «${graph.objects.get(id)?.text ?? id}» есть ветки без подписи`,
        objectIds: [id],
        edgeIds: unlabeled.map(edge => edge.id),
      });
    }
  }
  return issues;
};

const deadEndIssues = (graph: IGraph): IValidationIssue[] =>
  idsByRole(graph, "process")
    .filter(id => outgoingEdges(graph, id).length === 0)
    .map(id => ({
      code: "E103",
      severity: "error" as const,
      message: `Блок «${graph.objects.get(id)?.text ?? id}» — тупик без исходящей связи`,
      objectIds: [id],
      edgeIds: [],
    }));

const startIssues = (starts: string[], ends: string[]): IValidationIssue[] => {
  const issues: IValidationIssue[] = [];
  if (starts.length === 0) {
    issues.push({
      code: "E105",
      severity: "error",
      message: "Нет стартового блока (Начало/Старт)",
      objectIds: ends,
      edgeIds: [],
    });
  }
  if (starts.length > 1) {
    issues.push({
      code: "E106",
      severity: "error",
      message: "Несколько стартовых блоков",
      objectIds: starts,
      edgeIds: [],
    });
  }
  return issues;
};

const endIssues = (graph: IGraph, starts: string[]): IValidationIssue[] => {
  const ends = idsByRole(graph, "end");
  const issues: IValidationIssue[] = [];
  if (ends.length === 0) {
    issues.push({
      code: "E104",
      severity: "error",
      message: "Нет конечного блока (Конец/Финиш)",
      objectIds: starts,
      edgeIds: [],
    });
  }
  for (const id of ends) {
    const edges = outgoingEdges(graph, id);
    if (edges.length > 0) {
      issues.push({
        code: "E107",
        severity: "error",
        message: `У конечного блока «${graph.objects.get(id)?.text ?? id}» есть исходящие связи`,
        objectIds: [id],
        edgeIds: edges.map(edge => edge.id),
      });
    }
  }
  return issues;
};

const terminalIssues = (graph: IGraph): IValidationIssue[] => {
  const starts = idsByRole(graph, "start");
  return [
    ...deadEndIssues(graph),
    ...startIssues(starts, idsByRole(graph, "end")),
    ...endIssues(graph, starts),
  ];
};

const reachableFromStarts = (graph: IGraph, starts: string[]) => {
  const seen = new Set(starts);
  const queue = [...starts];
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const to of graph.out.get(id) ?? []) {
      if (!seen.has(to)) {
        seen.add(to);
        queue.push(to);
      }
    }
  }
  return seen;
};

const reachIssues = (graph: IGraph): IValidationIssue[] => {
  const starts = idsByRole(graph, "start");
  if (starts.length === 0) return [];
  const seen = reachableFromStarts(graph, starts);
  const unreachable = graph.flow.filter(id => !seen.has(id));
  if (unreachable.length === 0) return [];
  return [
    {
      code: "E108",
      severity: "error",
      message: "Блоки недостижимы от старта",
      objectIds: unreachable,
      edgeIds: [],
    },
  ];
};

const edgeIssues = (
  snapshot: IBoardSnapshot,
  graph: IGraph,
  options: IValidationOptions,
): IValidationIssue[] => {
  const issues: IValidationIssue[] = [];
  const relevant = snapshot.doc.connectors.filter(
    connector =>
      !options.diagramId ||
      inScope(options, connector.from.objectId) ||
      inScope(options, connector.to.objectId),
  );
  const missing = relevant.filter(
    connector =>
      !snapshot.doc.objects[connector.from.objectId] ||
      !snapshot.doc.objects[connector.to.objectId],
  );
  if (missing.length > 0) {
    issues.push({
      code: "E109",
      severity: "error",
      message: "Связь ссылается на удалённый блок",
      objectIds: missing.flatMap(connector => [
        connector.from.objectId,
        connector.to.objectId,
      ]),
      edgeIds: missing.map(connector => connector.id),
    });
  }
  const soft = graph.edges.filter(edge => {
    const from = graph.objects.get(edge.from.objectId);
    const to = graph.objects.get(edge.to.objectId);
    return (
      from?.kind === "sticky" ||
      to?.kind === "sticky" ||
      from?.kind === "section" ||
      to?.kind === "section"
    );
  });
  if (soft.length > 0) {
    issues.push({
      code: "E110",
      severity: "warning",
      message: "Связь к заметке или секции не участвует в потоке",
      objectIds: soft.flatMap(edge => [edge.from.objectId, edge.to.objectId]),
      edgeIds: soft.map(edge => edge.id),
    });
  }
  return issues;
};

type ITarjanState = {
  index: Map<string, number>;
  low: Map<string, number>;
  stack: string[];
  onStack: Set<string>;
  result: string[][];
  counter: number;
  out: Map<string, string[]>;
};

const closeComponent = (state: ITarjanState, id: string) => {
  const component: string[] = [];
  let node = "";
  do {
    node = state.stack.pop()!;
    state.onStack.delete(node);
    component.push(node);
  } while (node !== id);
  const selfLoop = (state.out.get(id) ?? []).includes(id);
  if (component.length > 1 || selfLoop) state.result.push(component);
};

const visitStrong = (state: ITarjanState, id: string) => {
  state.index.set(id, state.counter);
  state.low.set(id, state.counter);
  state.counter += 1;
  state.stack.push(id);
  state.onStack.add(id);
  for (const to of state.out.get(id) ?? []) {
    if (!state.index.has(to)) {
      visitStrong(state, to);
      state.low.set(id, Math.min(state.low.get(id)!, state.low.get(to)!));
    } else if (state.onStack.has(to)) {
      state.low.set(id, Math.min(state.low.get(id)!, state.index.get(to)!));
    }
  }
  if (state.low.get(id) === state.index.get(id)) closeComponent(state, id);
};

const strongComponents = (graph: IGraph): string[][] => {
  const state: ITarjanState = {
    index: new Map(),
    low: new Map(),
    stack: [],
    onStack: new Set(),
    result: [],
    counter: 0,
    out: graph.out,
  };
  for (const id of graph.flow) {
    if (!state.index.has(id)) visitStrong(state, id);
  }
  return state.result;
};

const cycleWarnings = (graph: IGraph): IValidationIssue[] => {
  const issues: IValidationIssue[] = [];
  const ends = new Set(idsByRole(graph, "end"));
  for (const component of strongComponents(graph)) {
    const inside = new Set(component);
    const exits = component.some(id =>
      (graph.out.get(id) ?? []).some(to => !inside.has(to)),
    );
    const hasEnd = component.some(id => ends.has(id));
    if (exits || hasEnd) continue;
    issues.push({
      code: "W201",
      severity: "warning",
      message: "Цикл без условия выхода",
      objectIds: component,
      edgeIds: [],
    });
  }
  return issues;
};

const duplicateWarnings = (graph: IGraph): IValidationIssue[] => {
  const byText = new Map<string, string[]>();
  for (const [id, object] of graph.objects) {
    if (object.kind === "section" || object.kind === "sticky") continue;
    const key = object.text.trim().toLowerCase();
    if (!key) continue;
    byText.set(key, [...(byText.get(key) ?? []), id]);
  }
  const issues: IValidationIssue[] = [];
  for (const [text, ids] of byText) {
    if (ids.length < 2) continue;
    issues.push({
      code: "W202",
      severity: "warning",
      message: `Одинаковые подписи блоков: «${text}»`,
      objectIds: ids,
      edgeIds: [],
    });
  }
  return issues;
};

const overlapIssues = (
  snapshot: IBoardSnapshot,
  options: IValidationOptions,
): IValidationIssue[] => {
  const scopeIds = options.diagramId
    ? new Set(
        Object.keys(snapshot.doc.objects).filter(id => inScope(options, id)),
      )
    : undefined;
  return collisionPairs(snapshot, scopeIds).map(pair => ({
    code: pair.overlap ? "E111" : "E112",
    severity: "error" as const,
    message: pair.overlap
      ? `Блоки пересекаются: ${pair.a} и ${pair.b}`
      : `Блоки ближе минимального зазора: ${pair.a} и ${pair.b}`,
    objectIds: [pair.a, pair.b],
    edgeIds: [],
  }));
};

export const validateDiagram = (
  snapshot: IBoardSnapshot,
  options: IValidationOptions = {},
): IValidationIssue[] => {
  const graph = buildGraph(snapshot, options);
  if (graph.flow.length === 0) return [];
  return [
    ...overlapIssues(snapshot, options),
    ...decisionIssues(graph),
    ...terminalIssues(graph),
    ...reachIssues(graph),
    ...edgeIssues(snapshot, graph, options),
    ...cycleWarnings(graph),
    ...duplicateWarnings(graph),
  ];
};

export const errorObjectIds = (issues: IValidationIssue[]) => [
  ...new Set(
    issues
      .filter(issue => issue.severity === "error")
      .flatMap(issue => issue.objectIds)
      .filter(Boolean),
  ),
];
