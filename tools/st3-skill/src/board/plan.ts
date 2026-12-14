import type { IBoardSnapshot } from "../protocol/types";

export const PLAN_PREFIX = "[T3]";

type IBoardObject = IBoardSnapshot["doc"]["objects"][string];

export type PlanStatus =
  | "todo"
  | "planned"
  | "running"
  | "done"
  | "blocked"
  | "conflict"
  | "orphaned";

export type IPlanStep = {
  id: string;
  status: PlanStatus;
  label: string;
  tabId?: string;
};

export type IPlanEdge = {
  id: string;
  from: string;
  to: string;
  label?: string;
};

export type IRunRequest = {
  objectId: string;
  nonce: string | null;
};

export type IPlan = {
  sectionId: string | null;
  title: string | null;
  steps: IPlanStep[];
  edges: IPlanEdge[];
  run: IRunRequest | null;
  rev: number;
};

export type IPlanConflict = {
  kind: "C1" | "C2";
  ids: string[];
  detail: string;
};

const STATUS_PATTERN = /^\[([a-z]+)\]\s*/;
const RUN_PATTERN = /^run(?:\s+([0-9a-f]{8}))?$/i;
const RESOURCE_PATTERN = /[@#][\w./-]+/g;
const STATUSES: Record<string, true> = {
  todo: true,
  planned: true,
  running: true,
  done: true,
  blocked: true,
  conflict: true,
  orphaned: true,
};

const centerInside = (
  box: { x: number; y: number; width: number; height: number },
  position: { x: number; y: number },
  size: { width: number; height: number },
) => {
  const x = position.x + size.width / 2;
  const y = position.y + size.height / 2;
  return (
    x >= box.x &&
    x <= box.x + box.width &&
    y >= box.y &&
    y <= box.y + box.height
  );
};

const findSection = (snapshot: IBoardSnapshot): IBoardObject | null =>
  snapshot.doc.order
    .map(id => snapshot.doc.objects[id])
    .find(
      object =>
        object?.kind === "section" && object.text.startsWith(PLAN_PREFIX),
    ) ?? null;

const containedIds = (snapshot: IBoardSnapshot, section: IBoardObject) => {
  const origin = snapshot.positions[section.id];
  const size = snapshot.doc.sizes[section.id];
  if (!origin || !size) return [];
  const box = { ...origin, ...size };
  return snapshot.doc.order.filter(id => {
    if (id === section.id) return false;
    const object = snapshot.doc.objects[id];
    const position = snapshot.positions[id];
    const objectSize = snapshot.doc.sizes[id];
    if (!object || object.kind === "section") return false;
    if (!position || !objectSize) return false;
    return centerInside(box, position, objectSize);
  });
};

export const planSectionIds = (snapshot: IBoardSnapshot): string[] => {
  const section = findSection(snapshot);
  return section ? containedIds(snapshot, section) : [];
};

export const parseStatus = (text: string) => {
  const match = STATUS_PATTERN.exec(text);
  const status = match?.[1];
  if (status && STATUSES[status]) {
    return {
      status: status as PlanStatus,
      label: text.slice(match[0].length),
    };
  }
  return { status: "todo" as PlanStatus, label: text };
};

export const isRunText = (text: string) => RUN_PATTERN.test(text.trim());

export const runNonceOf = (text: string) =>
  RUN_PATTERN.exec(text.trim())?.[1] ?? null;

const toStep = (object: IBoardObject): IPlanStep => ({
  id: object.id,
  ...parseStatus(object.text),
  tabId: object.text.match(/\[tab:([^\]]+)\]/i)?.[1]?.trim() || undefined,
});

const toEdges = (snapshot: IBoardSnapshot, stepIds: Set<string>): IPlanEdge[] =>
  snapshot.doc.connectors
    .filter(
      connector =>
        stepIds.has(connector.from.objectId) &&
        stepIds.has(connector.to.objectId),
    )
    .map(connector => ({
      id: connector.id,
      from: connector.from.objectId,
      to: connector.to.objectId,
      label: connector.label,
    }));

