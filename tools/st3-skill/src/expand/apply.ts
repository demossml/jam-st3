/* oxlint-disable complexity, max-lines-per-function */
/* oxlint-disable max-lines-per-function */
import { createHash } from "node:crypto";
import type { IBoardSnapshot, IExpansionRef } from "../protocol/types";
import {
  assertHierarchy,
  reconcileExpansion,
  type IExpansionInput,
  type IExpansionRecord,
} from "./model";

export type IExpansionChildSpec = {
  id: string;
  text: string;
  kind?: "rect" | "sticky" | "ellipse" | "diamond";
  color?: string;
};

const colorFor = (kind: string) =>
  kind === "diamond"
    ? "shape-orange-tint"
    : kind === "ellipse"
      ? "shape-green-tint"
      : "shape-gray-tint";

export const parentsOf = (snapshot: IBoardSnapshot) =>
  new Map(
    Object.values(snapshot.doc.objects).map(object => [
      object.id,
      object.parentId,
    ]),
  );

export const applyExpansion = (
  snapshot: IBoardSnapshot,
  input: IExpansionInput,
  children: IExpansionChildSpec[],
): { snapshot: IBoardSnapshot; record: IExpansionRecord } => {
  const parent = snapshot.doc.objects[input.parentId];
  if (!parent) throw new Error(`parent not found: ${input.parentId}`);
  assertHierarchy(input, parentsOf(snapshot));
  const next = structuredClone(snapshot);
  const existing = parent.expansion as IExpansionRecord | undefined;
  const reconciled = reconcileExpansion(input, existing);
  const record = reconciled.record;
  const parentPosition = next.positions[input.parentId] ?? { x: 0, y: 0 };
  const parentSize = next.doc.sizes[input.parentId] ?? { width: 200, height: 80 };
  children.forEach((child, index) => {
    const kind = child.kind ?? "rect";
    const position = {
      x: parentPosition.x + index * 220,
      y: parentPosition.y + parentSize.height + 100,
    };
    next.doc.objects[child.id] = {
      ...next.doc.objects[child.id],
      id: child.id,
      kind,
      text: child.text,
      color: child.color ?? colorFor(kind),
      parentId: input.parentId,
      expansionId: record.id,
    } as IBoardSnapshot["doc"]["objects"][string];
    next.doc.sizes[child.id] = { width: 180, height: 64 };
    next.positions[child.id] = position;
    if (!next.doc.order.includes(child.id)) next.doc.order.push(child.id);
  });
  next.doc.objects[input.parentId] = {
    ...next.doc.objects[input.parentId]!,
    expansion: {
      id: record.id,
      parentId: record.parentId,
      level: record.level,
      childIds: record.childIds,
      codeHash: record.codeHash,
      generatorVersion: record.generatorVersion,
      status: record.status,
      collapsed: false,
      generatedAt: record.createdAt,
    } as IExpansionRef,
  };
  return { snapshot: next, record };
};

export const setExpansionCollapsed = (
  snapshot: IBoardSnapshot,
  parentId: string,
  collapsed: boolean,
): IBoardSnapshot => {
  const parent = snapshot.doc.objects[parentId];
  if (!parent?.expansion) throw new Error(`expansion not found: ${parentId}`);
  const next = structuredClone(snapshot);
  const expansion = parent.expansion;
  next.doc.objects[parentId] = {
    ...next.doc.objects[parentId]!,
    expansion: { ...expansion, collapsed },
  } as IBoardSnapshot["doc"]["objects"][string];
  for (const childId of expansion.childIds) {
    const child = next.doc.objects[childId];
    if (!child) continue;
    next.doc.objects[childId] = {
      ...child,
      hidden: collapsed || undefined,
    } as IBoardSnapshot["doc"]["objects"][string];
  }
  return next;
};

export const expansionChildren = (
  snapshot: IBoardSnapshot,
  parentId: string,
): string[] => {
  const parent = snapshot.doc.objects[parentId];
  if (!parent?.expansion) throw new Error(`expansion not found: ${parentId}`);
  return [...parent.expansion.childIds];
};

const draftColor = "#8b5cf6";
const draftObjectColor = "shape-gray-tint";


const overlaps = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

