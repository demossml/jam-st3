import {
  COLOR_IDS as PROTOCOL_COLOR_IDS,
  TEXT_COLOR_IDS as PROTOCOL_TEXT_COLOR_IDS,
  type IBoardIssue,
  type IProvenance,
} from "@uikit/protocol";

export type Tool =
  | "select"
  | "hand"
  | "sticky"
  | "rect"
  | "ellipse"
  | "diamond"
  | "text"
  | "section";

export type ObjectKind =
  | "sticky"
  | "rect"
  | "ellipse"
  | "diamond"
  | "text"
  | "image"
  | "section"
  | "widget";

export type StickerColorId =
  | "sticker-white"
  | "sticker-gray"
  | "sticker-salmon"
  | "sticker-peach"
  | "sticker-yellow"
  | "sticker-green"
  | "sticker-mint"
  | "sticker-blue"
  | "sticker-lavender"
  | "sticker-pink";

export type ShapeColorId =
  | "shape-black"
  | "shape-gray"
  | "shape-red"
  | "shape-orange"
  | "shape-yellow"
  | "shape-green"
  | "shape-teal"
  | "shape-blue"
  | "shape-purple"
  | "shape-magenta"
  | "shape-white"
  | "shape-gray-tint"
  | "shape-gray-soft"
  | "shape-red-tint"
  | "shape-orange-tint"
  | "shape-yellow-tint"
  | "shape-green-tint"
  | "shape-teal-tint"
  | "shape-blue-tint"
  | "shape-purple-tint"
  | "shape-magenta-tint"
  | "shape-white-tint";

export type ColorId = StickerColorId | ShapeColorId;
export type TextColorId =
  | "yellow"
  | "pink"
  | "blue"
  | "green"
  | "orange"
  | "lavender";

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type TextAlign = "left" | "center" | "right";
export type FontSize = "xs" | "s" | "m" | "l" | "xl";

export const FONT_SIZES: Record<FontSize, { label: string; px: number }> = {
  xs: { label: "XS", px: 12 },
  s: { label: "S", px: 14 },
  m: { label: "M", px: 18 },
  l: { label: "L", px: 24 },
  xl: { label: "XL", px: 32 },
};

export const FONT_SIZE_OPTIONS: FontSize[] = ["xl", "l", "m", "s", "xs"];

export type ConnectorSide = "n" | "e" | "s" | "w";
export type ConnectorJoin = "straight" | "curve" | "elbow";
export type ConnectorCap = "none" | "arrow" | "circle" | "diamond";
export type ConnectorColor = ShapeColorId;

export type ConnectorStyle = {
  join: ConnectorJoin;
  dash: "solid" | "dashed";
  color: ConnectorColor;
  start: ConnectorCap;
  end: ConnectorCap;
};

export const DEFAULT_CONNECTOR_STYLE: ConnectorStyle = {
  join: "curve",
  dash: "solid",
  color: "shape-gray",
  start: "none",
  end: "none",
};

export type Connector = {
  id: string;
  from: { objectId: string; side: ConnectorSide; portId?: string };
  to: { objectId: string; side: ConnectorSide; portId?: string };
  join?: ConnectorJoin;
  dash?: "solid" | "dashed";
  hidden?: boolean;
  color?: ConnectorColor;
  start?: ConnectorCap;
  end?: ConnectorCap;
  provenance?: IProvenance;
  /** Custom elbow vertices, excluding the two attached endpoints. */
  waypoints?: Point[];
  label?: string;
  labelAt?: number;
};

export function connectorStyle(connector: Connector): ConnectorStyle {
  return {
    join: connector.join ?? DEFAULT_CONNECTOR_STYLE.join,
    dash: connector.dash ?? DEFAULT_CONNECTOR_STYLE.dash,
    color: normalizeConnectorColor(connector.color),
    start: connector.start ?? DEFAULT_CONNECTOR_STYLE.start,
    end: connector.end ?? DEFAULT_CONNECTOR_STYLE.end,
  };
}

export type BoardObject = {
  id: string;
  kind: ObjectKind;
  text: string;
  /** Sanitized rich text, when the object has more than line breaks. */
  html?: string;
  /** Text objects grow horizontally with their content until resized. */
  autoWidth?: boolean;
  color: ColorId;
  /** Text color for plain text objects. Fill colors still drive shapes. */
  textColor?: TextColorId;
  align?: TextAlign;
  fontSize?: FontSize;
  locked?: boolean;
  hidden?: boolean;
  outline?: "red" | "amber";
  issue?: IBoardIssue;
  provenance?: IProvenance;
  parentId?: string;
  expansion?: import("@uikit/protocol").IExpansionRef;
  expansionChild?: { status: "draft" | "stable" | "changed" | "removed" | "error" };
  widget?: { type: "table" | "mindmap" | "timeline" | "sequence" | "wireframe"; version?: number; title?: string; data: Record<string, unknown>; ports?: Array<{ id: string; x: number; y: number; label?: string }> };
};

