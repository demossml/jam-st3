import type { IBoardSnapshot, IProvenance } from "../protocol/types";
import { applyScene } from "./snapshot";
import { autoSides } from "./draw";
import {
  snapCoord,
  snapSize,
  type IConnectorSpec,
  type IObjectSpec,
  type IScene,
  type IShapeKind,
  type ISide,
} from "./draw";

export type IDiagramKind =
  | "process"
  | "decision"
  | "terminator"
  | "data"
  | "document"
  | "system"
  | "note"
  | "auto";

export type IResolvedKind = Exclude<IDiagramKind, "auto">;
export type IDiagramDirection = "TB" | "LR";
export type IDiagramMode = "update" | "replace";
export type IDiagramLayout = "flow" | "column" | "row";

export type IDiagramNode = { id?: string; kind?: string; text: string };
export type IDiagramEdge = {
  from: string;
  to: string;
  label?: string;
  kind?: "forward" | "back";
};
export type IDiagramInput = {
  id?: string;
  title?: string;
  direction?: IDiagramDirection;
  layout?: IDiagramLayout;
  nodes: IDiagramNode[];
  edges?: IDiagramEdge[];
  mode?: IDiagramMode;
  prune?: boolean;
  state?: "implemented" | "proposed" | "approved" | "implementing" | "rejected";
  proposalId?: string;
  proposalTitle?: string;
  proposalNote?: string;
};

export type IResolvedKindInfo = {
  id: string;
  kind: IResolvedKind;
  shape: IShapeKind;
  why: string;
};

type IMeasured = {
  id: string;
  nodeId: string;
  kind: IResolvedKind;
  text: string;
  shape: IShapeKind;
  color: string;
  width: number;
  height: number;
  rank: number;
  x: number;
  y: number;
};

const FONT_CHAR = 8.4;
const LINE_HEIGHT = 20;
const PAD_X = 14;
const PAD_Y = 16;
const RANK_GAP = 72;
const NODE_GAP = 56;

const SHAPES: Record<
  IResolvedKind,
  { shape: IShapeKind; color: string; prefix?: string; maxWidth: number }
> = {
  process: { shape: "rect", color: "shape-gray-tint", maxWidth: 360 },
  decision: {
    shape: "diamond",
    color: "shape-orange-tint",
    maxWidth: 300,
  },
  terminator: {
    shape: "ellipse",
    color: "shape-green-tint",
    maxWidth: 280,
  },
  data: {
    shape: "rect",
    color: "shape-blue-tint",
    prefix: "⇄ ",
    maxWidth: 340,
  },
  document: {
    shape: "rect",
    color: "shape-purple-tint",
    prefix: "▤ ",
    maxWidth: 340,
  },
  system: {
    shape: "rect",
    color: "shape-teal-tint",
    prefix: "⚙ ",
    maxWidth: 340,
  },
  note: { shape: "sticky", color: "sticker-yellow", maxWidth: 260 },
};

const MIN_SIZE: Record<IResolvedKind, { width: number; height: number }> = {
  process: { width: 160, height: 64 },
  decision: { width: 180, height: 120 },
  terminator: { width: 160, height: 64 },
  data: { width: 180, height: 64 },
  document: { width: 180, height: 64 },
  system: { width: 180, height: 64 },
  note: { width: 160, height: 140 },
};

const ALIASES: Record<string, IResolvedKind> = {
  process: "process",
  action: "process",
  step: "process",
  decision: "decision",
  branch: "decision",
  condition: "decision",
  terminator: "terminator",
  start: "terminator",
  end: "terminator",
  data: "data",
  document: "document",
  system: "system",
  external: "system",
  note: "note",
};

const RULES: Array<{ why: string; pattern: RegExp; kind: IResolvedKind }> = [
  {
    why: "start-word",
    pattern: /^(начало|старт|start|begin|init)/i,
    kind: "terminator",
  },
  {
    why: "end-word",
    pattern: /^(конец|финиш|готово|done|end|finish)/i,
    kind: "terminator",
  },
  {
    why: "question",
    pattern: /\?\s*$|^(если|if|когда|when)/i,
    kind: "decision",
  },
  {
    why: "io-word",
    pattern: /^(получить|ввести|вывести|отправить|send|input|output|receive)/i,
    kind: "data",
  },
  {
    why: "external-word",
    pattern: /(api|сервис|external|evotor|эквайринг|внешн)/i,
    kind: "system",
  },
  {
    why: "note-word",
    pattern: /^(заметка|note|todo|fixme)/i,
    kind: "note",
  },
  {
    why: "verb-word",
    pattern:
      /^(проверить|создать|обновить|удалить|списать|оплатить|рассчитать|validate|create|update|delete|charge|pay|calc)/i,
    kind: "process",
  },
];

