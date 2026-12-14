import { z } from "zod";

export * from "./colors";

export const zPoint = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

export const zSize = z.object({
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
});

export const zViewport = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  zoom: z.number().finite().positive(),
});

export const zObjectKind = z.enum([
  "sticky",
  "rect",
  "ellipse",
  "diamond",
  "text",
  "image",
  "section",
  "widget",
]);

export const zConnectorSide = z.enum(["n", "e", "s", "w"]);
export const zConnectorJoin = z.enum(["straight", "curve", "elbow"]);
export const zConnectorCap = z.enum(["none", "arrow", "circle", "diamond"]);
export const zTextAlign = z.enum(["left", "center", "right"]);
export const zFontSize = z.enum(["xs", "s", "m", "l", "xl"]);

export const zIssueStatus = z.enum([
  "open",
  "planned",
  "fixing",
  "resolved",
  "dismissed",
]);

export const zProvenanceState = z.enum([
  "implemented",
  "proposed",
  "approved",
  "implementing",
  "rejected",
]);

export const zProvenance = z.object({
  state: zProvenanceState,
  proposalId: z.string().max(160).optional(),
  title: z.string().max(300).optional(),
  note: z.string().max(4_000).optional(),
  source: z.enum(["user", "agent"]).optional(),
  updatedAt: z.number().optional(),
  codeRefs: z.array(z.string().max(500)).max(100).optional(),
});

export const zBoardIssue = z.object({
  id: z.string().min(1).max(160),
  code: z.string().min(1).max(40),
  severity: z.enum(["error", "warning"]),
  title: z.string().max(300),
  detail: z.string().max(8_000),
  recommendation: z.string().max(8_000),
  status: zIssueStatus,
  updatedAt: z.number(),
  target: z
    .object({
      projectId: z.string().max(120).optional(),
      threadId: z.string().max(120).optional(),
    })
    .optional(),
});

export const zExpansionRef = z.object({
  id: z.string().min(1).max(120),
  parentId: z.string().min(1).max(120),
  level: z.number().int().min(1).max(3),
  childIds: z.array(z.string().min(1).max(120)).max(64).default([]),
  connectorIds: z.array(z.string().min(1).max(120)).max(256).default([]),
  sectionId: z.string().max(120).optional(),
  codeHash: z.string().max(200).default(""),
  generatorVersion: z.number().int().nonnegative().default(1),
  mode: z.enum(["logical", "code", "data", "custom"]).default("logical"),
  modeInput: z.unknown().optional(),
  anchor: z.object({ x: z.number(), y: z.number() }).optional(),
  placeholderId: z.string().max(120).optional(),
  status: z.enum(["draft", "fresh", "stale", "partial", "error"]).default("fresh"),
  collapsed: z.boolean().default(false),
  generatedAt: z.number().default(0),
});
export type IExpansionRef = z.infer<typeof zExpansionRef>;


