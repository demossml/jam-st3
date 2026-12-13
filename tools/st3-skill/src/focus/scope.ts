/* oxlint-disable max-lines-per-function */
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

import type { DatabaseSync } from "node:sqlite";

export const createDbScopeStore = (db: DatabaseSync, tenantId = "default") => ({
  create(input: ICreateScope): IFocusScope {
    if (!input.docId) throw new Error("docId required");
    if (input.objectIds.length === 0) throw new Error("objectIds required");
    const scope: IFocusScope = {
      ...input,
      id: `focus-${randomUUID()}`,
      createdAt: Date.now(),
    };
    db.prepare(
      "INSERT INTO focus_sessions (focus_id, tenant_id, doc_id, depth, created_at) VALUES (?,?,?,?,?)",
    ).run(scope.id, tenantId, scope.docId, scope.depth, scope.createdAt);
    const objectInsert = db.prepare(
      "INSERT OR IGNORE INTO focus_objects (focus_id, object_id) VALUES (?,?)",
    );
    for (const objectId of scope.objectIds) objectInsert.run(scope.id, objectId);
    const edgeInsert = db.prepare(
      "INSERT OR IGNORE INTO focus_edges (focus_id, edge_id) VALUES (?,?)",
    );
    for (const edgeId of scope.edgeIds) edgeInsert.run(scope.id, edgeId);
    return scope;
  },
  get(id: string): IFocusScope | null {
    const row = db
      .prepare("SELECT focus_id, doc_id, depth, created_at FROM focus_sessions WHERE focus_id = ? AND tenant_id = ?")
      .get(id, tenantId) as
      | { focus_id: string; doc_id: string; depth: number; created_at: number }
      | undefined;
    if (!row) return null;
    const objectIds = (
      db.prepare("SELECT object_id FROM focus_objects WHERE focus_id = ?").all(id) as Array<{ object_id: string }>
    ).map(item => item.object_id);
    const edgeIds = (
      db.prepare("SELECT edge_id FROM focus_edges WHERE focus_id = ?").all(id) as Array<{ edge_id: string }>
    ).map(item => item.edge_id);
    return {
      id: row.focus_id,
      docId: row.doc_id,
      objectIds,
      edgeIds,
      depth: row.depth,
      createdAt: row.created_at,
    };
  },
  close(id: string): boolean {
    const result = db.prepare("DELETE FROM focus_sessions WHERE focus_id = ? AND tenant_id = ?").run(id, tenantId);
    db.prepare("DELETE FROM focus_objects WHERE focus_id = ?").run(id);
    db.prepare("DELETE FROM focus_edges WHERE focus_id = ?").run(id);
    return result.changes > 0;
  },
  list(docId: string): IFocusScope[] {
    const rows = db
      .prepare("SELECT focus_id, doc_id, depth, created_at FROM focus_sessions WHERE doc_id = ? AND tenant_id = ?")
      .all(docId, tenantId) as Array<{
      focus_id: string;
      doc_id: string;
      depth: number;
      created_at: number;
    }>;
    return rows.map(row => this.get(row.focus_id)).filter((scope): scope is IFocusScope => Boolean(scope));
  },
});
