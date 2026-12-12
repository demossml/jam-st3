import type { DatabaseSync } from "node:sqlite";
import type { IBoardSnapshot } from "@uikit/protocol";
import { encodeBoardWire } from "@uikit/protocol/board-wire";
import type { IBoardClient } from "../board/client";
import {
  CAPS,
  JOINTS,
  SHAPE_KINDS,
  SIDES,
  buildScene,
  parseDrawRequest,
  type IScene,
} from "../board/draw";
import {
  alignPositions,
  applyDiagram,
  applyDiagramPatch,
  arrangePositions,
  buildDiagram,
  edgeConnector,
  type IAlignAxis,
  type IAlignMode,
  type IDiagramEdge,
  type IDiagramInput,
  type IDiagramLayout,
  type IDiagramNode,
} from "../board/diagram";
import {
  assertClear,
  sceneBounds,
  shiftScene,
  snapshotBoxes,
} from "../board/collisions";
import { DIAGRAM_GAP } from "../board/geometry";
import { validateAndMark } from "../board/marks";
import { findFreeOrigin } from "../board/pack";
import { clearMarks } from "../db";
import { parsePlan, withStatus, type PlanStatus } from "../board/plan";
import { validateDiagram, type IValidationIssue } from "../board/validate";
import {
  applyConnector,
  applyPatch,
  applyScene,
  clearTargets,
  emptySnapshot,
  removeObjects,
  type IObjectPatch,
} from "../board/snapshot";

export type IToolContext = {
  board: IBoardClient;
  allowWrite: boolean;
  db?: DatabaseSync;
  noteWrite?: (docId: string, rev: number) => void;
  beginWrite?: (docId: string) => void;
};

export type IToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

const str = (args: Record<string, unknown>, key: string) => {
  const value = args[key];
  if (typeof value !== "string" || !value) {
    throw new Error(`${key} must be a non-empty string`);
  }
  return value;
};

const docIdOf = (args: Record<string, unknown>) => str(args, "docId");

const scopeFor = (snapshot: IBoardSnapshot, diagramId?: string) => {
  if (!diagramId) return undefined;
  const prefix = `${diagramId}/`;
  return snapshot.doc.order.some(id => id.startsWith(prefix))
    ? diagramId
    : undefined;
};

const placeScene = (snapshot: IBoardSnapshot, scene: IScene): IScene => {
  const bounds = sceneBounds(scene);
  if (bounds.width === 0 && bounds.height === 0) return scene;
  const ids = new Set(scene.objects.map(object => object.id));
  const occupied = snapshotBoxes(snapshot)
    .filter(box => !ids.has(box.id))
    .map(box => box.rect);
  const origin = findFreeOrigin(
    occupied,
    { width: bounds.width, height: bounds.height },
    DIAGRAM_GAP,
  );
  return shiftScene(scene, origin.x - bounds.x, origin.y - bounds.y);
};

const movedIds = (scene: IScene) =>
  new Set(scene.objects.map(object => object.id));

const validateWrite = (
  context: IToolContext,
  docId: string,
  snapshot: IBoardSnapshot,
  options: { diagramId?: string; validate?: boolean },
) => {
  if (!context.db || options.validate === false) {
    return { snapshot, issues: [] as IValidationIssue[] };
  }
  return validateAndMark(context.db, docId, snapshot, {
    diagramId: options.diagramId,
  });
};

const optionalString = (value: unknown, field: string) => {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`${field} must be a string`);
  return value;
};

