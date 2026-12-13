import { createHash } from "node:crypto";

export type IExpansionLevel = 1 | 2 | 3;
export type IExpansionStatus = "fresh" | "stale";

export type IExpansionChild = {
  id: string;
  codeHash?: string;
};

export type IExpansionRecord = {
  id: string;
  parentId: string;
  level: IExpansionLevel;
  codeHash: string;
  generatorVersion: number;
  childIds: string[];
  status: IExpansionStatus;
  createdAt: number;
};

export type IExpansionInput = {
  parentId: string;
  level: IExpansionLevel;
  codeHash: string;
  generatorVersion: number;
  children: IExpansionChild[];
};

export const expansionId = (input: IExpansionInput) =>
  createHash("sha256")
    .update(
      [
        input.parentId,
        String(input.level),
        input.codeHash,
        String(input.generatorVersion),
      ].join("|"),
    )
    .digest("hex")
    .slice(0, 24);

export const assertHierarchy = (
  input: IExpansionInput,
  parents: Map<string, string | undefined>,
) => {
  if (input.children.length > 64) {
    throw new Error("expansion supports at most 64 children");
  }
  const ids = input.children.map(child => child.id);
  if (new Set(ids).size !== ids.length) {
    throw new Error("duplicate child ids");
  }
  const seen = new Set<string>();
  for (const childId of ids) {
    if (childId === input.parentId) {
      throw new Error("child equals parent");
    }
    seen.clear();
    let current: string | undefined = input.parentId;
    while (current) {
      if (current === childId) {
        throw new Error(`hierarchy cycle: ${childId}`);
      }
      if (seen.has(current)) throw new Error("hierarchy cycle");
      seen.add(current);
      current = parents.get(current);
    }
  }
};

export const reconcileExpansion = (
  input: IExpansionInput,
  existing?: IExpansionRecord,
): {
  record: IExpansionRecord;
  reused: boolean;
  stale: boolean;
  added: string[];
  removed: string[];
} => {
  const id = expansionId(input);
  const childIds = input.children.map(child => child.id);
  const reused = Boolean(
    existing && existing.id === id && existing.status === "fresh",
  );
  if (reused && existing) {
    return { record: existing, reused: true, stale: false, added: [], removed: [] };
  }
  const previous = new Set(existing?.childIds ?? []);
  const next = new Set(childIds);
  return {
    record: {
      id,
      parentId: input.parentId,
      level: input.level,
      codeHash: input.codeHash,
      generatorVersion: input.generatorVersion,
      childIds,
      status: "fresh",
      createdAt: Date.now(),
    },
    reused: false,
    stale: Boolean(existing && existing.codeHash !== input.codeHash),
    added: childIds.filter(childId => !previous.has(childId)),
    removed: [...previous].filter(childId => !next.has(childId)),
  };
};
