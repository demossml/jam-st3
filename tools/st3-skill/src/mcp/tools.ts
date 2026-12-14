/* oxlint-disable complexity */
import type { DatabaseSync } from "node:sqlite";
import type { IBoardSnapshot } from "../protocol/types";
import { boardOutline } from "../protocol/wire";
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
  stableEdgeId,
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
import { setIssueStatus } from "../board/issues";
import type {
  IIssueStatus,
  IProvenance,
  IProvenanceState,
} from "../protocol/types";
import {
  clearDiagrams,
  clearMarks,
  listDiagrams,
  registerDiagram,
} from "../db";
import { parsePlan, withStatus, type PlanStatus } from "../board/plan";
import { focusApi } from "../focus/api";
import { expandScope } from "../focus/graph";
import { applyScopedPatch } from "../focus/patch";
import { addExpansionChildren, applyExpansion, completeExpansion, expansionChildren, setExpansionCollapsedV2, type IExpansionChildSpec } from "../expand/apply";
import { searchSymbols } from "../expand/code-index";
import { applyAutoRefs, applyFindings, diffAnalysis, getAnalysis, runAnalysis } from "../analysis/run";
import { approveRule, dismissRule, getRule, listAllRules, listRuleRuns, listRuleTests, listRules, reopenRule, suiteCoverage, upsertRule } from "../analysis/rule-store";
import { compareRules } from "../analysis/rule-compare";
import { readLineCoverage, ruleLineCoverage } from "../analysis/line-coverage";
import { extractRules } from "../analysis/rules-extract";
import { extractLlmRules } from "../analysis/llm-rules";
import { applyTestProposal, generateTestProposal, getTestProposal } from "../analysis/rule-proposals";
import { linkRulesToTests, markRuleStale, runRule } from "../analysis/rule-engine";
import { refreshTestIndex } from "../analysis/test-index";

import {
  validateBoard,
  validateDiagram,
  type IValidationIssue,
} from "../board/validate";
import { splitSections, assertUniqueGroupObjects } from "../board/sections";
import { clusterTabs, listTabs, reconcileTabs, tabContext, updateTabMemory } from "../board/tabs";
import { createWorkflowTab, resolveWorkflowIntent, workflowContext } from "../board/workflows";
import { getActiveTab, setActiveTab } from "../board/tab-state";
import { getActiveBoard, identityMismatch } from "../agent/identity";
import { getAgentAction, listAgentActions, recordAgentAction, undoAgentAction } from "../agent/actions";
import { classifyToolRisk, consumeApproval, createApproval, listApprovals, resolveApproval } from "../approvals";
import { acquireLease, assertTabLeaseAvailable, listLeases, releaseLease, renewLease } from "../leases";
import { getDecision, listDecisions, recordDecision } from "../decisions";
import { buildTabReport } from "../integrations/report";
import type { IIntegrationClient } from "../integrations/client";
import { createWidgetObject, exportWidget, insertWidgetRows, setWidgetSource, updateWidgetObject, assertWidgetType } from "../board/widgets";
import { createLibraryItemFromSelection, deleteProjectLibraryItem, getLibraryItem, insertLibraryItem, listLibraryItems, listLibraryPacks, saveProjectLibraryItem } from "../libraries/library";
import { getPresentSession, startPresentSession, stopPresentSession, updatePresentSession, verifyPresenterToken } from "../present";
import { findTemplateForRequest, getTemplate, listTemplates } from "../templates/catalog";
import { instantiateTemplate, previewTemplate } from "../templates/instantiate";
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
  tenantId?: string;
 allowedDocs?: string[];
  codeRoots?: string[];
  db?: DatabaseSync;
  noteWrite?: (docId: string, rev: number) => void;
  beginWrite?: (docId: string) => void;
  onEvent?: (event: { type: string; docId: string; tabId?: string | null; version?: number; eventId?: string; [key: string]: unknown }) => void;
  integrations?: IIntegrationClient;
  requireApprovals?: boolean;
  allowApprovals?: boolean;
  ownerId?: string;
};

