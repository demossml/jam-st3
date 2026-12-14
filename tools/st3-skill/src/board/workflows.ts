import { createHash } from "node:crypto";
import type { IBoardSnapshot } from "../protocol/types";
import { reconcileTabs, readTabs, tabContext, type ITabMeta } from "./tabs";

const SYNONYMS: Record<string, string> = {
  "приемка": "приемка", "приёмка": "приемка", "приемки": "приемка", "приёмки": "приемка", "приемку": "приемка", "приёмку": "приемка", "приемке": "приемка", "приёмке": "приемка", "приемкой": "приемка", "приёмкой": "приемка", "поступление": "приемка", "поступления": "приемка", "receiving": "приемка",
  "списание": "списание", "списания": "списание", "списании": "списание", "списанием": "списание", "списать": "списание", "writeoff": "списание", "write-off": "списание",
  "возврат": "возврат", "возврата": "возврат", "return": "возврат",
  "остаток": "остаток", "остатки": "остаток", "stock": "остаток",
  "лояльность": "лояльность", "loyalty": "лояльность",
};
const STOP = new Set([
  "открой", "открыть", "покажи", "пожалуйста", "блок", "схема", "схему", "блок-схема", "блок-схему",
  "и", "с", "со", "по", "для", "на", "в", "во", "the", "and", "with", "open", "show", "please",
  "взаимодействие", "взаимодействия", "товар", "товара", "товаров",
]);
const TITLE: Record<string, string> = {
  "приемка": "Приёмка",
  "списание": "Списание",
  "возврат": "Возврат",
  "остаток": "Остаток",
  "лояльность": "Лояльность",
};
const normalize = (value: string) =>
  value.toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9-]+/gi, " ").trim();
const canonical = (word: string) => SYNONYMS[word] ?? word;

export const extractIntentTerms = (request: string): string[] => {
  const words = normalize(request).split(/\s+/).filter(Boolean);
  const terms = words.map(canonical).filter(word => word.length >= 3 && !STOP.has(word));
  return [...new Set(terms)];
};

const tabText = (snapshot: IBoardSnapshot, tab: ITabMeta): string => {
  const objectText = tab.objectIds
    .map(id => snapshot.doc.objects[id])
    .filter(Boolean)
    .map(object => `${object!.text} ${(object!.provenance?.codeRefs ?? []).join(" ")}`)
    .join(" ");
  return normalize([tab.title, ...(tab.aliases ?? []), tab.description ?? "", ...(tab.tags ?? []), objectText].join(" "));
};

export type IWorkflowCandidate = {
  tab: ITabMeta;
  score: number;
  matchedTerms: string[];
  matchedBy: string[];
};

export type IWorkflowResolution =
  | { action: "open"; tab: ITabMeta; score: number; matchedBy: string[] }
  | { action: "create"; title: string; objectIds: string[]; parentTabIds: string[]; matchedTerms: string[] }
  | { action: "needs_choice"; candidates: IWorkflowCandidate[] }
  | { action: "invalid"; reason: string };

export const scoreWorkflowTab = (snapshot: IBoardSnapshot, tab: ITabMeta, terms: string[]): IWorkflowCandidate => {
  const title = normalize([tab.title, ...(tab.aliases ?? [])].join(" "));
  const description = normalize([tab.description ?? "", ...(tab.tags ?? [])].join(" "));
  const allText = tabText(snapshot, tab);
  const matchedTerms: string[] = [];
  const matchedBy = new Set<string>();
  let score = 0;
  for (const term of terms) {
    const variants = Object.entries(SYNONYMS).filter(([, value]) => value === term).map(([key]) => key);
    const needles = [term, ...variants];
    if (needles.some(value => title.includes(normalize(value)))) { matchedTerms.push(term); matchedBy.add("title"); score += 1; continue; }
    if (needles.some(value => description.includes(normalize(value)))) { matchedTerms.push(term); matchedBy.add("description"); score += 0.9; continue; }
    if (needles.some(value => allText.includes(normalize(value)))) { matchedTerms.push(term); matchedBy.add("object-text"); score += 0.8; }
  }
  const coverage = terms.length ? matchedTerms.length / terms.length : 0;
  const total = terms.length ? score / terms.length : 0;
  return { tab, score: Math.round((total + coverage) * 500) / 1000, matchedTerms: [...new Set(matchedTerms)], matchedBy: [...matchedBy] };
};

