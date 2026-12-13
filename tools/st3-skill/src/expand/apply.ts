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