const LEGACY_STICKER: Record<string, StickerColorId> = {
  yellow: "sticker-yellow",
  pink: "sticker-pink",
  blue: "sticker-blue",
  green: "sticker-green",
  orange: "sticker-peach",
  lavender: "sticker-lavender",
};

const LEGACY_SHAPE: Record<string, ShapeColorId> = {
  yellow: "shape-yellow-tint",
  pink: "shape-magenta-tint",
  blue: "shape-blue-tint",
  green: "shape-green-tint",
  orange: "shape-orange-tint",
  lavender: "shape-purple-tint",
};

export const normalizeSavedColor = (object: BoardObject) => {
  const color = object.color as string;
  const legacy = color;
  if (object.textColor && !isTextColor(object.textColor)) {
    object.textColor = undefined;
  }
  if (object.kind === "text") {
    if (!object.textColor && isTextColor(legacy)) {
      object.textColor = legacy;
    }
    object.color = "shape-white";
    return;
  }
  if (object.kind === "sticky") {
    object.color = isStickerColor(color)
      ? color
      : (LEGACY_STICKER[legacy] ?? "sticker-yellow");
    object.textColor = undefined;
    return;
  }
  if (object.kind === "image") {
    object.color = "shape-white";
    object.textColor = undefined;
    return;
  }
  if (object.kind === "section") {
    object.color = "shape-white";
    object.textColor = undefined;
    return;
  }
  object.color = isShapeColor(color)
    ? color
    : (LEGACY_SHAPE[legacy] ?? "shape-blue-tint");
  object.textColor = undefined;
};

export function fontSizeOf(object: BoardObject): FontSize {
  return object.fontSize ?? "m";
}

export function canChangeFontSize(object: BoardObject) {
  return (
    object.kind === "rect" ||
    object.kind === "ellipse" ||
    object.kind === "diamond" ||
    object.kind === "text"
  );
}

export function fontSizePx(object: BoardObject): number | undefined {
  if (!canChangeFontSize(object)) return undefined;
  return FONT_SIZES[fontSizeOf(object)].px;
}

export function alignOf(object: BoardObject): TextAlign {
  if (object.align) return object.align;
  return object.kind === "sticky" || object.kind === "text" ? "left" : "center";
}

export type BoardGroup = {
  id: string;
  objectIds: string[];
};

export type BoardTabMemory = {
  summary?: string;
  openQuestions?: string[];
  decisions?: string[];
  changedFiles?: string[];
  linkedTests?: string[];
  linkedRules?: string[];
  analysisRunIds?: string[];
  verified?: string[];
  unknowns?: string[];
  updatedAt?: number;
  sourceRev?: number;
};

export type BoardTab = {
  id: string;
  title: string;
  objectIds: string[];
  kind?: "domain" | "workflow" | "diagram";
  aliases?: string[];
  description?: string;
  tags?: string[];
  createdBy?: "user" | "agent" | "auto-split";
  parentTabIds?: string[];
  cloneOf?: string[];
  createdAt?: number;
  updatedAt?: number;
  memory?: BoardTabMemory;
};

export type BoardDoc = {
  version: 1;
  title: string;
  objects: Record<string, BoardObject>;
  connectors: Connector[];
  sizes: Record<string, Size>;
  order: string[];
  groups?: BoardGroup[];
  tabs?: BoardTab[];
};

export type BoardStateDoc = {
  doc: BoardDoc;
  positions: Record<string, Point>;
};

export type BoardSnapshot = BoardStateDoc & {
  selected: string[];
};

export type SavedViewport = { x: number; y: number; zoom: number };

export const STORAGE_KEY = "uikit-board-v1";

export type ColorSpec = {
  fill: string;
  ink: string;
  border?: string;
  label: string;
  palette: "sticker" | "shape";
  variant?: "solid" | "tint";
};