export const resolveKind = (
  node: IDiagramNode,
): {
  kind: IResolvedKind;
  why: string;
} => {
  const explicit = node.kind?.toLowerCase();
  if (explicit && explicit !== "auto") {
    const kind = ALIASES[explicit];
    if (!kind) throw new Error(`unknown node kind "${node.kind}"`);
    return { kind, why: "explicit" };
  }
  for (const rule of RULES) {
    if (rule.pattern.test(node.text.trim())) {
      return { kind: rule.kind, why: rule.why };
    }
  }
  return { kind: "process", why: "default" };
};

export const wrapText = (text: string, maxWidth: number) => {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (!current || candidate.length * FONT_CHAR <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (lines.length === 0) lines.push("");
  const widest = Math.max(...lines.map(line => line.length * FONT_CHAR));
  return { lines, width: Math.ceil(widest) };
};

export const measureNode = (kind: IResolvedKind, text: string) => {
  const style = SHAPES[kind];
  const wrapped = wrapText(`${style.prefix ?? ""}${text}`, style.maxWidth);
  const min = MIN_SIZE[kind];
  return {
    width: snapSize(Math.max(min.width, wrapped.width + PAD_X * 2)),
    height: snapSize(
      Math.max(min.height, wrapped.lines.length * LINE_HEIGHT + PAD_Y * 2),
    ),
    lines: wrapped.lines,
  };
};

const nodeKey = (node: IDiagramNode, index: number) =>
  (node.id ?? `n${index + 1}`).replace(/[^a-zA-Z0-9_-]/g, "-");

const backEdges = (keys: string[], edges: Required<IDiagramInput>["edges"]) => {
  const adjacency = new Map<string, number[]>(keys.map(key => [key, []]));
  edges.forEach((edge, index) => {
    adjacency.get(edge.from)?.push(index);
  });
  const state = new Map<string, 0 | 1 | 2>(keys.map(key => [key, 0]));
  const back = new Set<number>();
  const visit = (key: string) => {
    state.set(key, 1);
    for (const index of adjacency.get(key) ?? []) {
      const edge = edges[index]!;
      if (edge.kind === "back") {
        back.add(index);
        continue;
      }
      const next = state.get(edge.to) ?? 0;
      if (next === 1) back.add(index);
      else if (next === 0) visit(edge.to);
    }
    state.set(key, 2);
  };
  for (const key of keys) if (state.get(key) === 0) visit(key);
  return back;
};

const rankNodes = (
  keys: string[],
  edges: Required<IDiagramInput>["edges"],
  back: Set<number>,
) => {
  const rank = new Map<string, number>(keys.map(key => [key, 0]));
  const forward = edges.filter((_, index) => !back.has(index));
  for (let pass = 0; pass < keys.length; pass += 1) {
    for (const edge of forward) {
      const next = (rank.get(edge.from) ?? 0) + 1;
      if (next > (rank.get(edge.to) ?? 0)) rank.set(edge.to, next);
    }
  }
  return rank;
};

const rowMetrics = (rows: IMeasured[][]) =>
  rows.map(row => ({
    width:
      row.reduce((sum, node) => sum + node.width, 0) +
      NODE_GAP * (row.length - 1),
    height: Math.max(...row.map(node => node.height)),
  }));

const placeRows = (
  rows: IMeasured[][],
  direction: IDiagramDirection,
): { bounds: { width: number; height: number } } => {
  const metrics = rowMetrics(rows);
  const widest = Math.max(...metrics.map(item => item.width));
  let cursor = 0;
  rows.forEach((row, index) => {
    const metric = metrics[index]!;
    let cross = (widest - metric.width) / 2;
    for (const node of row) {
      const main = cursor + (metric.height - node.height) / 2;
      if (direction === "TB") {
        node.x = Math.round(cross);
        node.y = snapCoord(main);
      } else {
        node.y = Math.round(cross);
        node.x = snapCoord(main);
      }
      cross += (direction === "TB" ? node.width : node.height) + NODE_GAP;
    }
    cursor += metric.height + RANK_GAP;
  });
  const total = cursor - RANK_GAP;
  return {
    bounds: {
      width: direction === "TB" ? widest : total,
      height: direction === "TB" ? total : widest,
    },
  };
};

const sideFor = (
  direction: IDiagramDirection,
  back: boolean,
): { from: ISide; to: ISide } => {
  if (direction === "TB") {
    return back ? { from: "w", to: "e" } : { from: "s", to: "n" };
  }
  return back ? { from: "s", to: "s" } : { from: "e", to: "w" };
};

const buildConnectors = (
  diagramId: string,
  nodes: IMeasured[],
  edges: Required<IDiagramInput>["edges"],
  back: Set<number>,
  direction: IDiagramDirection,
): IConnectorSpec[] => {
  const byNode = new Map(nodes.map(node => [node.nodeId, node]));
  const gutter = Math.min(...nodes.map(node => node.x)) - 48;
  const rightGutter = Math.max(...nodes.map(node => node.x + node.width)) + 48;
  const topLane = Math.min(...nodes.map(node => node.y)) - 48;
  return edges.map((edge, index) => {
    const from = byNode.get(edge.from);
    const to = byNode.get(edge.to);
    if (!from || !to) {
      throw new Error(`edge ${index} references unknown node`);
    }
    const sides = sideFor(direction, back.has(index));
    return {
      id: `${diagramId}/e${index + 1}`,
      from: { objectId: from.id, side: sides.from },
      to: { objectId: to.id, side: sides.to },
      join: "elbow",
      start: "none",
      end: "arrow",
      dash: back.has(index) ? "dashed" : "solid",
      label: edge.label,
      ...(back.has(index)
        ? {
            waypoints: [
              { x: gutter, y: from.y + from.height / 2 },
              { x: gutter, y: topLane },
              { x: rightGutter, y: topLane },
              { x: rightGutter, y: to.y + to.height / 2 },
            ],
          }
        : {}),
    };
  });
};

const prepareEdges = (
  diagram: IDiagramInput,
): Required<IDiagramInput>["edges"] =>
  (diagram.edges ?? []).map(edge => ({
    ...edge,
    kind: edge.kind ?? "forward",
  })) as Required<IDiagramInput>["edges"];

const measureNodes = (
  diagram: IDiagramInput,
  diagramId: string,
  keys: string[],
  resolved: ReturnType<typeof resolveKind>[],
  ranks: Map<string, number>,
): IMeasured[] =>
  diagram.nodes.map((node, index) => {
    const info = resolved[index]!;
    const style = SHAPES[info.kind];
    const measured = measureNode(info.kind, node.text);
    return {
      id: `${diagramId}/${keys[index]}`,
      nodeId: keys[index]!,
      kind: info.kind,
      text: `${style.prefix ?? ""}${node.text}`,
      shape: style.shape,
      color: style.color,
      width: measured.width,
      height: measured.height,
      rank: ranks.get(keys[index]!) ?? 0,
      x: 0,
      y: 0,
    };
  });

const rowsFor = (nodes: IMeasured[], layout: IDiagramLayout) => {
  if (layout === "column") return nodes.map(node => [node]);
  if (layout === "row") return [nodes];
  return groupRows(nodes);
};

const groupRows = (nodes: IMeasured[]) => {
  const rows: IMeasured[][] = [];
  for (const node of nodes) {
    (rows[node.rank] ??= []).push(node);
  }
  return rows.filter(Boolean);
};

const objectOf = (
  node: IMeasured,
  origin: { x: number; y: number },
): IObjectSpec => ({
  id: node.id,
  kind: node.shape,
  text: node.text,
  color: node.color,
  position: { x: origin.x + node.x, y: origin.y + node.y },
  size: { width: node.width, height: node.height },
  align: "center",
});

const provenanceFor = (
  diagram: IDiagramInput,
  diagramId: string,
): IProvenance | undefined =>
  diagram.state
    ? {
        state: diagram.state,
        proposalId: diagram.proposalId ?? `${diagramId}:proposal`,
        title: diagram.proposalTitle ?? diagram.title,
        note: diagram.proposalNote,
        source: "agent",
        updatedAt: Date.now(),
      }
    : undefined;

export const buildDiagram = (
  diagram: IDiagramInput,
  origin: { x: number; y: number } = { x: 0, y: 0 },
) => {
  if (diagram.nodes.length === 0) throw new Error("nodes must not be empty");
  if (diagram.nodes.length > 64)
    throw new Error("at most 64 nodes per diagram");
  const diagramId = sanitizeDiagramId(diagram.id);
  const keys = diagram.nodes.map(nodeKey);
  if (new Set(keys).size !== keys.length) throw new Error("duplicate node ids");
  const resolved = diagram.nodes.map(resolveKind);
  const edges = prepareEdges(diagram);
  const back = backEdges(keys, edges);
  const ranks = rankNodes(keys, edges, back);
  const nodes = measureNodes(diagram, diagramId, keys, resolved, ranks);
  const direction = diagram.direction ?? "TB";
  const layout = diagram.layout ?? "flow";
  const placed = placeRows(rowsFor(nodes, layout), direction);
  const connectors = buildConnectors(diagramId, nodes, edges, back, direction);
  const provenance = provenanceFor(diagram, diagramId);
  const withProvenance = <T extends { provenance?: IProvenance }>(item: T) =>
    provenance ? { ...item, provenance } : item;
  return {
    diagramId,
    scene: {
      objects: nodes.map(node => withProvenance(objectOf(node, origin))),
      connectors: connectors.map(withProvenance),
    } as IScene,
    resolved: nodes.map((node, index) => ({
      id: node.id,
      kind: node.kind,
      shape: node.shape,
      why: resolved[index]!.why,
    })),
    bounds: placed.bounds,
    nodes,
    back,
  };
};

const removeEntries = (
  snapshot: IBoardSnapshot,
  objectIds: Set<string>,
  connectorIds: Set<string>,
): IBoardSnapshot => {
  const objects = { ...snapshot.doc.objects };
  const sizes = { ...snapshot.doc.sizes };
  const positions = { ...snapshot.positions };
  for (const id of objectIds) {
    delete objects[id];
    delete sizes[id];
    delete positions[id];
  }
  const order = snapshot.doc.order.filter(id => !objectIds.has(id));
  const connectors = snapshot.doc.connectors.filter(
    connector =>
      !connectorIds.has(connector.id) &&
      !objectIds.has(connector.from.objectId) &&
      !objectIds.has(connector.to.objectId),
  );
  return {
    doc: { ...snapshot.doc, objects, sizes, order, connectors },
    positions,
  };
};

const staleEntries = (
  snapshot: IBoardSnapshot,
  diagramId: string,
  scene: IScene,
) => {
  const prefix = `${diagramId}/`;
  const keepObjects = new Set(scene.objects.map(object => object.id));
  const keepConnectors = new Set(scene.connectors.map(item => item.id));
  const objects = snapshot.doc.order.filter(
    id => id.startsWith(prefix) && !keepObjects.has(id),
  );
  const connectors = snapshot.doc.connectors
    .filter(
      connector =>
        connector.id.startsWith(prefix) && !keepConnectors.has(connector.id),
    )
    .map(connector => connector.id);
  if (diagramId.length === 0) return { objects: [], connectors: [] };
  return { objects, connectors };
};

export const applyDiagram = (
  snapshot: IBoardSnapshot,
  diagramId: string,
  scene: IScene,
  mode: IDiagramMode,
): IBoardSnapshot => {
  const prefix = `${diagramId}/`;
  if (mode === "replace") {
    const all = snapshot.doc.order.filter(id => id.startsWith(prefix));
    const connectors = snapshot.doc.connectors
      .filter(connector => connector.id.startsWith(prefix))
      .map(connector => connector.id);
    return applyScene(
      removeEntries(snapshot, new Set(all), new Set(connectors)),
      scene,
    );
  }
  const stale = staleEntries(snapshot, diagramId, scene);
  return applyScene(
    removeEntries(snapshot, new Set(stale.objects), new Set(stale.connectors)),
    scene,
  );
};

export const sanitizeDiagramId = (id?: string) =>
  (id ?? "diagram").replace(/[^a-zA-Z0-9_-]/g, "-");

export const diagramOrigin = (
  snapshot: IBoardSnapshot,
  diagramId: string,
  mode: IDiagramMode = "update",
) => {
  if (mode === "update") {
    const prefix = `${diagramId}/`;
    const ids = snapshot.doc.order.filter(id => id.startsWith(prefix));
    const positions = ids
      .map(id => snapshot.positions[id])
      .filter((point): point is { x: number; y: number } => Boolean(point));
    if (positions.length > 0) {
      return {
        x: Math.min(...positions.map(point => point.x)),
        y: Math.min(...positions.map(point => point.y)),
      };
    }
  }
  return originBelow(snapshot);
};

export const originBelow = (snapshot: IBoardSnapshot, gap = 80) => {
  let bottom = 0;
  for (const id of snapshot.doc.order) {
    const position = snapshot.positions[id];
    const size = snapshot.doc.sizes[id];
    if (!position || !size) continue;
    bottom = Math.max(bottom, position.y + size.height);
  }
  return { x: 0, y: bottom ? snapCoord(bottom + gap) : 0 };
};

const cleanId = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "-");

