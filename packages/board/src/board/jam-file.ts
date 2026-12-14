import type { BoardStateDoc } from "./model";

export type JamFileAsset = {
  id: string;
  mime: string;
  path: string;
  dataBase64?: string;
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
  const inlineAssets: JamFileAsset[] = [];
  let assetIndex = 0;
  for (const [objectId, object] of Object.entries(snapshot.doc.objects)) {
    const html = (object as { html?: unknown }).html;
    if (typeof html !== "string") continue;
    const matches = html.matchAll(/data:([^;]+);base64,([A-Za-z0-9+/=]+)/g);
    for (const match of matches) {
      inlineAssets.push({ id: `inline-${assetIndex++}`, mime: match[1] ?? "application/octet-stream", path: `objects/${objectId}`, dataBase64: match[2] ?? "" });
    }
  }
  const file: JamFile = {
    format: "jam-board",
    version: 1,
    exportedAt: Date.now(),
    docId: options.docId,
    title: snapshot.doc.title,
    snapshot,
    assets: [...(options.assets ?? []), ...inlineAssets],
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
    if (!snapshot.doc.objects[id] || !snapshot.doc.sizes?.[id] || !snapshot.positions[id]) {
      throw new Error(`jam_file_missing_object:${id}`);
    }
  }
  for (const tab of snapshot.doc.tabs ?? []) {
    if (!Array.isArray(tab.objectIds)) throw new Error(`jam_file_invalid_tab:${tab.id}`);
    for (const id of tab.objectIds) {
      if (!snapshot.doc.objects[id]) throw new Error(`jam_file_dangling_tab_object:${tab.id}:${id}`);
    }
  }
  const objectIds = new Set(snapshot.doc.order);
  for (const connector of snapshot.doc.connectors ?? []) {
    if (!objectIds.has(connector.from.objectId) || !objectIds.has(connector.to.objectId)) {
      throw new Error(`jam_file_dangling_connector:${connector.id}`);
    }
  }
  return {
    snapshot,
    docId: typeof data.docId === "string" ? data.docId : undefined,
    assets: Array.isArray(data.assets) ? data.assets : [],
  };
};
