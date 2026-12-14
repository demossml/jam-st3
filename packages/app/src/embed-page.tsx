import * as React from "react";

type EmbedSnapshot = {
  doc: {
    title?: string;
    order: string[];
    objects: Record<string, { id: string; kind: string; text?: string; widget?: { type?: string; title?: string; data?: Record<string, unknown> } }>;
    sizes: Record<string, { width: number; height: number }>;
    connectors?: Array<{ id: string; from: { objectId: string; side?: string }; to: { objectId: string; side?: string } }>;
    tabs?: Array<{ id: string; title: string; objectIds: string[]; kind?: string }>;
  };
  positions: Record<string, { x: number; y: number }>;
};

type EmbedData = {
  docId: string;
  tabId: string | null;
  role: "viewer" | "editor";
  rev: number;
  snapshot: { doc: EmbedSnapshot["doc"]; positions: EmbedSnapshot["positions"] } | null;
};

export function EmbedPage({ docId }: { docId: string }) {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") ?? "";
  const queryTab = params.get("tab");
  const [data, setData] = React.useState<EmbedData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [activeTab, setActiveTab] = React.useState<string | null>(null);
  const [scale, setScale] = React.useState(1);
  const [approvals, setApprovals] = React.useState<Array<{ id: string; toolName: string; summary: string; risk?: string }>>([]);
  const [actions, setActions] = React.useState<Array<{ id: string; toolName: string; summary: string; undoable: boolean }>>([]);
  const bridgeUrl = import.meta.env.VITE_ST3_BRIDGE_URL ?? (import.meta.env.DEV ? "http://127.0.0.1:8790" : "");
  const load = React.useCallback(async () => {
    if (!token) {
      setError("Embed token is missing");
      return;
    }
    const response = await fetch(`/api/embed/${encodeURIComponent(token)}/snapshot`, { cache: "no-store" });
    const body = (await response.json()) as EmbedData & { error?: string };
    if (!response.ok) {
      setError(body.error ?? "Invalid embed token");
      return;
    }
    if (body.docId !== docId) {
      setError("Embed token does not match this board");
      return;
    }
    setData(body);
    setActiveTab(current => current ?? body.tabId ?? queryTab ?? null);
    setError(null);
  }, [docId, queryTab, token]);
  React.useEffect(() => {
    void load().catch(() => setError("Failed to load embedded board"));
    if (!bridgeUrl || typeof EventSource === "undefined") {
      const timer = window.setInterval(() => void load().catch(() => undefined), 5000);
      return () => window.clearInterval(timer);
    }
    const source = new EventSource(`${bridgeUrl}/st3/events?docId=${encodeURIComponent(docId)}`);
    const refresh = (event: MessageEvent) => {
      try {
        const payload = JSON.parse(event.data) as { docId?: string; tabId?: string | null };
        if (payload.docId && payload.docId !== docId) return;
        if (payload.tabId) setActiveTab(current => current ?? payload.tabId ?? null);
        void load();
      } catch { /* ignore */ }
    };
    source.addEventListener("tab.activate", refresh);
    source.addEventListener("present.start", refresh);
    return () => source.close();
  }, [bridgeUrl, docId, load]);
  React.useEffect(() => {
    if (!data || data.role !== "editor" || !bridgeUrl) return;
    let disposed = false;
    const refresh = async () => {
      const [approvalResponse, actionResponse] = await Promise.all([
        fetch(`${bridgeUrl}/st3/approvals?docId=${encodeURIComponent(docId)}`).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch(`${bridgeUrl}/st3/actions?docId=${encodeURIComponent(docId)}&limit=10`).then(r => r.ok ? r.json() : null).catch(() => null),
      ]);
      if (disposed) return;
      setApprovals(Array.isArray(approvalResponse?.approvals) ? approvalResponse.approvals : []);
      setActions(Array.isArray(actionResponse?.actions) ? actionResponse.actions.filter((item: { undoable?: boolean }) => item.undoable) : []);
    };
    void refresh();
    return () => { disposed = true; };
  }, [bridgeUrl, data, docId]);
  React.useEffect(() => {
    const snapshot = data?.snapshot;
    if (!snapshot) return;
    const tab = activeTab ? snapshot.doc.tabs?.find(item => item.id === activeTab) : null;
    const ids = tab ? tab.objectIds.filter(id => Boolean(snapshot.doc.objects[id])) : snapshot.doc.order;
    const boxes = ids.map(id => ({ position: snapshot.positions[id], size: snapshot.doc.sizes[id] })).filter(box => box.position && box.size) as Array<{ position: { x: number; y: number }; size: { width: number; height: number } }>;
    if (boxes.length === 0) { setScale(1); return; }
    const minX = Math.min(...boxes.map(box => box.position.x));
    const minY = Math.min(...boxes.map(box => box.position.y));
    const maxX = Math.max(...boxes.map(box => box.position.x + box.size.width));
    const maxY = Math.max(...boxes.map(box => box.position.y + box.size.height));
    const width = maxX - minX + 80;
    const height = maxY - minY + 80;
    setScale(Math.min(1, Math.max(0.1, Math.min((window.innerWidth - 40) / width, (window.innerHeight - 160) / height))));
  }, [activeTab, data]);
  if (error) {
    return <div className="app-notice" role="alert">{error}</div>;
  }
  if (!data?.snapshot) {
    return <div className="app-notice" role="status">Loading embedded board…</div>;
  }
  const { doc, positions } = data.snapshot;
  const tabs = doc.tabs ?? [];
  const active = tabs.find(tab => tab.id === activeTab) ?? null;
  const ids = active ? active.objectIds.filter(id => Boolean(doc.objects[id])) : doc.order.filter(id => doc.objects[id] && doc.objects[id]!.kind !== "section");
  const boxes = ids
    .map(id => ({ id, position: positions[id], size: doc.sizes[id], object: doc.objects[id]! }))
    .filter((box): box is { id: string; position: { x: number; y: number }; size: { width: number; height: number }; object: EmbedSnapshot["doc"]["objects"][string] } => Boolean(box.position && box.size && box.object));
  if (boxes.length === 0) {
    return (
      <div className="embed-shell">
        <header className="embed-top"><strong>{doc.title ?? "Board"}</strong><a href={`/board/${docId}`}>Open full board</a></header>
        <div className="app-notice">This tab has no objects yet.</div>
      </div>
    );
  }
  const minX = Math.min(...boxes.map(box => box.position.x));
  const minY = Math.min(...boxes.map(box => box.position.y));
  const maxX = Math.max(...boxes.map(box => box.position.x + box.size.width));
  const maxY = Math.max(...boxes.map(box => box.position.y + box.size.height));
  const width = maxX - minX + 80;
  const height = maxY - minY + 80;
  const connectors = (doc.connectors ?? []).filter(connector => boxes.some(box => box.id === connector.from.objectId) && boxes.some(box => box.id === connector.to.objectId));
  const center = (id: string) => {
    const box = boxes.find(item => item.id === id);
    if (!box) return null;
    return { x: box.position.x - minX + 40 + box.size.width / 2, y: box.position.y - minY + 40 + box.size.height / 2 };
  };
  return (
    <div className="embed-shell">
      <header className="embed-top">
        <strong>{doc.title ?? "Board"}</strong>
        <span>{active?.title ?? "All"}</span>
        <span className="embed-role">{data.role}</span>
        <a href={`/board/${docId}${activeTab ? `?tab=${encodeURIComponent(activeTab)}` : ""}`}>Open full board</a>
      </header>
      {data.role === "editor" && (approvals.length > 0 || actions.length > 0) ? (
        <div className="embed-actions" aria-label="Agent actions">
          {approvals.map(item => (
            <span key={item.id} className="embed-action-chip">
              <strong>{item.toolName}</strong>: {item.summary}
              <button type="button" onClick={() => { void fetch(`${bridgeUrl}/st3/approvals/resolve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ approvalId: item.id, decision: "approve" }) }).then(() => load()); }}>Approve</button>
              <button type="button" onClick={() => { void fetch(`${bridgeUrl}/st3/approvals/resolve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ approvalId: item.id, decision: "deny" }) }).then(() => load()); }}>Deny</button>
            </span>
          ))}
          {actions.slice(0, 3).map(item => (
            <span key={item.id} className="embed-action-chip">
              <strong>{item.toolName}</strong>: {item.summary}
              <button type="button" onClick={() => { void fetch(`${bridgeUrl}/st3/action-undo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actionId: item.id, confirm: true }) }).then(() => load()); }}>Undo</button>
            </span>
          ))}
        </div>
      ) : null}
      {tabs.length > 0 ? (
        <nav className="embed-tabs">
          <button type="button" data-active={activeTab === null ? "" : undefined} onClick={() => setActiveTab(null)}>All</button>
          {tabs.map(tab => (
            <button key={tab.id} type="button" data-active={activeTab === tab.id ? "" : undefined} onClick={() => setActiveTab(tab.id)}>{tab.title}</button>
          ))}
        </nav>
      ) : null}
      <main className="embed-stage">
        <div className="embed-world" style={{ width, height, transform: `scale(${scale})`, transformOrigin: "top left" }}>
          <svg className="embed-edges" width={width} height={height} aria-hidden="true">
            {connectors.map(connector => {
              const a = center(connector.from.objectId);
              const b = center(connector.to.objectId);
              return a && b ? <line key={connector.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#94a3b8" strokeWidth={1.5} /> : null;
            })}
          </svg>
          {boxes.map(box => (
            <div
              key={box.id}
              className={`embed-object embed-object--${box.object.kind}`}
              style={{
                left: box.position.x - minX + 40,
                top: box.position.y - minY + 40,
                width: box.size.width,
                height: box.size.height,
              }}
            >
              <div className="embed-object-title">{box.object.widget?.title || box.object.text || box.object.kind}</div>
              {box.object.widget ? (
                <div className="embed-object-meta">
                  {box.object.widget.type}
                  {box.object.widget.type === "table" && Array.isArray(box.object.widget.data?.rows) ? ` · rows: ${box.object.widget.data.rows.length}` : ""}
                  {box.object.widget.type === "mindmap" && box.object.widget.data?.root && typeof box.object.widget.data.root === "object" && "text" in box.object.widget.data.root && typeof box.object.widget.data.root.text === "string" ? ` · ${box.object.widget.data.root.text}` : ""}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
