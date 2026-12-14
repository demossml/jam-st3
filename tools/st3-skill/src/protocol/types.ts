export type IBoardKind =
  | "sticky"
  | "rect"
  | "ellipse"
  | "diamond"
  | "text"
  | "image"
  | "section"
  | "widget";

export type IBoardSide = "n" | "e" | "s" | "w";
export type IBoardJoin = "straight" | "curve" | "elbow";
export type IBoardCap = "none" | "arrow" | "circle" | "diamond";

export type IIssueStatus =
  | "open"
  | "planned"
  | "fixing"
  | "resolved"
  | "dismissed";

export type IBoardIssue = {
  id: string;
  code: string;
  severity: "error" | "warning";
  title: string;
  detail: string;
  recommendation: string;
  status: IIssueStatus;
  updatedAt: number;
  target?: { projectId?: string; threadId?: string };
};

export type IBoardObject = {
  id: string;
  kind: IBoardKind;
  text: string;
  color: string;
  align?: "left" | "center" | "right";
  fontSize?: "xs" | "s" | "m" | "l" | "xl";
  autoWidth?: boolean;
  hidden?: boolean;
  outline?: "red" | "amber";
  issue?: IBoardIssue;
  provenance?: IProvenance;
  parentId?: string;
  expansion?: IExpansionRef;
  expansionChild?: { status: "draft" | "stable" | "changed" | "removed" | "error" };
  html?: string;
  widget?: {
    type: "table" | "mindmap" | "timeline" | "sequence" | "wireframe";
    version?: number;
    title?: string;
    data: Record<string, unknown>;
    ports?: Array<{ id: string; x: number; y: number; label?: string }>;
  };
};

export type IBoardConnector = {
  id: string;
  from: { objectId: string; side: IBoardSide; portId?: string };
  to: { objectId: string; side: IBoardSide; portId?: string };
  join?: IBoardJoin;
  waypoints?: Array<{ x: number; y: number }>;
  start?: IBoardCap;
  end?: IBoardCap;
  dash?: "solid" | "dashed";
  hidden?: boolean;
  color?: string;
  label?: string;
  provenance?: IProvenance;
};

export type IBoardGroup = {
  id?: string;
  objectIds: string[];
  [key: string]: unknown;
};

export type ITabMemory = {
  summary?: string;
  openQuestions?: string[];
  decisions?: string[];
  changedFiles?: string[];
  linkedTests?: string[];
  linkedRules?: string[];
  analysisRunIds?: string[];
  verified?: string[];
  unknowns?: string[];
  updatedAt?: number;
  sourceRev?: number;
};

export type IBoardTab = {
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
  memory?: ITabMemory;
};

export type IBoardSnapshot = {
  doc: {
    version: 1;
    title: string;
    objects: Record<string, IBoardObject>;
    connectors: IBoardConnector[];
    sizes: Record<string, { width: number; height: number }>;
    order: string[];
    groups?: IBoardGroup[];
    tabs?: IBoardTab[];
  };
  positions: Record<string, { x: number; y: number }>;
};

export type IProvenanceState =
  | "implemented"
  | "proposed"
  | "approved"
  | "implementing"
  | "rejected";

export type IProvenance = {
  state: IProvenanceState;
  proposalId?: string;
  title?: string;
  note?: string;
  source?: "user" | "agent";
  updatedAt?: number;
  codeRefs?: string[];
};

export type IExpansionRef = {
  id: string;
  parentId: string;
  level: 1 | 2 | 3;
  childIds: string[];
  connectorIds?: string[];
  sectionId?: string;
  codeHash: string;
  generatorVersion: number;
  mode?: "logical" | "code" | "data" | "custom";
  modeInput?: unknown;
  anchor?: { x: number; y: number };
  placeholderId?: string;
  status: "draft" | "fresh" | "stale" | "partial" | "error";
  collapsed: boolean;
  generatedAt: number;
};