const emitBridgeEvent = async (context: IToolContext, event: { type: string; docId: string; tabId?: string | null; [key: string]: unknown }) => {
  context.onEvent?.(event);
  const port = process.env.BRIDGE_PORT ?? "8790";
  try {
    await fetch(`http://127.0.0.1:${port}/st3/events/publish`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(event),
    });
  } catch { /* event delivery is best-effort; UI has polling fallback */ }
};
const emitTabEvent = async (context: IToolContext, docId: string, tabId: string | null, version?: number, eventId?: string) => {
  await emitBridgeEvent(context, { type: "tab.activate", docId, tabId, version, eventId });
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
      properties: { docId: { type: "string" }, tabId: { type: "string" } },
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
          maxItems: 64,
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
              maxItems: 64,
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
        state: {
          type: "string",
          enum: ["implemented", "proposed", "approved", "implementing", "rejected"],
        },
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
              outline: {
                type: ["string", "null"],
                enum: ["red", "amber", null],
              },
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
    name: "board_issue_status",
    description:
      "Change the status of a board issue and remove its red outline when resolved or dismissed.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" },
        issueId: { type: "string" },
        status: {
          type: "string",
          enum: ["open", "planned", "fixing", "resolved", "dismissed"],
        },
      },
      required: ["docId", "issueId", "status"],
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
              outline: {
                type: ["string", "null"],
                enum: ["red", "amber", null],
              },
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
    name: "board_job_ack",
    description: "Acknowledge job start in T3 and move job to running.",
    inputSchema: { type: "object", properties: { jobId: { type: "string" } }, required: ["jobId"], additionalProperties: false },
  },
  {
    name: "board_job_progress",
    description: "Update current implementation job block; implemented removes blue, advances to next block.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" }, jobId: { type: "string" }, objectId: { type: "string" },
        status: { type: "string", enum: ["running", "implemented", "failed"] },
      },
      required: ["docId", "jobId", "objectId", "status"], additionalProperties: false,
    },
  },
  {
    name: "board_job_complete",
    description: "Finish a job.",
    inputSchema: { type: "object", properties: { jobId: { type: "string" } }, required: ["jobId"], additionalProperties: false },
  },
  {
    name: "board_job_cancel",
    description: "Cancel a job.",
    inputSchema: { type: "object", properties: { jobId: { type: "string" } }, required: ["jobId"], additionalProperties: false },
  },
  {
    name: "board_block_status",
    description:
      "Mark specific blocks/edges implemented or proposed as code is written. Removes blue when implemented.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" },
        ids: { type: "array", minItems: 1, maxItems: 200, items: { type: "string" } },
        status: {
          type: "string",
          enum: ["implemented", "proposed", "approved", "implementing", "rejected"],
        },
      },
      required: ["docId", "ids", "status"],
      additionalProperties: false,
    },
  },
  {
    name: "board_proposal_status",
    description:
      "Change provenance state for a whole proposal (implemented/proposed/approved/rejected). Blue proposal styling clears when implemented.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" },
        proposalId: { type: "string" },
        status: {
          type: "string",
          enum: ["implemented", "proposed", "approved", "implementing", "rejected"],
        },
      },
      required: ["docId", "proposalId", "status"],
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
  {
    name: "board_set_code_refs",
    description: "Set provenance.codeRefs on existing blocks, including blocks created without provenance.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" },
        objectIds: { type: "array", minItems: 1, maxItems: 64, items: { type: "string" } },
        codeRefs: { type: "array", minItems: 1, maxItems: 32, items: { type: "string" } },
      },
      required: ["docId", "objectIds", "codeRefs"],
      additionalProperties: false,
    },
  },
  {
    name: "board_create_sections",
    description: "Create section-tab containers around groups of existing objects. Each section becomes a board tab in the UI.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" },
        sections: {
          type: "array", minItems: 1, maxItems: 24,
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              objectIds: { type: "array", minItems: 1, maxItems: 200, items: { type: "string" } },
              id: { type: "string" },
            },
            required: ["title", "objectIds"],
            additionalProperties: false,
          },
        },
      },
      required: ["docId", "sections"],
      additionalProperties: false,
    },
  },
  {
    name: "board_split_sections",
    description: "Split a large board into non-overlapping section tabs. Moves each object group into its own grid cell and creates a section around it.",
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string" },
        columns: { type: "number" },
        gap: { type: "number" },
        replaceSectionIds: { type: "array", items: { type: "string" } },
        sections: {
          type: "array", minItems: 1, maxItems: 24,
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              title: { type: "string" },
              objectIds: { type: "array", minItems: 1, maxItems: 500, items: { type: "string" } },
            },
            required: ["title", "objectIds"],
            additionalProperties: false,
          },
        },
      },
      required: ["docId", "sections"],
      additionalProperties: false,
    },
  },
  {
    name: "board_tabs_list",
    description: "List section tabs for a board.",
    inputSchema: { type: "object", properties: { docId: { type: "string" } }, required: ["docId"], additionalProperties: false },
  },
  {
    name: "board_tab_context",
    description: "Return bounded context for one tab or All.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, tabId: { type: "string" }, detail: { type: "string", enum: ["summary", "normal", "full"] } }, required: ["docId"], additionalProperties: false },
  },
  {
    name: "board_tab_activate",
    description: "Set the active tab for a board.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, tabId: { type: "string" } }, required: ["docId"], additionalProperties: false },
  },
  {
    name: "template_list",
    description: "List curated tab templates.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, category: { type: "string" }, tag: { type: "string" } }, additionalProperties: false },
  },
  {
    name: "template_get",
    description: "Get one template definition.",
    inputSchema: { type: "object", properties: { templateId: { type: "string" } }, required: ["templateId"], additionalProperties: false },
  },
  {
    name: "template_preview",
    description: "Preview a template with variables and counts.",
    inputSchema: { type: "object", properties: { templateId: { type: "string" }, variables: { type: "object" } }, required: ["templateId"], additionalProperties: false },
  },
  {
    name: "template_instantiate",
    description: "Create a new logical tab from a curated template.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, templateId: { type: "string" }, variables: { type: "object" }, tabTitle: { type: "string" }, mode: { type: "string", enum: ["new_tab", "new_diagram"] } }, required: ["docId", "templateId"], additionalProperties: false },
  },
  {
    name: "decision_list",
    description: "List or search project decision records.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, additionalProperties: false },
  },
  {
    name: "decision_get",
    description: "Get one project decision record.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
  },
  {
    name: "decision_record",
    description: "Record an accepted project decision with reason, alternatives and evidence.",
    inputSchema: { type: "object", properties: { title: { type: "string" }, reason: { type: "string" }, alternatives: { type: "array", items: { type: "string" } }, consequences: { type: "array", items: { type: "string" } }, scope: { type: "array", items: { type: "string" } }, evidence: { type: "array", items: { type: "string" } }, status: { type: "string" } }, required: ["title", "reason"], additionalProperties: false },
  },
  {
    name: "board_tab_memory_update",
    description: "Update the bounded summary, open questions, decisions and verification state of one tab.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, tabId: { type: "string" }, summary: { type: "string" }, openQuestions: { type: "array", items: { type: "string" } }, decisions: { type: "array", items: { type: "string" } }, changedFiles: { type: "array", items: { type: "string" } }, linkedTests: { type: "array", items: { type: "string" } }, linkedRules: { type: "array", items: { type: "string" } }, analysisRunIds: { type: "array", items: { type: "string" } }, verified: { type: "array", items: { type: "string" } }, unknowns: { type: "array", items: { type: "string" } }, expectedRev: { type: "number" } }, required: ["docId", "tabId"], additionalProperties: false },
  },
  {
    name: "board_lease_acquire",
    description: "Acquire a lease for a tab so concurrent agents do not edit it.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, tabId: { type: "string" }, ttlSec: { type: "number" }, ownerId: { type: "string" } }, required: ["docId", "tabId"], additionalProperties: false },
  },
  {
    name: "board_lease_renew",
    description: "Renew a tab lease.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, tabId: { type: "string" }, leaseId: { type: "string" }, ttlSec: { type: "number" }, ownerId: { type: "string" } }, required: ["docId", "tabId"], additionalProperties: false },
  },
  {
    name: "board_lease_release",
    description: "Release a tab lease owned by this agent.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, tabId: { type: "string" }, leaseId: { type: "string" }, ownerId: { type: "string" } }, required: ["docId", "tabId"], additionalProperties: false },
  },
  {
    name: "board_lease_list",
    description: "List active tab leases for a board.",
    inputSchema: { type: "object", properties: { docId: { type: "string" } }, required: ["docId"], additionalProperties: false },
  },
  {
    name: "board_approval_list",
    description: "List approval requests for a board.",
    inputSchema: { type: "object", properties: { docId: { type: "string" } }, required: ["docId"], additionalProperties: false },
  },
  {
    name: "board_approval_resolve",
    description: "Approve or deny one pending high-risk action (human-facing).",
    inputSchema: { type: "object", properties: { approvalId: { type: "string" }, decision: { type: "string", enum: ["approve", "deny"] } }, required: ["approvalId", "decision"], additionalProperties: false },
  },
  {
    name: "board_identity",
    description: "Return resolved tenant, board title, revision, allowlist and active UI board.",
    inputSchema: { type: "object", properties: { docId: { type: "string" } }, required: ["docId"], additionalProperties: false },
  },
  {
    name: "board_actions_list",
    description: "List recent agent actions for a board.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, limit: { type: "number" } }, required: ["docId"], additionalProperties: false },
  },
  {
    name: "board_action_get",
    description: "Get one recorded agent action.",
    inputSchema: { type: "object", properties: { actionId: { type: "string" } }, required: ["actionId"], additionalProperties: false },
  },
  {
    name: "board_action_undo",
    description: "Undo a recorded agent action when the board has not changed since it.",
    inputSchema: { type: "object", properties: { actionId: { type: "string" }, confirm: { type: "boolean" } }, required: ["actionId", "confirm"], additionalProperties: false },
  },
  {
    name: "board_unsplit_tabs",
    description: "Remove logical tab definitions and return the board to All without moving objects.",
    inputSchema: { type: "object", properties: { docId: { type: "string" } }, required: ["docId"], additionalProperties: false },
  },
  {
    name: "board_auto_split_tabs",
    description: "Auto-cluster board objects into non-overlapping section tabs.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, maxObjectsPerTab: { type: "number" } }, required: ["docId"], additionalProperties: false },
  },
  {
    name: "board_open_workflow",
    description: "Open an existing workflow tab by natural language intent, or create one if missing.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, request: { type: "string" }, mode: { type: "string", enum: ["auto", "open", "create"] }, createKind: { type: "string", enum: ["workflow", "diagram"] }, clone: { type: "boolean" }, force: { type: "boolean" } }, required: ["docId", "request"], additionalProperties: false },
  },
  {
    name: "board_workflow_create",
    description: "Create a logical workflow tab, optionally cloning objects from existing tabs.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, title: { type: "string" }, aliases: { type: "array", items: { type: "string" } }, description: { type: "string" }, tags: { type: "array", items: { type: "string" } }, objectIds: { type: "array", items: { type: "string" } }, cloneFromTabIds: { type: "array", items: { type: "string" } }, clone: { type: "boolean" }, kind: { type: "string", enum: ["workflow", "diagram"] } }, required: ["docId", "title"], additionalProperties: false },
  },
  {
    name: "board_workflows_list",
    description: "List workflow tabs with aliases, tags and context stats.",
    inputSchema: { type: "object", properties: { docId: { type: "string" } }, required: ["docId"], additionalProperties: false },
  },
  {
    name: "integration_list",
    description: "List available integration providers and connected accounts.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "integration_get",
    description: "Get one integration connection without exposing secrets.",
    inputSchema: { type: "object", properties: { connectionId: { type: "string" } }, required: ["connectionId"], additionalProperties: false },
  },
  {
    name: "integration_mapping_list",
    description: "List local<->external mappings for integrations.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, connectionId: { type: "string" } }, additionalProperties: false },
  },
  {
    name: "integration_sync_status",
    description: "Return integration connection, mapping and event delivery status.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, limit: { type: "number" } }, additionalProperties: false },
  },
  {
    name: "integration_connect_url",
    description: "Create an OAuth authorization URL for a provider.",
    inputSchema: { type: "object", properties: { provider: { type: "string" }, name: { type: "string" }, config: { type: "object" } }, required: ["provider"], additionalProperties: false },
  },
  {
    name: "integration_disconnect",
    description: "Disconnect an integration and remove its mappings.",
    inputSchema: { type: "object", properties: { connectionId: { type: "string" } }, required: ["connectionId"], additionalProperties: false },
  },
  {
    name: "integration_create_issue",
    description: "Create an external issue from a finding or rule and store mapping.",
    inputSchema: { type: "object", properties: { connectionId: { type: "string" }, docId: { type: "string" }, tabId: { type: "string" }, title: { type: "string" }, body: { type: "string" }, labels: { type: "array", items: { type: "string" } }, url: { type: "string" }, localType: { type: "string" }, localId: { type: "string" }, idempotencyKey: { type: "string" } }, required: ["connectionId", "docId", "title"], additionalProperties: false },
  },
  {
    name: "integration_link_issue",
    description: "Link an existing external issue/page to a local board object.",
    inputSchema: { type: "object", properties: { connectionId: { type: "string" }, docId: { type: "string" }, tabId: { type: "string" }, localType: { type: "string" }, localId: { type: "string" }, externalType: { type: "string" }, externalId: { type: "string" }, externalKey: { type: "string" }, externalUrl: { type: "string" }, title: { type: "string" }, status: { type: "string" } }, required: ["connectionId", "docId", "localId", "externalId"], additionalProperties: false },
  },
  {
    name: "integration_sync_issue",
    description: "Sync mapping status/comment back to the external issue tracker.",
    inputSchema: { type: "object", properties: { mappingId: { type: "string" }, status: { type: "string" }, comment: { type: "string" } }, required: ["mappingId"], additionalProperties: false },
  },
  {
    name: "integration_publish_report",
    description: "Render a tab report and publish it to Notion/Confluence/Google Docs.",
    inputSchema: { type: "object", properties: { connectionId: { type: "string" }, docId: { type: "string" }, tabId: { type: "string" }, title: { type: "string" }, parentId: { type: "string" }, localId: { type: "string" } }, required: ["connectionId", "docId"], additionalProperties: false },
  },
  {
    name: "integration_notify",
    description: "Send a notification to Slack/Teams/Jira webhook.",
    inputSchema: { type: "object", properties: { connectionId: { type: "string" }, docId: { type: "string" }, text: { type: "string" }, url: { type: "string" }, level: { type: "string", enum: ["info", "warning", "critical"] }, actions: { type: "array", items: { type: "object" } }, idempotencyKey: { type: "string" } }, required: ["connectionId", "text"], additionalProperties: false },
  },
  {
    name: "board_widget_create",
    description: "Create a structured widget (table/mindmap/timeline/sequence/wireframe).",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, type: { type: "string", enum: ["table", "mindmap", "timeline", "sequence", "wireframe"] }, title: { type: "string" }, text: { type: "string" }, data: { type: "object" }, x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" }, tabId: { type: "string" }, ports: { type: "array", items: { type: "object", properties: { id: { type: "string" }, x: { type: "number" }, y: { type: "number" }, label: { type: "string" } }, required: ["id", "x", "y"] } } }, required: ["docId", "type", "data"], additionalProperties: false },
  },
  {
    name: "board_widget_update",
    description: "Update a structured widget's type, title, data or size.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, objectId: { type: "string" }, type: { type: "string" }, title: { type: "string" }, text: { type: "string" }, data: { type: "object" }, width: { type: "number" }, height: { type: "number" }, ports: { type: "array", items: { type: "object", properties: { id: { type: "string" }, x: { type: "number" }, y: { type: "number" }, label: { type: "string" } }, required: ["id", "x", "y"] } } }, required: ["docId", "objectId"], additionalProperties: false },
  },
  {
    name: "board_widget_get",
    description: "Read one structured widget object.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, objectId: { type: "string" } }, required: ["docId", "objectId"], additionalProperties: false },
  },
  {
    name: "board_widget_insert_rows",
    description: "Append rows to a table widget.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, objectId: { type: "string" }, rows: { type: "array", items: { type: "object" } } }, required: ["docId", "objectId", "rows"], additionalProperties: false },
  },
  {
    name: "board_widget_set_source",
    description: "Set a dynamic data source for a widget (findings/rules/decisions/tab).",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, objectId: { type: "string" }, source: {} }, required: ["docId", "objectId", "source"], additionalProperties: false },
  },
  {
    name: "board_widget_export",
    description: "Export a widget as markdown, csv or mermaid.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, objectId: { type: "string" }, format: { type: "string", enum: ["markdown", "csv", "mermaid"] } }, required: ["docId", "objectId"], additionalProperties: false },
  },
  {
    name: "library_list",
    description: "List curated domain library items and packs.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, pack: { type: "string" }, tag: { type: "string" } }, additionalProperties: false },
  },
  {
    name: "library_get",
    description: "Get one library item with objects and connectors.",
    inputSchema: { type: "object", properties: { itemId: { type: "string" } }, required: ["itemId"], additionalProperties: false },
  },
  {
    name: "library_insert",
    description: "Insert a library item into the board/active tab preserving codeRefs.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, itemId: { type: "string" }, tabId: { type: "string" }, x: { type: "number" }, y: { type: "number" } }, required: ["docId", "itemId"], additionalProperties: false },
  },
  {
    name: "library_create_from_selection",
    description: "Create a reusable library item from selected board objects.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, objectIds: { type: "array", items: { type: "string" } }, title: { type: "string" }, tags: { type: "array", items: { type: "string" } }, save: { type: "boolean" } }, required: ["docId", "objectIds", "title"], additionalProperties: false },
  },
  {
    name: "library_delete",
    description: "Delete a project library item.",
    inputSchema: { type: "object", properties: { itemId: { type: "string" } }, required: ["itemId"], additionalProperties: false },
  },
  {
    name: "board_present_start",
    description: "Start a presenter/follow session on a tab.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, tabId: { type: "string" }, mode: { type: "string", enum: ["presenter", "follow-agent"] }, presenterName: { type: "string" }, ttlMs: { type: "number" } }, required: ["docId"], additionalProperties: false },
  },
  {
    name: "board_present_stop",
    description: "Stop the presenter session for a board.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, presenterToken: { type: "string" } }, required: ["docId"], additionalProperties: false },
  },
  {
    name: "board_present_focus",
    description: "Spotlight objects in the active presenter session.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, objectIds: { type: "array", items: { type: "string" } }, presenterToken: { type: "string" } }, required: ["docId", "objectIds"], additionalProperties: false },
  },
  {
    name: "board_follow",
    description: "Ask clients to follow the agent or a user.",
    inputSchema: { type: "object", properties: { docId: { type: "string" }, target: { type: "string", enum: ["agent", "user"] } }, required: ["docId"], additionalProperties: false },
  },
];

export const toolDefinitions = () => [...SCHEMAS, ...FOCUS_SCHEMAS, ...EXPAND_SCHEMAS, ...RULE_SCHEMAS];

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
  const docId = docIdOf(args);
  const current = await context.board.read(docId);
  const plan = parsePlan(current.snapshot, current.rev);
  const snapshot = current.snapshot ?? emptySnapshot();
  let tabId = typeof args.tabId === "string" ? args.tabId : undefined;
  if (!tabId && context.db) {
    const active = getActiveTab(context.db, docId);
    const tab = active ? snapshot.doc.tabs?.find(item => item.id === active) : undefined;
    if (tab?.kind === "workflow" || tab?.kind === "diagram") tabId = active ?? undefined;
  }
  if (tabId) {
    const tab = snapshot.doc.tabs?.find(item => item.id === tabId);
    const allowed = new Set(tab?.objectIds ?? []);
    const steps = plan.steps.filter(step => step.tabId === tabId || allowed.has(step.id));
    const ids = new Set(steps.map(step => step.id));
    return { sectionId: plan.sectionId, run: plan.run, tabId, steps, edges: plan.edges.filter(edge => ids.has(edge.from) && ids.has(edge.to)) };
  }
  return { sectionId: plan.sectionId, run: plan.run, steps: plan.steps, edges: plan.edges };
};