export const stableEdgeId = (diagramId: string, from: string, to: string) =>
  `${diagramId}/edge-${cleanId(from)}--${cleanId(to)}`;

const edgeEnds = (
  snapshot: IBoardSnapshot,
  edge: { from: string; to: string },
) => {
  const from = snapshot.positions[edge.from];
  const to = snapshot.positions[edge.to];
  const fromSize = snapshot.doc.sizes[edge.from];
  const toSize = snapshot.doc.sizes[edge.to];
  if (!from || !to || !fromSize || !toSize) {
    throw new Error(
      `edge references a missing object: ${edge.from} -> ${edge.to}`,
    );
  }
  return {
    from: { position: from, size: fromSize },
    to: { position: to, size: toSize },
  };
};

export const edgeConnector = (
  snapshot: IBoardSnapshot,
  edge: {
    id?: string;
    from: string;
    to: string;
    label?: string;
    kind?: "forward" | "back";
  },
  diagramId = "edge",
): IConnectorSpec => {
  const ends = edgeEnds(snapshot, edge);
  const sides = autoSides(ends.from, ends.to);
  const back = edge.kind === "back";
  return {
    id: edge.id ?? stableEdgeId(diagramId, edge.from, edge.to),
    from: { objectId: edge.from, side: back ? "e" : sides.from },
    to: { objectId: edge.to, side: back ? "e" : sides.to },
    join: "elbow",
    start: "none",
    end: "arrow",
    dash: back ? "dashed" : "solid",
    label: edge.label,
  };
};