const optionalNumber = (value: unknown, field: string) => {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${field} must be a number`);
  }
  return value;
};

const parseOp = (value: unknown, index: number): IObjectPatch => {
  if (!value || typeof value !== "object") {
    throw new Error(`ops[${index}] must be an object`);
  }
  const record = value as Record<string, unknown>;
  const id = optionalString(record.id, `ops[${index}].id`);
  if (!id) throw new Error(`ops[${index}].id is required`);
  return {
    id,
    text: optionalString(record.text, `ops[${index}].text`),
    kind: optionalString(record.kind, `ops[${index}].kind`),
    color: optionalString(record.color, `ops[${index}].color`),
    x: optionalNumber(record.x, `ops[${index}].x`),
    y: optionalNumber(record.y, `ops[${index}].y`),
    width: optionalNumber(record.width, `ops[${index}].width`),
    height: optionalNumber(record.height, `ops[${index}].height`),
  };
};

const parseOps = (value: unknown): IObjectPatch[] => {
  if (!Array.isArray(value) || value.length === 0 || value.length > 24) {
    throw new Error("ops must contain 1..24 items");
  }
  return value.map(parseOp);
};

const SCHEMAS: IToolDefinition[] = [
  {
    name: "board_guide",
    description:
      "How to work with a Jam board: plans live in a section titled [T3], steps carry [status] text, RUN <nonce> executes, board_draw draws primitives and arrows in one call.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "board_plan_read",
    description:
      "Read the [T3] plan of a board: steps, statuses, edges, RUN nonce, conflicts.",
    inputSchema: {
      type: "object",
      properties: { docId: { type: "string" } },
      required: ["docId"],
      additionalProperties: false,
    },
  },
  {
    name: "board_outline",
    description: "Read the compact board wire outline for a document.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 80 },
      },
      required: ["docId"],
      additionalProperties: false,
    },
  },
  {
    name: "board_draw",
    description:
      "Draw primitives and arrows in one atomic write: notes, rects, ellipses, diamonds, text and real connectors (end cap arrow). Sizes come from s/m/l presets, colors are palette ids, layout is row|column|grid, arrows pick sides automatically.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" },
        runNonce: { type: "string" },
        origin: {
          oneOf: [
            { type: "string", enum: ["auto"] },
            {
              type: "object",
              properties: {
                x: { type: "number" },
                y: { type: "number" },
              },
              required: ["x", "y"],
              additionalProperties: false,
            },
          ],
        },
        layout: { type: "string", enum: ["row", "column", "grid", "none"] },
        gap: { type: "number", minimum: 0, maximum: 400 },
        shapes: {
          type: "array",
          minItems: 1,
          maxItems: 32,
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              kind: {
                type: "string",
                enum: [
                  ...SHAPE_KINDS,
                  "arrow",
                  "note",
                  "box",
                  "rectangle",
                  "circle",
                  "oval",
                  "sticker",
                  "label",
                ],
              },
              text: { type: "string" },
              color: {
                type: "string",
                description:
                  "Palette id: sticker-* for notes, shape-* for shapes, ink ids for text",
              },
              size: {
                oneOf: [
                  { type: "string", enum: ["s", "m", "l"] },
                  {
                    type: "object",
                    properties: {
                      width: { type: "number", minimum: 8, maximum: 2000 },
                      height: { type: "number", minimum: 8, maximum: 2000 },
                    },
                    required: ["width", "height"],
                    additionalProperties: false,
                  },
                ],
              },
              x: { type: "number" },
              y: { type: "number" },
              width: { type: "number", minimum: 8, maximum: 2000 },
              height: { type: "number", minimum: 8, maximum: 2000 },
              align: { type: "string", enum: ["left", "center", "right"] },
              fontSize: { type: "string", enum: ["xs", "s", "m", "l", "xl"] },
              from: { oneOf: [{ type: "string" }, { type: "integer" }] },
              to: { oneOf: [{ type: "string" }, { type: "integer" }] },
              fromSide: { type: "string", enum: SIDES },
              toSide: { type: "string", enum: SIDES },
              join: { type: "string", enum: JOINTS },
              cap: { type: "string", enum: CAPS },
              label: { type: "string" },
              dashed: { type: "boolean" },
            },
            required: ["kind"],
            additionalProperties: false,
          },
        },
      },
      required: ["docId", "runNonce", "shapes"],
      additionalProperties: false,
    },
  },
  {
    name: "board_diagram",
    description:
      "Draw a block diagram in one atomic write from meaning only: nodes carry a semantic kind (process, decision, terminator, data, document, system, note, auto) and text, edges carry from/to and an optional label. The tool chooses shapes, sizes (from text length), ranks, coordinates and connectors. Never pass coordinates, widths or heights.",
    inputSchema: {
      type: "object",
      properties: {
        validate: { type: "boolean" },
        docId: { type: "string" },
        runNonce: { type: "string" },
        diagram: {
          type: "object",
          properties: {
            id: { type: "string" },
            title: { type: "string" },
            direction: { type: "string", enum: ["TB", "LR"] },
            layout: { type: "string", enum: ["flow", "column", "row"] },
            mode: { type: "string", enum: ["update", "replace"] },
            nodes: {
              type: "array",
              minItems: 1,
              maxItems: 32,
              items: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  kind: {
                    type: "string",
                    enum: [
                      "process",
                      "decision",
                      "terminator",
                      "data",
                      "document",
                      "system",
                      "note",
                      "auto",
                    ],
                  },
                  text: { type: "string" },
                },
                required: ["text"],
                additionalProperties: false,
              },
            },
            edges: {
              type: "array",
              maxItems: 64,
              items: {
                type: "object",
                properties: {
                  from: { type: "string" },
                  to: { type: "string" },
                  label: { type: "string" },
                  kind: { type: "string", enum: ["forward", "back"] },
                },
                required: ["from", "to"],
                additionalProperties: false,
              },
            },
          },
          required: ["nodes"],
          additionalProperties: false,
        },
      },
      required: ["docId", "runNonce", "diagram"],
      additionalProperties: false,
    },
  },
  {
    name: "board_connect",
    description:
      "Add or update arrows between existing board objects. Touches connectors only: objects keep ids, text, colors and positions. Stable edge id is derived from from->to unless id is given.",
    inputSchema: {
      type: "object",
      properties: {
        validate: { type: "boolean" },
        docId: { type: "string" },
        runNonce: { type: "string" },
        diagramId: { type: "string" },
        edges: {
          type: "array",
          minItems: 1,
          maxItems: 64,
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              from: { type: "string" },
              to: { type: "string" },
              label: { type: "string" },
              kind: { type: "string", enum: ["forward", "back"] },
            },
            required: ["from", "to"],
            additionalProperties: false,
          },
        },
      },
      required: ["docId", "runNonce", "edges"],
      additionalProperties: false,
    },
  },
  {
    name: "board_align",
    description:
      "Align existing objects without recreating them: moves positions only. axis x|y, mode center|start|end; ids or diagramId select what to align.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" },
        diagramId: { type: "string" },
        ids: { type: "array", items: { type: "string" }, maxItems: 200 },
        axis: { type: "string", enum: ["x", "y"] },
        mode: { type: "string", enum: ["center", "start", "end"] },
      },
      required: ["docId", "axis", "mode"],
      additionalProperties: false,
    },
  },
  {
    name: "board_patch_parts",
    description:
      "Change fields of existing objects in place: text, color, kind, width, height. Never changes positions and never deletes.",
    inputSchema: {
      type: "object",
      properties: {
        validate: { type: "boolean" },
        docId: { type: "string" },
        parts: {
          type: "array",
          minItems: 1,
          maxItems: 64,
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              text: { type: "string" },
              color: { type: "string" },
              kind: { type: "string" },
              width: { type: "number" },
              height: { type: "number" },
            },
            required: ["id"],
            additionalProperties: false,
          },
        },
      },
      required: ["docId", "parts"],
      additionalProperties: false,
    },
  },
  {
    name: "board_delete_parts",
    description:
      "Delete specific objects by id. Requires explicit ids: nothing is deleted implicitly.",
    inputSchema: {
      type: "object",
      properties: {
        validate: { type: "boolean" },
        docId: { type: "string" },
        runNonce: { type: "string" },
        ids: {
          type: "array",
          minItems: 1,
          maxItems: 200,
          items: { type: "string" },
        },
      },
      required: ["docId", "runNonce", "ids"],
      additionalProperties: false,
    },
  },
  {
    name: "board_layout",
    description:
      "Explicitly relayout existing objects of a diagram (flow, column, row). Moves positions only; ids, text and colors stay.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" },
        diagramId: { type: "string" },
        layout: { type: "string", enum: ["flow", "column", "row"] },
        direction: { type: "string", enum: ["TB", "LR"] },
      },
      required: ["docId", "diagramId", "layout"],
      additionalProperties: false,
    },
  },
  {
    name: "board_validate",
    description:
      "Read-only structural check: start/end, decision branches, dead ends, reachability, cycles. Returns codes and affected ids.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" },
        diagramId: { type: "string" },
      },
      required: ["docId"],
      additionalProperties: false,
    },
  },
  {
    name: "board_blocks_apply",
    description:
      "Create or update board objects, keeping geometry and fields that the op omits. Requires runNonce from a RUN command.",
    inputSchema: {
      type: "object",
      properties: {
        validate: { type: "boolean" },
        docId: { type: "string" },
        runNonce: { type: "string" },
        ops: {
          type: "array",
          maxItems: 24,
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              text: { type: "string" },
              kind: { type: "string", enum: SHAPE_KINDS },
              color: { type: "string" },
              x: { type: "number" },
              y: { type: "number" },
              width: { type: "number" },
              height: { type: "number" },
            },
            required: ["id"],
          },
        },
      },
      required: ["docId", "runNonce", "ops"],
      additionalProperties: false,
    },
  },
  {
    name: "board_clear",
    description:
      "Delete board objects and their connectors: scope all removes everything, scope section removes only what sits inside the [T3] section.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" },
        runNonce: { type: "string" },
        scope: { type: "string", enum: ["all", "section"] },
        keep: { type: "array", items: { type: "string" }, maxItems: 200 },
      },
      required: ["docId", "runNonce"],
      additionalProperties: false,
    },
  },
  {
    name: "board_set_status",
    description: "Set the status of one plan step, keeping its label.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" },
        stepId: { type: "string" },
        status: {
          type: "string",
          enum: [
            "todo",
            "planned",
            "running",
            "done",
            "blocked",
            "conflict",
            "orphaned",
          ],
        },
      },
      required: ["docId", "stepId", "status"],
      additionalProperties: false,
    },
  },
];

export const toolDefinitions = () => SCHEMAS;

type IHandler = (
  context: IToolContext,
  args: Record<string, unknown>,
) => Promise<unknown>;

const guide = async () => ({
  section: "[T3] plan",
  statuses: [
    "todo",
    "planned",
    "running",
    "done",
    "blocked",
    "conflict",
    "orphaned",
  ],
  run: "RUN <nonce> starts a run; only then write blocks",
  diagram:
    "board_diagram draws a block diagram from meaning: semantic kinds + edges, no coordinates",
  primitives: {
    draw: "board_draw: notes, rects, ellipses, diamonds, text and real arrows in one call",
    kinds: SHAPE_KINDS,
    aliases: { note: "sticky", box: "rect", circle: "ellipse", label: "text" },
    sizes: "s|m|l presets or {width,height}; snapped to 8px",
    colors:
      "palette ids only: sticker-* for notes, shape-* for shapes, ink ids for text",
    layout: "row|column|grid with gap; arrow sides are picked automatically",
    clear: "board_clear scope all|section removes objects and their connectors",
  },
});

const planRead: IHandler = async (context, args) => {
  const current = await context.board.read(docIdOf(args));
  const plan = parsePlan(current.snapshot, current.rev);
  return {
    sectionId: plan.sectionId,
    run: plan.run,
    steps: plan.steps,
    edges: plan.edges,
  };
};

const outline: IHandler = async (context, args) => {
  const read = await context.board.read(docIdOf(args));
  const limit = Number(args.limit ?? 40);
  return encodeBoardWire(read.snapshot ?? emptySnapshot(), {
    rev: read.rev,
    limit,
  });
};

const assertNoGeometry = (raw: Record<string, unknown>, index: number) => {
  const geometry = ["x", "y", "width", "height", "position", "size"].find(
    key => key in raw,
  );
  if (!geometry) return;
  throw new Error(
    `diagram.nodes[${index}].${geometry} is not allowed; the diagram decides geometry`,
  );
};

const parseDiagramNode = (value: unknown, index: number): IDiagramNode => {
  if (!value || typeof value !== "object") {
    throw new Error(`diagram.nodes[${index}] must be an object`);
  }
  const raw = value as Record<string, unknown>;
  assertNoGeometry(raw, index);
  if (typeof raw.text !== "string" || !raw.text.trim()) {
    throw new Error(`diagram.nodes[${index}].text is required`);
  }
  return {
    id: raw.id === undefined ? undefined : String(raw.id),
    kind: raw.kind === undefined ? undefined : String(raw.kind),
    text: raw.text,
  };
};

const parseDiagramEdge = (value: unknown, index: number): IDiagramEdge => {
  if (!value || typeof value !== "object") {
    throw new Error(`diagram.edges[${index}] must be an object`);
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.from !== "string" || typeof raw.to !== "string") {
    throw new Error(`diagram.edges[${index}] needs string from and to`);
  }
  return {
    from: raw.from,
    to: raw.to,
    label: typeof raw.label === "string" ? raw.label : undefined,
    kind: raw.kind === "back" ? "back" : "forward",
  };
};

const parseDirection = (value: unknown): IDiagramInput["direction"] => {
  if (value === undefined) return undefined;
  if (value === "TB" || value === "LR") return value;
  throw new Error("diagram.direction must be TB or LR");
};

const parseLayout = (value: unknown): IDiagramInput["layout"] => {
  if (value === undefined) return undefined;
  if (value === "flow" || value === "column" || value === "row") return value;
  throw new Error("diagram.layout must be flow, column or row");
};

const parseMode = (value: unknown): IDiagramInput["mode"] => {
  if (value === undefined) return undefined;
  if (value === "update" || value === "replace") return value;
  throw new Error("diagram.mode must be update or replace");
};

const parseDiagramInput = (args: Record<string, unknown>): IDiagramInput => {
  const raw = args.diagram;
  if (!raw || typeof raw !== "object") {
    throw new Error("diagram must be an object");
  }
  const record = raw as Record<string, unknown>;
  const nodes = record.nodes;
  if (!Array.isArray(nodes) || nodes.length === 0) {
    throw new Error("diagram.nodes must contain at least one node");
  }
  if (record.edges !== undefined && !Array.isArray(record.edges)) {
    throw new Error("diagram.edges must be an array");
  }
  const edges = Array.isArray(record.edges) ? record.edges : [];
  return {
    id: optionalString(record.id, "diagram.id"),
    title: optionalString(record.title, "diagram.title"),
    direction: parseDirection(record.direction),
    layout: parseLayout(record.layout),
    mode: parseMode(record.mode),
    prune: record.prune === true,
    nodes: nodes.map(parseDiagramNode),
    edges: edges.map(parseDiagramEdge),
  };
};

const diagramTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  str(args, "runNonce");
  const docId = docIdOf(args);
  const input = parseDiagramInput(args);
  const mode = input.mode ?? "update";
  const current = await context.board.read(docId);
  const snapshot = current.snapshot ?? emptySnapshot();
  const built = buildDiagram(input, { x: 0, y: 0 });
  const scene = placeScene(snapshot, built.scene);
  const prefix = `${built.diagramId}/`;
  const exists = snapshot.doc.order.some(id => id.startsWith(prefix));
  context.beginWrite?.(docId);
  let issues: IValidationIssue[] = [];
  const result = await context.board.write(docId, base => {
    const source = base ?? snapshot;
    const next =
      mode === "replace"
        ? applyDiagram(source, built.diagramId, scene, "replace")
        : !exists
          ? applyScene(source, scene)
          : applyDiagramPatch(
              source,
              built.diagramId,
              scene,
              input.prune === true,
            );
    assertClear(next, movedIds(scene), "board_diagram");
    const checked = validateWrite(context, docId, next, {
      diagramId: built.diagramId,
      validate: args.validate !== false,
    });
    issues = checked.issues;
    return checked.snapshot;
  });
  context.noteWrite?.(docId, result.rev);
  return {
    rev: result.rev,
    diagramId: built.diagramId,
    nodes: built.scene.objects.map(object => object.id),
    edges: built.scene.connectors.map(connector => connector.id),
    resolved: built.resolved,
    bounds: built.bounds,
    pruned: input.prune === true,
    validation: issues,
  };
};

const parseStringArray = (value: unknown, field: string, max: number) => {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${field} must contain at least one id`);
  }
  if (value.length > max)
    throw new Error(`${field} must contain at most ${max} ids`);
  return value.map((item, index) => {
    if (typeof item !== "string" || !item) {
      throw new Error(`${field}[${index}] must be a string`);
    }
    return item;
  });
};

