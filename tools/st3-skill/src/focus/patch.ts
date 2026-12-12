import { assertInScope, type IScopedIds } from "./scoped";

export type IScopedPatch = { id: string; text?: string; color?: string };

export const applyScopedPatch = (scope: IScopedIds, patches: IScopedPatch[]) => {
  assertInScope(scope, patches.map(patch => patch.id));
  return patches.map(patch => ({ ...patch }));
};
