/* oxlint-disable complexity */
import type { IBoardSnapshot } from "../protocol/types";
import { createScopeStore } from "./scope";
import { expandScope } from "./graph";
import { collectCodeContext } from "./context";
import { applyScopedPatch, type IScopedPatch } from "./patch";
import { scopeSnapshot, validateScope } from "./validate";

let store = createScopeStore();

export const setFocusStore = (next: typeof store) => {
  store = next;
};

export const focusApi = {
  create(docId: string, objectIds: string[], edgeIds: string[], depth: number) {
    return store.create({ docId, objectIds, edgeIds, depth });
  },
  get(id: string) {
    return store.get(id);
  },
  close(id: string) {
    return store.close(id);
  },
  outline(snapshot: IBoardSnapshot, id: string) {
    const scope = store.get(id);
    if (!scope) throw new Error("focus not found");
    const expanded = expandScope(scope.objectIds, snapshot.doc.connectors, scope.depth);
    return { scope, expanded, snapshot: scopeSnapshot(snapshot, expanded.objectIds) };
  },
  validate(snapshot: IBoardSnapshot, id: string) {
    const scope = store.get(id);
    if (!scope) throw new Error("focus not found");
    const expanded = expandScope(scope.objectIds, snapshot.doc.connectors, scope.depth);
    return validateScope(snapshot, expanded.objectIds);
  },
  patch(id: string, patches: IScopedPatch[]) {
    const scope = store.get(id);
    if (!scope) throw new Error("focus not found");
    const expanded = expandScope([], [], 0);
    return applyScopedPatch({ objectIds: scope.objectIds, edgeIds: [...scope.edgeIds, ...expanded.edgeIds] }, patches);
  },
  codeContext(snapshot: IBoardSnapshot, id: string) {
    const scope = store.get(id);
    if (!scope) throw new Error("focus not found");
    return collectCodeContext(scope.objectIds.map(objectId => snapshot.doc.objects[objectId] ?? {}));
  },
  dispatch(action: string, input: {
    docId?: string;
    focusId?: string;
    objectIds?: string[];
    edgeIds?: string[];
    depth?: number;
    patches?: IScopedPatch[];
    snapshot?: IBoardSnapshot;
  }) {
    if (action === "create") return this.create(input.docId ?? "", input.objectIds ?? [], input.edgeIds ?? [], input.depth ?? 1);
    if (action === "get") return this.get(input.focusId ?? "");
    if (action === "close") return this.close(input.focusId ?? "");
    if (action === "outline") return this.outline(input.snapshot!, input.focusId ?? "");
    if (action === "validate") return this.validate(input.snapshot!, input.focusId ?? "");
    if (action === "patch") return this.patch(input.focusId ?? "", input.patches ?? []);
    if (action === "code_context") return this.codeContext(input.snapshot!, input.focusId ?? "");
    throw new Error(`unknown focus action: ${action}`);
  },
};