const outline: IHandler = async (context, args) => {
  const read = await context.board.read(docIdOf(args));
  const limit = Number(args.limit ?? 40);
  return boardOutline(read.snapshot ?? emptySnapshot(), {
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

const parseProvenanceState = (value: unknown): IProvenanceState | undefined =>
  value === "implemented" ||
  value === "proposed" ||
  value === "approved" ||
  value === "implementing" ||
  value === "rejected"
    ? value
    : undefined;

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
    state: parseProvenanceState(record.state),
    proposalId: optionalString(record.proposalId, "diagram.proposalId"),
    proposalTitle: optionalString(
      record.proposalTitle,
      "diagram.proposalTitle",
    ),
    proposalNote: optionalString(record.proposalNote, "diagram.proposalNote"),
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
  if (context.db) registerDiagram(context.db, docId, built.diagramId);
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
  const state = parseProvenanceState(args.state);
  const edgeIds = new Set(
    edges.map(edge => stableEdgeId(diagramId, edge.from, edge.to)),
  );
  context.beginWrite?.(docId);
  let issues: IValidationIssue[] = [];
  const result = await context.board.write(docId, current => {
    const base = current ?? emptySnapshot();
    let next = edges.reduce(
      (snapshot, edge) =>
        applyConnector(snapshot, edgeConnector(snapshot, edge, diagramId)),
      base,
    );
    if (state) {
      const provenance: IProvenance = {
        state,
        proposalId: `${diagramId}:proposal`,
        source: "agent" as const,
        updatedAt: Date.now(),
      };
      next = {
        ...next,
        doc: {
          ...next.doc,
          connectors: next.doc.connectors.map(connector =>
            edgeIds.has(connector.id)
              ? { ...connector, provenance }
              : connector,
          ),
        },
      };
    }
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
  const made: string[] = [];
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

const parsePart = (value: unknown, index: number): IObjectPatch => {
  if (!value || typeof value !== "object") {
    throw new Error(`parts[${index}] must be an object`);
  }
  const record = value as Record<string, unknown>;
  const id = optionalString(record.id, `parts[${index}].id`);
  if (!id) throw new Error(`parts[${index}].id is required`);
  const outlineValue =
    record.outline === null ||
    record.outline === "red" ||
    record.outline === "amber"
      ? record.outline
      : undefined;
  return {
    id,
    text: optionalString(record.text, `parts[${index}].text`),
    color: optionalString(record.color, `parts[${index}].color`),
    kind: optionalString(record.kind, `parts[${index}].kind`),
    width: optionalNumber(record.width, `parts[${index}].width`),
    height: optionalNumber(record.height, `parts[${index}].height`),
    outline: outlineValue,
  };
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
    for (const [index, item] of parts.entries()) {
      next = applyPatch(next, parsePart(item, index));
    }
    assertClear(
      next,
      new Set(parts.map(part => String((part as { id?: unknown }).id ?? ""))),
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

const ensureRegistry = (
  db: NonNullable<IToolContext["db"]>,
  docId: string,
  snapshot: IBoardSnapshot,
) => {
  const prefixes = new Set<string>();
  for (const id of snapshot.doc.order) {
    if (id.startsWith("st3/diagnostics")) continue;
    const cut = id.indexOf("/");
    if (cut > 0) prefixes.add(id.slice(0, cut));
  }
  for (const prefix of prefixes) registerDiagram(db, docId, prefix);
  return listDiagrams(db, docId);
};

const validateTool: IHandler = async (context, args) => {
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const diagramId = optionalString(args.diagramId, "diagramId");
  const issues = diagramId
    ? validateDiagram(snapshot, { diagramId })
    : validateBoard(
        snapshot,
        context.db
          ? { diagramIds: ensureRegistry(context.db, docId, snapshot) }
          : {},
      );
  return { rev: read.rev, issues };
};

const issueStatusTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const issueId = str(args, "issueId");
  const status = str(args, "status") as IIssueStatus;
  if (
    !["open", "planned", "fixing", "resolved", "dismissed"].includes(status)
  ) {
    throw new Error("invalid issue status");
  }
  context.beginWrite?.(docId);
  const result = await setIssueStatus(context.board, docId, issueId, status);
  context.noteWrite?.(docId, result.rev);
  return { rev: result.rev, issueId, status };
};

const applyProposalStatus = (
  snapshot: IBoardSnapshot,
  proposalId: string,
  status: IProvenanceState,
) => {
  const next = structuredClone(snapshot);
  let count = 0;
  for (const object of Object.values(next.doc.objects)) {
    if (object.provenance?.proposalId !== proposalId) continue;
    object.provenance = {
      ...object.provenance,
      state: status,
      updatedAt: Date.now(),
    };
    count += 1;
  }
  for (const connector of next.doc.connectors) {
    if (connector.provenance?.proposalId !== proposalId) continue;
    connector.provenance = {
      ...connector.provenance,
      state: status,
      updatedAt: Date.now(),
    };
    count += 1;
  }
  if (count === 0) throw new Error(`proposal not found: ${proposalId}`);
  return next;
};

// oxlint-disable-next-line complexity
const blockStatusTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const ids = parseStringArray(args.ids, "ids", 200);
  const status = parseProvenanceState(args.status);
  if (!status) throw new Error("invalid block status");
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, current => {
    const next = structuredClone(current ?? emptySnapshot());
    for (const id of ids) {
      const object = next.doc.objects[id];
      if (!object?.provenance) continue;
      object.provenance = { ...object.provenance, state: status, updatedAt: Date.now() };
    }
    for (const connector of next.doc.connectors) {
      if (!ids.includes(connector.from.objectId) && !ids.includes(connector.to.objectId))
        continue;
      if (!connector.provenance) continue;
      connector.provenance = {
        ...connector.provenance,
        state: status,
        updatedAt: Date.now(),
      };
    }
    return next;
  });
  context.noteWrite?.(docId, result.rev);
  return { rev: result.rev, ids, status };
};

const jobAckTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const jobId = str(args, "jobId");
  context.db.prepare("UPDATE jobs SET status='running',updated_at=? WHERE id=?").run(Date.now(), jobId);
  return { jobId, status: "running" };
};

const advanceJobBlock = async (
  context: IToolContext,
  docId: string,
  jobId: string,
) => {
  if (!context.db) return;
  const next = context.db.prepare("SELECT object_id FROM job_blocks WHERE job_id=? AND status='pending' ORDER BY order_index LIMIT 1").get(jobId) as {object_id:string}|undefined;
  if (next) {
    context.db.prepare("UPDATE job_blocks SET status='running' WHERE job_id=? AND object_id=?").run(jobId, next.object_id);
    context.db.prepare("UPDATE jobs SET current_block_id=?,updated_at=? WHERE id=?").run(next.object_id, Date.now(), jobId);
    await context.board.write(docId, current => {
      const snap = structuredClone(current ?? emptySnapshot());
      const obj = snap.doc.objects[next.object_id];
      if (obj?.provenance) obj.provenance = { ...obj.provenance, state: "implementing", updatedAt: Date.now() };
      return snap;
    });
    return;
  }
  context.db.prepare("UPDATE jobs SET status='done',current_block_id=NULL,updated_at=? WHERE id=?").run(Date.now(), jobId);
};

const jobProgressTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  if (!context.db) throw new Error("BRIDGE_DB required for jobs");
  const docId = docIdOf(args);
  const jobId = str(args, "jobId");
  const objectId = str(args, "objectId");
  const status = str(args, "status");
  if (status !== "running" && status !== "implemented" && status !== "failed") {
    throw new Error("invalid job block status");
  }
  const job = context.db.prepare("SELECT * FROM jobs WHERE id=?").get(jobId) as {doc_id:string;status:string}|undefined;
  if (!job) throw new Error("job not found");
  if (job.doc_id !== docId) throw new Error("job belongs to another doc");
  const block = context.db.prepare("SELECT status FROM job_blocks WHERE job_id=? AND object_id=?").get(jobId, objectId) as {status:string}|undefined;
  const target = status === "running" ? "running" : status === "implemented" ? "done" : "failed";
  if (block?.status === target && (target === "done" || target === "failed")) {
    return { jobId, objectId, status, reused: true };
  }
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, current => {
    const next = structuredClone(current ?? emptySnapshot());
    const object = next.doc.objects[objectId];
    if (object?.provenance) {
      object.provenance = { ...object.provenance, state: status === "implemented" ? "implemented" : "implementing", updatedAt: Date.now() };
      const proposalId = object.provenance.proposalId;
      for (const connector of next.doc.connectors) {
        if (connector.provenance?.proposalId !== proposalId) continue;
        const from = next.doc.objects[connector.from.objectId];
        const to = next.doc.objects[connector.to.objectId];
        if (
          from?.provenance?.state === "implemented" &&
          to?.provenance?.state === "implemented"
        ) {
          connector.provenance = {
            ...connector.provenance,
            state: "implemented",
            updatedAt: Date.now(),
          };
        }
      }
    }
    return next;
  });
  context.db.prepare("UPDATE job_blocks SET status=? WHERE job_id=? AND object_id=?").run(status === "running" ? "running" : status === "implemented" ? "done" : "failed", jobId, objectId);
  if (status === "implemented") {
    await advanceJobBlock(context, docId, jobId);
  }
  context.noteWrite?.(docId, result.rev);
  return { jobId, objectId, status };
};

const jobCompleteTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const jobId = str(args, "jobId");
  context.db.prepare("UPDATE jobs SET status='done',current_block_id=NULL,updated_at=? WHERE id=?").run(Date.now(), jobId);
  return { jobId, status: "done" };
};

const jobCancelTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const jobId = str(args, "jobId");
  context.db.prepare("UPDATE jobs SET status='cancelled',current_block_id=NULL,updated_at=? WHERE id=?").run(Date.now(), jobId);
  return { jobId, status: "cancelled" };
};

const proposalStatusTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const proposalId = str(args, "proposalId");
  const status = parseProvenanceState(args.status);
  if (!status) throw new Error("invalid proposal status");
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, current =>
    applyProposalStatus(current ?? emptySnapshot(), proposalId, status),
  );
  context.noteWrite?.(docId, result.rev);
  return { rev: result.rev, proposalId, status };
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
    const next = removeObjects(snapshot, removed);
    next.doc.tabs = [];
    return next;
  });
  context.noteWrite?.(docId, result.rev);
  if (context.db) {
    clearMarks(context.db, docId);
    clearDiagrams(context.db, docId);
    setActiveTab(context.db, docId, null);
  }
  return { rev: result.rev, removed };
};

const focusScopeOf = (focusId: string) => {
  const scope = focusApi.get(focusId);
  if (!scope) throw new Error(`focus not found: ${focusId}`);
  return scope;
};

const focusCreateTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const objectIds = parseStringArray(args.objectIds, "objectIds", 200);
  const edgeIds = Array.isArray(args.edgeIds) && args.edgeIds.length > 0
    ? parseStringArray(args.edgeIds, "edgeIds", 500)
    : [];
  const depth = typeof args.depth === "number" ? args.depth : 1;
  return { scope: focusApi.create(docId, objectIds, edgeIds, depth) };
};

const focusGetTool: IHandler = async (_context, args) => ({
  scope: focusScopeOf(str(args, "focusId")),
});

const focusCloseTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  return { closed: focusApi.close(str(args, "focusId")) };
};

