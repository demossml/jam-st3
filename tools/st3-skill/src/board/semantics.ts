import { expansionIssues } from "../expand/validate";
import type { IBoardSnapshot } from "../protocol/types";
import { isDiagnosticId } from "./geometry";

export type ISemanticIssue = {
  code: string;
  severity: "error" | "warning";
  message: string;
  objectIds: string[];
  edgeIds: string[];
};

export type ISemanticOptions = { diagramId?: string };

type IEdge = IBoardSnapshot["doc"]["connectors"][number];

const inScope = (options: ISemanticOptions, id: string) =>
  options.diagramId ? id.startsWith(`${options.diagramId}/`) : true;

const textOf = (snapshot: IBoardSnapshot, id: string) =>
  snapshot.doc.objects[id]?.text ?? "";

const idsOf = (snapshot: IBoardSnapshot, options: ISemanticOptions) =>
  snapshot.doc.order.filter(id => !isDiagnosticId(id) && inScope(options, id));

const outgoing = (snapshot: IBoardSnapshot, id: string): IEdge[] =>
  snapshot.doc.connectors.filter(edge => edge.from.objectId === id);

const isEnd = (snapshot: IBoardSnapshot, id: string) =>
  snapshot.doc.objects[id]?.kind === "ellipse" &&
  /^(конец|end)/i.test(textOf(snapshot, id).trim());

