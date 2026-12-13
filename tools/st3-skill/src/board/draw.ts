import type { IBoardSnapshot, IProvenance } from "../protocol/types";
import {
  SHAPE_COLOR_IDS,
  STICKER_COLOR_IDS,
  TEXT_COLOR_IDS,
} from "../protocol/colors";

export type IShapeKind =
  | "sticky"
  | "rect"
  | "ellipse"
  | "diamond"
  | "text"
  | "section";

export type ISizeToken = "s" | "m" | "l";
export type ILayout = "row" | "column" | "grid" | "none";
export type ISide = "n" | "e" | "s" | "w";
export type IJoin = "straight" | "curve" | "elbow";
export type ICap = "none" | "arrow" | "circle" | "diamond";
export type IAlign = "left" | "center" | "right";
export type IFontSize = "xs" | "s" | "m" | "l" | "xl";

export type IPoint = { x: number; y: number };
export type ISize = { width: number; height: number };
export type IRect = { position: IPoint; size: ISize };

export type IObjectSpec = IRect & {
  id: string;
  kind: IShapeKind;
  text: string;
  color: string;
  align?: IAlign;
  fontSize?: IFontSize;
  autoWidth?: boolean;
  outline?: "red" | "amber" | null;
  provenance?: IProvenance;
 parentId?: string;
 expansion?: import("../protocol/types").IExpansionRef;
};

export type IConnectorSpec = {
  id: string;
  from: { objectId: string; side: ISide };
  to: { objectId: string; side: ISide };
  join?: IJoin;
  dash?: "solid" | "dashed";
  color?: string;
  start?: ICap;
  end?: ICap;
  label?: string;
  waypoints?: Array<{ x: number; y: number }>;
  provenance?: IProvenance;
};

export type IScene = { objects: IObjectSpec[]; connectors: IConnectorSpec[] };

export type IDrawItem = {
  id?: string;
  kind: string;
  text?: string;
  color?: string;
  size?: string | ISize;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  align?: string;
  fontSize?: string;
  from?: string | number;
  to?: string | number;
  fromSide?: string;
  toSide?: string;
  join?: string;
  cap?: string;
  label?: string;
  dashed?: boolean;
};

export type IDrawRequest = {
  origin: IPoint | "auto";
  layout: ILayout;
  gap: number;
  items: IDrawItem[];
};

export const SHAPE_KINDS: IShapeKind[] = [
  "sticky",
  "rect",
  "ellipse",
  "diamond",
  "text",
  "section",
];

export const SIDES: ISide[] = ["n", "e", "s", "w"];
export const JOINTS: IJoin[] = ["straight", "curve", "elbow"];
export const CAPS: ICap[] = ["none", "arrow", "circle", "diamond"];
export const ALIGNS: IAlign[] = ["left", "center", "right"];
export const FONT_SIZES: IFontSize[] = ["xs", "s", "m", "l", "xl"];

const ALIASES: Record<string, IShapeKind> = {
  note: "sticky",
  sticker: "sticky",
  box: "rect",
  rectangle: "rect",
  circle: "ellipse",
  oval: "ellipse",
  label: "text",
};

export const SIZE_PRESETS: Record<IShapeKind, Record<ISizeToken, ISize>> = {
  sticky: {
    s: { width: 120, height: 120 },
    m: { width: 200, height: 200 },
    l: { width: 280, height: 280 },
  },
  rect: {
    s: { width: 120, height: 64 },
    m: { width: 240, height: 120 },
    l: { width: 360, height: 160 },
  },
  ellipse: {
    s: { width: 120, height: 120 },
    m: { width: 200, height: 200 },
    l: { width: 280, height: 280 },
  },
  diamond: {
    s: { width: 96, height: 96 },
    m: { width: 200, height: 160 },
    l: { width: 280, height: 220 },
  },
  text: {
    s: { width: 160, height: 48 },
    m: { width: 240, height: 48 },
    l: { width: 320, height: 48 },
  },
  section: {
    s: { width: 320, height: 240 },
    m: { width: 600, height: 400 },
    l: { width: 960, height: 640 },
  },
};

export const DEFAULT_COLOR: Record<IShapeKind, string> = {
  sticky: "sticker-yellow",
  rect: "shape-blue-tint",
  ellipse: "shape-yellow-tint",
  diamond: "shape-blue-tint",
  text: "blue",
  section: "shape-white-tint",
};

