import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { IBoardConnector, IBoardObject, IBoardSnapshot } from "../protocol/types";

export type ILibraryObject = {
  id: string;
  kind: "sticky" | "rect" | "ellipse" | "diamond" | "text" | "image" | "widget" | "section";
  text: string;
  color: string;
  html?: string;
  autoWidth?: boolean;
  align?: "left" | "center" | "right";
  fontSize?: "xs" | "s" | "m" | "l" | "xl";
  locked?: boolean;
  hidden?: boolean;
  outline?: "red" | "amber";
  issue?: unknown;
  parentId?: string;
  expansion?: unknown;
  widget?: unknown;
  size?: { width: number; height: number };
  position?: { x: number; y: number };
  provenance?: { state?: string; title?: string; note?: string; codeRefs?: string[] };
};

export type ILibraryConnector = {
  id: string;
  from: string;
  to: string;
  label?: string;
  fromSide?: "n" | "e" | "s" | "w";
  toSide?: "n" | "e" | "s" | "w";
  join?: "straight" | "curve" | "elbow";
  waypoints?: Array<{ x: number; y: number }>;
  start?: "none" | "arrow" | "circle" | "diamond";
  end?: "none" | "arrow" | "circle" | "diamond";
  dash?: "solid" | "dashed";
  color?: string;
  provenance?: { state?: string; title?: string; note?: string; codeRefs?: string[] };
};

export type ILibraryItem = {
  id: string;
  title: string;
  tags?: string[];
  objects: ILibraryObject[];
  connectors?: ILibraryConnector[];
};

export type ILibraryPack = {
  schema: 1;
  id: string;
  version: number;
  title: string;
  category: string;
  tags?: string[];
  items: ILibraryItem[];
};

const KIND_LABEL: Record<string, string> = {
  sticky: "Sticky note",
  rect: "Rectangle",
  ellipse: "Ellipse",
  diamond: "Diamond",
  text: "Text",
  image: "Image",
  widget: "Widget",
  section: "Section",
};

const DEFAULT_SIZE: Record<string, { width: number; height: number }> = {
  sticky: { width: 180, height: 120 },
  rect: { width: 220, height: 96 },
  ellipse: { width: 200, height: 108 },
  diamond: { width: 200, height: 120 },
  text: { width: 280, height: 40 },
  image: { width: 240, height: 160 },
  widget: { width: 420, height: 260 },
  section: { width: 360, height: 240 },
};

const findBuiltinDir = () => {
  const candidates = [
    fileURLToPath(new URL("../../libraries", import.meta.url)),
    fileURLToPath(new URL("../libraries", import.meta.url)),
    join(process.cwd(), "libraries"),
    join(process.cwd(), "tools", "st3-skill", "libraries"),
  ];
  return candidates.find(candidate => existsSync(join(candidate, "index.json"))) ?? candidates[0]!;
};

export const projectLibrariesDir = () =>
  process.env.ST3_LIBRARIES_DIR ?? join(process.env.ST3_PROJECT_DIR ?? process.cwd(), ".st3", "libraries");

const readPackFile = (path: string): ILibraryPack | null => {
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as ILibraryPack;
    if (
      value.schema !== 1 ||
      typeof value.id !== "string" ||
      typeof value.title !== "string" ||
      !Array.isArray(value.items)
    ) {
      return null;
    }
    const items = value.items.filter(
      item =>
        item &&
        typeof item.id === "string" &&
        typeof item.title === "string" &&
        Array.isArray(item.objects) &&
        item.objects.every(
          object =>
            object &&
            typeof object.id === "string" &&
            typeof object.text === "string" &&
            typeof KIND_LABEL[object.kind] === "string",
        ),
    );
    return { ...value, items };
  } catch {
    return null;
  }
};

const readDirPacks = (dir: string): ILibraryPack[] => {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(name => name.endsWith(".json") && name !== "index.json")
    .map(name => readPackFile(join(dir, name)))
    .filter((pack): pack is ILibraryPack => Boolean(pack));
};

export const listLibraryPacks = (): ILibraryPack[] => {
  const builtin = readDirPacks(findBuiltinDir());
  const project = readDirPacks(projectLibrariesDir());
  const byId = new Map<string, ILibraryPack>();
  for (const pack of builtin) byId.set(pack.id, pack);
  for (const pack of project) byId.set(pack.id, pack);
  return [...byId.values()];
};