export type IAlignAxis = "x" | "y";
export type IAlignMode = "center" | "start" | "end";

const alignTarget = (
  rects: Array<{
    position: { x: number; y: number };
    size: { width: number; height: number };
  }>,
  axis: IAlignAxis,
  mode: IAlignMode,
) => {
  const cross = (rect: (typeof rects)[number]) =>
    axis === "x"
      ? rect.position.x + rect.size.width / 2
      : rect.position.y + rect.size.height / 2;
  const start = (rect: (typeof rects)[number]) =>
    axis === "x" ? rect.position.x : rect.position.y;
  const end = (rect: (typeof rects)[number]) =>
    axis === "x"
      ? rect.position.x + rect.size.width
      : rect.position.y + rect.size.height;
  if (mode === "center") return Math.max(...rects.map(cross));
  if (mode === "start") return Math.min(...rects.map(start));
  return Math.max(...rects.map(end));
};

export const alignPositions = (
  snapshot: IBoardSnapshot,
  ids: string[],
  axis: IAlignAxis,
  mode: IAlignMode,
) => {
  const rects = ids
    .map(id => ({
      id,
      position: snapshot.positions[id],
      size: snapshot.doc.sizes[id],
    }))
    .filter(
      (
        rect,
      ): rect is {
        id: string;
        position: { x: number; y: number };
        size: { width: number; height: number };
      } => Boolean(rect.position && rect.size),
    );
  if (rects.length === 0) return {};
  const target = alignTarget(rects, axis, mode);
  return Object.fromEntries(
    rects.map(rect => {
      const size = axis === "x" ? rect.size.width : rect.size.height;
      const offset = mode === "center" ? size / 2 : mode === "end" ? size : 0;
      return [
        rect.id,
        axis === "x"
          ? { ...rect.position, x: Math.round(target - offset) }
          : { ...rect.position, y: Math.round(target - offset) },
      ];
    }),
  );
};

