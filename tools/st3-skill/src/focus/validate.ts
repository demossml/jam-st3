import type { IBoardSnapshot } from "../protocol/types";
import { validateBoard } from "../board/validate";

export const scopeSnapshot = (snapshot: IBoardSnapshot, ids: string[]): IBoardSnapshot => {
  const keep = new Set(ids);
  const next = structuredClone(snapshot);
  for (const id of Object.keys(next.doc.objects)) {
    if (keep.has(id)) continue;
    delete next.doc.objects[id];
    delete next.doc.sizes[id];
    delete next.positions[id];
  }
  next.doc.order = next.doc.order.filter(id => keep.has(id));
  next.doc.connectors = next.doc.connectors.filter(
    edge => keep.has(edge.from.objectId) && keep.has(edge.to.objectId),
  );
  return next;
};

export const validateScope = (snapshot: IBoardSnapshot, ids: string[]) =>
  validateBoard(scopeSnapshot(snapshot, ids));