export const isSafeRichHtml = (html: string): boolean => {
  if (!html) return true;
  return !(
    /<\s*\/?\s*(script|iframe|object|embed|svg|math|style|form|input|textarea|button|video|audio|link|meta|base)\b/i.test(html) ||
    /\son[a-z0-9_-]+\s*=/i.test(html) ||
    /\sstyle\s*=/i.test(html) ||
    /(?:javascript|vbscript)\s*:/i.test(html) ||
    /data\s*:\s*(?:text\/html|image\/svg)/i.test(html) ||
    /srcdoc\s*=/i.test(html) ||
    /expression\s*\(/i.test(html)
  );
};

export const zWidgetType = z.enum([
  "table",
  "mindmap",
  "timeline",
  "sequence",
  "wireframe",
]);
export const zWidgetPort = z.object({
  id: z.string().min(1).max(80),
  x: z.number().finite(),
  y: z.number().finite(),
  label: z.string().max(120).optional(),
});
export const zBoardWidget = z.object({
  type: zWidgetType,
  version: z.number().int().positive().optional(),
  title: z.string().max(300).optional(),
  data: z.record(z.string(), z.unknown()),
  ports: z.array(zWidgetPort).max(40).optional(),
}).superRefine((widget, ctx) => {
  const data = widget.data;
  const recordList = (key: string) => {
    const value = data[key];
    if (value === undefined) return true;
    return Array.isArray(value) && value.every(item => item && typeof item === "object" && !Array.isArray(item));
  };
  const stringRecordList = (key: string) => {
    const value = data[key];
    if (value === undefined) return true;
    return Array.isArray(value) && value.every(item => item === null || typeof item === "object");
  };
  if (widget.type === "table" && (!recordList("columns") || !recordList("rows"))) {
    ctx.addIssue({ code: "custom", message: "Widget table columns/rows must be arrays of objects", path: ["data"] });
  }
  if (widget.type === "mindmap" && data.root !== undefined && (!data.root || typeof data.root !== "object" || Array.isArray(data.root))) {
    ctx.addIssue({ code: "custom", message: "Widget mindmap root must be an object", path: ["data"] });
  }
  if (widget.type === "timeline" && !recordList("items")) {
    ctx.addIssue({ code: "custom", message: "Widget timeline items must be an array of objects", path: ["data"] });
  }
  if (widget.type === "sequence" && (!recordList("participants") || !recordList("messages"))) {
    ctx.addIssue({ code: "custom", message: "Widget sequence participants/messages must be arrays of objects", path: ["data"] });
  }
  if (widget.type === "wireframe" && !recordList("elements")) {
    ctx.addIssue({ code: "custom", message: "Widget wireframe elements must be an array of objects", path: ["data"] });
  }
});
export type IBoardWidget = z.infer<typeof zBoardWidget>;

export const zBoardObject = z.object({
  id: z.string().min(1).max(120),
  kind: zObjectKind,
  text: z.string().max(200_000),
  html: z.string().max(8_000_000).refine(isSafeRichHtml, { message: "Unsafe HTML" }).optional(),
  autoWidth: z.boolean().optional(),
  color: z.string().min(1).max(80),
  textColor: z.string().max(80).optional(),
  align: zTextAlign.optional(),
  fontSize: zFontSize.optional(),
  locked: z.boolean().optional(),
  hidden: z.boolean().optional(),
  outline: z.enum(["red", "amber"]).optional(),
  issue: zBoardIssue.optional(),
  provenance: zProvenance.optional(),
 parentId: z.string().min(1).max(120).optional(),
 expansion: zExpansionRef.optional(),
});

export const zConnector = z.object({
  id: z.string().min(1).max(120),
  from: z.object({
    objectId: z.string().min(1).max(120),
    side: zConnectorSide,
    portId: z.string().max(120).optional(),
  }),
  to: z.object({
    objectId: z.string().min(1).max(120),
    side: zConnectorSide,
    portId: z.string().max(120).optional(),
  }),
  join: zConnectorJoin.optional(),
  dash: z.enum(["solid", "dashed"]).optional(),
  hidden: z.boolean().optional(),
  color: z.string().max(80).optional(),
  start: zConnectorCap.optional(),
  end: zConnectorCap.optional(),
  waypoints: z.array(zPoint).max(500).optional(),
  label: z.string().max(500).optional(),
  labelAt: z.number().min(0).max(1).optional(),
  provenance: zProvenance.optional(),
});

export const zBoardGroup = z.object({
  id: z.string().min(1).max(120),
  objectIds: z.array(z.string().min(1).max(120)).max(5_000),
});

export const zTabMemory = z.object({
  summary: z.string().max(4_000).optional(),
  openQuestions: z.array(z.string().max(500)).max(50).optional(),
  decisions: z.array(z.string().max(120)).max(100).optional(),
  changedFiles: z.array(z.string().max(500)).max(200).optional(),
  linkedTests: z.array(z.string().max(500)).max(200).optional(),
  linkedRules: z.array(z.string().max(120)).max(200).optional(),
  analysisRunIds: z.array(z.string().max(120)).max(100).optional(),
  verified: z.array(z.string().max(500)).max(100).optional(),
  unknowns: z.array(z.string().max(500)).max(100).optional(),
  updatedAt: z.number().optional(),
  sourceRev: z.number().optional(),
});
export type ITabMemory = z.infer<typeof zTabMemory>;

export const zBoardTab = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(200),
  objectIds: z.array(z.string().min(1).max(120)).max(5_000),
  kind: z.enum(["domain", "workflow", "diagram"]).optional(),
  aliases: z.array(z.string().max(200)).max(50).optional(),
  description: z.string().max(2_000).optional(),
  tags: z.array(z.string().max(100)).max(50).optional(),
  createdBy: z.enum(["user", "agent", "auto-split"]).optional(),
  parentTabIds: z.array(z.string()).max(24).optional(),
  cloneOf: z.array(z.string()).max(5_000).optional(),
  createdAt: z.number().optional(),
  updatedAt: z.number().optional(),
  memory: zTabMemory.optional(),
});
export type IBoardTab = z.infer<typeof zBoardTab>;