export const findExpansionAnchor = (
  snapshot: IBoardSnapshot,
  parentId: string,
): { x: number; y: number } => {
  const parentPos = snapshot.positions[parentId] ?? { x: 0, y: 0 };
  const parentSize = snapshot.doc.sizes[parentId] ?? { width: 200, height: 80 };
  const boxes = Object.keys(snapshot.doc.objects)
    .filter(id => id !== parentId && !snapshot.doc.objects[id]?.hidden)
    .map(id => {
      const pos = snapshot.positions[id];
      const size = snapshot.doc.sizes[id];
      return pos && size ? { x: pos.x, y: pos.y, width: size.width, height: size.height } : null;
    })
    .filter((box): box is { x: number; y: number; width: number; height: number } => Boolean(box));
  const startY = parentPos.y + parentSize.height + 120;
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const candidate = {
        x: parentPos.x + col * 220,
        y: startY + row * 90,
        width: 180,
        height: 64,
      };
      if (!boxes.some(box => overlaps(candidate, box))) {
        return { x: candidate.x, y: candidate.y };
      }
    }
  }
  return { x: parentPos.x, y: startY };
};

export const startDraftExpansion = (
  snapshot: IBoardSnapshot,
  parentId: string,
  mode: "logical" | "code" | "data" | "custom",
  modeInput?: unknown,
): { snapshot: IBoardSnapshot; expansion: IExpansionRef } => {
  const parent = snapshot.doc.objects[parentId];
  if (!parent) throw new Error(`parent not found: ${parentId}`);
  if (parent.kind === "ellipse") throw new Error("terminator cannot be expanded");
  if (parent.expansion) {
    return { snapshot, expansion: parent.expansion };
  }
  const next = structuredClone(snapshot);
  const expansionIdValue = createHash("sha1")
    .update(`${parentId}|${mode}|${Date.now()}`)
    .digest("hex")
    .slice(0, 16);
  const anchor = findExpansionAnchor(next, parentId);
  const placeholderId = `${parentId}/draft-${expansionIdValue.slice(0, 6)}`;
  const connectorId = `exp-${expansionIdValue}-${parentId}-${placeholderId}`;
  next.doc.objects[placeholderId] = {
    id: placeholderId,
    kind: "rect",
    text: "Разворачиваю…",
    color: draftObjectColor,
    parentId,
    expansionChild: { status: "draft" },
  } as IBoardSnapshot["doc"]["objects"][string];
  next.doc.sizes[placeholderId] = { width: 200, height: 64 };
  next.positions[placeholderId] = anchor;
  if (!next.doc.order.includes(placeholderId)) next.doc.order.push(placeholderId);
  next.doc.connectors.push({
    id: connectorId,
    from: { objectId: parentId, side: "s" },
    to: { objectId: placeholderId, side: "n" },
    dash: "dashed",
    color: draftColor,
  });
  const expansion: IExpansionRef = {
    id: expansionIdValue,
    parentId,
    level: 1,
    childIds: [placeholderId],
    connectorIds: [connectorId],
    codeHash: "",
    generatorVersion: 1,
    mode,
    modeInput,
    anchor,
    placeholderId,
    status: "draft",
    collapsed: false,
    generatedAt: Date.now(),
  };
  next.doc.objects[parentId] = {
    ...next.doc.objects[parentId]!,
    expansion,
  };
  return { snapshot: next, expansion };
};

export const addExpansionChildren = (
  snapshot: IBoardSnapshot,
  parentId: string,
  children: IExpansionChildSpec[],
): { snapshot: IBoardSnapshot; added: string[] } => {
  const parent = snapshot.doc.objects[parentId];
  if (!parent?.expansion) throw new Error(`expansion not found: ${parentId}`);
  if (parent.expansion.status !== "draft") throw new Error("expansion is not draft");
  const next = structuredClone(snapshot);
  const expansion = parent.expansion;
  const placeholderId = expansion.placeholderId;
  if (placeholderId) {
    delete next.doc.objects[placeholderId];
    delete next.doc.sizes[placeholderId];
    delete next.positions[placeholderId];
    next.doc.order = next.doc.order.filter(id => id !== placeholderId);
    next.doc.connectors = next.doc.connectors.filter(
      connector => connector.to.objectId !== placeholderId && connector.from.objectId !== placeholderId,
    );
  }
  const base = expansion.anchor ?? next.positions[parentId] ?? { x: 0, y: 0 };
  const childIds = children.map(child => child.id);
  const connectorIds = children.map(child => `exp-${expansion.id}-${parentId}-${child.id}`);
  children.forEach((child, index) => {
    const kind = child.kind ?? "rect";
    next.doc.objects[child.id] = {
      ...next.doc.objects[child.id],
      id: child.id,
      kind,
      text: child.text,
      color: draftObjectColor,
      parentId,
      expansionChild: { status: "draft" },
    } as IBoardSnapshot["doc"]["objects"][string];
    next.doc.sizes[child.id] = { width: 180, height: 64 };
    next.positions[child.id] = { x: base.x + (index % 4) * 220, y: base.y + Math.floor(index / 4) * 100 };
    if (!next.doc.order.includes(child.id)) next.doc.order.push(child.id);
  });
  for (const [index, child] of children.entries()) {
    next.doc.connectors.push({
      id: connectorIds[index]!,
      from: { objectId: parentId, side: "s" },
      to: { objectId: child.id, side: "n" },
      dash: "dashed",
      color: draftColor,
    });
  }
  next.doc.objects[parentId] = {
    ...next.doc.objects[parentId]!,
    expansion: {
      ...expansion,
      childIds,
      connectorIds,
      placeholderId: undefined,
      anchor: base,
      status: "draft",
    },
  };
  return { snapshot: next, added: childIds };
};

