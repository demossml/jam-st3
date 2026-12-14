import type { IBoardSnapshot } from "../protocol/types";

import type { ISectionGroup } from "./sections";

export type ITabMeta = {
  id: string;
  title: string;
  objectIds: string[];
  kind?: "domain" | "workflow" | "diagram";
  aliases?: string[];
  description?: string;
  tags?: string[];
  createdBy?: "user" | "agent" | "auto-split";
  parentTabIds?: string[];
  cloneOf?: string[];
  createdAt?: number;
  updatedAt?: number;
  memory?: import("../protocol/types").ITabMemory;
};
export type IBoardTab = ITabMeta & {
  connectorIds: string[];
  order: number;
};

export type ITabContext = {
  tabId: string | null;
  title: string;
  objects: Array<{ id: string; kind: string; text: string; codeRefs: string[] }>;
  connectors: Array<{ id: string; from: string; to: string; label?: string }>;
  codeRefs: string[];
  stats: { objects: number; connectors: number; codeRefs: number };
  crossTabEdges: Array<{ id: string; from: string; to: string }>;
  tabs?: Array<{ id: string; title: string; objects: number; connectors: number; codeRefs: number; summary?: string }>;
  memory?: import("../protocol/types").ITabMemory;
  truncated?: boolean;
  omitted?: { objects: number };
  summary: string;
};

export type IBoardTabDiagnostics = { removedObjects: string[]; emptyTabs: string[]; duplicateTabs: string[] };

export const reconcileTabs = (
  snapshot: IBoardSnapshot,
  input?: ITabMeta[],
): { tabs: ITabMeta[]; diagnostics: IBoardTabDiagnostics } => {
  const source = input ?? snapshot.doc.tabs ?? [];
  const seenTabs = new Set<string>();
  const diagnostics: IBoardTabDiagnostics = { removedObjects: [], emptyTabs: [], duplicateTabs: [] };
  const tabs = [];
  for (const tab of source) {
    if (seenTabs.has(tab.id)) { diagnostics.duplicateTabs.push(tab.id); continue; }
    seenTabs.add(tab.id);
    const objectIds = [];
    const seenInTab = new Set<string>();
    for (const id of tab.objectIds) {
      if (!snapshot.doc.objects[id]) { diagnostics.removedObjects.push(id); continue; }
      if (seenInTab.has(id)) { diagnostics.removedObjects.push(id); continue; }
      seenInTab.add(id);
      objectIds.push(id);
    }
    if (objectIds.length === 0 && tab.kind !== "workflow" && tab.kind !== "diagram") { diagnostics.emptyTabs.push(tab.id); continue; }
    tabs.push({ ...tab, id: tab.id, title: tab.title || tab.id, objectIds });
  }
  return { tabs, diagnostics };
};

export const readTabs = (snapshot: IBoardSnapshot) => reconcileTabs(snapshot).tabs;

const byOrder = (snapshot: IBoardSnapshot) => [...snapshot.doc.order];

const sectionContents = (sectionId: string, snapshot: IBoardSnapshot) => {
  const origin = snapshot.positions[sectionId];
  const size = snapshot.doc.sizes[sectionId];
  if (!origin || !size) return [];
  return snapshot.doc.order.filter(id => {
    if (id === sectionId) return false;
    const object = snapshot.doc.objects[id];
    const position = snapshot.positions[id];
    const objectSize = snapshot.doc.sizes[id];
    if (!object || object.kind === "section" || !position || !objectSize) return false;
    const x = position.x + objectSize.width / 2;
    const y = position.y + objectSize.height / 2;
    return x >= origin.x && x <= origin.x + size.width && y >= origin.y && y <= origin.y + size.height;
  });
};