export const zBoardDoc = z
  .object({
    version: z.literal(1),
    title: z.string().min(1).max(200),
    objects: z.record(z.string(), zBoardObject),
    connectors: z.array(zConnector).max(2_000),
    sizes: z.record(z.string(), zSize),
    order: z.array(z.string().min(1).max(120)).max(5_000),
    groups: z.array(zBoardGroup).max(1_000).optional(),
    tabs: z.array(zBoardTab).max(24).optional(),
  })
  .superRefine((doc, ctx) => {
    const ids = new Set(doc.order);
    if (ids.size !== doc.order.length) {
      ctx.addIssue({
        code: "custom",
        message: "Object order contains duplicates",
        path: ["order"],
      });
    }
    for (const id of doc.order) {
      if (!doc.objects[id] || !doc.sizes[id]) {
        ctx.addIssue({
          code: "custom",
          message: `Missing object or size for ${id}`,
          path: ["order"],
        });
      }
    }
    for (const connector of doc.connectors) {
      if (
        !doc.objects[connector.from.objectId] ||
        !doc.objects[connector.to.objectId]
      ) {
        ctx.addIssue({
          code: "custom",
          message: `Connector ${connector.id} references a missing object`,
          path: ["connectors"],
        });
      }
    }
  });

export const zBoardSnapshot = z.object({
  doc: zBoardDoc,
  positions: z.record(z.string(), zPoint),
});

export const zCreateDoc = z.object({
  title: z.string().trim().min(1).max(200).optional(),
});

export const zRenameDoc = z.object({
  title: z.string().trim().min(1).max(200),
});

export const zShareSettings = z.object({
  shareRole: z.enum(["private", "viewer", "editor"]),
});

export const zDocSummary = z.object({
  id: z.string(),
  title: z.string(),
  role: z.enum(["owner", "editor", "viewer"]),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  thumbnailRev: z.number().int().optional(),
  thumbnailUpdatedAt: z.number().int().optional(),
});

export const zNodeUpsertOp = z.object({
  type: z.literal("node.upsert"),
  id: z.string().min(1).max(120),
  object: zBoardObject,
  size: zSize,
  position: zPoint,
  rev: z.number().int().nonnegative(),
});

export const zNodeDeleteOp = z.object({
  type: z.literal("node.delete"),
  id: z.string().min(1).max(120),
  rev: z.number().int().nonnegative(),
});

export const zConnectorUpsertOp = z.object({
  type: z.literal("connector.upsert"),
  id: z.string().min(1).max(120),
  connector: zConnector,
  rev: z.number().int().nonnegative(),
});

export const zConnectorDeleteOp = z.object({
  type: z.literal("connector.delete"),
  id: z.string().min(1).max(120),
  rev: z.number().int().nonnegative(),
});

