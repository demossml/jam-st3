import type { IBoardSnapshot } from "./types";

const objectRow = (snapshot: IBoardSnapshot, id: string) => {
  const fallback = { id, kind: "rect" as const, text: "", color: "" };
  const object = snapshot.doc.objects[id] ?? fallback;
  return {
    id,
    kind: object.kind,
    text: object.text.slice(0, 300),
    color: object.color,
    size: snapshot.doc.sizes[id] ?? null,
    position: snapshot.positions[id] ?? null,
  };
};

const connectorRow = (edge: IBoardSnapshot["doc"]["connectors"][number]) => ({
  id: edge.id,
  from: edge.from.objectId,
  to: edge.to.objectId,
  label: edge.label ?? null,
});

export const boardOutline = (
  snapshot: IBoardSnapshot,
  options: { rev?: number; limit?: number } = {},
) => {
  const limit = options.limit ?? 40;
  const ids = snapshot.doc.order.slice(0, limit);
  return {
    rev: options.rev ?? 0,
    total: snapshot.doc.order.length,
    truncated: snapshot.doc.order.length > ids.length,
    objects: ids.map(id => objectRow(snapshot, id)),
    connectors: snapshot.doc.connectors.slice(0, limit).map(connectorRow),
  };
};
