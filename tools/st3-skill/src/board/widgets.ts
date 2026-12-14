import type { IBoardObject, IBoardSnapshot } from "../protocol/types";
import { listDecisions } from "../decisions";

export type WidgetType = "table" | "mindmap" | "timeline" | "sequence" | "wireframe";

export type WidgetInput = {
  type: WidgetType;
  title?: string;
  data: Record<string, unknown>;
  text?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  tabId?: string | null;
  ports?: Array<{ id: string; x: number; y: number; label?: string }>;
};

const WIDGET_TYPES: Record<string, true> = {
  table: true,
  mindmap: true,
  timeline: true,
  sequence: true,
  wireframe: true,
};

const DEFAULT_SIZES: Record<WidgetType, { width: number; height: number }> = {
  table: { width: 540, height: 300 },
  mindmap: { width: 460, height: 320 },
  timeline: { width: 540, height: 260 },
  sequence: { width: 540, height: 300 },
  wireframe: { width: 420, height: 360 },
};

export const assertWidgetType = (value: unknown): WidgetType => {
  if (typeof value !== "string" || !Object.prototype.hasOwnProperty.call(WIDGET_TYPES, value)) {
    throw new Error("widget_type_invalid");
  }
  return value as WidgetType;
};

const nextWidgetId = (snapshot: IBoardSnapshot) => {
  let index = 1;
  while (snapshot.doc.objects[`widget-${index}`]) index += 1;
  return `widget-${index}`;
};

const boardBottom = (snapshot: IBoardSnapshot) => {
  let bottom = 0;
  for (const id of snapshot.doc.order) {
    const position = snapshot.positions[id];
    const size = snapshot.doc.sizes[id];
    if (position && size) bottom = Math.max(bottom, position.y + size.height);
  }
  return bottom;
};

export const createWidgetObject = (
  snapshot: IBoardSnapshot,
  input: WidgetInput,
): IBoardObject => {
  const type = assertWidgetType(input.type);
  const id = nextWidgetId(snapshot);
  const size = DEFAULT_SIZES[type];
  const width = input.width && input.width > 0 ? input.width : size.width;
  const height = input.height && input.height > 0 ? input.height : size.height;
  const title = input.title?.trim() || type;
  const object: IBoardObject = {
    id,
    kind: "widget",
    text: input.text ?? title,
    color: "shape-gray-tint",
    widget: {
      type,
      version: 1,
      title,
      data: input.data ?? {},
      ...(input.ports ? { ports: input.ports } : {}),
    },
  };
  snapshot.doc.objects[id] = object;
  snapshot.doc.sizes[id] = { width, height };
  snapshot.doc.order.push(id);
  snapshot.positions[id] = {
    x: typeof input.x === "number" ? input.x : 40,
    y: typeof input.y === "number" ? input.y : boardBottom(snapshot) + 40,
  };
  if (input.tabId) {
    const tab = snapshot.doc.tabs?.find(item => item.id === input.tabId);
    if (!tab) throw new Error("tab_not_found");
    if (!tab.objectIds.includes(id)) tab.objectIds.push(id);
  }
  return object;
};

export const updateWidgetObject = (
  snapshot: IBoardSnapshot,
  objectId: string,
  patch: {
    type?: WidgetType;
    title?: string;
    data?: Record<string, unknown>;
    text?: string;
    width?: number;
    height?: number;
    ports?: Array<{ id: string; x: number; y: number; label?: string }>;
  },
): IBoardObject => {
  const object = snapshot.doc.objects[objectId];
  if (!object) throw new Error("widget_not_found");
  if (object.kind !== "widget" || !object.widget) throw new Error("object_is_not_widget");
  if (patch.type) object.widget.type = assertWidgetType(patch.type);
  if (typeof patch.title === "string") object.widget.title = patch.title;
  if (typeof patch.text === "string") object.text = patch.text;
  if (patch.data && typeof patch.data === "object") {
    object.widget.data = { ...object.widget.data, ...patch.data };
  }
  if (patch.ports) object.widget.ports = patch.ports;
  const size = snapshot.doc.sizes[objectId];
  if (size) {
    if (typeof patch.width === "number" && patch.width > 0) size.width = patch.width;
    if (typeof patch.height === "number" && patch.height > 0) size.height = patch.height;
  }
  return object;
};

