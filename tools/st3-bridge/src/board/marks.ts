import type { DatabaseSync } from "node:sqlite";
import type { IBoardSnapshot } from "@uikit/protocol";
import { deleteMark, listMarks, upsertMark } from "../db";
import { isDiagnosticId } from "./geometry";
import {
  errorObjectIds,
  validateDiagram,
  type IValidationIssue,
  type IValidationOptions,
} from "./validate";

const DIAG_SECTION_ID = "st3/diagnostics-section";
const DIAG_NOTE_ID = "st3/diagnostics-note";
const RED_BY_KIND: Record<string, string> = {
  rect: "shape-red",
  diamond: "shape-red",
  ellipse: "shape-red",
  sticky: "sticker-salmon",
};

const redFor = (kind: string) => RED_BY_KIND[kind] ?? null;

const removeObjects = (snapshot: IBoardSnapshot, ids: string[]) => {
  const drop = new Set(ids);
  const next = structuredClone(snapshot);
  for (const id of drop) {
    delete next.doc.objects[id];
    delete next.doc.sizes[id];
    delete next.positions[id];
  }
  next.doc.order = next.doc.order.filter(id => !drop.has(id));
  next.doc.connectors = next.doc.connectors.filter(
    edge =>
      !drop.has(edge.from.objectId) &&
      !drop.has(edge.to.objectId) &&
      !drop.has(edge.id),
  );
  return next;
};

const scopeBounds = (snapshot: IBoardSnapshot) => {
  let minX = 0;
  let maxY = 0;
  let seen = false;
  for (const id of snapshot.doc.order) {
    if (isDiagnosticId(id)) continue;
    const position = snapshot.positions[id];
    const size = snapshot.doc.sizes[id];
    if (!position || !size) continue;
    minX = seen ? Math.min(minX, position.x) : position.x;
    maxY = seen
      ? Math.max(maxY, position.y + size.height)
      : position.y + size.height;
    seen = true;
  }
  return { x: minX, y: maxY + 120 };
};

const diagnosticLines = (issues: IValidationIssue[]) =>
  issues
    .slice(0, 20)
    .map(issue => `${issue.code} ${issue.message}`)
    .join("\n");

const upsertDiagnostics = (
  snapshot: IBoardSnapshot,
  issues: IValidationIssue[],
) => {
  if (issues.length === 0) {
    const present = snapshot.doc.order.filter(id => isDiagnosticId(id));
    return present.length > 0 ? removeObjects(snapshot, present) : snapshot;
  }
  const next = structuredClone(snapshot);
  const text = diagnosticLines(issues);
  const lines = text.split("\n").length;
  const height = 72 + lines * 20;
  const existing = next.positions[DIAG_SECTION_ID];
  const origin = existing ?? scopeBounds(snapshot);
  next.doc.objects[DIAG_SECTION_ID] = {
    id: DIAG_SECTION_ID,
    kind: "section",
    text: "[St3] diagnostics",
    color: "shape-gray-tint",
  };
  next.doc.objects[DIAG_NOTE_ID] = {
    id: DIAG_NOTE_ID,
    kind: "sticky",
    text,
    color: "sticker-white",
    align: "left",
  };
  next.doc.sizes[DIAG_SECTION_ID] = { width: 460, height: height + 80 };
  next.doc.sizes[DIAG_NOTE_ID] = { width: 420, height };
  next.positions[DIAG_SECTION_ID] = origin;
  next.positions[DIAG_NOTE_ID] = { x: origin.x + 20, y: origin.y + 48 };
  for (const id of [DIAG_SECTION_ID, DIAG_NOTE_ID]) {
    if (!next.doc.order.includes(id)) next.doc.order.push(id);
  }
  return next;
};

const inScope = (options: IValidationOptions, objectId: string) =>
  options.diagramId ? objectId.startsWith(`${options.diagramId}/`) : true;

const restoreMarks = (
  db: DatabaseSync,
  docId: string,
  next: IBoardSnapshot,
  errors: Set<string>,
  options: IValidationOptions,
) => {
  for (const mark of listMarks(db, docId)) {
    if (!inScope(options, mark.objectId)) continue;
    if (errors.has(mark.objectId)) continue;
    const object = next.doc.objects[mark.objectId];
    const red = object ? redFor(object.kind) : null;
    if (object && red && object.color === red) {
      object.color = mark.originalColor;
    }
    deleteMark(db, docId, mark.objectId);
  }
};

const markErrors = (
  db: DatabaseSync,
  docId: string,
  next: IBoardSnapshot,
  errors: Set<string>,
  codeOf: Map<string, string>,
) => {
  const marked = new Set(listMarks(db, docId).map(mark => mark.objectId));
  for (const id of errors) {
    const object = next.doc.objects[id];
    if (!object) continue;
    const red = redFor(object.kind);
    if (!red) continue;
    if (!marked.has(id)) {
      upsertMark(db, {
        docId,
        objectId: id,
        code: codeOf.get(id) ?? "E000",
        originalColor: object.color,
      });
    }
    object.color = red;
  }
};

const applyMarks = (
  db: DatabaseSync,
  docId: string,
  snapshot: IBoardSnapshot,
  issues: IValidationIssue[],
  options: IValidationOptions,
) => {
  const next = structuredClone(snapshot);
  const errors = new Set(
    errorObjectIds(issues).filter(id => inScope(options, id)),
  );
  const codeOf = new Map<string, string>();
  for (const issue of issues) {
    if (issue.severity !== "error") continue;
    for (const id of issue.objectIds) {
      if (!codeOf.has(id)) codeOf.set(id, issue.code);
    }
  }
  restoreMarks(db, docId, next, errors, options);
  markErrors(db, docId, next, errors, codeOf);
  return next;
};

export const validateAndMark = (
  db: DatabaseSync,
  docId: string,
  snapshot: IBoardSnapshot,
  options: IValidationOptions = {},
): { snapshot: IBoardSnapshot; issues: IValidationIssue[] } => {
  const issues = validateDiagram(snapshot, options);
  const marked = applyMarks(db, docId, snapshot, issues, options);
  return { snapshot: upsertDiagnostics(marked, issues), issues };
};