const parseEdges = (value: unknown): IDiagramEdge[] => {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("edges must contain at least one item");
  }
  return value.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new Error(`edges[${index}] must be an object`);
    }
    const raw = item as Record<string, unknown>;
    if (typeof raw.from !== "string" || typeof raw.to !== "string") {
      throw new Error(`edges[${index}] needs from and to`);
    }
    return {
      id: typeof raw.id === "string" ? raw.id : undefined,
      from: raw.from,
      to: raw.to,
      label: typeof raw.label === "string" ? raw.label : undefined,
      kind: raw.kind === "back" ? "back" : "forward",
    };
  });
};

const idsForDiagram = (snapshot: IBoardSnapshot, diagramId: string) => {
  const prefix = `${diagramId}/`;
  return snapshot.doc.order.filter(id => id.startsWith(prefix));
};

const connectTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  str(args, "runNonce");
  const docId = docIdOf(args);
  const edges = parseEdges(args.edges);
  const diagramId = optionalString(args.diagramId, "diagramId") ?? "edge";
  context.beginWrite?.(docId);
  let issues: IValidationIssue[] = [];
  const result = await context.board.write(docId, current => {
    const base = current ?? emptySnapshot();
    const next = edges.reduce(
      (snapshot, edge) =>
        applyConnector(snapshot, edgeConnector(snapshot, edge, diagramId)),
      base,
    );
    const checked = validateWrite(context, docId, next, {
      diagramId: scopeFor(base, diagramId),
      validate: args.validate !== false,
    });
    issues = checked.issues;
    return checked.snapshot;
  });
  context.noteWrite?.(docId, result.rev);
  return { rev: result.rev, edges: edges.length, validation: issues };
};

const alignTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const axis = args.axis === "y" ? ("y" as IAlignAxis) : ("x" as IAlignAxis);
  const mode = (
    args.mode === "start" || args.mode === "end" ? args.mode : "center"
  ) as IAlignMode;
  const ids = Array.isArray(args.ids)
    ? parseStringArray(args.ids, "ids", 200)
    : undefined;
  const diagramId = optionalString(args.diagramId, "diagramId");
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, current => {
    const base = current ?? emptySnapshot();
    const targets =
      ids ?? (diagramId ? idsForDiagram(base, diagramId) : base.doc.order);
    const positions = alignPositions(base, targets, axis, mode);
    const next = {
      ...base,
      positions: { ...base.positions, ...positions },
    };
    assertClear(next, new Set(targets), "board_align");
    return next;
  });
  context.noteWrite?.(docId, result.rev);
  return { rev: result.rev, aligned: true };
};

const patchPartsTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const parts = args.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new Error("parts must contain at least one item");
  }
  context.beginWrite?.(docId);
  let issues: IValidationIssue[] = [];
  const result = await context.board.write(docId, current => {
    let next = current ?? emptySnapshot();
    for (const item of parts as Array<Record<string, unknown>>) {
      if (typeof item.id !== "string" || !item.id) {
        throw new Error("parts[].id is required");
      }
      next = applyPatch(next, {
        id: item.id,
        text: optionalString(item.text, "text"),
        color: optionalString(item.color, "color"),
        kind: optionalString(item.kind, "kind"),
        width: typeof item.width === "number" ? item.width : undefined,
        height: typeof item.height === "number" ? item.height : undefined,
      });
    }
    assertClear(
      next,
      new Set((parts as Array<{ id: string }>).map(part => part.id)),
      "board_patch_parts",
    );
    assertClear(
      next,
      new Set((parts as Array<{ id: string }>).map(part => part.id)),
      "board_patch_parts",
    );
    const checked = validateWrite(context, docId, next, {
      diagramId: optionalString(args.diagramId, "diagramId"),
      validate: args.validate !== false,
    });
    issues = checked.issues;
    return checked.snapshot;
  });
  context.noteWrite?.(docId, result.rev);
  return { rev: result.rev, patched: parts.length, validation: issues };
};

const deletePartsTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  str(args, "runNonce");
  const docId = docIdOf(args);
  const ids = parseStringArray(args.ids, "ids", 200);
  context.beginWrite?.(docId);
  let issues: IValidationIssue[] = [];
  const result = await context.board.write(docId, current => {
    const next = removeObjects(current ?? emptySnapshot(), ids);
    const checked = validateWrite(context, docId, next, {
      diagramId: optionalString(args.diagramId, "diagramId"),
      validate: args.validate !== false,
    });
    issues = checked.issues;
    return checked.snapshot;
  });
  context.noteWrite?.(docId, result.rev);
  return { rev: result.rev, removed: ids, validation: issues };
};

const layoutTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const diagramId = str(args, "diagramId");
  const layout = str(args, "layout") as IDiagramLayout;
  if (!["flow", "column", "row"].includes(layout)) {
    throw new Error("layout must be flow, column or row");
  }
  const direction = args.direction === "LR" ? "LR" : "TB";
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, current => {
    const base = current ?? emptySnapshot();
    const ids = idsForDiagram(base, diagramId);
    const positions = arrangePositions(base, ids, layout, direction);
    const next = { ...base, positions: { ...base.positions, ...positions } };
    assertClear(next, new Set(ids), "board_layout");
    return next;
  });
  context.noteWrite?.(docId, result.rev);
  return { rev: result.rev, laidOut: true };
};

