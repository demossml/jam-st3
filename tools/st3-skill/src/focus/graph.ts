/* oxlint-disable complexity */
type IEdge = { id: string; from: { objectId: string }; to: { objectId: string } };

export const expandScope = (
  roots: string[],
  edges: IEdge[],
  depth: number,
): { objectIds: string[]; edgeIds: string[] } => {
  const objects = new Set(roots);
  const used = new Set<string>();
  let frontier = new Set(roots);
  for (let level = 0; level < Math.max(0, depth); level += 1) {
    const next = new Set<string>();
    for (const edge of edges) {
      const from = edge.from.objectId;
      const to = edge.to.objectId;
      if (!frontier.has(from) && !frontier.has(to)) continue;
      used.add(edge.id);
      if (!objects.has(from)) next.add(from);
      if (!objects.has(to)) next.add(to);
    }
    if (next.size === 0) break;
    for (const id of next) objects.add(id);
    frontier = next;
  }
  return { objectIds: [...objects], edgeIds: [...used] };
};