const PALETTES: Record<"sticker" | "shape" | "text", readonly string[]> = {
  sticker: STICKER_COLOR_IDS,
  shape: SHAPE_COLOR_IDS,
  text: TEXT_COLOR_IDS,
};

const paletteOf = (kind: IShapeKind): "sticker" | "shape" | "text" => {
  if (kind === "sticky") return "sticker";
  if (kind === "text") return "text";
  return "shape";
};

export const resolveColor = (kind: IShapeKind, color?: string): string => {
  const value = color ?? DEFAULT_COLOR[kind];
  if (PALETTES[paletteOf(kind)].includes(value)) return value;
  const palette = paletteOf(kind);
  throw new Error(
    `color "${value}" is not a ${palette} id; use one of ${PALETTES[palette]
      .slice(0, 5)
      .join(", ")}…`,
  );
};

export const normalizeShapeKind = (kind: string): IShapeKind => {
  const alias = ALIASES[kind];
  if (alias) return alias;
  if (SHAPE_KINDS.includes(kind as IShapeKind)) return kind as IShapeKind;
  throw new Error(`unknown kind "${kind}"; use ${SHAPE_KINDS.join(", ")}`);
};

export const snapSize = (value: number) =>
  Math.max(8, Math.round(value / 8) * 8);

export const snapCoord = (value: number) => Math.round(value / 8) * 8;

export const textWidth = (text: string) =>
  snapSize(Math.min(480, Math.max(120, 72 + text.length * 9)));

const resolveToken = (value: IDrawItem["size"]): ISizeToken | null => {
  if (value === "s" || value === "m" || value === "l") return value;
  return null;
};

const presetOf = (kind: IShapeKind, item: IDrawItem): ISize => {
  const explicit = item.size;
  if (explicit && typeof explicit === "object") {
    return {
      width: snapSize(explicit.width),
      height: snapSize(explicit.height),
    };
  }
  const token = resolveToken(explicit) ?? "m";
  const preset = SIZE_PRESETS[kind][token];
  if (kind === "text") {
    return { width: textWidth(item.text ?? ""), height: preset.height };
  }
  return { width: preset.width, height: preset.height };
};

export const resolveSize = (kind: IShapeKind, item: IDrawItem): ISize => {
  const preset = presetOf(kind, item);
  return {
    width: snapSize(item.width ?? preset.width),
    height: snapSize(item.height ?? preset.height),
  };
};

export const autoSides = (
  from: IRect,
  to: IRect,
): { from: ISide; to: ISide } => {
  const a = {
    x: from.position.x + from.size.width / 2,
    y: from.position.y + from.size.height / 2,
  };
  const b = {
    x: to.position.x + to.size.width / 2,
    y: to.position.y + to.size.height / 2,
  };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { from: "e", to: "w" } : { from: "w", to: "e" };
  }
  return dy >= 0 ? { from: "s", to: "n" } : { from: "n", to: "s" };
};

export const uniqueId = (base: string, taken: Set<string>): string => {
  if (!taken.has(base)) {
    taken.add(base);
    return base;
  }
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) suffix += 1;
  const id = `${base}-${suffix}`;
  taken.add(id);
  return id;
};

const rowOf = (sizes: ISize[], origin: IPoint, gap: number): IPoint[] => {
  const height = Math.max(...sizes.map(size => size.height));
  let x = origin.x;
  return sizes.map(size => {
    const point = {
      x: snapCoord(x),
      y: snapCoord(origin.y + (height - size.height) / 2),
    };
    x += size.width + gap;
    return point;
  });
};

const columnOf = (sizes: ISize[], origin: IPoint, gap: number): IPoint[] => {
  const width = Math.max(...sizes.map(size => size.width));
  let y = origin.y;
  return sizes.map(size => {
    const point = {
      x: snapCoord(origin.x + (width - size.width) / 2),
      y: snapCoord(y),
    };
    y += size.height + gap;
    return point;
  });
};

const gridOf = (sizes: ISize[], origin: IPoint, gap: number): IPoint[] => {
  const columns = Math.ceil(Math.sqrt(sizes.length));
  const cellWidth = Math.max(...sizes.map(size => size.width)) + gap;
  const cellHeight = Math.max(...sizes.map(size => size.height)) + gap;
  return sizes.map((size, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return {
      x: snapCoord(
        origin.x + column * cellWidth + (cellWidth - gap - size.width) / 2,
      ),
      y: snapCoord(
        origin.y + row * cellHeight + (cellHeight - gap - size.height) / 2,
      ),
    };
  });
};