export const arrangePositions = (
  snapshot: IBoardSnapshot,
  ids: string[],
  layout: IDiagramLayout,
  direction: IDiagramDirection,
) => {
  const nodes: IMeasured[] = ids.map(id => ({
    id,
    nodeId: id,
    kind: "process",
    text: "",
    shape: "rect",
    color: "",
    width: snapshot.doc.sizes[id]?.width ?? 160,
    height: snapshot.doc.sizes[id]?.height ?? 64,
    rank: 0,
    x: 0,
    y: 0,
  }));
  const edges = snapshot.doc.connectors
    .filter(
      connector =>
        ids.includes(connector.from.objectId) &&
        ids.includes(connector.to.objectId),
    )
    .map(connector => ({
      from: connector.from.objectId,
      to: connector.to.objectId,
      kind: "forward" as const,
    }));
  const back = backEdges(ids, edges);
  const ranks = rankNodes(ids, edges, back);
  for (const node of nodes) node.rank = ranks.get(node.nodeId) ?? 0;
  placeRows(rowsFor(nodes, layout), direction);
  return Object.fromEntries(
    nodes.map(node => [node.id, { x: node.x, y: node.y }]),
  );
};

const rerouteScene = (
  objects: IObjectSpec[],
  connectors: IConnectorSpec[],
): IConnectorSpec[] => {
  const left = Math.min(...objects.map(object => object.position.x)) - 48;
  const right =
    Math.max(...objects.map(object => object.position.x + object.size.width)) +
    48;
  const top = Math.min(...objects.map(object => object.position.y)) - 48;
  return connectors.map(connector => {
    if (!connector.waypoints) return connector;
    const from = objects.find(object => object.id === connector.from.objectId);
    const to = objects.find(object => object.id === connector.to.objectId);
    if (!from || !to) return connector;
    return {
      ...connector,
      waypoints: [
        { x: left, y: from.position.y + from.size.height / 2 },
        { x: left, y: top },
        { x: right, y: top },
        { x: right, y: to.position.y + to.size.height / 2 },
      ],
    };
  });
};