export const insertWidgetRows = (
  snapshot: IBoardSnapshot,
  objectId: string,
  rows: Array<Record<string, unknown>>,
) => {
  const object = snapshot.doc.objects[objectId];
  if (!object || object.kind !== "widget" || !object.widget) {
    throw new Error("object_is_not_widget");
  }
  if (object.widget.type !== "table") throw new Error("widget_is_not_table");
  const current = Array.isArray(object.widget.data.rows)
    ? (object.widget.data.rows as unknown[])
    : [];
  object.widget.data.rows = [...current, ...rows].slice(0, 5000);
  return object;
};

export const setWidgetSource = (
  snapshot: IBoardSnapshot,
  objectId: string,
  source: unknown,
  db?: import("node:sqlite").DatabaseSync,
) => {
  const object = snapshot.doc.objects[objectId];
  if (!object || object.kind !== "widget" || !object.widget) {
    throw new Error("object_is_not_widget");
  }
  if (object.widget.type !== "table") {
    throw new Error("widget_source_requires_table");
  }
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new Error("widget_source_invalid");
  }
  const input = source as Record<string, unknown>;
  const type = typeof input.type === "string" ? input.type : "manual";
  if (!["manual", "tab", "findings", "rules", "decisions"].includes(type)) {
    throw new Error("widget_source_unsupported");
  }
  const columns = [
    { key: "id", label: "ID" },
    { key: "title", label: "Title" },
    { key: "status", label: "Status" },
  ];
  const rows: Array<Record<string, unknown>> = [];
  if (type === "tab") {
    const tabId = typeof input.tabId === "string" ? input.tabId : snapshot.doc.tabs?.[0]?.id;
    const tab = snapshot.doc.tabs?.find(item => item.id === tabId);
    if (!tab) throw new Error("tab_not_found");
    for (const id of tab.objectIds.slice(0, 500)) {
      const item = snapshot.doc.objects[id];
      if (!item || item.kind === "section") continue;
      rows.push({ id, title: item.text, status: item.kind });
    }
  } else if (type === "findings") {
    if (!db) throw new Error("widget_source_db_required");
    if (typeof input.docId !== "string" || !input.docId) throw new Error("widget_source_doc_required");
    const result = db.prepare(
      "SELECT f.id, f.title, f.severity AS status FROM analysis_findings f JOIN analysis_runs r ON r.id = f.run_id WHERE r.doc_id = ? ORDER BY r.created_at DESC LIMIT 500",
    ).all(input.docId) as Array<{ id: string; title: string; status: string }>;
    rows.push(...result);
  } else if (type === "rules") {
    if (!db) throw new Error("widget_source_db_required");
    if (typeof input.docId !== "string" || !input.docId) throw new Error("widget_source_doc_required");
    const result = db.prepare(
      "SELECT id, title, status FROM business_rules WHERE doc_id = ? ORDER BY updated_at DESC LIMIT 500",
    ).all(input.docId) as Array<{ id: string; title: string; status: string }>;
    rows.push(...result);
  } else if (type === "decisions") {
    const root = typeof input.root === "string" ? input.root : process.env.ST3_PROJECT_DIR;
    if (!root) throw new Error("widget_source_root_required");
    const decisions = listDecisions(undefined, root);
    for (const decision of decisions.slice(0, 500)) {
      rows.push({ id: decision.id, title: decision.title, status: decision.status });
    }
  } else if (Array.isArray(input.rows)) {
    rows.push(...input.rows.filter((row): row is Record<string, unknown> => Boolean(row && typeof row === "object") && !Array.isArray(row)));
  }
  object.widget.data.columns = columns;
  object.widget.data.rows = rows;
  object.widget.data.source = source;
  return object;
};