export const placeShapes = (
  sizes: ISize[],
  origin: IPoint,
  layout: ILayout,
  gap: number,
): IPoint[] => {
  if (layout === "row") return rowOf(sizes, origin, gap);
  if (layout === "column") return columnOf(sizes, origin, gap);
  if (layout === "grid") return gridOf(sizes, origin, gap);
  return sizes.map(() => ({ ...origin }));
};

const autoOrigin = (snapshot: IBoardSnapshot, gap: number): IPoint => {
  let bottom = 0;
  for (const id of snapshot.doc.order) {
    const position = snapshot.positions[id];
    const size = snapshot.doc.sizes[id];
    if (!position || !size) continue;
    bottom = Math.max(bottom, position.y + size.height);
  }
  return { x: 0, y: snapCoord(bottom + gap * 2) };
};

const catalogOf = (snapshot: IBoardSnapshot, objects: IObjectSpec[]) => {
  const catalog = new Map<string, IRect>();
  for (const object of objects) {
    catalog.set(object.id, { position: object.position, size: object.size });
  }
  for (const id of snapshot.doc.order) {
    const position = snapshot.positions[id];
    const size = snapshot.doc.sizes[id];
    if (position && size) catalog.set(id, { position, size });
  }
  return catalog;
};

const endpointOf = (
  ref: string | number | undefined,
  objects: IObjectSpec[],
  catalog: Map<string, IRect>,
  field: string,
): IRect & { id: string } => {
  if (typeof ref === "number") {
    const object = objects[ref];
    if (!object) throw new Error(`${field} index ${ref} is out of range`);
    return { id: object.id, position: object.position, size: object.size };
  }
  if (typeof ref !== "string")
    throw new Error(`${field} must be an id or index`);
  const drawn = objects.find(object => object.id === ref);
  if (drawn)
    return { id: drawn.id, position: drawn.position, size: drawn.size };
  const rect = catalog.get(ref);
  if (!rect) throw new Error(`${field} references unknown object "${ref}"`);
  return { id: ref, ...rect };
};

const buildObjects = (
  snapshot: IBoardSnapshot,
  request: IDrawRequest,
  taken: Set<string>,
): IObjectSpec[] => {
  const shapes = request.items.filter(item => item.kind !== "arrow");
  const origin =
    request.origin === "auto"
      ? autoOrigin(snapshot, request.gap)
      : request.origin;
  const kinds = shapes.map(item => normalizeShapeKind(item.kind));
  const sizes = kinds.map((kind, index) => resolveSize(kind, shapes[index]));
  const placed = placeShapes(sizes, origin, request.layout, request.gap);
  return shapes.map((item, index) => {
    const kind = kinds[index];
    const id = uniqueId(item.id ?? `d-${kind}-${index + 1}`, taken);
    const align = pick(item.align, ALIGNS, "align");
    return {
      id,
      kind,
      text: item.text ?? "",
      color: resolveColor(kind, item.color),
      align,
      fontSize: pick(item.fontSize, FONT_SIZES, "fontSize"),
      autoWidth: kind === "text" ? true : undefined,
      position: {
        x: snapCoord(item.x ?? placed[index].x),
        y: snapCoord(item.y ?? placed[index].y),
      },
      size: sizes[index],
    };
  });
};

const pick = <T extends string>(
  value: string | undefined,
  allowed: T[],
  field: string,
): T | undefined => {
  if (value === undefined) return undefined;
  if (!allowed.includes(value as T)) {
    throw new Error(`${field} must be one of ${allowed.join(", ")}`);
  }
  return value as T;
};

const buildSides = (arrow: IDrawItem, from: IRect, to: IRect) => {
  const automatic = autoSides(from, to);
  return {
    from: pick(arrow.fromSide, SIDES, "fromSide") ?? automatic.from,
    to: pick(arrow.toSide, SIDES, "toSide") ?? automatic.to,
  };
};