export const resolveWorkflowIntent = (snapshot: IBoardSnapshot, request: string): IWorkflowResolution => {
  const terms = extractIntentTerms(request);
  if (terms.length === 0) return { action: "invalid", reason: "invalid_intent" };
  const defined = snapshot.doc.tabs?.length ? readTabs(snapshot) : [];
  const candidates = defined
    .map(tab => scoreWorkflowTab(snapshot, tab, terms))
    .filter(candidate => candidate.matchedTerms.length > 0)
    .toSorted((a, b) => b.score - a.score);
  const full = candidates.filter(candidate => candidate.matchedTerms.length >= Math.max(1, Math.ceil(terms.length * 0.6)));
  if (full.length === 1 || (full.length > 1 && full[0]!.score - full[1]!.score >= 0.12)) {
    return { action: "open", tab: full[0]!.tab, score: full[0]!.score, matchedBy: full[0]!.matchedBy };
  }
  if (full.length > 1) return { action: "needs_choice", candidates: full.slice(0, 5) };
  const parents = candidates.filter(candidate => candidate.matchedTerms.length > 0).slice(0, 8).map(candidate => candidate.tab);
  if (parents.length > 0) {
    const objectIds = [...new Set(parents.flatMap(tab => tab.objectIds))];
    const titles = [...new Set(parents.map(tab => tab.title))];
    return { action: "create", title: titles.length > 1 ? titles.join(" → ") : titles[0]!, objectIds, parentTabIds: parents.map(tab => tab.id), matchedTerms: terms };
  }
  const title = terms.map(term => TITLE[term] ?? term[0]!.toUpperCase() + term.slice(1)).join(" → ");
  return { action: "create", title, objectIds: [], parentTabIds: [], matchedTerms: terms };
};

export type ICreateWorkflowInput = {
  title: string;
  aliases?: string[];
  description?: string;
  tags?: string[];
  objectIds?: string[];
  parentTabIds?: string[];
  clone?: boolean;
  kind?: "workflow" | "diagram";
  createdBy?: "user" | "agent";
};

const cloneId = (id: string, suffix: string) => `clone-${suffix}-${id}`;

export const cloneWorkflowObjects = (snapshot: IBoardSnapshot, objectIds: string[]) => {
  const ids = [...new Set(objectIds)].filter(id => snapshot.doc.objects[id] && snapshot.doc.objects[id]!.kind !== "section");
  if (ids.length === 0) return { objectIds: [], cloneOf: [] };
  const boxes = ids.map(id => ({ position: snapshot.positions[id], size: snapshot.doc.sizes[id] })).filter(item => item.position && item.size);
  const right = Math.max(...boxes.map(item => item.position!.x + item.size!.width));
  const left = Math.min(...boxes.map(item => item.position!.x));
  const dx = right - left + 160;
  const suffix = createHash("sha256").update(ids.join("|")).digest("hex").slice(0, 6);
  const map = new Map<string, string>();
  for (const id of ids) {
    const nextId = cloneId(id, suffix);
    map.set(id, nextId);
    const object = structuredClone(snapshot.doc.objects[id]!);
    object.id = nextId;
    snapshot.doc.objects[nextId] = object;
    if (snapshot.doc.sizes[id]) snapshot.doc.sizes[nextId] = structuredClone(snapshot.doc.sizes[id]!);
    if (snapshot.positions[id]) snapshot.positions[nextId] = { x: snapshot.positions[id]!.x + dx, y: snapshot.positions[id]!.y };
    snapshot.doc.order.push(nextId);
  }
  for (const connector of [...snapshot.doc.connectors]) {
    const from = map.get(connector.from.objectId);
    const to = map.get(connector.to.objectId);
    if (!from || !to) continue;
    snapshot.doc.connectors.push({
      ...structuredClone(connector),
      id: `clone-${suffix}-${connector.id}`,
      from: { ...connector.from, objectId: from },
      to: { ...connector.to, objectId: to },
    });
  }
  return { objectIds: ids.map(id => map.get(id)!), cloneOf: ids };
};

export const createWorkflowTab = (snapshot: IBoardSnapshot, input: ICreateWorkflowInput): ITabMeta => {
  const tabs = snapshot.doc.tabs ? structuredClone(snapshot.doc.tabs) : [];
  if (tabs.length >= 24) throw new Error("tab_limit_reached");
  const sourceIds = [...new Set(input.objectIds ?? [])].filter(id => snapshot.doc.objects[id] && snapshot.doc.objects[id]!.kind !== "section");
  const clone = input.clone ? cloneWorkflowObjects(snapshot, sourceIds) : { objectIds: sourceIds, cloneOf: undefined };
  const base = `tab-workflow-${createHash("sha256").update(`${input.title}:${Date.now()}`).digest("hex").slice(0, 8)}`;
  let id = base;
  let suffix = 2;
  while (tabs.some(tab => tab.id === id)) id = `${base}-${suffix++}`;
  const tab: ITabMeta = {
    id,
    title: input.title,
    objectIds: clone.objectIds,
    kind: input.kind ?? "workflow",
    aliases: input.aliases ?? [],
    description: input.description,
    tags: input.tags ?? [],
    createdBy: input.createdBy ?? "agent",
    parentTabIds: input.parentTabIds ?? [],
    cloneOf: clone.cloneOf,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  snapshot.doc.tabs = [...tabs, tab];
  return tab;
};

export const workflowContext = (snapshot: IBoardSnapshot, tabId: string | null) => tabContext(snapshot, tabId, snapshot.doc.tabs?.length ? reconcileTabs(snapshot).tabs : []);