const reachable = (
  snapshot: IBoardSnapshot,
  starts: string[],
  blocked: (id: string) => boolean = () => false,
) => {
  const seen = new Set(starts);
  const queue = [...starts];
  while (queue.length) {
    const current = queue.shift()!;
    for (const edge of outgoing(snapshot, current)) {
      const next = edge.to.objectId;
      if (seen.has(next) || blocked(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
};

const issue = (
  code: string,
  severity: ISemanticIssue["severity"],
  message: string,
  objectIds: string[],
): ISemanticIssue => ({ code, severity, message, objectIds, edgeIds: [] });

const findToolCount = (snapshot: IBoardSnapshot, ids: string[]) => {
  for (const id of ids) {
    const match = /(\d+)\s+schemas?/i.exec(textOf(snapshot, id));
    if (match) return Number(match[1]);
  }
  return null;
};

const countTools = (snapshot: IBoardSnapshot, ids: string[]) => {
  const names = new Set<string>();
  for (const id of ids) {
    for (const match of textOf(snapshot, id).matchAll(/board_[a-z_]+/gi)) {
      names.add(match[0].toLowerCase());
    }
  }
  return names.size;
};

const retryIssues = (
  snapshot: IBoardSnapshot,
  ids: string[],
): ISemanticIssue[] => {
  const retry = ids.filter(id => /retry|повтор/i.test(textOf(snapshot, id)));
  const read = ids.find(id =>
    /read|snapshot|put|get/i.test(textOf(snapshot, id)),
  );
  if (retry.length === 0 || !read) return [];
  const seen = reachable(snapshot, retry);
  if (seen.has(read)) return [];
  return [
    issue(
      "S101",
      "error",
      "Retry-ветка не возвращается в повторяемую операцию",
      retry,
    ),
  ];
};

const toolCountIssues = (
  snapshot: IBoardSnapshot,
  ids: string[],
): ISemanticIssue[] => {
  const declared = findToolCount(snapshot, ids);
  if (declared === null) return [];
  const actual = countTools(snapshot, ids);
  if (actual === declared) return [];
  return [
    issue(
      "S102",
      "error",
      `Заявлено ${declared} инструментов, перечислено ${actual}`,
      ids.filter(id => /schemas?|board_/i.test(textOf(snapshot, id))),
    ),
  ];
};

const installIssues = (
  snapshot: IBoardSnapshot,
  ids: string[],
): ISemanticIssue[] => {
  const starts = ids.filter(id =>
    /(^|[^a-z])install|установ/i.test(textOf(snapshot, id)),
  );
  const uninstall = ids.filter(id =>
    /uninstall|удал/i.test(textOf(snapshot, id)),
  );
  if (starts.length === 0 || uninstall.length === 0) return [];
  const seen = reachable(snapshot, starts);
  const bad = uninstall.filter(id => seen.has(id));
  if (bad.length === 0) return [];
  return [issue("S103", "error", "Uninstall достижим из install", bad)];
};

const validateIssues = (
  snapshot: IBoardSnapshot,
  ids: string[],
): ISemanticIssue[] => {
  const starts = ids.filter(id =>
    /validate|проверк/i.test(textOf(snapshot, id)),
  );
  if (starts.length === 0) return [];
  const blocked = (id: string) =>
    /marks?|diagnostic|помет|диагност/i.test(textOf(snapshot, id));
  const seen = reachable(snapshot, starts, blocked);
  const cleanEnd = [...seen].some(id => isEnd(snapshot, id));
  if (cleanEnd) return [];
  return [
    issue(
      "S104",
      "error",
      "У валидации нет ветки clean без marks/diagnostics",
      starts,
    ),
  ];
};

const bridgeIssues = (
  snapshot: IBoardSnapshot,
  ids: string[],
): ISemanticIssue[] => {
  const starts = ids.filter(id =>
    /bridge|daemon|мост/i.test(textOf(snapshot, id)),
  );
  if (starts.length === 0) return [];
  const bad = ids.filter(id => {
    const object = snapshot.doc.objects[id]!;
    return (
      /agent turn|ход агент/i.test(object.text) &&
      !/external|внешн/i.test(object.text)
    );
  });
  if (bad.length === 0) return [];
  return [issue("S105", "warning", "Ход агента изображён как шаг демона", bad)];
};

const failureIssues = (
  snapshot: IBoardSnapshot,
  ids: string[],
): ISemanticIssue[] => {
  const starts = ids.filter(id =>
    /builddiagram|resolve|shape|compiler|фигур/i.test(textOf(snapshot, id)),
  );
  if (starts.length === 0) return [];
  const hasErrorEnd = ids.some(
    id =>
      isEnd(snapshot, id) &&
      /ошиб|error|invalid|невалид/i.test(textOf(snapshot, id)),
  );
  if (hasErrorEnd) return [];
  return [issue("S106", "warning", "Нет ветки отказа", starts)];
};

const runIssues = (
  snapshot: IBoardSnapshot,
  ids: string[],
): ISemanticIssue[] => {
  const handle = ids.filter(id => /handlerun/i.test(textOf(snapshot, id)));
  if (handle.length === 0) return [];
  const gated = ids.some(
    id =>
      /run|nonce/i.test(textOf(snapshot, id)) &&
      snapshot.doc.objects[id]?.kind === "diamond",
  );
  if (gated) return [];
  return [
    issue("S107", "warning", "RUN выполняется без проверки nonce", handle),
  ];
};

const laneIssues = (
  snapshot: IBoardSnapshot,
  ids: string[],
): ISemanticIssue[] => {
  const success = ids.filter(id =>
    /success|saved|успех/i.test(textOf(snapshot, id)),
  );
  const backup = ids.filter(id => /backup|верси/i.test(textOf(snapshot, id)));
  if (success.length === 0 || backup.length === 0) return [];
  const seen = reachable(snapshot, success);
  const bad = backup.filter(id => seen.has(id));
  if (bad.length === 0) return [];
  return [
    issue(
      "S109",
      "warning",
      "Backup изображён как обязательный шаг записи",
      bad,
    ),
  ];
};

const objectProvenanceIssue = (
  id: string,
  provenance: IBoardSnapshot["doc"]["objects"][string]["provenance"],
): ISemanticIssue[] => {
  if (!provenance) return [];
  if (
    provenance.state === "proposed" &&
    !provenance.proposalId &&
    !provenance.title
  ) {
    return [issue("P101", "warning", "Гипотеза без proposalId/title", [id])];
  }
  if (provenance.state === "approved" && !provenance.note) {
    return [issue("P104", "warning", "Approved без плана реализации", [id])];
  }
  return [];
};

const provenanceObjectIssues = (
  snapshot: IBoardSnapshot,
  ids: string[],
): ISemanticIssue[] =>
  ids.flatMap(id =>
    objectProvenanceIssue(id, snapshot.doc.objects[id]?.provenance),
  );

const proposedState = (snapshot: IBoardSnapshot, id: string): boolean => {
  const state = snapshot.doc.objects[id]?.provenance?.state;
  return state === "proposed" || state === "approved";
};

const edgeProposed = (edge: IEdge) =>
  edge.provenance?.state === "proposed" ||
  edge.provenance?.state === "approved";

const p102Issues = (
  snapshot: IBoardSnapshot,
  idSet: Set<string>,
): ISemanticIssue[] =>
  snapshot.doc.connectors.flatMap(edge => {
    if (!idSet.has(edge.from.objectId) || !idSet.has(edge.to.objectId))
      return [];
    if (
      proposedState(snapshot, edge.from.objectId) ===
      proposedState(snapshot, edge.to.objectId)
    )
      return [];
    if (edgeProposed(edge)) return [];
    return [
      {
        ...issue(
          "P102",
          "warning",
          "Связь между implemented и proposed без пометки изменения",
          [edge.from.objectId, edge.to.objectId],
        ),
        edgeIds: [edge.id],
      },
    ];
  });

const p103Issues = (
  snapshot: IBoardSnapshot,
  idSet: Set<string>,
): ISemanticIssue[] =>
  snapshot.doc.connectors.flatMap(edge => {
    if (!idSet.has(edge.from.objectId) || !idSet.has(edge.to.objectId))
      return [];
    if (!edgeProposed(edge)) return [];
    if (proposedState(snapshot, edge.from.objectId)) return [];
    if (proposedState(snapshot, edge.to.objectId)) return [];
    return [
      {
        ...issue(
          "P103",
          "warning",
          "Предлагаемая связь между implemented-блоками",
          [edge.from.objectId, edge.to.objectId],
        ),
        edgeIds: [edge.id],
      },
    ];
  });

const provenanceEdgeIssues = (
  snapshot: IBoardSnapshot,
  ids: string[],
): ISemanticIssue[] => {
  const idSet = new Set(ids);
  return [...p102Issues(snapshot, idSet), ...p103Issues(snapshot, idSet)];
};

const provenanceIssues = (
  snapshot: IBoardSnapshot,
  ids: string[],
): ISemanticIssue[] => [
  ...provenanceObjectIssues(snapshot, ids),
  ...provenanceEdgeIssues(snapshot, ids),
];

export const semanticIssues = (
  snapshot: IBoardSnapshot,
  options: ISemanticOptions = {},
): ISemanticIssue[] => {
  const ids = idsOf(snapshot, options);
  return [
    ...retryIssues(snapshot, ids),
    ...toolCountIssues(snapshot, ids),
    ...installIssues(snapshot, ids),
    ...validateIssues(snapshot, ids),
    ...bridgeIssues(snapshot, ids),
    ...failureIssues(snapshot, ids),
    ...runIssues(snapshot, ids),
    ...laneIssues(snapshot, ids),
    ...provenanceIssues(snapshot, ids),
  ...expansionIssues(snapshot, ids),
  ];
};