const scopeRead = async (context: IToolContext, focusId: string) => {
  const scope = focusScopeOf(focusId);
  const read = await context.board.read(scope.docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const expanded = expandScope(scope.objectIds, snapshot.doc.connectors, scope.depth);
  return { scope, snapshot, expanded };
};

const scopeOutlineTool: IHandler = async (context, args) => {
  const focusId = str(args, "focusId");
  const { snapshot } = await scopeRead(context, focusId);
  return focusApi.outline(snapshot, focusId);
};

const scopeValidateTool: IHandler = async (context, args) => {
  const focusId = str(args, "focusId");
  const { snapshot } = await scopeRead(context, focusId);
  return { issues: focusApi.validate(snapshot, focusId) };
};

const scopePatchTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const focusId = str(args, "focusId");
  const patches = Array.isArray(args.patches) ? args.patches : [];
  const { scope, expanded, snapshot } = await scopeRead(context, focusId);
  const typed = applyScopedPatch(
    { objectIds: expanded.objectIds, edgeIds: [...scope.edgeIds, ...expanded.edgeIds] },
    patches as Array<{ id: string; text?: string; color?: string }>,
  );
  if (typed.length === 0) return { rev: 0, patched: 0 };
  context.beginWrite?.(scope.docId);
  const result = await context.board.write(scope.docId, current => {
    let next = current ?? snapshot;
    for (const patch of typed) next = applyPatch(next, patch as IObjectPatch);
    return next;
  });
  context.noteWrite?.(scope.docId, result.rev);
  return { rev: result.rev, patched: typed.length };
};

const codeContextTool: IHandler = async (context, args) => {
  const focusId = str(args, "focusId");
  const { snapshot } = await scopeRead(context, focusId);
  return focusApi.codeContext(snapshot, focusId);
};

const FOCUS_SCHEMAS: IToolDefinition[] = [
  { name: "board_focus_create", description: "Create a focus scope.", inputSchema: { type: "object", properties: { docId: { type: "string" }, objectIds: { type: "array", items: { type: "string" } }, edgeIds: { type: "array", items: { type: "string" } }, depth: { type: "number" } }, required: ["docId", "objectIds"], additionalProperties: false } },
  { name: "board_focus_get", description: "Read a focus scope.", inputSchema: { type: "object", properties: { focusId: { type: "string" } }, required: ["focusId"], additionalProperties: false } },
  { name: "board_focus_close", description: "Close a focus scope.", inputSchema: { type: "object", properties: { focusId: { type: "string" } }, required: ["focusId"], additionalProperties: false } },
  { name: "board_scope_outline", description: "Outline a focus scope.", inputSchema: { type: "object", properties: { focusId: { type: "string" } }, required: ["focusId"], additionalProperties: false } },
  { name: "board_scope_validate", description: "Validate only a focus scope.", inputSchema: { type: "object", properties: { focusId: { type: "string" } }, required: ["focusId"], additionalProperties: false } },
  { name: "board_scope_patch", description: "Patch only ids inside a focus scope.", inputSchema: { type: "object", properties: { focusId: { type: "string" }, patches: { type: "array", items: { type: "object" } } }, required: ["focusId", "patches"], additionalProperties: false } },
  { name: "code_context", description: "Collect codeRefs/tests/contracts for a focus scope.", inputSchema: { type: "object", properties: { focusId: { type: "string" } }, required: ["focusId"], additionalProperties: false } },
];

const expandBlockTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const parentId = str(args, "parentId");
  const level = Number(args.level ?? 1);
  if (level !== 1 && level !== 2 && level !== 3) throw new Error("level must be 1..3");
  const children = (Array.isArray(args.children) ? args.children : []) as IExpansionChildSpec[];
  if (children.length === 0) throw new Error("children required");
  context.beginWrite?.(docId);
  let record: unknown;
  const result = await context.board.write(docId, current => {
    const snapshot = current ?? emptySnapshot();
    const existing = snapshot.doc.objects[parentId]?.expansion;
    if (existing?.status === "draft") {
      const added = addExpansionChildren(snapshot, parentId, children);
      const completed = completeExpansion(added.snapshot, parentId);
      record = completed.expansion;
      return completed.snapshot;
    }
    const applied = applyExpansion(
      snapshot,
      {
        parentId,
        level,
        codeHash: typeof args.codeHash === "string" ? args.codeHash : "manual",
        generatorVersion: typeof args.generatorVersion === "number" ? args.generatorVersion : 1,
        children: children.map(child => ({ id: child.id })),
      },
      children,
    );
    record = applied.record;
    return applied.snapshot;
  });
  context.noteWrite?.(docId, result.rev);
  return { rev: result.rev, parentId, record };
};

const collapseBlockTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const parentId = str(args, "parentId");
  const collapsed = args.collapsed !== false;
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, current =>
    setExpansionCollapsedV2(current ?? emptySnapshot(), parentId, collapsed),
  );
  context.noteWrite?.(docId, result.rev);
  return { rev: result.rev, parentId, collapsed };
};

const childrenTool: IHandler = async (context, args) => {
  const docId = docIdOf(args);
  const parentId = str(args, "parentId");
  const read = await context.board.read(docId);
  return { parentId, childIds: expansionChildren(read.snapshot ?? emptySnapshot(), parentId) };
};


const codeResolveTool: IHandler = async (context, args) => {
  const docId = docIdOf(args);
  const parentId = str(args, "parentId");
  if (!context.codeRoots?.length) throw new Error("codeRoots not configured");
  const read = await context.board.read(docId);
  const parent = read.snapshot?.doc.objects[parentId];
  if (!parent) throw new Error("block not found");
  const query = typeof args.query === "string" ? args.query : parent.text;
  return { query, candidates: searchSymbols(context.codeRoots, query) };
};


const analysisStartTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  if (!context.codeRoots?.length) throw new Error("codeRoots not configured");
  const docId = docIdOf(args);
  const roots = Array.isArray(args.rootObjectIds) ? args.rootObjectIds.filter((id): id is string => typeof id === "string") : undefined;
  return runAnalysis({ board: context.board, db: context.db, codeRoots: context.codeRoots, input: { docId, rootObjectIds: roots, focusId: typeof args.focusId === "string" ? args.focusId : undefined, codeRoots: context.codeRoots } });
};
const analysisFindingsTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const result = getAnalysis(context.db, str(args, "runId"));
  if (!result) throw new Error("analysis run not found");
  return result;
};
const analysisApplyTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const runId = str(args, "runId");
  const result = getAnalysis(context.db, runId);
  if (!result) throw new Error("analysis run not found");
  const findings = (result.findings as Array<Record<string, unknown>>).map(row => ({
    id: row.id as string,
    runId: row.run_id as string,
    category: row.category as never,
    severity: row.severity as never,
    confidence: row.confidence as number,
    title: row.title as string,
    detail: row.detail as string,
    recommendation: row.recommendation as string,
    evidence: JSON.parse(String(row.evidence_json ?? "[]")),
    blockIds: JSON.parse(String(row.block_ids_json ?? "[]")),
    codeRefs: JSON.parse(String(row.code_refs_json ?? "[]")),
    status: "open" as const,
  }));
  return applyFindings({ board: context.board, db: context.db, docId, findings, mode: (typeof args.mode === "string" ? args.mode : "issues") as "issues" | "proposals" | "both" });
};
const analysisCancelTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const runId = str(args, "runId");
  context.db.prepare("UPDATE analysis_runs SET status='cancelled', finished_at=? WHERE id=?").run(Date.now(), runId);
  return { runId, status: "cancelled" };
};


const analysisApplyRefsTool: IHandler = async (context, args) => {
 if (!context.codeRoots?.length) throw new Error("codeRoots not configured");
 return applyAutoRefs({
 board: context.board,
 codeRoots: context.codeRoots,
 docId: str(args, "docId"),
 rootObjectIds: Array.isArray(args.rootObjectIds) ? args.rootObjectIds.map(String) : undefined,
 });
};

const analysisDiffTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  return diffAnalysis(context.db, str(args, "fromRun"), str(args, "toRun"));
};

const ruleListTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const docId = docIdOf(args);
  const active = getActiveTab(context.db, docId);
  let scoped = listRules(context.db, docId);
  if (active) {
    const read = await context.board.read(docId);
    const allowed = new Set(tabContext(read.snapshot ?? emptySnapshot(), active).objects.map(object => object.id));
    scoped = scoped.filter(rule => rule.blockIds.some(id => allowed.has(id)));
  }
  const rules = scoped.map(rule => {
    const current = context.codeRoots?.[0] ? markRuleStale(context.db!, rule, context.codeRoots[0]) : rule;
    return { ...current, lineCoverage: context.codeRoots?.[0] ? ruleLineCoverage(context.codeRoots[0], current.codeRefs) : undefined };
  });
  linkRulesToTests(context.db, rules);
  return { rules };
};

const ruleExtractTool: IHandler = async (context, args) => {
  if (!context.db || !context.codeRoots?.length) throw new Error("db and codeRoots required");
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const active = getActiveTab(context.db, docId);
  const activeIds = active ? tabContext(read.snapshot ?? emptySnapshot(), active).objects.map(object => object.id) : null;
  const ids = Array.isArray(args.rootObjectIds) ? args.rootObjectIds.map(String) : (activeIds ?? read.snapshot?.doc.order ?? []);
  const drafts = extractRules(read.snapshot ?? emptySnapshot(), ids, docId);
  const useLlm = args.useLlm === true || process.env.ST3_RULE_LLM === "on";
  if (useLlm) {
    drafts.push(...await extractLlmRules(read.snapshot ?? emptySnapshot(), ids, docId, context.codeRoots));
  }
  const rules = drafts.map(draft => upsertRule(context.db!, draft, context.tenantId ?? "default"));
  refreshTestIndex(context.db, context.codeRoots);
  const linked = linkRulesToTests(context.db, rules);
  return { rules, linked };
};

const ruleRunTool: IHandler = async (context, args) => {
  if (!context.db || !context.codeRoots?.length) throw new Error("db and codeRoots required");
  const rule = getRule(context.db, str(args, "ruleId"));
  if (!rule) throw new Error("rule not found");
  const read = await context.board.read(rule.docId);
  return runRule({ db: context.db, rule, cwd: context.codeRoots[0]!, boardRev: read.rev, command: process.env.ST3_TEST_COMMAND });
};

const testIndexRefreshTool: IHandler = async (context) => {
  if (!context.db || !context.codeRoots?.length) throw new Error("db and codeRoots required");
  const tests = refreshTestIndex(context.db, context.codeRoots);
  const linked = linkRulesToTests(context.db, listAllRules(context.db));
  return { tests: tests.length, linked };
};

const testResultsTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const ruleId = str(args, "ruleId");
  return { tests: listRuleTests(context.db, ruleId), runs: listRuleRuns(context.db, ruleId) };
};

const EXPAND_SCHEMAS: IToolDefinition[] = [
  { name: "board_expand_block", description: "Expand a block into child blocks.", inputSchema: { type: "object", properties: { docId: { type: "string" }, parentId: { type: "string" }, level: { type: "number" }, codeHash: { type: "string" }, generatorVersion: { type: "number" }, children: { type: "array", items: { type: "object" } } }, required: ["docId", "parentId", "children"], additionalProperties: false } },
  { name: "board_collapse_block", description: "Collapse or expand child blocks.", inputSchema: { type: "object", properties: { docId: { type: "string" }, parentId: { type: "string" }, collapsed: { type: "boolean" } }, required: ["docId", "parentId"], additionalProperties: false } },
  { name: "board_children", description: "List child ids of an expanded block.", inputSchema: { type: "object", properties: { docId: { type: "string" }, parentId: { type: "string" } }, required: ["docId", "parentId"], additionalProperties: false } },
  { name: "analysis_start", description: "Analyze board scope against code and hypotheses.", inputSchema: { type: "object", properties: { docId: { type: "string" }, focusId: { type: "string" }, rootObjectIds: { type: "array", items: { type: "string" } } }, required: ["docId"], additionalProperties: false } },
  { name: "analysis_findings", description: "Read findings for an analysis run.", inputSchema: { type: "object", properties: { runId: { type: "string" } }, required: ["runId"], additionalProperties: false } },
  { name: "analysis_apply", description: "Write analysis findings to the board as issues.", inputSchema: { type: "object", properties: { docId: { type: "string" }, runId: { type: "string" } }, required: ["docId", "runId"], additionalProperties: false } },
  { name: "analysis_apply_refs", description: "Auto-resolve and persist codeRefs for analyzed blocks.", inputSchema: { type: "object", properties: { docId: { type: "string" }, rootObjectIds: { type: "array", items: { type: "string" } } }, required: ["docId"], additionalProperties: false } },
 { name: "analysis_diff", description: "Compare findings between two analysis runs.", inputSchema: { type: "object", properties: { fromRun: { type: "string" }, toRun: { type: "string" } }, required: ["fromRun", "toRun"], additionalProperties: false } },
  { name: "analysis_cancel", description: "Cancel an analysis run.", inputSchema: { type: "object", properties: { runId: { type: "string" } }, required: ["runId"], additionalProperties: false } },
  { name: "board_code_resolve", description: "Resolve a block text to code symbol candidates.", inputSchema: { type: "object", properties: { docId: { type: "string" }, parentId: { type: "string" }, query: { type: "string" } }, required: ["docId", "parentId"], additionalProperties: false } },
];


const ruleApproveTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const ruleId = str(args, "ruleId");
  approveRule(context.db, ruleId);
  return { rule: getRule(context.db, ruleId) };
};
const ruleDismissTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const ruleId = str(args, "ruleId");
  dismissRule(context.db, ruleId);
  return { rule: getRule(context.db, ruleId) };
};
const ruleReopenTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const ruleId = str(args, "ruleId");
  reopenRule(context.db, ruleId);
  return { rule: getRule(context.db, ruleId) };
};


const ruleGenerateTestTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const rule = getRule(context.db, str(args, "ruleId"));
  if (!rule) throw new Error("rule not found");
  return { proposal: generateTestProposal(context.db, rule) };
};
const ruleApplyTestTool: IHandler = async (context, args) => {
  if (!context.db || !context.codeRoots?.[0]) throw new Error("db and codeRoots required");
  const proposal = getTestProposal(context.db, str(args, "proposalId"));
  if (!proposal) throw new Error("proposal not found");
  return applyTestProposal(context.db, proposal, context.codeRoots[0], args.approve === true);
};

const businessRuleCompareTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const docA = str(args, "docA");
  const docB = str(args, "docB");
  return compareRules(context.db, docA, docB);
};
const testCoverageTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  return { ...suiteCoverage(context.db, docIdOf(args)), lines: context.codeRoots?.[0] ? readLineCoverage(context.codeRoots[0]) : { file: null, files: [] } };
};

const RULE_SCHEMAS: IToolDefinition[] = [
 { name: "business_rule_compare", description: "Compare business rules between two documents.", inputSchema: { type: "object", properties: { docA: { type: "string" }, docB: { type: "string" } }, required: ["docA", "docB"], additionalProperties: false } },
 { name: "test_coverage", description: "Return suite and linked-test coverage.", inputSchema: { type: "object", properties: { docId: { type: "string" } }, required: ["docId"], additionalProperties: false } },
  { name: "business_rule_list", description: "List business rules for a board.", inputSchema: { type: "object", properties: { docId: { type: "string" } }, required: ["docId"], additionalProperties: false } },
  { name: "business_rule_extract", description: "Extract explicit business rules from blocks.", inputSchema: { type: "object", properties: { docId: { type: "string" }, rootObjectIds: { type: "array", items: { type: "string" } } }, required: ["docId"], additionalProperties: false } },
  { name: "business_rule_approve", description: "Approve a business rule.", inputSchema: { type: "object", properties: { ruleId: { type: "string" } }, required: ["ruleId"], additionalProperties: false } },
  { name: "business_rule_dismiss", description: "Dismiss a business rule.", inputSchema: { type: "object", properties: { ruleId: { type: "string" } }, required: ["ruleId"], additionalProperties: false } },
  { name: "business_rule_reopen", description: "Reopen an approved business rule.", inputSchema: { type: "object", properties: { ruleId: { type: "string" } }, required: ["ruleId"], additionalProperties: false } },
  { name: "business_rule_run", description: "Run linked tests for a business rule.", inputSchema: { type: "object", properties: { ruleId: { type: "string" } }, required: ["ruleId"], additionalProperties: false } },
  { name: "test_index_refresh", description: "Refresh the test index from code roots.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "business_rule_generate_test", description: "Generate a Vitest test proposal for a rule.", inputSchema: { type: "object", properties: { ruleId: { type: "string" } }, required: ["ruleId"], additionalProperties: false } },
  { name: "business_rule_apply_test", description: "Apply a test proposal only when explicitly approved.", inputSchema: { type: "object", properties: { proposalId: { type: "string" }, approve: { type: "boolean" } }, required: ["proposalId"], additionalProperties: false } },
  { name: "test_results", description: "List test links and runs for a rule.", inputSchema: { type: "object", properties: { ruleId: { type: "string" } }, required: ["ruleId"], additionalProperties: false } },
];

const setCodeRefsTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const objectIds = Array.isArray(args.objectIds) ? args.objectIds.filter((value): value is string => typeof value === "string" && value.length > 0) : [];
  const codeRefs = Array.isArray(args.codeRefs) ? args.codeRefs.filter((value): value is string => typeof value === "string" && value.trim().length > 0).map(value => value.trim()) : [];
  if (objectIds.length === 0 || codeRefs.length === 0) throw new Error("objectIds and non-empty codeRefs required");
  if (context.codeRoots?.length) {
    for (const ref of codeRefs) {
      const path = ref.split("#")[0]!;
      if (!context.codeRoots.some(root => { try { return require("node:fs").existsSync(require("node:path").resolve(root, path)); } catch { return false; } })) {
        throw new Error(`codeRef file not found: ${path}`);
      }
    }
  }
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, current => {
    const next = structuredClone(current ?? emptySnapshot());
    for (const id of objectIds) {
      const object = next.doc.objects[id];
      if (!object) continue;
      object.provenance = { ...(object.provenance ?? { state: "proposed", source: "user" }), codeRefs, updatedAt: Date.now() };
    }
    return next;
  });
  context.noteWrite?.(docId, result.rev);
  return { rev: result.rev, objectIds, codeRefs };
};

const createSectionsTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const sections = Array.isArray(args.sections) ? args.sections.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object")) : [];
  if (sections.length === 0) throw new Error("sections required");
  const groups = sections.map((section, index) => ({ id: typeof section.id === "string" ? section.id : undefined, title: String(section.title ?? `Section ${index + 1}`), objectIds: Array.isArray(section.objectIds) ? section.objectIds.filter((id): id is string => typeof id === "string") : [] }));
  assertUniqueGroupObjects(groups);
  context.beginWrite?.(docId);
  const made: string[] = [];
  const result = await context.board.write(docId, current => {
    const next = structuredClone(current ?? emptySnapshot());
    for (const [index, section] of sections.entries()) {
      const ids = Array.isArray(section.objectIds) ? section.objectIds.filter((id): id is string => typeof id === "string" && Boolean(next.doc.objects[id])) : [];
      if (ids.length === 0) continue;
      if (ids.some(id => next.doc.objects[id]?.kind === "section")) throw new Error("section objects cannot be nested");
      const boxes = ids.map(id => ({ position: next.positions[id], size: next.doc.sizes[id] })).filter((item): item is { position: { x: number; y: number }; size: { width: number; height: number } } => Boolean(item.position && item.size));
      if (boxes.length === 0) continue;
      const left = Math.min(...boxes.map(item => item.position.x)) - 48;
      const top = Math.min(...boxes.map(item => item.position.y)) - 72;
      const right = Math.max(...boxes.map(item => item.position.x + item.size.width)) + 48;
      const bottom = Math.max(...boxes.map(item => item.position.y + item.size.height)) + 48;
      for (const [otherId, other] of Object.entries(next.doc.objects)) {
        if (other.kind !== "section") continue;
        const op = next.positions[otherId]; const os = next.doc.sizes[otherId];
        if (!op || !os) continue;
        const overlaps = left < op.x + os.width && right > op.x && top < op.y + os.height && bottom > op.y;
        if (overlaps) throw new Error(`section overlaps existing section: ${otherId}`);
      }
      const base = typeof section.id === "string" && section.id ? section.id : `section-${index + 1}`;
      let id = base;
      let suffix = 2;
      while (next.doc.objects[id]) id = `${base}-${suffix++}`;
      next.doc.objects[id] = { id, kind: "section", text: String(section.title ?? `Section ${index + 1}`), color: "shape-white" };
      next.doc.sizes[id] = { width: right - left, height: bottom - top };
      next.positions[id] = { x: left, y: top };
      next.doc.order.unshift(id);
      made.push(id);
    }
    next.doc.tabs = made.map((id, index) => ({ id, title: groups[index]?.title ?? id, objectIds: groups[index]?.objectIds.filter(objectId => next.doc.objects[objectId] && next.doc.objects[objectId]!.kind !== "section") ?? [] }));
    return next;
  });
  context.noteWrite?.(docId, result.rev);
  if (context.db && made[0]) setActiveTab(context.db, docId, made[0]);
  return { rev: result.rev, sectionIds: made };
};

const splitSectionsTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const sections = Array.isArray(args.sections) ? args.sections.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object")) : [];
  if (sections.length === 0) throw new Error("sections required");
  const groups = sections.map((section, index) => ({
    id: typeof section.id === "string" ? section.id : undefined,
    title: String(section.title ?? `Section ${index + 1}`),
    objectIds: Array.isArray(section.objectIds) ? section.objectIds.filter((id): id is string => typeof id === "string") : [],
  }));
  const columns = typeof args.columns === "number" ? args.columns : undefined;
  const gap = typeof args.gap === "number" ? args.gap : undefined;
  const replaceSectionIds = Array.isArray(args.replaceSectionIds) ? args.replaceSectionIds.filter((id): id is string => typeof id === "string") : undefined;
  context.beginWrite?.(docId);
  let sectionIds: string[] = [];
  let moved: string[] = [];
  const result = await context.board.write(docId, current => {
    const split = splitSections(current ?? emptySnapshot(), groups, { columns, gap, replaceSectionIds });
    sectionIds = split.sectionIds;
    moved = split.moved;
    split.snapshot.doc.tabs = sectionIds.map((id, index) => ({ id, title: groups[index]?.title ?? id, objectIds: groups[index]?.objectIds.filter(objectId => split.snapshot.doc.objects[objectId] && split.snapshot.doc.objects[objectId]!.kind !== "section") ?? [] }));
    return split.snapshot;
  });
  context.noteWrite?.(docId, result.rev);
  if (context.db && sectionIds[0]) setActiveTab(context.db, docId, sectionIds[0]);
  return { rev: result.rev, sectionIds, moved };
};

