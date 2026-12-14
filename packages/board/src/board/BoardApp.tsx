import * as React from "react";
import type { StateOf, TypesOf } from "@ui-sdk/core";
import { wrapIconSvg, type IconSurface } from "@uikit/protocol/icon-surface";
import { usePart, usePrimitive } from "@ui-sdk/react/primitive";
import { board, type BoardResizeHandle } from "./board";
import {
  BoardConnector,
  BoardFrame,
  BoardLasso,
  BoardObject,
  BoardSelection,
  BoardWorld,
  BoardZoom,
} from "./parts";
import {
  alignOf,
  boundsOf,
  COLORS,
  SHAPE_SOLID_COLOR_IDS,
  SHAPE_TINT_COLOR_IDS,
  STICKER_COLOR_IDS,
  TEXT_COLORS,
  TEXT_COLOR_IDS,
  colorPaletteForObjects,
  gridWorldSpacing,
  connectorStyle,
  EDGE_COLORS,
  EDGE_COLOR_IDS,
  FONT_SIZE_OPTIONS,
  FONT_SIZES,
  KIND_LABEL,
  canChangeFontSize,
  fontSizeOf,
  fontSizePx,
  isShapeColor,
  isTextColor,
  saveNow,
  type BoardObject as BoardObjectModel,
  type BoardStateDoc,
  type ConnectorCap,
  type ColorId,
  type ConnectorColor,
  type ConnectorJoin,
  type FontSize,
  type ShapeColorId,
  type StickerColorId,
  type TextColorId,
} from "./model";
import { sanitizeHtml } from "./rich-text";
import { exportJamFile, importJamFile } from "./jam-file";
import { createSingleFlight } from "./single-flight";
import { createLatestGate } from "./latest-gate";
import { downloadUrl, fileSlug } from "./download";
import { timeoutSignal } from "./abort";
import { waitForImages } from "./image-ready";
import { copyText } from "./clipboard";
import { iconifyIconUrl } from "./iconify";
import { normalizeLinkUrl } from "./link-url";
import { toggleToolbarMenu, type ToolbarMenu } from "./toolbar-menu";
import { AgentErrorBoundary } from "./agent-boundary";
import { IssueBadges } from "./issues";
import { ProposalBadges, ProposalFilter, hasOpenProposals } from "./proposals";
import {
  CodeMapPortal,
  ExpansionBadges,
  ObjectExpansionMenu,
} from "./expand-ui";
import { SyncBar } from "./sync-bar";
import { SectionTabs, type ISectionTab } from "./section-tabs";
import { AnalysisPanel } from "./analysis-ui";
import { RulesBadges } from "./rules-ui";
import { withTimeout } from "./with-timeout";
import { shouldSkipCloudSave } from "./save-guard";
import { mergeSnapshots } from "./merge";
import {
  clearPendingSave,
  readPendingSave,
  writePendingSave,
} from "./pending-save";
import { thumbnailFit } from "./thumbnail-fit";
import {
  CODE_LANGUAGES,
  currentCodeElement,
  getCodeHighlighterRevision,
  highlightRichHtml,
  languageFromClass,
  subscribeCodeHighlighter,
} from "./code";
import { codeBlockHeight, countCodeLines, readCodeText } from "./code-text";
import {
  CommentIcon,
  CommentPins,
  CommentsPane,
  CommentThreadPopover,
  NewCommentPopover,
  useComments,
} from "./comments";
import { AgentIcon, AgentPanel } from "./agent-panel";
import type { IAgentAction } from "@uikit/protocol";
import { HistoryIcon, VersionPanel } from "./versions";
import "./board.css";

type BoardApi = TypesOf<typeof board>["api"];
type BoardState = StateOf<typeof board, "root">;

export type IBoardPresenceUser = {
  clientId: string;
  userId?: string;
  name: string;
  color?: string;
  picture?: string;
};

export type IBoardCursor = {
  clientId: string;
  name: string;
  color?: string;
  editing?: string | null;
  x: number;
  y: number;
};

export type IBoardSubscription = {
  close(): void;
  sendCursor(x: number, y: number, editing?: string | null): void;
};

export type BoardRole = "owner" | "editor" | "viewer";

export type BoardUser = {
  id: string;
  email: string;
  name?: string | null;
  picture?: string | null;
};

export type IBoardCloud = {
  load(docId: string): Promise<BoardStateDoc & { rev?: number }>;
  save(
    docId: string,
    snapshot: BoardStateDoc,
    signal?: AbortSignal,
    baseRev?: number,
  ): Promise<number>;
  uploadImage?: (docId: string, file: Blob) => Promise<string>;
  uploadThumbnail?: (docId: string, file: Blob) => Promise<void>;
  subscribe?: (
    docId: string,
    onChange: (snapshot: BoardStateDoc, rev?: number) => void,
    onPresence?: (users: IBoardPresenceUser[]) => void,
    onCursor?: (cursor: IBoardCursor) => void,
  ) => IBoardSubscription;
};

const HANDLES: BoardResizeHandle[] = ["nw", "ne", "se", "sw"];
const ANCHORS = ["n", "e", "s", "w"] as const;

const DIAMOND_PATH =
  "M51.27 3.27 L96.73 48.73 Q98 50 96.73 51.27 L51.27 96.73 Q50 98 48.73 96.73 L3.27 51.27 Q2 50 3.27 48.73 L48.73 3.27 Q50 2 51.27 3.27 Z";

const CAP_OPTIONS: { value: ConnectorCap; label: string }[] = [
  { value: "none", label: "None" },
  { value: "arrow", label: "Arrow" },
  { value: "circle", label: "Circle" },
  { value: "diamond", label: "Diamond" },
];

const JOIN_OPTIONS: {
  value: ConnectorJoin;
  label: string;
  icon: React.ReactNode;
}[] = [
  {
    value: "straight",
    label: "Straight",
    icon: (
      <Icon>
        <path d="M2.5 13.5 15.5 4.5" />
      </Icon>
    ),
  },
  {
    value: "curve",
    label: "Curve",
    icon: (
      <Icon>
        <path d="M2.5 13.5C8 13.5 10 4.5 15.5 4.5" />
      </Icon>
    ),
  },
  {
    value: "elbow",
    label: "Z",
    icon: (
      <Icon>
        <path d="M2.5 13.5h6V4.5h7" />
      </Icon>
    ),
  },
];

const ALIGN_OPTIONS = [
  {
    value: "left" as const,
    label: "Align left",
    icon: (
      <Icon>
        <path d="M2.5 4h13M2.5 7.3h8M2.5 10.6h13M2.5 13.9h8" />
      </Icon>
    ),
  },
  {
    value: "center" as const,
    label: "Align center",
    icon: (
      <Icon>
        <path d="M2.5 4h13M5 7.3h8M2.5 10.6h13M5 13.9h8" />
      </Icon>
    ),
  },
  {
    value: "right" as const,
    label: "Align right",
    icon: (
      <Icon>
        <path d="M2.5 4h13M7.5 7.3h8M2.5 10.6h13M7.5 13.9h8" />
      </Icon>
    ),
  },
];

const LinkIcon = (
  <Icon>
    <path d="M7.2 10.8 10.8 7.2" />
    <path d="M6.3 12.2 4.8 13.7a2.5 2.5 0 0 1-3.5-3.5l2.2-2.2a2.5 2.5 0 0 1 3.5 0" />
    <path d="M11.7 5.8l1.5-1.5a2.5 2.5 0 0 1 3.5 3.5l-2.2 2.2a2.5 2.5 0 0 1-3.5 0" />
  </Icon>
);

const CodeIcon = (
  <Icon>
    <path d="m6.5 5-4 4 4 4M11.5 5l4 4-4 4" />
  </Icon>
);

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 18 18"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const timestamp = () => Date.now();

const TOOL_ICON: Record<string, React.ReactNode> = {
  select: (
    <Icon>
      <path d="M4 3.5 14 10l-4.6.9-2.2 4.6z" />
    </Icon>
  ),
  hand: (
    <Icon>
      <path d="M6.2 9.5V5.8a1.1 1.1 0 0 1 2.2 0v3.1-4a1.1 1.1 0 0 1 2.2 0v4-2.8a1.1 1.1 0 0 1 2.2 0v4.1c0 2.7-1.6 4.3-4.2 4.3-2 0-3.2-.9-4.2-2.6l-1.1-2a1.1 1.1 0 0 1 1.9-1.1l1 1.7" />
    </Icon>
  ),
  sticky: (
    <Icon>
      <path d="M3.2 3.2h8.4l3.2 3.2v8.4H3.2z" />
      <path d="M11.6 3.2v3.2h3.2" />
    </Icon>
  ),
  rect: (
    <Icon>
      <rect x="3.2" y="4.2" width="11.6" height="9.6" rx="1.4" />
    </Icon>
  ),
  ellipse: (
    <Icon>
      <ellipse cx="9" cy="9" rx="5.9" ry="4.9" />
    </Icon>
  ),
  diamond: (
    <Icon>
      <path d="M9 2.6 15.4 9 9 15.4 2.6 9z" />
    </Icon>
  ),
  text: (
    <Icon>
      <path d="M4 4.5h10M9 4.5v9M6.6 13.5h4.8" />
    </Icon>
  ),
  section: (
    <Icon>
      <path d="M2.8 4.2h12.4v9.6H2.8z" />
      <path d="M2.8 7.2h12.4" />
    </Icon>
  ),
};

const ARRANGE_OPTIONS = [
  { mode: "left" as const, label: "Align left" },
  { mode: "center" as const, label: "Align horizontal centers" },
  { mode: "right" as const, label: "Align right" },
  { mode: "top" as const, label: "Align top" },
  { mode: "middle" as const, label: "Align vertical centers" },
  { mode: "bottom" as const, label: "Align bottom" },
  { mode: "distribute-x" as const, label: "Distribute horizontally" },
  { mode: "distribute-y" as const, label: "Distribute vertically" },
];

const SHAPE_TOOLS = [
  { tool: "rect" as const, label: "Rectangle", shortcut: "R" },
  { tool: "ellipse" as const, label: "Ellipse", shortcut: "O" },
  { tool: "diamond" as const, label: "Diamond", shortcut: "D" },
];

const UndoIcon = (
  <Icon>
    <path d="M6.5 5.2H3.2V2" />
    <path d="M3.5 5A6.2 6.2 0 1 1 3.2 12" />
  </Icon>
);
const RedoIcon = (
  <Icon>
    <path d="M11.5 5.2h3.3V2" />
    <path d="M14.5 5A6.2 6.2 0 1 0 14.8 12" />
  </Icon>
);
const DownloadIcon = (
  <Icon>
    <path d="M9 2.5v8.2M5.8 7.8 9 11l3.2-3.2M3.2 13.8v1.4h11.6v-1.4" />
  </Icon>
);
const ImageIcon = (
  <Icon>
    <rect x="3" y="3.5" width="12" height="11" rx="1.4" />
    <circle cx="6.8" cy="7.2" r="1.3" />
    <path d="m4 12.8 3.2-3 2.3 2 2-1.8 2.5 2.8" />
  </Icon>
);
const IconGlyph = (
  <Icon>
    <path d="M9 2.8 10.4 6.6 14.2 8 10.4 9.4 9 13.2 7.6 9.4 3.8 8 7.6 6.6Z" />
    <path d="M13.5 11.5 14.2 13.3 16 14 14.2 14.7 13.5 16.5 12.8 14.7 11 14 12.8 13.3Z" />
  </Icon>
);
const PdfIcon = (
  <Icon>
    <path d="M4.5 2.5h6l3 3v10h-9z" />
    <path d="M10.5 2.5v3h3M6.5 9h5M6.5 11.5h5M6.5 14h3" />
  </Icon>
);
const SunIcon = (
  <Icon>
    <circle cx="9" cy="9" r="3.2" />
    <path d="M9 1.8v1.7M9 14.5v1.7M1.8 9h1.7M14.5 9h1.7M3.9 3.9l1.2 1.2M12.9 12.9l1.2 1.2M14.1 3.9l-1.2 1.2M5.1 12.9l-1.2 1.2" />
  </Icon>
);
const MoonIcon = (
  <Icon>
    <path d="M14.6 11.7A6.4 6.4 0 0 1 6.3 3.4 6.5 6.5 0 1 0 14.6 11.7Z" />
  </Icon>
);
const MoreIcon = (
  <Icon>
    <path d="M9 4h.01M9 9h.01M9 14h.01" strokeWidth="2.4" />
  </Icon>
);
const FullscreenIcon = (
  <Icon>
    <path d="M7 3H3v4M11 3h4v4M15 11v4h-4M7 15H3v-4" />
  </Icon>
);
const ExitFullscreenIcon = (
  <Icon>
    <path d="M3 7h4V3M15 7h-4V3M11 15v-4h4M3 11h4v4" />
  </Icon>
);
const SearchIcon = (
  <Icon>
    <circle cx="7.8" cy="7.8" r="4.7" />
    <path d="m11.3 11.3 4 4" />
  </Icon>
);
const UserIcon = (
  <Icon>
    <circle cx="9" cy="6.2" r="2.7" />
    <path d="M3.8 15.2c.6-2.7 2.4-4.1 5.2-4.1s4.6 1.4 5.2 4.1" />
  </Icon>
);
const BoardsIcon = (
  <Icon>
    <rect x="2.5" y="2.5" width="5.5" height="5.5" rx="1.2" />
    <rect x="10" y="2.5" width="5.5" height="5.5" rx="1.2" />
    <rect x="2.5" y="10" width="5.5" height="5.5" rx="1.2" />
    <rect x="10" y="10" width="5.5" height="5.5" rx="1.2" />
  </Icon>
);
const DuplicateIcon = (
  <Icon>
    <rect x="3" y="3" width="12" height="12" rx="1.5" />
    <path d="M9 6v6M6 9h6" />
  </Icon>
);
const CopyIcon = (
  <Icon>
    <rect x="6.2" y="6.2" width="8.6" height="8.6" rx="1.2" />
    <path d="M3.2 11.2V4.4c0-.7.5-1.2 1.2-1.2h6.8" />
  </Icon>
);
const CutIcon = (
  <Icon>
    <circle cx="5" cy="13" r="2" />
    <circle cx="13" cy="13" r="2" />
    <path d="m6.5 11.5 7-9M11.5 11.5l-7-9" />
  </Icon>
);
const PasteIcon = (
  <Icon>
    <rect x="4" y="3.5" width="10" height="12" rx="1.4" />
    <path d="M7 3.5V2.2h4v1.3M6.5 7h5M6.5 10h5M6.5 13h3" />
  </Icon>
);
const SelectAllIcon = (
  <Icon>
    <rect
      x="3"
      y="3"
      width="12"
      height="12"
      rx="1.4"
      strokeDasharray="2.2 2.2"
    />
    <path d="m6 9 2 2 4-4" />
  </Icon>
);
const ClearIcon = (
  <Icon>
    <path d="m5 5 8 8M13 5l-8 8" />
  </Icon>
);
const EditIcon = (
  <Icon>
    <path d="M4 14h3l7.2-7.2a1.6 1.6 0 0 0-2.3-2.3L4.7 11.7 4 14Z" />
    <path d="m10.8 5.2 2 2" />
  </Icon>
);

const TrashIcon = (
  <Icon>
    <path d="M3 5h12M7 5V3.5c0-.4.3-.7.7-.7h2.6c.4 0 .7.3.7.7V5M4.6 5l.6 9c0 .6.5 1 1 1h5.6c.5 0 1-.4 1-1l.6-9" />
  </Icon>
);
const MinusIcon = (
  <Icon>
    <path d="M4 9h10" />
  </Icon>
);
const PlusIcon = (
  <Icon>
    <path d="M9 4v10M4 9h10" />
  </Icon>
);
const FitIcon = (
  <Icon>
    <path d="M3 7V4a1 1 0 0 1 1-1h3M11 3h3a1 1 0 0 1 1 1v3M15 11v3a1 1 0 0 1-1 1h-3M7 15H4a1 1 0 0 1-1-1v-3" />
    <rect x="6.5" y="6.5" width="5" height="5" rx="1" />
  </Icon>
);

const LayerUpIcon = (
  <Icon>
    <path d="M3 10.5 9 6l6 4.5M3 14 9 9.5l6 4.5" />
  </Icon>
);
const LayerFrontIcon = (
  <Icon>
    <path d="M3 9.5 9 5l6 4.5M3 13 9 8.5l6 4.5M3 16h12" />
  </Icon>
);
const LayerDownIcon = (
  <Icon>
    <path d="M3 4 9 8.5l6-4.5M3 7.5 9 12l6-4.5" />
  </Icon>
);
const LayerBackIcon = (
  <Icon>
    <path d="M3 5 9 9.5l6-4.5M3 8.5 9 13l6-4.5M3 2h12" />
  </Icon>
);
const GroupIcon = (
  <Icon>
    <rect x="2.5" y="2.5" width="6" height="6" rx="1" />
    <rect x="9.5" y="9.5" width="6" height="6" rx="1" />
    <path d="M9 2.5h1.5V5M9 15.5H6.5V13" />
  </Icon>
);
const UngroupIcon = (
  <Icon>
    <rect x="2.5" y="2.5" width="5.5" height="5.5" rx="1" />
    <rect x="10" y="10" width="5.5" height="5.5" rx="1" />
    <path d="m9 9 2-2M7 11l-2 2" />
  </Icon>
);

function ColorChoices({
  ids,
  activeColor,
  onPick,
}: {
  ids: readonly (ColorId | TextColorId)[];
  activeColor: ColorId | TextColorId | null;
  onPick: (color: ColorId | TextColorId) => void;
}) {
  return (
    <div className="board-color-row">
      {ids.map(color => {
        const textColor = isTextColor(color);
        const label = textColor
          ? TEXT_COLORS[color].label
          : COLORS[color].label;
        const background = textColor
          ? TEXT_COLORS[color].ink
          : COLORS[color].fill;
        const border =
          !textColor && isShapeColor(color) ? COLORS[color].border : undefined;
        return (
          <button
            key={color}
            type="button"
            className="board-color-choice"
            role="menuitemradio"
            aria-checked={activeColor === color}
            aria-label={`Set color ${label}`}
            title={label}
            onMouseDown={event => {
              event.preventDefault();
              onPick(color);
            }}
          >
            <span
              className="board-color-dot"
              style={{ background, borderColor: border }}
            />
          </button>
        );
      })}
    </div>
  );
}

