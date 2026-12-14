import {
  createChange,
  createLasso,
  createMove,
  createSelection,
  createViewport,
  css,
  definePrimitive,
  live,
  type LassoDraft,
  type MoveDraft,
  type Viewport,
} from "@ui-sdk/core";
import type { IAgentAction } from "@uikit/protocol";
import { codeBlockHeight, countCodeLines, readCodeText } from "./code-text";
import { stickyHeightForText } from "./sticky-size";
import { arrangePositions, type ArrangeMode } from "./arrange";
import { sectionContents } from "./section";
import { boardInteraction } from "./interaction";
import {
  hasFormatting,
  measureTextHeight,
  measureTextWidth,
  sanitizeHtml,
} from "./rich-text";
import {
  boundsOf,
  createSeed,
  DEFAULT_SIZE,
  KIND_LABEL,
  loadSaved,
  MIN_SIZE,
  type BoardDoc,
  type BoardObject,
  type BoardSnapshot,
  type BoardStateDoc,
  COLORS,
  connectorStyle,
  EDGE_COLORS,
  canChangeFontSize,
  colorForKind,
  FONT_SIZES,
  fontSizeOf,
  isShapeColor,
  isStickerColor,
  isTextColor,
  type ColorId,
  type TextColorId,
  type ConnectorSide,
  type ConnectorStyle,
  type FontSize,
  type ObjectKind,
  type Point,
  type SavedViewport,
  type Tool,
} from "./model";

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

type ConnectDraft = {
  fromId: string;
  fromSide: ConnectorSide;
  x: number;
  y: number;
  targetId: string | null;
  targetSide: ConnectorSide | null;
};

type CreateDraft = {
  kind: ObjectKind;
  x: number;
  y: number;
  width: number;
  height: number;
};

type Box = { x: number; y: number; width: number; height: number };

type GapGuide = {
  axis: "x" | "y";
  gap: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

type GapCandidate = GapGuide & {
  before: Box;
  after: Box;
};

type ConnectDrop = {
  fromId: string;
  fromSide: ConnectorSide;
  x: number;
  y: number;
};

type ReconnectDraft = {
  id: string;
  end: "from" | "to";
  x: number;
  y: number;
  targetId: string | null;
  targetSide: ConnectorSide | null;
};

const SIDES: ConnectorSide[] = ["n", "e", "s", "w"];
const GRID = 8;
let lastTouchTap: { id: string; time: number } | null = null;
let touchPanMode = false;
const snap = (value: number) => Math.round(value / GRID) * GRID;
const snapUp = (value: number) => Math.ceil(value / GRID) * GRID;
const overlap = (a1: number, a2: number, b1: number, b2: number) =>
  Math.min(a2, b2) - Math.max(a1, b1);

const toolKind = (tool: Tool): ObjectKind | null => {
  if (tool === "sticky") return "sticky";
  if (tool === "text") return "text";
  return null;
};

const handleCursor: Record<ResizeHandle, string> = {
  nw: "nwse-resize",
  n: "ns-resize",
  ne: "nesw-resize",
  e: "ew-resize",
  se: "nwse-resize",
  s: "ns-resize",
  sw: "nesw-resize",
  w: "ew-resize",
};

const sidePoint = (
  box: { x: number; y: number; width: number; height: number },
  side: ConnectorSide,
): Point => {
  if (side === "n") return { x: box.x + box.width / 2, y: box.y };
  if (side === "s") return { x: box.x + box.width / 2, y: box.y + box.height };
  if (side === "e") return { x: box.x + box.width, y: box.y + box.height / 2 };
  return { x: box.x, y: box.y + box.height / 2 };
};

const sideNormal = (side: ConnectorSide): Point => {
  if (side === "n") return { x: 0, y: -1 };
  if (side === "s") return { x: 0, y: 1 };
  if (side === "e") return { x: 1, y: 0 };
  return { x: -1, y: 0 };
};

const curveControls = (
  a: Point,
  b: Point,
  fromNormal: Point,
  toNormal: Point | null,
) => {
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  const bend = Math.max(36, Math.min(180, distance * 0.45));
  return {
    c1: {
      x: a.x + fromNormal.x * bend,
      y: a.y + fromNormal.y * bend,
    },
    c2: toNormal
      ? { x: b.x + toNormal.x * bend, y: b.y + toNormal.y * bend }
      : b,
  };
};

const roundedPath = (points: Point[], radius = 8) => {
  const last = points[points.length - 1];
  if (points.length < 3) {
    return `M ${points[0].x} ${points[0].y} L ${last.x} ${last.y}`;
  }
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const point = points[index];
    const previous = points[index - 1];
    const next = points[index + 1];
    const inLength = Math.hypot(point.x - previous.x, point.y - previous.y);
    const outLength = Math.hypot(next.x - point.x, next.y - point.y);
    const corner = Math.min(radius, inLength / 2, outLength / 2);
    if (corner < 0.5) {
      d += ` L ${point.x} ${point.y}`;
      continue;
    }
    const startX = point.x + ((previous.x - point.x) / inLength) * corner;
    const startY = point.y + ((previous.y - point.y) / inLength) * corner;
    const endX = point.x + ((next.x - point.x) / outLength) * corner;
    const endY = point.y + ((next.y - point.y) / outLength) * corner;
    d += ` L ${startX} ${startY} Q ${point.x} ${point.y} ${endX} ${endY}`;
  }
  return `${d} L ${last.x} ${last.y}`;
};

const polylineMidpoint = (points: Point[]) => {
  const segments = points.slice(1).map((point, index) => {
    const previous = points[index];
    return {
      from: previous,
      to: point,
      length: Math.hypot(point.x - previous.x, point.y - previous.y),
    };
  });
  const total = segments.reduce((sum, segment) => sum + segment.length, 0);
  let remaining = total / 2;
  for (const segment of segments) {
    if (remaining <= segment.length && segment.length > 0) {
      const t = remaining / segment.length;
      return {
        x: segment.from.x + (segment.to.x - segment.from.x) * t,
        y: segment.from.y + (segment.to.y - segment.from.y) * t,
      };
    }
    remaining -= segment.length;
  }
  return points[points.length - 1];
};

const elbowPoints = (
  a: Point,
  b: Point,
  fromNormal: Point,
  toNormal: Point,
) => {
  const stub = 24;
  const a2 = {
    x: a.x + fromNormal.x * stub,
    y: a.y + fromNormal.y * stub,
  };
  const b2 = {
    x: b.x + toNormal.x * stub,
    y: b.y + toNormal.y * stub,
  };
  const fromHorizontal = Math.abs(fromNormal.x) > 0.5;
  const toHorizontal = Math.abs(toNormal.x) > 0.5;
  let points: Point[];
  if (fromHorizontal && toHorizontal) {
    const midX = (a2.x + b2.x) / 2;
    points = [a, a2, { x: midX, y: a2.y }, { x: midX, y: b2.y }, b2, b];
  } else if (!fromHorizontal && !toHorizontal) {
    const midY = (a2.y + b2.y) / 2;
    points = [a, a2, { x: a2.x, y: midY }, { x: b2.x, y: midY }, b2, b];
  } else if (fromHorizontal) {
    points = [a, a2, { x: a2.x, y: b2.y }, b2, b];
  } else {
    points = [a, a2, { x: b2.x, y: a2.y }, b2, b];
  }
  return points.filter(
    (point, index) =>
      index === 0 ||
      Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) >
        0.5,
  );
};

const simplifyRoute = (points: Point[]) => {
  const out: Point[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last && last.x === point.x && last.y === point.y) continue;
    out.push({ x: point.x, y: point.y });
  }
  let index = 1;
  while (index < out.length - 1) {
    const previous = out[index - 1];
    const point = out[index];
    const next = out[index + 1];
    if (
      (previous.x === point.x && point.x === next.x) ||
      (previous.y === point.y && point.y === next.y)
    ) {
      out.splice(index, 1);
    } else {
      index += 1;
    }
  }
  return out;
};

const trimTo = (from: Point, to: Point, amount: number): Point => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length <= 0.001) return { ...from };
  const step = Math.min(amount, length / 2);
  return {
    x: from.x + (dx / length) * step,
    y: from.y + (dy / length) * step,
  };
};

const curveSamples = (
  a: Point,
  c1: Point,
  c2: Point,
  b: Point,
  steps = 36,
): Point[] =>
  Array.from({ length: steps + 1 }, (_, index) => {
    const t = index / steps;
    const u = 1 - t;
    return {
      x:
        u * u * u * a.x +
        3 * u * u * t * c1.x +
        3 * u * t * t * c2.x +
        t * t * t * b.x,
      y:
        u * u * u * a.y +
        3 * u * u * t * c1.y +
        3 * u * t * t * c2.y +
        t * t * t * b.y,
    };
  });

const snapAngle = (origin: Point, point: Point): Point => {
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return point;
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return {
    x: origin.x + Math.cos(angle) * length,
    y: origin.y + Math.sin(angle) * length,
  };
};

const gapDeltaFor = (
  candidate: GapCandidate,
  proposed: Box,
  axis: "x" | "y",
): number | null => {
  const before = candidate.before;
  const after = candidate.after;
  let best: number | null = null;
  const consider = (target: number) => {
    const delta = target - (axis === "x" ? proposed.x : proposed.y);
    if (best === null || Math.abs(delta) < Math.abs(best)) best = delta;
  };
  if (axis === "x") {
    if (
      overlap(
        proposed.y,
        proposed.y + proposed.height,
        before.y,
        before.y + before.height,
      ) > 0
    ) {
      consider(before.x - candidate.gap - proposed.width);
    }
    if (
      overlap(
        proposed.y,
        proposed.y + proposed.height,
        after.y,
        after.y + after.height,
      ) > 0
    ) {
      consider(after.x + after.width + candidate.gap);
    }
  } else {
    if (
      overlap(
        proposed.x,
        proposed.x + proposed.width,
        before.x,
        before.x + before.width,
      ) > 0
    ) {
      consider(before.y - candidate.gap - proposed.height);
    }
    if (
      overlap(
        proposed.x,
        proposed.x + proposed.width,
        after.x,
        after.x + after.width,
      ) > 0
    ) {
      consider(after.y + after.height + candidate.gap);
    }
  }
  return best;
};

const objectAtPoint = (clientX: number, clientY: number) => {
  const element = document.elementFromPoint(clientX, clientY);
  const host = element?.closest("[data-object-id]");
  return host?.getAttribute("data-object-id") ?? null;
};

const focusCode = () => {
  const editor = document.querySelector<HTMLElement>(
    ".board-object[data-editing] .board-editor",
  );
  const code = editor?.querySelector("pre code");
  if (!editor || !code) return false;
  editor.focus();
  const range = document.createRange();
  range.selectNodeContents(code);
  range.collapse(false);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  return true;
};

const pruneGroups = (groups: BoardDoc["groups"] = [], removed: Set<string>) =>
  groups
    .map(group => ({
      ...group,
      objectIds: group.objectIds.filter(item => !removed.has(item)),
    }))
    .filter(group => group.objectIds.length > 1);

const snapImageSize = (width: number, height: number) => ({
  width: Math.max(40, snap(width)),
  height: Math.max(40, snap(height)),
});

const suppressNextClick = () => {
  const stop = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    window.removeEventListener("click", stop, true);
  };
  window.addEventListener("click", stop, true);
  window.setTimeout(() => {
    window.removeEventListener("click", stop, true);
  }, 0);
};

const doglegStart = (route: Point[], horizontal: boolean, target: number) => {
  const start = route[0];
  const next = route[1];
  if (horizontal) {
    const direction = Math.sign(next.x - start.x) || 1;
    const stub = Math.min(24, Math.abs(next.x - start.x) / 2);
    const a = {
      x: snap(start.x + direction * stub),
      y: start.y,
    };
    const b = { x: a.x, y: target };
    const c = { x: next.x, y: target };
    return [start, a, b, c, ...route.slice(1)];
  }
  const direction = Math.sign(next.y - start.y) || 1;
  const stub = Math.min(24, Math.abs(next.y - start.y) / 2);
  const a = {
    x: start.x,
    y: snap(start.y + direction * stub),
  };
  const b = { x: target, y: a.y };
  const c = { x: target, y: next.y };
  return [start, a, b, c, ...route.slice(1)];
};

const doglegEnd = (route: Point[], horizontal: boolean, target: number) => {
  const end = route[route.length - 1];
  const previous = route[route.length - 2];
  if (horizontal) {
    const direction = Math.sign(end.x - previous.x) || 1;
    const stub = Math.min(24, Math.abs(end.x - previous.x) / 2);
    const a = { x: previous.x, y: target };
    const b = { x: snap(end.x - direction * stub), y: target };
    const c = { x: b.x, y: end.y };
    return [...route.slice(0, -1), a, b, c, end];
  }
  const direction = Math.sign(end.y - previous.y) || 1;
  const stub = Math.min(24, Math.abs(end.y - previous.y) / 2);
  const a = { x: target, y: previous.y };
  const b = { x: target, y: snap(end.y - direction * stub) };
  const c = { x: end.x, y: b.y };
  return [...route.slice(0, -1), a, b, c, end];
};

const curvePath = (
  a: Point,
  b: Point,
  fromNormal: Point,
  toNormal: Point | null,
) => {
  const { c1, c2 } = curveControls(a, b, fromNormal, toNormal);
  return `M ${a.x} ${a.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${b.x} ${b.y}`;
};

const normalizeRoute = (
  input: Point[],
  startNormal: Point,
  endNormal: Point,
) => {
  if (input.length < 2) return input;
  const route = input.map(point => ({ ...point }));
  const start = route[0];
  const end = route[route.length - 1];
  if (startNormal.x !== 0 && route[1].y !== start.y) {
    route.splice(1, 0, {
      x: start.x + startNormal.x * 24,
      y: start.y,
    });
  } else if (startNormal.y !== 0 && route[1].x !== start.x) {
    route.splice(1, 0, {
      x: start.x,
      y: start.y + startNormal.y * 24,
    });
  }
  const lastIndex = route.length - 1;
  if (endNormal.x !== 0 && route[lastIndex - 1].y !== end.y) {
    route.splice(lastIndex, 0, {
      x: end.x + endNormal.x * 24,
      y: end.y,
    });
  } else if (endNormal.y !== 0 && route[lastIndex - 1].x !== end.x) {
    route.splice(lastIndex, 0, {
      x: end.x,
      y: end.y + endNormal.y * 24,
    });
  }
  const out: Point[] = [route[0]];
  for (let index = 1; index < route.length; index += 1) {
    const point = route[index];
    const previous = out[out.length - 1];
    if (previous.x !== point.x && previous.y !== point.y) {
      const before = out[out.length - 2];
      const horizontal = before ? before.y === previous.y : startNormal.x !== 0;
      out.push(
        horizontal
          ? { x: point.x, y: previous.y }
          : { x: previous.x, y: point.y },
      );
    }
    out.push(point);
  }
  return simplifyRoute(out);
};

const customElbowRoute = (
  start: Point,
  end: Point,
  startNormal: Point,
  endNormal: Point,
  waypoints: Point[] | undefined,
) => {
  const base =
    waypoints === undefined
      ? [
          start,
          ...elbowPoints(start, end, startNormal, endNormal).slice(1, -1),
          end,
        ]
      : [start, ...waypoints, end];
  return normalizeRoute(base, startNormal, endNormal);
};

const sanitizeRemoteDoc = (doc: BoardDoc): BoardDoc => {
  const next = structuredClone(doc);
  for (const object of Object.values(next.objects)) {
    if (!object.html) continue;
    const clean = sanitizeHtml(object.html);
    object.html = hasFormatting(clean) ? clean : undefined;
  }
  return next;
};

