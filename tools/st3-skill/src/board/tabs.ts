import type { IBoardSnapshot } from "../protocol/types";

import type { ISectionGroup } from "./sections";

export type IBoardTab = {
  id: string;
  title: string;
  objectIds: string[];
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
  tabs?: Array<{ id: string; title: string; objects: number; connectors: number; codeRefs: number }>;
  summary: string;
};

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
    : listTabs(snapshot);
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
    ? tabs.map(tab => ({ id: tab.id, title: tab.title, objects: tab.objectIds.length, connectors: tab.connectorIds.length, codeRefs: [...new Set(tab.objectIds.flatMap(id => snapshot.doc.objects[id]?.provenance?.codeRefs ?? []))].length }))
    : undefined;
  return {
    tabId: selected?.id ?? null,
    title: selected?.title ?? "All",
    objects,
    connectors,
    codeRefs,
    stats: { objects: objects.length, connectors: connectors.length, codeRefs: codeRefs.length },
    crossTabEdges,
    tabs: tabSummaries,
    summary: `${selected?.title ?? "All"}: ${objects.length} objects, ${connectors.length} connectors, ${codeRefs.length} codeRefs`,
  };
};

type IGraphNode = { id: string; objectIds: string[]; weight: number };

const prefixOf = (id: string) => id.split("/")[0] ?? id;

export const clusterTabs = (
  snapshot: IBoardSnapshot,
  maxObjectsPerTab = 40,
): ISectionGroup[] => {
  const objects = snapshot.doc.order.filter(id => {
    const object = snapshot.doc.objects[id];
    return Boolean(object && object.kind !== "section");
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
  const refs = new Map(objects.map(id => [id, snapshot.doc.objects[id]?.provenance?.codeRefs ?? []]));
  for (const connector of snapshot.doc.connectors) {
    if (parent.has(connector.from.objectId) && parent.has(connector.to.objectId)) {
      union(connector.from.objectId, connector.to.objectId);
    }
  }
  for (let i = 0; i < objects.length; i += 1) {
    for (let j = i + 1; j < objects.length; j += 1) {
      const a = objects[i]!;
      const b = objects[j]!;
      if (prefixOf(a) === prefixOf(b) || (refs.get(a) ?? []).some(ref => (refs.get(b) ?? []).includes(ref))) {
        union(a, b);
      }
    }
  }
  const components = new Map<string, string[]>();
  for (const id of objects) {
    const root = find(id);
    components.set(root, [...(components.get(root) ?? []), id]);
  }
  const groups: IGraphNode[] = [...components.values()].map(ids => ({ id: prefixOf(ids[0]!), objectIds: ids, weight: ids.length }));
  const split: IGraphNode[] = [];
  for (const group of groups) {
    for (let index = 0; index < group.objectIds.length; index += maxObjectsPerTab) {
      const ids = group.objectIds.slice(index, index + maxObjectsPerTab);
      split.push({
        id: `${group.id}-${split.length + 1}`,
        objectIds: ids,
        weight: ids.length,
      });
    }
  }
  return split.map((group, index) => {
    const first = snapshot.doc.objects[group.objectIds[0]!];
    const ref = first?.provenance?.codeRefs?.[0]?.split("/").slice(-2, -1)[0];
    return {
      id: `tab-${index + 1}`,
      title: ref || group.id || `Part ${index + 1}`,
      objectIds: group.objectIds,
    };
  });
};