function TextBody({
  object,
  className,
}: {
  object: BoardObjectModel;
  className: string;
}) {
  const hasCode = Boolean(object.html?.includes("<pre"));
  const highlighterRevision = React.useSyncExternalStore(
    listener => subscribeCodeHighlighter(listener, hasCode),
    getCodeHighlighterRevision,
    () => 0,
  );
  const html = React.useMemo(
    () => highlightRichHtml(sanitizeHtml(object.html ?? ""), highlighterRevision),
    [object.html, highlighterRevision],
  );
  const richRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (richRef.current) ensureCodeLineNumbers(richRef.current);
  });
  const style: React.CSSProperties = { textAlign: alignOf(object) };
  const fontSize = fontSizePx(object);
  if (fontSize) style.fontSize = fontSize;
  if (object.kind === "text" && object.textColor) {
    style.color = "var(--label-text, inherit)";
  }
  if (object.html) {
    return (
      <div
        ref={richRef}
        className={`${className} board-text--rich`}
        style={style}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
  return (
    <div className={className} style={style}>
      {object.text}
    </div>
  );
}

function DiamondBackground({ object }: { object: BoardObjectModel }) {
  const color = COLORS[object.color] ?? COLORS["shape-white"];
  return (
    <svg
      className="board-diamond-bg"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path
        d={DIAMOND_PATH}
        fill={color.fill}
        stroke={color.border ?? "transparent"}
        strokeWidth="1.5"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function WidgetMindNode({ node, depth = 0 }: { node: unknown; depth?: number }) {
  if (!node || typeof node !== "object" || Array.isArray(node) || depth > 8) return null;
  const entry = node as { text?: unknown; children?: unknown };
  const children = Array.isArray(entry.children) ? entry.children.slice(0, 60) : [];
  return (
    <div className="board-widget-mindmap-item" style={{ marginLeft: depth * 12 }}>
      • {String(entry.text ?? "")}
      {children.map((child, index) => <WidgetMindNode key={index} node={child} depth={depth + 1} />)}
    </div>
  );
}

function WidgetView({ object, api }: { object: BoardObjectModel; api: BoardApi }) {
  const widget = object.widget;
  if (!widget) return <div className="board-widget board-widget--empty">Widget data is missing</div>;
  const data = widget.data ?? {};
  const title = widget.title || object.text || widget.type;
  const asRecords = (value: unknown) =>
    Array.isArray(value)
      ? value.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
      : [];
  const columns = asRecords(data.columns) as Array<{ key?: string; label?: string }>;
  const rows = asRecords(data.rows);
  const items = asRecords(data.items);
  const messages = asRecords(data.messages);
  const participants = asRecords(data.participants);
  const elements = asRecords(data.elements);
  const root = data.root && typeof data.root === "object" && !Array.isArray(data.root) ? data.root : null;
  return (
    <div className={`board-widget board-widget--${widget.type}`}>
      <div className="board-widget-title">
        <span>{title}</span>
        <button
          type="button"
          className="board-widget-edit"
          onClick={event => {
            event.stopPropagation();
            const raw = window.prompt("Widget data JSON", JSON.stringify(widget.data ?? {}, null, 2));
            if (!raw) return;
            try {
              const parsed = JSON.parse(raw) as Record<string, unknown>;
              api.updateWidget(object.id, { ...widget, data: parsed });
            } catch {
              window.alert("Invalid widget JSON");
            }
          }}
        >
          Edit
        </button>
      </div>
      {widget.type === "table" ? (
        <div className="board-widget-table-wrap">
          <table className="board-widget-table">
            {columns.length ? <thead><tr>{columns.map(column => <th key={String(column.key ?? column.label ?? "")}>{String(column.label ?? column.key ?? "")}</th>)}</tr></thead> : null}
            <tbody>
              {rows.slice(0, 80).map((row, rowIndex) => {
                const cells = row.cells && typeof row.cells === "object" && !Array.isArray(row.cells) ? row.cells as Record<string, unknown> : row;
                const keys = columns.length ? columns.map(column => String(column.key ?? "")) : Object.keys(cells).slice(0, 8);
                return <tr key={String(row.id ?? rowIndex)}>{keys.map(key => <td key={key}>{String(cells[key] ?? "")}</td>)}</tr>;
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {widget.type === "mindmap" ? (
        <div className="board-widget-mindmap"><WidgetMindNode node={root} /></div>
      ) : null}
      {widget.type === "timeline" ? (
        <div className="board-widget-list">
          {items.slice(0, 50).map((item, index) => <div key={String(item.id ?? index)}><strong>{String(item.title ?? "")}</strong><span>{String(item.start ?? "")}{item.end ? ` — ${String(item.end)}` : ""}</span></div>)}
        </div>
      ) : null}
      {widget.type === "sequence" ? (
        <div className="board-widget-sequence">
          <div className="board-widget-participants">{participants.map((participant, index) => <span key={String(participant.id ?? index)}>{String(participant.label ?? participant.id ?? "")}</span>)}</div>
          {messages.slice(0, 60).map((message, index) => <div key={index} className="board-widget-message">{String(message.from ?? "")} → {String(message.to ?? "")}: {String(message.label ?? "")}</div>)}
        </div>
      ) : null}
      {widget.type === "wireframe" ? (
        <div className="board-widget-wireframe">
          {elements.slice(0, 60).map((element, index) => <div key={index} className={`board-widget-element board-widget-element--${String(element.type ?? "block")}`}>{String(element.text ?? element.type ?? "")}</div>)}
        </div>
      ) : null}
      {widget.ports?.map(port => <span key={port.id} className="board-widget-port" title={port.label ?? port.id} style={{ left: `${port.x * 100}%`, top: `${port.y * 100}%` }} />)}
    </div>
  );
}

function ObjectContent({
  object,
  api,
}: {
  object: BoardObjectModel;
  api: BoardApi;
}) {
  if (object.kind === "widget") {
    return <WidgetView object={object} api={api} />;
  }
  if (object.kind === "section") {
    return (
      <div className="board-section-content">
        <span>{object.text.trim() || "Section"}</span>
      </div>
    );
  }
  if (object.kind === "image") {
    const source = /<img\b[^>]*\bsrc="([^"]+)"/i.exec(object.html ?? "")?.[1];
    return (
      <div className="board-image">
        {source ? (
          <img
            src={source}
            alt=""
            draggable={false}
            onLoad={event =>
              api.normalizeImage(
                object.id,
                event.currentTarget.naturalWidth,
                event.currentTarget.naturalHeight,
              )
            }
          />
        ) : null}
      </div>
    );
  }
  if (object.kind === "diamond") {
    return (
      <TextBody object={object} className="board-text board-text--shape" />
    );
  }
  if (object.kind === "text") {
    return (
      <TextBody object={object} className="board-text board-text--plain" />
    );
  }
  return (
    <TextBody
      object={object}
      className={`board-text ${
        object.kind === "sticky" ? "board-text--sticky" : "board-text--shape"
      }`}
    />
  );
}

function escapeAttribute(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

function readAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result ?? "")));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsDataURL(file);
  });
}

async function prepareImage(file: File) {
  if (!file.type.startsWith("image/") || file.type.includes("svg")) {
    return null;
  }
  if (file.size > 15 * 1024 * 1024) return null;
  let dataUrl = await readAsDataUrl(file);
  if (file.size <= 700_000 && file.type !== "image/gif") return dataUrl;
  try {
    const bitmap = await createImageBitmap(file);
    const max = 1400;
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return dataUrl;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const type =
      file.type === "image/png" && file.size < 1_500_000
        ? "image/png"
        : "image/jpeg";
    dataUrl = canvas.toDataURL(type, 0.86);
  } catch {
    // Keep the original data URL when the browser cannot decode the image.
  }
  return dataUrl;
}

function normalizeCodeBlocks(element: HTMLElement) {
  for (const pre of Array.from(element.querySelectorAll("pre"))) {
    const codes = Array.from(
      pre.querySelectorAll(":scope > code"),
    ) as HTMLElement[];
    if (codes.length < 2) continue;
    const combined = codes.map(code => readCodeText(code)).join("\n");
    codes[0].textContent = combined;
    codes.slice(1).forEach(code => code.remove());
  }
}

function ensureCodeLineNumbers(root: HTMLElement) {
  for (const pre of Array.from(root.querySelectorAll("pre"))) {
    const code = pre.querySelector(":scope > code");
    if (!code) continue;
    pre.classList.add("board-code-block");
    let gutter = pre.querySelector(
      ":scope > .board-code-lines",
    ) as HTMLElement | null;
    if (!gutter) {
      gutter = document.createElement("span");
      gutter.className = "board-code-lines";
      gutter.setAttribute("aria-hidden", "true");
      pre.prepend(gutter);
    }
    const raw = readCodeText(code, false);
    const lineCount = raw === "" ? 1 : raw.split("\n").length;
    const next = Array.from({ length: lineCount }, (_, index) =>
      String(index + 1),
    ).join("\n");
    if (gutter.textContent !== next) gutter.textContent = next;
  }
}

function ObjectEditor({
  id,
  object,
  api,
}: {
  id: string;
  object: BoardObjectModel;
  api: BoardApi;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const committed = React.useRef(false);

  const fitCode = React.useCallback(
    (element: HTMLElement) => {
      const pre = element.querySelector("pre");
      const code = pre?.querySelector(":scope > code");
      if (!pre || !code) return;
      const onlyCode = !Array.from(element.childNodes).some(node => {
        if (node === pre) return false;
        if (node.nodeType === Node.TEXT_NODE) {
          return !!(node.nodeValue ?? "").trim();
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return false;
        const child = node as HTMLElement;
        return !!child.textContent?.trim() || !!child.querySelector("pre");
      });
      const lineCount = countCodeLines(readCodeText(code, false));
      api.fitCodeHeight(
        id,
        onlyCode ? codeBlockHeight(lineCount) : element.scrollHeight,
      );
    },
    [api, id],
  );

  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (object.html) element.innerHTML = object.html;
    else element.innerText = object.text;
    normalizeCodeBlocks(element);
    element.focus();
    const range = document.createRange();
    const code = element.querySelector("pre code");
    if (code) {
      range.selectNodeContents(code);
    } else {
      range.selectNodeContents(element);
    }
    range.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    // Only on the first render of the editor.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(sync);
    });
    const sync = () => {
      observer.disconnect();
      const hasCode = !!element.querySelector("pre");
      element.classList.toggle("board-editor--code", hasCode);
      for (const pre of Array.from(element.querySelectorAll("pre"))) {
        const code = pre.querySelector(":scope > code");
        if (!code) continue;
        pre.classList.add("board-code-block");
        let gutter = pre.querySelector(
          ":scope > .board-code-lines--edit",
        ) as HTMLElement | null;
        if (!gutter) {
          gutter = document.createElement("span");
          gutter.className = "board-code-lines board-code-lines--edit";
          gutter.setAttribute("contenteditable", "false");
          gutter.setAttribute("aria-hidden", "true");
          pre.prepend(gutter);
        }
        const raw = readCodeText(code, false);
        const lineCount = raw === "" ? 1 : raw.split("\n").length;
        const next = Array.from({ length: lineCount }, (_, index) =>
          String(index + 1),
        ).join("\n");
        if (gutter.textContent !== next) gutter.textContent = next;
      }
      if (hasCode) fitCode(element);
      observer.takeRecords();
      observer.observe(element, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    };
    sync();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [fitCode]);

  const commit = () => {
    if (committed.current) return;
    committed.current = true;
    const element = ref.current;
    const padding =
      object.kind === "sticky" ? 20 : object.kind === "text" ? 0 : 16;
    const height = element ? element.scrollHeight + padding * 2 : undefined;
    element
      ?.querySelectorAll(".board-code-lines--edit")
      .forEach(gutter => gutter.remove());
    const text = element?.innerText ?? object.text;
    const html = element?.innerHTML ?? "";
    api.commitText(id, text, html, height);
  };

  return (
    <div
      ref={ref}
      className={`board-editor board-editor--${object.kind}`}
      style={{
        textAlign: alignOf(object),
        fontSize: fontSizePx(object),
        color:
          object.kind === "text" && object.textColor
            ? "var(--label-text, inherit)"
            : undefined,
      }}
      contentEditable
      suppressContentEditableWarning
      spellCheck={false}
      role="textbox"
      aria-multiline="true"
      aria-label={`${KIND_LABEL[object.kind]} text`}
      data-placeholder="Type something"
      onBlur={event => {
        const next = event.relatedTarget;
        if (
          next instanceof HTMLElement &&
          next.closest(".board-link-popover")
        ) {
          return;
        }
        commit();
      }}
      onInput={event => {
        if (object.kind === "sticky") {
          api.fitStickyHeight(
            id,
            event.currentTarget.innerText,
            event.currentTarget.innerHTML,
          );
          return;
        }
        if (object.kind !== "text") return;
        const hasCode = !!event.currentTarget.querySelector("pre");
        if (hasCode) {
          if (object.autoWidth) api.setCodeBlockMode(id);
          fitCode(event.currentTarget);
          return;
        }
        if (!object.autoWidth) return;
        api.fitTextWidth(
          id,
          event.currentTarget.innerText,
          event.currentTarget.innerHTML,
        );
      }}
      onPointerDown={event => event.stopPropagation()}
      onPaste={event => {
        const items = Array.from(event.clipboardData?.items ?? []).filter(
          item => item.kind === "file" && item.type.startsWith("image/"),
        );
        if (!items.length) return;
        event.preventDefault();
        const files = items
          .map(item => item.getAsFile())
          .filter((file): file is File => !!file);
        if (!files.length) return;
        const selection = window.getSelection();
        const range =
          selection && selection.rangeCount
            ? selection.getRangeAt(0).cloneRange()
            : null;
        void Promise.all(files.map(prepareImage)).then(images => {
          const editor = ref.current;
          if (!editor) return;
          const valid = images.filter((image): image is string => !!image);
          if (!valid.length) return;
          editor.focus();
          if (range && selection) {
            selection.removeAllRanges();
            selection.addRange(range);
          }
          const html = valid
            .map(
              (src, index) =>
                `<img src="${src}" alt="${escapeAttribute(
                  files[index]?.name ?? "Pasted image",
                )}" />`,
            )
            .join("");
          document.execCommand("insertHTML", false, html);
          editor.dispatchEvent(new Event("input", { bubbles: true }));
        });
      }}
      onKeyDown={event => {
        event.stopPropagation();
        if (
          event.key === "Escape" ||
          (event.key === "Enter" && (event.metaKey || event.ctrlKey))
        ) {
          event.preventDefault();
          event.currentTarget.blur();
          return;
        }
        if (event.key === "Enter" && currentCodeElement()) {
          event.preventDefault();
          const selection = window.getSelection();
          if (selection?.rangeCount) {
            const range = selection.getRangeAt(0);
            range.deleteContents();
            const newline = document.createTextNode("\n");
            range.insertNode(newline);
            const tail = document.createTextNode("\u200b");
            newline.after(tail);
            range.setStart(tail, 0);
            range.collapse(true);
            selection.removeAllRanges();
            selection.addRange(range);
            event.currentTarget.dispatchEvent(
              new Event("input", { bubbles: true }),
            );
          }
        }
      }}
    />
  );
}

function ObjectView({
  id,
  object,
  editing,
  api,
}: {
  id: string;
  object: BoardObjectModel;
  editing: boolean;
  api: BoardApi;
}) {
  return (
    <BoardObject value={id} className="board-object">
      {object.kind === "diamond" ? <DiamondBackground object={object} /> : null}
      {editing ? (
        <ObjectEditor id={id} object={object} api={api} />
      ) : (
        <ObjectContent object={object} api={api} />
      )}
    </BoardObject>
  );
}

const formatTextCommand = (
  command:
    | "bold"
    | "italic"
    | "underline"
    | "insertUnorderedList"
    | "insertOrderedList",
) => {
  document.execCommand("styleWithCSS", false, "false");
  document.execCommand(command);
};

const selectedAnchor = () => {
  const selection = window.getSelection();
  const node = selection?.anchorNode;
  if (!node) return null;
  const element =
    node.nodeType === Node.TEXT_NODE
      ? node.parentElement
      : (node as HTMLElement);
  return element?.closest("a") ?? null;
};

const logoutTo = async (target: string) => {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
  window.location.assign(target);
};

const toggleFullscreenMode = () => {
  if (document.fullscreenElement) {
    void document.exitFullscreen();
    return;
  }
  void document.documentElement.requestFullscreen().catch(() => undefined);
};

const CommandColorDot = ({
  background,
  border,
}: {
  background: string;
  border?: string;
}) => (
  <span
    className="board-command-color"
    style={{ background, borderColor: border }}
  />
);

const restoreImageLoading = (
  images: HTMLImageElement[],
  previous: HTMLImageElement["loading"][],
) => {
  images.forEach((image, index) => {
    image.loading = previous[index] ?? "eager";
  });
};

function SelectionView({
  state,
  api,
  docId,
  onFocus,
  onCodeMap,
}: {
  state: BoardState;
  api: BoardApi;
  docId?: string;
  onCodeMap: (parentId: string) => void;
  onFocus: () => void;
}) {
  const [inCode, setInCode] = React.useState(false);
  const [codeLanguage, setCodeLanguage] = React.useState("auto");
  const [activeMenu, setActiveMenu] = React.useState<ToolbarMenu>(null);
  const codeMenu = activeMenu === "code";
  const fontMenu = activeMenu === "font";
  const alignMenu = activeMenu === "align";
  const arrangeMenu = activeMenu === "arrange";
  const colorMenu = activeMenu === "color";
  const linkOpen = activeMenu === "link";
  const [linkValue, setLinkValue] = React.useState("https://");
  const [linkError, setLinkError] = React.useState("");
  const linkRange = React.useRef<Range | null>(null);
  const toolbarRef = React.useRef<HTMLDivElement>(null);
  const arrangeRef = React.useRef<HTMLDivElement>(null);
  const colorMenuRef = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    const clamp = () => {
      toolbar.style.left = "50%";
      toolbar.style.width = "";
      const margin = 8;
      const width = document.documentElement.clientWidth;
      const available = width - margin * 2;
      let rect = toolbar.getBoundingClientRect();
      if (rect.width > available) {
        toolbar.style.width = `${available}px`;
        rect = toolbar.getBoundingClientRect();
      }
      const overflowRight = rect.right - (width - margin);
      const overflowLeft = margin - rect.left;
      const shift =
        overflowRight > 0
          ? overflowRight
          : overflowLeft > 0
            ? -overflowLeft
            : 0;
      if (!shift) return;
      const zoom = state.viewport.zoom || 1;

      toolbar.style.left = `calc(50% + ${-shift / zoom}px)`;
    };
    clamp();
    window.addEventListener("resize", clamp);
    return () => window.removeEventListener("resize", clamp);
  });

  React.useLayoutEffect(() => {
    if (!colorMenu) return;
    const menu = colorMenuRef.current;
    if (!menu) return;
    const clamp = () => {
      menu.style.transform = "";
      menu.style.maxHeight = "";
      const margin = 8;
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      const rect = menu.getBoundingClientRect();
      const overflowRight = rect.right - (width - margin);
      const overflowLeft = margin - rect.left;
      const shift =
        overflowRight > 0
          ? -overflowRight
          : overflowLeft > 0
            ? overflowLeft
            : 0;
      if (shift) menu.style.transform = `translateX(${shift}px)`;
      const available = height - margin - rect.top;
      if (rect.height > available) {
        menu.style.maxHeight = `${Math.max(160, available)}px`;
      }
    };
    clamp();
    window.addEventListener("resize", clamp);
    return () => window.removeEventListener("resize", clamp);
  }, [colorMenu]);

  React.useEffect(() => {
    const update = () => {
      if (!state.editing) {
        setInCode(false);
        setActiveMenu(null);
        return;
      }
      const code = currentCodeElement();
      if (!code) {
        setInCode(false);
        setActiveMenu(null);
        return;
      }
      setInCode(true);
      setCodeLanguage(languageFromClass(code.className) ?? "auto");
    };
    document.addEventListener("selectionchange", update);
    update();
    return () => document.removeEventListener("selectionchange", update);
  }, [state.editing]);

  React.useEffect(() => {
    if (!arrangeMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!arrangeRef.current?.contains(event.target as Node)) {
        setActiveMenu(null);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [arrangeMenu]);

  const selected = state.selected
    .map(id => state.doc.objects[id])
    .filter(Boolean);
  if (!selected.length || selected.every(object => object?.locked)) return null;
  const colorPalette = colorPaletteForObjects(selected.filter(Boolean));
  const colorValues = selected.map(object =>
    object?.kind === "text"
      ? (object.textColor ?? null)
      : (object?.color ?? null),
  );
  const firstColor = colorValues[0] ?? null;
  const activeColor =
    firstColor && colorValues.every(value => value === firstColor)
      ? firstColor
      : null;
  const colorMixed =
    !activeColor && colorValues.some(value => value !== colorValues[0]);
  const activeColorSpec = activeColor
    ? colorPalette === "text"
      ? {
          fill: TEXT_COLORS[activeColor as TextColorId].ink,
          border: undefined,
        }
      : COLORS[activeColor as ColorId]
    : null;
  const colorLabel =
    colorPalette === "text"
      ? "Text color"
      : colorPalette === "sticker"
        ? "Sticker color"
        : "Fill color";
  const firstAlign = selected[0] ? alignOf(selected[0]) : null;
  const activeAlign =
    firstAlign && selected.every(object => alignOf(object) === firstAlign)
      ? firstAlign
      : null;
  const activeAlignOption =
    ALIGN_OPTIONS.find(option => option.value === activeAlign) ??
    ALIGN_OPTIONS[0];
  const editingObject = state.editing ? state.doc.objects[state.editing] : null;
  const hasObjectStyle = selected.some(
    object => object && object.kind !== "image",
  );
  const sizeable = selected.every(
    object => object && canChangeFontSize(object),
  );
  const firstFont = selected[0] ? fontSizeOf(selected[0]) : null;
  const activeFont =
    sizeable &&
    firstFont &&
    selected.every(object => object && fontSizeOf(object) === firstFont)
      ? firstFont
      : null;
  const applyFontSize = (size: FontSize) => {
    api.setFontSize(size);
    setActiveMenu(null);
  };

  const openLink = () => {
    if (linkOpen) {
      setActiveMenu(null);
      return;
    }
    const anchor = selectedAnchor();
    const selection = window.getSelection();
    if (!selection) return;
    if (anchor) {
      const range = document.createRange();
      range.selectNodeContents(anchor);
      selection.removeAllRanges();
      selection.addRange(range);
      document.execCommand("unlink");
      return;
    }
    if (!selection.rangeCount || selection.isCollapsed) return;
    linkRange.current = selection.getRangeAt(0).cloneRange();
    setLinkValue("https://");
    setLinkError("");
    setActiveMenu("link");
  };

  const applyLink = () => {
    const url = normalizeLinkUrl(linkValue);
    if (!url) {
      setLinkError("Enter a valid web or email link.");
      return;
    }
    const range = linkRange.current;
    const selection = window.getSelection();
    if (!range || !selection) {
      setLinkError("Select text to link.");
      return;
    }
    const editor = range.startContainer.parentElement?.closest<HTMLElement>(
      "[contenteditable='true']",
    );
    editor?.focus();
    selection.removeAllRanges();
    selection.addRange(range);
    document.execCommand("createLink", false, url);
    setActiveMenu(null);
    setLinkError("");
  };

  const cancelLink = () => {
    setActiveMenu(null);
    setLinkError("");
    const range = linkRange.current;
    const editor = range?.startContainer.parentElement?.closest<HTMLElement>(
      "[contenteditable='true']",
    );
    editor?.focus();
  };

  const insertCode = () => {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    const text = selection.toString();
    range.deleteContents();
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.className = "language-auto";
    code.textContent = text;
    pre.appendChild(code);
    const after = document.createElement("p");
    after.appendChild(document.createElement("br"));
    const fragment = document.createDocumentFragment();
    fragment.append(pre, after);
    range.insertNode(fragment);
    const caret = document.createRange();
    caret.selectNodeContents(code);
    caret.collapse(false);
    selection.removeAllRanges();
    selection.addRange(caret);
    const editor = code.closest(".board-editor");
    if (state.editing) api.setCodeBlockMode(state.editing);
    if (editor) editor.dispatchEvent(new Event("input", { bubbles: true }));
  };

  const applyCodeLanguage = (language: string) => {
    const code = currentCodeElement();
    if (!code) return;
    code.className = `language-${language}`;
    const editor = code.closest(".board-editor");
    if (editor) editor.dispatchEvent(new Event("input", { bubbles: true }));
    setCodeLanguage(language);
    setActiveMenu(null);
  };

  return (
    <BoardSelection className="board-selection">
      {HANDLES.map(handle => (
        <button
          key={handle}
          type="button"
          className={`board-handle board-handle--${handle}`}
          data-handle={handle}
          aria-label={`Resize ${handle}`}
          tabIndex={-1}
          onPointerDown={event => {
            event.preventDefault();
            event.stopPropagation();
            api.resizeSelect(handle, event.nativeEvent);
          }}
        />
      ))}
      {state.selected.length === 1 && !state.editing
        ? ANCHORS.map(side => (
            <button
              key={side}
              type="button"
              className={`board-anchor board-anchor--${side}`}
              aria-label={`Connect from ${side}`}
              title="Drag to connect"
              tabIndex={-1}
              onPointerDown={event => {
                event.preventDefault();
                event.stopPropagation();
                api.startConnect(side, event.nativeEvent);
              }}
            />
          ))
        : null}
      <div
        ref={toolbarRef}
        className="board-sel-toolbar"
        onPointerDown={event => event.stopPropagation()}
      >
        {editingObject ? (
          <>
            {(
              [
                ["bold", "B", "Bold"],
                ["italic", "I", "Italic"],
                ["underline", "U", "Underline"],
              ] as const
            ).map(([command, label, title]) => (
              <button
                key={command}
                type="button"
                className="board-format-btn"
                aria-label={title}
                title={title}
                style={{
                  fontWeight: command === "bold" ? 700 : 400,
                  fontStyle: command === "italic" ? "italic" : "normal",
                  textDecoration:
                    command === "underline" ? "underline" : "none",
                }}
                onMouseDown={event => {
                  event.preventDefault();
                  formatTextCommand(command);
                }}
                onKeyDown={event => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    formatTextCommand(command);
                  }
                }}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              className="board-format-btn"
              aria-label="Bulleted list"
              title="Bulleted list"
              onMouseDown={event => {
                event.preventDefault();
                formatTextCommand("insertUnorderedList");
              }}
            >
              •
            </button>
            <button
              type="button"
              className="board-format-btn board-format-numbered"
              aria-label="Numbered list"
              title="Numbered list"
              onMouseDown={event => {
                event.preventDefault();
                formatTextCommand("insertOrderedList");
              }}
            >
              1.
            </button>
            <span className="board-sel-divider" />
            <div className="board-link-group">
              <button
                type="button"
                className="board-format-btn"
                aria-label="Add or remove link"
                aria-haspopup="dialog"
                aria-expanded={linkOpen}
                title="Link"
                onMouseDown={event => {
                  event.preventDefault();
                  openLink();
                }}
              >
                {LinkIcon}
              </button>
              {linkOpen ? (
                <form
                  className="board-link-popover"
                  aria-label="Link URL"
                  onSubmit={event => {
                    event.preventDefault();
                    applyLink();
                  }}
                  onMouseDown={event => event.stopPropagation()}
                >
                  <input
                    autoFocus
                    value={linkValue}
                    aria-label="Link URL"
                    placeholder="https://example.com"
                    onChange={event => {
                      setLinkValue(event.target.value);
                      setLinkError("");
                    }}
                    onKeyDown={event => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        cancelLink();
                      }
                    }}
                  />
                  <button type="submit">Apply</button>
                  <button
                    type="button"
                    aria-label="Cancel link"
                    onClick={cancelLink}
                  >
                    ×
                  </button>
                  {linkError ? (
                    <span className="board-link-error" role="alert">
                      {linkError}
                    </span>
                  ) : null}
                </form>
              ) : null}
            </div>
            <button
              type="button"
              className="board-format-btn"
              aria-label="Insert code block"
              title="Code block"
              onMouseDown={event => {
                event.preventDefault();
                insertCode();
              }}
            >
              {CodeIcon}
            </button>
            {inCode ? (
              <button
                type="button"
                className="board-code-lang"
                aria-label="Code language"
                aria-haspopup="menu"
                aria-expanded={codeMenu}
                onMouseDown={event => {
                  event.preventDefault();
                  setActiveMenu(menu => toggleToolbarMenu(menu, "code"));
                }}
              >
                {CODE_LANGUAGES.find(
                  language => language.value === codeLanguage,
                )?.label ?? "Auto"}
                <span aria-hidden="true">▾</span>
              </button>
            ) : null}
            <span className="board-sel-divider" />
          </>
        ) : null}
        {hasObjectStyle ? (
          <div className="board-menu-group">
            <button
              type="button"
              className="board-menu-trigger board-align-trigger"
              aria-label="Text alignment"
              aria-haspopup="menu"
              aria-expanded={alignMenu}
              title={activeAlignOption.label}
              data-mixed={activeAlign ? undefined : ""}
              onMouseDown={event => {
                event.preventDefault();
                setActiveMenu(menu => toggleToolbarMenu(menu, "align"));
              }}
            >
              {activeAlignOption.icon}
              <span className="board-menu-caret" aria-hidden="true">
                ▾
              </span>
            </button>
            {alignMenu ? (
              <div
                className="board-popover board-align-menu"
                role="menu"
                aria-label="Text alignment"
                onMouseDown={event => event.stopPropagation()}
              >
                {ALIGN_OPTIONS.map(option => (
                  <button
                    key={option.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={activeAlign === option.value}
                    onMouseDown={event => {
                      event.preventDefault();
                      api.setAlign(option.value);
                      setActiveMenu(null);
                    }}
                  >
                    {option.icon}
                    <span>{option.label.replace("Align ", "")}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {state.selected.length > 1 ? (
          <div
            ref={arrangeRef}
            className="board-menu-group board-arrange-group"
          >
            <button
              type="button"
              className="board-menu-trigger board-arrange-trigger"
              aria-label="Arrange selection"
              aria-haspopup="menu"
              aria-expanded={arrangeMenu}
              title="Arrange"
              onMouseDown={event => {
                event.preventDefault();
                setActiveMenu(menu => toggleToolbarMenu(menu, "arrange"));
              }}
            >
              Arrange
              <span className="board-menu-caret" aria-hidden="true">
                ▾
              </span>
            </button>
            {arrangeMenu ? (
              <div
                className="board-popover board-align-menu board-arrange-menu"
                role="menu"
                aria-label="Arrange selection"
                onMouseDown={event => event.stopPropagation()}
              >
                {ARRANGE_OPTIONS.map(option => (
                  <button
                    key={option.mode}
                    type="button"
                    role="menuitem"
                    onMouseDown={event => {
                      event.preventDefault();
                      api.arrangeSelection(option.mode);
                      setActiveMenu(null);
                    }}
                  >
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {sizeable ? (
          <div className="board-font-group">
            <button
              type="button"
              className="board-font-size"
              aria-label="Font size"
              aria-haspopup="menu"
              aria-expanded={fontMenu}
              title="Font size"
              onMouseDown={event => {
                event.preventDefault();
                setActiveMenu(menu => toggleToolbarMenu(menu, "font"));
              }}
            >
              {activeFont ? FONT_SIZES[activeFont].label : "Mixed"}
              <span aria-hidden="true">▾</span>
            </button>
            {fontMenu ? (
              <div
                className="board-font-menu"
                role="menu"
                aria-label="Font size"
                onMouseDown={event => event.stopPropagation()}
              >
                {FONT_SIZE_OPTIONS.map(size => (
                  <button
                    key={size}
                    type="button"
                    role="menuitemradio"
                    aria-checked={activeFont === size}
                    onMouseDown={event => {
                      event.preventDefault();
                      applyFontSize(size);
                    }}
                  >
                    <span
                      className="board-font-menu-label"
                      style={{ fontSize: FONT_SIZES[size].px }}
                    >
                      {FONT_SIZES[size].label}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {colorPalette ? <span className="board-sel-divider" /> : null}
        {colorPalette ? (
          <div className="board-menu-group">
            <button
              type="button"
              className="board-menu-trigger board-color-trigger"
              aria-label={colorLabel}
              aria-haspopup="menu"
              aria-expanded={colorMenu}
              title={colorLabel}
              data-mixed={colorMixed ? "" : undefined}
              onMouseDown={event => {
                event.preventDefault();
                setActiveMenu(menu => toggleToolbarMenu(menu, "color"));
              }}
            >
              <span
                className="board-color-dot"
                style={
                  activeColorSpec
                    ? {
                        background: activeColorSpec.fill,
                        borderColor: activeColorSpec.border,
                      }
                    : undefined
                }
              />
              <span className="board-menu-caret" aria-hidden="true">
                ▾
              </span>
            </button>
            {colorMenu ? (
              <div
                ref={colorMenuRef}
                className="board-popover board-color-menu"
                role="menu"
                aria-label={colorLabel}
                onMouseDown={event => event.stopPropagation()}
              >
                {colorPalette === "shape" ? (
                  <>
                    <ColorChoices
                      ids={SHAPE_SOLID_COLOR_IDS}
                      activeColor={activeColor}
                      onPick={color => {
                        api.setColor(color);
                        setActiveMenu(null);
                      }}
                    />
                    <ColorChoices
                      ids={SHAPE_TINT_COLOR_IDS}
                      activeColor={activeColor}
                      onPick={color => {
                        api.setColor(color);
                        setActiveMenu(null);
                      }}
                    />
                  </>
                ) : (
                  <ColorChoices
                    ids={
                      colorPalette === "text"
                        ? TEXT_COLOR_IDS
                        : STICKER_COLOR_IDS
                    }
                    activeColor={activeColor}
                    onPick={color => {
                      api.setColor(color);
                      setActiveMenu(null);
                    }}
                  />
                )}
              </div>
            ) : null}
          </div>
        ) : null}
        {colorPalette ? <span className="board-sel-divider" /> : null}
        <button
          type="button"
          className="board-sel-action"
          aria-label="Toggle proposal state"
          title={
            state.selected.some(
              id =>
                state.doc.objects[id]?.provenance?.state === "proposed" ||
                state.doc.objects[id]?.provenance?.state === "approved",
            )
              ? "В код"
              : "Гипотеза (не в коде)"
          }
          onClick={() =>
            api.setProvenance(
              state.selected.some(
                id =>
                  state.doc.objects[id]?.provenance?.state === "proposed" ||
                  state.doc.objects[id]?.provenance?.state === "approved",
              )
                ? "implemented"
                : "proposed",
            )
          }
        >
          H
        </button>
        <button
          type="button"
          className="board-sel-action"
          aria-label="Развернуть выбранный блок"
          title="Expand block"
          disabled={!docId || state.selected.length !== 1}
          onClick={() => {
            if (!docId || state.selected.length !== 1) return;
            void fetch("http://127.0.0.1:8790/st3/expand", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                docId,
                parentId: state.selected[0],
                level: 1,
              }),
            });
          }}
        >
          +
        </button>
        <button
          type="button"
          className="board-sel-action"
          aria-label="Открыть карту кода"
          title="Открыть карту кода"
          disabled={!docId || state.selected.length !== 1}
          onClick={() => {
            if (docId && state.selected.length === 1)
              onCodeMap(state.selected[0]);
          }}
        >
          C
        </button>
        <button
          type="button"
          className="board-sel-action"
          aria-label="Свернуть выбранный блок"
          title="Collapse block"
          disabled={!docId || state.selected.length !== 1}
          onClick={() => {
            if (!docId || state.selected.length !== 1) return;
            void fetch("http://127.0.0.1:8790/st3/collapse", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                docId,
                parentId: state.selected[0],
                collapsed: true,
              }),
            });
          }}
        >
          −
        </button>
        <button
          type="button"
          className="board-sel-action"
          aria-label="Focus selection"
          title="Focus: работать только с этим scope"
          onClick={onFocus}
        >
          F
        </button>
        <button
          type="button"
          className="board-sel-action"
          aria-label="Duplicate selection"
          title="Duplicate (⌘D)"
          onClick={() => api.duplicateSelection()}
        >
          {DuplicateIcon}
        </button>
        <button
          type="button"
          className="board-sel-action board-sel-action--danger"
          aria-label="Delete selection"
          title="Delete"
          onClick={() => api.removeSelected()}
        >
          {TrashIcon}
        </button>
        {codeMenu && inCode ? (
          <div
            className="board-code-menu"
            role="menu"
            aria-label="Code language"
            onMouseDown={event => event.stopPropagation()}
          >
            {CODE_LANGUAGES.map(language => (
              <button
                key={language.value}
                type="button"
                role="menuitemradio"
                aria-checked={codeLanguage === language.value}
                onMouseDown={event => {
                  event.preventDefault();
                  applyCodeLanguage(language.value);
                }}
              >
                {language.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </BoardSelection>
  );
}

function CapIcon({ cap, side }: { cap: ConnectorCap; side: "start" | "end" }) {
  const start = side === "start";
  return (
    <svg viewBox="0 0 20 16" aria-hidden="true" focusable="false">
      <line
        x1="4"
        y1="8"
        x2="16"
        y2="8"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      {cap === "arrow" ? (
        <path
          d={
            start
              ? "M1.25 8 L6.75 4.5 L6.75 11.5 Z"
              : "M18.75 8 L13.25 4.5 L13.25 11.5 Z"
          }
          fill="currentColor"
        />
      ) : null}
      {cap === "circle" ? (
        <circle cx={start ? 4 : 16} cy="8" r="2.6" fill="currentColor" />
      ) : null}
      {cap === "diamond" ? (
        <path
          d={
            start
              ? "M0.7 8 L4 4.8 L7.3 8 L4 11.2 Z"
              : "M19.3 8 L16 4.8 L12.7 8 L16 11.2 Z"
          }
          fill="currentColor"
        />
      ) : null}
    </svg>
  );
}

function LineStyleIcon({ dashed }: { dashed: boolean }) {
  return (
    <svg viewBox="0 0 20 16" aria-hidden="true" focusable="false">
      {dashed ? (
        <path
          d="M3 8h3.5 M9.5 8h3.5 M16 8h1"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      ) : (
        <line
          x1="3"
          y1="8"
          x2="17"
          y2="8"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

function ConnectorMenu({ state, api }: { state: BoardState; api: BoardApi }) {
  const [openMenu, setOpenMenu] = React.useState<
    "start" | "middle" | "end" | "shape" | "color" | null
  >(null);
  const id = state.selectedConnector;
  const connector = id
    ? state.doc.connectors.find(item => item.id === id)
    : null;
  if (!id || !connector) return null;
  const style = connectorStyle(connector);
  const route = api.connectorRoute(state, id);
  if (route.length < 2) return null;
  const xs = route.map(point => point.x);
  const ys = route.map(point => point.y);
  const mid = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: Math.min(...ys),
  };
  const join = JOIN_OPTIONS.find(option => option.value === style.join);
  const toggle = (menu: typeof openMenu) =>
    setOpenMenu(current => (current === menu ? null : menu));
  const choose = (patch: Parameters<typeof api.setConnectorStyle>[1]) => {
    api.setConnectorStyle(id, patch);
    setOpenMenu(null);
  };

  return (
    <div className="board-edge-menu-anchor" style={{ left: mid.x, top: mid.y }}>
      <div
        className="board-edge-menu"
        onPointerDown={event => event.stopPropagation()}
      >
        <div className="board-edge-menu-group">
          <button
            type="button"
            className="board-edge-trigger"
            aria-label="Start cap"
            aria-haspopup="menu"
            aria-expanded={openMenu === "start"}
            title="Start cap"
            data-open={openMenu === "start" ? "" : undefined}
            onClick={() => toggle("start")}
          >
            <CapIcon cap={style.start} side="start" />
            <span className="board-edge-caret" aria-hidden="true">
              ▾
            </span>
          </button>
          {openMenu === "start" ? (
            <div className="board-edge-popover" role="menu">
              {CAP_OPTIONS.map(option => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={style.start === option.value}
                  aria-label={`Start ${option.label}`}
                  title={`Start ${option.label}`}
                  onClick={() => choose({ start: option.value })}
                >
                  <CapIcon cap={option.value} side="start" />
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="board-edge-menu-group">
          <button
            type="button"
            className="board-edge-trigger"
            aria-label="Line style"
            aria-haspopup="menu"
            aria-expanded={openMenu === "middle"}
            title="Line style"
            data-open={openMenu === "middle" ? "" : undefined}
            onClick={() => toggle("middle")}
          >
            <LineStyleIcon dashed={style.dash === "dashed"} />
            <span className="board-edge-caret" aria-hidden="true">
              ▾
            </span>
          </button>
          {openMenu === "middle" ? (
            <div className="board-edge-popover" role="menu">
              {[false, true].map(dashed => (
                <button
                  key={String(dashed)}
                  type="button"
                  role="menuitemradio"
                  aria-checked={(style.dash === "dashed") === dashed}
                  aria-label={dashed ? "Dashed line" : "Solid line"}
                  title={dashed ? "Dashed line" : "Solid line"}
                  onClick={() => choose({ dash: dashed ? "dashed" : "solid" })}
                >
                  <LineStyleIcon dashed={dashed} />
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="board-edge-menu-group">
          <button
            type="button"
            className="board-edge-trigger"
            aria-label="End cap"
            aria-haspopup="menu"
            aria-expanded={openMenu === "end"}
            title="End cap"
            data-open={openMenu === "end" ? "" : undefined}
            onClick={() => toggle("end")}
          >
            <CapIcon cap={style.end} side="end" />
            <span className="board-edge-caret" aria-hidden="true">
              ▾
            </span>
          </button>
          {openMenu === "end" ? (
            <div className="board-edge-popover" role="menu">
              {CAP_OPTIONS.map(option => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={style.end === option.value}
                  aria-label={`End ${option.label}`}
                  title={`End ${option.label}`}
                  onClick={() => choose({ end: option.value })}
                >
                  <CapIcon cap={option.value} side="end" />
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="board-edge-menu-group">
          <button
            type="button"
            className="board-edge-trigger"
            aria-label="Edge shape"
            aria-haspopup="menu"
            aria-expanded={openMenu === "shape"}
            title="Edge shape"
            data-open={openMenu === "shape" ? "" : undefined}
            onClick={() => toggle("shape")}
          >
            {join?.icon}
            <span className="board-edge-caret" aria-hidden="true">
              ▾
            </span>
          </button>
          {openMenu === "shape" ? (
            <div className="board-edge-popover" role="menu">
              {JOIN_OPTIONS.map(option => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={style.join === option.value}
                  aria-label={`${option.label} edge`}
                  title={`${option.label} edge`}
                  onClick={() => choose({ join: option.value })}
                >
                  {option.icon}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="board-edge-menu-group">
          <button
            type="button"
            className="board-edge-trigger"
            aria-label="Edge color"
            aria-haspopup="menu"
            aria-expanded={openMenu === "color"}
            title="Edge color"
            data-open={openMenu === "color" ? "" : undefined}
            onClick={() => toggle("color")}
          >
            <span
              className="board-edge-dot"
              style={{ background: EDGE_COLORS[style.color].stroke }}
            />
            <span className="board-edge-caret" aria-hidden="true">
              ▾
            </span>
          </button>
          {openMenu === "color" ? (
            <div
              className="board-edge-popover board-edge-popover--colors"
              role="menu"
            >
              {[SHAPE_SOLID_COLOR_IDS, SHAPE_TINT_COLOR_IDS].map(
                (row, index) => (
                  <div className="board-edge-color-row" key={index}>
                    {row.map(color => (
                      <button
                        key={color}
                        type="button"
                        className="board-edge-swatch"
                        style={{ background: EDGE_COLORS[color].stroke }}
                        data-active={style.color === color ? "" : undefined}
                        aria-label={`Edge color ${EDGE_COLORS[color].label}`}
                        title={EDGE_COLORS[color].label}
                        onClick={() => choose({ color })}
                      />
                    ))}
                  </div>
                ),
              )}
            </div>
          ) : null}
        </div>
        <button
          type="button"
          className="board-sel-action board-sel-action--danger"
          aria-label="Delete connection"
          title="Delete connection"
          onClick={() => api.deleteConnector(id)}
        >
          {TrashIcon}
        </button>
      </div>
    </div>
  );
}

function ConnectorPathEditor({
  state,
  api,
}: {
  state: BoardState;
  api: BoardApi;
}) {
  const id = state.selectedConnector;
  const connector = id
    ? state.doc.connectors.find(item => item.id === id)
    : null;
  if (!id || !connector) return null;
  const style = connectorStyle(connector);
  const route = api.connectorRoute(state, id);
  if (route.length < 2) return null;
  const start = route[0];
  const end = route[route.length - 1];

  return (
    <div className="board-path-editor">
      <button
        type="button"
        className="board-path-endpoint"
        style={{ left: start.x, top: start.y }}
        aria-label="Move start endpoint"
        title="Drag to reattach the start"
        tabIndex={-1}
        onPointerDown={event => {
          event.preventDefault();
          event.stopPropagation();
          api.startReconnect(id, "from", event.nativeEvent);
        }}
      />
      <button
        type="button"
        className="board-path-endpoint board-path-endpoint--end"
        style={{ left: end.x, top: end.y }}
        aria-label="Move end endpoint"
        title="Drag to reattach the end"
        tabIndex={-1}
        onPointerDown={event => {
          event.preventDefault();
          event.stopPropagation();
          api.startReconnect(id, "to", event.nativeEvent);
        }}
      />
      {style.join === "elbow"
        ? route.slice(0, -1).map((point, index) => {
            const next = route[index + 1];
            const length = Math.hypot(next.x - point.x, next.y - point.y);
            if (length < 18) return null;
            const horizontal = point.y === next.y;
            return (
              <button
                key={`segment-${index}`}
                type="button"
                className={`board-path-segment board-path-segment--${
                  horizontal ? "h" : "v"
                }`}
                style={{
                  left: (point.x + next.x) / 2,
                  top: (point.y + next.y) / 2,
                }}
                aria-label={`Move ${
                  horizontal ? "horizontal" : "vertical"
                } segment`}
                title="Drag to move · double-click to merge away"
                tabIndex={-1}
                onPointerDown={event => {
                  event.preventDefault();
                  event.stopPropagation();
                  api.startPathSegment(id, index, event.nativeEvent);
                }}
                onDoubleClick={event => {
                  event.preventDefault();
                  event.stopPropagation();
                  api.removePathSegment(id, index);
                }}
              >
                <svg viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M6 1.5v9M3.5 4 6 1.5 8.5 4M3.5 8 6 10.5 8.5 8" />
                </svg>
              </button>
            );
          })
        : null}
      {style.join === "elbow"
        ? route.slice(1, -1).map((point, index) => (
            <button
              key={`joint-${index}`}
              type="button"
              className="board-path-joint"
              style={{ left: point.x, top: point.y }}
              aria-label={`Joint ${index + 1}`}
              title="Drag joint · double-click to remove"
              tabIndex={-1}
              onPointerDown={event => {
                event.preventDefault();
                event.stopPropagation();
                api.startPathJoint(id, index + 1, event.nativeEvent);
              }}
              onDoubleClick={event => {
                event.preventDefault();
                event.stopPropagation();
                api.removePathJoint(id, index + 1);
              }}
            />
          ))
        : null}
    </div>
  );
}

function PathSnapGuide({ state, api }: { state: BoardState; api: BoardApi }) {
  const snap = state.pathSnap;
  const id = state.selectedConnector;
  if (!snap || !id) return null;
  const route = api.connectorRoute(state, id);
  if (route.length < 2) return null;
  const xs = route.map(point => point.x);
  const ys = route.map(point => point.y);
  const pad = 80;
  const minX = Math.min(...xs) - pad;
  const maxX = Math.max(...xs) + pad;
  const minY = Math.min(...ys) - pad;
  const maxY = Math.max(...ys) + pad;
  return (
    <div
      className={`board-path-snap-guide board-path-snap-guide--${snap.axis}`}
      style={
        snap.axis === "x"
          ? { left: snap.value, top: minY, height: maxY - minY }
          : { top: snap.value, left: minX, width: maxX - minX }
      }
    />
  );
}

type ContextAction = {
  label: string;
  disabled?: boolean;
  run: () => void;
};

function ContextMenuSection({
  actions,
  onClose,
}: {
  actions: ContextAction[];
  onClose: () => void;
}) {
  return (
    <>
      {actions.map(action => (
        <button
          key={action.label}
          type="button"
          disabled={action.disabled}
          onClick={() => {
            action.run();
            onClose();
          }}
        >
          {action.label}
        </button>
      ))}
    </>
  );
}

function ObjectContextMenu({
  state,
  api,
  at,
  onClose,
}: {
  state: BoardState;
  api: BoardApi;
  at: { x: number; y: number };
  onClose: () => void;
}) {
  const selected = state.selected.length > 0;
  const hasGroup = Boolean(
    state.doc.groups?.some(group =>
      group.objectIds.some(id => state.selected.includes(id)),
    ),
  );
  const zActions: ContextAction[] = [
    {
      label: "Bring forward",
      disabled: !selected,
      run: () => api.reorderSelection("forward"),
    },
    {
      label: "Bring to front",
      disabled: !selected,
      run: () => api.reorderSelection("front"),
    },
    {
      label: "Bring backward",
      disabled: !selected,
      run: () => api.reorderSelection("backward"),
    },
    {
      label: "Bring to back",
      disabled: !selected,
      run: () => api.reorderSelection("back"),
    },
  ];
  const editActions: ContextAction[] = [
    { label: "Copy", disabled: !selected, run: () => api.copySelection() },
    { label: "Paste", disabled: !api.canPaste(), run: () => api.paste() },
    {
      label: "Clone",
      disabled: !selected,
      run: () => api.duplicateSelection(),
    },
    {
      label: "Delete",
      disabled: !selected,
      run: () => api.removeSelected(),
    },
  ];
  const allLocked =
    selected &&
    state.selected.every(id => Boolean(state.doc.objects[id]?.locked));
  const anyHidden = Object.values(state.doc.objects).some(o => o.hidden);
  const visibilityActions: ContextAction[] = [
    {
      label: allLocked ? "Unlock" : "Lock",
      disabled: !selected,
      run: () => api.setLocked(!allLocked),
    },
    {
      label: "Hide",
      disabled: !selected,
      run: () => api.setHidden(true),
    },
    {
      label: "Show hidden",
      disabled: !anyHidden,
      run: () => api.showHidden(),
    },
  ];
  const groupActions: ContextAction[] = [
    {
      label: "Group",
      disabled: state.selected.length < 2,
      run: () => api.groupSelection(),
    },
    {
      label: "Ungroup",
      disabled: !hasGroup,
      run: () => api.ungroupSelection(),
    },
  ];
  return (
    <div
      className="board-context-menu"
      style={{ left: at.x, top: at.y }}
      onPointerDown={event => event.stopPropagation()}
    >
      <ContextMenuSection actions={zActions} onClose={onClose} />
      <hr />
      <ContextMenuSection actions={editActions} onClose={onClose} />
      <hr />
      <ContextMenuSection actions={visibilityActions} onClose={onClose} />
      <hr />
      <ContextMenuSection actions={groupActions} onClose={onClose} />
    </div>
  );
}

function GapGuides({ guides }: { guides: BoardState["gapGuides"] }) {
  if (!guides.length) return null;
  return (
    <>
      {guides.map(guide => {
        const horizontal = guide.axis === "x";
        return (
          <div
            className={`board-gap-guide board-gap-guide--${guide.axis}`}
            key={`${guide.axis}-${guide.x1}-${guide.y1}-${guide.gap}`}
            style={
              horizontal
                ? {
                    left: guide.x1,
                    top: guide.y1,
                    width: Math.max(0, guide.x2 - guide.x1),
                  }
                : {
                    left: guide.x1,
                    top: guide.y1,
                    height: Math.max(0, guide.y2 - guide.y1),
                  }
            }
          />
        );
      })}
    </>
  );
}

function ConnectDropMenu({ state, api }: { state: BoardState; api: BoardApi }) {
  const drop = state.connectDrop;
  if (!drop) return null;
  return (
    <div
      className="board-connect-menu"
      style={{ left: drop.x, top: drop.y }}
      onPointerDown={event => event.stopPropagation()}
    >
      <span className="board-connect-menu-label">Add here</span>
      <div className="board-connect-menu-actions">
        <button
          type="button"
          onClick={() => api.addConnectTarget("sticker")}
          title="Add a sticky note and connect it"
        >
          <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
            <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
            <path d="M6 5.5h4M6 8h4M6 10.5h2" />
          </svg>
          Sticky
        </button>
        <button
          type="button"
          onClick={() => api.addConnectTarget("shape")}
          title="Add a rectangle and connect it"
        >
          <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
            <rect x="2.5" y="3.5" width="11" height="9" rx="2" />
          </svg>
          Shape
        </button>
        <button
          type="button"
          onClick={() => api.addConnectTarget("clone")}
          title="Clone the source object and connect it"
        >
          <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
            <rect x="2.5" y="2.5" width="8" height="8" rx="1.5" />
            <path d="M5.5 13.5h6a2 2 0 0 0 2-2v-6" />
          </svg>
          Clone
        </button>
      </div>
    </div>
  );
}

type ShareRole = "private" | "viewer" | "editor";

const SHARE_OPTIONS: { value: ShareRole; label: string; detail: string }[] = [
  { value: "private", label: "Private", detail: "Only members can open" },
  {
    value: "viewer",
    label: "View only",
    detail: "Anyone with the link can view",
  },
  {
    value: "editor",
    label: "Can edit",
    detail: "Anyone with the link can edit",
  },
];

function ShareLoadError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <p className="board-share-error" role="alert">
      {message}
      <button
        type="button"
        aria-label="Retry loading sharing settings"
        onClick={onRetry}
      >
        Retry
      </button>
    </p>
  );
}

function ShareDialog({
  docId,
  role,
  onClose,
}: {
  docId: string;
  role: BoardRole;
  onClose: () => void;
}) {
  const [shareRole, setShareRole] = React.useState<ShareRole>("private");
  const [loaded, setLoaded] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [error, setError] = React.useState("");
  const [attempt, setAttempt] = React.useState(0);
  const copyTimer = React.useRef<number | null>(null);
  const cardRef = React.useRef<HTMLElement>(null);
  const savingRef = React.useRef(false);
  const canManage = role === "owner";

  React.useEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const node = cardRef.current;
    const focusable = node
      ? [
          ...node.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ]
      : [];
    focusable[0]?.focus();
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !cardRef.current) return;
      const focusable = [
        ...cardRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ];
      if (!focusable.length) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  React.useEffect(() => {
    let active = true;
    void fetch(`/api/docs/${docId}/share`, {
      signal: timeoutSignal(10_000),
    })
      .then(response => (response.ok ? response.json() : Promise.reject()))
      .then((data: { shareRole?: ShareRole }) => {
        if (!active) return;
        setLoaded(true);
        if (data.shareRole) setShareRole(data.shareRole);
      })
      .catch(() => {
        if (active) setError("Could not load sharing settings");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // attempt is a deliberate retry trigger.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [docId, attempt]);

  const change = async (next: ShareRole) => {
    if (!canManage || next === shareRole || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/docs/${docId}/share`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shareRole: next }),
        signal: timeoutSignal(10_000),
      });
      if (!response.ok) throw new Error("Could not update sharing");
      setShareRole(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Update failed");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const retryLoad = () => {
    setError("");
    setLoaded(false);
    setLoading(true);
    setAttempt(value => value + 1);
  };

  const copy = async () => {
    setError("");
    setCopied(false);
    const ok = await copyText(`${window.location.origin}/board/${docId}`);
    if (!ok) {
      setError("Could not copy the link");
      return;
    }
    setCopied(true);
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => {
      copyTimer.current = null;
      setCopied(false);
    }, 1_600);
  };

  return (
    <div
      className="board-share-backdrop"
      onPointerDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={cardRef}
        className="board-share-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-title"
        aria-busy={loading || saving}
      >
        <header>
          <div>
            <h2 id="share-title">Share board</h2>
            <p>Control who can open this link.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        {loading ? (
          <p className="board-share-note" role="status">
            Loading…
          </p>
        ) : null}
        <div
          className="board-share-options"
          role="group"
          aria-label="Board access"
        >
          {SHARE_OPTIONS.map(option => (
            <button
              type="button"
              key={option.value}
              className="board-share-option"
              data-active={shareRole === option.value ? "" : undefined}
              aria-pressed={shareRole === option.value}
              disabled={!canManage || !loaded || loading || saving}
              onClick={() => void change(option.value)}
            >
              <span>{option.label}</span>
              <small>{option.detail}</small>
            </button>
          ))}
        </div>
        <div className="board-share-link">
          <input
            readOnly
            value={`${window.location.origin}/board/${docId}`}
            aria-label="Board link"
          />
          <button type="button" onClick={() => void copy()}>
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
        {!canManage ? (
          <p className="board-share-note">Only the owner can change access.</p>
        ) : null}
        {error ? <ShareLoadError message={error} onRetry={retryLoad} /> : null}
      </section>
    </div>
  );
}

const userName = (user: BoardUser) =>
  (user.name?.trim() || user.email.split("@")[0] || "You").trim();

const userInitials = (user: BoardUser) => {
  const parts = userName(user).split(/\s+/).filter(Boolean);
  const initials =
    parts.length > 1
      ? `${parts[0][0]}${parts[1][0]}`
      : (parts[0] ?? "You").slice(0, 2);
  return initials.toUpperCase().slice(0, 2);
};

function UserAvatar({ user }: { user: BoardUser }) {
  return (
    <span className="board-user-avatar" aria-hidden="true">
      {user.picture ? (
        <img src={user.picture} alt="" referrerPolicy="no-referrer" />
      ) : (
        userInitials(user)
      )}
    </span>
  );
}

function AccountMenu({
  user,
  onClose,
  onExportJam,
  onImportJam,
}: {
  user: BoardUser;
  onClose: () => void;
  onExportJam?: () => void;
  onImportJam?: () => void;
}) {
  return (
    <div className="board-user-menu">
      <div className="board-user-menu-head">
        <UserAvatar user={user} />
        <div>
          <strong>{userName(user)}</strong>
          <span>{user.email}</span>
        </div>
      </div>
      {onExportJam ? (
        <button type="button" onClick={() => { onClose(); onExportJam(); }}>
          Export .jam
        </button>
      ) : null}
      {onImportJam ? (
        <button type="button" onClick={() => { onClose(); onImportJam(); }}>
          Import .jam
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => {
          onClose();
          void logoutTo("/login");
        }}
      >
        Switch account
      </button>
      <button
        type="button"
        onClick={() => {
          onClose();
          void logoutTo("/");
        }}
      >
        Sign out
      </button>
    </div>
  );
}

function DocumentStatus({
  title,
  users,
  readOnly,
  canShare,
  user,
  signInHref,
  commentCount,
  commentUnread,
  commentsOpen,
  canComment,
  historyOpen,
  canHistory,
  actionsOpen,
  canActions,
  onToggleActions,
  integrationsOpen,
  canIntegrations,
  onToggleIntegrations,
  agentOpen,
  canAgent,
  onToggleComments,
  onToggleHistory,
  onToggleAgent,
  onShare,
  onTitleChange,
  onExportJam,
  onImportJam,
  sectionTabs,
}: {
  title: string;
  users: IBoardPresenceUser[];
  readOnly: boolean;
  canShare: boolean;
  user?: BoardUser | null;
  signInHref: string;
  commentCount: number;
  commentUnread: number;
  commentsOpen: boolean;
  canComment: boolean;
  historyOpen: boolean;
  canHistory: boolean;
  agentOpen: boolean;
  canAgent: boolean;
  onToggleComments: () => void;
  onToggleHistory: () => void;
  actionsOpen: boolean;
  canActions: boolean;
  onToggleActions: () => void;
  integrationsOpen: boolean;
  canIntegrations: boolean;
  onToggleIntegrations: () => void;
  onToggleAgent: () => void;
  onShare: () => void;
  onTitleChange: (title: string) => void;
  onExportJam?: () => void;
  onImportJam?: () => void;
  sectionTabs?: React.ReactNode;
}) {
  const [accountOpen, setAccountOpen] = React.useState(false);
  const accountRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!accountOpen) return;
    const close = (event: PointerEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) {
        setAccountOpen(false);
      }
    };
    document.addEventListener("pointerdown", close, true);
    return () => document.removeEventListener("pointerdown", close, true);
  }, [accountOpen]);

  const commitTitle = (element: HTMLSpanElement) => {
    const next = element.textContent?.trim() ?? "";
    if (!next) {
      element.textContent = title;
      return;
    }
    onTitleChange(next);
  };
  const collaborators = user
    ? users.filter(person => person.userId !== user.id)
    : users;

  return (
    <div className="board-top">
      <div className="board-pill board-title-pill board-title-pill--status">
        <a
          className="board-back-arrow"
          href="/"
          aria-label="Back to files"
          title="Back to files"
        >
          ←
        </a>
        <span
          className="board-title"
          contentEditable={!readOnly}
          suppressContentEditableWarning
          spellCheck={false}
          role={readOnly ? undefined : "textbox"}
          tabIndex={readOnly ? undefined : 0}
          aria-label="Board title"
          title={readOnly ? title : "Rename board"}
          onBlur={event => commitTitle(event.currentTarget)}
          onKeyDown={event => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
            if (event.key === "Escape") {
              event.preventDefault();
              event.currentTarget.textContent = title;
              event.currentTarget.blur();
            }
          }}
        >
          {title}
        </span>
        {canAgent ? (
          <button
            type="button"
            className="board-icon-btn board-agent-button"
            aria-label="Board agent"
            aria-pressed={agentOpen}
            title="Board agent"
            onClick={onToggleAgent}
          >
            <AgentIcon />
          </button>
        ) : null}
        {canComment ? (
          <button
            type="button"
            className="board-icon-btn board-comments-button"
            aria-label={`Comments (${commentCount})`}
            aria-pressed={commentsOpen}
            data-unread={commentUnread ? "" : undefined}
            title="Comments"
            onClick={onToggleComments}
          >
            <CommentIcon />
            {commentCount > 0 ? (
              <span
                className="board-comments-count"
                data-large={commentCount > 9 ? "" : undefined}
              >
                {commentCount > 99 ? "99+" : commentCount}
              </span>
            ) : null}
          </button>
        ) : null}
        {canActions ? (
          <button
            type="button"
            className="board-icon-btn board-actions-button"
            aria-label="Agent activity"
            aria-pressed={actionsOpen}
            title="Agent activity"
            onClick={onToggleActions}
          >
            ↺
          </button>
        ) : null}
        {canIntegrations ? (
          <button
            type="button"
            className="board-icon-btn board-integrations-button"
            aria-label="Integrations"
            aria-pressed={integrationsOpen}
            title="Integrations"
            onClick={onToggleIntegrations}
          >
            ⛓
          </button>
        ) : null}
        {canHistory ? (
          <button
            type="button"
            className="board-icon-btn board-history-button"
            aria-label="Version history"
            aria-pressed={historyOpen}
            title="Version history"
            onClick={onToggleHistory}
          >
            <HistoryIcon />
          </button>
        ) : null}
        {readOnly ? <span className="board-view-only">View only</span> : null}
        {canShare ? (
          <button
            type="button"
            className="board-share-button"
            onClick={onShare}
          >
            Share
          </button>
        ) : null}
        {collaborators.length ? (
          <>
            <span className="board-status-divider" aria-hidden="true" />
            <span
              className="board-presence-avatars"
              aria-label={`${collaborators.length} collaborators online`}
            >
              {collaborators.slice(0, 4).map(person => (
                <span
                  className="board-presence-avatar"
                  key={person.clientId}
                  style={{ background: person.color ?? "var(--b-accent)" }}
                  title={person.name}
                >
                  {person.picture ? (
                    <img
                      src={person.picture}
                      alt=""
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    person.name
                      .replace(/^Guest /, "")
                      .slice(0, 2)
                      .toUpperCase()
                  )}
                </span>
              ))}
            </span>
          </>
        ) : null}
        {sectionTabs}
        <span className="board-status-divider" aria-hidden="true" />
        {user ? (
          <div className="board-user" ref={accountRef}>
            <button
              type="button"
              className="board-user-button"
              onClick={() => setAccountOpen(open => !open)}
              aria-label="Account menu"
              aria-expanded={accountOpen}
            >
              <UserAvatar user={user} />
            </button>
            {accountOpen ? (
              <AccountMenu user={user} onClose={() => setAccountOpen(false)} onExportJam={onExportJam} onImportJam={onImportJam} />
            ) : null}
          </div>
        ) : (
          <a className="board-signin" href={signInHref}>
            Sign in
          </a>
        )}
      </div>
    </div>
  );
}

function Toolbar({
  state,
  api,
  readOnly,
  canComment,
  commentMode,
  onSearchImages,
  onSearchIcons,
  onToggleComment,
  onExitComment,
}: {
  state: BoardState;
  api: BoardApi;
  readOnly: boolean;
  canComment: boolean;
  commentMode: boolean;
  onSearchImages: () => void;
  onSearchIcons: () => void;
  onToggleComment: () => void;
  onExitComment: () => void;
}) {
  const [shapeMenu, setShapeMenu] = React.useState(false);
  const shapeRef = React.useRef<HTMLDivElement>(null);
  const tools = [
    { tool: "select" as const, label: "Select", shortcut: "V" },
    { tool: "hand" as const, label: "Hand", shortcut: "H" },
    { tool: "sticky" as const, label: "Sticky note", shortcut: "S" },
  ];
  const shapeActive = SHAPE_TOOLS.some(item => item.tool === state.tool);
  const chooseTool = (
    tool:
      | "select"
      | "hand"
      | "sticky"
      | "rect"
      | "ellipse"
      | "diamond"
      | "text"
      | "section",
  ) => {
    onExitComment();
    api.setTool(tool);
  };
  React.useEffect(() => {
    if (!shapeMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!shapeRef.current?.contains(event.target as Node))
        setShapeMenu(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [shapeMenu]);

  if (readOnly) {
    if (!canComment) return null;
    return (
      <div className="board-tools" role="toolbar" aria-label="Board tools">
        <button
          type="button"
          className="board-tool board-comment-tool"
          aria-label="Comment"
          aria-pressed={commentMode}
          title="Comment"
          onClick={onToggleComment}
        >
          <CommentIcon />
        </button>
      </div>
    );
  }

  return (
    <div className="board-tools" role="toolbar" aria-label="Board tools">
      {tools.map((tool, index) => (
        <React.Fragment key={tool.tool}>
          {index === 2 ? <span className="board-tools-divider" /> : null}
          <button
            type="button"
            className="board-tool"
            aria-label={`${tool.label} (${tool.shortcut})`}
            aria-pressed={state.tool === tool.tool}
            title={`${tool.label} (${tool.shortcut})`}
            onClick={() => chooseTool(tool.tool)}
          >
            {TOOL_ICON[tool.tool]}
          </button>
        </React.Fragment>
      ))}
      <div ref={shapeRef} className="board-tool-group">
        <button
          type="button"
          className="board-tool board-tool--shape"
          aria-label="Shape tools"
          aria-haspopup="menu"
          aria-expanded={shapeMenu}
          aria-pressed={shapeActive}
          title="Shape (R, O, D)"
          onClick={() => setShapeMenu(open => !open)}
        >
          {shapeActive ? TOOL_ICON[state.tool] : TOOL_ICON.rect}
          <span className="board-tool-caret" aria-hidden="true" />
        </button>
        {shapeMenu ? (
          <div className="board-shape-menu" role="menu">
            {SHAPE_TOOLS.map(item => (
              <button
                key={item.tool}
                type="button"
                className="board-tool"
                role="menuitemradio"
                aria-checked={state.tool === item.tool}
                aria-label={`${item.label} (${item.shortcut})`}
                title={`${item.label} (${item.shortcut})`}
                onClick={() => {
                  chooseTool(item.tool);
                  setShapeMenu(false);
                }}
              >
                {TOOL_ICON[item.tool]}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className="board-tool"
        aria-label="Text (T)"
        aria-pressed={state.tool === "text"}
        title="Text (T)"
        onClick={() => chooseTool("text")}
      >
        {TOOL_ICON.text}
      </button>
      <button
        type="button"
        className="board-tool"
        aria-label="Section (F)"
        aria-pressed={state.tool === "section"}
        title="Section (F)"
        onClick={() => chooseTool("section")}
      >
        {TOOL_ICON.section}
      </button>
      <button
        type="button"
        className="board-tool"
        aria-label="Search images"
        title="Search images"
        onClick={() => {
          onExitComment();
          onSearchImages();
        }}
      >
        {ImageIcon}
      </button>
      <button
        type="button"
        className="board-tool"
        aria-label="Insert icon"
        title="Insert icon"
        onClick={() => {
          onExitComment();
          onSearchIcons();
        }}
      >
        {IconGlyph}
      </button>
      {canComment ? (
        <button
          type="button"
          className="board-tool board-comment-tool"
          aria-label="Comment"
          aria-pressed={commentMode}
          title="Comment"
          onClick={onToggleComment}
        >
          <CommentIcon />
        </button>
      ) : null}
    </div>
  );
}

type ImageSearchResult = {
  id: string;
  title: string;
  thumbnail: string;
  width: number | null;
  height: number | null;
  format: string;
  creator: string | null;
  license: string | null;
  licenseUrl: string | null;
  landingUrl: string | null;
  provider: string | null;
  icon?: boolean;
};

const imageResultMeta = (result: ImageSearchResult) => {
  const size =
    result.width && result.height
      ? `${result.width}×${result.height}`
      : "Unknown size";
  return `${size} · ${result.format}`;
};

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsDataURL(blob);
  });

const svgToPng = async (blob: Blob) => {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.drawImage(image, 0, 0, 512, 512);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
};

const insertSearchImage = async (
  api: BoardApi,
  result: ImageSearchResult,
  uploadImage?: (file: Blob) => Promise<string | null>,
  surface: IconSurface = "transparent",
  isAlive?: () => boolean,
) => {
  const response = await fetch(result.thumbnail, {
    signal: timeoutSignal(15_000),
  });
  if (!response.ok) throw new Error("Could not download image");
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > 10 * 1024 * 1024) throw new Error("Image is too large");
  const blob = await response.blob();
  if (!blob.type.startsWith("image/")) throw new Error("Not an image");
  if (blob.size > 10 * 1024 * 1024) throw new Error("Image is too large");
  const card = result.icon && surface === "card";
  const file = card
    ? new Blob([wrapIconSvg(await blob.text(), "card")], {
        type: "image/svg+xml",
      })
    : blob;
  if (isAlive && !isAlive()) return;
  const uploaded = uploadImage
    ? await uploadImage(file).catch(() => null)
    : null;
  const data =
    uploaded?.trim() ||
    (card
      ? await blobToDataUrl(file)
      : result.icon
        ? await svgToPng(blob)
        : await blobToDataUrl(blob));
  if (isAlive && !isAlive()) return;
  const size = result.icon ? 96 : undefined;
  api.addImage(
    data,
    size ?? result.width ?? 640,
    size ?? result.height ?? 480,
    undefined,
    result.title,
    Boolean(result.icon),
  );
};

type DirectOpenverseImage = {
  id: string;
  title?: string | null;
  url?: string | null;
  width?: number | null;
  height?: number | null;
  filetype?: string | null;
  creator?: string | null;
  license?: string | null;
  license_url?: string | null;
  foreign_landing_url?: string | null;
  provider?: string | null;
  thumbnail?: string | null;
};

const directFormat = (image: DirectOpenverseImage) => {
  const extension = image.url?.split("?")[0]?.split(".").pop();
  const value = image.filetype ?? extension ?? "image";
  return value.toUpperCase() === "JPG" ? "JPEG" : value.toUpperCase();
};

const directImage = (image: DirectOpenverseImage): ImageSearchResult => ({
  id: image.id,
  title: image.title?.trim() || "Untitled image",
  thumbnail: image.thumbnail ?? `/api/images/openverse/${image.id}`,
  width: image.width ?? null,
  height: image.height ?? null,
  format: directFormat(image),
  creator: image.creator ?? null,
  license: image.license ?? null,
  licenseUrl: image.license_url ?? null,
  landingUrl: image.foreign_landing_url ?? null,
  provider: image.provider ?? null,
});

type IconifyCollection = {
  name?: string;
  license?: { title?: string; url?: string };
};

const iconQuery = (query: string) =>
  /\b(icon|icons|logo|logos)\b/i.test(query)
    ? query
        .replace(/\b(icon|icons|logo|logos)\b/gi, "")
        .replace(/\s+/g, " ")
        .trim()
    : "";

const searchIcons = async (
  query: string,
  force = false,
): Promise<ImageSearchResult[]> => {
  const cleaned = query
    .replace(/\b(icon|icons|logo|logos)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  const iconTerm = force ? cleaned || query.trim() : iconQuery(query);
  if (!iconTerm) return [];
  try {
    const response = await fetch(
      `https://api.iconify.design/search?query=${encodeURIComponent(iconTerm)}&limit=12`,
      { signal: timeoutSignal(10_000) },
    );
    if (!response.ok) return [];
    const data = (await response.json()) as {
      icons?: string[];
      collections?: Record<string, IconifyCollection>;
    };
    return (data.icons ?? []).flatMap(name => {
      const [prefix, icon] = name.split(":");
      if (!prefix || !icon) return [];
      const collection = data.collections?.[prefix];
      const dark =
        document.querySelector(".board-root")?.getAttribute("data-theme") ===
        "dark";
      const thumbnail = iconifyIconUrl(
        prefix,
        icon,
        dark ? "#f0ece2" : undefined,
      );
      if (!thumbnail) return [];
      return [
        {
          id: `icon-${name}`,
          title: icon.replace(/-/g, " "),
          thumbnail,
          width: 256,
          height: 256,
          format: "SVG",
          creator: collection?.name ?? "Iconify",
          license: collection?.license?.title ?? "Icon set license",
          licenseUrl: collection?.license?.url ?? null,
          landingUrl: `https://icon-sets.iconify.design/${prefix}/?icon=${icon}`,
          provider: "iconify",
          icon: true,
        },
      ];
    });
  } catch {
    return [];
  }
};

const searchDirect = async (query: string) => {
  const relaxed = query
    .replace(
      /\b(icon|icons|logo|logos|image|images|picture|pictures|photo|photos)\b/gi,
      "",
    )
    .replace(/\s+/g, " ")
    .trim();
  const variants = relaxed && relaxed !== query ? [query, relaxed] : [query];
  for (const candidate of variants) {
    try {
      const url = new URL("https://api.openverse.org/v1/images/");
      url.searchParams.set("q", candidate);
      url.searchParams.set("page_size", "20");
      url.searchParams.set("mature", "false");
      const response = await fetch(url, {
        signal: timeoutSignal(10_000),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as {
        results?: DirectOpenverseImage[];
      };
      const results = (data.results ?? [])
        .map(directImage)
        .filter(image => image.width && image.height);
      if (results.length) return results;
    } catch {
      return null;
    }
  }
  return [];
};

function ImageSearchTile({
  result,
  selected,
  onSelect,
}: {
  result: ImageSearchResult;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className="board-image-tile"
      aria-label={`Select ${result.title}`}
      aria-pressed={selected}
      data-selected={selected ? "" : undefined}
      data-icon={result.icon ? "" : undefined}
      onClick={onSelect}
    >
      <img src={result.thumbnail} alt="" loading="lazy" />
      <span className="board-image-tile-body">
        <strong>{result.title}</strong>
        <span>{imageResultMeta(result)}</span>
        <span>
          {result.creator ?? "Unknown creator"} · {result.license ?? "License"}
        </span>
      </span>
    </button>
  );
}

function ImageSearchResults({
  status,
  results,
  selected,
  kind = "image",
  onSelect,
  onRetry,
}: {
  status: "idle" | "loading" | "done" | "error";
  results: ImageSearchResult[];
  selected: ImageSearchResult | null;
  kind?: "image" | "icon";
  onSelect: (result: ImageSearchResult) => void;
  onRetry: () => void;
}) {
  if (status === "loading") {
    return <div className="board-image-empty">Searching…</div>;
  }
  if (status === "error") {
    return (
      <div className="board-image-empty">
        {kind === "icon" ? "Icon" : "Image"} search unavailable.
        <button
          type="button"
          aria-label={
            kind === "icon" ? "Retry icon search" : "Retry image search"
          }
          onClick={onRetry}
        >
          Retry
        </button>
      </div>
    );
  }
  if (status === "idle") {
    return (
      <div className="board-image-empty">
        Search for {kind === "icon" ? "an icon" : "an image"} to begin.
      </div>
    );
  }
  if (!results.length) {
    return (
      <div className="board-image-empty">
        No {kind === "icon" ? "icons" : "images"} found.
      </div>
    );
  }
  return (
    <div className="board-image-grid">
      {results.map(result => (
        <ImageSearchTile
          key={result.id}
          result={result}
          selected={selected?.id === result.id}
          onSelect={() => onSelect(result)}
        />
      ))}
    </div>
  );
}

function ImageSearchDialog({
  api,
  mode = "image",
  onClose,
  uploadImage,
  returnFocus,
}: {
  api: BoardApi;
  mode?: "image" | "icon";
  onClose: () => void;
  uploadImage?: (file: Blob) => Promise<string | null>;
  returnFocus?: HTMLElement | null;
}) {
  const iconMode = mode === "icon";
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<ImageSearchResult[]>([]);
  const [selected, setSelected] = React.useState<ImageSearchResult | null>(
    null,
  );
  const [status, setStatus] = React.useState<
    "idle" | "loading" | "done" | "error"
  >("idle");
  const [inserting, setInserting] = React.useState(false);
  const insertBusy = React.useRef(false);
  const searchGate = React.useRef(createLatestGate());
  const [surface, setSurface] = React.useState<IconSurface>("transparent");
  const [error, setError] = React.useState("");
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const closeRef = React.useRef(onClose);
  const alive = React.useRef(true);

  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  React.useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = [
        ...dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ];
      if (!focusable.length) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (returnFocus?.isConnected) returnFocus.focus();
    };
  }, [returnFocus]);

  const search = async () => {
    const value = query.trim();
    if (!value) return;
    const seq = searchGate.current.start();
    setStatus("loading");
    setSelected(null);
    setError("");
    const icons = await searchIcons(value, iconMode);
    if (!searchGate.current.isCurrent(seq)) return;
    if (iconMode) {
      setResults(icons);
      setStatus("done");
      return;
    }
    const direct = await searchDirect(value);
    if (!searchGate.current.isCurrent(seq)) return;
    if (icons.length || direct?.length) {
      setResults([...icons, ...(direct ?? [])]);
      setStatus("done");
      return;
    }
    try {
      const response = await fetch(
        `/api/images/search?q=${encodeURIComponent(value)}`,
        { signal: timeoutSignal(10_000) },
      );
      if (!response.ok) throw new Error("Search failed");
      const data = (await response.json()) as {
        results?: ImageSearchResult[];
      };
      if (!searchGate.current.isCurrent(seq)) return;
      setResults(data.results ?? []);
      setStatus("done");
    } catch {
      if (!searchGate.current.isCurrent(seq)) return;
      if (direct !== null) {
        setResults([]);
        setStatus("done");
      } else {
        setStatus("error");
      }
    }
  };

  const insert = async () => {
    if (!selected || insertBusy.current) return;
    insertBusy.current = true;
    setInserting(true);
    setError("");
    try {
      await insertSearchImage(
        api,
        selected,
        uploadImage,
        surface,
        () => alive.current,
      );
      if (!alive.current) return;
      onClose();
    } catch {
      setError(
        iconMode
          ? "Could not insert that icon."
          : "Could not insert that image.",
      );
    } finally {
      insertBusy.current = false;
      setInserting(false);
    }
  };

  return (
    <div
      className="board-image-backdrop"
      onPointerDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="board-image-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={iconMode ? "Insert icon" : "Search images"}
        aria-busy={status === "loading" || inserting}
      >
        <form
          className="board-image-searchbar"
          role="search"
          aria-label={iconMode ? "Icon search" : "Image search"}
          onSubmit={event => {
            event.preventDefault();
            void search();
          }}
        >
          <input
            autoFocus
            value={query}
            onChange={event => {
              setQuery(event.target.value);
              searchGate.current.start();
              setStatus("idle");
              setSelected(null);
              setError("");
            }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing && event.key === "Enter") {
                event.preventDefault();
              }
            }}
            placeholder={
              iconMode
                ? "Search icons (arrow, robot, check…)"
                : "Search images on the web"
            }
            aria-label={iconMode ? "Search icons" : "Search images"}
          />
          <button
            type="submit"
            disabled={!query.trim() || status === "loading"}
          >
            Search
          </button>
          <button
            type="button"
            className="board-image-close"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        </form>
        {iconMode ? (
          <div
            className="board-icon-surface"
            role="group"
            aria-label="Icon surface"
          >
            <button
              type="button"
              aria-pressed={surface === "transparent"}
              data-active={surface === "transparent" ? "" : undefined}
              onClick={() => setSurface("transparent")}
            >
              Transparent
            </button>
            <button
              type="button"
              aria-pressed={surface === "card"}
              data-active={surface === "card" ? "" : undefined}
              onClick={() => setSurface("card")}
            >
              Card
            </button>
          </div>
        ) : null}
        <div
          className="board-image-results"
          role="region"
          aria-label={iconMode ? "Icon results" : "Image results"}
          aria-live="polite"
          aria-busy={status === "loading"}
        >
          <ImageSearchResults
            status={status}
            results={results}
            selected={selected}
            kind={mode}
            onSelect={result => {
              setSelected(result);
              setError("");
            }}
            onRetry={() => void search()}
          />
        </div>
        <div className="board-image-footer">
          <span aria-live="polite">
            {error ||
              (selected
                ? selected.title
                : iconMode
                  ? "Select an icon"
                  : "Select an image")}
          </span>
          <button
            type="button"
            className="board-image-insert"
            data-ready={selected ? "" : undefined}
            disabled={!selected || inserting}
            onClick={() => void insert()}
          >
            {inserting
              ? "Inserting…"
              : iconMode
                ? "Insert icon"
                : "Insert image"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ZoomBar({
  state,
  api,
  onCommand,
  onExportPng,
  onExportPdf,
  exporting,
}: {
  state: BoardState;
  api: BoardApi;
  onCommand: () => void;
  onExportPng: () => void;
  onExportPdf: () => void;
  exporting: boolean;
}) {
  const [viewMenu, setViewMenu] = React.useState(false);
  const [zoomMenu, setZoomMenu] = React.useState(false);
  const zoomRef = React.useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = React.useState(
    () => typeof document !== "undefined" && !!document.fullscreenElement,
  );
  const [canFullscreen] = React.useState(
    () => typeof document !== "undefined" && document.fullscreenEnabled,
  );

  React.useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  React.useEffect(() => {
    if (!viewMenu && !zoomMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!zoomRef.current?.contains(event.target as Node)) {
        setViewMenu(false);
        setZoomMenu(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [viewMenu, zoomMenu]);

  return (
    <div
      ref={zoomRef}
      className="board-zoom"
      role="group"
      aria-label="Zoom and view"
    >
      <div className="board-zoom-group">
        <button
          type="button"
          className="board-zoom-trigger"
          aria-label="Zoom"
          aria-haspopup="menu"
          aria-expanded={zoomMenu}
          onClick={() => setZoomMenu(open => !open)}
        >
          <BoardZoom className="board-zoom-trigger-value" />
          <span className="board-zoom-caret" aria-hidden="true" />
        </button>
        {zoomMenu ? (
          <div className="board-zoom-menu" role="menu">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                api.viewport.zoomBy(1 / 1.2);
                setZoomMenu(false);
              }}
            >
              {MinusIcon}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                api.viewport.zoomBy(1.2);
                setZoomMenu(false);
              }}
            >
              {PlusIcon}
            </button>
            <span className="board-view-menu-sep" />
            {[0.5, 1, 2].map(zoom => (
              <button
                type="button"
                role="menuitemradio"
                aria-checked={Math.abs(state.viewport.zoom - zoom) < 0.01}
                key={zoom}
                onClick={() => {
                  api.viewport.zoomTo(zoom);
                  setZoomMenu(false);
                }}
              >
                <span>{Math.round(zoom * 100)}%</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className="board-zoom-fit"
        aria-label="Fit board"
        title="Fit board (⇧1)"
        onClick={() => api.fitAll()}
      >
        {FitIcon}
      </button>
      <span className="board-sel-divider" />
      <button
        type="button"
        className="board-icon-btn"
        aria-label={state.theme === "dark" ? "Use light mode" : "Use dark mode"}
        title={state.theme === "dark" ? "Use light mode" : "Use dark mode"}
        onClick={() => api.toggleTheme()}
      >
        {state.theme === "dark" ? SunIcon : MoonIcon}
      </button>
      {canFullscreen ? (
        <button
          type="button"
          className="board-icon-btn"
          aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          title={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          onClick={toggleFullscreenMode}
        >
          {fullscreen ? ExitFullscreenIcon : FullscreenIcon}
        </button>
      ) : null}
      <span className="board-sel-divider" />
      <button
        type="button"
        className="board-icon-btn"
        aria-label="More board actions"
        aria-haspopup="menu"
        aria-expanded={viewMenu}
        title="More actions"
        onClick={() => setViewMenu(open => !open)}
      >
        {MoreIcon}
      </button>
      {viewMenu ? (
        <div
          className="board-view-menu"
          role="menu"
          onPointerDown={event => event.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            disabled={!state.history.past}
            onClick={() => {
              api.undo();
              setViewMenu(false);
            }}
          >
            {UndoIcon}
            <span>Undo</span>
            <kbd>⌘Z</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!state.history.future}
            onClick={() => {
              api.redo();
              setViewMenu(false);
            }}
          >
            {RedoIcon}
            <span>Redo</span>
            <kbd>⇧⌘Z</kbd>
          </button>
          <span className="board-view-menu-sep" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onCommand();
              setViewMenu(false);
            }}
          >
            {SearchIcon}
            <span>Commands</span>
            <kbd>⌘K</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              window.location.href = "/";
              setViewMenu(false);
            }}
          >
            {BoardsIcon}
            <span>All boards</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              window.location.href = "/login";
              setViewMenu(false);
            }}
          >
            {UserIcon}
            <span>Account</span>
          </button>
          <span className="board-view-menu-sep" />
          <button
            type="button"
            role="menuitem"
            disabled={exporting}
            onClick={() => {
              onExportPng();
              setViewMenu(false);
            }}
          >
            {ImageIcon}
            <span>{exporting ? "Exporting…" : "Export PNG"}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={exporting}
            onClick={() => {
              onExportPdf();
              setViewMenu(false);
            }}
          >
            {PdfIcon}
            <span>{exporting ? "Exporting…" : "Export PDF"}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              api.exportJson();
              setViewMenu(false);
            }}
          >
            {DownloadIcon}
            <span>Export JSON</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Autosave({
  state,
  api,
  enabled = true,
}: {
  state: BoardState;
  api: BoardApi;
  enabled?: boolean;
}) {
  const save = React.useCallback(() => {
    if (!enabled) return;
    saveNow(state.doc, state.positions, api.viewport.get());
  }, [state.doc, state.positions, api, enabled]);

  React.useEffect(() => {
    const timer = setTimeout(save, 400);
    return () => clearTimeout(timer);
  }, [save]);

  React.useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") save();
    };
    window.addEventListener("beforeunload", save);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("beforeunload", save);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [save]);

  return null;
}

type Command = {
  id: string;
  label: string;
  group: string;
  hint?: string;
  keywords?: string;
  icon?: React.ReactNode;
  run: () => void;
};

function CommandPalette({
  open,
  onClose,
  state,
  api,
  onSearchImages,
  onSearchIcons,
}: {
  open: boolean;
  onClose: () => void;
  state: BoardState;
  api: BoardApi;
  onSearchImages: () => void;
  onSearchIcons: () => void;
}) {
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);

  const connector = state.selectedConnector
    ? state.doc.connectors.find(item => item.id === state.selectedConnector)
    : null;
  const selectedObject =
    state.selected.length === 1 ? state.doc.objects[state.selected[0]] : null;

  const commands: Command[] = [
    {
      id: "tool-select",
      label: "Select tool",
      group: "Tools",
      hint: "V",
      run: () => api.setTool("select"),
    },
    {
      id: "tool-hand",
      label: "Hand tool",
      group: "Tools",
      hint: "H",
      run: () => api.setTool("hand"),
    },
    {
      id: "tool-sticky",
      label: "Sticky tool",
      group: "Tools",
      hint: "S",
      run: () => api.setTool("sticky"),
    },
    {
      id: "tool-rect",
      label: "Rectangle tool",
      group: "Tools",
      hint: "R",
      run: () => api.setTool("rect"),
    },
    {
      id: "tool-ellipse",
      label: "Ellipse tool",
      group: "Tools",
      hint: "O",
      run: () => api.setTool("ellipse"),
    },
    {
      id: "tool-diamond",
      label: "Diamond tool",
      group: "Tools",
      hint: "D",
      run: () => api.setTool("diamond"),
    },
    {
      id: "tool-text",
      label: "Text tool",
      group: "Tools",
      hint: "T",
      run: () => api.setTool("text"),
    },
    {
      id: "tool-section",
      label: "Section tool",
      group: "Tools",
      hint: "F",
      run: () => api.setTool("section"),
    },
    {
      id: "insert-sticky",
      label: "New sticky note",
      group: "Insert",
      keywords: "add create note",
      run: () => api.addObject("sticky"),
    },
    {
      id: "insert-rect",
      label: "New rectangle",
      group: "Insert",
      keywords: "add create shape",
      run: () => api.addObject("rect"),
    },
    {
      id: "insert-ellipse",
      label: "New ellipse",
      group: "Insert",
      keywords: "add create oval shape",
      run: () => api.addObject("ellipse"),
    },
    {
      id: "insert-diamond",
      label: "New diamond",
      group: "Insert",
      keywords: "add create prism shape",
      run: () => api.addObject("diamond"),
    },
    {
      id: "insert-text",
      label: "New text",
      group: "Insert",
      keywords: "add create copy",
      run: () => api.addObject("text"),
    },
    {
      id: "insert-section",
      label: "New section",
      group: "Insert",
      keywords: "frame group area container",
      run: () => api.addObject("section"),
    },
    {
      id: "insert-image",
      label: "Search images",
      group: "Insert",
      keywords: "photo picture web stock",
      run: onSearchImages,
    },
    {
      id: "insert-icon",
      label: "Insert icon",
      group: "Insert",
      keywords: "icon logo symbol iconify glyph",
      run: onSearchIcons,
    },
    {
      id: "insert-code",
      label: "New code block",
      group: "Insert",
      keywords: "code snippet fenced developer",
      run: () => api.addCodeBlock(),
    },
    {
      id: "arrange-align-left",
      label: "Align left",
      group: "Arrange",
      keywords: "align left arrange",
      run: () => api.arrangeSelection("left"),
    },
    {
      id: "arrange-align-center",
      label: "Align horizontal centers",
      group: "Arrange",
      keywords: "align center middle arrange",
      run: () => api.arrangeSelection("center"),
    },
    {
      id: "arrange-align-right",
      label: "Align right",
      group: "Arrange",
      keywords: "align right arrange",
      run: () => api.arrangeSelection("right"),
    },
    {
      id: "arrange-align-top",
      label: "Align top",
      group: "Arrange",
      keywords: "align top arrange",
      run: () => api.arrangeSelection("top"),
    },
    {
      id: "arrange-align-middle",
      label: "Align vertical centers",
      group: "Arrange",
      keywords: "align middle center arrange",
      run: () => api.arrangeSelection("middle"),
    },
    {
      id: "arrange-align-bottom",
      label: "Align bottom",
      group: "Arrange",
      keywords: "align bottom arrange",
      run: () => api.arrangeSelection("bottom"),
    },
    {
      id: "arrange-distribute-x",
      label: "Distribute horizontally",
      group: "Arrange",
      keywords: "distribute spacing horizontal arrange",
      run: () => api.arrangeSelection("distribute-x"),
    },
    {
      id: "arrange-distribute-y",
      label: "Distribute vertically",
      group: "Arrange",
      keywords: "distribute spacing vertical arrange",
      run: () => api.arrangeSelection("distribute-y"),
    },
    {
      id: "arrange-forward",
      label: "Bring forward",
      group: "Arrange",
      keywords: "order layer front z",
      run: () => api.reorderSelection("forward"),
    },
    {
      id: "arrange-front",
      label: "Bring to front",
      group: "Arrange",
      keywords: "order layer top z",
      run: () => api.reorderSelection("front"),
    },
    {
      id: "arrange-backward",
      label: "Bring backward",
      group: "Arrange",
      keywords: "order layer back z",
      run: () => api.reorderSelection("backward"),
    },
    {
      id: "arrange-back",
      label: "Bring to back",
      group: "Arrange",
      keywords: "order layer bottom z",
      run: () => api.reorderSelection("back"),
    },
    {
      id: "group",
      label: "Group selection",
      group: "Arrange",
      keywords: "combine together",
      run: () => api.groupSelection(),
    },
    {
      id: "ungroup",
      label: "Ungroup selection",
      group: "Arrange",
      keywords: "separate uncombine",
      run: () => api.ungroupSelection(),
    },
    {
      id: "undo",
      label: "Undo",
      group: "Edit",
      hint: "⌘Z",
      run: () => api.undo(),
    },
    {
      id: "redo",
      label: "Redo",
      group: "Edit",
      hint: "⇧⌘Z",
      run: () => api.redo(),
    },
    {
      id: "duplicate",
      label: "Clone selection",
      keywords: "duplicate copy",
      group: "Edit",
      hint: "⌘D",
      run: () => api.duplicateSelection(),
    },
    {
      id: "copy",
      label: "Copy selection",
      group: "Edit",
      hint: "⌘C",
      run: () => api.copySelection(),
    },
    {
      id: "cut",
      label: "Cut selection",
      group: "Edit",
      hint: "⌘X",
      run: () => {
        api.copySelection();
        api.removeSelected();
      },
    },
    {
      id: "paste",
      label: "Paste",
      group: "Edit",
      hint: "⌘V",
      run: () => api.paste(),
    },
    {
      id: "delete",
      label: "Delete selection",
      group: "Edit",
      hint: "⌫",
      run: () => api.removeSelected(),
    },
    {
      id: "select-all",
      label: "Select all",
      group: "Edit",
      hint: "⌘A",
      run: () => api.selection.toggleAll({ reason: "command" }),
    },
    {
      id: "deselect",
      label: "Clear selection",
      group: "Edit",
      hint: "Esc",
      run: () => api.clearSelection(),
    },
    ...(selectedObject
      ? [
          {
            id: "edit-selected",
            label: "Edit selected object",
            group: "Edit",
            keywords: "text type",
            run: () => api.beginEdit(selectedObject.id),
          } satisfies Command,
        ]
      : []),
    {
      id: "zoom-in",
      label: "Zoom in",
      group: "View",
      hint: "⌘+",
      run: () => api.viewport.zoomBy(1.2),
    },
    {
      id: "zoom-out",
      label: "Zoom out",
      group: "View",
      hint: "⌘−",
      run: () => api.viewport.zoomBy(1 / 1.2),
    },
    {
      id: "fit",
      label: "Fit board to view",
      group: "View",
      hint: "⇧1",
      run: () => api.fitAll(),
    },
    {
      id: "theme",
      label:
        state.theme === "dark" ? "Switch to light mode" : "Switch to dark mode",
      group: "View",
      keywords: "theme appearance color",
      run: () => api.toggleTheme(),
    },
    {
      id: "export",
      label: "Export board as JSON",
      group: "View",
      keywords: "download save",
      run: () => api.exportJson(),
    },
    {
      id: "align-left",
      label: "Align text left",
      group: "Object",
      run: () => api.setAlign("left"),
    },
    {
      id: "align-center",
      label: "Align text center",
      group: "Object",
      run: () => api.setAlign("center"),
    },
    {
      id: "align-right",
      label: "Align text right",
      group: "Object",
      run: () => api.setAlign("right"),
    },
    ...(() => {
      const objects = state.selected
        .map(id => state.doc.objects[id])
        .filter(Boolean);
      const palette = colorPaletteForObjects(objects);
      if (palette === "text") {
        return TEXT_COLOR_IDS.map(
          color =>
            ({
              id: `text-color-${color}`,
              label: `Text color: ${TEXT_COLORS[color].label}`,
              group: "Object",
              keywords: `text color ${color}`,
              run: () => api.setColor(color),
            }) satisfies Command,
        );
      }
      if (palette === "sticker") {
        return STICKER_COLOR_IDS.map(
          color =>
            ({
              id: `sticker-color-${color}`,
              label: `Sticker: ${COLORS[color].label}`,
              group: "Object",
              keywords: `sticker fill color ${color}`,
              run: () => api.setColor(color),
            }) satisfies Command,
        );
      }
      if (palette === "shape") {
        return [...SHAPE_SOLID_COLOR_IDS, ...SHAPE_TINT_COLOR_IDS].map(
          color =>
            ({
              id: `shape-color-${color}`,
              label: `Figure: ${COLORS[color].label}`,
              group: "Object",
              keywords: `fill figure color ${color}`,
              run: () => api.setColor(color),
            }) satisfies Command,
        );
      }
      return [];
    })(),
  ];

  if (connector) {
    commands.push(
      {
        id: "connector-straight",
        label: "Connector: straight",
        group: "Connector",
        run: () => api.setConnectorStyle(connector.id, { join: "straight" }),
      },
      {
        id: "connector-curve",
        label: "Connector: curve",
        group: "Connector",
        run: () => api.setConnectorStyle(connector.id, { join: "curve" }),
      },
      {
        id: "connector-elbow",
        label: "Connector: Z joints",
        group: "Connector",
        run: () => api.setConnectorStyle(connector.id, { join: "elbow" }),
      },
      {
        id: "connector-solid",
        label: "Connector: solid",
        group: "Connector",
        run: () => api.setConnectorStyle(connector.id, { dash: "solid" }),
      },
      {
        id: "connector-dashed",
        label: "Connector: dashed",
        group: "Connector",
        run: () => api.setConnectorStyle(connector.id, { dash: "dashed" }),
      },
      ...EDGE_COLOR_IDS.map(
        color =>
          ({
            id: `connector-color-${color}`,
            label: `Connector color: ${EDGE_COLORS[color].label}`,
            group: "Connector",
            run: () => api.setConnectorStyle(connector.id, { color }),
          }) satisfies Command,
      ),
      {
        id: "connector-caps-none",
        label: "Connector: no endpoint caps",
        group: "Connector",
        run: () =>
          api.setConnectorStyle(connector.id, {
            start: "none",
            end: "none",
          }),
      },
      {
        id: "connector-caps-arrows",
        label: "Connector: arrows at both ends",
        group: "Connector",
        run: () =>
          api.setConnectorStyle(connector.id, {
            start: "arrow",
            end: "arrow",
          }),
      },
      {
        id: "connector-caps-end",
        label: "Connector: arrow at end",
        group: "Connector",
        run: () =>
          api.setConnectorStyle(connector.id, {
            start: "none",
            end: "arrow",
          }),
      },
      {
        id: "connector-delete",
        label: "Delete connector",
        group: "Connector",
        run: () => api.deleteConnector(connector.id),
      },
    );
  }

  const commandIcon = (command: Command): React.ReactNode => {
    const { id } = command;
    if (id.startsWith("tool-")) return TOOL_ICON[id.slice(5)] ?? MoreIcon;
    if (id.startsWith("insert-")) {
      const kind = id.slice(7);
      if (kind === "code") return CodeIcon;
      if (kind === "image") return ImageIcon;
      return TOOL_ICON[kind] ?? MoreIcon;
    }
    if (id.startsWith("text-color-")) {
      return (
        <CommandColorDot
          background={TEXT_COLORS[id.slice(11) as TextColorId].ink}
        />
      );
    }
    if (id.startsWith("sticker-color-")) {
      return (
        <CommandColorDot
          background={COLORS[id.slice(14) as StickerColorId].fill}
        />
      );
    }
    if (id.startsWith("shape-color-")) {
      const color = COLORS[id.slice(12) as ShapeColorId];
      return <CommandColorDot background={color.fill} border={color.border} />;
    }
    if (id.startsWith("connector-color-")) {
      return (
        <CommandColorDot
          background={EDGE_COLORS[id.slice(16) as ConnectorColor].stroke}
        />
      );
    }
    const align = ALIGN_OPTIONS.find(option => id === `align-${option.value}`);
    if (align) return align.icon;
    if (id === "arrange-forward") return LayerUpIcon;
    if (id === "arrange-front") return LayerFrontIcon;
    if (id === "arrange-backward") return LayerDownIcon;
    if (id === "arrange-back") return LayerBackIcon;
    if (id === "group") return GroupIcon;
    if (id === "ungroup") return UngroupIcon;
    if (id === "undo") return UndoIcon;
    if (id === "redo") return RedoIcon;
    if (id === "duplicate") return DuplicateIcon;
    if (id === "copy") return CopyIcon;
    if (id === "cut") return CutIcon;
    if (id === "paste") return PasteIcon;
    if (id === "delete" || id === "connector-delete") return TrashIcon;
    if (id === "select-all") return SelectAllIcon;
    if (id === "deselect") return ClearIcon;
    if (id === "edit-selected") return EditIcon;
    if (id === "zoom-in") return PlusIcon;
    if (id === "zoom-out") return MinusIcon;
    if (id === "fit") return FitIcon;
    if (id === "theme") return state.theme === "dark" ? SunIcon : MoonIcon;
    if (id === "export") return DownloadIcon;
    if (id === "connector-straight") return JOIN_OPTIONS[0].icon;
    if (id === "connector-curve") return JOIN_OPTIONS[1].icon;
    if (id === "connector-elbow") return JOIN_OPTIONS[2].icon;
    if (id === "connector-solid") {
      return <LineStyleIcon dashed={false} />;
    }
    if (id === "connector-dashed") return <LineStyleIcon dashed />;
    if (id === "connector-caps-none") {
      return <CapIcon cap="none" side="start" />;
    }
    if (id === "connector-caps-arrows" || id === "connector-caps-end") {
      return <CapIcon cap="arrow" side="end" />;
    }
    return MoreIcon;
  };

  const withIcons = commands.map(command => ({
    ...command,
    icon: command.icon ?? commandIcon(command),
  }));
  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? withIcons.filter(command =>
        `${command.label} ${command.group} ${command.keywords ?? ""} ${
          command.hint ?? ""
        }`
          .toLowerCase()
          .includes(needle),
      )
    : withIcons;
  const activeIndex = Math.min(active, Math.max(0, filtered.length - 1));

  React.useEffect(() => {
    if (!open) return;
    // oxlint-disable-next-line react/set-state-in-effect
    setQuery("");
    // oxlint-disable-next-line react/set-state-in-effect
    setActive(0);
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const activeElement = listRef.current?.querySelector<HTMLElement>(
      `[data-command-index="${activeIndex}"]`,
    );
    activeElement?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  if (!open) return null;

  const execute = (command: Command | undefined) => {
    if (!command) return;
    onClose();
    window.setTimeout(() => command.run(), 0);
  };

  return (
    <div
      className="board-command-backdrop"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="board-command"
        role="dialog"
        aria-modal="true"
        aria-label="Board commands"
        onMouseDown={event => event.stopPropagation()}
      >
        <input
          ref={inputRef}
          className="board-command-input"
          value={query}
          placeholder="Search actions…"
          aria-label="Search actions"
          onChange={event => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive(current =>
                filtered.length
                  ? (Math.min(current, filtered.length - 1) + 1) %
                    filtered.length
                  : 0,
              );
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive(current =>
                filtered.length
                  ? (Math.min(current, filtered.length - 1) -
                      1 +
                      filtered.length) %
                    filtered.length
                  : 0,
              );
            } else if (event.key === "Enter") {
              event.preventDefault();
              execute(filtered[activeIndex]);
            } else if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            }
          }}
        />
        <div className="board-command-list" ref={listRef} role="listbox">
          {filtered.length ? (
            filtered.map((command, index) => (
              <React.Fragment key={command.id}>
                {index === 0 || filtered[index - 1]?.group !== command.group ? (
                  <div className="board-command-section-title">
                    {command.group}
                  </div>
                ) : null}
                <button
                  type="button"
                  className="board-command-item"
                  data-command-index={index}
                  data-active={index === activeIndex ? "" : undefined}
                  role="option"
                  aria-selected={index === activeIndex}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => execute(command)}
                >
                  <span className="board-command-icon">{command.icon}</span>
                  <span className="board-command-label">{command.label}</span>
                  {command.hint ? (
                    <kbd className="board-command-hint">{command.hint}</kbd>
                  ) : null}
                </button>
              </React.Fragment>
            ))
          ) : (
            <div className="board-command-empty">
              No actions match “{query.trim()}”
            </div>
          )}
        </div>
        <div className="board-command-footer">
          <span>↑↓ navigate</span>
          <span>↵ run</span>
          <span>esc close</span>
          <span className="board-command-brand">⌘K</span>
        </div>
      </div>
    </div>
  );
}

function imageDimensions(src: string) {
  return new Promise<{ width: number; height: number }>(resolve => {
    const image = new Image();
    image.addEventListener("load", () =>
      resolve({
        width: image.naturalWidth || 320,
        height: image.naturalHeight || 240,
      }),
    );
    image.addEventListener("error", () => resolve({ width: 320, height: 240 }));
    image.src = src;
  });
}

function AlignmentGuides({ guides }: { guides: BoardState["guides"] }) {
  if (!guides || (guides.x === null && guides.y === null)) return null;
  return (
    <>
      {guides.x !== null ? (
        <div
          className="board-guide board-guide--vertical"
          style={{ left: guides.x }}
        />
      ) : null}
      {guides.y !== null ? (
        <div
          className="board-guide board-guide--horizontal"
          style={{ top: guides.y }}
        />
      ) : null}
    </>
  );
}

function AdaptiveGrid({
  zoom,
  x,
  y,
  step,
}: {
  zoom: number;
  x: number;
  y: number;
  step: number;
}) {
  const first = React.useRef<HTMLDivElement>(null);
  const second = React.useRef<HTMLDivElement>(null);
  const active = React.useRef(0);
  const lastStep = React.useRef(step);
  const initialized = React.useRef(false);

  React.useLayoutEffect(() => {
    const a = first.current;
    const b = second.current;
    if (!a || !b) return;
    const current = active.current === 0 ? a : b;
    const next = active.current === 0 ? b : a;
    const position = `${x}px ${y}px`;
    const size = `${step * zoom}px ${step * zoom}px`;
    if (!initialized.current) {
      current.style.backgroundPosition = position;
      current.style.backgroundSize = size;
      current.style.opacity = "1";
      next.style.opacity = "0";
      initialized.current = true;
      return;
    }
    if (lastStep.current !== step) {
      next.style.backgroundPosition = position;
      next.style.backgroundSize = size;
      next.style.transition = "none";
      next.style.opacity = "0";
      void next.offsetWidth;
      next.style.transition = "opacity 190ms ease";
      next.style.opacity = "1";
      current.style.transition = "opacity 190ms ease";
      current.style.opacity = "0";
      active.current = 1 - active.current;
      lastStep.current = step;
      return;
    }
    current.style.backgroundPosition = position;
    current.style.backgroundSize = size;
    current.style.opacity = "1";
  }, [step, zoom, x, y]);

  return (
    <>
      <div ref={first} className="board-grid" aria-hidden="true" />
      <div ref={second} className="board-grid" aria-hidden="true" />
    </>
  );
}

function BoardSurface({
  state,
  api,
  docId,
  cloud,
  role,
  user,
}: {
  state: BoardState;
  api: BoardApi;
  docId?: string;
  cloud?: IBoardCloud;
  role: BoardRole;
  user?: BoardUser | null;
}) {
  const [activeSection, setActiveSection] = React.useState<string | null>(null);
  const [boardTabs, setBoardTabs] = React.useState<ISectionTab[]>([]);
  const [identityNotice, setIdentityNotice] = React.useState<string | null>(null);
  const [offlineMode, setOfflineMode] = React.useState(typeof navigator !== "undefined" ? !navigator.onLine : false);
  const [presentSession, setPresentSession] = React.useState<{ presenterId?: string; presenterName: string; tabId: string; spotlightObjectIds?: string[]; mode?: string } | null>(null);
  const [followPresenter, setFollowPresenter] = React.useState(true);
  const followPresenterRef = React.useRef(true);
  const [templateOpen, setTemplateOpen] = React.useState(false);
  const [templateList, setTemplateList] = React.useState<Array<{ id: string; title: string; description: string; category: string; objects: number }>>([]);
  const [templateDetail, setTemplateDetail] = React.useState<{ id: string; title: string; description: string; objects: number; connectors: number; variables: Array<{ key: string; label: string; type: string; required?: boolean; default?: string; choices?: string[] }> } | null>(null);
  const [templateVars, setTemplateVars] = React.useState<Record<string, string>>({});
  const [templateError, setTemplateError] = React.useState<string | null>(null);
  const bridgeUrl = import.meta.env.VITE_ST3_BRIDGE_URL ?? "http://127.0.0.1:8790";
  React.useEffect(() => {
    const updateOnline = () => setOfflineMode(!navigator.onLine);
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    const onConflict = () => setIdentityNotice("Offline changes are pending sync conflict resolution");
    window.addEventListener("st3-offline-conflict", onConflict);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
      window.removeEventListener("st3-offline-conflict", onConflict);
    };
  }, []);
  React.useEffect(() => {
    if (!docId) return;
    let disposed = false;
    const loadTabs = async () => {
      const response = await fetch(`${bridgeUrl}/st3/tabs?docId=${encodeURIComponent(docId)}`);
      if (!response.ok) return null;
      const data = (await response.json()) as { tabs?: ISectionTab[] };
      return data.tabs ?? null;
    };
    const loadActive = async () => {
      const response = await fetch(`${bridgeUrl}/st3/active-tab?docId=${encodeURIComponent(docId)}`);
      if (!response.ok) return null;
      return ((await response.json()) as { tabId?: string | null }).tabId ?? null;
    };
    const refresh = async (tabId?: string | null) => {
      const tabs = await loadTabs().catch(() => null);
      if (disposed) return;
      if (tabs) setBoardTabs(tabs);
      const next = tabId === undefined ? await loadActive().catch(() => null) : tabId;
      if (disposed) return;
      setActiveSection(next ?? null);
    };
    void refresh();
    void fetch(`${bridgeUrl}/st3/present?docId=${encodeURIComponent(docId)}`)
      .then(response => response.ok ? response.json() : null)
      .then((payload: { session?: { presenterId?: string; presenterName?: string; tabId?: string; spotlightObjectIds?: string[]; mode?: string } | null } | null) => {
        if (disposed) return;
        const session = payload?.session;
        if (session) {
          setPresentSession({ presenterId: session.presenterId, presenterName: session.presenterName ?? "Presenter", tabId: session.tabId ?? "", spotlightObjectIds: session.spotlightObjectIds ?? [], mode: session.mode });
          followPresenterRef.current = true;
          setFollowPresenter(true);
        }
      })
      .catch(() => undefined);
    void fetch(`${bridgeUrl}/st3/active-board`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ docId, title: state.doc.title }),
    }).catch(() => undefined);
    let source: EventSource | null = null;
    if (typeof EventSource !== "undefined") {
      source = new EventSource(`${bridgeUrl}/st3/events?docId=${encodeURIComponent(docId)}`);
      source.addEventListener("tab.activate", event => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { docId?: string; tabId?: string | null };
          if (data.docId && data.docId !== docId) {
            setIdentityNotice(`Agent activated another board: ${data.docId}`);
            return;
          }
          setIdentityNotice(null);
          void refresh(data.tabId ?? null);
        } catch { /* ignore malformed event */ }
      });
      source.addEventListener("present.start", event => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { docId?: string; session?: { presenterId?: string; presenterName?: string; tabId?: string; spotlightObjectIds?: string[]; mode?: string } };
          if (data.docId && data.docId !== docId) return;
          if (data.session) {
            setPresentSession({ presenterId: data.session.presenterId, presenterName: data.session.presenterName ?? "Presenter", tabId: data.session.tabId ?? "", spotlightObjectIds: data.session.spotlightObjectIds ?? [], mode: data.session.mode });
            followPresenterRef.current = true;
            setFollowPresenter(true);
            if (data.session.tabId) void refresh(data.session.tabId);
          }
        } catch { /* ignore malformed event */ }
      });
      source.addEventListener("present.viewport", event => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { docId?: string; viewport?: { x: number; y: number; zoom: number } };
          if (data.docId && data.docId !== docId) return;
          if (data.viewport && followPresenterRef.current) {
            api.viewport.setViewport(data.viewport, { reason: "imperative" });
          }
        } catch { /* ignore malformed event */ }
      });
      source.addEventListener("present.spotlight", event => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { docId?: string; objectIds?: string[] };
          if (data.docId && data.docId !== docId) return;
          setPresentSession(current => current ? { ...current, spotlightObjectIds: data.objectIds ?? [] } : current);
          if (followPresenterRef.current && data.objectIds?.[0]) api.selectObject(data.objectIds[0]);
        } catch { /* ignore malformed event */ }
      });
      source.addEventListener("present.follow", event => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { docId?: string };
          if (data.docId && data.docId !== docId) return;
          followPresenterRef.current = true;
          setFollowPresenter(true);
        } catch { /* ignore malformed event */ }
      });
      source.addEventListener("present.stop", event => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { docId?: string };
          if (data.docId && data.docId !== docId) return;
          setPresentSession(null);
        } catch { /* ignore malformed event */ }
      });
    }
    const fallback = window.setInterval(() => {
      void loadActive().then(tabId => {
        if (disposed || tabId === undefined) return;
        if (tabId) void refresh(tabId);
      }).catch(() => undefined);
    }, 3000);
    return () => {
      disposed = true;
      source?.close();
      window.clearInterval(fallback);
    };
  }, [bridgeUrl, docId]);
  const fitTab = (tab: ISectionTab) => {
    const boxes = tab.objectIds.flatMap(id => {
      const position = state.positions[id];
      const size = state.doc.sizes[id];
      return position && size ? [{ position, size }] : [];
    });
    if (boxes.length === 0) return;
    const left = Math.min(...boxes.map(box => box.position.x));
    const top = Math.min(...boxes.map(box => box.position.y));
    const right = Math.max(...boxes.map(box => box.position.x + box.size.width));
    const bottom = Math.max(...boxes.map(box => box.position.y + box.size.height));
    api.viewport.fit({ left, top, right, bottom }, { padding: 88 });
  };
  React.useEffect(() => {
    if (!activeSection) return;
    const tab = boardTabs.find(item => item.id === activeSection);
    if (tab) fitTab(tab);
  }, [activeSection, boardTabs]);
  const jamInputRef = React.useRef<HTMLInputElement>(null);
  const exportJam = () => {
    const content = exportJamFile({ doc: state.doc, positions: state.positions }, { docId });
    const blob = new Blob([content], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(state.doc.title || "board").replace(/[^\w-]+/g, "-")}.jam`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const importJamFileFromDisk = async (file: File) => {
    try {
      const imported = importJamFile(await file.text());
      if (imported.docId && docId && imported.docId !== docId) {
        const proceed = window.confirm("This .jam file belongs to another board. Replace the current board anyway? The current snapshot will be backed up locally.");
        if (!proceed) return;
      }
      const confirmReplace = window.confirm("Replace the current board with this .jam file? A local backup of the current board will be kept.");
      if (!confirmReplace) return;
      const backup = exportJamFile({ doc: state.doc, positions: state.positions }, { docId });
      try {
        window.localStorage.setItem(`st3:jam-backup:${docId ?? "local"}`, backup);
      } catch { /* backup is best-effort */ }
      api.replaceSnapshot(imported.snapshot, true);
      setIdentityNotice(`Imported .jam file${imported.docId ? ` (${imported.docId})` : ""}. Previous snapshot backed up locally.`);
    } catch (error) {
      setIdentityNotice(error instanceof Error ? error.message : "Invalid .jam file");
    }
  };
  const selectSection = (tabId: string | null) => {
    setActiveSection(tabId);
    if (!tabId) api.fitAll();
    if (!docId) return;
    void fetch(`${bridgeUrl}/st3/active-tab`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ docId, tabId }),
    }).catch(() => undefined);
  };
  type AgentActionItem = { id: string; toolName: string; summary: string; created_at?: number; undoable: boolean; after_rev?: number | null };
  const [actionsOpen, setActionsOpen] = React.useState(false);
  const [agentActions, setAgentActions] = React.useState<AgentActionItem[]>([]);
  const [agentApprovals, setAgentApprovals] = React.useState<Array<{ id: string; toolName: string; risk: string; summary: string }>>([]);
  const loadActions = async () => {
    if (!docId) return;
    const [response, approvalsResponse] = await Promise.all([
      fetch(`${bridgeUrl}/st3/actions?docId=${encodeURIComponent(docId)}&limit=20`),
      fetch(`${bridgeUrl}/st3/approvals?docId=${encodeURIComponent(docId)}&limit=20`),
    ]);
    if (response.ok) {
      const data = (await response.json()) as { actions?: AgentActionItem[] };
      setAgentActions(data.actions ?? []);
    }
    if (approvalsResponse.ok) {
      const data = (await approvalsResponse.json()) as { approvals?: Array<{ id: string; toolName: string; risk: string; status: string; summary: string }> };
      setAgentApprovals((data.approvals ?? []).filter(item => item.status === "pending"));
    }
  };
  const resolveApproval = async (approvalId: string, decision: "approve" | "deny") => {
    const response = await fetch(`${bridgeUrl}/st3/approvals/resolve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approvalId, decision }),
    });
    if (response.ok) await loadActions();
  };
  const toggleActions = () => {
    setActionsOpen(open => {
      const next = !open;
      if (next) void loadActions().catch(() => undefined);
      return next;
    });
  };
  const undoAction = async (actionId: string) => {
    if (!docId) return;
    const response = await fetch(`${bridgeUrl}/st3/action-undo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ actionId, confirm: true }),
    });
    if (!response.ok) return;
    window.location.reload();
  };
  const [integrationsOpen, setIntegrationsOpen] = React.useState(false);
  const [integrationProviders, setIntegrationProviders] = React.useState<Array<{ id: string; title: string; description: string; authTypes: string[]; scopes: string[]; capabilities: string[]; configFields: string[] }>>([]);
  const [integrationConnections, setIntegrationConnections] = React.useState<Array<{ id: string; provider: string; name: string; status: string; authType: string; lastError?: string | null }>>([]);
  const [integrationError, setIntegrationError] = React.useState<string | null>(null);
  const loadIntegrations = async () => {
    setIntegrationError(null);
    const [providersResponse, connectionsResponse] = await Promise.all([
      fetch('/api/integrations/providers'),
      fetch('/api/integrations'),
    ]);
    if (providersResponse.ok) {
      const data = (await providersResponse.json()) as { providers?: typeof integrationProviders };
      setIntegrationProviders(data.providers ?? []);
    }
    if (connectionsResponse.ok) {
      const data = (await connectionsResponse.json()) as { connections?: typeof integrationConnections };
      setIntegrationConnections(data.connections ?? []);
    } else {
      setIntegrationError('Sign in to manage integrations');
    }
  };
  const toggleIntegrations = () => {
    setIntegrationsOpen(open => {
      const next = !open;
      if (next) void loadIntegrations().catch(() => setIntegrationError('Failed to load integrations'));
      return next;
    });
  };
  const connectIntegration = async (provider: { id: string; title: string; authTypes: string[] }) => {
    setIntegrationError(null);
    try {
      if (provider.authTypes.includes('oauth2')) {
        const response = await fetch('/api/integrations/oauth/start', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ provider: provider.id, name: provider.title }),
        });
        const data = (await response.json()) as { url?: string; error?: string };
        if (!response.ok || !data.url) throw new Error(data.error ?? 'OAuth start failed');
        window.open(data.url, '_blank', 'noopener');
        return;
      }
      if (provider.authTypes.includes('webhook')) {
        const webhookUrl = window.prompt(`${provider.title}: webhook URL`);
        if (!webhookUrl) return;
        const secret = window.prompt(`${provider.title}: signing/webhook secret (optional)`) || undefined;
        const response = await fetch('/api/integrations/connect', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ provider: provider.id, name: provider.title, authType: 'webhook', config: { webhookUrl, webhookSecret: secret } }),
        });
        const data = (await response.json()) as { error?: string };
        if (!response.ok) throw new Error(data.error ?? 'Connect failed');
      } else {
        const token = window.prompt(`${provider.title}: access token`);
        if (!token) return;
        const configRaw = window.prompt(`${provider.title}: config JSON (optional)`, '{}') ?? '{}';
        const config = JSON.parse(configRaw) as Record<string, unknown>;
        const response = await fetch('/api/integrations/connect', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ provider: provider.id, name: provider.title, authType: 'token', config, token }),
        });
        const data = (await response.json()) as { error?: string };
        if (!response.ok) throw new Error(data.error ?? 'Connect failed');
      }
      await loadIntegrations();
    } catch (error) {
      setIntegrationError(error instanceof Error ? error.message : String(error));
    }
  };
  const disconnectIntegration = async (id: string) => {
    await fetch(`/api/integrations/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await loadIntegrations();
  };
  const testIntegration = async (id: string) => {
    const response = await fetch(`/api/integrations/${encodeURIComponent(id)}/test`, { method: 'POST' });
    const data = (await response.json()) as { ok?: boolean; detail?: string; error?: string };
    if (!response.ok || !data.ok) setIntegrationError(data.detail ?? data.error ?? 'Integration test failed');
    else setIntegrationError(null);
  };
  const openTemplateGallery = async () => {
    setTemplateOpen(true); setTemplateError(null); setTemplateDetail(null);
    const response = await fetch(`${bridgeUrl}/st3/templates`);
    if (response.ok) {
      const data = (await response.json()) as { templates?: Array<{ id: string; title: string; description: string; category: string; objects: number }> };
      setTemplateList(data.templates ?? []);
    }
  };
  const selectTemplate = async (id: string) => {
    setTemplateError(null);
    const response = await fetch(`${bridgeUrl}/st3/templates/${encodeURIComponent(id)}`);
    if (!response.ok) { setTemplateError("Template not found"); return; }
    const data = (await response.json()) as { template: { id: string; title: string; description: string; objects: Array<unknown>; connectors: Array<unknown>; variables: Array<{ key: string; label: string; type: string; required?: boolean; default?: string; choices?: string[] }> } };
    const detail = { ...data.template, objects: data.template.objects.length, connectors: data.template.connectors.length };
    setTemplateDetail(detail);
    const defaults: Record<string, string> = {};
    for (const variable of detail.variables) if (variable.default) defaults[variable.key] = variable.default;
    setTemplateVars(defaults);
  };
  const createFromTemplate = async () => {
    if (!docId || !templateDetail) return;
    const response = await fetch(`${bridgeUrl}/st3/templates/instantiate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ docId, templateId: templateDetail.id, variables: templateVars }) });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) { setTemplateError(data.error ?? "Template creation failed"); return; }
    window.location.reload();
  };
  const [chromeHidden, setChromeHidden] = React.useState(false);
  const readOnly = role === "viewer";
  const [shareOpen, setShareOpen] = React.useState(false);
  const [provenanceFilter, setProvenanceFilter] = React.useState<
    "all" | "implemented" | "proposed"
  >("all");
  const focusKey = `st3:focus:${docId ?? "local"}`;
  const [focusIds, setFocusIds] = React.useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(focusKey);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const setFocus = (ids: string[]) => {
    setFocusIds(ids);
    window.localStorage.setItem(focusKey, JSON.stringify(ids));
    if (!docId || ids.length === 0) return;
    void fetch(
      `${import.meta.env.VITE_ST3_BRIDGE_URL ?? "http://127.0.0.1:8790"}/st3/focus`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ docId, objectIds: ids }),
      },
    ).catch(() => undefined);
  };
  const implementingProposals = [
    ...new Set(
      Object.values(state.doc.objects)
        .filter(object => object.provenance?.state === "implementing")
        .map(object => object.provenance?.proposalId)
        .filter((value): value is string => Boolean(value)),
    ),
  ];
  const [cloudStatus, setCloudStatus] = React.useState<
    "idle" | "loading" | "ready" | "saving" | "error"
  >(cloud && docId ? "loading" : "idle");
  const [cloudLoaded, setCloudLoaded] = React.useState(!cloud || !docId);
  const [cloudAttempt, setCloudAttempt] = React.useState(0);
  const [cloudConflict, setCloudConflict] = React.useState(false);
  const cloudRev = React.useRef(0);
  const conflictRef = React.useRef(false);
  const conflictAttempts = React.useRef(0);
  const retryTimer = React.useRef<number | null>(null);
  const retryDelay = React.useRef(2_000);
  const retrySaveRef = React.useRef<() => void>(() => {});
  const [presence, setPresence] = React.useState<IBoardPresenceUser[]>([]);
  const [cursors, setCursors] = React.useState<Record<string, IBoardCursor>>(
    {},
  );
  const [contextMenu, setContextMenu] = React.useState<{
    x: number;
    y: number;
  } | null>(null);
  const [imageSearchOpen, setImageSearchOpen] = React.useState(false);
  const [imageSearchMode, setImageSearchMode] = React.useState<
    "image" | "icon"
  >("image");
  const [imageSearchFocus, setImageSearchFocus] =
    React.useState<HTMLElement | null>(null);
  const openImageSearch = (mode: "image" | "icon") => {
    setImageSearchFocus(
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null,
    );
    setImageSearchMode(mode);
    setImageSearchOpen(true);
  };
  const [commentMode, setCommentMode] = React.useState(false);
  const [commentsOpen, setCommentsOpen] = React.useState(false);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [exportError, setExportError] = React.useState("");
  const [agentAttempt, setAgentAttempt] = React.useState(0);
  const exportFlight = React.useRef(createSingleFlight());
  const [agentOpen, setAgentOpen] = React.useState(false);
  const [activeCommentId, setActiveCommentId] = React.useState<string | null>(
    null,
  );
  const [commentDraft, setCommentDraft] = React.useState<{
    x: number;
    y: number;
    objectId?: string;
    offsetX?: number;
    offsetY?: number;
  } | null>(null);
  const canComment = Boolean(docId && user);
  const comments = useComments(docId, canComment);
  const refreshComments = comments.refresh;
  const placedComments = comments.threads.map(thread => {
    if (!thread.objectId) return thread;
    const position = state.positions[thread.objectId];
    if (!position || thread.offsetX === null || thread.offsetY === null) {
      return thread;
    }
    return {
      ...thread,
      x: position.x + thread.offsetX,
      y: position.y + thread.offsetY,
    };
  });
  const activeComment =
    placedComments.find(thread => thread.id === activeCommentId) ?? null;
  const socketRef = React.useRef<IBoardSubscription | null>(null);
  const lastPointer = React.useRef<{ x: number; y: number } | null>(null);
  const uploadImage = React.useCallback(
    async (file: Blob) => {
      if (!cloud?.uploadImage || !docId) return null;
      try {
        return await withTimeout(cloud.uploadImage(docId, file), 20_000);
      } catch {
        return null;
      }
    },
    [cloud, docId],
  );
  const cloudReady = React.useRef(false);
  const lastCloudSave = React.useRef("");
  const saveInFlight = React.useRef(false);
  const saveAbort = React.useRef<AbortController | null>(null);
  const disposed = React.useRef(false);
  const pendingSave = React.useRef<{
    snapshot: BoardStateDoc;
    serialized: string;
  } | null>(null);
  const lastThumbnailHash = React.useRef("");
  const thumbnailTimer = React.useRef<number | null>(null);
  const stateRef = React.useRef(state);
  React.useEffect(() => {
    stateRef.current = state;
  }, [state]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (!(event.metaKey || event.ctrlKey) || event.key !== ".") return;
      event.preventDefault();
      setChromeHidden(hidden => !hidden);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  React.useEffect(() => {
    if (!commentsOpen) return;
    void refreshComments();
  }, [commentsOpen, refreshComments]);

  React.useEffect(() => {
    if (!commentMode) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCommentMode(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commentMode]);

  const focusComment = (id: string) => {
    void comments.markRead(id);
    const thread = placedComments.find(item => item.id === id);
    setActiveCommentId(id);
    if (!thread) return;
    const screen = api.viewport.toScreen({ x: thread.x, y: thread.y });
    const left = commentsOpen ? 350 : 100;
    const right = commentsOpen ? 100 : 100;
    let dx = 0;
    let dy = 0;
    if (screen.x < left) dx = left - screen.x;
    if (screen.x > window.innerWidth - right)
      dx = window.innerWidth - right - screen.x;
    if (screen.y < 100) dy = 100 - screen.y;
    if (screen.y > window.innerHeight - 120)
      dy = window.innerHeight - 120 - screen.y;
    if (dx || dy) api.viewport.panBy(dx, dy);
  };

  const applyAgentProposal = async (actions: IAgentAction[]) => {
    api.applyAgentActions(
      actions.filter(action => action.type !== "add_comment"),
    );
    for (const action of actions) {
      if (action.type !== "add_comment") continue;
      try {
        await comments.create(
          action.x,
          action.y,
          action.body,
          action.objectId
            ? {
                objectId: action.objectId,
                offsetX: action.offsetX,
                offsetY: action.offsetY,
              }
            : undefined,
        );
      } catch {
        // The board changes still apply; comments can be retried.
      }
    }
  };

  const hasObjects = state.doc.order.length > 0;
  const [commandOpen, setCommandOpen] = React.useState(false);
  const [dropPhase, setDropPhase] = React.useState<"idle" | "over" | "loading">(
    "idle",
  );
  const [labelEdit, setLabelEdit] = React.useState<{
    id: string;
    value: string;
  } | null>(null);
  const labelCanceled = React.useRef(false);

  React.useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (readOnly) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest("[contenteditable], input, textarea")
      ) {
        return;
      }
      if (api.canPaste()) {
        event.preventDefault();
        api.paste();
        return;
      }
      const items = Array.from(event.clipboardData?.items ?? []).filter(
        item => item.kind === "file" && item.type.startsWith("image/"),
      );
      const files = items
        .map(item => item.getAsFile())
        .filter((file): file is File => !!file);
      if (!files.length) return;
      event.preventDefault();
      const frame = document.querySelector<HTMLElement>(".board-frame");
      const rect = frame?.getBoundingClientRect();
      const point = api.viewport.toCanvas(
        rect ? rect.x + rect.width / 2 : window.innerWidth / 2,
        rect ? rect.y + rect.height / 2 : window.innerHeight / 2,
      );
      setDropPhase("loading");
      void (async () => {
        try {
          const images = await Promise.all(
            files.map(async file => {
              const src = await prepareImage(file);
              if (!src) return null;
              return { file, src, size: await imageDimensions(src) };
            }),
          );
          let index = 0;
          for (const image of images) {
            if (!image) continue;
            const uploaded = await uploadImage(image.file);
            api.addImage(
              uploaded ?? image.src,
              image.size.width,
              image.size.height,
              {
                x: point.x + index * 26,
                y: point.y + index * 26,
              },
            );
            index += 1;
          }
        } finally {
          setDropPhase("idle");
        }
      })();
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [api, readOnly, uploadImage]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        event.stopPropagation();
        setCommandOpen(open => !open);
        return;
      }
      if (event.key === "Escape" && commandOpen) {
        event.preventDefault();
        event.stopPropagation();
        setCommandOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [commandOpen]);

  React.useEffect(() => {
    const hasFiles = (event: DragEvent) =>
      Array.from(event.dataTransfer?.types ?? []).includes("Files");
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      const target = event.target as Element | null;
      if (!target?.closest(".board-frame")) {
        setDropPhase("idle");
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      setDropPhase(phase => (phase === "loading" ? phase : "over"));
    };
    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      if (!event.relatedTarget) setDropPhase("idle");
    };
    const onDrop = (event: DragEvent) => {
      if (readOnly || !hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const target = event.target as Element | null;
      if (!target?.closest(".board-frame")) {
        setDropPhase("idle");
        return;
      }
      const files = Array.from(event.dataTransfer?.files ?? []).filter(
        file =>
          file.type === "image/png" ||
          file.type === "image/jpeg" ||
          file.type === "image/gif" ||
          file.type === "image/webp",
      );
      if (!files.length) {
        setDropPhase("idle");
        return;
      }
      document.querySelector<HTMLElement>(".board-editor")?.blur();
      const point = api.viewport.toCanvas(event.clientX, event.clientY);
      setDropPhase("loading");
      void (async () => {
        try {
          let index = 0;
          for (const file of files) {
            const src = await prepareImage(file);
            if (!src) continue;
            const size = await imageDimensions(src);
            const uploaded = await uploadImage(file);
            api.addImage(uploaded ?? src, size.width, size.height, {
              x: point.x + index * 26,
              y: point.y + index * 26,
            });
            index += 1;
          }
        } finally {
          setDropPhase("idle");
        }
      })();
    };
    window.addEventListener("dragenter", onDragOver);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragOver);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [api, readOnly, uploadImage]);

  React.useEffect(() => {
    const onBlur = () => api.clearClipboard();
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [api]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "v"
      ) {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest("[contenteditable], input, textarea")
      ) {
        return;
      }
      if (!api.canPaste()) return;
      event.preventDefault();
      api.paste();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [api]);

  React.useEffect(() => {
    const frame = document.querySelector<HTMLElement>(".board-frame");
    if (!frame) return;
    let startX = 0;
    let startY = 0;
    let edge = false;
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        edge = false;
        return;
      }
      startX = event.touches[0]!.clientX;
      startY = event.touches[0]!.clientY;
      edge = startX <= 28 || startX >= window.innerWidth - 28;
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!edge || event.touches.length !== 1) return;
      const touch = event.touches[0]!;
      if (
        Math.abs(touch.clientX - startX) > Math.abs(touch.clientY - startY) &&
        event.cancelable
      ) {
        event.preventDefault();
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY) && event.cancelable) {
        event.preventDefault();
      }
    };
    frame.addEventListener("touchstart", onTouchStart, { passive: true });
    frame.addEventListener("touchmove", onTouchMove, { passive: false });
    frame.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      frame.removeEventListener("touchstart", onTouchStart);
      frame.removeEventListener("touchmove", onTouchMove);
      frame.removeEventListener("wheel", onWheel);
    };
  }, []);

  React.useEffect(() => {
    if (!exportError) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setExportError("");
    };
    window.addEventListener("keydown", onKey);
    const timer = window.setTimeout(() => setExportError(""), 8_000);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.clearTimeout(timer);
    };
  }, [exportError]);

  const captureBoard = async (fit = true) => {
    const { toCanvas } = await import("html-to-image");
    const frame = document.querySelector<HTMLElement>(".board-frame");
    if (!frame) throw new Error("Board frame not found");
    const saved = api.viewport.get();
    frame.classList.add("board-exporting");
    if (fit) api.fitAll();
    await new Promise<void>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    let images: HTMLImageElement[] = [];
    let previousLoading: HTMLImageElement["loading"][] = [];
    try {
      await withTimeout(
        document.fonts?.ready ?? Promise.resolve(),
        1_500,
      ).catch(() => undefined);
      images = [...frame.querySelectorAll<HTMLImageElement>("img")];
      previousLoading = images.map(image => image.loading);
      images.forEach(image => {
        image.loading = "eager";
      });
      await waitForImages(images);
      return await toCanvas(frame, { pixelRatio: 2, cacheBust: true });
    } finally {
      restoreImageLoading(images, previousLoading);
      frame.classList.remove("board-exporting");
      if (fit) api.viewport.setViewport(saved, { reason: "imperative" });
    }
  };

  const captureBoardThumbnail = async () => {
    const { toCanvas } = await import("html-to-image");
    const frame = document.querySelector<HTMLElement>(".board-frame");
    const bounds = boundsOf(state.doc.order, state.doc, state.positions);
    if (!frame || !bounds) return captureBoard(false);
    const width = frame.clientWidth;
    const height = frame.clientHeight;
    if (!width || !height) return captureBoard(false);
    const { zoom, x, y } = thumbnailFit(bounds, width, height);
    const clone = frame.cloneNode(true) as HTMLElement;
    const shell = document.createElement("div");
    const root = document.querySelector<HTMLElement>(".board-root");
    shell.className = "board-root";
    shell.dataset.theme = root?.dataset.theme ?? "light";
    shell.setAttribute("aria-hidden", "true");
    shell.setAttribute("inert", "");
    Object.assign(shell.style, {
      position: "fixed",
      left: "-10000px",
      right: "auto",
      top: "0",
      bottom: "auto",
      width: `${width}px`,
      height: `${height}px`,
      overflow: "hidden",
      pointerEvents: "none",
    });
    clone.classList.add("board-exporting");
    Object.assign(clone.style, {
      position: "absolute",
      left: "0",
      top: "0",
      width: `${width}px`,
      height: `${height}px`,
      pointerEvents: "none",
    });
    shell.append(clone);
    const images = [...clone.querySelectorAll<HTMLImageElement>("img")];
    images.forEach(image => {
      image.loading = "eager";
    });
    const world = clone.querySelector<HTMLElement>(".board-world");
    if (world) {
      world.style.position = "absolute";
      world.style.left = "0";
      world.style.top = "0";
      world.style.pointerEvents = "none";
      world.style.transformOrigin = "0 0";
      world.style.transform = `translate(${x}px,${y}px) scale(${zoom})`;
      world.style.setProperty("--canvas-zoom", String(zoom));
      world.style.setProperty("--board-inv", String(1 / zoom));
    }
    document.body.append(shell);
    try {
      await withTimeout(
        document.fonts?.ready ?? Promise.resolve(),
        1_500,
      ).catch(() => undefined);
      await waitForImages(images);
      return await toCanvas(clone, { pixelRatio: 2, cacheBust: true });
    } catch {
      return captureBoard(false);
    } finally {
      shell.remove();
    }
  };

  const makeThumbnail = async () => {
    const canvas = await captureBoardThumbnail();
    const out = document.createElement("canvas");
    out.width = 640;
    out.height = 400;
    const context = out.getContext("2d");
    if (!context) return null;
    context.fillStyle = "#f6f4ee";
    context.fillRect(0, 0, out.width, out.height);
    const scale = Math.min(
      out.width / canvas.width,
      out.height / canvas.height,
    );
    const width = canvas.width * scale;
    const height = canvas.height * scale;
    context.drawImage(
      canvas,
      (out.width - width) / 2,
      (out.height - height) / 2,
      width,
      height,
    );
    return new Promise<Blob | null>(resolve =>
      out.toBlob(resolve, "image/webp", 0.8),
    );
  };

  const queueThumbnail = (serialized: string) => {
    if (
      !cloud?.uploadThumbnail ||
      !docId ||
      readOnly ||
      !state.doc.order.length ||
      serialized === lastThumbnailHash.current
    ) {
      return;
    }
    if (thumbnailTimer.current) window.clearTimeout(thumbnailTimer.current);
    thumbnailTimer.current = window.setTimeout(() => {
      void (async () => {
        try {
          const blob = await makeThumbnail();
          if (!blob || disposed.current) return;
          if (cloud.uploadThumbnail) {
            await withTimeout(cloud.uploadThumbnail(docId, blob), 20_000);
          }
          lastThumbnailHash.current = serialized;
        } catch {
          // A missing preview should not affect saving.
        }
      })();
    }, 4000);
  };

  const exportName = () => fileSlug(state.doc.title);

  const download = downloadUrl;

  const exportPng = () =>
    exportFlight.current.run(async () => {
      setExporting(true);
      setExportError("");
      try {
        const canvas = await captureBoard();
        download(canvas.toDataURL("image/png"), `${exportName()}.png`);
      } catch {
        setExportError("Could not export this board as PNG.");
      } finally {
        setExporting(false);
      }
    });

  const exportPdf = () =>
    exportFlight.current.run(async () => {
      setExporting(true);
      setExportError("");
      try {
        const { jsPDF } = await import("jspdf");
        const canvas = await captureBoard();
        const data = canvas.toDataURL("image/jpeg", 0.92);
        const pdf = new jsPDF({
          orientation: canvas.width >= canvas.height ? "landscape" : "portrait",
          unit: "mm",
          format: "a4",
          compress: true,
        });
        const pageWidth = pdf.internal.pageSize.getWidth();
        const pageHeight = pdf.internal.pageSize.getHeight();
        const margin = 10;
        const scale = Math.min(
          (pageWidth - margin * 2) / canvas.width,
          (pageHeight - margin * 2) / canvas.height,
        );
        const width = canvas.width * scale;
        const height = canvas.height * scale;
        pdf.addImage(
          data,
          "JPEG",
          (pageWidth - width) / 2,
          (pageHeight - height) / 2,
          width,
          height,
        );
        pdf.save(`${exportName()}.pdf`);
      } catch {
        setExportError("Could not export this board as PDF.");
      } finally {
        setExporting(false);
      }
    });

  React.useEffect(() => {
    if (!cloud?.subscribe || !docId) return;
    const subscription = cloud.subscribe(
      docId,
      (snapshot, rev) => {
        if (!cloudReady.current) return;
        const current = stateRef.current;
        const active = Boolean(
          current.editing ||
          current.moving ||
          current.settling ||
          current.creating ||
          current.connecting ||
          current.reconnecting ||
          current.lasso ||
          current.pathSnap,
        );
        const serialized = JSON.stringify({
          doc: current.doc,
          positions: current.positions,
        });
        if (active || serialized !== lastCloudSave.current) return;
        if (typeof rev === "number") cloudRev.current = rev;
        lastCloudSave.current = JSON.stringify(snapshot);
        api.applyRemoteSnapshot(snapshot);
      },
      setPresence,
      cursor =>
        setCursors(previous => ({
          ...previous,
          [cursor.clientId]: cursor,
        })),
    );
    socketRef.current = subscription;
    return () => {
      subscription.close();
      socketRef.current = null;
    };
  }, [api, cloud, docId]);

  React.useEffect(() => {
    if (!docId || !cloud || chromeHidden) return;
    let lastSent = 0;
    const onMove = (event: PointerEvent) => {
      const now = performance.now();
      // Cap pointer traffic at 20 Hz; receivers ease between samples in CSS.
      if (now - lastSent < 50) return;
      lastSent = now;
      const point = api.viewport.toCanvas(event.clientX, event.clientY);
      lastPointer.current = point;
      socketRef.current?.sendCursor(point.x, point.y, stateRef.current.editing);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [api, cloud, docId, chromeHidden]);

  React.useEffect(() => {
    const point = lastPointer.current;
    if (!point) return;
    socketRef.current?.sendCursor(point.x, point.y, state.editing);
  }, [state.editing]);

  React.useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const host = target.closest<HTMLElement>("[data-object-id]");
      if (!host) {
        setContextMenu(null);
        return;
      }
      event.preventDefault();
      const id = host.dataset.objectId;
      if (!id) return;
      if (!stateRef.current.selected.includes(id)) api.selectObject(id);
      setContextMenu({ x: event.clientX, y: event.clientY });
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, [api]);

  React.useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".board-context-menu")) {
        return;
      }
      setContextMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [contextMenu]);

  React.useEffect(() => {
    if (!state.connectDrop) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".board-connect-menu")) {
        return;
      }
      api.dismissConnectDrop();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") api.dismissConnectDrop();
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [api, state.connectDrop]);

  React.useEffect(() => {
    if (!cloud || !docId) {
      cloudReady.current = true;
      return;
    }
    let canceled = false;
    cloudReady.current = false;
    void withTimeout(cloud.load(docId), 20_000)
      .then(snapshot => {
        if (canceled) return;
        const remote = { doc: snapshot.doc, positions: snapshot.positions };
        const pending = readPendingSave(docId);
        const restored = pending
          ? mergeSnapshots(pending.base, pending.local, remote)
          : remote;
        const restoredSnapshot = {
          doc: restored.doc,
          positions: restored.positions,
        };
        cloudRev.current = snapshot.rev ?? 0;
        conflictRef.current = false;
        conflictAttempts.current = 0;
        // The helper is stable for this effect's purposes.
        // oxlint-disable-next-line react/exhaustive-effect-dependencies
        clearSaveRetry();
        retryDelay.current = 2_000;
        setCloudConflict(false);
        api.replaceSnapshot(restoredSnapshot, true);
        lastCloudSave.current = JSON.stringify(remote);
        if (JSON.stringify(restoredSnapshot) === JSON.stringify(remote)) {
          clearPendingSave(docId);
        } else {
          pendingSave.current = {
            snapshot: restoredSnapshot,
            serialized: JSON.stringify(restoredSnapshot),
          };
        }
        cloudReady.current = true;
        setCloudLoaded(true);
        setCloudStatus("ready");
      })
      .catch(() => {
        if (!canceled) setCloudStatus("error");
      });
    return () => {
      canceled = true;
    };
    // The load effect intentionally keys on the retry counter.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies react-hooks/exhaustive-deps
  }, [api, cloud, docId, cloudAttempt]);

  function clearSaveRetry() {
    if (retryTimer.current !== null) {
      window.clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  }

  function scheduleSaveRetry() {
    if (disposed.current || conflictRef.current || !cloud || !docId) return;
    clearSaveRetry();
    const delay = retryDelay.current;
    retryDelay.current = Math.min(delay * 2, 30_000);
    retryTimer.current = window.setTimeout(() => {
      retryTimer.current = null;
      retrySaveRef.current();
    }, delay);
  }

  const recoverConflict = async () => {
    const baseText = lastCloudSave.current;
    if (!cloud || !docId || !baseText || conflictAttempts.current >= 1) {
      return false;
    }
    conflictAttempts.current += 1;
    try {
      const base = JSON.parse(baseText) as BoardStateDoc;
      const latest = await withTimeout(cloud.load(docId), 20_000);
      const current = stateRef.current;
      const merged = mergeSnapshots(
        base,
        { doc: current.doc, positions: current.positions },
        { doc: latest.doc, positions: latest.positions },
      );
      cloudRev.current = latest.rev ?? 0;
      lastCloudSave.current = JSON.stringify({
        doc: latest.doc,
        positions: latest.positions,
      });
      const snapshot = { doc: merged.doc, positions: merged.positions };
      api.replaceSnapshot(snapshot, true);
      pendingSave.current = {
        snapshot,
        serialized: JSON.stringify(snapshot),
      };
      conflictRef.current = false;
      setCloudConflict(false);
      setCloudStatus("saving");
      return true;
    } catch {
      return false;
    }
  };

  const flushSave = async () => {
    if (
      disposed.current ||
      conflictRef.current ||
      !cloud ||
      !docId ||
      saveInFlight.current
    ) {
      return;
    }
    const pending = pendingSave.current;
    if (!pending) return;
    pendingSave.current = null;
    saveInFlight.current = true;
    setCloudStatus("saving");
    const controller = new AbortController();
    saveAbort.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 20_000);
    try {
      const rev = await cloud.save(
        docId,
        pending.snapshot,
        controller.signal,
        cloudRev.current,
      );
      cloudRev.current = rev;
      conflictAttempts.current = 0;
      clearSaveRetry();
      retryDelay.current = 2_000;
      clearPendingSave(docId);
      lastCloudSave.current = pending.serialized;
      setCloudStatus("ready");
      queueThumbnail(pending.serialized);
    } catch (reason) {
      const baseText = lastCloudSave.current;
      const latestState = stateRef.current;
      if (docId && baseText) {
        try {
          writePendingSave(docId, {
            base: JSON.parse(baseText) as BoardStateDoc,
            local: {
              doc: latestState.doc,
              positions: latestState.positions,
            },
            baseRev: cloudRev.current,
            savedAt: timestamp(),
          });
        } catch {
          // Keep the in-memory queue if storage is unavailable.
        }
      }
      if (
        reason instanceof Error &&
        reason.message.includes("(409)") &&
        (await recoverConflict())
      ) {
        return;
      }
      if (reason instanceof Error && reason.message.includes("(409)")) {
        conflictRef.current = true;
        setCloudConflict(true);
        clearSaveRetry();
      } else {
        scheduleSaveRetry();
      }
      setCloudStatus("error");
    } finally {
      window.clearTimeout(timer);
      if (saveAbort.current === controller) saveAbort.current = null;
      saveInFlight.current = false;
      if (!disposed.current && pendingSave.current) void flushSave();
    }
  };

  const retrySave = () => {
    if (!cloud || !docId || conflictRef.current) return;
    retryDelay.current = 2_000;
    const snapshot = { doc: state.doc, positions: state.positions };
    pendingSave.current = {
      snapshot,
      serialized: JSON.stringify(snapshot),
    };
    void flushSave();
  };

  React.useEffect(() => {
    retrySaveRef.current = retrySave;
  });

  React.useEffect(() => {
    const onOnline = () => retrySaveRef.current();
    const onVisible = () => {
      if (document.visibilityState === "visible") retrySaveRef.current();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  React.useEffect(() => {
    if (!cloud || !docId || !cloudReady.current || conflictRef.current) return;
    const snapshot = { doc: state.doc, positions: state.positions };
    const serialized = JSON.stringify(snapshot);
    if (
      shouldSkipCloudSave(
        serialized,
        lastCloudSave.current,
        saveInFlight.current,
        Boolean(pendingSave.current),
      )
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      pendingSave.current = { snapshot, serialized };
      void flushSave();
    }, 600);
    return () => window.clearTimeout(timer);
    // Thumbnail capture is intentionally tied to a successful save; adding
    // queueThumbnail here would reschedule on every render.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies react-hooks/exhaustive-deps
  }, [cloud, docId, state.doc, state.positions]);

  React.useEffect(() => {
    if (!cloud || !docId || !cloudReady.current) return;
    const snapshot = { doc: state.doc, positions: state.positions };
    const serialized = JSON.stringify(snapshot);
    if (serialized === lastCloudSave.current) {
      clearPendingSave(docId);
      return;
    }
    const baseText = lastCloudSave.current;
    if (!baseText) return;
    const timer = window.setTimeout(() => {
      try {
        writePendingSave(docId, {
          base: JSON.parse(baseText) as BoardStateDoc,
          local: snapshot,
          baseRev: cloudRev.current,
          savedAt: timestamp(),
        });
      } catch {
        // Keep the in-memory queue if storage is unavailable.
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [state.doc, state.positions, cloud, docId]);

  React.useEffect(() => {
    const retryLoad = () => {
      if (cloudReady.current) return;
      setCloudStatus("loading");
      setCloudAttempt(value => value + 1);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") retryLoad();
    };
    window.addEventListener("online", retryLoad);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", retryLoad);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // Event listeners are installed once for the surface lifetime.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, []);

  React.useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
      if (thumbnailTimer.current) window.clearTimeout(thumbnailTimer.current);
      clearSaveRetry();
      saveAbort.current?.abort();
    };
    // Cleanup only.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies react-hooks/exhaustive-deps
  }, []);

  const zoom = state.viewport.zoom || 1;
  const visibleCursors = Object.values(cursors).filter(cursor =>
    presence.some(person => person.clientId === cursor.clientId),
  );
  const remoteEdits: {
    cursor: IBoardCursor;
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }[] = [];
  for (const cursor of visibleCursors) {
    const id = cursor.editing;
    if (!id || remoteEdits.some(edit => edit.id === id)) continue;
    const position = state.positions[id];
    const size = state.doc.sizes[id];
    if (!position || !size || !state.doc.objects[id]) continue;
    remoteEdits.push({
      cursor,
      id,
      x: position.x,
      y: position.y,
      width: size.width,
      height: size.height,
    });
  }
  const labelMid = labelEdit
    ? api.connectorLabelPoint(
        state,
        labelEdit.id,
        state.doc.connectors.find(item => item.id === labelEdit.id)?.labelAt ??
          0.5,
      )
    : null;
  const commitLabel = () => {
    if (!labelEdit) return;
    api.setConnectorLabel(labelEdit.id, labelEdit.value);
    setLabelEdit(null);
  };

  const renderedOrder = React.useMemo(() => {
    const activeTab = activeSection ? boardTabs.find(tab => tab.id === activeSection) : null;
    const baseOrder = activeTab ? activeTab.objectIds : state.doc.order;
    if (baseOrder.length <= 80) return baseOrder;
    const view = api.viewport.visible();
    const scale = state.viewport.zoom || 1;
    const rawWidth = view.right - view.left;
    const rawHeight = view.bottom - view.top;
    const width = rawWidth > 0 ? rawWidth : window.innerWidth / scale;
    const height = rawHeight > 0 ? rawHeight : window.innerHeight / scale;
    const left = rawWidth > 0 ? view.left : -state.viewport.x / scale;
    const top = rawHeight > 0 ? view.top : -state.viewport.y / scale;
    const padX = Math.max(600 / scale, width);
    const padY = Math.max(600 / scale, height);
    const selected = new Set(state.selected);
    return baseOrder.filter(id => {
      if (selected.has(id) || state.editing === id) return true;
      const position = state.positions[id];
      const size = state.doc.sizes[id];
      if (!position || !size) return true;
      return (
        position.x + size.width >= left - padX &&
        position.x <= left + width + padX &&
        position.y + size.height >= top - padY &&
        position.y <= top + height + padY
      );
    });
  }, [
    activeSection,
    boardTabs,
    api,
    state.doc.order,
    state.doc.sizes,
    state.editing,
    state.positions,
    state.selected,
    state.viewport,
  ]);

  const agentContext = JSON.stringify({
    title: state.doc.title,
    viewport: state.viewport,
    selected: state.selected,
    groups: state.doc.groups ?? [],
    connectors: state.doc.connectors.slice(0, 120).map(connector => ({
      id: connector.id,
      from: connector.from,
      to: connector.to,
      label: connector.label,
    })),
    objects: state.doc.order.slice(0, 80).map(id => {
      const object = state.doc.objects[id];
      const position = state.positions[id];
      const size = state.doc.sizes[id];
      return object && position && size
        ? {
            id,
            kind: object.kind,
            text: object.text.slice(0, 300),
            color: object.color,
            textColor: object.textColor,
            align: object.align,
            fontSize: object.fontSize,
            x: position.x,
            y: position.y,
            width: size.width,
            height: size.height,
          }
        : null;
    }),
  });

  const visibleConnectors = React.useMemo(() => {
    const activeTab = activeSection ? boardTabs.find(tab => tab.id === activeSection) : null;
    if (!activeTab) return state.doc.connectors;
    const inside = new Set(activeTab.objectIds);
    return state.doc.connectors.filter(connector => inside.has(connector.from.objectId) && inside.has(connector.to.objectId));
  }, [activeSection, boardTabs, state.doc]);

  return (
    <>
      <BoardFrame className="board-frame">
        <input ref={jamInputRef} type="file" accept=".jam,.json,application/json" style={{ display: "none" }} onChange={event => { const file = event.target.files?.[0]; if (file) void importJamFileFromDisk(file); event.target.value = ""; }} />
        {identityNotice ? (
          <div className="board-identity-warning" role="alert">
            {identityNotice}
            <button type="button" onClick={() => setIdentityNotice(null)}>×</button>
          </div>
        ) : null}
        {offlineMode ? (
          <div className="board-identity-warning" role="status">
            Offline mode: changes are cached locally and queued for sync.
          </div>
        ) : null}
        {presentSession ? (
          <div className="board-present-bar" role="status">
            <strong>{presentSession.presenterName}</strong>
            <span>{followPresenter ? "Following" : "Not following"}</span>
            {!followPresenter ? <button type="button" onClick={() => { followPresenterRef.current = true; setFollowPresenter(true); }}>Follow</button> : <button type="button" onClick={() => { followPresenterRef.current = false; setFollowPresenter(false); }}>Leave follow</button>}
            <button type="button" onClick={() => { const session = presentSession; void fetch(`${bridgeUrl}/st3/present/stop`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ docId, presenterId: session.presenterId }) }).then(response => { if (response.ok) { setPresentSession(null); setIdentityNotice(null); } else { setIdentityNotice("Failed to stop presentation: presenter authorization required"); } }).catch(() => setIdentityNotice("Failed to stop presentation")); }}>Stop</button>
          </div>
        ) : null}
        <AdaptiveGrid
          zoom={zoom}
          x={state.viewport.x}
          y={state.viewport.y}
          step={gridWorldSpacing(zoom)}
        />
        {templateOpen ? (
        <div className="board-template-modal" onPointerDown={event => event.stopPropagation()}>
          <header><strong>New tab from template</strong><button type="button" onClick={() => setTemplateOpen(false)}>×</button></header>
          {templateError ? <p className="board-template-error">{templateError}</p> : null}
          {!templateDetail ? (
            <div className="board-template-list">
              {templateList.map(template => (
                <button key={template.id} type="button" onClick={() => void selectTemplate(template.id)}>
                  <strong>{template.title}</strong>
                  <span>{template.category} · {template.objects} blocks</span>
                  <small>{template.description}</small>
                </button>
              ))}
            </div>
          ) : (
            <div className="board-template-detail">
              <button type="button" className="board-template-back" onClick={() => setTemplateDetail(null)}>← Templates</button>
              <h4>{templateDetail.title}</h4>
              <p>{templateDetail.description}</p>
              <small>{templateDetail.objects} blocks · {templateDetail.connectors} connectors</small>
              {templateDetail.variables.map(variable => (
                <label key={variable.key}>
                  {variable.label}{variable.required ? " *" : ""}
                  {variable.choices?.length ? (
                    <select value={templateVars[variable.key] ?? ""} onChange={event => setTemplateVars(current => ({ ...current, [variable.key]: event.target.value }))}>
                      {variable.choices.map(choice => <option key={choice} value={choice}>{choice}</option>)}
                    </select>
                  ) : (
                    <input value={templateVars[variable.key] ?? ""} placeholder={variable.type} onChange={event => setTemplateVars(current => ({ ...current, [variable.key]: event.target.value }))} />
                  )}
                </label>
              ))}
              <button type="button" className="board-template-create" onClick={() => void createFromTemplate()}>Create tab</button>
            </div>
          )}
        </div>
      ) : null}
      {actionsOpen ? (
        <div className="board-actions-panel" onPointerDown={event => event.stopPropagation()}>
          <header>
            <strong>Agent activity</strong>
            <button type="button" onClick={() => setActionsOpen(false)}>×</button>
          </header>
          {agentApprovals.length > 0 ? (
            <div className="board-action-approvals">
              {agentApprovals.map(item => (
                <div className="board-action-row" key={item.id}>
                  <div><strong>{item.toolName} ({item.risk})</strong><span>{item.summary}</span></div>
                  <div>
                    <button type="button" onClick={() => void resolveApproval(item.id, "approve")}>Approve</button>
                    <button type="button" onClick={() => void resolveApproval(item.id, "deny")}>Deny</button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {agentActions.length === 0 ? <p>No agent actions yet.</p> : agentActions.map(action => (
            <div className="board-action-row" key={action.id}>
              <div>
                <strong>{action.toolName}</strong>
                <span>{action.summary}</span>
              </div>
              {action.undoable ? (
                <button type="button" onClick={() => void undoAction(action.id)}>Undo</button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {integrationsOpen ? (
        <div className="board-actions-panel board-integrations-panel" onPointerDown={event => event.stopPropagation()}>
          <header>
            <strong>Integrations</strong>
            <button type="button" onClick={() => setIntegrationsOpen(false)}>×</button>
          </header>
          {integrationError ? <p className="board-integration-error">{integrationError}</p> : null}
          <div className="board-integration-section">
            <strong>Connections</strong>
            {integrationConnections.length === 0 ? <p>No connections.</p> : integrationConnections.map(connection => (
              <div className="board-action-row" key={connection.id}>
                <div><strong>{connection.provider} / {connection.name}</strong><span>{connection.status}{connection.lastError ? `: ${connection.lastError}` : ''}</span></div>
                <div>
                  <button type="button" onClick={() => void testIntegration(connection.id)}>Test</button>
                  <button type="button" onClick={() => void disconnectIntegration(connection.id)}>Disconnect</button>
                </div>
              </div>
            ))}
          </div>
          <div className="board-integration-section">
            <strong>Providers</strong>
            {integrationProviders.map(provider => (
              <div className="board-action-row" key={provider.id}>
                <div><strong>{provider.title}</strong><span>{provider.description}</span></div>
                <button type="button" onClick={() => void connectIntegration(provider)}>Connect</button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <BoardWorld className="board-world">
          <svg
            className="board-edges"
            width={4000}
            height={3000}
            aria-hidden="true"
          >
            <defs>
              <marker
                id="board-cap-arrow"
                viewBox="0 0 10 10"
                refX="10"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                markerUnits="strokeWidth"
                orient="auto-start-reverse"
              >
                <path d="M0 0 L10 5 L0 10 Z" fill="context-stroke" />
              </marker>
              <marker
                id="board-cap-circle"
                viewBox="0 0 10 10"
                refX="5"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                markerUnits="strokeWidth"
                orient="auto-start-reverse"
              >
                <circle cx="5" cy="5" r="4" fill="context-stroke" />
              </marker>
              <marker
                id="board-cap-diamond"
                viewBox="0 0 10 10"
                refX="5"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                markerUnits="strokeWidth"
                orient="auto-start-reverse"
              >
                <path d="M5 0 L10 5 L5 10 L0 5 Z" fill="context-stroke" />
              </marker>
            </defs>
            {visibleConnectors
              .filter(connector => !connector.hidden)
              .map(connector => (
                <BoardConnector
                  key={connector.id}
                  value={connector.id}
                  className="board-edge"
                />
              ))}
            {visibleConnectors
              .filter(connector => !connector.hidden)
              .map(connector => (
                <path
                  key={`hit-${connector.id}`}
                  className="board-edge-hit"
                  d={api.connectorPath(state, connector.id)}
                  fill="none"
                  onPointerDown={event => {
                    event.stopPropagation();
                    api.selectConnector(connector.id);
                  }}
                  onDoubleClick={event => {
                    event.preventDefault();
                    event.stopPropagation();
                    labelCanceled.current = false;
                    setLabelEdit({
                      id: connector.id,
                      value: connector.label ?? "",
                    });
                  }}
                />
              ))}
            {state.connecting ? (
              <path
                className="board-edge-draft"
                d={api.draftPath(state)}
                fill="none"
                markerEnd="url(#board-cap-arrow)"
              />
            ) : null}
          </svg>
          {renderedOrder.map(id => {
            const object = state.doc.objects[id];
            if (!object) return null;
            return (
              <ObjectView
                key={id}
                id={id}
                object={object}
                editing={state.editing === id}
                api={api}
              />
            );
          })}
          {canComment ? (
            <CommentPins
              threads={comments.loaded ? placedComments : []}
              selectedId={activeCommentId}
              onSelect={focusComment}
            />
          ) : null}
          <svg
            className="board-edge-caps"
            width={4000}
            height={3000}
            aria-hidden="true"
          >
            {visibleConnectors
              .filter(connector => !connector.hidden)
              .map(connector => {
                const style = connectorStyle(connector);
                return (
                  <path
                    key={`cap-${connector.id}`}
                    d={api.connectorPath(state, connector.id)}
                    fill="none"
                    stroke={EDGE_COLORS[style.color].stroke}
                    strokeOpacity={0}
                    strokeWidth={2}
                    markerStart={
                      style.start === "none"
                        ? undefined
                        : `url(#board-cap-${style.start})`
                    }
                    markerEnd={
                      style.end === "none"
                        ? undefined
                        : `url(#board-cap-${style.end})`
                    }
                  />
                );
              })}
          </svg>
          {remoteEdits.map(edit => (
            <div
              className="board-remote-edit"
              key={`edit-${edit.id}`}
              style={{
                left: edit.x,
                top: edit.y,
                width: edit.width,
                height: edit.height,
                color: edit.cursor.color ?? "var(--b-accent)",
              }}
            >
              <span
                className="board-remote-edit-name"
                style={{
                  background: edit.cursor.color ?? "var(--b-accent)",
                }}
              >
                {edit.cursor.name}
              </span>
            </div>
          ))}
          {visibleCursors.map(cursor => (
            <div
              className="board-remote-cursor"
              key={cursor.clientId}
              style={{
                left: cursor.x,
                top: cursor.y,
                color: cursor.color ?? "var(--b-accent)",
              }}
            >
              <svg
                width="18"
                height="20"
                viewBox="0 0 18 20"
                aria-hidden="true"
              >
                <path
                  d="M2 1.5 15.5 11l-6.2 1.3 3.2 5.4-3 1.8-3.2-5.4L2 18Z"
                  fill="currentColor"
                  stroke="white"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
              </svg>
              <span
                className="board-remote-cursor-name"
                style={{ background: cursor.color ?? "var(--b-accent)" }}
              >
                {cursor.name}
              </span>
            </div>
          ))}
          <GapGuides guides={state.gapGuides} />
          <IssueBadges state={state} docId={docId} />
          <ProposalBadges state={state} filter={provenanceFilter} />
          <ExpansionBadges
            state={state}
            docId={docId}
            onOpen={parentId =>
              window.dispatchEvent(
                new CustomEvent("st3:code-map", { detail: { parentId } }),
              )
            }
          />
          <RulesBadges state={state} docId={docId} />
          <ConnectDropMenu state={state} api={api} />
          {visibleConnectors
            .filter(connector => !connector.hidden)
            .map(connector => {
              if (!connector.label || labelEdit?.id === connector.id)
                return null;
              const mid = api.connectorLabelPoint(
                state,
                connector.id,
                connector.labelAt ?? 0.5,
              );
              if (!mid) return null;
              return (
                <div
                  key={`label-${connector.id}`}
                  className="board-edge-label"
                  style={{ left: mid.x, top: mid.y }}
                  title="Drag to reposition · Double-click to edit"
                  onPointerDown={event =>
                    api.dragConnectorLabel(connector.id, event.nativeEvent)
                  }
                  onDoubleClick={event => {
                    event.preventDefault();
                    event.stopPropagation();
                    labelCanceled.current = false;
                    setLabelEdit({
                      id: connector.id,
                      value: connector.label ?? "",
                    });
                  }}
                >
                  {connector.label}
                </div>
              );
            })}
          {labelEdit && labelMid ? (
            <input
              className="board-edge-label board-edge-label-input"
              style={{ left: labelMid.x, top: labelMid.y }}
              value={labelEdit.value}
              maxLength={80}
              autoFocus
              onFocus={event => event.currentTarget.select()}
              onPointerDown={event => event.stopPropagation()}
              onChange={event =>
                setLabelEdit({ ...labelEdit, value: event.target.value })
              }
              onBlur={() => {
                if (labelCanceled.current) {
                  labelCanceled.current = false;
                  return;
                }
                commitLabel();
              }}
              onKeyDown={event => {
                event.stopPropagation();
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitLabel();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  labelCanceled.current = true;
                  setLabelEdit(null);
                }
              }}
            />
          ) : null}
          {state.creating ? (
            state.creating.kind === "diamond" ? (
              <svg
                className="board-create-diamond"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                style={{
                  left: state.creating.x,
                  top: state.creating.y,
                  width: state.creating.width,
                  height: state.creating.height,
                }}
                aria-hidden="true"
              >
                <path
                  d={DIAMOND_PATH}
                  fill="rgba(109, 94, 252, 0.08)"
                  stroke="var(--b-accent)"
                  strokeWidth="1.5"
                  strokeDasharray="6 5"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
            ) : (
              <div
                className={`board-create-preview board-create-preview--${state.creating.kind}`}
                style={{
                  left: state.creating.x,
                  top: state.creating.y,
                  width: state.creating.width,
                  height: state.creating.height,
                }}
              />
            )
          ) : null}
          <AlignmentGuides guides={state.guides} />
          {chromeHidden ? null : (
            <>
              {readOnly ? null : (
                <SelectionView
                  state={state}
                  api={api}
                  docId={docId}
                  onFocus={() => setFocus(state.selected)}
                  onCodeMap={parentId =>
                    window.dispatchEvent(
                      new CustomEvent("st3:code-map", { detail: { parentId } }),
                    )
                  }
                />
              )}
              <ConnectorMenu state={state} api={api} />
              <ConnectorPathEditor state={state} api={api} />
              <PathSnapGuide state={state} api={api} />
              {state.reconnecting ? (
                <span
                  className="board-path-reconnect"
                  style={{
                    left: state.reconnecting.x,
                    top: state.reconnecting.y,
                  }}
                />
              ) : null}
            </>
          )}
        </BoardWorld>
        <CodeMapPortal docId={docId} />
        <ObjectExpansionMenu docId={docId} />
        {commentMode && canComment ? (
          <div
            className="board-comment-placer"
            onPointerDown={event => {
              event.preventDefault();
              event.stopPropagation();
              const point = api.viewport.toCanvas(event.clientX, event.clientY);
              const objectId = state.doc.order.reduceRight<string | undefined>(
                (found, id) => {
                  if (found) return found;
                  const position = state.positions[id];
                  const size = state.doc.sizes[id];
                  if (!position || !size) return undefined;
                  const hit =
                    point.x >= position.x &&
                    point.x <= position.x + size.width &&
                    point.y >= position.y &&
                    point.y <= position.y + size.height;
                  return hit ? id : undefined;
                },
                undefined,
              );
              const position = objectId ? state.positions[objectId] : null;
              setCommentDraft({
                x: point.x,
                y: point.y,
                objectId,
                offsetX: position ? point.x - position.x : undefined,
                offsetY: position ? point.y - position.y : undefined,
              });
              setCommentMode(false);
            }}
          />
        ) : null}
        <BoardLasso className="board-lasso" />
      </BoardFrame>
      {dropPhase !== "idle" ? (
        <div
          className="board-drop-overlay"
          data-loading={dropPhase === "loading" ? "" : undefined}
        >
          <div className="board-drop-card">
            <span className="board-drop-mark" aria-hidden="true">
              +
            </span>
            <span>
              {dropPhase === "loading" ? "Adding image…" : "Drop images to add"}
            </span>
          </div>
        </div>
      ) : null}
      {chromeHidden ? null : (
        <>
          <DocumentStatus
            title={state.doc.title}
            users={presence}
            readOnly={readOnly}
            canShare={Boolean(docId)}
            user={user}
            commentCount={comments.loaded ? comments.total : 0}
            commentUnread={comments.loaded ? comments.unread : 0}
            commentsOpen={commentsOpen}
            canComment={canComment}
            historyOpen={historyOpen}
            canHistory={Boolean(docId)}
            actionsOpen={actionsOpen}
            canActions={Boolean(docId)}
            integrationsOpen={integrationsOpen}
            canIntegrations={true}
            onToggleIntegrations={() => {
              setActionsOpen(false);
              setCommentsOpen(false);
              setHistoryOpen(false);
              setAgentOpen(false);
              setActiveCommentId(null);
              toggleIntegrations();
            }}
            onToggleActions={() => {
              setCommentsOpen(false);
              setHistoryOpen(false);
              setAgentOpen(false);
              setActiveCommentId(null);
              toggleActions();
            }}
            agentOpen={agentOpen}
            canAgent={false}
            onToggleComments={() => {
              setCommentsOpen(open => !open);
              setHistoryOpen(false);
              setAgentOpen(false);
              setActiveCommentId(null);
            }}
            onToggleHistory={() => {
              setHistoryOpen(open => !open);
              setActionsOpen(false);
              setCommentsOpen(false);
              setAgentOpen(false);
              setActiveCommentId(null);
            }}
            onExportJam={() => exportJam()}
            onImportJam={readOnly ? undefined : () => jamInputRef.current?.click()}
            sectionTabs={<SectionTabs tabs={boardTabs} active={activeSection} onChange={selectSection} onNew={() => void openTemplateGallery()} />}
            onToggleAgent={() => {
              setAgentOpen(open => !open);
              setCommentsOpen(false);
              setHistoryOpen(false);
              setActiveCommentId(null);
            }}
            signInHref={
              docId
                ? `/login?next=${encodeURIComponent(`/board/${docId}`)}`
                : "/login?next=/board"
            }
            onShare={() => setShareOpen(true)}
            onTitleChange={next => api.setTitle(next)}
          />
          {focusIds.length > 0 ? (
            <div className="board-focus-chip">
              <span>
                Focus: {focusIds.length} object
                {focusIds.length === 1 ? "" : "s"}
              </span>
              {(["analyze", "redraw", "plan", "implement"] as const).map(
                action => (
                  <button
                    key={action}
                    type="button"
                    onClick={() => {
                      if (!docId) return;
                      if (action === "redraw") api.redrawScope(focusIds);
                      void fetch("http://127.0.0.1:8790/st3/focus", {
                        method: "POST",
                        headers: { "content-type": "application/json" },
                        body: JSON.stringify({
                          docId,
                          objectIds: focusIds,
                          action,
                        }),
                      });
                    }}
                  >
                    {action}
                  </button>
                ),
              )}
              <button type="button" onClick={() => setFocus([])}>
                ×
              </button>
            </div>
          ) : null}
          <div className="board-bottom">
            <Toolbar
              state={state}
              api={api}
              readOnly={readOnly}
              canComment={canComment}
              commentMode={commentMode}
              onSearchImages={() => openImageSearch("image")}
              onSearchIcons={() => openImageSearch("icon")}
              onToggleComment={() => setCommentMode(open => !open)}
              onExitComment={() => setCommentMode(false)}
            />
            <SyncBar docId={docId} implementing={implementingProposals} />
            <AnalysisPanel docId={docId} selected={state.selected} />
            {hasOpenProposals(state) ? (
              <ProposalFilter
                filter={provenanceFilter}
                setFilter={setProvenanceFilter}
              />
            ) : null}
            {readOnly && !canComment ? null : (
              <span className="board-bottom-divider" />
            )}
            <ZoomBar
              state={state}
              api={api}
              onCommand={() => setCommandOpen(true)}
              onExportPng={() => void exportPng()}
              onExportPdf={() => void exportPdf()}
              exporting={exporting}
            />
          </div>
        </>
      )}
      <Autosave state={state} api={api} enabled={!docId} />
      {activeComment && user ? (
        <CommentThreadPopover
          thread={activeComment}
          user={user}
          screen={api.viewport.toScreen({
            x: activeComment.x,
            y: activeComment.y,
          })}
          onClose={() => setActiveCommentId(null)}
          onReply={async body => {
            await comments.reply(activeComment.id, body);
          }}
          onResolve={async () => {
            await comments.resolve(activeComment.id);
            setActiveCommentId(null);
          }}
          onDelete={async () => {
            await comments.remove(activeComment.id);
            setActiveCommentId(null);
          }}
          canDelete={activeComment.createdBy === user.id}
        />
      ) : null}
      {commentDraft && user ? (
        <NewCommentPopover
          screen={api.viewport.toScreen({
            x: commentDraft.x,
            y: commentDraft.y,
          })}
          user={user}
          onCancel={() => setCommentDraft(null)}
          onCreate={async body => {
            const thread = await comments.create(
              commentDraft.x,
              commentDraft.y,
              body,
              commentDraft.objectId
                ? {
                    objectId: commentDraft.objectId,
                    offsetX: commentDraft.offsetX,
                    offsetY: commentDraft.offsetY,
                  }
                : undefined,
            );
            setCommentDraft(null);
            setActiveCommentId(thread.id);
          }}
        />
      ) : null}
      <AgentErrorBoundary>
        <AgentPanel
          key={`${docId ?? ""}:${agentAttempt}`}
          open={agentOpen}
          docId={docId}
          context={agentContext}
          onClose={() => setAgentOpen(false)}
          onApply={actions => void applyAgentProposal(actions)}
          onRetry={() => setAgentAttempt(value => value + 1)}
        />
      </AgentErrorBoundary>
      {exportError ? (
        <div className="board-toast" role="alert">
          <span>{exportError}</span>
          <button
            type="button"
            aria-label="Dismiss export error"
            onClick={() => setExportError("")}
          >
            ×
          </button>
        </div>
      ) : null}
      <VersionPanel
        key={docId}
        open={historyOpen}
        docId={docId}
        canRestore={!readOnly}
        onClose={() => setHistoryOpen(false)}
      />
      <CommentsPane
        open={commentsOpen}
        threads={placedComments}
        total={comments.total}
        unread={comments.unread}
        error={comments.error}
        loaded={comments.loaded}
        onClose={() => {
          setCommentsOpen(false);
          setActiveCommentId(null);
        }}
        onSelect={focusComment}
      />
      {readOnly ? null : (
        <CommandPalette
          open={commandOpen}
          onClose={() => setCommandOpen(false)}
          state={state}
          api={api}
          onSearchImages={() => openImageSearch("image")}
          onSearchIcons={() => openImageSearch("icon")}
        />
      )}
      {!readOnly && imageSearchOpen ? (
        <ImageSearchDialog
          key={imageSearchMode}
          api={api}
          mode={imageSearchMode}
          onClose={() => setImageSearchOpen(false)}
          uploadImage={uploadImage}
          returnFocus={imageSearchFocus}
        />
      ) : null}
      {shareOpen && docId ? (
        <ShareDialog
          key={docId}
          docId={docId}
          role={role}
          onClose={() => setShareOpen(false)}
        />
      ) : null}
      {!readOnly && contextMenu ? (
        <ObjectContextMenu
          state={state}
          api={api}
          at={{
            x: Math.min(contextMenu.x, window.innerWidth - 200),
            y: Math.min(contextMenu.y, window.innerHeight - 340),
          }}
          onClose={() => setContextMenu(null)}
        />
      ) : null}
      {!cloudLoaded && cloud && docId ? (
        <div
          className="board-cloud-screen"
          role="status"
          aria-live="polite"
          aria-busy={cloudStatus !== "error"}
        >
          <div className="board-cloud-screen-card">
            <span>
              {cloudStatus === "error"
                ? "Cloud sync unavailable"
                : "Loading board…"}
            </span>
            {cloudStatus === "error" ? (
              <button
                type="button"
                aria-label="Retry loading board"
                onClick={() => {
                  setCloudStatus("loading");
                  setCloudConflict(false);
                  conflictRef.current = false;
                  setCloudAttempt(value => value + 1);
                }}
              >
                Retry
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {cloudLoaded && cloudStatus === "error" ? (
        <div className="board-cloud-note board-cloud-note--error" role="alert">
          <span>
            {cloudConflict
              ? "Board changed elsewhere. Reload before continuing."
              : "Cloud sync unavailable"}
          </span>
          {cloudConflict ? (
            <button
              type="button"
              aria-label="Reload board"
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
          ) : (
            <button
              type="button"
              aria-label="Retry cloud sync"
              onClick={retrySave}
            >
              Retry
            </button>
          )}
        </div>
      ) : null}
      {!hasObjects && !chromeHidden ? (
        <div className="board-empty">
          <strong>{readOnly ? "View only" : "Start with a sticky"}</strong>
          <span>
            {readOnly
              ? "Ask the owner for edit access."
              : "Press S, or pick a tool from the toolbar."}
          </span>
        </div>
      ) : null}
    </>
  );
}

export function BoardApp({
  docId,
  cloud,
  role = "owner",
  user,
}: {
  docId?: string;
  cloud?: IBoardCloud;
  role?: BoardRole;
  user?: BoardUser | null;
} = {}) {
  const handle = usePrimitive(board, {});
  const api = handle.api;

  React.useEffect(() => {
    const previous = document.title;
    document.title = "Board — ui-sdk";
    return () => {
      document.title = previous;
    };
  }, []);

  return usePart(
    handle,
    "root",
    {},
    {
      className: role === "viewer" ? "board-root board-readonly" : "board-root",
      children: (state: BoardState) => (
        <BoardSurface
          state={state}
          api={api}
          docId={docId}
          cloud={cloud}
          role={role}
          user={user}
        />
      ),
    },
    "div",
  );
}