const validateTool: IHandler = async (context, args) => {
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const issues = validateDiagram(read.snapshot ?? emptySnapshot(), {
    diagramId: optionalString(args.diagramId, "diagramId"),
  });
  return { rev: read.rev, issues };
};

const setStatus: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const status = str(args, "status") as PlanStatus;
  const docId = docIdOf(args);
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, current =>
    withStatus(current ?? emptySnapshot(), str(args, "stepId"), status),
  );
  context.noteWrite?.(docId, result.rev);
  return { rev: result.rev };
};

const planWarningFor = (snapshot: IBoardSnapshot, ids: string[]) => {
  const steps = new Set(parsePlan(snapshot).steps.map(step => step.id));
  const inside = ids.filter(id => steps.has(id));
  if (inside.length === 0) return {};
  return {
    planWarning: `${inside.length} object(s) sit inside the [T3] section and now count as plan steps: ${inside.join(", ")}`,
  };
};

const writeScene = async (
  context: IToolContext,
  docId: string,
  args: Record<string, unknown>,
) => {
  str(args, "runNonce");
  const request = parseDrawRequest(args);
  context.beginWrite?.(docId);
  let scene: IScene | null = null;
  const result = await context.board.write(docId, current => {
    const snapshot = current ?? emptySnapshot();
    scene = buildScene(snapshot, request);
    return applyScene(snapshot, scene);
  });
  context.noteWrite?.(docId, result.rev);
  return { result, scene: scene as IScene | null };
};

