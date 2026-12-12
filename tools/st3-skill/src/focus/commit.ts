import type { IBoardSnapshot } from "../protocol/types";

export const commitScope = (snapshot: IBoardSnapshot, ids: string[]): IBoardSnapshot => {
  const next = structuredClone(snapshot);
  for (const id of ids) {
    const object = next.doc.objects[id];
    if (!object?.provenance) continue;
    object.provenance = {
      ...object.provenance,
      state: "implemented",
      updatedAt: Date.now(),
    };
  }
  return next;
};