export const listLibraryItems = (filter: {
  query?: string;
  pack?: string;
  tag?: string;
} = {}) => {
  const query = filter.query?.trim().toLowerCase();
  const results: Array<{
    id: string;
    title: string;
    packId: string;
    packTitle: string;
    category: string;
    tags: string[];
    objects: number;
    connectors: number;
    codeRefs: string[];
  }> = [];
  for (const pack of listLibraryPacks()) {
    if (filter.pack && pack.id !== filter.pack) continue;
    for (const item of pack.items) {
      const codeRefs = item.objects.flatMap(object => object.provenance?.codeRefs ?? []);
      const text = `${item.id} ${item.title} ${(item.tags ?? []).join(" ")} ${pack.title} ${codeRefs.join(" ")}`.toLowerCase();
      if (query && !text.includes(query)) continue;
      if (filter.tag && !(item.tags ?? []).includes(filter.tag) && !(pack.tags ?? []).includes(filter.tag)) {
        continue;
      }
      results.push({
        id: item.id,
        title: item.title,
        packId: pack.id,
        packTitle: pack.title,
        category: pack.category,
        tags: item.tags ?? [],
        objects: item.objects.length,
        connectors: item.connectors?.length ?? 0,
        codeRefs,
      });
    }
  }
  return results;
};

export const getLibraryItem = (itemId: string): { pack: ILibraryPack; item: ILibraryItem } | null => {
  for (const pack of listLibraryPacks()) {
    const item = pack.items.find(entry => entry.id === itemId);
    if (item) return { pack, item };
  }
  return null;
};

const boardBottom = (snapshot: IBoardSnapshot) => {
  let bottom = 0;
  for (const id of snapshot.doc.order) {
    const position = snapshot.positions[id];
    const size = snapshot.doc.sizes[id];
    if (position && size) bottom = Math.max(bottom, position.y + size.height);
  }
  return bottom;
};

export const insertLibraryItem = (
  snapshot: IBoardSnapshot,
  itemId: string,
  options: { x?: number; y?: number; tabId?: string | null } = {},
) => {
  const found = getLibraryItem(itemId);
  if (!found) throw new Error("library_item_not_found");
  const item = found.item;
  if (item.objects.length > 200) throw new Error("library_item_too_large");
  const baseX = typeof options.x === "number" ? options.x : 40;
  const baseY = typeof options.y === "number" ? options.y : boardBottom(snapshot) + 40;
  const idMap = new Map<string, string>();
  const usedIds = new Set(Object.keys(snapshot.doc.objects));
  const usedConnectorIds = new Set(snapshot.doc.connectors.map(connector => connector.id));
  const objectIds: string[] = [];
  item.objects.forEach((entry, index) => {
    let id = `lib-${item.id}-${index + 1}`;
    let suffix = 2;
    while (usedIds.has(id)) id = `lib-${item.id}-${index + 1}-${suffix++}`;
    usedIds.add(id);
    idMap.set(entry.id, id);
    const size = entry.size ?? DEFAULT_SIZE[entry.kind] ?? { width: 200, height: 100 };
    const relative = entry.position ?? {
      x: (index % 4) * 260,
      y: Math.floor(index / 4) * 150,
    };
    const { id: _id, kind: _kind, text: _text, color: _color, size: _size, position: _position, provenance, ...extra } = entry;
    const object: IBoardObject = {
      ...(extra as Partial<IBoardObject>),
      id,
      kind: entry.kind,
      text: entry.text,
      color: entry.color || "shape-gray-tint",
      ...(entry.provenance
        ? {
            provenance: {
              state: (entry.provenance.state ?? "proposed") as "proposed",
              title: entry.provenance.title,
              note: entry.provenance.note,
              codeRefs: entry.provenance.codeRefs,
            },
          }
        : {}),
    };
    snapshot.doc.objects[id] = object;
    snapshot.doc.sizes[id] = size;
    snapshot.positions[id] = { x: relative.x + baseX, y: relative.y + baseY };
    snapshot.doc.order.push(id);
    objectIds.push(id);
  });
  const connectorIds: string[] = [];
  (item.connectors ?? []).forEach((connector, index) => {
    const from = idMap.get(connector.from);
    const to = idMap.get(connector.to);
    if (!from || !to) return;
    let id = `lib-${item.id}-c${index + 1}`;
    let suffix = 2;
    while (usedConnectorIds.has(id)) id = `lib-${item.id}-c${index + 1}-${suffix++}`;
    usedConnectorIds.add(id);
    const next: IBoardConnector = {
      id,
      from: { objectId: from, side: connector.fromSide ?? "e" },
      to: { objectId: to, side: connector.toSide ?? "w" },
      label: connector.label,
      join: connector.join,
      waypoints: connector.waypoints,
      start: connector.start,
      end: connector.end,
      dash: connector.dash,
      color: connector.color,
      provenance: connector.provenance as IBoardConnector["provenance"],
    };
    snapshot.doc.connectors.push(next);
    connectorIds.push(id);
  });
  if (options.tabId) {
    const tab = snapshot.doc.tabs?.find(entry => entry.id === options.tabId);
    if (!tab) throw new Error("tab_not_found");
    for (const id of objectIds) {
      if (!tab.objectIds.includes(id)) tab.objectIds.push(id);
    }
  }
  return { packId: found.pack.id, itemId: item.id, objectIds, connectorIds };
};

