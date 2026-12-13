/* oxlint-disable complexity, max-lines-per-function */
import * as React from "react";
import { createPortal } from "react-dom";
import { RulesSection } from "./rules-ui";

const BRIDGE = import.meta.env.VITE_ST3_BRIDGE_URL ?? "http://127.0.0.1:8790";

type Finding = {
  id: string;
  category: string;
  severity: "blocker" | "high" | "medium" | "low";
  confidence: number;
  title: string;
  detail: string;
  recommendation: string;
  blockIds: string[];
  codeRefs?: string[];
};

export function AnalysisPanel({
  docId,
  selected,
}: {
  docId?: string;
  selected: string[];
}) {
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [runId, setRunId] = React.useState<string | null>(null);
  const [findings, setFindings] = React.useState<Finding[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<"findings" | "rules">("findings");
  const [ruleBlocks, setRuleBlocks] = React.useState<string[]>([]);
  const [filter, setFilter] = React.useState<
    "all" | "blocker" | "high" | "medium" | "low"
  >("all");
  const [previousRun, setPreviousRun] = React.useState<string | null>(null);
  const [diff, setDiff] = React.useState<{
    added: number;
    removed: number;
    persisting: number;
  } | null>(null);
  const run = async () => {
    if (!docId) return;
    const oldRun = runId;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`${BRIDGE}/st3/analysis/start`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          docId,
          rootObjectIds: selected.length ? selected : undefined,
        }),
      });
      const data = (await response.json()) as {
        runId?: string;
        findings?: Finding[];
        error?: string;
      };
      if (!response.ok)
        throw new Error(data.error ?? `HTTP ${response.status}`);
      setRunId(data.runId ?? null);
      setFindings(data.findings ?? []);
      setOpen(true);
      if (oldRun && data.runId) {
        const diffResponse = await fetch(
          `${BRIDGE}/st3/analysis/diff?fromRun=${encodeURIComponent(oldRun)}&toRun=${encodeURIComponent(data.runId)}`,
        );
        if (diffResponse.ok) {
          const value = (await diffResponse.json()) as {
            added?: unknown[];
            removed?: unknown[];
            persisting?: unknown[];
          };
          setDiff({
            added: value.added?.length ?? 0,
            removed: value.removed?.length ?? 0,
            persisting: value.persisting?.length ?? 0,
          });
          setPreviousRun(oldRun);
        }
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setOpen(true);
    } finally {
      setBusy(false);
    }
  };
  const apply = async (mode: "issues" | "proposals" | "both") => {
    if (!docId || !runId) return;
    setBusy(true);
    try {
      const response = await fetch(`${BRIDGE}/st3/analysis/apply`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ docId, runId, mode }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };
  const visible = findings.filter(
    finding => filter === "all" || finding.severity === filter,
  );
  return (
    <>
      <button
        type="button"
        className="board-icon-btn"
        aria-label="Анализ схемы"
        title={
          selected.length ? "Анализ выбранного scope" : "Анализ всей доски"
        }
        onClick={() => void run()}
        disabled={busy}
      >
        A
      </button>
      {open
        ? createPortal(
            <div
              className="board-analysis-backdrop"
              onPointerDown={() => setOpen(false)}
            >
              <div
                className="board-analysis"
                onPointerDown={event => event.stopPropagation()}
              >
                <header>
                  <span>
                    Анализ схемы
                    {selected.length
                      ? ` · ${selected.length} блоков`
                      : " · вся доска"}
                  </span>
                  <button type="button" onClick={() => setOpen(false)}>
                    ×
                  </button>
                </header>
                <div className="board-analysis-tabs">
                  <button type="button" data-active={tab === "findings" ? "" : undefined} onClick={() => setTab("findings")}>Findings</button>
                  <button type="button" data-active={tab === "rules" ? "" : undefined} onClick={() => setTab("rules")}>Rules</button>
                </div>
                {diff ? (
                  <p className="board-analysis-diff">
                    diff: +{diff.added} / -{diff.removed} / ={diff.persisting}{" "}
                    {previousRun ? "к прошлому run" : ""}
                  </p>
                ) : null}
                {error ? <p className="board-analysis-error">{error}</p> : null}
                {tab === "findings" ? (
                  <>
                <label className="board-analysis-filter">
                  Severity:{" "}
                  <select
                    value={filter}
                    onChange={event =>
                      setFilter(event.target.value as typeof filter)
                    }
                  >
                    <option value="all">all</option>
                    <option value="blocker">blocker</option>
                    <option value="high">high</option>
                    <option value="medium">medium</option>
                    <option value="low">low</option>
                  </select>
                </label>
                {findings.length === 0 && !busy ? <p>Findings нет.</p> : null}
                {findings.length > 0 ? (
                  <ul className="board-analysis-list">
                    {visible.map(finding => (
                      <li key={finding.id} data-severity={finding.severity}>
                        <strong>
                          {finding.severity} · {finding.category}
                        </strong>
                        <span>{finding.title}</span>
                        <small>
                          {Math.round(finding.confidence * 100)}% ·{" "}
                          {finding.blockIds.join(", ") || "без блока"}
                        </small>
                        <p>{finding.detail}</p>
                        <em>{finding.recommendation}</em>
                        {finding.blockIds.length ? (
                          <button type="button" onClick={() => { setRuleBlocks(finding.blockIds); setTab("rules"); }}>Rules</button>
                        ) : null}
                        {finding.codeRefs?.length ? (
                          <div className="board-analysis-refs">
                            {finding.codeRefs.slice(0, 4).join(" · ")}
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                  </>
                ) : (
                  <RulesSection docId={docId} blockIds={ruleBlocks} />
                )}
                <footer>
                  <button
                    type="button"
                    onClick={() => void run()}
                    disabled={busy}
                  >
                    Повторить
                  </button>
                  <button
                    type="button"
                    onClick={() => void apply("issues")}
                    disabled={busy || !runId || findings.length === 0}
                  >
                    Применить issues
                  </button>
                  <button
                    type="button"
                    onClick={() => void apply("proposals")}
                    disabled={busy || !runId || findings.length === 0}
                  >
                    Создать proposals
                  </button>
                </footer>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