export const applyDiagramPatch = (
  snapshot: IBoardSnapshot,
  diagramId: string,
  scene: IScene,
  prune: boolean,
): IBoardSnapshot => {
  const prefix = `${diagramId}/`;
  const existing = snapshot.doc.order.filter(id => id.startsWith(prefix));
  const points = existing
    .map(id => snapshot.positions[id])
    .filter((point): point is { x: number; y: number } => Boolean(point));
  const minX = points.length ? Math.min(...points.map(point => point.x)) : 0;
  const bottom = points.length
    ? Math.max(
        ...existing.map(
          id =>
            (snapshot.positions[id]?.y ?? 0) +
            (snapshot.doc.sizes[id]?.height ?? 0),
        ),
      )
    : 0;
  let cursor = bottom + 80;
  const objects = scene.objects.map(object => {
    const position = snapshot.positions[object.id];
    if (position) return { ...object, position };
    const placed = { x: minX, y: cursor };
    cursor += object.size.height + 40;
    return { ...object, position: placed };
  });
  const positioned: IScene = {
    objects,
    connectors: rerouteScene(objects, scene.connectors),
  };
  let next = applyScene(snapshot, positioned);
  if (prune) {
    const keep = new Set(positioned.objects.map(object => object.id));
    const keepEdges = new Set(positioned.connectors.map(item => item.id));
    const stale = snapshot.doc.order.filter(
      id => id.startsWith(prefix) && !keep.has(id),
    );
    const staleEdges = snapshot.doc.connectors
      .filter(
        connector =>
          connector.id.startsWith(prefix) && !keepEdges.has(connector.id),
      )
      .map(connector => connector.id);
    next = removeEntries(next, new Set(stale), new Set(staleEdges));
  }
  return next;
};