const draw: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const { result, scene } = await writeScene(context, docId, args);
  const drawn = scene ?? { objects: [], connectors: [] };
  const objectIds = drawn.objects.map(object => object.id);
  return {
    rev: result.rev,
    objects: objectIds,
    arrows: drawn.connectors.map(connector => connector.id),
    ...planWarningFor(result.snapshot, objectIds),
  };
};

const applyBlocks: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  str(args, "runNonce");
  const ops = parseOps(args.ops ?? []);
  const docId = docIdOf(args);
  context.beginWrite?.(docId);
  let issues: IValidationIssue[] = [];
  const result = await context.board.write(docId, current => {
    const next = ops.reduce(applyPatch, current ?? emptySnapshot());
    const checked = validateWrite(context, docId, next, {
      validate: args.validate !== false,
    });
    issues = checked.issues;
    return checked.snapshot;
  });
  context.noteWrite?.(docId, result.rev);
  return {
    rev: result.rev,
    applied: ops.map(op => op.id),
    validation: issues,
  };
};

const clear: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  str(args, "runNonce");
  const scope = args.scope === "section" ? "section" : "all";
  const keep = Array.isArray(args.keep)
    ? args.keep.filter((id): id is string => typeof id === "string")
    : [];
  const docId = docIdOf(args);
  context.beginWrite?.(docId);
  let removed: string[] = [];
  const result = await context.board.write(docId, current => {
    const snapshot = current ?? emptySnapshot();
    removed = clearTargets(snapshot, scope).filter(id => !keep.includes(id));
    return removeObjects(snapshot, removed);
  });
  context.noteWrite?.(docId, result.rev);
  if (context.db) clearMarks(context.db, docId);
  return { rev: result.rev, removed };
};

const HANDLERS: Record<string, IHandler> = {
  board_guide: guide,
  board_plan_read: planRead,
  board_outline: outline,
  board_draw: draw,
  board_diagram: diagramTool,
  board_connect: connectTool,
  board_align: alignTool,
  board_patch_parts: patchPartsTool,
  board_delete_parts: deletePartsTool,
  board_layout: layoutTool,
  board_validate: validateTool,
  board_blocks_apply: applyBlocks,
  board_clear: clear,
  board_set_status: setStatus,
};

export const callTool = async (
  context: IToolContext,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> => {
  const handler = HANDLERS[name];
  if (!handler) throw new Error(`unknown tool: ${name}`);
  return handler(context, args);
};