const darkInk = (fill: string) => {
  const value = Number.parseInt(fill.slice(1), 16);
  const channel = (offset: number) =>
    Math.round(((value >> offset) & 0xff) * 0.2)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(16)}${channel(8)}${channel(0)}`;
};

const whiteInk = "#ffffff";

const sticker = (fill: string, label: string): ColorSpec => ({
  fill,
  ink: darkInk(fill),
  label,
  palette: "sticker",
});

const solid = (
  fill: string,
  ink: string,
  border: string,
  label: string,
): ColorSpec => ({
  fill,
  ink,
  border,
  label,
  palette: "shape",
  variant: "solid",
});

const tint = (fill: string, border: string, label: string): ColorSpec => ({
  fill,
  ink: darkInk(fill),
  border,
  label,
  palette: "shape",
  variant: "tint",
});

export const COLORS = {
  "sticker-white": sticker("#ffffff", "White"),
  "sticker-gray": sticker("#e6e6e6", "Light gray"),
  "sticker-salmon": sticker("#ffafa3", "Salmon"),
  "sticker-peach": sticker("#ffd3a9", "Peach"),
  "sticker-yellow": sticker("#ffe299", "Yellow"),
  "sticker-green": sticker("#b2efbd", "Green"),
  "sticker-mint": sticker("#b3f4ee", "Mint"),
  "sticker-blue": sticker("#a8daff", "Blue"),
  "sticker-lavender": sticker("#d3bdff", "Lavender"),
  "sticker-pink": sticker("#fea8dc", "Pink"),
  "shape-black": solid("#1e1e1e", whiteInk, "#242424", "Black"),
  "shape-gray": solid("#757575", whiteInk, "#424242", "Gray"),
  "shape-red": solid("#f34822", whiteInk, "#bd2914", "Red"),
  "shape-orange": solid("#ff9e42", darkInk("#ff9e42"), "#eb7501", "Orange"),
  "shape-yellow": solid("#ffc942", darkInk("#ffc942"), "#e8a302", "Yellow"),
  "shape-green": solid("#65d675", darkInk("#65d675"), "#419c4e", "Green"),
  "shape-teal": solid("#5ad8cc", darkInk("#5ad8cc"), "#369e94", "Teal"),
  "shape-blue": solid("#3cadff", whiteInk, "#007ad3", "Blue"),
  "shape-purple": solid("#874fff", whiteInk, "#5427b4", "Purple"),
  "shape-magenta": solid("#f849c1", whiteInk, "#b42487", "Magenta"),
  "shape-white": solid("#ffffff", darkInk("#ffffff"), "#757575", "White"),
  "shape-gray-tint": tint("#b3b3b3", "#797979", "Gray"),
  "shape-gray-soft": tint("#d9d9d9", "#a5a5a5", "Light gray"),
  "shape-red-tint": tint("#ffc7c2", "#f34822", "Light red"),
  "shape-orange-tint": tint("#ffe0c2", "#ff9e42", "Light orange"),
  "shape-yellow-tint": tint("#ffecbd", "#ffc942", "Light yellow"),
  "shape-green-tint": tint("#cdf4d4", "#65d675", "Light green"),
  "shape-teal-tint": tint("#c5fbf6", "#5ad8cc", "Light teal"),
  "shape-blue-tint": tint("#c2e5ff", "#3cadff", "Light blue"),
  "shape-purple-tint": tint("#dccbff", "#874fff", "Light purple"),
  "shape-magenta-tint": tint("#ffc2ec", "#f849c1", "Light magenta"),
  "shape-white-tint": tint("#f5f5f5", "#929292", "Off-white"),
} satisfies Record<(typeof PROTOCOL_COLOR_IDS)[number], ColorSpec>;

export const STICKER_COLOR_IDS: StickerColorId[] = [
  "sticker-white",
  "sticker-gray",
  "sticker-salmon",
  "sticker-peach",
  "sticker-yellow",
  "sticker-green",
  "sticker-mint",
  "sticker-blue",
  "sticker-lavender",
  "sticker-pink",
];

export const SHAPE_SOLID_COLOR_IDS: ShapeColorId[] = [
  "shape-black",
  "shape-gray",
  "shape-red",
  "shape-orange",
  "shape-yellow",
  "shape-green",
  "shape-teal",
  "shape-blue",
  "shape-purple",
  "shape-magenta",
  "shape-white",
];

export const SHAPE_TINT_COLOR_IDS: ShapeColorId[] = [
  "shape-gray-tint",
  "shape-gray-soft",
  "shape-red-tint",
  "shape-orange-tint",
  "shape-yellow-tint",
  "shape-green-tint",
  "shape-teal-tint",
  "shape-blue-tint",
  "shape-purple-tint",
  "shape-magenta-tint",
  "shape-white-tint",
];

export const SHAPE_COLOR_IDS: ShapeColorId[] = [
  ...SHAPE_SOLID_COLOR_IDS,
  ...SHAPE_TINT_COLOR_IDS,
];

export const COLOR_IDS: ColorId[] = [...STICKER_COLOR_IDS, ...SHAPE_COLOR_IDS];

const LEGACY_EDGE: Record<string, ShapeColorId> = {
  ink: "shape-gray",
  purple: "shape-purple",
  blue: "shape-blue",
  green: "shape-green",
  orange: "shape-orange",
  red: "shape-red",
};

export const normalizeConnectorColor = (
  color: string | undefined,
): ConnectorColor => {
  if (color && isShapeColor(color)) return color;
  return LEGACY_EDGE[color ?? ""] ?? DEFAULT_CONNECTOR_STYLE.color;
};

export const EDGE_COLORS: Record<
  ConnectorColor,
  { stroke: string; label: string }
> = Object.fromEntries(
  SHAPE_COLOR_IDS.map(color => {
    const spec = COLORS[color];
    return [
      color,
      {
        stroke: spec.border ?? "#242424",
        label: `${spec.variant === "tint" ? "Tint" : "Solid"} ${spec.label}`,
      },
    ];
  }),
) as Record<ConnectorColor, { stroke: string; label: string }>;

export const EDGE_COLOR_IDS = SHAPE_COLOR_IDS;

export const TEXT_COLORS = {
  yellow: { ink: "#6b5100", label: "Yellow" },
  pink: { ink: "#8c2f52", label: "Pink" },
  blue: { ink: "#1f4f7a", label: "Blue" },
  green: { ink: "#1e5c3a", label: "Green" },
  orange: { ink: "#7a4310", label: "Orange" },
  lavender: { ink: "#4b3b8f", label: "Lavender" },
} satisfies Record<
  (typeof PROTOCOL_TEXT_COLOR_IDS)[number],
  { ink: string; label: string }
>;

export const TEXT_COLOR_IDS = Object.keys(TEXT_COLORS) as TextColorId[];

const stickerSet = new Set<string>(STICKER_COLOR_IDS);
const shapeSet = new Set<string>(SHAPE_COLOR_IDS);
const textSet = new Set<string>(TEXT_COLOR_IDS);

export const isStickerColor = (color: string): color is StickerColorId =>
  stickerSet.has(color);

export const isShapeColor = (color: string): color is ShapeColorId =>
  shapeSet.has(color);

export const isTextColor = (color: string): color is TextColorId =>
  textSet.has(color);

export type ColorPalette = "text" | "sticker" | "shape";

export const gridWorldSpacing = (zoom: number): number => {
  let spacing = 24;
  const safeZoom = Math.max(0.0001, zoom);
  while (spacing * safeZoom < 8) spacing *= 4;
  while (spacing * safeZoom >= 32) spacing /= 2;
  return spacing;
};

export const colorPaletteForObjects = (
  objects: BoardObject[],
): ColorPalette | null => {
  if (!objects.length) return null;
  if (
    objects.some(
      object => object.kind === "text" && /<pre[\s>]/i.test(object.html ?? ""),
    )
  ) {
    return null;
  }
  if (objects.every(object => object.kind === "text")) return "text";
  if (objects.every(object => object.kind === "sticky")) return "sticker";
  if (
    objects.every(
      object =>
        object.kind === "rect" ||
        object.kind === "ellipse" ||
        object.kind === "diamond",
    )
  ) {
    return "shape";
  }
  return null;
};

export const colorForKind = (kind: ObjectKind): ColorId => {
  if (kind === "sticky") return "sticker-yellow";
  if (kind === "rect" || kind === "ellipse" || kind === "diamond") {
    return "shape-blue-tint";
  }
  return "shape-white";
};

export const TOOLS: {
  tool: Tool;
  label: string;
  shortcut: string;
}[] = [
  { tool: "select", label: "Select", shortcut: "V" },
  { tool: "hand", label: "Hand", shortcut: "H" },
  { tool: "sticky", label: "Sticky note", shortcut: "S" },
  { tool: "rect", label: "Rectangle", shortcut: "R" },
  { tool: "ellipse", label: "Ellipse", shortcut: "O" },
  { tool: "diamond", label: "Diamond", shortcut: "D" },
  { tool: "text", label: "Text", shortcut: "T" },
  { tool: "section", label: "Section", shortcut: "F" },
];

export const KIND_LABEL: Record<ObjectKind, string> = {
  sticky: "Sticky note",
  rect: "Rectangle",
  ellipse: "Ellipse",
  diamond: "Diamond",
  text: "Text",
  image: "Image",
  section: "Section",
  widget: "Widget",
};

export const DEFAULT_SIZE: Record<ObjectKind, Size> = {
  sticky: { width: 200, height: 200 },
  rect: { width: 240, height: 120 },
  ellipse: { width: 220, height: 140 },
  diamond: { width: 200, height: 160 },
  text: { width: 320, height: 40 },
  image: { width: 320, height: 240 },
  section: { width: 640, height: 420 },
  widget: { width: 440, height: 280 },
};

export const MIN_SIZE: Record<ObjectKind, Size> = {
  sticky: { width: 120, height: 120 },
  rect: { width: 40, height: 40 },
  ellipse: { width: 40, height: 40 },
  diamond: { width: 60, height: 60 },
  text: { width: 80, height: 24 },
  image: { width: 40, height: 40 },
  section: { width: 240, height: 160 },
  widget: { width: 220, height: 140 },
};

const seedDoc = (): BoardDoc => ({
  version: 1,
  title: "Untitled board",
  objects: {
    welcome: {
      id: "welcome",
      kind: "sticky",
      text: "Welcome to the board.\n\nDouble-click any object to edit it. Drag to move, use a corner to resize.",
      color: "sticker-yellow",
    },
    shape: {
      id: "shape",
      kind: "rect",
      text: "Drag me",
      color: "shape-blue-tint",
    },
    note: {
      id: "note",
      kind: "text",
      text: "Press S for a sticky, T for text, or pick a shape below.",
      autoWidth: false,
      color: "shape-white",
      textColor: "lavender",
    },
  },
  connectors: [],
  sizes: {
    welcome: { width: 200, height: 200 },
    shape: { width: 240, height: 120 },
    note: { width: 384, height: 56 },
  },
  order: ["welcome", "shape", "note"],
});

const seedPositions = (): Record<string, Point> => ({
  welcome: { x: 120, y: 120 },
  shape: { x: 400, y: 160 },
  note: { x: 120, y: 384 },
});

export const createSeed = (): BoardStateDoc => ({
  doc: seedDoc(),
  positions: seedPositions(),
});

export function boundsOf(
  ids: string[],
  doc: BoardDoc,
  positions: Record<string, Point>,
) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const id of ids) {
    const position = positions[id];
    const size = doc.sizes[id];
    if (!position || !size) continue;
    left = Math.min(left, position.x);
    top = Math.min(top, position.y);
    right = Math.max(right, position.x + size.width);
    bottom = Math.max(bottom, position.y + size.height);
  }
  if (!Number.isFinite(left)) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function loadSaved():
  | (BoardStateDoc & { viewport?: SavedViewport })
  | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      doc?: BoardDoc;
      positions?: Record<string, Point>;
      viewport?: SavedViewport;
    };
    const doc = parsed.doc;
    const positions = parsed.positions;
    if (!doc || !positions) return null;
    if (doc.version !== 1) return null;
    if (!doc.objects || !doc.sizes || !Array.isArray(doc.order)) return null;
    for (const id of doc.order) {
      if (!doc.objects[id] || !doc.sizes[id] || !positions[id]) return null;
      normalizeSavedColor(doc.objects[id]);
    }
    const sides = new Set(["n", "e", "s", "w"]);
    const connectors = Array.isArray(doc.connectors)
      ? doc.connectors
          .filter(
            connector =>
              connector &&
              connector.from &&
              connector.to &&
              doc.objects[connector.from.objectId] &&
              doc.objects[connector.to.objectId] &&
              sides.has(connector.from.side) &&
              sides.has(connector.to.side),
          )
          .map(connector => ({
            ...connector,
            color: normalizeConnectorColor(connector.color),
            waypoints: Array.isArray(connector.waypoints)
              ? connector.waypoints
                  .filter(
                    point =>
                      point &&
                      Number.isFinite(point.x) &&
                      Number.isFinite(point.y),
                  )
                  .map(point => ({ x: point.x, y: point.y }))
              : undefined,
          }))
      : [];
    doc.connectors = connectors;
    return { doc, positions, viewport: parsed.viewport };
  } catch {
    return null;
  }
}

export function saveNow(
  doc: BoardDoc,
  positions: Record<string, Point>,
  viewport: SavedViewport,
) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ doc, positions, viewport }),
    );
  } catch {
    // Storage full or blocked; nothing useful to do in a prototype.
  }
}