const csvCell = (value: unknown) => {
  const text = value == null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const exportWidget = (
  object: IBoardObject,
  format?: "markdown" | "csv" | "mermaid",
): string => {
  if (object.kind !== "widget" || !object.widget) throw new Error("object_is_not_widget");
  const { type, title, data } = object.widget;
  const heading = title || object.text || type;
  if (type === "table") {
    const columns = Array.isArray(data.columns)
      ? (data.columns as unknown[]).filter((item): item is { key?: string; label?: string } => Boolean(item && typeof item === "object" && !Array.isArray(item)))
      : [];
    const rows = Array.isArray(data.rows)
      ? (data.rows as unknown[]).filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
      : [];
    const keys = columns.length
      ? columns.map(column => column.key ?? column.label ?? "")
      : Object.keys((rows[0]?.cells as Record<string, unknown>) ?? rows[0] ?? {});
    const labels = columns.length
      ? columns.map(column => column.label ?? column.key ?? "")
      : keys;
    if (format === "csv") {
      return [
        labels.map(csvCell).join(","),
        ...rows.map(row => {
          const cells = row.cells && typeof row.cells === "object"
            ? (row.cells as Record<string, unknown>)
            : row;
          return keys.map(key => csvCell(cells[key])).join(",");
        }),
      ].join("\n");
    }
    return [
      `## ${heading}`,
      "",
      `| ${labels.join(" | ")} |`,
      `| ${labels.map(() => "---").join(" | ")} |`,
      ...rows.map(row => {
        const cells = row.cells && typeof row.cells === "object"
          ? (row.cells as Record<string, unknown>)
          : row;
        return `| ${keys.map(key => String(cells[key] ?? "").replace(/\|/g, "\\|")).join(" | ")} |`;
      }),
    ].join("\n");
  }
  if (type === "mindmap") {
    const root = data.root && typeof data.root === "object" && !Array.isArray(data.root)
      ? (data.root as { text?: string; children?: unknown[] })
      : null;
    const lines = [`## ${heading}`, ""];
    const walk = (node: unknown, depth: number) => {
      if (!node || typeof node !== "object" || depth > 8) return;
      const entry = node as { text?: string; children?: unknown[] };
      lines.push(`${"  ".repeat(depth)}- ${entry.text ?? ""}`);
      if (Array.isArray(entry.children)) entry.children.forEach(child => walk(child, depth + 1));
    };
    if (root) walk(root, 0);
    return lines.join("\n");
  }
  if (type === "timeline") {
    const items = Array.isArray(data.items) ? (data.items as Array<Record<string, unknown>>) : [];
    return [
      `## ${heading}`,
      "",
      ...items.map(item => `- ${String(item.start ?? "")}${item.end ? ` — ${String(item.end)}` : ""}: ${String(item.title ?? "")}`),
    ].join("\n");
  }
  if (type === "sequence") {
    if (format === "mermaid") {
      const participants = Array.isArray(data.participants)
        ? (data.participants as Array<Record<string, unknown>>)
        : [];
      const messages = Array.isArray(data.messages)
        ? (data.messages as Array<Record<string, unknown>>)
        : [];
      return [
        "sequenceDiagram",
        ...participants.map(item => `  participant ${String(item.id ?? "P")} as ${String(item.label ?? item.id ?? "P")}`),
        ...messages.map(item => `  ${String(item.from ?? "")}->>${String(item.to ?? "")}: ${String(item.label ?? "")}`),
      ].join("\n");
    }
    const messages = Array.isArray(data.messages)
      ? (data.messages as Array<Record<string, unknown>>)
      : [];
    return [
      `## ${heading}`,
      "",
      ...messages.map(item => `- ${String(item.from ?? "")} -> ${String(item.to ?? "")}: ${String(item.label ?? "")}`),
    ].join("\n");
  }
  if (type === "wireframe") {
    const elements = Array.isArray(data.elements)
      ? (data.elements as Array<Record<string, unknown>>)
      : [];
    return [
      `## ${heading}`,
      "",
      ...elements.map(item => `- [${String(item.type ?? "element")}] ${String(item.text ?? "")}`),
    ].join("\n");
  }
  return JSON.stringify({ title: heading, data }, null, 2);
};