const boardPrimitive = definePrimitive({
  name: "board",
  state: () => {
    const restored: (BoardStateDoc & { viewport?: SavedViewport }) | null =
      loadSaved();
    if (restored) {
      for (const object of Object.values(restored.doc.objects)) {
        if (!object.html) continue;
        const clean = sanitizeHtml(object.html);
        object.html = hasFormatting(clean) ? clean : undefined;
        if (
          object.kind === "text" &&
          object.autoWidth &&
          object.html &&
          /<pre[\s>]/i.test(object.html)
        ) {
          object.autoWidth = false;
          const size = restored.doc.sizes[object.id];
          if (size) size.width = Math.max(424, size.width);
        }
      }
    }
    const seed = createSeed();
    const storedTheme =
      typeof localStorage !== "undefined" &&
      localStorage.getItem("uikit-board-theme") === "dark"
        ? "dark"
        : "light";
    return {
      theme: storedTheme as "light" | "dark",
      viewport: (restored?.viewport ?? {
        x: 0,
        y: 0,
        zoom: 1,
      }) as Viewport,
      doc: restored?.doc ?? seed.doc,
      positions: restored?.positions ?? seed.positions,
      selected: [] as string[],
      selectedConnector: null as string | null,
      connecting: null as ConnectDraft | null,
      connectDrop: null as ConnectDrop | null,
      reconnecting: null as ReconnectDraft | null,
      pathSnap: null as { axis: "x" | "y"; value: number } | null,
      guides: null as { x: number | null; y: number | null } | null,
      gapGuides: [] as GapGuide[],
      creating: null as CreateDraft | null,
      editing: null as string | null,
      tool: "select" as Tool,
      moving: null as MoveDraft | null,
      settling: null as MoveDraft | null,
      lasso: null as LassoDraft | null,
      history: { past: 0, future: 0 },
      needsFit: !restored?.viewport,
    };
  },
  live: ["viewport", "moving", "settling", "positions", "guides", "gapGuides"],
  api: context => {
    const change = createChange(context);
    const store = context.store;
    const past: BoardSnapshot[] = [];
    const future: BoardSnapshot[] = [];
    let nextId = 1;
    for (const id of Object.keys(store.get().doc.objects)) {
      const match = /^o-(\d+)$/.exec(id);
      if (match) nextId = Math.max(nextId, Number(match[1]) + 1);
    }
    let nextConnectorId = 1;
    for (const connector of store.get().doc.connectors) {
      const match = /^c-(\d+)$/.exec(connector.id);
      if (match)
        nextConnectorId = Math.max(nextConnectorId, Number(match[1]) + 1);
    }
    let nextGroupId = 1;
    for (const group of store.get().doc.groups ?? []) {
      const match = /^g-(\d+)$/.exec(group.id);
      if (match) nextGroupId = Math.max(nextGroupId, Number(match[1]) + 1);
    }
    let shiftHeld = false;
    const trackShift = (event: KeyboardEvent | PointerEvent) => {
      shiftHeld = event.shiftKey;
    };
    const clearShift = () => {
      shiftHeld = false;
    };
    window.addEventListener("keydown", trackShift);
    window.addEventListener("keyup", trackShift);
    window.addEventListener("pointerdown", trackShift, true);
    window.addEventListener("blur", clearShift);
    context.onDestroy(() => {
      window.removeEventListener("keydown", trackShift);
      window.removeEventListener("keyup", trackShift);
      window.removeEventListener("pointerdown", trackShift, true);
      window.removeEventListener("blur", clearShift);
    });

    let moveHistoryPushed = false;
    let lastMoveDraft: MoveDraft | null = null;
    let dragStartPositions: Record<string, Point> | null = null;
    let settleFrame = 0;
    let editSnapshot: BoardSnapshot | null = null;
    let editHistoryPushed = false;
    let clipboard: {
      object: BoardObject;
      size: { width: number; height: number };
      position: Point;
    }[] = [];

    const viewport = createViewport(context, {
      key: "viewport",
      surface: () => context.element("frame") ?? null,
      minZoom: () => 0.02,
      maxZoom: () => 4,
    });

    const snapshot = (): BoardSnapshot => {
      const state = store.get();
      return {
        doc: structuredClone(state.doc),
        positions: structuredClone(state.positions),
        selected: [...state.selected],
      };
    };

    const syncHistory = () => {
      change(
        "history",
        { past: past.length, future: future.length },
        { reason: "history" },
      );
    };

    const pushSnapshot = (entry: BoardSnapshot) => {
      past.push(entry);
      if (past.length > 100) past.shift();
      future.length = 0;
      syncHistory();
    };

    const pushHistory = () => pushSnapshot(snapshot());

    const restore = (entry: BoardSnapshot) => {
      change("doc", entry.doc, { reason: "history" });
      change("positions", entry.positions, { reason: "history" });
      change("selected", entry.selected, { reason: "history" });
      const currentConnector = store.get().selectedConnector;
      change(
        "selectedConnector",
        currentConnector &&
          entry.doc.connectors.some(
            connector => connector.id === currentConnector,
          )
          ? currentConnector
          : null,
        { reason: "history" },
      );
      change("connecting", null, { reason: "history" });
      change("connectDrop", null, { reason: "history" });
      change("reconnecting", null, { reason: "history" });
      change("pathSnap", null, { reason: "history" });
      change("gapGuides", [], { reason: "history" });
      change("creating", null, { reason: "history" });
      change("settling", null, { reason: "history" });
      change("editing", null, { reason: "history" });
    };

    const undo = () => {
      if (!past.length) return;
      future.push(snapshot());
      restore(past.pop()!);
      syncHistory();
    };

    const redo = () => {
      if (!future.length) return;
      past.push(snapshot());
      restore(future.pop()!);
      syncHistory();
    };

    const fitAll = () => {
      const state = store.get();
      const bounds = boundsOf(state.doc.order, state.doc, state.positions);
      if (!bounds) {
        viewport.setViewport({ x: 0, y: 0, zoom: 1 }, { reason: "imperative" });
        return;
      }
      viewport.fit(
        {
          left: bounds.x,
          top: bounds.y,
          right: bounds.x + bounds.width,
          bottom: bounds.y + bounds.height,
        },
        { padding: 88 },
      );
    };

    const refreshNextIds = () => {
      for (const id of Object.keys(store.get().doc.objects)) {
        const match = /^o-(\d+)$/.exec(id);
        if (match) nextId = Math.max(nextId, Number(match[1]) + 1);
      }
      for (const connector of store.get().doc.connectors) {
        const match = /^c-(\d+)$/.exec(connector.id);
        if (match) {
          nextConnectorId = Math.max(nextConnectorId, Number(match[1]) + 1);
        }
      }
      for (const group of store.get().doc.groups ?? []) {
        const match = /^g-(\d+)$/.exec(group.id);
        if (match) nextGroupId = Math.max(nextGroupId, Number(match[1]) + 1);
      }
    };

    const replaceSnapshot = (incoming: BoardStateDoc, fit = true) => {
      const doc = sanitizeRemoteDoc(incoming.doc);
      past.length = 0;
      future.length = 0;
      clipboard = [];
      syncHistory();
      change("doc", doc, { reason: "load" });
      change("positions", incoming.positions, { reason: "load" });
      change("selected", [], { reason: "load" });
      change("selectedConnector", null, { reason: "load" });
      change("editing", null, { reason: "load" });
      change("connecting", null, { reason: "load" });
      change("connectDrop", null, { reason: "load" });
      change("gapGuides", [], { reason: "load" });
      change("reconnecting", null, { reason: "load" });
      change("moving", null, { reason: "load" });
      change("settling", null, { reason: "load" });
      change("creating", null, { reason: "load" });
      change("needsFit", false, { reason: "load" });
      refreshNextIds();
      if (fit) fitAll();
    };

    const applyRemoteSnapshot = (incoming: BoardStateDoc) => {
      const current = store.get();
      const doc = sanitizeRemoteDoc(incoming.doc);
      if (
        JSON.stringify(current.doc) === JSON.stringify(doc) &&
        JSON.stringify(current.positions) === JSON.stringify(incoming.positions)
      ) {
        return;
      }
      change("doc", doc, { reason: "sync" });
      change("positions", incoming.positions, { reason: "sync" });
      change(
        "selected",
        current.selected.filter(id => Boolean(doc.objects[id])),
        { reason: "sync" },
      );
      change(
        "selectedConnector",
        current.selectedConnector &&
          doc.connectors.some(
            connector => connector.id === current.selectedConnector,
          )
          ? current.selectedConnector
          : null,
        { reason: "sync" },
      );
      change("editing", null, { reason: "sync" });
      refreshNextIds();
    };

    const center = () => {
      const frame = context.element("frame");
      if (!frame) return { x: 0, y: 0 };
      const rect = frame.getBoundingClientRect();
      return viewport.toCanvas(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
    };

    type BoardRenderState = ReturnType<typeof store.get>;

    const boxOf = (state: BoardRenderState, id: string) => {
      const position = state.positions[id];
      const size = state.doc.sizes[id];
      if (!position || !size) return null;
      const activeMove = state.moving ?? state.settling;
      let offset =
        activeMove && activeMove.keys.includes(id) ? activeMove : null;
      if (!state.moving && state.settling && offset && dragStartPositions) {
        const start = dragStartPositions[id];
        if (start && (position.x !== start.x || position.y !== start.y)) {
          offset = null;
        }
      }
      return {
        x: position.x + (offset?.dx ?? 0),
        y: position.y + (offset?.dy ?? 0),
        width: size.width,
        height: size.height,
      };
    };

    const applyWaypoints = (id: string, points: Point[]) => {
      const state = store.get();
      const connector = state.doc.connectors.find(item => item.id === id);
      if (!connector) return;
      change(
        "doc",
        {
          ...state.doc,
          connectors: state.doc.connectors.map(item =>
            item.id === id ? { ...item, waypoints: points.slice(1, -1) } : item,
          ),
        },
        { reason: "path" },
      );
    };

    const arrowInset = 10;

    const connectorPoints = (
      state: BoardRenderState,
      connector: BoardRenderState["doc"]["connectors"][number],
    ) => {
      const from = boxOf(state, connector.from.objectId);
      const to = boxOf(state, connector.to.objectId);
      if (!from || !to) return null;
      const draft =
        state.reconnecting?.id === connector.id ? state.reconnecting : null;
      if (!draft) {
        return {
          a: sidePoint(from, connector.from.side),
          b: sidePoint(to, connector.to.side),
          fromNormal: sideNormal(connector.from.side),
          toNormal: sideNormal(connector.to.side),
        };
      }
      const target = draft.targetId ? boxOf(state, draft.targetId) : null;
      if (draft.end === "from") {
        return {
          a:
            target && draft.targetSide
              ? sidePoint(target, draft.targetSide)
              : { x: draft.x, y: draft.y },
          b: sidePoint(to, connector.to.side),
          fromNormal: sideNormal(
            target && draft.targetSide ? draft.targetSide : connector.from.side,
          ),
          toNormal: sideNormal(connector.to.side),
        };
      }
      return {
        a: sidePoint(from, connector.from.side),
        b:
          target && draft.targetSide
            ? sidePoint(target, draft.targetSide)
            : { x: draft.x, y: draft.y },
        fromNormal: sideNormal(connector.from.side),
        toNormal: sideNormal(
          target && draft.targetSide ? draft.targetSide : connector.to.side,
        ),
      };
    };

    const obstacleBoxes = (
      state: BoardRenderState,
      connector: BoardRenderState["doc"]["connectors"][number],
      pad: number,
      includeEndpoints = false,
    ) => {
      const boxes: Box[] = [];
      for (const id of state.doc.order) {
        if (!includeEndpoints && (id === connector.from.objectId || id === connector.to.objectId)) continue;
        const object = state.doc.objects[id];
        if (!object || object.hidden) continue;
        const box = boxOf(state, id);
        if (!box) continue;
        boxes.push({
          x: box.x - pad,
          y: box.y - pad,
          width: box.width + pad * 2,
          height: box.height + pad * 2,
        });
      }
      return boxes;
    };

    const rectsOverlap = (a: Box, b: Box) =>
      a.x < b.x + b.width &&
      a.x + a.width > b.x &&
      a.y < b.y + b.height &&
      a.y + a.height > b.y;

    const pointInBox = (point: Point, box: Box) =>
      point.x > box.x &&
      point.x < box.x + box.width &&
      point.y > box.y &&
      point.y < box.y + box.height;

    const segmentHitsBox = (a: Point, b: Point, box: Box) => {
      const minX = Math.min(a.x, b.x);
      const maxX = Math.max(a.x, b.x);
      const minY = Math.min(a.y, b.y);
      const maxY = Math.max(a.y, b.y);
      if (maxX <= box.x || minX >= box.x + box.width) return false;
      if (maxY <= box.y || minY >= box.y + box.height) return false;
      if (a.x === b.x) return a.x > box.x && a.x < box.x + box.width;
      if (a.y === b.y) return a.y > box.y && a.y < box.y + box.height;
      return true;
    };

    const routeHitsBoxes = (points: Point[], boxes: Box[]) => {
      for (let index = 1; index < points.length; index += 1) {
        for (const box of boxes) {
          if (segmentHitsBox(points[index - 1], points[index], box)) return true;
        }
      }
      return false;
    };

    const obstacleRoute = (
      state: BoardRenderState,
      connector: BoardRenderState["doc"]["connectors"][number],
      a: Point,
      b: Point,
      fromNormal: Point,
      toNormal: Point,
      obstacles: Box[],
    ): Point[] | null => {
      const stub = 24;
      const a2 = { x: a.x + fromNormal.x * stub, y: a.y + fromNormal.y * stub };
      const b2 = { x: b.x + toNormal.x * stub, y: b.y + toNormal.y * stub };
      const minX = Math.min(a2.x, b2.x) - 280;
      const maxX = Math.max(a2.x, b2.x) + 280;
      const minY = Math.min(a2.y, b2.y) - 280;
      const maxY = Math.max(a2.y, b2.y) + 280;
      const near = obstacles
        .filter(box => box.x < maxX && box.x + box.width > minX && box.y < maxY && box.y + box.height > minY)
        .slice(0, 32);
      if (near.length === 0) return null;
      const xs = [...new Set([a2.x, b2.x, (a2.x + b2.x) / 2, ...near.flatMap(box => [box.x, box.x + box.width])])].sort((x, y) => x - y);
      const ys = [...new Set([a2.y, b2.y, (a2.y + b2.y) / 2, ...near.flatMap(box => [box.y, box.y + box.height])])].sort((y, x) => y - x);
      const width = xs.length;
      const blocked = (point: Point) => near.some(box => pointInBox(point, box));
      const clear = (from: Point, to: Point) => !near.some(box => segmentHitsBox(from, to, box));
      const startIndex = ys.findIndex(y => y === a2.y) * width + xs.findIndex(x => x === a2.x);
      const endIndex = ys.findIndex(y => y === b2.y) * width + xs.findIndex(x => x === b2.x);
      if (startIndex < 0 || endIndex < 0) return null;
      const best = new Map<number, number>([[startIndex, 0]]);
      const previous = new Map<number, number>();
      const visited = new Set<number>();
      while (visited.size < xs.length * ys.length) {
        let current = -1;
        let cost = Infinity;
        for (const [index, value] of best) {
          if (!visited.has(index) && value < cost) {
            current = index;
            cost = value;
          }
        }
        if (current < 0 || current === endIndex) break;
        visited.add(current);
        const xIndex = current % width;
        const yIndex = Math.floor(current / width);
        const neighbors = [current - 1, current + 1, current - width, current + width];
        for (const next of neighbors) {
          if (next < 0 || next >= xs.length * ys.length || visited.has(next)) continue;
          const nextX = next % width;
          const nextY = Math.floor(next / width);
          if (Math.abs(nextX - xIndex) + Math.abs(nextY - yIndex) !== 1) continue;
          const from = { x: xs[xIndex], y: ys[yIndex] };
          const to = { x: xs[nextX], y: ys[nextY] };
          if (blocked(from) || blocked(to) || !clear(from, to)) continue;
          const nextCost = cost + Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
          if (nextCost < (best.get(next) ?? Infinity)) {
            best.set(next, nextCost);
            previous.set(next, current);
          }
        }
      }
      if (!best.has(endIndex) || !previous.has(endIndex)) return null;
      const path: Point[] = [];
      for (let index = endIndex; index !== startIndex; index = previous.get(index)!) {
        path.unshift({ x: xs[index % width], y: ys[Math.floor(index / width)] });
      }
      path.unshift(a2);
      return [a, ...simplifyRoute(path), b];
    };

    const routedGeometry = (route: Point[], style: ReturnType<typeof connectorStyle>) => {
      const linePoints = route.map(point => ({ ...point }));
      if (style.start === "arrow") linePoints[0] = trimTo(linePoints[0], linePoints[1], arrowInset);
      if (style.end === "arrow") {
        const last = linePoints.length - 1;
        linePoints[last] = trimTo(linePoints[last], linePoints[last - 1], arrowInset);
      }
      return {
        path: roundedPath(route),
        linePath: roundedPath(linePoints),
        mid: polylineMidpoint(route),
        points: route,
        samples: route,
      };
    };

    const connectorGeometry = (state: BoardRenderState, id: string) => {
      const connector = state.doc.connectors.find(item => item.id === id);
      if (!connector) return null;
      const points = connectorPoints(state, connector);
      if (!points) return null;
      const { a, b, fromNormal, toNormal } = points;
      const style = connectorStyle(connector);
      const obstacles = obstacleBoxes(state, connector, 12);
      const baseSamples =
        style.join === "straight"
          ? [a, b]
          : style.join === "elbow"
            ? customElbowRoute(a, b, fromNormal, toNormal, connector.waypoints)
            : (() => {
                const controls = curveControls(a, b, fromNormal, toNormal);
                return curveSamples(a, controls.c1, controls.c2, b);
              })();
      if (routeHitsBoxes(baseSamples, obstacles)) {
        const route = obstacleRoute(state, connector, a, b, fromNormal, toNormal, obstacles);
        if (route) return routedGeometry(route, style);
      }
      if (style.join === "straight") {
        const lineA = style.start === "arrow" ? trimTo(a, b, arrowInset) : a;
        const lineB = style.end === "arrow" ? trimTo(b, a, arrowInset) : b;
        return {
          path: `M ${a.x} ${a.y} L ${b.x} ${b.y}`,
          linePath: `M ${lineA.x} ${lineA.y} L ${lineB.x} ${lineB.y}`,
          mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
          points: [a, b],
          samples: [a, b],
        };
      }
      if (style.join === "elbow") {
        const routePoints = customElbowRoute(
          a,
          b,
          fromNormal,
          toNormal,
          connector.waypoints,
        );
        const linePoints = routePoints.map(point => ({ ...point }));
        if (style.start === "arrow") {
          linePoints[0] = trimTo(linePoints[0], linePoints[1], arrowInset);
        }
        if (style.end === "arrow") {
          const last = linePoints.length - 1;
          linePoints[last] = trimTo(
            linePoints[last],
            linePoints[last - 1],
            arrowInset,
          );
        }
        return {
          path: roundedPath(routePoints),
          linePath: roundedPath(linePoints),
          mid: polylineMidpoint(routePoints),
          points: routePoints,
          samples: routePoints,
        };
      }
      const { c1, c2 } = curveControls(a, b, fromNormal, toNormal);
      const lineA = style.start === "arrow" ? trimTo(a, c1, arrowInset) : a;
      const lineB = style.end === "arrow" ? trimTo(b, c2, arrowInset) : b;
      return {
        path: `M ${a.x} ${a.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${b.x} ${b.y}`,
        linePath: `M ${lineA.x} ${lineA.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${lineB.x} ${lineB.y}`,
        mid: {
          x: (a.x + 3 * c1.x + 3 * c2.x + b.x) / 8,
          y: (a.y + 3 * c1.y + 3 * c2.y + b.y) / 8,
        },
        points: [a, b],
        samples: curveSamples(a, c1, c2, b),
      };
    };

    const connectorPath = (state: BoardRenderState, id: string) =>
      connectorGeometry(state, id)?.path ?? "";

    const connectorLinePath = (state: BoardRenderState, id: string) =>
      connectorGeometry(state, id)?.linePath ?? "";

    const connectorMidpoint = (state: BoardRenderState, id: string) =>
      connectorGeometry(state, id)?.mid ?? null;

    const connectorRoute = (state: BoardRenderState, id: string) =>
      connectorGeometry(state, id)?.points ?? [];

    const connectorLabelPoint = (
      state: BoardRenderState,
      id: string,
      at = 0.5,
    ) => {
      const connector = state.doc.connectors.find(item => item.id === id);
      const samples = connectorGeometry(state, id)?.samples ?? [];
      if (samples.length < 2) return null;
      const lengths = samples
        .slice(1)
        .map((point, index) =>
          Math.hypot(point.x - samples[index].x, point.y - samples[index].y),
        );
      const total = lengths.reduce((sum, length) => sum + length, 0);
      if (total <= 0.001) return samples[0];
      const pointAt = (fraction: number) => {
        let target = Math.min(0.95, Math.max(0.05, fraction)) * total;
        for (let index = 0; index < lengths.length; index += 1) {
          if (target <= lengths[index]) {
            const u = lengths[index] ? target / lengths[index] : 0;
            return {
              x: samples[index].x + (samples[index + 1].x - samples[index].x) * u,
              y: samples[index].y + (samples[index + 1].y - samples[index].y) * u,
            };
          }
          target -= lengths[index];
        }
        return samples[samples.length - 1];
      };
      if (!connector?.label) return pointAt(at);
      const width = Math.max(56, connector.label.length * 6.5 + 18);
      const height = 26;
      const boxes = obstacleBoxes(state, connector, 6, true);
      for (const candidate of [at, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
        const point = pointAt(candidate);
        const labelBox = {
          x: point.x - width / 2,
          y: point.y - height / 2,
          width,
          height,
        };
        if (!boxes.some(box => rectsOverlap(labelBox, box))) return point;
      }
      return pointAt(at);
    };

    const connectorLabelPosition = (
      state: BoardRenderState,
      id: string,
      point: Point,
    ) => {
      const samples = connectorGeometry(state, id)?.samples ?? [];
      if (samples.length < 2) return null;
      let travelled = 0;
      let total = 0;
      let best = { distance: Infinity, at: 0.5 };
      for (let index = 0; index < samples.length - 1; index += 1) {
        const a = samples[index];
        const b = samples[index + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        if (length <= 0.001) continue;
        const u = Math.max(
          0,
          Math.min(
            1,
            ((point.x - a.x) * dx + (point.y - a.y) * dy) / (length * length),
          ),
        );
        const x = a.x + dx * u;
        const y = a.y + dy * u;
        const distance = Math.hypot(point.x - x, point.y - y);
        if (distance < best.distance) {
          best = { distance, at: travelled + length * u };
        }
        travelled += length;
        total += length;
      }
      if (total <= 0.001) return 0.5;
      return Math.min(0.95, Math.max(0.05, best.at / total));
    };

    const draftPath = (state: BoardRenderState) => {
      const draft = state.connecting;
      if (!draft) return "";
      const from = boxOf(state, draft.fromId);
      if (!from) return "";
      const a = sidePoint(from, draft.fromSide);
      const target = draft.targetId ? boxOf(state, draft.targetId) : null;
      const b =
        target && draft.targetSide
          ? sidePoint(target, draft.targetSide)
          : { x: draft.x, y: draft.y };
      return curvePath(
        a,
        b,
        sideNormal(draft.fromSide),
        target && draft.targetSide ? sideNormal(draft.targetSide) : null,
      );
    };

    const nearestSideToPoint = (
      state: BoardRenderState,
      id: string,
      point: Point,
    ): ConnectorSide | null => {
      const box = boxOf(state, id);
      if (!box) return null;
      let best: ConnectorSide | null = null;
      let distance = Infinity;
      for (const side of SIDES) {
        const anchor = sidePoint(box, side);
        const next = Math.hypot(anchor.x - point.x, anchor.y - point.y);
        if (next < distance) {
          distance = next;
          best = side;
        }
      }
      return best;
    };

    const gapCandidates = (
      state: BoardRenderState,
      keys: string[],
    ): GapCandidate[] => {
      const boxes: Box[] = [];
      for (const id of state.doc.order) {
        if (keys.includes(id)) continue;
        const box = boundsOf([id], state.doc, state.positions);
        if (box) boxes.push(box);
      }
      const candidates: GapCandidate[] = [];
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i];
          const b = boxes[j];
          const yOverlap = overlap(a.y, a.y + a.height, b.y, b.y + b.height);
          if (yOverlap > 0) {
            const y = Math.max(a.y, b.y) + yOverlap / 2;
            if (a.x + a.width <= b.x) {
              candidates.push({
                axis: "x",
                gap: b.x - (a.x + a.width),
                x1: a.x + a.width,
                y1: y,
                x2: b.x,
                y2: y,
                before: a,
                after: b,
              });
            } else if (b.x + b.width <= a.x) {
              candidates.push({
                axis: "x",
                gap: a.x - (b.x + b.width),
                x1: b.x + b.width,
                y1: y,
                x2: a.x,
                y2: y,
                before: b,
                after: a,
              });
            }
          }
          const xOverlap = overlap(a.x, a.x + a.width, b.x, b.x + b.width);
          if (xOverlap > 0) {
            const x = Math.max(a.x, b.x) + xOverlap / 2;
            if (a.y + a.height <= b.y) {
              candidates.push({
                axis: "y",
                gap: b.y - (a.y + a.height),
                x1: x,
                y1: a.y + a.height,
                x2: x,
                y2: b.y,
                before: a,
                after: b,
              });
            } else if (b.y + b.height <= a.y) {
              candidates.push({
                axis: "y",
                gap: a.y - (b.y + b.height),
                x1: x,
                y1: b.y + b.height,
                x2: x,
                y2: a.y,
                before: b,
                after: a,
              });
            }
          }
        }
      }
      return candidates;
    };

    const gapSnap = (
      state: BoardRenderState,
      keys: string[],
      proposed: Box,
      threshold: number,
      axis: "x" | "y",
    ): { delta: number; guides: GapGuide[] } | null => {
      const candidates = gapCandidates(state, keys).filter(
        candidate => candidate.axis === axis,
      );
      let best: { delta: number; gap: number } | null = null;
      for (const candidate of candidates) {
        const delta = gapDeltaFor(candidate, proposed, axis);
        if (delta === null || Math.abs(delta) > threshold) continue;
        if (!best || Math.abs(delta) < Math.abs(best.delta)) {
          best = { delta, gap: candidate.gap };
        }
      }
      if (!best) return null;
      const guides = candidates
        .filter(candidate => Math.abs(candidate.gap - best!.gap) < 0.5)
        .map(({ axis: guideAxis, gap, x1, y1, x2, y2 }) => ({
          axis: guideAxis,
          gap,
          x1,
          y1,
          x2,
          y2,
        }));
      return { delta: best.delta, guides };
    };

    const addObject = (
      kind: ObjectKind,
      at?: Point,
      bounds?: { x: number; y: number; width: number; height: number },
      content?: {
        text?: string;
        html?: string;
        size?: { width: number; height: number };
        autoWidth?: boolean;
      },
    ) => {
      const state = store.get();
      editSnapshot = null;
      editHistoryPushed = false;
      const point = at ?? center();
      const base = DEFAULT_SIZE[kind];
      const rawSize = content?.size ?? base;
      let size =
        kind === "image"
          ? {
              width: Math.max(40, rawSize.width),
              height: Math.max(40, rawSize.height),
            }
          : {
              width: snap(rawSize.width),
              height: snap(rawSize.height),
            };
      let x: number;
      let y: number;
      if (bounds) {
        const minWidth = snap(MIN_SIZE[kind].width);
        const minHeight = snap(MIN_SIZE[kind].height);
        size = {
          width: Math.max(minWidth, snap(bounds.width)),
          height: Math.max(minHeight, snap(bounds.height)),
        };
        x = snap(bounds.x);
        y = snap(bounds.y);
      } else {
        x = snap(kind === "text" ? point.x : point.x - size.width / 2);
        y = snap(kind === "text" ? point.y - 16 : point.y - size.height / 2);
      }
      const id = `o-${nextId++}`;
      const object: BoardObject = {
        id,
        kind,
        text: content?.text ?? (kind === "section" ? "Section" : ""),
        html: content?.html,
        color: colorForKind(kind),
        autoWidth: content?.autoWidth ?? (kind === "text" ? true : undefined),
      };
      pushHistory();
      change(
        "doc",
        {
          ...state.doc,
          objects: { ...state.doc.objects, [id]: object },
          sizes: { ...state.doc.sizes, [id]: { ...size } },
          order:
            kind === "section"
              ? [id, ...state.doc.order]
              : [...state.doc.order, id],
        },
        { reason: "create" },
      );
      change(
        "positions",
        { ...state.positions, [id]: { x, y } },
        { reason: "create" },
      );
      change("selected", [id], { reason: "create" });
      change("selectedConnector", null, { reason: "create" });
      change("editing", kind === "image" || kind === "section" ? null : id, {
        reason: "create",
      });
      change("tool", "select", { reason: "create" });
    };

    const addCodeBlock = () => {
      addObject("text", undefined, undefined, {
        text: "",
        html: '<pre><code class="language-auto"></code></pre>',
        size: { width: 420, height: 180 },
        autoWidth: false,
      });

      requestAnimationFrame(() => {
        if (!focusCode()) requestAnimationFrame(focusCode);
      });
    };

    const removeObject = (id: string, recordHistory = true) => {
      const state = store.get();
      if (!state.doc.objects[id]) return;
      if (recordHistory) pushHistory();
      const objects = { ...state.doc.objects };
      const sizes = { ...state.doc.sizes };
      delete objects[id];
      delete sizes[id];
      const positions = { ...state.positions };
      delete positions[id];
      change(
        "doc",
        {
          ...state.doc,
          objects,
          sizes,
          connectors: state.doc.connectors.filter(
            connector =>
              connector.from.objectId !== id && connector.to.objectId !== id,
          ),
          order: state.doc.order.filter(key => key !== id),
          groups: pruneGroups(state.doc.groups, new Set([id])),
        },
        { reason: "delete" },
      );
      change("positions", positions, { reason: "delete" });
      change(
        "selected",
        state.selected.filter(key => key !== id),
        { reason: "delete" },
      );
      change("editing", state.editing === id ? null : state.editing, {
        reason: "delete",
      });
      if (state.selectedConnector) {
        change("selectedConnector", null, { reason: "delete" });
      }
    };

    const removeSelected = () => {
      const state = store.get();
      const ids = state.selected.filter(id => !state.doc.objects[id]?.locked);
      if (!ids.length) return;
      pushHistory();
      const objects = { ...state.doc.objects };
      const sizes = { ...state.doc.sizes };
      const positions = { ...state.positions };
      for (const id of ids) {
        delete objects[id];
        delete sizes[id];
        delete positions[id];
      }
      change(
        "doc",
        {
          ...state.doc,
          objects,
          sizes,
          connectors: state.doc.connectors.filter(
            connector =>
              !ids.includes(connector.from.objectId) &&
              !ids.includes(connector.to.objectId),
          ),
          order: state.doc.order.filter(id => !ids.includes(id)),
          groups: pruneGroups(state.doc.groups, new Set(ids)),
        },
        { reason: "delete" },
      );
      change("positions", positions, { reason: "delete" });
      change("selected", [], { reason: "delete" });
      change("selectedConnector", null, { reason: "delete" });
      change("editing", null, { reason: "delete" });
    };

    const groupSelection = () => {
      const state = store.get();
      if (state.selected.length < 2) return;
      pushHistory();
      const groups = pruneGroups(state.doc.groups, new Set(state.selected));
      groups.push({
        id: `g-${nextGroupId++}`,
        objectIds: [...state.selected],
      });
      change("doc", { ...state.doc, groups }, { reason: "group" });
    };

    const ungroupSelection = () => {
      const state = store.get();
      if (!state.doc.groups?.length) return;
      const groups = state.doc.groups.filter(
        group => !group.objectIds.some(id => state.selected.includes(id)),
      );
      if (groups.length === state.doc.groups.length) return;
      pushHistory();
      change("doc", { ...state.doc, groups }, { reason: "ungroup" });
    };

    const reorderSelection = (
      direction: "forward" | "front" | "backward" | "back",
    ) => {
      const state = store.get();
      if (!state.selected.length) return;
      const selected = new Set(state.selected);
      let order = [...state.doc.order];
      if (direction === "front") {
        order = [
          ...order.filter(id => !selected.has(id)),
          ...order.filter(id => selected.has(id)),
        ];
      } else if (direction === "back") {
        order = [
          ...order.filter(id => selected.has(id)),
          ...order.filter(id => !selected.has(id)),
        ];
      } else if (direction === "forward") {
        for (let i = order.length - 2; i >= 0; i -= 1) {
          if (selected.has(order[i]) && !selected.has(order[i + 1])) {
            [order[i], order[i + 1]] = [order[i + 1], order[i]];
          }
        }
      } else {
        for (let i = 1; i < order.length; i += 1) {
          if (selected.has(order[i]) && !selected.has(order[i - 1])) {
            [order[i], order[i - 1]] = [order[i - 1], order[i]];
          }
        }
      }
      if (order.every((id, index) => id === state.doc.order[index])) return;
      pushHistory();
      change("doc", { ...state.doc, order }, { reason: "reorder" });
    };

    const duplicateSelection = () => {
      const state = store.get();
      if (!state.selected.length) return;
      pushHistory();
      const objects = { ...state.doc.objects };
      const sizes = { ...state.doc.sizes };
      const positions = { ...state.positions };
      const order = [...state.doc.order];
      const clones: string[] = [];
      for (const id of state.doc.order) {
        if (!state.selected.includes(id)) continue;
        const source = state.doc.objects[id];
        const size = state.doc.sizes[id];
        const position = state.positions[id];
        if (!source || !size || !position) continue;
        const cloneId = `o-${nextId++}`;
        objects[cloneId] = { ...source, id: cloneId };
        sizes[cloneId] = { ...size };
        positions[cloneId] = {
          x: snap(position.x + 24),
          y: snap(position.y + 24),
        };
        order.push(cloneId);
        clones.push(cloneId);
      }
      if (!clones.length) return;
      change(
        "doc",
        { ...state.doc, objects, sizes, order },
        { reason: "duplicate" },
      );
      change("positions", positions, { reason: "duplicate" });
      change("selected", clones, { reason: "duplicate" });
      change("editing", null, { reason: "duplicate" });
    };

    const copySelection = () => {
      const state = store.get();
      if (!state.selected.length) return false;
      const bounds = boundsOf(state.selected, state.doc, state.positions);
      if (!bounds) return false;
      clipboard = state.selected.flatMap(id => {
        const object = state.doc.objects[id];
        const size = state.doc.sizes[id];
        const position = state.positions[id];
        if (!object || !size || !position) return [];
        return [
          {
            object,
            size,
            position: {
              x: position.x - bounds.x,
              y: position.y - bounds.y,
            },
          },
        ];
      });
      return clipboard.length > 0;
    };

    const paste = () => {
      if (!clipboard.length) return;
      const state = store.get();
      const at = center();
      const selectedBounds = boundsOf(
        state.selected,
        state.doc,
        state.positions,
      );
      const width = Math.max(
        ...clipboard.map(item => item.position.x + item.size.width),
      );
      const height = Math.max(
        ...clipboard.map(item => item.position.y + item.size.height),
      );
      const origin = selectedBounds
        ? { x: selectedBounds.x + 24, y: selectedBounds.y + 24 }
        : { x: at.x - width / 2, y: at.y - height / 2 };
      const objects = { ...state.doc.objects };
      const sizes = { ...state.doc.sizes };
      const positions = { ...state.positions };
      const order = [...state.doc.order];
      const pasted: string[] = [];
      for (const item of clipboard) {
        const id = `o-${nextId++}`;
        objects[id] = { ...item.object, id };
        sizes[id] = { ...item.size };
        positions[id] = {
          x: snap(origin.x + item.position.x),
          y: snap(origin.y + item.position.y),
        };
        order.push(id);
        pasted.push(id);
      }
      pushHistory();
      change(
        "doc",
        { ...state.doc, objects, sizes, order },
        { reason: "paste" },
      );
      change("positions", positions, { reason: "paste" });
      change("selected", pasted, { reason: "paste" });
      change("editing", null, { reason: "paste" });
    };

    const canPaste = () => clipboard.length > 0;

    const clearClipboard = () => {
      clipboard = [];
    };

    const addImage = (
      src: string,
      width: number,
      height: number,
      at?: Point,
      alt = "Image",
      icon = false,
    ) => {
      if (
        !/^data:image\/(?:png|jpeg|gif|webp|svg\+xml);/i.test(src) &&
        !/^\/api\/assets\/[^/]+\/[^/]+$/.test(src)
      ) {
        return;
      }
      const longest = Math.max(1, width, height);
      const scale = Math.min(1, 420 / longest);
      const displayWidth = Math.max(22, Math.round(width * scale));
      const displayHeight = Math.max(22, Math.round(height * scale));
      const chrome = icon ? 0 : 18;
      const size = snapImageSize(displayWidth + chrome, displayHeight + chrome);
      const safeAlt = alt
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;");
      addObject("image", at, undefined, {
        html: `<img src="${src}" alt="${safeAlt}"${icon ? ' data-icon="true"' : ""} />`,
        size,
      });
    };

    const normalizeImage = (
      id: string,
      naturalWidth: number,
      naturalHeight: number,
    ) => {
      if (!naturalWidth || !naturalHeight) return;
      const state = store.get();
      const object = state.doc.objects[id];
      const size = state.doc.sizes[id];
      const position = state.positions[id];
      if (object?.kind !== "image" || !size || !position) {
        return;
      }
      const chrome = 18;
      const contentWidth = Math.max(1, size.width - chrome);
      const contentHeight = Math.max(1, size.height - chrome);
      const imageAspect = naturalWidth / naturalHeight;
      const contentAspect = contentWidth / contentHeight;
      if (Math.abs(imageAspect - contentAspect) < 0.003) return;
      let nextContentWidth: number;
      let nextContentHeight: number;
      if (imageAspect < contentAspect) {
        nextContentHeight = contentHeight;
        nextContentWidth = contentHeight * imageAspect;
      } else {
        nextContentWidth = contentWidth;
        nextContentHeight = contentWidth / imageAspect;
      }
      const nextSize = snapImageSize(
        Math.round(nextContentWidth) + chrome,
        Math.round(nextContentHeight) + chrome,
      );
      const width = nextSize.width;
      const height = nextSize.height;
      if (
        Math.abs(width - size.width) < 0.5 &&
        Math.abs(height - size.height) < 0.5
      ) {
        return;
      }
      const x = snap(position.x + (size.width - width) / 2);
      const y = snap(position.y + (size.height - height) / 2);
      change(
        "doc",
        {
          ...state.doc,
          sizes: { ...state.doc.sizes, [id]: { width, height } },
        },
        { reason: "image" },
      );
      change(
        "positions",
        { ...state.positions, [id]: { x, y } },
        { reason: "image" },
      );
    };

    const setColor = (color: ColorId | TextColorId) => {
      const state = store.get();
      if (!state.selected.length) return;
      const objects = { ...state.doc.objects };
      let changed = false;
      for (const id of state.selected) {
        const object = objects[id];
        if (!object) continue;
        if (object.kind === "text") {
          if (!isTextColor(color) || object.textColor === color) continue;
          objects[id] = { ...object, textColor: color };
        } else if (object.kind === "sticky") {
          if (!isStickerColor(color) || object.color === color) continue;
          objects[id] = { ...object, color };
        } else if (object.kind !== "image") {
          if (!isShapeColor(color) || object.color === color) continue;
          objects[id] = { ...object, color };
        } else {
          continue;
        }
        changed = true;
      }
      if (!changed) return;
      pushHistory();
      change("doc", { ...state.doc, objects }, { reason: "style" });
    };

    const setTitle = (title: string) => {
      const state = store.get();
      const next = title.trim();
      if (!next || next === state.doc.title) return;
      pushHistory();
      change("doc", { ...state.doc, title: next }, { reason: "title" });
    };

    const toggleTheme = () => {
      const next = store.get().theme === "dark" ? "light" : "dark";
      try {
        localStorage.setItem("uikit-board-theme", next);
      } catch {
        // Theme is a local preference; storage can be unavailable.
      }
      change("theme", next, { reason: "theme" });
    };

    const setAlign = (align: "left" | "center" | "right") => {
      const state = store.get();
      if (!state.selected.length) return;
      const objects = { ...state.doc.objects };
      let changed = false;
      for (const id of state.selected) {
        const object = objects[id];
        if (!object) continue;
        const current =
          object.align ??
          (object.kind === "sticky" || object.kind === "text"
            ? "left"
            : "center");
        if (current === align) continue;
        objects[id] = { ...object, align };
        changed = true;
      }
      if (!changed) return;
      pushHistory();
      change("doc", { ...state.doc, objects }, { reason: "style" });
    };

    const setFontSize = (fontSize: FontSize) => {
      const state = store.get();
      if (!state.selected.length) return;
      const objects = { ...state.doc.objects };
      const sizes = { ...state.doc.sizes };
      let changed = false;
      for (const id of state.selected) {
        const object = objects[id];
        if (!object || !canChangeFontSize(object)) continue;
        if (fontSizeOf(object) === fontSize) continue;
        objects[id] = { ...object, fontSize };
        if (object.kind === "text" && object.autoWidth) {
          const current = sizes[id];
          if (current) {
            const size = FONT_SIZES[fontSize].px;
            const width = measureTextWidth(object.html, object.text, size);
            const height = measureTextHeight(
              object.html,
              object.text,
              width,
              size,
            );
            sizes[id] = {
              width: Math.max(40, snapUp(width)),
              height: Math.max(24, snapUp(height)),
            };
          }
        }
        changed = true;
      }
      if (!changed) return;
      pushHistory();
      change("doc", { ...state.doc, objects, sizes }, { reason: "style" });
    };

    const beginEdit = (id: string) => {
      if (store.get().doc.objects[id]?.locked) return;
      const state = store.get();
      const target = state.doc.objects[id];
      if (!target || target.kind === "image") return;
      if (state.editing === id) return;
      change("selected", [id], { reason: "edit" });
      change("selectedConnector", null, { reason: "edit" });
      editSnapshot = snapshot();
      editHistoryPushed = false;
      change("editing", id, { reason: "edit" });
      if (state.tool !== "select") {
        change("tool", "select", { reason: "edit" });
      }
    };

    const fitStickyHeight = (id: string, text: string, html: string) => {
      const state = store.get();
      const object = state.doc.objects[id];
      const currentSize = state.doc.sizes[id];
      if (!object || object.kind !== "sticky" || !currentSize) return;
      const normalized = text.replace(/\u00a0/g, " ").replace(/\u200b/g, "");
      const sanitized = sanitizeHtml(html);
      const rich = hasFormatting(sanitized) ? sanitized : undefined;
      const height = stickyHeightForText(
        rich,
        normalized,
        currentSize.width,
        FONT_SIZES[fontSizeOf(object)].px,
        measureTextHeight,
      );
      if (Math.abs(height - currentSize.height) < 0.5) return;
      change(
        "doc",
        {
          ...state.doc,
          sizes: {
            ...state.doc.sizes,
            [id]: { ...currentSize, height },
          },
        },
        { reason: "edit" },
      );
    };

    const commitText = (
      id: string,
      text: string,
      html: string,
      height?: number,
    ) => {
      const state = store.get();
      const object = state.doc.objects[id];
      if (!object) {
        change("editing", null, { reason: "edit" });
        return;
      }
      const normalized = text.replace(/\u00a0/g, " ").replace(/\u200b/g, "");
      const sanitized = sanitizeHtml(html);
      if (
        object.kind === "text" &&
        !normalized.trim() &&
        !hasFormatting(sanitized)
      ) {
        if (!editHistoryPushed && editSnapshot) {
          pushSnapshot(editSnapshot);
        }
        removeObject(id, false);
        editSnapshot = null;
        editHistoryPushed = false;
        return;
      }
      const rich = hasFormatting(sanitized) ? sanitized : undefined;
      const hasCode = !!rich && /<pre[\s>]/i.test(rich);
      let codeOnlyHeight: number | null = null;
      if (rich) {
        const template = document.createElement("template");
        template.innerHTML = rich;
        const only = template.content.children[0];
        if (template.content.children.length === 1 && only?.tagName === "PRE") {
          const code = only.querySelector("code");
          if (code) {
            codeOnlyHeight = codeBlockHeight(
              countCodeLines(readCodeText(code)),
            );
          }
        }
      }
      const currentSize = state.doc.sizes[id];
      let nextSize = currentSize;
      let nextObject: BoardObject = {
        ...object,
        text: normalized,
        html: rich,
      };
      if (height && currentSize) {
        if (object.kind === "text") {
          if (object.autoWidth && hasCode) {
            nextObject = { ...nextObject, autoWidth: false };
            nextSize = {
              width: snapUp(420),
              height: Math.max(
                MIN_SIZE.text.height,
                codeOnlyHeight ?? snapUp(height),
              ),
            };
          } else if (object.autoWidth) {
            const size = FONT_SIZES[fontSizeOf(object)].px;
            const width = measureTextWidth(rich, normalized, size);
            const measuredHeight = measureTextHeight(
              rich,
              normalized,
              width,
              size,
            );
            nextSize = {
              width: Math.max(40, snapUp(width)),
              height: Math.max(24, snapUp(measuredHeight)),
            };
          } else {
            nextSize = {
              ...currentSize,
              height: Math.max(
                MIN_SIZE.text.height,
                codeOnlyHeight ??
                  (hasCode ? Math.ceil(height) : snapUp(height)),
              ),
            };
          }
        } else if (object.kind === "sticky") {
          nextSize = {
            ...currentSize,
            height: stickyHeightForText(
              rich,
              normalized,
              currentSize.width,
              FONT_SIZES[fontSizeOf(object)].px,
              measureTextHeight,
            ),
          };
        }
      }
      const sizeChanged =
        !!currentSize &&
        !!nextSize &&
        (Math.abs(nextSize.width - currentSize.width) > 0.5 ||
          Math.abs(nextSize.height - currentSize.height) > 0.5);
      if (
        normalized === object.text &&
        rich === object.html &&
        nextObject.autoWidth === object.autoWidth &&
        !sizeChanged
      ) {
        change("editing", null, { reason: "edit" });
        editSnapshot = null;
        editHistoryPushed = false;
        return;
      }
      if (!editHistoryPushed && editSnapshot) {
        pushSnapshot(editSnapshot);
      }
      change(
        "doc",
        {
          ...state.doc,
          objects: {
            ...state.doc.objects,
            [id]: nextObject,
          },
          sizes: nextSize
            ? { ...state.doc.sizes, [id]: nextSize }
            : state.doc.sizes,
        },
        { reason: "edit" },
      );
      change("editing", null, { reason: "edit" });
      editSnapshot = null;
      editHistoryPushed = false;
    };

    const fitTextWidth = (id: string, text: string, html: string) => {
      const state = store.get();
      const object = state.doc.objects[id];
      const current = state.doc.sizes[id];
      if (!object || !current || object.kind !== "text" || !object.autoWidth) {
        return;
      }
      const normalized = text.replace(/\u00a0/g, " ").replace(/\u200b/g, "");
      const sanitized = sanitizeHtml(html);
      const rich = hasFormatting(sanitized) ? sanitized : undefined;
      if (/<pre[\s>]/i.test(sanitized)) return;
      const size = FONT_SIZES[fontSizeOf(object)].px;
      const width = measureTextWidth(rich, normalized, size);
      if (Math.abs(width - current.width) < 0.5) return;
      if (editSnapshot && !editHistoryPushed) {
        pushSnapshot(editSnapshot);
        editHistoryPushed = true;
      }
      change(
        "doc",
        {
          ...state.doc,
          sizes: { ...state.doc.sizes, [id]: { ...current, width } },
        },
        { reason: "edit" },
      );
    };

    const fitCodeHeight = (id: string, height: number) => {
      const state = store.get();
      const object = state.doc.objects[id];
      const current = state.doc.sizes[id];
      if (!object || !current || object.kind !== "text" || object.autoWidth) {
        return;
      }
      const nextHeight = Math.max(40, Math.ceil(height));
      if (Math.abs(nextHeight - current.height) < 0.5) return;
      change(
        "doc",
        {
          ...state.doc,
          sizes: {
            ...state.doc.sizes,
            [id]: { ...current, height: nextHeight },
          },
        },
        { reason: "edit" },
      );
    };

    const setCodeBlockMode = (id: string) => {
      const state = store.get();
      const object = state.doc.objects[id];
      const current = state.doc.sizes[id];
      if (!object || !current || object.kind !== "text" || !object.autoWidth) {
        return;
      }
      change(
        "doc",
        {
          ...state.doc,
          objects: {
            ...state.doc.objects,
            [id]: { ...object, autoWidth: false },
          },
          sizes: {
            ...state.doc.sizes,
            [id]: {
              width: snapUp(420),
              height: Math.max(180, current.height),
            },
          },
        },
        { reason: "edit" },
      );
    };

    const redrawScope = (ids: string[], mode: ArrangeMode = "left") => {
      const state = store.get();
      const positions = arrangePositions(ids, state.doc, state.positions, mode);
      if (!positions) return;
      pushHistory();
      change("positions", positions, { reason: "focus-redraw" });
    };

    const arrangeSelection = (mode: ArrangeMode) => {
      const state = store.get();
      const positions = arrangePositions(
        state.selected,
        state.doc,
        state.positions,
        mode,
      );
      if (!positions) return;
      pushHistory();
      change("positions", positions, { reason: "arrange" });
    };

    const updateWidget = (id: string, widget: NonNullable<BoardObject["widget"]>) => {
      const state = store.get();
      const object = state.doc.objects[id];
      if (!object) return;
      pushHistory();
      change(
        "doc",
        { ...state.doc, objects: { ...state.doc.objects, [id]: { ...object, widget } } },
        { reason: "editing" },
      );
    };

    const setProvenance = (next: "proposed" | "implemented") => {
      const state = store.get();
      const ids = new Set(state.selected);
      if (state.selectedConnector) ids.add(state.selectedConnector);
      if (!ids.size) return;
      const proposalId = `local-${Date.now().toString(36)}`;
      const now = Date.now();
      const objects = { ...state.doc.objects };
      const connectors = state.doc.connectors.map(connector => {
        const touchesSelection =
          ids.has(connector.id) ||
          ids.has(connector.from.objectId) ||
          ids.has(connector.to.objectId);
        if (!touchesSelection) return connector;
        return {
          ...connector,
          provenance: {
            state: next,
            proposalId,
            source: "user" as const,
            updatedAt: now,
          },
        };
      });
      let changed = false;
      for (const id of state.selected) {
        const object = objects[id];
        if (!object) continue;
        objects[id] = {
          ...object,
          provenance: {
            state: next,
            proposalId,
            source: "user",
            updatedAt: now,
          },
        };
        changed = true;
      }
      if (!changed) return;
      pushHistory();
      change(
        "doc",
        { ...state.doc, objects, connectors },
        {
          reason: "provenance",
        },
      );
    };

    const setLocked = (locked: boolean) => {
      const state = store.get();
      if (!state.selected.length) return;
      const objects = { ...state.doc.objects };
      const ids = [
        ...new Set(
          state.selected.flatMap(id =>
            objects[id]?.kind === "section"
              ? [id, ...sectionContents(id, state.doc, state.positions)]
              : [id],
          ),
        ),
      ];
      let changed = false;
      for (const id of ids) {
        const object = objects[id];
        if (!object || Boolean(object.locked) === locked) continue;
        objects[id] = { ...object, locked: locked || undefined };
        changed = true;
      }
      if (!changed) return;
      pushHistory();
      change("doc", { ...state.doc, objects }, { reason: "lock" });
    };

    const setHidden = (hidden: boolean) => {
      const state = store.get();
      if (!state.selected.length) return;
      const objects = { ...state.doc.objects };
      const ids = [
        ...new Set(
          state.selected.flatMap(id =>
            objects[id]?.kind === "section"
              ? [id, ...sectionContents(id, state.doc, state.positions)]
              : [id],
          ),
        ),
      ];
      let changed = false;
      for (const id of ids) {
        const object = objects[id];
        if (!object || Boolean(object.hidden) === hidden) continue;
        objects[id] = { ...object, hidden: hidden || undefined };
        changed = true;
      }
      if (!changed) return;
      pushHistory();
      change("doc", { ...state.doc, objects }, { reason: "hide" });
      if (hidden) change("selected", [], { reason: "hide" });
    };

    const showHidden = () => {
      const state = store.get();
      const objects = { ...state.doc.objects };
      let changed = false;
      for (const [id, object] of Object.entries(objects)) {
        if (!object.hidden) continue;
        objects[id] = { ...object, hidden: undefined };
        changed = true;
      }
      if (!changed) return;
      pushHistory();
      change("doc", { ...state.doc, objects }, { reason: "show-hidden" });
    };

    const beginSectionMove = (event: PointerEvent, id: string) => {
      const state = store.get();
      const object = state.doc.objects[id];
      const origin = state.positions[id];
      const size = state.doc.sizes[id];
      if (!object || object.locked || !origin || !size) return;
      event.preventDefault();
      event.stopPropagation();
      const ids = [
        id,
        ...sectionContents(id, state.doc, state.positions).filter(
          item => !state.doc.objects[item]?.locked,
        ),
      ];
      const starts = Object.fromEntries(
        ids.map(item => [item, { ...state.positions[item]! }]),
      );
      const startX = event.clientX;
      const startY = event.clientY;
      let moved = false;
      const onMove = (moveEvent: PointerEvent) => {
        if (
          !moved &&
          Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 4
        ) {
          return;
        }
        if (!moved) {
          pushHistory();
          moved = true;
        }
        const zoom = viewport.get().zoom || 1;
        const x = snap(origin.x + (moveEvent.clientX - startX) / zoom);
        const y = snap(origin.y + (moveEvent.clientY - startY) / zoom);
        const dx = x - origin.x;
        const dy = y - origin.y;
        const positions = { ...store.get().positions };
        for (const item of ids) {
          const start = starts[item];
          if (!start) continue;
          positions[item] = { x: start.x + dx, y: start.y + dy };
        }
        change("positions", positions, { reason: "move" });
      };
      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", cleanup);
      };
      const finish = () => {
        cleanup();
        suppressNextClick();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", cleanup);
      change("selected", [id], { reason: "select" });
    };

    const nudge = (key: string, dx: number, dy: number) => {
      const state = store.get();
      const ids = (
        state.selected.includes(key) && state.selected.length > 1
          ? state.selected
          : [key]
      ).filter(id => !state.doc.objects[id]?.locked);
      const positions = { ...state.positions };
      for (const id of ids) {
        const position = positions[id];
        if (!position) continue;
        positions[id] = {
          x: snap(position.x + dx),
          y: snap(position.y + dy),
        };
      }
      pushHistory();
      if (!state.selected.includes(key)) {
        change("selected", [key], { reason: "move-key" });
      }
      change("positions", positions, { reason: "move-key" });
    };

    const resizeImage = (
      id: string,
      handle: ResizeHandle,
      event: PointerEvent,
    ) => {
      const state = store.get();
      const position = state.positions[id];
      const size = state.doc.sizes[id];
      if (!position || !size) return;
      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const startY = event.clientY;
      const start = { ...position, ...size };
      const chrome = 18;
      const startWidth = Math.max(1, size.width - chrome);
      const startHeight = Math.max(1, size.height - chrome);
      const aspect = startWidth / startHeight;
      let pushed = false;
      const previousCursor = document.documentElement.style.cursor;
      const previousSelect = document.documentElement.style.userSelect;
      document.documentElement.style.cursor = handleCursor[handle];
      document.documentElement.style.userSelect = "none";

      const onMove = (moveEvent: PointerEvent) => {
        const zoom = store.get().viewport.zoom || 1;
        const dx = (moveEvent.clientX - startX) / zoom;
        const dy = (moveEvent.clientY - startY) / zoom;
        const proposedWidth = start.width + (handle.includes("e") ? dx : -dx);
        const proposedHeight = start.height + (handle.includes("s") ? dy : -dy);
        const contentWidth = Math.max(1, proposedWidth - chrome);
        const contentHeight = Math.max(1, proposedHeight - chrome);
        const scaleX = contentWidth / startWidth;
        const scaleY = contentHeight / startHeight;
        const dominant =
          Math.abs(scaleX - 1) >= Math.abs(scaleY - 1) ? scaleX : scaleY;
        const minScale = Math.max(22 / startWidth, 22 / startHeight);
        const scale = Math.max(minScale, dominant);
        const nextWidth = Math.round(startWidth * scale);
        const nextHeight = Math.max(22, Math.round(nextWidth / aspect));
        const nextSize = snapImageSize(nextWidth + chrome, nextHeight + chrome);
        const width = nextSize.width;
        const height = nextSize.height;
        const x = snap(
          handle.includes("w") ? start.x + start.width - width : start.x,
        );
        const y = snap(
          handle.includes("n") ? start.y + start.height - height : start.y,
        );
        if (!pushed) {
          pushHistory();
          pushed = true;
        }
        const current = store.get();
        change(
          "positions",
          { ...current.positions, [id]: { x, y } },
          { reason: "resize" },
        );
        change(
          "doc",
          {
            ...current.doc,
            sizes: {
              ...current.doc.sizes,
              [id]: { width, height },
            },
          },
          { reason: "resize" },
        );
      };

      const finish = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        document.documentElement.style.cursor = previousCursor;
        document.documentElement.style.userSelect = previousSelect;
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    };

    const resizeSelect = (handle: ResizeHandle, event: PointerEvent) => {
      const state = store.get();
      if (state.selected.length === 1) {
        const id = state.selected[0];
        const object = state.doc.objects[id];
        if (object?.kind === "image") {
          resizeImage(id, handle, event);
          return;
        }
      }
      if (!state.selected.length) return;
      const bounds = boundsOf(state.selected, state.doc, state.positions);
      if (!bounds) return;
      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const startY = event.clientY;
      const startBounds = { ...bounds };
      const items = state.selected.flatMap(id => {
        const position = state.positions[id];
        const size = state.doc.sizes[id];
        if (!position || !size) return [];
        return [{ id, ...position, ...size }];
      });
      let pushed = false;
      const previousCursor = document.documentElement.style.cursor;
      const previousSelect = document.documentElement.style.userSelect;
      document.documentElement.style.cursor = handleCursor[handle];
      document.documentElement.style.userSelect = "none";

      const onMove = (moveEvent: PointerEvent) => {
        const zoom = store.get().viewport.zoom || 1;
        const dx = (moveEvent.clientX - startX) / zoom;
        const dy = (moveEvent.clientY - startY) / zoom;
        let { x, y, width, height } = startBounds;
        if (handle.includes("e")) width = startBounds.width + dx;
        if (handle.includes("w")) {
          x = startBounds.x + dx;
          width = startBounds.width - dx;
        }
        if (handle.includes("s")) height = startBounds.height + dy;
        if (handle.includes("n")) {
          y = startBounds.y + dy;
          height = startBounds.height - dy;
        }
        const minWidth = 40;
        const minHeight = 40;
        if (width < minWidth) {
          if (handle.includes("w"))
            x = startBounds.x + startBounds.width - minWidth;
          width = minWidth;
        }
        if (height < minHeight) {
          if (handle.includes("n"))
            y = startBounds.y + startBounds.height - minHeight;
          height = minHeight;
        }
        x = snap(x);
        y = snap(y);
        width = Math.max(minWidth, snap(width));
        height = Math.max(minHeight, snap(height));
        const sx = width / startBounds.width;
        const sy = height / startBounds.height;
        const positions: Record<string, Point> = { ...store.get().positions };
        const sizes = { ...store.get().doc.sizes };
        for (const item of items) {
          positions[item.id] = {
            x: snap(x + (item.x - startBounds.x) * sx),
            y: snap(y + (item.y - startBounds.y) * sy),
          };
          sizes[item.id] = {
            width: Math.max(8, snap(item.width * sx)),
            height: Math.max(8, snap(item.height * sy)),
          };
        }
        if (!pushed) {
          pushHistory();
          pushed = true;
        }
        change("positions", positions, { reason: "resize" });
        const current = store.get();
        const objects = { ...current.doc.objects };
        for (const item of items) {
          const object = objects[item.id];
          if (object?.kind === "text" && object.autoWidth) {
            objects[item.id] = { ...object, autoWidth: false };
          }
          if (
            object?.kind === "sticky" &&
            (handle.includes("e") || handle.includes("w"))
          ) {
            const size = sizes[item.id];
            if (!size) continue;
            sizes[item.id] = {
              ...size,
              height: stickyHeightForText(
                object.html,
                object.text,
                size.width,
                FONT_SIZES[fontSizeOf(object)].px,
                measureTextHeight,
              ),
            };
          }
        }
        change("doc", { ...current.doc, sizes, objects }, { reason: "resize" });
      };

      const finish = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        document.documentElement.style.cursor = previousCursor;
        document.documentElement.style.userSelect = previousSelect;
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    };

    const move = createMove(context, {
      key: "positions",
      draft: "moving",
      set: (value, details) => {
        moveHistoryPushed = false;
        return change("positions", value, details);
      },
      group: key => {
        const selected = store.get().selected;
        return selected.includes(key) && selected.length > 1 ? selected : [key];
      },
      scale: () => store.get().viewport.zoom,
      // The snap callback already resolves grid/guide alignment; rounding the
      // committed offset again would knock it off the guide.
      step: () => 1,
      largeStep: () => GRID * 10,
      snap: ({ dx, dy }, { keys }) => {
        const state = store.get();
        const first = state.positions[keys[0]];
        if (!first) return { dx, dy };
        const moving = boundsOf(keys, state.doc, state.positions);
        if (!moving) return { dx, dy };
        const zoom = state.viewport.zoom || 1;
        const threshold = 6 / zoom;
        const proposed = {
          x: moving.x + dx,
          y: moving.y + dy,
          width: moving.width,
          height: moving.height,
        };
        const canvasCenter = center();
        const targetX: number[] = [canvasCenter.x];
        const targetY: number[] = [canvasCenter.y];
        for (const id of state.doc.order) {
          if (keys.includes(id)) continue;
          const bounds = boundsOf([id], state.doc, state.positions);
          if (!bounds) continue;
          targetX.push(
            bounds.x,
            bounds.x + bounds.width / 2,
            bounds.x + bounds.width,
          );
          targetY.push(
            bounds.y,
            bounds.y + bounds.height / 2,
            bounds.y + bounds.height,
          );
        }
        const movingX = [
          proposed.x,
          proposed.x + proposed.width / 2,
          proposed.x + proposed.width,
        ];
        const movingY = [
          proposed.y,
          proposed.y + proposed.height / 2,
          proposed.y + proposed.height,
        ];
        let bestX: { delta: number; guide: number } | null = null;
        let bestY: { delta: number; guide: number } | null = null;
        for (const target of targetX) {
          for (const line of movingX) {
            const delta = target - line;
            if (
              Math.abs(delta) <= threshold &&
              (!bestX || Math.abs(delta) < Math.abs(bestX.delta))
            ) {
              bestX = { delta, guide: target };
            }
          }
        }
        for (const target of targetY) {
          for (const line of movingY) {
            const delta = target - line;
            if (
              Math.abs(delta) <= threshold &&
              (!bestY || Math.abs(delta) < Math.abs(bestY.delta))
            ) {
              bestY = { delta, guide: target };
            }
          }
        }
        const gapX = gapSnap(state, keys, proposed, threshold, "x");
        const gapY = gapSnap(state, keys, proposed, threshold, "y");
        const useGapX =
          gapX !== null &&
          (bestX === null || Math.abs(gapX.delta) <= Math.abs(bestX.delta));
        const useGapY =
          gapY !== null &&
          (bestY === null || Math.abs(gapY.delta) <= Math.abs(bestY.delta));
        const nextDx = useGapX
          ? dx + gapX!.delta
          : bestX !== null
            ? dx + bestX.delta
            : snap(first.x + dx) - first.x;
        const nextDy = useGapY
          ? dy + gapY!.delta
          : bestY !== null
            ? dy + bestY.delta
            : snap(first.y + dy) - first.y;
        const guideX = useGapX ? null : (bestX?.guide ?? null);
        const guideY = useGapY ? null : (bestY?.guide ?? null);
        const gapGuides = [
          ...(useGapX ? gapX!.guides : []),
          ...(useGapY ? gapY!.guides : []),
        ];
        if (state.guides?.x !== guideX || state.guides?.y !== guideY) {
          change(
            "guides",
            guideX === null && guideY === null
              ? null
              : { x: guideX, y: guideY },
            { reason: "snap" },
          );
        }
        if (JSON.stringify(state.gapGuides) !== JSON.stringify(gapGuides)) {
          change("gapGuides", gapGuides, { reason: "snap" });
        }
        if (shiftHeld) {
          return Math.abs(nextDx) >= Math.abs(nextDy)
            ? { dx: nextDx, dy: 0 }
            : { dx: 0, dy: nextDy };
        }
        return { dx: nextDx, dy: nextDy };
      },
      onDraftChange: draft => {
        if (draft && !moveHistoryPushed) {
          pushHistory();
          moveHistoryPushed = true;
        }
        if (!draft) {
          moveHistoryPushed = false;
          change("guides", null, { reason: "snap" });
          if (store.get().gapGuides.length) {
            change("gapGuides", [], { reason: "snap" });
          }
        }
        if (draft) {
          if (settleFrame) {
            cancelAnimationFrame(settleFrame);
            settleFrame = 0;
          }
          if (!lastMoveDraft) {
            const current = store.get().positions;
            dragStartPositions = {};
            for (const key of draft.keys) {
              if (current[key]) {
                dragStartPositions[key] = { ...current[key] };
              }
            }
          }
          lastMoveDraft = draft;
          if (store.get().settling) {
            change("settling", null, { reason: "settle" });
          }
          return;
        }
        const last = lastMoveDraft;
        const start = dragStartPositions;
        lastMoveDraft = null;
        if (!last || (!last.dx && !last.dy) || !start) {
          dragStartPositions = null;
          return;
        }
        change("settling", last, { reason: "settle" });
        let frames = 0;
        const check = () => {
          const positions = store.get().positions;
          const moved = Object.keys(start).some(
            key =>
              positions[key] &&
              (positions[key].x !== start[key].x ||
                positions[key].y !== start[key].y),
          );
          frames += 1;
          if (moved || frames > 3) {
            settleFrame = 0;
            dragStartPositions = null;
            if (store.get().settling) {
              change("settling", null, { reason: "settle" });
            }
            return;
          }
          settleFrame = requestAnimationFrame(check);
        };
        settleFrame = requestAnimationFrame(check);
      },
      label: key => {
        const text = store.get().doc.objects[key]?.text.trim();
        return text
          ? text.slice(0, 40)
          : KIND_LABEL[store.get().doc.objects[key]?.kind ?? "text"];
      },
    });

    const selection = createSelection(context, {
      key: "selected",
      set: (value, details) => {
        if (store.get().selectedConnector) {
          change("selectedConnector", null, { reason: "select" });
        }
        return change("selected", value, details);
      },
      order: () => store.get().doc.order,
      multiple: () => true,
      selectable: key => key in store.get().doc.objects,
    });

    const lasso = createLasso(context, {
      slot: "object",
      draft: "lasso",
      selected: () => store.get().selected,
      set: (keys, details) => {
        if (store.get().selectedConnector) {
          change("selectedConnector", null, { reason: "select" });
        }
        return change("selected", keys, details);
      },
    });

    const groupForObject = (state: BoardRenderState, id: string) =>
      state.doc.groups?.find(group => group.objectIds.includes(id));

    const selectObject = (id: string) => {
      const state = store.get();
      const group = groupForObject(state, id);
      const ids = group
        ? group.objectIds.filter(item => Boolean(state.doc.objects[item]))
        : [id];
      if (state.selectedConnector) {
        change("selectedConnector", null, { reason: "select" });
      }
      change("selected", ids, { reason: "select" });
    };

    const toggleObject = (id: string) => {
      const state = store.get();
      const group = groupForObject(state, id);
      const ids = group
        ? group.objectIds.filter(item => Boolean(state.doc.objects[item]))
        : [id];
      const allSelected = ids.every(item => state.selected.includes(item));
      const selected = allSelected
        ? state.selected.filter(item => !ids.includes(item))
        : [...new Set([...state.selected, ...ids])];
      if (state.selectedConnector) {
        change("selectedConnector", null, { reason: "select" });
      }
      change("selected", selected, { reason: "select" });
    };

    const setTool = (tool: Tool) => {
      if (tool !== "select") {
        const state = store.get();
        if (state.editing) {
          const active = document.activeElement;
          if (active instanceof HTMLElement && active.isContentEditable) {
            active.blur();
          }
        }
        if (state.selected.length) {
          change("selected", [], { reason: "tool" });
        }
        if (state.selectedConnector) {
          change("selectedConnector", null, { reason: "tool" });
        }
        if (state.editing) {
          change("editing", null, { reason: "tool" });
        }
      }
      change("tool", tool, { reason: "tool" });
    };

    const clearSelectedConnector = () => {
      if (store.get().selectedConnector) {
        change("selectedConnector", null, { reason: "select" });
      }
    };

    const applyAgentActions = (actions: IAgentAction[]) => {
      const state = store.get();
      if (!actions.length) return;
      pushHistory();
      const objects = { ...state.doc.objects };
      const sizes = { ...state.doc.sizes };
      const positions = { ...state.positions };
      const order = [...state.doc.order];
      const connectors = [...state.doc.connectors];
      const groups = [...(state.doc.groups ?? [])];
      let title = state.doc.title;
      let connectorCounter = nextConnectorId;
      const add = (
        kind: "sticky" | "rect" | "ellipse" | "diamond",
        action: {
          id?: string;
          text?: string;
          x: number;
          y: number;
          width?: number;
          height?: number;
        },
      ) => {
        const size = {
          width: snap(action.width ?? DEFAULT_SIZE[kind].width),
          height: snap(action.height ?? DEFAULT_SIZE[kind].height),
        };
        const id =
          action.id && !objects[action.id] ? action.id : `o-${nextId++}`;
        objects[id] = {
          id,
          kind,
          text: action.text ?? "",
          color: colorForKind(kind),
        };
        sizes[id] = size;
        positions[id] = { x: snap(action.x), y: snap(action.y) };
        order.push(id);
      };
      const addText = (
        action: {
          id?: string;
          x: number;
          y: number;
          width?: number;
          height?: number;
        },
        content: {
          text: string;
          html?: string;
          code?: boolean;
          language?: string;
        },
      ) => {
        const width = snap(action.width ?? 320);
        const height = snap(action.height ?? 120);
        const id =
          action.id && !objects[action.id] ? action.id : `o-${nextId++}`;
        const language = (content.language ?? "plain").replace(
          /[^a-z0-9-]/gi,
          "",
        );
        const html =
          content.html ??
          (content.code
            ? `<pre><code class="language-${language}">${content.text
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")}</code></pre>`
            : undefined);
        objects[id] = {
          id,
          kind: "text",
          text: content.code ? "" : content.text,
          html,
          color: colorForKind("text"),
          autoWidth: false,
        };
        sizes[id] = { width, height };
        positions[id] = { x: snap(action.x), y: snap(action.y) };
        order.push(id);
      };
      const localBox = (id: string): Box | null => {
        const position = positions[id];
        const size = sizes[id];
        return objects[id] && position && size
          ? {
              x: position.x,
              y: position.y,
              width: size.width,
              height: size.height,
            }
          : null;
      };
      for (const action of actions) {
        if (action.type === "add_sticky") {
          add("sticky", action);
        } else if (action.type === "add_shape") {
          add(action.kind, action);
          const id = order[order.length - 1];
          const shape = objects[id];
          if (shape && action.text) shape.text = action.text;
        } else if (action.type === "update_text") {
          const object = objects[action.objectId];
          if (object) {
            objects[action.objectId] = {
              ...object,
              text: action.text,
              html: undefined,
            };
          }
        } else if (action.type === "move_object") {
          if (positions[action.objectId]) {
            positions[action.objectId] = {
              x: snap(action.x),
              y: snap(action.y),
            };
          }
        } else if (action.type === "delete_object") {
          const id = action.objectId;
          delete objects[id];
          delete sizes[id];
          delete positions[id];
          const index = order.indexOf(id);
          if (index !== -1) order.splice(index, 1);
        } else if (action.type === "add_image") {
          const width = snap(action.width ?? 320);
          const height = snap(action.height ?? 240);
          const id =
            action.id && !objects[action.id] ? action.id : `o-${nextId++}`;
          const alt = (action.alt ?? "Image")
            .replace(/&/g, "&amp;")
            .replace(/"/g, "&quot;")
            .replace(/</g, "&lt;");
          objects[id] = {
            id,
            kind: "image",
            text: "",
            html: `<img src="${action.src}" alt="${alt}"${action.icon ? ' data-icon="true"' : ""} />`,
            color: colorForKind("image"),
          };
          sizes[id] = { width, height };
          positions[id] = { x: snap(action.x), y: snap(action.y) };
          order.push(id);
        } else if (action.type === "add_text") {
          addText(action, { text: action.text });
        } else if (action.type === "add_code_block") {
          addText(action, {
            text: action.code,
            code: true,
            language: action.language,
          });
        } else if (action.type === "resize_object") {
          const object = objects[action.objectId];
          if (object) {
            const width = Math.max(40, snap(action.width));
            let height = Math.max(40, snap(action.height));
            if (object.kind === "sticky") {
              height = stickyHeightForText(
                object.html,
                object.text,
                width,
                FONT_SIZES[fontSizeOf(object)].px,
                measureTextHeight,
              );
            }
            sizes[action.objectId] = { width, height };
            if (action.x !== undefined && action.y !== undefined) {
              positions[action.objectId] = {
                x: snap(action.x),
                y: snap(action.y),
              };
            }
            if (object.kind === "text") object.autoWidth = false;
          }
        } else if (action.type === "set_style") {
          for (const id of action.objectIds) {
            const object = objects[id];
            if (!object) continue;
            if (action.align) object.align = action.align;
            if (action.fontSize) object.fontSize = action.fontSize;
            if (action.color) {
              if (object.kind === "text") {
                object.textColor = action.color as TextColorId;
              } else if (object.kind !== "image") {
                object.color = action.color as ColorId;
              }
            }
          }
        } else if (action.type === "duplicate_object") {
          const source = objects[action.objectId];
          const sourceSize = sizes[action.objectId];
          const sourcePosition = positions[action.objectId];
          if (source && sourceSize && sourcePosition) {
            const id = `o-${nextId++}`;
            objects[id] = { ...source, id };
            sizes[id] = { ...sourceSize };
            positions[id] = {
              x: snap(sourcePosition.x + (action.offsetX ?? 40)),
              y: snap(sourcePosition.y + (action.offsetY ?? 40)),
            };
            order.push(id);
          }
        } else if (action.type === "group_objects") {
          const ids = action.objectIds.filter(id => objects[id]);
          if (ids.length > 1) {
            const index = groups.findIndex(group =>
              group.objectIds.some(id => ids.includes(id)),
            );
            if (index !== -1) groups.splice(index, 1);
            groups.push({ id: `g-${nextGroupId++}`, objectIds: ids });
          }
        } else if (action.type === "ungroup_objects") {
          for (let i = groups.length - 1; i >= 0; i -= 1) {
            if (groups[i].objectIds.some(id => action.objectIds.includes(id))) {
              groups.splice(i, 1);
            }
          }
        } else if (action.type === "reorder_object") {
          const id = action.objectId;
          const index = order.indexOf(id);
          if (index !== -1) {
            order.splice(index, 1);
            if (action.direction === "front") order.push(id);
            else if (action.direction === "back") order.unshift(id);
            else if (action.direction === "forward") {
              order.splice(Math.min(order.length, index + 1), 0, id);
            } else {
              order.splice(Math.max(0, index - 1), 0, id);
            }
          }
        } else if (action.type === "set_title") {
          title = action.title;
        } else if (action.type === "update_connector") {
          const index = connectors.findIndex(
            connector => connector.id === action.connectorId,
          );
          if (index !== -1) {
            connectors[index] = {
              ...connectors[index],
              label: action.label ?? connectors[index].label,
              join: action.join ?? connectors[index].join,
              start: action.start ?? connectors[index].start,
              end: action.end ?? connectors[index].end,
            };
          }
        } else if (action.type === "delete_connector") {
          const index = connectors.findIndex(
            connector => connector.id === action.connectorId,
          );
          if (index !== -1) connectors.splice(index, 1);
        } else if (
          action.type === "add_connector" &&
          objects[action.fromId] &&
          objects[action.toId] &&
          action.fromId !== action.toId &&
          !connectors.some(
            connector =>
              connector.from.objectId === action.fromId &&
              connector.to.objectId === action.toId,
          )
        ) {
          const from = localBox(action.fromId);
          const to = localBox(action.toId);
          if (from && to) {
            const sideToward = (box: Box, target: Box): ConnectorSide => {
              const dx = target.x + target.width / 2 - (box.x + box.width / 2);
              const dy =
                target.y + target.height / 2 - (box.y + box.height / 2);
              return Math.abs(dx) >= Math.abs(dy)
                ? dx >= 0
                  ? "e"
                  : "w"
                : dy >= 0
                  ? "s"
                  : "n";
            };
            connectors.push({
              id: `c-${connectorCounter++}`,
              from: {
                objectId: action.fromId,
                side: action.fromSide ?? sideToward(from, to),
              },
              to: {
                objectId: action.toId,
                side: action.toSide ?? sideToward(to, from),
              },
              label: action.label,
              join: action.join,
              start: action.start,
              end: action.end ?? "arrow",
            });
          }
        }
      }
      change(
        "doc",
        {
          ...state.doc,
          title,
          objects,
          sizes,
          order,
          groups,
          connectors: connectors.filter(
            connector =>
              objects[connector.from.objectId] &&
              objects[connector.to.objectId],
          ),
        },
        { reason: "agent" },
      );
      change("positions", positions, { reason: "agent" });
      change("selected", [], { reason: "agent" });
      change("editing", null, { reason: "agent" });
    };

    const clearSelection = () => {
      const state = store.get();
      if (state.selected.length) {
        change("selected", [], { reason: "clear" });
      }
      if (state.selectedConnector) {
        change("selectedConnector", null, { reason: "clear" });
      }
    };

    const canvasClick = (event: MouseEvent) => {
      const state = store.get();
      if (state.tool === "select") {
        if (!event.shiftKey) clearSelection();
        return;
      }
      if (
        state.tool === "rect" ||
        state.tool === "ellipse" ||
        state.tool === "diamond" ||
        state.tool === "section"
      ) {
        return;
      }
      const kind = toolKind(state.tool);
      if (!kind) return;
      addObject(kind, viewport.toCanvas(event.clientX, event.clientY));
    };

    const framePointerDown = (event: PointerEvent, el: HTMLElement) => {
      const state = store.get();
      if (event.button !== 0) return;
      if (state.tool === "hand") {
        viewport.pointerdown(event);
        return;
      }
      if (
        state.tool === "rect" ||
        state.tool === "ellipse" ||
        state.tool === "diamond" ||
        state.tool === "section"
      ) {
        startCreate(state.tool, event);
        return;
      }
      if (state.tool === "select") {
        lastTouchTap = null;
        if (event.pointerType !== "mouse") {
          if (event.isPrimary) {
            touchPanMode = true;
            if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
              const active = document.activeElement;
              if (active instanceof HTMLElement && active.isContentEditable) {
                active.blur();
              }
              clearSelection();
            }
            el.focus({ preventScroll: true });
            viewport.pointerdown(event);
          } else if (touchPanMode) {
            viewport.pointerdown(event);
          }
          return;
        }
        if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
          const active = document.activeElement;
          if (active instanceof HTMLElement && active.isContentEditable) {
            active.blur();
          }
          clearSelection();
        }
        el.focus({ preventScroll: true });
        lasso.pointerdown(event, el);
      }
    };

    let stopConnect: (() => void) | null = null;

    const cancelConnect = () => {
      stopConnect?.();
      stopConnect = null;
      if (store.get().connecting) {
        change("connecting", null, { reason: "connect" });
      }
      if (store.get().connectDrop) {
        change("connectDrop", null, { reason: "connect" });
      }
    };

    const setConnectorStyle = (id: string, patch: Partial<ConnectorStyle>) => {
      const state = store.get();
      const connector = state.doc.connectors.find(item => item.id === id);
      if (!connector) return;
      const current = connectorStyle(connector);
      const changed = (Object.keys(patch) as (keyof ConnectorStyle)[]).some(
        key => current[key] !== patch[key],
      );
      if (!changed) return;
      pushHistory();
      change(
        "doc",
        {
          ...state.doc,
          connectors: state.doc.connectors.map(item =>
            item.id === id ? { ...item, ...patch } : item,
          ),
        },
        { reason: "connector-style" },
      );
    };

    const setConnectorLabel = (id: string, label: string) => {
      const state = store.get();
      const connector = state.doc.connectors.find(item => item.id === id);
      if (!connector) return;
      const next = label.trim();
      if ((connector.label ?? "") === next) return;
      pushHistory();
      change(
        "doc",
        {
          ...state.doc,
          connectors: state.doc.connectors.map(item =>
            item.id === id ? { ...item, label: next || undefined } : item,
          ),
        },
        { reason: "connector-label" },
      );
    };

    const dragConnectorLabel = (id: string, event: PointerEvent) => {
      event.preventDefault();
      event.stopPropagation();
      selectConnector(id);
      const startX = event.clientX;
      const startY = event.clientY;
      let pushed = false;
      const onMove = (moveEvent: PointerEvent) => {
        if (
          !pushed &&
          Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 2
        ) {
          return;
        }
        const point = viewport.toCanvas(moveEvent.clientX, moveEvent.clientY);
        const at = connectorLabelPosition(store.get(), id, point);
        if (at === null) return;
        if (!pushed) {
          pushHistory();
          pushed = true;
        }
        const current = store.get();
        change(
          "doc",
          {
            ...current.doc,
            connectors: current.doc.connectors.map(item =>
              item.id === id ? { ...item, labelAt: at } : item,
            ),
          },
          { reason: "connector-label-position" },
        );
      };
      const finish = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    };

    const selectConnector = (id: string | null) => {
      change("selected", [], { reason: "connector-press" });
      change("editing", null, { reason: "connector-press" });
      change("selectedConnector", id, { reason: "connector-press" });
    };

    const deleteConnector = (id: string) => {
      const state = store.get();
      if (!state.doc.connectors.some(connector => connector.id === id)) {
        return;
      }
      pushHistory();
      change(
        "doc",
        {
          ...state.doc,
          connectors: state.doc.connectors.filter(
            connector => connector.id !== id,
          ),
        },
        { reason: "delete-connector" },
      );
      if (state.selectedConnector === id) {
        change("selectedConnector", null, { reason: "delete-connector" });
      }
    };

    const startConnect = (side: ConnectorSide, event: PointerEvent) => {
      const state = store.get();
      if (state.selected.length !== 1) return;
      const fromId = state.selected[0];
      const fromBox = boxOf(state, fromId);
      if (!fromBox) return;
      event.preventDefault();
      event.stopPropagation();
      const anchor = sidePoint(fromBox, side);
      change("connectDrop", null, { reason: "connect" });
      change("selectedConnector", null, { reason: "connect" });
      change(
        "connecting",
        {
          fromId,
          fromSide: side,
          x: anchor.x,
          y: anchor.y,
          targetId: null,
          targetSide: null,
        },
        { reason: "connect" },
      );
      document.documentElement.style.userSelect = "none";

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", onCancel);
        document.documentElement.style.userSelect = "";
        stopConnect = null;
      };

      const onMove = (moveEvent: PointerEvent) => {
        const current = store.get();
        const draft = current.connecting;
        if (!draft) return;
        const hovered = objectAtPoint(moveEvent.clientX, moveEvent.clientY);
        const rawPoint = viewport.toCanvas(
          moveEvent.clientX,
          moveEvent.clientY,
        );
        const point = moveEvent.shiftKey
          ? snapAngle(anchor, rawPoint)
          : rawPoint;
        let targetId: string | null = null;
        let targetSide: ConnectorSide | null = null;
        if (hovered) {
          const sideAt = nearestSideToPoint(current, hovered, rawPoint);
          if (
            sideAt &&
            !(hovered === draft.fromId && sideAt === draft.fromSide)
          ) {
            targetId = hovered;
            targetSide = sideAt;
          }
        }
        change(
          "connecting",
          {
            ...draft,
            x: point.x,
            y: point.y,
            targetId,
            targetSide,
          },
          { reason: "connect" },
        );
      };

      const finish = () => {
        cleanup();
        const current = store.get();
        const draft = current.connecting;
        if (!draft) return;
        if (draft.targetId && draft.targetSide) {
          pushHistory();
          const id = `c-${nextConnectorId++}`;
          change(
            "doc",
            {
              ...current.doc,
              connectors: [
                ...current.doc.connectors,
                {
                  id,
                  from: { objectId: draft.fromId, side: draft.fromSide },
                  to: { objectId: draft.targetId, side: draft.targetSide },
                  end: "arrow",
                },
              ],
            },
            { reason: "connect" },
          );
          change("selected", [], { reason: "connect" });
          change("selectedConnector", id, { reason: "connect" });
        } else {
          change(
            "connectDrop",
            {
              fromId: draft.fromId,
              fromSide: draft.fromSide,
              x: draft.x,
              y: draft.y,
            },
            { reason: "connect" },
          );
        }
        change("connecting", null, { reason: "connect" });
      };

      const onCancel = () => {
        cleanup();
        if (store.get().connecting) {
          change("connecting", null, { reason: "connect" });
        }
      };

      stopConnect = cleanup;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", onCancel);
    };

    const dismissConnectDrop = () => {
      if (store.get().connectDrop) {
        change("connectDrop", null, { reason: "connect" });
      }
    };

    const addConnectTarget = (choice: "sticker" | "shape" | "clone") => {
      const state = store.get();
      const drop = state.connectDrop;
      if (!drop) return;
      const source = state.doc.objects[drop.fromId];
      if (!source) return;
      const targetKind: ObjectKind =
        choice === "sticker"
          ? "sticky"
          : choice === "shape"
            ? "rect"
            : source.kind;
      const targetSize =
        choice === "clone"
          ? (state.doc.sizes[drop.fromId] ?? DEFAULT_SIZE[targetKind])
          : DEFAULT_SIZE[targetKind];
      const size = {
        width: snap(targetSize.width),
        height: snap(targetSize.height),
      };
      const id = `o-${nextId++}`;
      const target: BoardObject =
        choice === "clone"
          ? { ...source, id }
          : { id, kind: targetKind, text: "", color: colorForKind(targetKind) };
      const position = {
        x: snap(drop.x - size.width / 2),
        y: snap(drop.y - size.height / 2),
      };
      const doc = {
        ...state.doc,
        objects: { ...state.doc.objects, [id]: target },
        sizes: { ...state.doc.sizes, [id]: size },
        order: [...state.doc.order, id],
      };
      const positions = { ...state.positions, [id]: position };
      const fromBox = boxOf(state, drop.fromId);
      if (!fromBox) return;
      const anchor = sidePoint(fromBox, drop.fromSide);
      const targetSide =
        nearestSideToPoint({ ...state, doc, positions }, id, anchor) ?? "w";
      const connector = {
        id: `c-${nextConnectorId++}`,
        from: { objectId: drop.fromId, side: drop.fromSide },
        to: { objectId: id, side: targetSide },
        end: "arrow" as const,
      };
      pushHistory();
      change(
        "doc",
        { ...doc, connectors: [...doc.connectors, connector] },
        { reason: "connect" },
      );
      change("positions", positions, { reason: "connect" });
      change("selected", [id], { reason: "connect" });
      change("selectedConnector", null, { reason: "connect" });
      change("connectDrop", null, { reason: "connect" });
      change("editing", null, { reason: "connect" });
      change("tool", "select", { reason: "connect" });
    };

    const snapPathValue = (
      raw: number,
      axis: "x" | "y",
      route: Point[],
      exclude: number[],
    ) => {
      const zoom = store.get().viewport.zoom || 1;
      const threshold = 6 / zoom;
      let guideValue: number | null = null;
      let guideDistance = Infinity;
      route.forEach((point, index) => {
        if (exclude.includes(index)) return;
        const candidate = axis === "x" ? point.x : point.y;
        const nextDistance = Math.abs(candidate - raw);
        if (nextDistance <= threshold && nextDistance < guideDistance) {
          guideValue = candidate;
          guideDistance = nextDistance;
        }
      });
      if (guideValue !== null) {
        return { value: guideValue, guide: true };
      }
      return { value: snap(raw), guide: false };
    };

    const startPathSegment = (
      id: string,
      index: number,
      event: PointerEvent,
    ) => {
      const state = store.get();
      const connector = state.doc.connectors.find(item => item.id === id);
      const route = connectorRoute(state, id);
      if (!connector || route.length < 2) return;
      if (index < 0 || index >= route.length - 1) return;
      event.preventDefault();
      event.stopPropagation();
      const original = route.map(point => ({ ...point }));
      const startPoint = viewport.toCanvas(event.clientX, event.clientY);
      const horizontal = original[index].y === original[index + 1].y;
      const startNormal = sideNormal(connector.from.side);
      const endNormal = sideNormal(connector.to.side);
      let pushed = false;

      const onMove = (moveEvent: PointerEvent) => {
        const point = viewport.toCanvas(moveEvent.clientX, moveEvent.clientY);
        const raw = horizontal
          ? point.y - startPoint.y
          : point.x - startPoint.x;
        const previousCoordinate = horizontal
          ? original[index].y
          : original[index].x;
        const snapped = snapPathValue(
          previousCoordinate + raw,
          horizontal ? "y" : "x",
          original,
          [index, index + 1],
        );
        const target = snapped.value;
        const delta = target - previousCoordinate;
        if (!delta) {
          if (store.get().pathSnap) {
            change("pathSnap", null, { reason: "path-snap" });
          }
          return;
        }
        if (!pushed) {
          pushHistory();
          pushed = true;
        }
        change(
          "pathSnap",
          snapped.guide
            ? { axis: horizontal ? "y" : "x", value: target }
            : null,
          { reason: "path-snap" },
        );
        let next: Point[];
        if (index === 0) {
          next = doglegStart(original, horizontal, target);
        } else if (index === original.length - 2) {
          next = doglegEnd(original, horizontal, target);
        } else {
          next = original.map(item => ({ ...item }));
          if (horizontal) {
            next[index].y += delta;
            next[index + 1].y += delta;
          } else {
            next[index].x += delta;
            next[index + 1].x += delta;
          }
        }
        const normalized = normalizeRoute(next, startNormal, endNormal);
        applyWaypoints(id, normalized);
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", cleanup);
        window.removeEventListener("pointercancel", cleanup);
        if (pushed) suppressNextClick();
        if (store.get().pathSnap) {
          change("pathSnap", null, { reason: "path-snap" });
        }
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", cleanup);
      window.addEventListener("pointercancel", cleanup);
    };

    const startPathJoint = (id: string, index: number, event: PointerEvent) => {
      const state = store.get();
      const connector = state.doc.connectors.find(item => item.id === id);
      const route = connectorRoute(state, id);
      if (!connector || route.length < 3) return;
      if (index <= 0 || index >= route.length - 1) return;
      event.preventDefault();
      event.stopPropagation();
      const original = route.map(point => ({ ...point }));
      const startPoint = viewport.toCanvas(event.clientX, event.clientY);
      const startNormal = sideNormal(connector.from.side);
      const endNormal = sideNormal(connector.to.side);
      let pushed = false;

      const onMove = (moveEvent: PointerEvent) => {
        const point = viewport.toCanvas(moveEvent.clientX, moveEvent.clientY);
        const dx = point.x - startPoint.x;
        const dy = point.y - startPoint.y;
        const axis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
        const previousCoordinate =
          axis === "x" ? original[index].x : original[index].y;
        const snapped = snapPathValue(
          previousCoordinate + (axis === "x" ? dx : dy),
          axis,
          original,
          [index],
        );
        const target = snapped.value;
        const delta = target - previousCoordinate;
        if (!delta) {
          if (store.get().pathSnap) {
            change("pathSnap", null, { reason: "path-snap" });
          }
          return;
        }
        if (!pushed) {
          pushHistory();
          pushed = true;
        }
        change("pathSnap", snapped.guide ? { axis, value: target } : null, {
          reason: "path-snap",
        });
        const next = original.map(item => ({ ...item }));
        const previous = next[index - 1];
        const joint = next[index];
        const following = next[index + 1];
        const oldX = joint.x;
        const oldY = joint.y;
        if (axis === "x") {
          const previousVertical = previous.x === oldX;
          const followingVertical = following.x === oldX;
          joint.x += delta;
          if (previousVertical && index - 1 > 0) {
            previous.x += delta;
          } else if (followingVertical && index + 1 < next.length - 1) {
            following.x += delta;
          }
        } else {
          const previousHorizontal = previous.y === oldY;
          const followingHorizontal = following.y === oldY;
          joint.y += delta;
          if (previousHorizontal && index - 1 > 0) {
            previous.y += delta;
          } else if (followingHorizontal && index + 1 < next.length - 1) {
            following.y += delta;
          }
        }
        const normalized = normalizeRoute(next, startNormal, endNormal);
        applyWaypoints(id, normalized);
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", cleanup);
        window.removeEventListener("pointercancel", cleanup);
        if (pushed) suppressNextClick();
        if (store.get().pathSnap) {
          change("pathSnap", null, { reason: "path-snap" });
        }
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", cleanup);
      window.addEventListener("pointercancel", cleanup);
    };

    const removePathJoint = (id: string, index: number) => {
      const state = store.get();
      const connector = state.doc.connectors.find(item => item.id === id);
      const route = connectorRoute(state, id);
      if (!connector || route.length < 3) return;
      if (index <= 0 || index >= route.length - 1) return;
      const startNormal = sideNormal(connector.from.side);
      const endNormal = sideNormal(connector.to.side);
      let interior = route.slice(1, -1);
      const originalCount = interior.length;
      interior = interior.filter((_, itemIndex) => itemIndex !== index - 1);
      let normalized = normalizeRoute(
        [route[0], ...interior, route[route.length - 1]],
        startNormal,
        endNormal,
      );
      if (normalized.length - 2 >= originalCount && interior.length) {
        interior = interior.filter(
          (_, itemIndex) =>
            itemIndex !== Math.min(index - 1, interior.length - 1),
        );
        normalized = normalizeRoute(
          [route[0], ...interior, route[route.length - 1]],
          startNormal,
          endNormal,
        );
      }
      pushHistory();
      applyWaypoints(id, normalized);
    };

    let stopReconnect: (() => void) | null = null;

    const cancelReconnect = () => {
      stopReconnect?.();
      stopReconnect = null;
      if (store.get().reconnecting) {
        change("reconnecting", null, { reason: "reconnect" });
      }
    };

    const startReconnect = (
      id: string,
      end: "from" | "to",
      event: PointerEvent,
    ) => {
      const state = store.get();
      const connector = state.doc.connectors.find(item => item.id === id);
      if (!connector) return;
      const route = connectorRoute(state, id);
      if (route.length < 2) return;
      const anchor = end === "from" ? route[0] : route[route.length - 1];
      event.preventDefault();
      event.stopPropagation();
      change(
        "reconnecting",
        {
          id,
          end,
          x: anchor.x,
          y: anchor.y,
          targetId: null,
          targetSide: null,
        },
        { reason: "reconnect" },
      );
      document.documentElement.style.userSelect = "none";
      let moved = false;

      const onMove = (moveEvent: PointerEvent) => {
        moved = true;
        const current = store.get();
        const draft = current.reconnecting;
        if (!draft) return;
        const hovered = objectAtPoint(moveEvent.clientX, moveEvent.clientY);
        const fixed = draft.end === "from" ? route[route.length - 1] : route[0];
        const rawPoint = viewport.toCanvas(
          moveEvent.clientX,
          moveEvent.clientY,
        );
        const point = moveEvent.shiftKey
          ? snapAngle(fixed, rawPoint)
          : rawPoint;
        let targetId: string | null = null;
        let targetSide: ConnectorSide | null = null;
        if (hovered) {
          const sideAt = nearestSideToPoint(current, hovered, rawPoint);
          const currentEndpoint =
            draft.end === "from" ? connector.from : connector.to;
          if (
            sideAt &&
            !(
              hovered === currentEndpoint.objectId &&
              sideAt === currentEndpoint.side
            )
          ) {
            targetId = hovered;
            targetSide = sideAt;
          }
        }
        change(
          "reconnecting",
          {
            ...draft,
            x: point.x,
            y: point.y,
            targetId,
            targetSide,
          },
          { reason: "reconnect" },
        );
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", cancel);
        document.documentElement.style.userSelect = "";
        stopReconnect = null;
      };

      const finish = () => {
        cleanup();
        const current = store.get();
        const draft = current.reconnecting;
        if (!draft) return;
        if (draft.targetId && draft.targetSide) {
          const currentConnector = current.doc.connectors.find(
            item => item.id === draft.id,
          );
          if (currentConnector) {
            pushHistory();
            change(
              "doc",
              {
                ...current.doc,
                connectors: current.doc.connectors.map(item =>
                  item.id === draft.id
                    ? {
                        ...item,
                        from:
                          draft.end === "from"
                            ? {
                                objectId: draft.targetId!,
                                side: draft.targetSide!,
                              }
                            : item.from,
                        to:
                          draft.end === "to"
                            ? {
                                objectId: draft.targetId!,
                                side: draft.targetSide!,
                              }
                            : item.to,
                        waypoints: undefined,
                      }
                    : item,
                ),
              },
              { reason: "reconnect" },
            );
            change("selectedConnector", draft.id, { reason: "reconnect" });
          }
        }
        change("reconnecting", null, { reason: "reconnect" });
        if (moved) suppressNextClick();
      };

      const cancel = () => {
        cleanup();
        if (store.get().reconnecting) {
          change("reconnecting", null, { reason: "reconnect" });
        }
      };

      stopReconnect = cleanup;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", cancel);
    };

    const removePathSegment = (id: string, index: number) => {
      const state = store.get();
      const connector = state.doc.connectors.find(item => item.id === id);
      const route = connectorRoute(state, id);
      if (!connector || route.length < 3) return;
      if (index < 0 || index >= route.length - 1) return;
      const startNormal = sideNormal(connector.from.side);
      const endNormal = sideNormal(connector.to.side);
      const original = route.slice(1, -1);
      const jointIndexes =
        route.length === 3
          ? [0]
          : index === 0
            ? [0]
            : index === route.length - 2
              ? [original.length - 1]
              : [index - 1, index];
      let best: Point[] | null = null;
      for (const jointIndex of jointIndexes) {
        const interior = original.filter(
          (_, itemIndex) => itemIndex !== jointIndex,
        );
        const normalized = normalizeRoute(
          [route[0], ...interior, route[route.length - 1]],
          startNormal,
          endNormal,
        );
        if (!best || normalized.length < best.length) {
          best = normalized;
        }
      }
      if (!best) return;
      pushHistory();
      applyWaypoints(id, best);
    };

    let stopCreate: (() => void) | null = null;

    const cancelCreate = () => {
      stopCreate?.();
      stopCreate = null;
      if (store.get().creating) {
        change("creating", null, { reason: "create" });
      }
    };

    const startCreate = (kind: ObjectKind, event: PointerEvent) => {
      event.preventDefault();
      const start = viewport.toCanvas(event.clientX, event.clientY);
      const startX = event.clientX;
      const startY = event.clientY;
      let moved = false;
      const minWidth = snap(MIN_SIZE[kind].width);
      const minHeight = snap(MIN_SIZE[kind].height);

      const onMove = (moveEvent: PointerEvent) => {
        if (
          !moved &&
          Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) <=
            4
        ) {
          return;
        }
        moved = true;
        const point = viewport.toCanvas(moveEvent.clientX, moveEvent.clientY);
        const rawWidth = Math.max(minWidth, snap(Math.abs(point.x - start.x)));
        const rawHeight = Math.max(
          minHeight,
          snap(Math.abs(point.y - start.y)),
        );
        const equal =
          moveEvent.shiftKey &&
          (kind === "rect" || kind === "ellipse" || kind === "diamond");
        const size = Math.max(rawWidth, rawHeight);
        const width = equal ? size : rawWidth;
        const height = equal ? size : rawHeight;
        const x = snap(
          equal
            ? point.x < start.x
              ? start.x - size
              : start.x
            : Math.min(start.x, point.x),
        );
        const y = snap(
          equal
            ? point.y < start.y
              ? start.y - size
              : start.y
            : Math.min(start.y, point.y),
        );
        change("creating", { kind, x, y, width, height }, { reason: "create" });
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", cancel);
        stopCreate = null;
      };

      const finish = () => {
        cleanup();
        const state = store.get();
        const draft = state.creating;
        if (moved && draft) {
          addObject(kind, undefined, draft);
        } else {
          addObject(kind, start);
        }
        if (store.get().creating) {
          change("creating", null, { reason: "create" });
        }
        suppressNextClick();
      };

      const cancel = () => {
        cleanup();
        if (store.get().creating) {
          change("creating", null, { reason: "create" });
        }
      };

      stopCreate = cleanup;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", cancel);
    };

    const keyDown = (event: KeyboardEvent) => {
      const state = store.get();
      if (state.creating) {
        if (event.key === "Escape") {
          event.preventDefault();
          cancelCreate();
        }
        return;
      }
      if (state.connecting) {
        if (event.key === "Escape") {
          event.preventDefault();
          cancelConnect();
        }
        return;
      }
      if (state.reconnecting) {
        if (event.key === "Escape") {
          event.preventDefault();
          cancelReconnect();
        }
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();

      if (mod && key === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && key === "d") {
        event.preventDefault();
        duplicateSelection();
        return;
      }
      if (mod && key === "a") {
        event.preventDefault();
        change("selected", [...state.doc.order], { reason: "select-all" });
        return;
      }
      if (mod && key === "c") {
        if (copySelection()) event.preventDefault();
        return;
      }
      if (mod && key === "x") {
        if (copySelection()) {
          event.preventDefault();
          removeSelected();
        }
        return;
      }
      if (key === "delete" || key === "backspace") {
        event.preventDefault();
        if (state.selectedConnector) {
          deleteConnector(state.selectedConnector);
          return;
        }
        removeSelected();
        return;
      }
      if (key === "escape") {
        clearSelection();
        change("tool", "select", { reason: "escape" });
        return;
      }
      if (mod && (event.key === "+" || event.key === "=")) {
        event.preventDefault();
        viewport.zoomBy(1.2);
        return;
      }
      if (mod && event.key === "-") {
        event.preventDefault();
        viewport.zoomBy(1 / 1.2);
        return;
      }
      if (!mod && event.key === "0") {
        viewport.zoomTo(1);
        return;
      }
      if (!mod && !event.altKey) {
        const tool: Tool | null =
          key === "v"
            ? "select"
            : key === "h"
              ? "hand"
              : key === "s"
                ? "sticky"
                : key === "t"
                  ? "text"
                  : key === "r"
                    ? "rect"
                    : key === "o"
                      ? "ellipse"
                      : key === "d"
                        ? "diamond"
                        : null;
        if (tool) {
          event.preventDefault();
          setTool(tool);
          return;
        }
      }
      if (!state.selected.length && event.key.startsWith("Arrow")) {
        event.preventDefault();
        const amount = event.shiftKey ? 120 : 40;
        if (event.key === "ArrowLeft") viewport.panBy(amount, 0);
        if (event.key === "ArrowRight") viewport.panBy(-amount, 0);
        if (event.key === "ArrowUp") viewport.panBy(0, amount);
        if (event.key === "ArrowDown") viewport.panBy(0, -amount);
      }
    };

    const mount = () => {
      if (!store.get().needsFit) return;
      fitAll();
      change("needsFit", false, { reason: "mount" });
    };

    const exportJson = () => {
      const state = store.get();
      const payload = JSON.stringify(
        { doc: state.doc, positions: state.positions },
        null,
        2,
      );
      const blob = new Blob([payload], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${state.doc.title.replace(/\s+/g, "-").toLowerCase()}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
    };

    const selectionMoveStyle = (state: BoardRenderState, keys: string[]) => {
      const draft = state.moving ?? state.settling;
      if (!draft) return undefined;
      if (!keys.every(key => draft.keys.includes(key))) return undefined;
      if (!state.moving && state.settling && dragStartPositions) {
        const settled = keys.every(key => {
          const start = dragStartPositions?.[key];
          const current = state.positions[key];
          return (
            start && current && (current.x !== start.x || current.y !== start.y)
          );
        });
        if (settled) return undefined;
      }
      return `transform:translate(${draft.dx}px,${draft.dy}px)`;
    };

    const moveStyle = (state: BoardRenderState, key: string) => {
      const draft = state.moving ?? state.settling;
      if (!draft?.keys.includes(key)) return undefined;
      if (!state.moving && state.settling && dragStartPositions) {
        const start = dragStartPositions[key];
        const current = state.positions[key];
        if (
          start &&
          current &&
          (current.x !== start.x || current.y !== start.y)
        ) {
          return undefined;
        }
      }
      return `translate:${draft.dx}px ${draft.dy}px;--move-x:${draft.dx}px;--move-y:${draft.dy}px`;
    };

    return {
      viewport,
      move,
      moveStyle,
      selectionMoveStyle,
      selection,
      lasso,
      setTool,
      clearSelection,
      clearSelectedConnector,
      addObject,
      applyAgentActions,
      addCodeBlock,
      addImage,
      normalizeImage,
      canvasClick,
      framePointerDown,
      cancelCreate,
      keyDown,
      beginEdit,
      commitText,
      fitStickyHeight,
      fitTextWidth,
      fitCodeHeight,
      setCodeBlockMode,
      removeSelected,
      groupSelection,
      ungroupSelection,
      reorderSelection,
      duplicateSelection,
      copySelection,
      paste,
      canPaste,
      clearClipboard,
      setColor,
      setAlign,
      setFontSize,
      arrangeSelection,
      redrawScope,
      beginSectionMove,
      setLocked,
      updateWidget,
      setProvenance,
      setHidden,
      showHidden,
      toggleTheme,
      setTitle,
      nudge,
      resizeSelect,
      startConnect,
      cancelConnect,
      selectObject,
      toggleObject,
      dismissConnectDrop,
      addConnectTarget,
      startReconnect,
      cancelReconnect,
      selectConnector,
      deleteConnector,
      setConnectorStyle,
      setConnectorLabel,
      connectorLabelPoint,
      dragConnectorLabel,
      connectorPath,
      connectorLinePath,
      connectorMidpoint,
      connectorRoute,
      startPathSegment,
      startPathJoint,
      removePathJoint,
      removePathSegment,
      draftPath,
      undo,
      redo,
      fitAll,
      replaceSnapshot,
      applyRemoteSnapshot,
      mount,
      exportJson,
    };
  },
  slots: slot => ({
    root: slot({
      state: state => state,
      attrs: state => ({
        "data-tool": state.tool,
        "data-interaction": boardInteraction(state).mode,
        "data-theme": state.theme,
        "data-connecting": state.connecting ? "" : undefined,
        "data-reconnecting": state.reconnecting ? "" : undefined,
        "data-creating": state.creating ? "" : undefined,
      }),
    }),
    frame: slot({
      role: "region",
      attrs: () => ({
        tabindex: "0",
        "aria-label":
          "Whiteboard canvas. Use V to select, S for a sticky, T for text, or pick a tool below.",
        style: css({
          position: "relative",
          overflow: "clip",
          "touch-action": "none",
          width: "100%",
          height: "100%",
          outline: "none",
        }),
      }),
      on: {
        wheel: (event, { api }) => api.viewport.wheel(event),
        pointerdown: (event, { el, api }) => {
          if (event.target === el) api.framePointerDown(event, el!);
        },
        pointerup: event => {
          if (event.pointerType !== "mouse" && event.isPrimary) {
            touchPanMode = false;
          }
        },
        pointercancel: event => {
          if (event.pointerType !== "mouse" && event.isPrimary) {
            touchPanMode = false;
          }
        },
        click: (event, { el, api }) => {
          if (event.target === el) api.canvasClick(event);
        },
      },
      bind: (el, { api }) => {
        const stopPan = api.viewport.bindPan(el);
        const onKeyDown = (event: KeyboardEvent) => api.keyDown(event);
        window.addEventListener("keydown", onKeyDown);
        const frame = requestAnimationFrame(() => api.mount());
        return () => {
          stopPan();
          window.removeEventListener("keydown", onKeyDown);
          cancelAnimationFrame(frame);
        };
      },
    }),
    grid: slot({
      attrs: () => ({
        "aria-hidden": "true",
        style: css({
          position: "absolute",
          inset: "0",
          "pointer-events": "none",
        }),
      }),
      live: live((_state, { api }) => {
        const { x, y, zoom } = api.viewport.get();
        const size = 24 * zoom;
        return {
          style: `background-position:${x}px ${y}px;background-size:${size}px ${size}px`,
        };
      }),
    }),
    world: slot({
      attrs: () => ({
        style: css({
          position: "absolute",
          left: "0",
          top: "0",
          "pointer-events": "none",
        }),
      }),
      live: live((state, { api }) => {
        const { zoom } = api.viewport.get();
        return {
          style: `${api.viewport.style(state)};--board-inv:${1 / zoom}`,
        };
      }),
    }),
    object: slot<{ value: string }>({
      props: { value: "string" },
      attrs: (state, { key, api }) => {
        const position = state.positions[key];
        const size = state.doc.sizes[key];
        const object = state.doc.objects[key];
        if (!position || !size || !object) return {};
        const color = COLORS[object.color] ?? COLORS["shape-white"];
        return {
          style: css({
            position: "absolute",
            left: `${position.x}px`,
            top: `${position.y}px`,
            width: `${size.width}px`,
            height: `${size.height}px`,
            "--fill": color.fill,
            "--ink": color.ink,
            "--shape-border": color.border ?? "transparent",
          }),
          tabindex: "0",
          "data-object-id": key,
          "data-kind": object.kind,
          "data-expansion-status":
            object.expansionChild?.status ??
            (object.expansion?.status === "draft"
              ? "draft"
              : object.expansion?.status === "error"
                ? "error"
                : undefined),
          "data-icon": object.html?.includes('data-icon="true"')
            ? ""
            : undefined,
          "data-color": object.color,
          "data-text-color":
            object.kind === "text" ? object.textColor : undefined,
          "data-connect-target":
            state.connecting?.targetId === key ||
            state.reconnecting?.targetId === key
              ? ""
              : undefined,
          "data-auto-width":
            object.kind === "text" && object.autoWidth ? "" : undefined,
          "data-selected": state.selected.includes(key) ? "" : undefined,
          "data-editing": state.editing === key ? "" : undefined,
          "data-locked": object.locked ? "" : undefined,
          "data-hidden": object.hidden ? "" : undefined,
          "data-outline": object.outline,
          "data-provenance": object.provenance?.state,
          "data-lassoed": api.lasso.touches(state, key) ? "" : undefined,
          "aria-label": `${KIND_LABEL[object.kind]}${
            object.text.trim() ? `: ${object.text.trim().slice(0, 80)}` : ""
          }`,
        };
      },
      live: live((state, { key, api }) => ({
        style: api.moveStyle(state, key),
        "data-moving": api.move.dragging(state, key) ? "" : undefined,
      })),
      on: {
        pointerdown: (event, { el, api, key, store }) => {
          const state = store.get();
          if (state.editing === key) return;
          if (state.tool !== "select") return;
          event.stopPropagation();
          if (state.doc.objects[key]?.locked) {
            if (!api.selection.isSelected(key)) api.selectObject(key);
            el?.focus({ preventScroll: true });
            return;
          }
          if (event.pointerType !== "mouse" && !event.isPrimary) {
            if (touchPanMode) {
              event.preventDefault();
              api.viewport.pointerdown(event);
            }
            return;
          }
          if (event.pointerType !== "mouse") {
            touchPanMode = false;
            const now = Date.now();
            if (lastTouchTap?.id === key && now - lastTouchTap.time < 350) {
              event.preventDefault();
              lastTouchTap = null;
              api.beginEdit(key);
              return;
            }
            lastTouchTap = { id: key, time: now };
          }
          if (state.selectedConnector) {
            api.clearSelectedConnector();
          }
          if (
            state.doc.objects[key]?.kind === "section" &&
            event.button === 0 &&
            event.detail < 2 &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.shiftKey
          ) {
            if (event.pointerType !== "mouse") {
              const now = Date.now();
              if (lastTouchTap?.id === key && now - lastTouchTap.time < 350) {
                event.preventDefault();
                lastTouchTap = null;
                api.beginEdit(key);
                return;
              }
              lastTouchTap = { id: key, time: now };
            }
            el?.focus({ preventScroll: true });
            api.beginSectionMove(event, key);
            return;
          }
          if (
            event.metaKey ||
            event.ctrlKey ||
            (event.shiftKey && !api.selection.isSelected(key))
          ) {
            api.toggleObject(key);
            return;
          }
          if (!api.selection.isSelected(key)) {
            api.selectObject(key);
          }
          el?.focus({ preventScroll: true });
          api.move.pointerdown(event, key, el!);
        },
        dblclick: (event, { api, key }) => {
          event.stopPropagation();
          api.beginEdit(key);
        },
        keydown: (event, { api, key, store }) => {
          const state = store.get();
          if (state.editing === key) return;
          if (state.connecting) {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              api.cancelConnect();
            }
            return;
          }
          if (state.reconnecting) {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              api.cancelReconnect();
            }
            return;
          }
          if (
            state.selectedConnector &&
            (event.key === "Delete" || event.key === "Backspace")
          ) {
            event.preventDefault();
            event.stopPropagation();
            api.deleteConnector(state.selectedConnector);
            return;
          }
          const mod = event.metaKey || event.ctrlKey;
          if (event.key === "Enter" || event.key === "F2") {
            event.preventDefault();
            event.stopPropagation();
            api.beginEdit(key);
            return;
          }
          if (event.key === "Delete" || event.key === "Backspace") {
            event.preventDefault();
            event.stopPropagation();
            if (!state.selected.includes(key)) {
              api.selectObject(key);
            }
            api.removeSelected();
            return;
          }
          if (mod && event.key.toLowerCase() === "d") {
            event.preventDefault();
            event.stopPropagation();
            api.duplicateSelection();
            return;
          }
          if (event.key === "Escape") {
            event.stopPropagation();
            api.clearSelection();
            return;
          }
          if (event.key.startsWith("Arrow")) {
            event.preventDefault();
            event.stopPropagation();
            const step = event.shiftKey ? GRID * 10 : GRID;
            const dx =
              event.key === "ArrowLeft"
                ? -step
                : event.key === "ArrowRight"
                  ? step
                  : 0;
            const dy =
              event.key === "ArrowUp"
                ? -step
                : event.key === "ArrowDown"
                  ? step
                  : 0;
            api.nudge(key, dx, dy);
          }
        },
        focusin: (_event, { el, api, key, store }) => {
          if (!el) return;
          const state = store.get();
          if (!state.editing && !state.selected.includes(key)) {
            api.selectObject(key);
          }
          api.viewport.reveal(api.viewport.rectOf(el), { padding: 64 });
        },
      },
    }),
    connector: slot<{ value: string }>({
      props: { value: "string" },
      attrs: (state, { key, api }) => {
        const connector = state.doc.connectors.find(item => item.id === key);
        if (!connector) return {};
        if (
          state.doc.objects[connector.from.objectId]?.hidden ||
          state.doc.objects[connector.to.objectId]?.hidden
        ) {
          return {};
        }
        const style = connectorStyle(connector);
        return {
          d: api.connectorLinePath(state, key),
          fill: "none",
          "data-selected": state.selectedConnector === key ? "" : undefined,
          "data-provenance": connector.provenance?.state,
          style: `stroke:${
            connector.provenance?.state === "proposed" ||
            connector.provenance?.state === "approved"
              ? "#2563eb"
              : EDGE_COLORS[style.color].stroke
          };${
            connector.provenance?.state === "proposed" ||
            style.dash === "dashed"
              ? "stroke-dasharray:7 5;"
              : ""
          }`,
        };
      },
      live: live((state, { key, api }) => ({
        d: api.connectorLinePath(state, key),
      })),
    }),
    selection: slot({
      present: state => state.selected.length > 0,
      attrs: state => {
        const bounds = boundsOf(state.selected, state.doc, state.positions);
        if (!bounds) return {};
        return {
          style: css({
            position: "absolute",
            left: `${bounds.x}px`,
            top: `${bounds.y}px`,
            width: `${bounds.width}px`,
            height: `${bounds.height}px`,
          }),
        };
      },
      live: live((state, { api }) => {
        const style = api.selectionMoveStyle(state, state.selected);
        return style ? { style } : {};
      }),
    }),
    lasso: slot({
      attrs: (state, { api }) => ({
        "aria-hidden": "true",
        style: `${css({
          position: "absolute",
          "pointer-events": "none",
          border: "1px solid #6d5efc",
          background: "rgba(109, 94, 252, 0.08)",
          "border-radius": "2px",
        })};${api.lasso.style(state) ?? "display:none"}`,
      }),
    }),
    zoom: slot({
      attrs: () => ({ "aria-hidden": "true" }),
      live: live((_state, { api }) => ({
        "data-zoom": String(Math.round(api.viewport.get().zoom * 100)),
      })),
    }),
  }),
});

export const board = boardPrimitive;
export type BoardResizeHandle = ResizeHandle;