export const parsePlan = (snapshot: IBoardSnapshot | null, rev = 0): IPlan => {
  if (!snapshot) {
    return {
      sectionId: null,
      title: null,
      steps: [],
      edges: [],
      run: null,
      rev,
    };
  }
  const section = findSection(snapshot);
  if (!section) {
    return {
      sectionId: null,
      title: null,
      steps: [],
      edges: [],
      run: null,
      rev,
    };
  }
  const ids = containedIds(snapshot, section);
  const objects = ids
    .map(id => snapshot.doc.objects[id])
    .filter((object): object is IBoardObject => Boolean(object));
  const runObject = objects.find(object => isRunText(object.text)) ?? null;
  const steps = objects
    .filter(object => object.id !== runObject?.id)
    .map(toStep);
  return {
    sectionId: section.id,
    title: section.text,
    steps,
    edges: toEdges(snapshot, new Set(steps.map(step => step.id))),
    run: runObject
      ? { objectId: runObject.id, nonce: runNonceOf(runObject.text) }
      : null,
    rev,
  };
};

const resourcesOf = (label: string) =>
  (label.match(RESOURCE_PATTERN) ?? []).map(value => value.toLowerCase());

const resourceOwners = (steps: IPlanStep[]) => {
  const owners = new Map<string, string[]>();
  for (const step of steps) {
    for (const resource of resourcesOf(step.label)) {
      owners.set(resource, [...(owners.get(resource) ?? []), step.id]);
    }
  }
  return owners;
};

const dependencyConflicts = (
  steps: IPlanStep[],
  edges: IPlanEdge[],
): IPlanConflict[] => {
  const status = new Map(steps.map(step => [step.id, step.status]));
  const blocked = (id: string) =>
    status.get(id) === "blocked" || status.get(id) === "conflict";
  const waiting = (id: string) => {
    const value = status.get(id);
    return value === "running" || value === "planned";
  };
  return edges
    .filter(edge => blocked(edge.from) && waiting(edge.to))
    .map(edge => ({
      kind: "C2" as const,
      ids: [edge.from, edge.to],
      detail: edge.id,
    }));
};

export const detectConflicts = (plan: IPlan): IPlanConflict[] => {
  const c1 = [...resourceOwners(plan.steps)]
    .filter(([, ids]) => ids.length > 1)
    .map(([resource, ids]) => ({ kind: "C1" as const, ids, detail: resource }));
  return [...c1, ...dependencyConflicts(plan.steps, plan.edges)];
};

export const detectDrift = (base: IPlan, current: IPlan) => {
  const next = new Map(current.steps.map(step => [step.id, step]));
  return base.steps
    .filter(step => {
      const now = next.get(step.id);
      return !now || now.label !== step.label;
    })
    .map(step => step.id);
};

const replaceText = (
  snapshot: IBoardSnapshot,
  objectId: string,
  text: string,
): IBoardSnapshot => {
  const object = snapshot.doc.objects[objectId];
  if (!object) return snapshot;
  return {
    ...snapshot,
    doc: {
      ...snapshot.doc,
      objects: { ...snapshot.doc.objects, [objectId]: { ...object, text } },
    },
  };
};

export const withStatus = (
  snapshot: IBoardSnapshot,
  stepId: string,
  status: PlanStatus,
): IBoardSnapshot => {
  const object = snapshot.doc.objects[stepId];
  if (!object) return snapshot;
  const { label } = parseStatus(object.text);
  return replaceText(snapshot, stepId, `[${status}] ${label}`.trimEnd());
};

export const withRunNonce = (
  snapshot: IBoardSnapshot,
  runObjectId: string,
  nonce: string,
): IBoardSnapshot => replaceText(snapshot, runObjectId, `RUN ${nonce}`);
