/* oxlint-disable complexity */
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { IBoardClient } from "./board/client";
import { noteOwnWrite } from "./db";
import type { ILogger } from "./logger";

export type ISyncDeps = {
  board: IBoardClient;
  log: ILogger;
  codeRoots: string[];
  db?: DatabaseSync;
};

export type ISyncResult = {
  docId: string;
  checked: number;
  implemented: string[];
  missing: string[];
  rev?: number;
};

const refExists = (roots: string[], ref: string) =>
  roots.some(root => existsSync(join(root, ref)) || existsSync(ref));

export const runSync = async (
  deps: ISyncDeps,
  docId: string,
): Promise<ISyncResult> => {
  const read = await deps.board.read(docId);
  const snapshot = read.snapshot;
  if (!snapshot) throw new Error("snapshot unavailable");
  const implemented: string[] = [];
  const missing: string[] = [];
  let checked = 0;
  const objects = { ...snapshot.doc.objects };
  for (const [id, object] of Object.entries(objects)) {
    const provenance = object.provenance;
    if (!provenance) continue;
    if (provenance.state !== "proposed" && provenance.state !== "approved")
      continue;
    const refs = provenance.codeRefs ?? [];
    if (refs.length === 0) continue;
    checked += 1;
    if (refs.every(ref => refExists(deps.codeRoots, ref))) {
      objects[id] = {
        ...object,
        provenance: {
          ...provenance,
          state: "implemented",
          updatedAt: Date.now(),
        },
      };
      implemented.push(id);
    } else {
      missing.push(id);
    }
  }
  if (implemented.length === 0) {
    return { docId, checked, implemented, missing };
  }
  const result = await deps.board.write(docId, current => ({
    ...current!,
    doc: { ...current!.doc, objects },
  }));
  if (deps.db) noteOwnWrite(deps.db, docId, result.rev);
  deps.log.info("sync applied", {
    docId,
    implemented: implemented.length,
    missing: missing.length,
  });
  return { docId, checked, implemented, missing, rev: result.rev };
};