const tabsListTool: IHandler = async (context, args) => {
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const reconciled = reconcileTabs(snapshot);
  return { tabs: snapshot.doc.tabs?.length ? reconciled.tabs : listTabs(snapshot), diagnostics: reconciled.diagnostics };
};
const tabContextTool: IHandler = async (context, args) => {
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const definitions = snapshot.doc.tabs?.length ? reconcileTabs(snapshot).tabs : listTabs(snapshot);
  const requested = typeof args.tabId === "string" ? args.tabId : undefined;
  let tabId = requested === "all" ? null : requested ?? (context.db ? getActiveTab(context.db, docId) : null);
  if (tabId && !definitions.some(tab => tab.id === tabId)) {
    if (requested) throw new Error("requested_tab_not_found");
    tabId = null;
    if (context.db) setActiveTab(context.db, docId, null);
  }
  return tabContext(snapshot, tabId, definitions);
};
const tabActivateTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const docId = docIdOf(args);
  const tabId = typeof args.tabId === "string" ? args.tabId : null;
  const read = await context.board.read(docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  if (tabId) {
    const tabs = snapshot.doc.tabs?.length ? reconcileTabs(snapshot).tabs : listTabs(snapshot);
    if (!tabs.some(tab => tab.id === tabId)) throw new Error("requested_tab_not_found");
  }
  const expectedVersion = typeof args.expectedVersion === "number" ? args.expectedVersion : undefined;
  const state = setActiveTab(context.db, docId, tabId, expectedVersion);
  await emitTabEvent(context, docId, tabId, state.version, state.eventId);
  return { ok: true, docId, docTitle: snapshot.doc.title, tabId, version: state.version, eventId: state.eventId };
};
const unsplitTabsTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, current => {
    const next = structuredClone(current ?? read.snapshot ?? emptySnapshot());
    next.doc.tabs = [];
    return next;
  });
  context.noteWrite?.(docId, result.rev);
  if (context.db) setActiveTab(context.db, docId, null);
  return { ok: true, rev: result.rev, tabs: [] };
};
const autoSplitTabsTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const groups = clusterTabs(snapshot, typeof args.maxObjectsPerTab === "number" ? args.maxObjectsPerTab : 40);
  const tabs = groups.map((group, index) => ({ id: group.id ?? `tab-${index + 1}`, title: group.title, objectIds: group.objectIds, kind: "domain" as const, createdBy: "auto-split" as const }));
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, current => {
    const next = structuredClone(current ?? snapshot);
    next.doc.tabs = tabs;
    return next;
  });
  context.noteWrite?.(docId, result.rev);
  if (context.db) setActiveTab(context.db, docId, tabs[0]?.id ?? null);
  return { ok: true, rev: result.rev, tabs };
};

const openWorkflowTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const request = str(args, "request");
  const mode = typeof args.mode === "string" ? args.mode : "auto";
  const read = await context.board.read(docId);
  const snapshot = structuredClone(read.snapshot ?? emptySnapshot());
  const resolution = resolveWorkflowIntent(snapshot, request);
  if (resolution.action === "invalid") throw new Error(`invalid_intent: ${resolution.reason}`);
  if (resolution.action === "needs_choice") return { action: "needs_choice", candidates: resolution.candidates.map(c => ({ tabId: c.tab.id, title: c.tab.title, score: c.score, matchedTerms: c.matchedTerms })) };
  if (resolution.action === "open") {
    const state = context.db ? setActiveTab(context.db, docId, resolution.tab.id) : null;
    await emitTabEvent(context, docId, resolution.tab.id, state?.version, state?.eventId);
    return { action: "opened", docId, docTitle: snapshot.doc.title, tabId: resolution.tab.id, title: resolution.tab.title, score: resolution.score, matchedBy: resolution.matchedBy, context: workflowContext(snapshot, resolution.tab.id) };
  }
  if (mode === "open") throw new Error("workflow_not_found");
  if (resolution.objectIds.length === 0) {
    const matchedTemplate = findTemplateForRequest(request, process.cwd());
    if (matchedTemplate) {
      const templated = instantiateTemplate(snapshot, matchedTemplate, {}, { sourceRev: read.rev });
      context.beginWrite?.(docId);
      const written = await context.board.write(docId, () => templated.snapshot);
      context.noteWrite?.(docId, written.rev);
      if (context.db) setActiveTab(context.db, docId, templated.tabId);
      await emitTabEvent(context, docId, templated.tabId);
      return { action: "created", docId, docTitle: snapshot.doc.title, tabId: templated.tabId, title: templated.title, objectIds: templated.objectIds, templateId: matchedTemplate.id, templateVersion: matchedTemplate.version, rev: written.rev, context: workflowContext(templated.snapshot, templated.tabId) };
    }
  }
  const tab = createWorkflowTab(snapshot, {
    title: resolution.title,
    aliases: resolution.matchedTerms,
    description: request,
    objectIds: resolution.objectIds,
    parentTabIds: resolution.parentTabIds,
    clone: args.clone === true,
    kind: args.createKind === "diagram" ? "diagram" : "workflow",
    createdBy: "agent",
  });
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, () => snapshot);
  context.noteWrite?.(docId, result.rev);
  const state = context.db ? setActiveTab(context.db, docId, tab.id) : null;
  await emitTabEvent(context, docId, tab.id, state?.version, state?.eventId);
  return { action: "created", docId, docTitle: snapshot.doc.title, tabId: tab.id, title: tab.title, objectIds: tab.objectIds, rev: result.rev, context: workflowContext(snapshot, tab.id) };
};
const workflowCreateTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const snapshot = structuredClone(read.snapshot ?? emptySnapshot());
  const fromTabs = Array.isArray(args.cloneFromTabIds) ? args.cloneFromTabIds.filter((id): id is string => typeof id === "string") : [];
  const tabs = snapshot.doc.tabs ?? [];
  const objectIds = [...new Set([...(Array.isArray(args.objectIds) ? args.objectIds.filter((id): id is string => typeof id === "string") : []), ...fromTabs.flatMap(id => tabs.find(tab => tab.id === id)?.objectIds ?? [])])];
  const tab = createWorkflowTab(snapshot, {
    title: str(args, "title"),
    aliases: Array.isArray(args.aliases) ? args.aliases.map(String) : [],
    description: typeof args.description === "string" ? args.description : undefined,
    tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
    objectIds,
    parentTabIds: fromTabs,
    clone: args.clone === true,
    kind: args.kind === "diagram" ? "diagram" : "workflow",
    createdBy: "agent",
  });
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, () => snapshot);
  context.noteWrite?.(docId, result.rev);
  const state = context.db ? setActiveTab(context.db, docId, tab.id) : null;
  await emitTabEvent(context, docId, tab.id, state?.version, state?.eventId);
  return { ok: true, docId, docTitle: snapshot.doc.title, rev: result.rev, tab, tabId: tab.id, context: workflowContext(snapshot, tab.id) };
};
const workflowsListTool: IHandler = async (context, args) => {
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const tabs = snapshot.doc.tabs ?? [];
  return { workflows: tabs.filter(tab => tab.kind === "workflow" || tab.kind === "diagram").map(tab => ({ ...tab, context: workflowContext(snapshot, tab.id).stats })) };
};

const boardIdentityTool: IHandler = async (context, args) => {
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const activeBoard = context.db ? getActiveBoard(context.db) : null;
  return {
    tenantId: context.tenantId ?? null,
    docId,
    title: snapshot.doc.title,
    rev: read.rev,
    allowedDocs: context.allowedDocs ?? [],
    activeBoard,
  };
};
const actionsListTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  return { actions: listAgentActions(context.db, docIdOf(args), Number(args.limit ?? 50)) };
};
const actionGetTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const action = getAgentAction(context.db, str(args, "actionId"));
  if (!action) throw new Error("action_not_found");
  return { action };
};
const actionUndoTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  if (!context.db) throw new Error("BRIDGE_DB required");
  if (args.confirm !== true) throw new Error("confirm: true required for undo");
  return undoAgentAction({ db: context.db, board: context.board, actionId: str(args, "actionId") });
};


const approvalListTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  return { approvals: listApprovals(context.db, docIdOf(args)) };
};
const approvalResolveTool: IHandler = async (context, args) => {
  if (!context.allowApprovals) throw new Error("approval_requires_human");
  if (!context.db) throw new Error("BRIDGE_DB required");
  const decision = args.decision === "deny" ? "deny" : "approve";
  return { approval: resolveApproval(context.db, str(args, "approvalId"), decision, context.ownerId ?? "human") };
};


const leaseAcquireTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  return { lease: acquireLease(context.db, {
    docId: docIdOf(args),
    tabId: str(args, "tabId"),
    ownerId: typeof args.ownerId === "string" ? args.ownerId : context.ownerId ?? "mcp-agent",
    ttlSec: typeof args.ttlSec === "number" ? args.ttlSec : undefined,
  }) };
};
const leaseRenewTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  return { lease: renewLease(context.db, {
    docId: docIdOf(args),
    tabId: str(args, "tabId"),
    ownerId: typeof args.ownerId === "string" ? args.ownerId : context.ownerId ?? "mcp-agent",
    leaseId: typeof args.leaseId === "string" ? args.leaseId : undefined,
    ttlSec: typeof args.ttlSec === "number" ? args.ttlSec : undefined,
  }) };
};
const leaseReleaseTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  return releaseLease(context.db, {
    docId: docIdOf(args),
    tabId: str(args, "tabId"),
    ownerId: typeof args.ownerId === "string" ? args.ownerId : context.ownerId ?? "mcp-agent",
    leaseId: typeof args.leaseId === "string" ? args.leaseId : undefined,
  });
};
const leaseListTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  return { leases: listLeases(context.db, docIdOf(args)) };
};


const tabMemoryUpdateTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const tabId = str(args, "tabId");
  const read = await context.board.read(docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const expectedRev = typeof args.expectedRev === "number" ? args.expectedRev : undefined;
  if (expectedRev !== undefined && expectedRev !== read.rev) throw new Error(`rev_conflict: expected ${expectedRev}, current ${read.rev}`);
  const patch: Record<string, unknown> = {};
  if (typeof args.summary === "string") patch.summary = args.summary;
  for (const key of ["openQuestions", "decisions", "changedFiles", "linkedTests", "linkedRules", "analysisRunIds", "verified", "unknowns"]) {
    if (Array.isArray(args[key])) patch[key] = args[key].filter((value): value is string => typeof value === "string");
  }
  const next = updateTabMemory(snapshot, tabId, patch, read.rev);
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, () => next);
  context.noteWrite?.(docId, result.rev);
  return { ok: true, rev: result.rev, tab: next.doc.tabs?.find(tab => tab.id === tabId) };
};


const decisionListTool: IHandler = async (_context, args) => ({
  decisions: listDecisions(typeof args.query === "string" ? args.query : undefined, process.env.ST3_DECISIONS_DIR ?? process.cwd()),
});
const decisionGetTool: IHandler = async (_context, args) => {
  const decision = getDecision(str(args, "id"), process.env.ST3_DECISIONS_DIR ?? process.cwd());
  if (!decision) throw new Error("decision_not_found");
  return { decision };
};
const decisionRecordTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const decision = recordDecision({
    title: str(args, "title"),
    reason: str(args, "reason"),
    status: "accepted",
    decidedBy: context.ownerId ?? "agent",
    scope: Array.isArray(args.scope) ? args.scope.map(String) : [],
    alternatives: Array.isArray(args.alternatives) ? args.alternatives.map(String) : [],
    consequences: Array.isArray(args.consequences) ? args.consequences.map(String) : [],
    evidence: Array.isArray(args.evidence) ? args.evidence.map(String) : [],
  }, process.env.ST3_DECISIONS_DIR ?? process.cwd());
  return { decision };
};


const templateListTool: IHandler = async (_context, args) => ({
  templates: listTemplates({
    query: typeof args.query === "string" ? args.query : undefined,
    category: typeof args.category === "string" ? args.category : undefined,
    tag: typeof args.tag === "string" ? args.tag : undefined,
    root: process.cwd(),
  }),
});
const templateGetTool: IHandler = async (_context, args) => {
  const template = getTemplate(str(args, "templateId"), process.cwd());
  if (!template) throw new Error("template_not_found");
  return { template };
};
const templatePreviewTool: IHandler = async (_context, args) => {
  const template = getTemplate(str(args, "templateId"), process.cwd());
  if (!template) throw new Error("template_not_found");
  const variables = args.variables && typeof args.variables === "object" && !Array.isArray(args.variables) ? args.variables as Record<string, unknown> : {};
  return previewTemplate(template, variables);
};
const templateInstantiateTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const templateId = str(args, "templateId");
  const template = getTemplate(templateId, process.cwd());
  if (!template) throw new Error("template_not_found");
  const variables = args.variables && typeof args.variables === "object" && !Array.isArray(args.variables) ? args.variables as Record<string, unknown> : {};
  const read = await context.board.read(docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const result = instantiateTemplate(snapshot, template, variables, { tabTitle: typeof args.tabTitle === "string" ? args.tabTitle : undefined, sourceRev: read.rev });
  if (args.mode === "new_diagram") {
    const tab = result.snapshot.doc.tabs?.find(item => item.id === result.tabId);
    if (tab) tab.kind = "diagram";
  }
  context.beginWrite?.(docId);
  const written = await context.board.write(docId, () => result.snapshot);
  context.noteWrite?.(docId, written.rev);
  if (context.db) setActiveTab(context.db, docId, result.tabId);
  await emitTabEvent(context, docId, result.tabId);
  return { templateId: template.id, version: template.version, tabId: result.tabId, title: result.title, objectIds: result.objectIds, connectorIds: result.connectorIds, warnings: result.warnings, rev: written.rev };
};


