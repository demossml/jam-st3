import type { BoardStateDoc } from "./model";

export type JamFileAsset = {
  id: string;
  mime: string;
  path: string;
};

export type JamFile = {
  format: "jam-board";
  version: 1;
  exportedAt: number;
  docId?: string;
  title: string;
  snapshot: BoardStateDoc;
  assets?: JamFileAsset[];
};

export const exportJamFile = (
  snapshot: BoardStateDoc,
  options: { docId?: string; assets?: JamFileAsset[] } = {},
): string => {
  const file: JamFile = {
    format: "jam-board",
    version: 1,
    exportedAt: Date.now(),
    docId: options.docId,
    title: snapshot.doc.title,
    snapshot,
    assets: options.assets ?? [],
  };
  return JSON.stringify(file, null, 2);
};

export const importJamFile = (
  input: string,
): { snapshot: BoardStateDoc; docId?: string; assets: JamFileAsset[] } => {
  let raw: unknown;
  try {
    raw = JSON.parse(input);
  } catch {
    throw new Error("jam_file_invalid_json");
  }
  if (!raw || typeof raw !== "object") throw new Error("jam_file_invalid");
  const data = raw as Partial<JamFile>;
  if (data.format !== "jam-board" || data.version !== 1) {
    throw new Error("jam_file_unsupported_format");
  }
  const snapshot = data.snapshot;
  if (
    !snapshot ||
    typeof snapshot !== "object" ||
    !snapshot.doc ||
    snapshot.doc.version !== 1 ||
    typeof snapshot.doc.title !== "string" ||
    !snapshot.doc.objects ||
    !Array.isArray(snapshot.doc.order) ||
    !snapshot.positions
  ) {
    throw new Error("jam_file_invalid_snapshot");
  }
  for (const id of snapshot.doc.order) {
    if (!snapshot.doc.objects[id] || !snapshot.doc.sizes?.[id]) {
      throw new Error(`jam_file_missing_object:${id}`);
    }
  }
  return {
    snapshot,
    docId: typeof data.docId === "string" ? data.docId : undefined,
    assets: Array.isArray(data.assets) ? data.assets : [],
  };
};