const buildArrow = (
  arrow: IDrawItem,
  index: number,
  objects: IObjectSpec[],
  catalog: Map<string, IRect>,
  taken: Set<string>,
): IConnectorSpec => {
  const from = endpointOf(arrow.from, objects, catalog, "from");
  const to = endpointOf(arrow.to, objects, catalog, "to");
  const sides = buildSides(arrow, from, to);
  const join = pick(arrow.join, JOINTS, "join") ?? "straight";
  const cap = pick(arrow.cap, CAPS, "cap") ?? "arrow";
  return {
    id: uniqueId(arrow.id ?? `c-${index + 1}`, taken),
    from: { objectId: from.id, side: sides.from },
    to: { objectId: to.id, side: sides.to },
    join,
    start: "none",
    end: cap,
    dash: arrow.dashed ? "dashed" : "solid",
    color: arrow.color ?? "shape-gray",
    label: arrow.label,
  };
};

export const buildScene = (
  snapshot: IBoardSnapshot,
  request: IDrawRequest,
): IScene => {
  const taken = new Set(Object.keys(snapshot.doc.objects));
  const takenConnectors = new Set(snapshot.doc.connectors.map(item => item.id));
  const objects = buildObjects(snapshot, request, taken);
  const catalog = catalogOf(snapshot, objects);
  const connectors = request.items
    .filter(item => item.kind === "arrow")
    .map((arrow, index) =>
      buildArrow(arrow, index, objects, catalog, takenConnectors),
    );
  return { objects, connectors };
};

const numberField = (value: unknown, field: string): number | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${field} must be a number`);
  }
  return value;
};

const stringField = (value: unknown, field: string): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`${field} must be a string`);
  return value;
};

const parseOrigin = (value: unknown): IPoint | "auto" => {
  if (value === undefined || value === "auto") return "auto";
  const record = value as Record<string, unknown>;
  const x = numberField(record?.x, "origin.x");
  const y = numberField(record?.y, "origin.y");
  if (x === undefined || y === undefined) {
    throw new Error('origin must be {x, y} or "auto"');
  }
  return { x, y };
};

const parseLayout = (value: unknown): ILayout => {
  if (value === undefined) return "none";
  if (
    value === "row" ||
    value === "column" ||
    value === "grid" ||
    value === "none"
  ) {
    return value;
  }
  throw new Error(`unknown layout "${String(value)}"`);
};

export const parseDrawRequest = (
  raw: Record<string, unknown>,
): IDrawRequest => {
  const shapes = raw.shapes;
  if (!Array.isArray(shapes) || shapes.length === 0) {
    throw new Error("shapes must contain at least one item");
  }
  if (shapes.length > 32)
    throw new Error("shapes must contain at most 32 items");
  const gap = numberField(raw.gap, "gap") ?? 40;
  if (gap < 0 || gap > 400) throw new Error("gap must be within 0..400");
  return {
    origin: parseOrigin(raw.origin),
    layout: parseLayout(raw.layout),
    gap,
    items: shapes.map((item, index) => parseItem(item, index)),
  };
};

const parseItem = (value: unknown, index: number): IDrawItem => {
  if (!value || typeof value !== "object") {
    throw new Error(`shapes[${index}] must be an object`);
  }
  const record = value as Record<string, unknown>;
  const kind = stringField(record.kind, `shapes[${index}].kind`);
  if (!kind) throw new Error(`shapes[${index}].kind is required`);
  return {
    id: stringField(record.id, `shapes[${index}].id`),
    kind,
    text: stringField(record.text, `shapes[${index}].text`),
    color: stringField(record.color, `shapes[${index}].color`),
    size: record.size as IDrawItem["size"],
    width: numberField(record.width, `shapes[${index}].width`),
    height: numberField(record.height, `shapes[${index}].height`),
    x: numberField(record.x, `shapes[${index}].x`),
    y: numberField(record.y, `shapes[${index}].y`),
    align: stringField(record.align, `shapes[${index}].align`),
    fontSize: stringField(record.fontSize, `shapes[${index}].fontSize`),
    from: (record.from as string | number | undefined) ?? undefined,
    to: (record.to as string | number | undefined) ?? undefined,
    fromSide: stringField(record.fromSide, `shapes[${index}].fromSide`),
    toSide: stringField(record.toSide, `shapes[${index}].toSide`),
    join: stringField(record.join, `shapes[${index}].join`),
    cap: stringField(record.cap, `shapes[${index}].cap`),
    label: stringField(record.label, `shapes[${index}].label`),
    dashed: record.dashed === true,
  };
};