export const zOrderOp = z.object({
  type: z.literal("order.set"),
  order: z.array(z.string().min(1).max(120)).max(5_000),
});

export const zTitleOp = z.object({
  type: z.literal("title.set"),
  title: z.string().trim().min(1).max(200),
});

export const zDocOp = z.discriminatedUnion("type", [
  zNodeUpsertOp,
  zNodeDeleteOp,
  zConnectorUpsertOp,
  zConnectorDeleteOp,
  zOrderOp,
  zTitleOp,
]);

export const zClientMessage = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("hello"),
    docId: z.string().min(1),
    clientId: z.string().min(1).max(120),
    lastSeq: z.number().int().nonnegative().optional(),
  }),
  z.object({
    t: z.literal("op"),
    opId: z.string().min(1).max(120),
    baseSeq: z.number().int().nonnegative(),
    op: zDocOp,
  }),
  z.object({
    t: z.literal("presence"),
    cursor: zPoint.optional(),
    editing: z.string().max(120).nullable().optional(),
    selection: z.array(z.string()).max(5_000).optional(),
  }),
  z.object({ t: z.literal("ping") }),
]);

export const zPresenceUser = z.object({
  clientId: z.string(),
  userId: z.string().optional(),
  name: z.string(),
  color: z.string().optional(),
  picture: z.string().optional(),
  cursor: zPoint.optional(),
  selection: z.array(z.string()).optional(),
});

export const zCursorMessage = z.object({
  t: z.literal("cursor"),
  clientId: z.string(),
  name: z.string(),
  color: z.string().optional(),
  cursor: zPoint,
  editing: z.string().max(120).nullable().optional(),
});

export const zServerMessage = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("welcome"),
    rev: z.number().int().nonnegative(),
    snapshot: zBoardSnapshot.nullable(),
  }),
  z.object({
    t: z.literal("op"),
    seq: z.number().int().nonnegative(),
    clientId: z.string(),
    op: zDocOp,
  }),
  z.object({
    t: z.literal("ack"),
    opId: z.string(),
    seq: z.number().int().nonnegative(),
  }),
  z.object({
    t: z.literal("presence"),
    users: z.array(zPresenceUser),
  }),
  zCursorMessage,
  z.object({
    t: z.literal("error"),
    code: z.string(),
    message: z.string(),
  }),
  z.object({ t: z.literal("pong") }),
]);

export type IPoint = z.infer<typeof zPoint>;
export type ISize = z.infer<typeof zSize>;
export type IViewport = z.infer<typeof zViewport>;
export type IBoardDoc = z.infer<typeof zBoardDoc>;
export type IBoardSnapshot = z.infer<typeof zBoardSnapshot>;
export type IDocOp = z.infer<typeof zDocOp>;
export type IClientMessage = z.infer<typeof zClientMessage>;
export type IServerMessage = z.infer<typeof zServerMessage>;
export type IPresenceUser = z.infer<typeof zPresenceUser>;
export type ICursorMessage = z.infer<typeof zCursorMessage>;
export type IDocSummary = z.infer<typeof zDocSummary>;

