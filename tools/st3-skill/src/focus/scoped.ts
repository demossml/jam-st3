export type IScopedIds = { objectIds: string[]; edgeIds: string[] };

export const assertInScope = (scope: IScopedIds, ids: string[]) => {
  const allowed = new Set([...scope.objectIds, ...scope.edgeIds]);
  const outside = ids.filter(id => !allowed.has(id));
  if (outside.length > 0) {
    throw new Error(`outside focus scope: ${outside.join(", ")}`);
  }
};

export const filterScope = (scope: IScopedIds, ids: string[]) => {
  const allowed = new Set([...scope.objectIds, ...scope.edgeIds]);
  return ids.filter(id => allowed.has(id));
};
