import type { IBoardSnapshot } from "@uikit/protocol";
import {
  normalizeShapeKind,
  resolveColor,
  snapSize,
  type IAlign,
  type IFontSize,
  type IObjectSpec,
  type IScene,
  type IShapeKind,
} from "./draw";
import { planSectionIds } from "./plan";

export const emptySnapshot = (title = "board"): IBoardSnapshot => ({
  doc: {
    version: 1,
    title,
    objects: {},
    connectors: [],
    sizes: {},
    order: [],
    groups: [],
  },
  positions: {},
});

export type IObjectPatch = {
  id: string;
  text?: string;
  kind?: string;
  color?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
};

export const applyObject = (
  snapshot: IBoardSnapshot,
  spec: IObjectSpec,
): IBoardSnapshot => {
  const next = structuredClone(snapshot);
  const existing = next.doc.objects[spec.id];
  next.doc.objects[spec.id] = {
    ...existing,
    id: spec.id,
    kind: spec.kind,
    text: spec.text,
    color: spec.color,
    align: spec.align ?? existing?.align,
    fontSize: spec.fontSize ?? existing?.fontSize,
    autoWidth: spec.autoWidth ?? existing?.autoWidth,
  };
  if (!next.doc.order.includes(spec.id)) next.doc.order.push(spec.id);
  next.doc.sizes[spec.id] = { ...spec.size };
  next.positions[spec.id] = { ...spec.position };
  return next;
};

export const applyConnector = (
  snapshot: IBoardSnapshot,
  spec: IScene["connectors"][number],
): IBoardSnapshot => {
  const missing = [spec.from.objectId, spec.to.objectId].filter(
    id => !snapshot.doc.objects[id],
  );
  if (missing.length > 0) {
    throw new Error(
      `connector ${spec.id} references a missing object: ${missing.join(", ")}`,
    );
  }
  const next = structuredClone(snapshot);
  const index = next.doc.connectors.findIndex(item => item.id === spec.id);
  next.doc.connectors =
    index >= 0
      ? next.doc.connectors.map(item => (item.id === spec.id ? spec : item))
      : [...next.doc.connectors, spec];
  return next;
};

export const applyScene = (
  snapshot: IBoardSnapshot,
  scene: IScene,
): IBoardSnapshot =>
  scene.connectors.reduce(
    applyConnector,
    scene.objects.reduce(applyObject, snapshot),
  );

const or = <T>(...values: Array<T | undefined>): T =>
  values.find(value => value !== undefined) as T;

const patchGeometry = (snapshot: IBoardSnapshot, patch: IObjectPatch) => {
  const position = snapshot.positions[patch.id];
  const size = snapshot.doc.sizes[patch.id];
  return {
    position: {
      x: or(patch.x, position?.x, 0),
      y: or(patch.y, position?.y, 0),
    },
    size: {
      width: snapSize(or(patch.width, size?.width, 200)),
      height: snapSize(or(patch.height, size?.height, 60)),
    },
  };
};

const patchKind = (
  patch: IObjectPatch,
  existing: IBoardSnapshot["doc"]["objects"][string] | undefined,
): IShapeKind => {
  if (patch.kind) return normalizeShapeKind(patch.kind);
  return (existing?.kind as IShapeKind | undefined) ?? "sticky";
};

const patchColor = (
  patch: IObjectPatch,
  kind: IShapeKind,
  existing: IBoardSnapshot["doc"]["objects"][string] | undefined,
) => {
  if (patch.color) return resolveColor(kind, patch.color);
  return existing?.color ?? resolveColor(kind);
};

export const applyPatch = (
  snapshot: IBoardSnapshot,
  patch: IObjectPatch,
): IBoardSnapshot => {
  const existing = snapshot.doc.objects[patch.id];
  const kind = patchKind(patch, existing);
  return applyObject(snapshot, {
    id: patch.id,
    kind,
    text: or(patch.text, existing?.text, ""),
    color: patchColor(patch, kind, existing),
    align: existing?.align as IAlign | undefined,
    fontSize: existing?.fontSize as IFontSize | undefined,
    autoWidth: existing?.autoWidth,
    ...patchGeometry(snapshot, patch),
  });
};

export const removeObjects = (
  snapshot: IBoardSnapshot,
  ids: string[],
): IBoardSnapshot => {
  const drop = new Set(ids);
  if (drop.size === 0) return snapshot;
  const next = structuredClone(snapshot);
  for (const id of drop) {
    delete next.doc.objects[id];
    delete next.doc.sizes[id];
    delete next.positions[id];
  }
  next.doc.order = next.doc.order.filter(id => !drop.has(id));
  next.doc.connectors = next.doc.connectors.filter(
    connector =>
      !drop.has(connector.from.objectId) && !drop.has(connector.to.objectId),
  );
  next.doc.groups = (next.doc.groups ?? [])
    .map(group => ({
      ...group,
      objectIds: group.objectIds.filter(id => !drop.has(id)),
    }))
    .filter(group => group.objectIds.length > 0);
  return next;
};

export const clearTargets = (
  snapshot: IBoardSnapshot,
  scope: "all" | "section",
): string[] =>
  scope === "section" ? planSectionIds(snapshot) : [...snapshot.doc.order];