export const listTabs = (snapshot: IBoardSnapshot): IBoardTab[] => {
  if (snapshot.doc.tabs?.length) {
    return readTabs(snapshot).map((tab, index) => {
      const inside = new Set(tab.objectIds);
      return { ...tab, order: index, connectorIds: snapshot.doc.connectors.filter(c => inside.has(c.from.objectId) && inside.has(c.to.objectId)).map(c => c.id) };
    });
  }
  const tabs: IBoardTab[] = [];
  for (const id of byOrder(snapshot)) {
    const object = snapshot.doc.objects[id];
    if (!object || object.kind !== "section") continue;
    const objectIds = sectionContents(id, snapshot);
    const inside = new Set([id, ...objectIds]);
    tabs.push({
      id,
      title: object.text.trim() || "Section",
      objectIds,
      connectorIds: snapshot.doc.connectors
        .filter(connector => inside.has(connector.from.objectId) && inside.has(connector.to.objectId))
        .map(connector => connector.id),
      order: tabs.length,
    });
  }
  return tabs;
};

export const tabContext = (snapshot: IBoardSnapshot, tabId: string | null, definitions?: Array<{ id: string; title: string; objectIds: string[] }>): ITabContext => {
  const tabs: IBoardTab[] = definitions
    ? definitions.map((definition, index) => {
        const inside = new Set([definition.id, ...definition.objectIds]);
        return {
          ...definition,
          order: index,
          connectorIds: snapshot.doc.connectors
            .filter(connector => inside.has(connector.from.objectId) && inside.has(connector.to.objectId))
            .map(connector => connector.id),
        };
      })
    : (snapshot.doc.tabs?.length ? readTabs(snapshot) : listTabs(snapshot)).map((definition, index) => {
        const inside = new Set(definition.objectIds);
        return { ...definition, order: index, connectorIds: snapshot.doc.connectors.filter(c => inside.has(c.from.objectId) && inside.has(c.to.objectId)).map(c => c.id) };
      });
  const selected = tabId ? tabs.find(tab => tab.id === tabId) : null;
  const allowed = selected ? new Set([selected.id, ...selected.objectIds]) : null;
  const objects = snapshot.doc.order.flatMap(id => {
    const object = snapshot.doc.objects[id];
    if (!object || object.kind === "section") return [];
    if (allowed && !allowed.has(id)) return [];
    return [{
      id,
      kind: object.kind,
      text: object.text,
      codeRefs: object.provenance?.codeRefs ?? [],
    }];
  });
  const ids = new Set(objects.map(object => object.id));
  const connectors = snapshot.doc.connectors.flatMap(connector => {
    const from = connector.from.objectId;
    const to = connector.to.objectId;
    if (allowed && (!ids.has(from) || !ids.has(to))) return [];
    return [{ id: connector.id, from, to, label: connector.label }];
  });
  const codeRefs = [...new Set(objects.flatMap(object => object.codeRefs))];
  const crossTabEdges = snapshot.doc.connectors.flatMap(connector => {
        const from = tabs.find(tab => tab.objectIds.includes(connector.from.objectId));
        const to = tabs.find(tab => tab.objectIds.includes(connector.to.objectId));
        if (!from || !to || from.id === to.id) return [];
        if (selected && from.id !== selected.id && to.id !== selected.id) return [];
        return [{ id: connector.id, from: connector.from.objectId, to: connector.to.objectId }];
      });
  const tabSummaries = !selected
    ? tabs.map(tab => ({ id: tab.id, title: tab.title, objects: tab.objectIds.length, connectors: tab.connectorIds.length, codeRefs: [...new Set(tab.objectIds.flatMap(id => snapshot.doc.objects[id]?.provenance?.codeRefs ?? []))].length, summary: tab.memory?.summary }))
    : undefined;
  const base = {
    tabId: selected?.id ?? null,
    title: selected?.title ?? "All",
    objects: selected ? objects : [],
    connectors: selected ? connectors : [],
    codeRefs: selected ? codeRefs : [],
    stats: { objects: objects.length, connectors: connectors.length, codeRefs: codeRefs.length },
    crossTabEdges,
    tabs: tabSummaries,
    memory: selected?.memory,
    summary: selected
      ? `${selected.title}: ${objects.length} objects, ${connectors.length} connectors, ${codeRefs.length} codeRefs${selected.memory?.summary ? ` — ${selected.memory.summary}` : ""}`
      : `All: ${tabs.length} tabs, ${objects.length} objects, ${connectors.length} connectors, ${crossTabEdges.length} cross-tab edges`,
  };
  const budget = Number(process.env.ST3_TAB_CONTEXT_BUDGET ?? 16_000);
  if (JSON.stringify(base).length > budget) {
    const half = Math.max(0, Math.floor(objects.length / 2));
    return { ...base, objects: base.objects.slice(0, half), truncated: true, omitted: { objects: objects.length - half } };
  }
  return base;
};