export const createLibraryItemFromSelection = (
  snapshot: IBoardSnapshot,
  objectIds: string[],
  title: string,
  tags: string[] = [],
): ILibraryItem => {
  const ids = objectIds.filter(id => Boolean(snapshot.doc.objects[id])).slice(0, 200);
  if (ids.length === 0) throw new Error("library_selection_empty");
  const positions = ids
    .map(id => snapshot.positions[id])
    .filter((position): position is { x: number; y: number } => Boolean(position));
  const minX = positions.length ? Math.min(...positions.map(position => position.x)) : 0;
  const minY = positions.length ? Math.min(...positions.map(position => position.y)) : 0;
  const idMap = new Map<string, string>();
  const objects: ILibraryObject[] = [];
  for (const id of ids) {
    const object = snapshot.doc.objects[id];
    if (!object || !KIND_LABEL[object.kind]) continue;
    const newId = `item-${idMap.size + 1}`;
    idMap.set(id, newId);
    const position = snapshot.positions[id];
    const entry: ILibraryObject = {
      ...(object as unknown as Partial<ILibraryObject>),
      id: newId,
      kind: object.kind as ILibraryObject["kind"],
      text: object.text,
      color: object.color,
      size: snapshot.doc.sizes[id],
      position: position ? { x: position.x - minX, y: position.y - minY } : undefined,
    };
    if (object.provenance) {
      entry.provenance = {
        state: object.provenance.state,
        title: object.provenance.title,
        note: object.provenance.note,
        codeRefs: object.provenance.codeRefs,
      };
    }
    objects.push(entry);
  }
  const connectors: ILibraryConnector[] = snapshot.doc.connectors
    .filter(connector => idMap.has(connector.from.objectId) && idMap.has(connector.to.objectId))
    .map((connector, index) => ({
      id: `c${index + 1}`,
      from: idMap.get(connector.from.objectId)!,
      to: idMap.get(connector.to.objectId)!,
      label: connector.label,
      fromSide: connector.from.side,
      toSide: connector.to.side,
      join: connector.join,
      waypoints: connector.waypoints,
      start: connector.start,
      end: connector.end,
      dash: connector.dash,
      color: connector.color,
      provenance: connector.provenance,
    }));
  return {
    id: `custom-${randomUUID().slice(0, 8)}`,
    title: title.trim() || "Custom item",
    tags,
    objects,
    connectors,
  };
};

export const saveProjectLibraryItem = (item: ILibraryItem) => {
  const dir = projectLibrariesDir();
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "project.json");
  const existing = readPackFile(path) ?? {
    schema: 1 as const,
    id: "project",
    version: 1,
    title: "Project library",
    category: "project",
    tags: [],
    items: [],
  };
  const items = existing.items.filter(entry => entry.id !== item.id);
  items.push(item);
  const next: ILibraryPack = { ...existing, items };
  const temp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temp, JSON.stringify(next, null, 2) + "\n");
  renameSync(temp, path);
  return item;
};

export const deleteProjectLibraryItem = (itemId: string) => {
  const path = join(projectLibrariesDir(), "project.json");
  const existing = readPackFile(path);
  if (!existing) return false;
  const items = existing.items.filter(item => item.id !== itemId);
  if (items.length === existing.items.length) return false;
  const temp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temp, JSON.stringify({ ...existing, items }, null, 2) + "\n");
  renameSync(temp, path);
  return true;
};
