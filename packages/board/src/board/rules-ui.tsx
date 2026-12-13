/* oxlint-disable max-lines-per-function, complexity, react/set-state-in-effect */
import * as React from "react";

const BRIDGE = import.meta.env.VITE_ST3_BRIDGE_URL ?? "http://127.0.0.1:8790";

type RuleStatus = "draft" | "active" | "covered" | "passing" | "failing" | "unknown" | "stale" | "dismissed";
type Rule = {
  id: string;
  title: string;
  statement: string;
  blockIds: string[];
  severity: string;
  status: RuleStatus;
  codeRefs: string[];
  updatedAt?: number;
  lineCoverage?: { covered: number; total: number; percent: number | null; branchCovered?: number; branchTotal?: number; branchPercent?: number | null; symbols?: Array<{ file: string; symbol: string; covered: number; total: number; percent: number | null; branchCovered: number; branchTotal: number; branchPercent: number | null }> };
};

const label = (status: RuleStatus) =>
  status === "passing" ? "PASS" :
  status === "failing" ? "FAIL" :
  status === "stale" ? "STALE" :
  status === "covered" ? "NO TEST" :
  status === "dismissed" ? "DISMISSED" : "DRAFT";

export function RulesBadges({
  docId,
  state,
}: {
  docId?: string;
  state: {
    doc: {
      objects: Record<string, { issue?: unknown }>;
      sizes: Record<string, { width: number; height: number }>;
    };
    positions: Record<string, { x: number; y: number }>;
  };
}) {
  const [rules, setRules] = React.useState<Rule[]>([]);
  React.useEffect(() => {
    if (!docId) return;
    const load = () => {
      void fetch(`${BRIDGE}/st3/rules?docId=${encodeURIComponent(docId)}`)
        .then(response => response.json())
        .then(data => setRules(Array.isArray(data.rules) ? data.rules : []))
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 5000);
    return () => window.clearInterval(timer);
  }, [docId]);
  const byBlock = new Map<string, Rule>();
  const rank: Record<RuleStatus, number> = {
    failing: 6, stale: 5, unknown: 4, covered: 3, active: 2, draft: 1, passing: 0, dismissed: -1,
  };
  for (const rule of rules) {
    for (const blockId of rule.blockIds) {
      const current = byBlock.get(blockId);
      if (!current || rank[rule.status] > rank[current.status]) byBlock.set(blockId, rule);
    }
  }
  return (
    <>
      {[...byBlock.entries()].map(([blockId, rule]) => {
        const position = state.positions[blockId];
        const size = state.doc.sizes[blockId];
        if (!position || !size) return null;
        return (
          <div
            key={`rule-${blockId}`}
            className="board-rule-badge"
            data-status={rule.status}
            style={{ left: position.x + size.width, top: position.y }}
            title={`${rule.title}\n${rule.statement}`}
            onClick={() => window.dispatchEvent(new CustomEvent("st3:rule-detail", { detail: { ruleId: rule.id } }))}
          >
            {label(rule.status)}
          </div>
        );
      })}
    </>
  );
}

const Trend = ({ points }: { points: Array<{ at: number; percent: number }> }) => {
  const first = points[0];
  const last = points[points.length - 1];
  const date = (value: number) => new Date(value).toLocaleDateString();
  return (
    <span className="board-rule-trend-wrap" aria-label="line coverage trend">
      <span className="board-rule-trend">
        {points.map((point, index) => <i key={index} style={{ height: `${Math.max(8, Math.min(100, point.percent))}%` }} title={`${date(point.at)} · ${point.percent}%`} />)}
      </span>
      {first && last ? <span className="board-rule-trend-axis">{date(first.at)} – {date(last.at)}</span> : null}
    </span>
  );
};