export type ITabMemoryPatch = Partial<import("../protocol/types").ITabMemory>;

export const updateTabMemory = (
  snapshot: IBoardSnapshot,
  tabId: string,
  patch: ITabMemoryPatch,
  sourceRev?: number,
): IBoardSnapshot => {
  const next = structuredClone(snapshot);
  const tab = next.doc.tabs?.find(item => item.id === tabId);
  if (!tab) throw new Error("tab_not_found");
  const current = tab.memory ?? {};
  tab.memory = {
    ...current,
    ...patch,
    updatedAt: Date.now(),
    sourceRev: sourceRev ?? patch.sourceRev ?? current.sourceRev,
  };
  return next;
};

type IGraphNode = { id: string; objectIds: string[]; weight: number };

const prefixOf = (id: string) => id.split("/")[0] ?? id;

export const clusterTabs = (
  snapshot: IBoardSnapshot,
  maxObjectsPerTab = 40,
  domainTitles?: Record<string, string>,
): ISectionGroup[] => {
  if (!Number.isFinite(maxObjectsPerTab) || maxObjectsPerTab < 1) {
    throw new Error("maxObjectsPerTab must be a finite number >= 1");
  }
  const max = Math.min(500, Math.floor(maxObjectsPerTab));
  const service = /^(gap|issue|red|annotation|diagnostic)\//i;
  const objects = snapshot.doc.order.filter(id => {
    const object = snapshot.doc.objects[id];
    return Boolean(object && object.kind !== "section" && !object.hidden && !service.test(id));
  });
  const parent = new Map(objects.map(id => [id, id]));
  const find = (id: string): string => {
    const value = parent.get(id) ?? id;
    if (value === id) return id;
    const root = find(value);
    parent.set(id, root);
    return root;
  };
  const union = (a: string, b: string) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
  };
  for (const connector of snapshot.doc.connectors) {
    if (parent.has(connector.from.objectId) && parent.has(connector.to.objectId)) {
      union(connector.from.objectId, connector.to.objectId);
    }
  }
  const byPrefix = new Map<string, string[]>();
  const byRef = new Map<string, string[]>();
  for (const id of objects) {
    const prefix = prefixOf(id);
    byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), id]);
    for (const ref of snapshot.doc.objects[id]?.provenance?.codeRefs ?? []) {
      byRef.set(ref, [...(byRef.get(ref) ?? []), id]);
    }
  }
  for (const ids of [...byPrefix.values(), ...byRef.values()]) {
    for (let index = 1; index < ids.length; index += 1) union(ids[0]!, ids[index]!);
  }
  const components = new Map<string, string[]>();
  for (const id of objects) {
    const root = find(id);
    components.set(root, [...(components.get(root) ?? []), id]);
  }
  const groups = [...components.values()].sort((a, b) => (snapshot.doc.order.indexOf(a[0]!) - snapshot.doc.order.indexOf(b[0]!)));
  const split: ISectionGroup[] = [];
  for (const group of groups) {
    const title = domainTitles?.[prefixOf(group[0]!)] ?? prefixOf(group[0]!);
    const parts = Math.ceil(group.length / max);
    for (let part = 0; part < parts; part += 1) {
      const ids = group.slice(part * max, (part + 1) * max);
      split.push({ id: `tab-${split.length + 1}`, title: parts > 1 ? `${title} ${part + 1}/${parts}` : title, objectIds: ids });
    }
  }
  const limited = split.slice(0, 23);
  const rest = split.slice(23);
  if (rest.length) limited.push({ ...rest[0]!, id: "tab-24", title: `${rest[0]!.title} +${rest.length}`, objectIds: rest.flatMap(item => item.objectIds) });
  return limited;
};