const requireIntegrationClient = (context: IToolContext): IIntegrationClient => {
  if (!context.integrations) throw new Error("integrations_not_configured");
  return context.integrations;
};

const integrationListTool: IHandler = async (context) => {
  const client = requireIntegrationClient(context);
  const [providers, connections] = await Promise.all([
    client.providers(),
    client.listConnections(),
  ]);
  return { providers, connections };
};

const integrationGetTool: IHandler = async (context, args) => {
  const client = requireIntegrationClient(context);
  const connection = await client.getConnection(str(args, "connectionId"));
  if (!connection) throw new Error("connection_not_found");
  return { connection };
};

const integrationMappingListTool: IHandler = async (context, args) => {
  const client = requireIntegrationClient(context);
  return {
    mappings: await client.listMappings({
      docId: typeof args.docId === "string" ? args.docId : undefined,
      connectionId: typeof args.connectionId === "string" ? args.connectionId : undefined,
    }),
  };
};

const integrationSyncStatusTool: IHandler = async (context, args) => {
  const client = requireIntegrationClient(context);
  const docId = typeof args.docId === "string" ? args.docId : undefined;
  const limit = typeof args.limit === "number" ? args.limit : 50;
  const [connections, mappings, events] = await Promise.all([
    client.listConnections(),
    client.listMappings({ docId }),
    client.listEvents(limit),
  ]);
  return {
    connections,
    mappings: mappings.length,
    events,
    pendingEvents: events.filter(event => event.status === "pending").length,
    failedEvents: events.filter(event => event.status === "failed").length,
  };
};

const integrationConnectUrlTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const client = requireIntegrationClient(context);
  return client.oauthStart({
    provider: str(args, "provider"),
    name: typeof args.name === "string" ? args.name : undefined,
    config: args.config && typeof args.config === "object" ? (args.config as Record<string, unknown>) : undefined,
  });
};

const integrationDisconnectTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const client = requireIntegrationClient(context);
  await client.disconnect(str(args, "connectionId"));
  return { ok: true };
};

const integrationCreateIssueTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const client = requireIntegrationClient(context);
  const docId = docIdOf(args);
  const input: Parameters<IIntegrationClient["createIssue"]>[0] = {
    connectionId: str(args, "connectionId"),
    docId,
    title: str(args, "title"),
    body: typeof args.body === "string" ? args.body : undefined,
    labels: Array.isArray(args.labels) ? args.labels.map(String) : undefined,
    url: typeof args.url === "string" ? args.url : undefined,
    localType: typeof args.localType === "string" ? args.localType : undefined,
    localId: typeof args.localId === "string" ? args.localId : undefined,
    idempotencyKey: typeof args.idempotencyKey === "string" ? args.idempotencyKey : undefined,
  };
  if (typeof args.tabId === "string") input.tabId = args.tabId;
  return client.createIssue(input);
};

const integrationLinkIssueTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const client = requireIntegrationClient(context);
  const mapping = await client.linkMapping({
    connectionId: str(args, "connectionId"),
    docId: docIdOf(args),
    tabId: typeof args.tabId === "string" ? args.tabId : undefined,
    localType: typeof args.localType === "string" ? args.localType : "object",
    localId: str(args, "localId"),
    externalType: typeof args.externalType === "string" ? args.externalType : "issue",
    externalId: str(args, "externalId"),
    externalKey: typeof args.externalKey === "string" ? args.externalKey : undefined,
    externalUrl: typeof args.externalUrl === "string" ? args.externalUrl : undefined,
    title: typeof args.title === "string" ? args.title : undefined,
    status: typeof args.status === "string" ? args.status : undefined,
  });
  return { mapping };
};

const integrationSyncIssueTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const client = requireIntegrationClient(context);
  return client.syncIssue({
    mappingId: str(args, "mappingId"),
    status: typeof args.status === "string" ? args.status : undefined,
    comment: typeof args.comment === "string" ? args.comment : undefined,
  });
};

const integrationPublishReportTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const client = requireIntegrationClient(context);
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const tabId = typeof args.tabId === "string" ? args.tabId : null;
  const report = buildTabReport(snapshot, tabId, typeof args.title === "string" ? args.title : undefined);
  return client.publishReport({
    connectionId: str(args, "connectionId"),
    docId,
    tabId: tabId ?? undefined,
    title: report.title,
    body: report.markdown,
    parentId: typeof args.parentId === "string" ? args.parentId : undefined,
    localId: typeof args.localId === "string" ? args.localId : undefined,
  });
};

const integrationNotifyTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const client = requireIntegrationClient(context);
  return client.notify({
    connectionId: str(args, "connectionId"),
    docId: typeof args.docId === "string" ? args.docId : undefined,
    text: str(args, "text"),
    url: typeof args.url === "string" ? args.url : undefined,
    level: args.level === "warning" || args.level === "critical" ? args.level : "info",
    actions: Array.isArray(args.actions)
      ? args.actions.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object")).map(item => ({
          id: String(item.id ?? "action"),
          label: String(item.label ?? "Open"),
          url: typeof item.url === "string" ? item.url : undefined,
        }))
      : undefined,
    idempotencyKey: typeof args.idempotencyKey === "string" ? args.idempotencyKey : undefined,
  });
};


const widgetCreateTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const type = assertWidgetType(args.type);
  const data = args.data && typeof args.data === "object" ? (args.data as Record<string, unknown>) : {};
  const tabId = typeof args.tabId === "string"
    ? args.tabId
    : context.db
      ? getActiveTab(context.db, docId)
      : null;
  const read = await context.board.read(docId);
  const snapshot = structuredClone(read.snapshot ?? emptySnapshot());
  const object = createWidgetObject(snapshot, {
    type,
    title: typeof args.title === "string" ? args.title : undefined,
    text: typeof args.text === "string" ? args.text : undefined,
    data,
    x: typeof args.x === "number" ? args.x : undefined,
    y: typeof args.y === "number" ? args.y : undefined,
    width: typeof args.width === "number" ? args.width : undefined,
    height: typeof args.height === "number" ? args.height : undefined,
    tabId,
    ports: Array.isArray(args.ports) ? args.ports.filter((port): port is { id: string; x: number; y: number; label?: string } => Boolean(port && typeof port === "object" && typeof (port as { id?: unknown }).id === "string" && typeof (port as { x?: unknown }).x === "number" && typeof (port as { y?: unknown }).y === "number")) : undefined,
  });
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, () => snapshot);
  context.noteWrite?.(docId, result.rev);
  return { ok: true, rev: result.rev, objectId: object.id, widget: object.widget };
};

const widgetUpdateTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const snapshot = structuredClone(read.snapshot ?? emptySnapshot());
  const object = updateWidgetObject(snapshot, str(args, "objectId"), {
    type: typeof args.type === "string" ? assertWidgetType(args.type) : undefined,
    title: typeof args.title === "string" ? args.title : undefined,
    text: typeof args.text === "string" ? args.text : undefined,
    data: args.data && typeof args.data === "object" ? (args.data as Record<string, unknown>) : undefined,
    width: typeof args.width === "number" ? args.width : undefined,
    height: typeof args.height === "number" ? args.height : undefined,
    ports: Array.isArray(args.ports) ? args.ports.filter((port): port is { id: string; x: number; y: number; label?: string } => Boolean(port && typeof port === "object" && typeof (port as { id?: unknown }).id === "string" && typeof (port as { x?: unknown }).x === "number" && typeof (port as { y?: unknown }).y === "number")) : undefined,
  });
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, () => snapshot);
  context.noteWrite?.(docId, result.rev);
  return { ok: true, rev: result.rev, objectId: object.id, widget: object.widget };
};

const widgetGetTool: IHandler = async (context, args) => {
  const docId = docIdOf(args);
  const objectId = str(args, "objectId");
  const read = await context.board.read(docId);
  const object = read.snapshot?.doc.objects[objectId];
  if (!object) throw new Error("widget_not_found");
  if (object.kind !== "widget") throw new Error("object_is_not_widget");
  return { objectId, widget: object.widget, object };
};

const widgetInsertRowsTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const rows = Array.isArray(args.rows)
    ? args.rows.filter((row): row is Record<string, unknown> => Boolean(row && typeof row === "object"))
    : [];
  const read = await context.board.read(docId);
  const snapshot = structuredClone(read.snapshot ?? emptySnapshot());
  const object = insertWidgetRows(snapshot, str(args, "objectId"), rows);
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, () => snapshot);
  context.noteWrite?.(docId, result.rev);
  return { ok: true, rev: result.rev, rows: Array.isArray(object.widget?.data.rows) ? object.widget?.data.rows.length : 0 };
};

const widgetSetSourceTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const snapshot = structuredClone(read.snapshot ?? emptySnapshot());
  const rawSource = args.source && typeof args.source === "object" && !Array.isArray(args.source)
    ? { ...(args.source as Record<string, unknown>), docId }
    : args.source;
  const object = setWidgetSource(snapshot, str(args, "objectId"), rawSource, context.db);
  context.beginWrite?.(docId);
  const result = await context.board.write(docId, () => snapshot);
  context.noteWrite?.(docId, result.rev);
  return { ok: true, rev: result.rev, source: object.widget?.data.source };
};

const widgetExportTool: IHandler = async (context, args) => {
  const docId = docIdOf(args);
  const objectId = str(args, "objectId");
  const format = args.format === "csv" || args.format === "mermaid" ? args.format : "markdown";
  const read = await context.board.read(docId);
  const object = read.snapshot?.doc.objects[objectId];
  if (!object) throw new Error("widget_not_found");
  return { objectId, format, content: exportWidget(object, format) };
};


const libraryListTool: IHandler = async (_context, args) => ({
  packs: listLibraryPacks().map(pack => ({
    id: pack.id, title: pack.title, category: pack.category, tags: pack.tags ?? [], items: pack.items.length,
  })),
  items: listLibraryItems({
    query: typeof args.query === "string" ? args.query : undefined,
    pack: typeof args.pack === "string" ? args.pack : undefined,
    tag: typeof args.tag === "string" ? args.tag : undefined,
  }),
});

const libraryGetTool: IHandler = async (_context, args) => {
  const found = getLibraryItem(str(args, "itemId"));
  if (!found) throw new Error("library_item_not_found");
  return found;
};

const libraryInsertTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const snapshot = structuredClone(read.snapshot ?? emptySnapshot());
  const tabId = typeof args.tabId === "string"
    ? args.tabId
    : context.db
      ? getActiveTab(context.db, docId)
      : null;
  const result = insertLibraryItem(snapshot, str(args, "itemId"), {
    x: typeof args.x === "number" ? args.x : undefined,
    y: typeof args.y === "number" ? args.y : undefined,
    tabId,
  });
  context.beginWrite?.(docId);
  const written = await context.board.write(docId, () => snapshot);
  context.noteWrite?.(docId, written.rev);
  return { ok: true, rev: written.rev, ...result };
};

const libraryCreateFromSelectionTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const docId = docIdOf(args);
  const read = await context.board.read(docId);
  const objectIds = Array.isArray(args.objectIds) ? args.objectIds.map(String) : [];
  const item = createLibraryItemFromSelection(
    read.snapshot ?? emptySnapshot(),
    objectIds,
    str(args, "title"),
    Array.isArray(args.tags) ? args.tags.map(String) : [],
  );
  const save = args.save !== false;
  if (save) saveProjectLibraryItem(item);
  return { item, saved: save };
};