export function RulesSection({ docId, blockIds }: { docId?: string; blockIds?: string[] }) {
  const [rules, setRules] = React.useState<Rule[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<{ rule: Rule; tests: Array<{ testId: string; authoritative: boolean; source: string }>; runs?: Array<{ status: string; output?: string; startedAt?: number }> } | null>(null);
  const [proposal, setProposal] = React.useState<{ id: string; testPath: string; patch: string } | null>(null);
  const [filter, setFilter] = React.useState<string>("all");
  const [compareDoc, setCompareDoc] = React.useState("");
  const [compare, setCompare] = React.useState<{ matched?: unknown[]; onlyA?: unknown[]; onlyB?: unknown[] } | null>(null);
  const [coverage, setCoverage] = React.useState<{ tests: number; linkedTests: number; unlinkedTests: number; latest: { passed: number; failed: number; total: number } | null; files?: Array<{ file: string; total: number; passed: number; failed: number; skipped: number }>; history?: Array<{ at: number; passed: number; failed: number; total: number }>;
    lineHistory?: Array<{ at: number; percent: number }>; lines?: { file: string | null; files: Array<{ file: string; covered: number; total: number; percent: number; branchCovered?: number; branchTotal?: number; branchPercent?: number | null }> } } | null>(null);
  const [sort, setSort] = React.useState<"severity" | "status" | "updated">("severity");
  const load = React.useCallback(async () => {
    if (!docId) return;
    const response = await fetch(`${BRIDGE}/st3/rules?docId=${encodeURIComponent(docId)}`);
    const data = (await response.json().catch(() => ({}))) as { rules?: Rule[]; error?: string };
    if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
    setRules(data.rules ?? []);
    const coverageResponse = await fetch(`${BRIDGE}/st3/tests/coverage?docId=${encodeURIComponent(docId)}`);
    if (coverageResponse.ok) setCoverage(await coverageResponse.json() as typeof coverage);
  }, [docId]);
  React.useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  const run = async (action: "extract" | "extract-llm" | "run", ruleId?: string) => {
    if (!docId) return;
    setBusy(true); setError(null);
    try {
      const response = await fetch(
        action === "run" ? `${BRIDGE}/st3/rules/${ruleId}/run` : `${BRIDGE}/st3/rules/extract`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ docId, useLlm: action === "extract-llm" }),
        },
      );
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
      await load();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  };
  const act = async (ruleId: string, action: "approve" | "dismiss") => {
    setBusy(true); setError(null);
    try {
      const response = await fetch(`${BRIDGE}/st3/rules/${ruleId}/${action}`, { method: "POST" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
      await load();
    } catch (cause) { setError(String(cause)); } finally { setBusy(false); }
  };

  const compareRules = async () => {
    if (!docId || !compareDoc.trim()) return;
    setError(null);
    try {
      const response = await fetch(`${BRIDGE}/st3/rules/compare`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ docA: docId, docB: compareDoc.trim() }) });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
      setCompare(data as typeof compare);
    } catch (cause) { setError(String(cause)); }
  };

  const openRule = async (ruleId: string) => {
    setError(null);
    try {
      const response = await fetch(`${BRIDGE}/st3/rules/${ruleId}`);
      const data = (await response.json().catch(() => ({}))) as { rule?: Rule; tests?: Array<{ testId: string; authoritative: boolean; source: string }>; runs?: Array<{ status: string; output?: string; startedAt?: number }>; error?: string };
      if (!response.ok || !data.rule) throw new Error(data.error ?? `HTTP ${response.status}`);
      setDetail({ rule: data.rule, tests: data.tests ?? [], runs: data.runs ?? [] });
    } catch (cause) { setError(String(cause)); }
  };

  React.useEffect(() => {
    const handler = (event: Event) => {
      const id = (event as CustomEvent<{ ruleId?: string }>).detail?.ruleId;
      if (id) void openRule(id);
    };
    window.addEventListener("st3:rule-detail", handler);
    return () => window.removeEventListener("st3:rule-detail", handler);
  });
  const generate = async (ruleId: string) => {
    setBusy(true); setError(null);
    try {
      const response = await fetch(`${BRIDGE}/st3/rules/${ruleId}/generate-test`, { method: "POST" });
      const data = (await response.json().catch(() => ({}))) as { proposal?: { id: string; testPath: string; patch: string }; error?: string };
      if (!response.ok || !data.proposal) throw new Error(data.error ?? `HTTP ${response.status}`);
      setProposal(data.proposal);
    } catch (cause) { setError(String(cause)); } finally { setBusy(false); }
  };
  const applyProposal = async () => {
    if (!proposal) return;
    setBusy(true); setError(null);
    try {
      const response = await fetch(`${BRIDGE}/st3/rules/proposals/${proposal.id}/apply`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ approve: true }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
      setProposal(null);
    } catch (cause) { setError(String(cause)); } finally { setBusy(false); }
  };

  return (
    <section className="board-rules-section">
      <header>
        <strong>Business rules</strong>
        <small>{coverage ? `${coverage.tests} tests · ${coverage.linkedTests} linked · ${coverage.unlinkedTests} unlinked${coverage.latest ? ` · ${coverage.latest.passed}/${coverage.latest.total} pass` : ""}` : ""}</small>
        {coverage?.lineHistory?.length ? (
          <small className="board-rule-coverage-history">line trend: <Trend points={coverage.lineHistory.slice(0, 10).toReversed()} /> {coverage.lineHistory.slice(0, 5).map(item => `${item.percent}%`).join(" → ")}</small>
        ) : null}
        {coverage?.history?.length ? (
          <small className="board-rule-coverage-history">history: {coverage.history.slice(0, 5).map(item => `${item.passed}/${item.total}`).join(" → ")}</small>
        ) : null}
        {coverage?.lines?.files?.length ? (
          <details className="board-rule-coverage-files">
            <summary>line coverage · {coverage.lines.files.length} files</summary>
            <ul>{coverage.lines.files.slice(0, 40).map(item => <li key={item.file}>{item.file} · lines {item.covered}/{item.total} ({item.percent}%){item.branchTotal ? ` · branches ${item.branchCovered}/${item.branchTotal} (${item.branchPercent}%)` : ""}</li>)}</ul>
          </details>
        ) : null}
        {coverage?.files?.length ? (
          <details className="board-rule-coverage-files">
            <summary>{coverage.files.length} files in latest suite</summary>
            <ul>{coverage.files.slice(0, 40).map(item => <li key={item.file}>{item.file} · {item.passed}/{item.total} pass</li>)}</ul>
          </details>
        ) : null}
        <span>
          <input value={compareDoc} onChange={event => setCompareDoc(event.target.value)} placeholder="doc B" aria-label="Compare document" />
          <button type="button" onClick={() => void compareRules()} disabled={busy || !compareDoc.trim()}>Compare</button>
          <select value={filter} onChange={event => setFilter(event.target.value)} aria-label="Rule filter">
            <option value="all">all</option>
            <option value="passing">passing</option>
            <option value="failing">failing</option>
            <option value="stale">stale</option>
            <option value="draft">draft</option>
            <option value="uncovered">uncovered</option>
          </select>
          <select value={sort} onChange={event => setSort(event.target.value as typeof sort)} aria-label="Rule sort">
            <option value="severity">severity</option>
            <option value="status">status</option>
            <option value="updated">updated</option>
          </select>
          <button type="button" onClick={() => void run("extract")} disabled={busy}>Extract</button>
          <button type="button" onClick={() => void run("extract-llm")} disabled={busy}>AI extract</button>
        </span>
      </header>
      {error ? <p className="board-issue-error">{error}</p> : null}
      {rules.length === 0 ? <p>No explicit RULE/INVARIANT blocks yet.</p> : (
        <ul>
          {rules
            .filter(rule => filter === "all" || rule.status === filter)
            .filter(rule => !blockIds?.length || rule.blockIds.some(id => blockIds.includes(id)))
            .toSorted((a, b) => sort === "status" ? a.status.localeCompare(b.status) : sort === "updated" ? (b.updatedAt ?? 0) - (a.updatedAt ?? 0) : ["blocker", "high", "medium", "low"].indexOf(a.severity) - ["blocker", "high", "medium", "low"].indexOf(b.severity))
            .map(rule => (
            <li key={rule.id} data-status={rule.status}>
              <span>{label(rule.status)}</span>
              <strong onClick={() => void openRule(rule.id)} role="button" tabIndex={0}>{rule.title}</strong>
              <small>{rule.severity} · {rule.blockIds.join(", ")}</small>
              <button type="button" onClick={() => void act(rule.id, "approve")} disabled={busy}>Approve</button>
              <button type="button" onClick={() => void act(rule.id, "dismiss")} disabled={busy}>Dismiss</button>
              <button type="button" onClick={() => void generate(rule.id)} disabled={busy}>Test patch</button>
              <button type="button" onClick={() => void run("run", rule.id)} disabled={busy}>Run</button>
            </li>
          ))}
        </ul>
      )}
      {compare ? (
        <div className="board-rule-compare">
          <strong>A/B: matched {compare.matched?.length ?? 0} · onlyA {compare.onlyA?.length ?? 0} · onlyB {compare.onlyB?.length ?? 0}</strong>
          <ul>
            {(compare.matched as Array<{ a?: { title?: string }; b?: { title?: string } }> | undefined)?.map((item, index) => <li key={`m-${index}`}>matched: {item.a?.title ?? "?"} / {item.b?.title ?? "?"}</li>)}
            {(compare.onlyA as Array<{ title?: string }> | undefined)?.map((item, index) => <li key={`a-${index}`}>only A: {item.title ?? "?"}</li>)}
            {(compare.onlyB as Array<{ title?: string }> | undefined)?.map((item, index) => <li key={`b-${index}`}>only B: {item.title ?? "?"}</li>)}
          </ul>
        </div>
      ) : null}
      {detail ? (
        <div className="board-rule-detail">
          <header><strong>{detail.rule.title}</strong><button type="button" onClick={() => setDetail(null)}>Close</button></header>
          <p>{detail.rule.statement}</p>
          <small>{detail.rule.status} · {detail.rule.severity}{detail.rule.lineCoverage ? ` · lines ${detail.rule.lineCoverage.covered}/${detail.rule.lineCoverage.total} (${detail.rule.lineCoverage.percent ?? 0}%)${detail.rule.lineCoverage.branchTotal ? ` · branches ${detail.rule.lineCoverage.branchCovered}/${detail.rule.lineCoverage.branchTotal} (${detail.rule.lineCoverage.branchPercent ?? 0}%)` : ""}` : ""}</small>
          <ul>{detail.tests.map(test => <li key={test.testId}>{test.authoritative ? "AUTH" : "weak"} · {test.testId}</li>)}</ul>
          {detail.rule.lineCoverage?.symbols?.length ? (
            <ul>{detail.rule.lineCoverage.symbols.map(item => <li key={`${item.file}#${item.symbol}`}>{item.file}#{item.symbol} · lines {item.covered}/{item.total}{item.branchTotal ? ` · branches ${item.branchCovered}/${item.branchTotal}` : ""}</li>)}</ul>
          ) : null}
          {detail.runs?.length ? (
            <div className="board-rule-runs">
              <strong>Last runs</strong>
              {detail.runs.slice(0, 5).map((run, index) => (
                <pre key={index} className={`board-rule-run ${run.status}`}>{run.status}: {(run.output ?? "").slice(-600)}</pre>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {proposal ? (
        <div className="board-rule-proposal">
          <header><strong>{proposal.testPath}</strong><button type="button" onClick={() => void applyProposal()} disabled={busy}>Apply</button></header>
          <pre>{proposal.patch}</pre>
        </div>
      ) : null}
    </section>
  );
}
