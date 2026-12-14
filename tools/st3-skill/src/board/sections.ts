import type { IBoardSnapshot } from "../protocol/types";

export type ISectionGroup = {
  id?: string;
  title: string;
  objectIds: string[];
};

export type ISplitSectionsOptions = {
  columns?: number;
  gap?: number;
  padding?: number;
  replaceSectionIds?: string[];
};

const isSection = (snapshot: IBoardSnapshot, id: string) =>
  snapshot.doc.objects[id]?.kind === "section";

const boundsOf = (
  snapshot: IBoardSnapshot,
  objectIds: string[],
) => {
  const boxes = objectIds
    .filter(id => snapshot.doc.objects[id] && !isSection(snapshot, id))
    .map(id => ({
      position: snapshot.positions[id],
      size: snapshot.doc.sizes[id],
    }))
    .filter(
      (box): box is {
        position: { x: number; y: number };
        size: { width: number; height: number };
      } => Boolean(box.position && box.size),
    );
  if (boxes.length === 0) return null;
  return {
    left: Math.min(...boxes.map(box => box.position.x)),
    top: Math.min(...boxes.map(box => box.position.y)),
    right: Math.max(...boxes.map(box => box.position.x + box.size.width)),
    bottom: Math.max(...boxes.map(box => box.position.y + box.size.height)),
  };
};


export const assertUniqueGroupObjects = (groups: ISectionGroup[]) => {
 const seen = new Set<string>();
 for (const group of groups) {
  for (const id of group.objectIds) {
   if (seen.has(id)) throw new Error(`duplicate objectId across sections: ${id}`);
   seen.add(id);
  }
 }
};

export const splitSections = (
  snapshot: IBoardSnapshot,
  groups: ISectionGroup[],
  options: ISplitSectionsOptions = {},
) => {
  assertUniqueGroupObjects(groups);
  for (const group of groups) {
    if (group.objectIds.some(id => isSection(snapshot, id))) throw new Error("section objects cannot be split into sections");
  }
  const gap = Math.max(80, options.gap ?? 120);
  const padding = Math.max(16, options.padding ?? 48);
  const columns = Math.max(1, options.columns ?? Math.min(3, Math.ceil(Math.sqrt(groups.length || 1))));
  const next = structuredClone(snapshot);
  const remove = new Set(options.replaceSectionIds ?? []);
  for (const id of remove) {
    if (!next.doc.objects[id]) continue;
    delete next.doc.objects[id];
    delete next.doc.sizes[id];
    delete next.positions[id];
    next.doc.order = next.doc.order.filter(item => item !== id);
  }

  const items = groups.map(group => {
    const ids = [...new Set(group.objectIds)].filter(
      id => next.doc.objects[id] && !isSection(next, id),
    );
    return { group, ids, bounds: boundsOf(next, ids) };
  }).filter(item => item.ids.length > 0 && item.bounds);

  const cellWidths = items.map(item => item.bounds!.right - item.bounds!.left + padding * 2);
  const cellHeights = items.map(item => item.bounds!.bottom - item.bounds!.top + padding * 2);
  const rows = Math.ceil(items.length / columns);
  const columnWidths = Array.from({ length: columns }, () => 1);
  const rowHeights = Array.from({ length: rows }, () => 1);
  items.forEach((item, index) => {
    const column = index % columns; const row = Math.floor(index / columns);
    columnWidths[column] = Math.max(columnWidths[column]!, cellWidths[index]!);
    rowHeights[row] = Math.max(rowHeights[row]!, cellHeights[index]!);
  });
  const maxExistingBottom = Object.values(next.doc.objects).reduce((max, object) => {
    const position = next.positions[object.id];
    const size = next.doc.sizes[object.id];
    return position && size ? Math.max(max, position.y + size.height) : max;
  }, 0);
  const baseY = maxExistingBottom + gap;
  const sectionIds: string[] = [];
  const usedIds = new Set(Object.keys(next.doc.objects));

  items.forEach((item, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const targetLeft = columnWidths.slice(0, column).reduce((sum, width) => sum + width + gap, 0);
    const targetTop = baseY + rowHeights.slice(0, row).reduce((sum, height) => sum + height + gap, 0);
    const bounds = item.bounds!;
    const dx = targetLeft + padding - bounds.left;
    const dy = targetTop + padding - bounds.top;
    for (const id of item.ids) {
      const position = next.positions[id];
      if (position) next.positions[id] = { x: position.x + dx, y: position.y + dy };
    }
    let id = item.group.id || `section-${index + 1}`;
    let suffix = 2;
    while (usedIds.has(id)) id = `${item.group.id || `section-${index + 1}`}-${suffix++}`;
    usedIds.add(id);
    next.doc.objects[id] = {
      id,
      kind: "section",
      text: item.group.title,
      color: "shape-white",
    };
    next.doc.sizes[id] = {
      width: bounds.right - bounds.left + padding * 2,
      height: bounds.bottom - bounds.top + padding * 2,
    };
    next.positions[id] = { x: targetLeft, y: targetTop };
    next.doc.order.unshift(id);
    sectionIds.push(id);
  });

  return { snapshot: next, sectionIds, moved: items.flatMap(item => item.ids) };
};