const libraryDeleteTool: IHandler = async (context, args) => {
  if (!context.allowWrite) throw new Error("writes disabled");
  const itemId = str(args, "itemId");
  const existing = getLibraryItem(itemId);
  const builtin = Boolean(existing && existing.pack.id !== "project");
  const deleted = deleteProjectLibraryItem(itemId);
  return {
    ok: true,
    deleted,
    reason: deleted ? undefined : builtin ? "builtin_protected" : "not_found",
  };
};


const presentStartTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const docId = docIdOf(args);
  const tabId = typeof args.tabId === "string" ? args.tabId : getActiveTab(context.db, docId) ?? "";
  if (!tabId) throw new Error("tab_not_found");
  const snapshot = (await context.board.read(docId)).snapshot;
  const tab = snapshot?.doc.tabs?.find(entry => entry.id === tabId);
  if (snapshot?.doc.tabs?.length && !tab) throw new Error("tab_not_found");
  const existing = getPresentSession(context.db, docId);
  const presenterId = context.ownerId ?? "agent";
  if (existing && existing.presenterId !== presenterId) throw new Error("present_session_owned_by_another");
  const started = startPresentSession(context.db, {
    docId,
    tabId,
    presenterId,
    presenterName: typeof args.presenterName === "string" ? args.presenterName : "Agent",
    mode: args.mode === "follow-agent" ? "follow-agent" : "presenter",
    ttlMs: typeof args.ttlMs === "number" ? args.ttlMs : undefined,
  });
  await emitBridgeEvent(context, { type: "present.start", docId, tabId, session: started.session });
  return { ok: true, session: started.session, presenterToken: started.presenterToken };
};

const presentStopTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const docId = docIdOf(args);
  const existing = getPresentSession(context.db, docId);
  const token = typeof args.presenterToken === "string" ? args.presenterToken : "";
  if (existing && existing.presenterId !== (context.ownerId ?? "agent") && !(token && verifyPresenterToken(context.db, docId, token))) {
    throw new Error("presenter_mismatch");
  }
  stopPresentSession(context.db, docId);
  await emitBridgeEvent(context, { type: "present.stop", docId, tabId: null });
  return { ok: true };
};

const presentFocusTool: IHandler = async (context, args) => {
  if (!context.db) throw new Error("BRIDGE_DB required");
  const docId = docIdOf(args);
  const current = getPresentSession(context.db, docId);
  if (!current) throw new Error("present_session_not_found");
  const token = typeof args.presenterToken === "string" ? args.presenterToken : "";
  if (current.presenterId !== (context.ownerId ?? "agent") && !(token && verifyPresenterToken(context.db, docId, token))) {
    throw new Error("presenter_mismatch");
  }
  const read = await context.board.read(docId);
  const requested = Array.isArray(args.objectIds) ? args.objectIds.map(String).slice(0, 50) : [];
  const objectIds = requested.filter(id => Boolean(read.snapshot?.doc.objects[id]));
  if (requested.length && objectIds.length !== requested.length) throw new Error("present_focus_object_not_found");
  const active = getActiveTab(context.db, docId);
  if (active && read.snapshot?.doc.tabs?.length) {
    const tab = read.snapshot.doc.tabs.find(entry => entry.id === active);
    const allowed = new Set(tab?.objectIds ?? []);
    if (allowed.size && objectIds.some(id => !allowed.has(id))) throw new Error("present_focus_object_not_in_tab");
  }
  const session = updatePresentSession(context.db, docId, { spotlightObjectIds: objectIds });
  if (!session) throw new Error("present_session_not_found");
  await emitBridgeEvent(context, { type: "present.spotlight", docId, tabId: session.tabId, objectIds });
  return { ok: true, session };
};

const followTool: IHandler = async (context, args) => {
  const docId = docIdOf(args);
  const target = args.target === "user" ? "user" : "agent";
  await emitBridgeEvent(context, { type: "present.follow", docId, tabId: null, target });
  const session = context.db ? getPresentSession(context.db, docId) : null;
  return { ok: true, target, session };
};

const HANDLERS: Record<string, IHandler> = {
  board_guide: guide,
  board_present_start: presentStartTool,
  board_present_stop: presentStopTool,
  board_present_focus: presentFocusTool,
  board_follow: followTool,
  library_list: libraryListTool,
  library_get: libraryGetTool,
  library_insert: libraryInsertTool,
  library_create_from_selection: libraryCreateFromSelectionTool,
  library_delete: libraryDeleteTool,
  board_widget_create: widgetCreateTool,
  board_widget_update: widgetUpdateTool,
  board_widget_get: widgetGetTool,
  board_widget_insert_rows: widgetInsertRowsTool,
  board_widget_set_source: widgetSetSourceTool,
  board_widget_export: widgetExportTool,
  integration_list: integrationListTool,
  integration_get: integrationGetTool,
  integration_mapping_list: integrationMappingListTool,
  integration_sync_status: integrationSyncStatusTool,
  integration_connect_url: integrationConnectUrlTool,
  integration_disconnect: integrationDisconnectTool,
  integration_create_issue: integrationCreateIssueTool,
  integration_link_issue: integrationLinkIssueTool,
  integration_sync_issue: integrationSyncIssueTool,
  integration_publish_report: integrationPublishReportTool,
  integration_notify: integrationNotifyTool,
 board_open_workflow: openWorkflowTool,
 board_workflow_create: workflowCreateTool,
 board_workflows_list: workflowsListTool,
  board_plan_read: planRead,
  board_outline: outline,
  board_draw: draw,
  board_diagram: diagramTool,
  board_connect: connectTool,
  board_align: alignTool,
  board_patch_parts: patchPartsTool,
 board_create_sections: createSectionsTool,
 board_split_sections: splitSectionsTool,
 board_tabs_list: tabsListTool,
 board_tab_context: tabContextTool,
 board_tab_activate: tabActivateTool,
 board_identity: boardIdentityTool,
 template_list: templateListTool,
 template_get: templateGetTool,
 template_preview: templatePreviewTool,
 template_instantiate: templateInstantiateTool,
 board_tab_memory_update: tabMemoryUpdateTool,
 decision_list: decisionListTool,
 decision_get: decisionGetTool,
 decision_record: decisionRecordTool,
 board_lease_acquire: leaseAcquireTool,
 board_lease_renew: leaseRenewTool,
 board_lease_release: leaseReleaseTool,
 board_lease_list: leaseListTool,
 board_approval_list: approvalListTool,
 board_approval_resolve: approvalResolveTool,
 board_actions_list: actionsListTool,
 board_action_get: actionGetTool,
 board_action_undo: actionUndoTool,
 board_auto_split_tabs: autoSplitTabsTool,
 board_unsplit_tabs: unsplitTabsTool,
 board_set_code_refs: setCodeRefsTool,
  board_delete_parts: deletePartsTool,
  board_layout: layoutTool,
  board_validate: validateTool,
  board_blocks_apply: applyBlocks,
  board_clear: clear,
  board_issue_status: issueStatusTool,
  board_job_ack: jobAckTool,
  board_job_progress: jobProgressTool,
  board_job_complete: jobCompleteTool,
  board_job_cancel: jobCancelTool,
  board_block_status: blockStatusTool,
  board_proposal_status: proposalStatusTool,
  board_set_status: setStatus,
  board_focus_create: focusCreateTool,
  board_focus_get: focusGetTool,
  board_focus_close: focusCloseTool,
  board_scope_outline: scopeOutlineTool,
  board_scope_validate: scopeValidateTool,
  board_scope_patch: scopePatchTool,
  code_context: codeContextTool,
  board_expand_block: expandBlockTool,
  board_collapse_block: collapseBlockTool,
  board_children: childrenTool,
  board_code_resolve: codeResolveTool,
 test_results: testResultsTool,
 business_rule_compare: businessRuleCompareTool,
 test_coverage: testCoverageTool,
 business_rule_apply_test: ruleApplyTestTool,
 business_rule_generate_test: ruleGenerateTestTool,
 test_index_refresh: testIndexRefreshTool,
 business_rule_run: ruleRunTool,
 business_rule_reopen: ruleReopenTool,
 business_rule_dismiss: ruleDismissTool,
 business_rule_approve: ruleApproveTool,
 business_rule_extract: ruleExtractTool,
 business_rule_list: ruleListTool,
  analysis_cancel: analysisCancelTool,
  analysis_diff: analysisDiffTool,
 analysis_apply_refs: analysisApplyRefsTool,
  analysis_apply: analysisApplyTool,
  analysis_findings: analysisFindingsTool,
  analysis_start: analysisStartTool,
};

const READ_ONLY_TOOLS = new Set([
  "board_guide", "board_identity", "board_outline", "board_plan_read",
  "board_validate", "board_tabs_list", "board_tab_context", "board_workflows_list",
  "board_actions_list", "board_action_get", "board_approval_list", "board_lease_list", "decision_list", "decision_get", "template_list", "template_get", "template_preview", "board_children", "board_focus_get",
  "board_scope_outline", "board_scope_validate", "code_context",
  "analysis_findings", "analysis_diff", "business_rule_list", "test_results",
  "test_coverage",
]);

const actionSummary = (name: string, result: unknown) => {
  if (result && typeof result === "object") {
    const record = result as Record<string, unknown>;
    const parts = [name];
    if (typeof record.title === "string") parts.push(record.title);
    if (typeof record.tabId === "string") parts.push(record.tabId);
    if (typeof record.status === "string") parts.push(record.status);
    return parts.join(" ");
  }
  return name;
};

export const callTool = async (
  context: IToolContext,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> => {
  const handler = HANDLERS[name];
  if (!handler) throw new Error(`unknown tool: ${name}`);
  const docId = typeof args.docId === "string" ? args.docId : undefined;
  const readOnly = READ_ONLY_TOOLS.has(name);
  const risk = classifyToolRisk(name, args);
  if (context.requireApprovals && (risk === "high" || risk === "critical") && name !== "board_approval_resolve") {
    if (!context.db) throw new Error("approval_required: BRIDGE_DB required");
    const approvalId = typeof args.approvalId === "string" ? args.approvalId : undefined;
    const approvalDocId = docId ?? (typeof args.ruleId === "string" ? getRule(context.db, args.ruleId)?.docId : undefined) ?? "unknown";
    if (approvalId) {
      consumeApproval(context.db, { approvalId, docId: approvalDocId, toolName: name, args });
    } else {
      const approval = createApproval(context.db, {
        docId: approvalDocId,
        toolName: name,
        args,
        risk,
        requestedBy: context.ownerId ?? "agent",
        summary: `${name} (${risk})`,
      });
      throw new Error(`approval_required: ${approval.id} (${risk})`);
    }
  }
  if (docId && context.db && !readOnly && name !== "board_lease_acquire" && name !== "board_lease_renew" && name !== "board_lease_release" && name !== "board_lease_list") {
    const tabId = typeof args.tabId === "string" ? args.tabId : getActiveTab(context.db, docId);
    if (tabId) assertTabLeaseAvailable(context.db, docId, tabId, context.ownerId ?? "mcp-agent");
  }
  if (docId && context.db && !readOnly) {
    const active = getActiveBoard(context.db);
    const mismatch = identityMismatch(docId, active);
    if (mismatch) throw new Error(mismatch);
  }
  const track = Boolean(
    context.db && context.allowWrite && docId && !readOnly &&
    name !== "board_action_undo" && !name.startsWith("board_action"),
  );
  if (!track || !context.db || !docId) return handler(context, args);
  const db = context.db;
  const before = await context.board.read(docId).catch(() => null);
  const beforeTabId = getActiveTab(db, docId);
  const result = await handler(context, args);
  const after = await context.board.read(docId).catch(() => null);
  if (before && after) {
    const changed = before.rev !== after.rev;
    recordAgentAction({
      db,
      tenantId: context.tenantId ?? "default",
      docId,
      tabId: typeof args.tabId === "string" ? args.tabId : getActiveTab(db, docId),
      toolName: name,
      source: "mcp",
      request: args,
      beforeRev: before.rev,
      afterRev: after.rev,
      summary: actionSummary(name, result),
      snapshot: changed ? before.snapshot : null,
      beforeTabId,
    });
  }
  return result;
};
