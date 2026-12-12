import * as React from "react";
import { createPortal } from "react-dom";
import type { IBoardIssue } from "@uikit/protocol";

type IssueState = {
  doc: {
    objects: Record<
      string,
      { issue?: IBoardIssue; provenance?: { state?: string } }
    >;
    sizes: Record<string, { width: number; height: number }>;
  };
  positions: Record<string, { x: number; y: number }>;
};

const BRIDGE_URL =
  (import.meta.env?.VITE_ST3_BRIDGE_URL as string | undefined) ??
  "http://127.0.0.1:8790";

const isOpen = (issue: IBoardIssue) =>
  issue.status !== "resolved" && issue.status !== "dismissed";

const postAction = async (body: Record<string, unknown>) => {
  const response = await fetch(`${BRIDGE_URL}/st3/actions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(data.error ?? "St3 action failed");
};

function useIssueAction(
  docId: string | undefined,
  issue: IBoardIssue,
  onClose: () => void,
) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const run = async (action: string, extra: Record<string, unknown> = {}) => {
    if (!docId) {
      setError("docId недоступен");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await postAction({ docId, issueId: issue.id, action, ...extra });
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Action failed");
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function IssueDetails({ issue }: { issue: IBoardIssue }) {
  return (
    <>
      <h3>{issue.title}</h3>
      <p>{issue.detail}</p>
      <div className="board-issue-rec">
        <strong>Как исправить</strong>
        <p>{issue.recommendation}</p>
      </div>
      {issue.target ? (
        <p className="board-issue-target">
          Проект: {issue.target.projectId ?? "текущий"} · Thread:{" "}
          {issue.target.threadId ?? "текущий"}
        </p>
      ) : null}
    </>
  );
}

function PromptEditor({
  prompt,
  setPrompt,
}: {
  prompt: string;
  setPrompt: (value: string) => void;
}) {
  return (
    <textarea
      className="board-issue-prompt"
      value={prompt}
      onChange={event => setPrompt(event.target.value)}
      placeholder="Опиши, как исправить. Это уйдёт в T3."
      rows={4}
    />
  );
}

function PromptButton({
  writing,
  prompt,
  busy,
  setWriting,
  run,
}: {
  writing: boolean;
  prompt: string;
  busy: boolean;
  setWriting: (value: boolean) => void;
  run: (action: string, extra?: Record<string, unknown>) => Promise<void>;
}) {
  return writing ? (
    <button
      type="button"
      disabled={busy || !prompt.trim()}
      onClick={() => void run("prompt", { prompt: prompt.trim() })}
    >
      Отправить промпт
    </button>
  ) : (
    <button type="button" onClick={() => setWriting(true)}>
      Написать промпт
    </button>
  );
}

function FixAction({
  proposed,
  busy,
  run,
}: {
  proposed?: boolean;
  busy: boolean;
  run: (action: string, extra?: Record<string, unknown>) => Promise<void>;
}) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() =>
        void run(
          proposed ? "prompt" : "fix",
          proposed
            ? { prompt: "Исправь схему гипотезы по рекомендации issue." }
            : {},
        )
      }
    >
      {proposed ? "Исправить схему" : "Исправить"}
    </button>
  );
}

function IssueActions({
  proposed,
  busy,
  writing,
  prompt,
  setPrompt,
  setWriting,
  run,
}: {
  proposed?: boolean;
  busy: boolean;
  writing: boolean;
  prompt: string;
  setPrompt: (value: string) => void;
  setWriting: (value: boolean) => void;
  run: (action: string, extra?: Record<string, unknown>) => Promise<void>;
}) {
  return (
    <>
      {writing ? <PromptEditor prompt={prompt} setPrompt={setPrompt} /> : null}
      <div className="board-issue-actions">
        <FixAction proposed={proposed} busy={busy} run={run} />
        <button type="button" disabled={busy} onClick={() => void run("plan")}>
          Подготовить план
        </button>
        <PromptButton
          writing={writing}
          prompt={prompt}
          busy={busy}
          setWriting={setWriting}
          run={run}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void run("dismiss")}
        >
          Оставить как есть
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run("resolve")}
        >
          Пометить решённым
        </button>
      </div>
    </>
  );
}

function IssueModal({
  issue,
  proposed,
  docId,
  onClose,
}: {
  issue: IBoardIssue;
  proposed?: boolean;
  docId?: string;
  onClose: () => void;
}) {
  const [writing, setWriting] = React.useState(false);
  const [prompt, setPrompt] = React.useState("");
  const { busy, error, run } = useIssueAction(docId, issue, onClose);
  return createPortal(
    <div className="board-issue-backdrop" onPointerDown={onClose}>
      <div
        className="board-issue-modal"
        onPointerDown={event => event.stopPropagation()}
      >
        <div className="board-issue-modal-head">
          <span>{issue.code} · Логическая ошибка</span>
          <button type="button" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <IssueDetails issue={issue} />
        {error ? <p className="board-issue-error">{error}</p> : null}
        <IssueActions
          proposed={proposed}
          busy={busy}
          writing={writing}
          prompt={prompt}
          setPrompt={setPrompt}
          setWriting={setWriting}
          run={run}
        />
      </div>
    </div>,
    document.body,
  );
}

function IssueBadge({
  issue,
  proposed,
  x,
  y,
  onSelect,
}: {
  issue: IBoardIssue;
  proposed?: boolean;
  x: number;
  y: number;
  onSelect: (value: { issue: IBoardIssue; proposed?: boolean }) => void;
}) {
  const [hovered, setHovered] = React.useState(false);
  return (
    <div
      className="board-issue-badge"
      style={{ left: x, top: y }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        aria-label={`Issue ${issue.code}: ${issue.title}`}
        onClick={event => {
          event.stopPropagation();
          onSelect({ issue, proposed });
        }}
      >
        !
      </button>
      {hovered ? (
        <div className="board-issue-tooltip">
          <strong>
            {issue.code} · {issue.title}
          </strong>
          <p>{issue.detail}</p>
          <p className="board-issue-tooltip-rec">{issue.recommendation}</p>
          <span>Нажми, чтобы открыть действия</span>
        </div>
      ) : null}
    </div>
  );
}

export function IssueBadges({
  state,
  docId,
}: {
  state: IssueState;
  docId?: string;
}) {
  const [selected, setSelected] = React.useState<{
    issue: IBoardIssue;
    proposed?: boolean;
  } | null>(null);
  return (
    <>
      {Object.entries(state.doc.objects).map(([id, object]) => {
        const issue = object.issue;
        const position = state.positions[id];
        const size = state.doc.sizes[id];
        if (!issue || !isOpen(issue) || !position || !size) return null;
        return (
          <IssueBadge
            key={`issue-${id}`}
            issue={issue}
            proposed={
              object.provenance?.state === "proposed" ||
              object.provenance?.state === "approved"
            }
            x={position.x + size.width}
            y={position.y}
            onSelect={setSelected}
          />
        );
      })}
      {selected ? (
        <IssueModal
          issue={selected.issue}
          proposed={selected.proposed}
          docId={docId}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </>
  );
}