export const zAgentAction = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("add_sticky"),
    id: z.string().min(1).max(120).optional(),
    text: z.string().max(4_000),
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().positive().max(4_000).optional(),
    height: z.number().finite().positive().max(4_000).optional(),
  }),
  z.object({
    type: z.literal("add_shape"),
    id: z.string().min(1).max(120).optional(),
    kind: z.enum(["rect", "ellipse", "diamond"]),
    text: z.string().max(4_000).optional(),
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().positive().max(4_000).optional(),
    height: z.number().finite().positive().max(4_000).optional(),
  }),
  z.object({
    type: z.literal("update_text"),
    objectId: z.string().min(1).max(120),
    text: z.string().max(4_000),
  }),
  z.object({
    type: z.literal("move_object"),
    objectId: z.string().min(1).max(120),
    x: z.number().finite(),
    y: z.number().finite(),
  }),
  z.object({
    type: z.literal("delete_object"),
    objectId: z.string().min(1).max(120),
  }),
  z.object({
    type: z.literal("add_text"),
    id: z.string().min(1).max(120).optional(),
    text: z.string().max(4_000),
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().positive().max(4_000).optional(),
    height: z.number().finite().positive().max(4_000).optional(),
  }),
  z.object({
    type: z.literal("add_image"),
    id: z.string().min(1).max(120).optional(),
    src: z.string().min(1).max(2_000),
    alt: z.string().max(300).optional(),
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().positive().max(4_000).optional(),
    height: z.number().finite().positive().max(4_000).optional(),
    icon: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("add_code_block"),
    id: z.string().min(1).max(120).optional(),
    code: z.string().max(20_000),
    language: z.string().max(40).optional(),
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().positive().max(4_000).optional(),
    height: z.number().finite().positive().max(4_000).optional(),
  }),
  z.object({
    type: z.literal("resize_object"),
    objectId: z.string().min(1).max(120),
    width: z.number().finite().positive().max(4_000),
    height: z.number().finite().positive().max(4_000),
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
  }),
  z.object({
    type: z.literal("set_style"),
    objectIds: z.array(z.string().min(1).max(120)).min(1).max(24),
    color: z.string().max(80).optional(),
    align: z.enum(["left", "center", "right"]).optional(),
    fontSize: z.enum(["xs", "s", "m", "l", "xl"]).optional(),
  }),
  z.object({
    type: z.literal("duplicate_object"),
    objectId: z.string().min(1).max(120),
    offsetX: z.number().finite().optional(),
    offsetY: z.number().finite().optional(),
  }),
  z.object({
    type: z.literal("group_objects"),
    objectIds: z.array(z.string().min(1).max(120)).min(2).max(24),
  }),
  z.object({
    type: z.literal("ungroup_objects"),
    objectIds: z.array(z.string().min(1).max(120)).min(1).max(24),
  }),
  z.object({
    type: z.literal("reorder_object"),
    objectId: z.string().min(1).max(120),
    direction: z.enum(["forward", "front", "backward", "back"]),
  }),
  z.object({
    type: z.literal("set_title"),
    title: z.string().trim().min(1).max(200),
  }),
  z.object({
    type: z.literal("update_connector"),
    connectorId: z.string().min(1).max(120),
    label: z.string().max(500).optional(),
    join: z.enum(["straight", "curve", "elbow"]).optional(),
    start: z.enum(["none", "arrow", "circle", "diamond"]).optional(),
    end: z.enum(["none", "arrow", "circle", "diamond"]).optional(),
  }),
  z.object({
    type: z.literal("delete_connector"),
    connectorId: z.string().min(1).max(120),
  }),
  z.object({
    type: z.literal("add_comment"),
    x: z.number().finite(),
    y: z.number().finite(),
    body: z.string().trim().min(1).max(2_000),
    objectId: z.string().min(1).max(120).optional(),
    offsetX: z.number().finite().optional(),
    offsetY: z.number().finite().optional(),
  }),
  z.object({
    type: z.literal("add_connector"),
    fromId: z.string().min(1).max(120),
    toId: z.string().min(1).max(120),
    fromSide: z.enum(["n", "e", "s", "w"]).optional(),
    toSide: z.enum(["n", "e", "s", "w"]).optional(),
    label: z.string().max(500).optional(),
    join: z.enum(["straight", "curve", "elbow"]).optional(),
    start: z.enum(["none", "arrow", "circle", "diamond"]).optional(),
    end: z.enum(["none", "arrow", "circle", "diamond"]).optional(),
  }),
]);

export const zAgentActions = z.array(zAgentAction).max(24);
export type IAgentAction = z.infer<typeof zAgentAction>;

export type IBoardIssue = z.infer<typeof zBoardIssue>;

export type IProvenance = z.infer<typeof zProvenance>;
export type IProvenanceState = z.infer<typeof zProvenanceState>;
