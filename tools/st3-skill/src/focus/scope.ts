import { randomUUID } from "node:crypto";

export type IFocusScope = {
  id: string;
  docId: string;
  objectIds: string[];
  edgeIds: string[];
  depth: number;
  createdAt: number;
};

export type ICreateScope = Omit<IFocusScope, "id" | "createdAt">;

export const createScopeStore = () => {
  const scopes = new Map<string, IFocusScope>();
  return {
    create(input: ICreateScope): IFocusScope {
      if (!input.docId) throw new Error("docId required");
      if (input.objectIds.length === 0) throw new Error("objectIds required");
      const scope: IFocusScope = {
        ...input,
        id: `focus-${randomUUID()}`,
        createdAt: Date.now(),
      };
      scopes.set(scope.id, scope);
      return scope;
    },
    get(id: string): IFocusScope | null {
      return scopes.get(id) ?? null;
    },
    close(id: string): boolean {
      return scopes.delete(id);
    },
    list(docId: string): IFocusScope[] {
      return [...scopes.values()].filter(scope => scope.docId === docId);
    },
  };
};

export type IScopeStore = ReturnType<typeof createScopeStore>;