export const completeExpansion = (
  snapshot: IBoardSnapshot,
  parentId: string,
): { snapshot: IBoardSnapshot; expansion: IExpansionRef } => {
  const parent = snapshot.doc.objects[parentId];
  if (!parent?.expansion) throw new Error(`expansion not found: ${parentId}`);
  const next = structuredClone(snapshot);
  const expansion = parent.expansion;
  for (const childId of expansion.childIds) {
    const child = next.doc.objects[childId];
    if (!child) continue;
    next.doc.objects[childId] = {
      ...child,
      color: colorFor(child.kind),
      expansionChild: { status: "stable" },
    } as IBoardSnapshot["doc"]["objects"][string];
  }
  for (const connectorId of expansion.connectorIds ?? []) {
    const connector = next.doc.connectors.find(item => item.id === connectorId);
    if (connector) {
      connector.dash = "solid";
      connector.color = undefined;
    }
  }
  const done: IExpansionRef = { ...expansion, status: "fresh", placeholderId: undefined };
  next.doc.objects[parentId] = { ...next.doc.objects[parentId]!, expansion: done };
  return { snapshot: next, expansion: done };
};

export const failExpansion = (
  snapshot: IBoardSnapshot,
  parentId: string,
  message: string,
): IBoardSnapshot => {
  const parent = snapshot.doc.objects[parentId];
  if (!parent?.expansion) throw new Error(`expansion not found: ${parentId}`);
  const next = structuredClone(snapshot);
  const expansion = { ...parent.expansion, status: "error" as const };
  next.doc.objects[parentId] = { ...next.doc.objects[parentId]!, expansion };
  if (expansion.placeholderId) {
    const placeholder = next.doc.objects[expansion.placeholderId];
    if (placeholder) {
      next.doc.objects[expansion.placeholderId] = {
        ...placeholder,
        text: `Ошибка: ${message}`,
        expansionChild: { status: "error" },
      };
    }
  }
  return next;
};

export const setExpansionCollapsedV2 = (
  snapshot: IBoardSnapshot,
  parentId: string,
  collapsed: boolean,
): IBoardSnapshot => {
  const parent = snapshot.doc.objects[parentId];
  if (!parent?.expansion) throw new Error(`expansion not found: ${parentId}`);
  const next = structuredClone(snapshot);
  next.doc.objects[parentId] = {
    ...next.doc.objects[parentId]!,
    expansion: { ...parent.expansion, collapsed },
  };
  const descendants = new Set<string>();
  const connectors = new Set<string>(parent.expansion.connectorIds ?? []);
  const stack = [...parent.expansion.childIds];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (descendants.has(id)) continue;
    descendants.add(id);
    const object = next.doc.objects[id];
    if (!object?.expansion) continue;
    for (const connectorId of object.expansion.connectorIds ?? []) connectors.add(connectorId);
    stack.push(...object.expansion.childIds);
  }
  const hiddenByAncestor = (id: string) => {
    let current = next.doc.objects[id]?.parentId;
    while (current) {
      const ancestor = next.doc.objects[current];
      if (ancestor?.expansion?.collapsed) return true;
      current = ancestor?.parentId;
    }
    return false;
  };
  for (const id of descendants) {
    const object = next.doc.objects[id];
    if (!object) continue;
    next.doc.objects[id] = { ...object, hidden: hiddenByAncestor(id) || undefined };
  }
  for (const connectorId of connectors) {
    const connector = next.doc.connectors.find(item => item.id === connectorId);
    if (!connector) continue;
    const hidden =
      Boolean(next.doc.objects[connector.from.objectId]?.hidden) ||
      Boolean(next.doc.objects[connector.to.objectId]?.hidden);
    connector.hidden = hidden || undefined;
  }
  return next;
};
