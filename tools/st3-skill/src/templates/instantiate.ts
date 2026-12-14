import type { IBoardSnapshot } from "../protocol/types";
import type { TemplateDefinition } from "./schema";

export type TemplateInstantiateResult = {
  snapshot: IBoardSnapshot;
  tabId: string;
  title: string;
  objectIds: string[];
  connectorIds: string[];
  warnings: string[];
};

const interpolate = (
  value: string,
  variables: Record<string, string>,
  warnings: string[],
) =>
  value.replace(/\{\{([a-zA-Z0-9_.-]+)\}\}/g, (_match, key: string) => {
    const valueForKey = variables[key];
    if (!valueForKey) {
      warnings.push(`unresolved placeholder: ${key}`);
      return `{{${key}}}`;
    }
    return valueForKey;
  });

const slug = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9а-я-]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "tab";

export const resolveTemplateVariables = (
  definition: TemplateDefinition,
  supplied: Record<string, unknown>,
): { variables: Record<string, string>; warnings: string[] } => {
  const variables: Record<string, string> = {};
  for (const variable of definition.variables) {
    const raw = supplied[variable.key];
    const value = typeof raw === "string" && raw.trim() ? raw.trim() : variable.default;
    if (!value && variable.required) throw new Error(`template_variable_missing: ${variable.key}`);
    if (value && variable.type === "choice" && variable.choices?.length && !variable.choices.includes(value)) {
      throw new Error(`template_variable_invalid: ${variable.key}`);
    }
    if (value && variable.type === "codeRef" && !/^[^\s#]+\.[a-zA-Z0-9]+(?:#[^#\s]+)?$/.test(value)) {
      throw new Error(`template_variable_invalid: ${variable.key}`);
    }
    if (value) variables[variable.key] = value;
  }
  return { variables, warnings: [] };
};

export const instantiateTemplate = (
  snapshot: IBoardSnapshot,
  definition: TemplateDefinition,
  suppliedVariables: Record<string, unknown> = {},
  options: { tabTitle?: string; sourceRev?: number; origin?: { x: number; y: number } } = {},
): TemplateInstantiateResult => {
  const tabs = snapshot.doc.tabs ?? [];
  if (tabs.length >= 24) throw new Error("tab_limit_reached");
  const { variables, warnings } = resolveTemplateVariables(definition, suppliedVariables);
  const next = structuredClone(snapshot);
  const resultWarnings = [...warnings];
  const keys = definition.objects.map(item => item.key);
  if (new Set(keys).size !== keys.length) throw new Error("template_duplicate_object_key");
  for (const connector of definition.connectors) {
    if (!keys.includes(connector.from) || !keys.includes(connector.to)) {
      throw new Error(`template_connector_missing_key: ${connector.from}->${connector.to}`);
    }
  }
  const maxBottom = Object.values(next.doc.objects).reduce((max, object) => {
    const position = next.positions[object.id];
    const size = next.doc.sizes[object.id];
    return position && size ? Math.max(max, position.y + size.height) : max;
  }, 0);
  const minX = Math.min(...definition.objects.map(item => item.position.x));
  const minY = Math.min(...definition.objects.map(item => item.position.y));
  const origin = options.origin ?? { x: 0, y: maxBottom + (maxBottom === 0 ? 0 : 200) };
  const used = new Set(Object.keys(next.doc.objects));
  const keyToId = new Map<string, string>();
  const objectIds: string[] = [];
  const connectorIds: string[] = [];
  definition.objects.forEach((item, index) => {
    let id = `tpl-${definition.id}-${slug(item.key)}`;
    let suffix = 2;
    while (used.has(id)) id = `tpl-${definition.id}-${slug(item.key)}-${suffix++}`;
    used.add(id);
    keyToId.set(item.key, id);
    const text = interpolate(item.text, variables, resultWarnings);
    const codeRefs = item.provenance?.codeRefs?.map(ref => interpolate(ref, variables, resultWarnings));
    const note = item.provenance?.note ? interpolate(item.provenance.note, variables, resultWarnings) : undefined;
    next.doc.objects[id] = {
      id,
      kind: item.kind,
      text,
      color: item.color ?? (item.kind === "sticky" ? "sticky-yellow" : "shape-gray-tint"),
      ...(item.size ? {} : {}),
      ...(item.provenance ? { provenance: { ...item.provenance, codeRefs: codeRefs ?? [], note } } : {}),
    };
    next.doc.sizes[id] = item.size ?? (item.kind === "section" ? { width: 520, height: 300 } : { width: 220, height: 72 });
    next.positions[id] = {
      x: origin.x + item.position.x - minX,
      y: origin.y + item.position.y - minY,
    };
    next.doc.order.push(id);
    objectIds.push(id);
  });
  definition.connectors.forEach((connector, index) => {
    const from = keyToId.get(connector.from);
    const to = keyToId.get(connector.to);
    if (!from || !to) return;
    let id = `tpl-${definition.id}-c${index + 1}`;
    let suffix = 2;
    while (next.doc.connectors.some(item => item.id === id)) id = `tpl-${definition.id}-c${index + 1}-${suffix++}`;
    next.doc.connectors.push({
      id,
      from: { objectId: from, side: "e" },
      to: { objectId: to, side: "w" },
      ...(connector.label ? { label: interpolate(connector.label, variables, resultWarnings) } : {}),
      ...(connector.join ? { join: connector.join } : {}),
      ...(connector.dash ? { dash: connector.dash } : {}),
    });
    connectorIds.push(id);
  });
  const baseId = `tab-template-${definition.id}-${slug(options.tabTitle ?? definition.title)}`;
  let tabId = baseId;
  let tabSuffix = 2;
  while (tabs.some(tab => tab.id === tabId)) tabId = `${baseId}-${tabSuffix++}`;
  const memory = definition.memory
    ? {
        summary: definition.memory.summary ? interpolate(definition.memory.summary, variables, resultWarnings) : undefined,
        openQuestions: definition.memory.openQuestions?.map(item => interpolate(item, variables, resultWarnings)),
        verified: definition.memory.verified?.map(item => interpolate(item, variables, resultWarnings)),
        unknowns: definition.memory.unknowns?.map(item => interpolate(item, variables, resultWarnings)),
        updatedAt: Date.now(),
        sourceRev: options.sourceRev,
      }
    : undefined;
  const title = options.tabTitle ?? interpolate(definition.title, variables, resultWarnings);
  next.doc.tabs = [
    ...(next.doc.tabs ?? []),
    {
      id: tabId,
      title,
      objectIds,
      kind: definition.tabKind,
      aliases: definition.aliases,
      description: definition.description,
      tags: definition.tags,
      createdBy: "agent",
      ...(memory ? { memory } : {}),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
  ];
  return { snapshot: next, tabId, title, objectIds, connectorIds, warnings: resultWarnings };
};

export const previewTemplate = (definition: TemplateDefinition, suppliedVariables: Record<string, unknown> = {}) => {
  const { variables, warnings } = resolveTemplateVariables(definition, suppliedVariables);
  return {
    id: definition.id,
    version: definition.version,
    title: definition.title,
    description: definition.description,
    category: definition.category,
    objects: definition.objects.length,
    connectors: definition.connectors.length,
    variables: definition.variables,
    resolvedVariables: variables,
    warnings,
  };
};
